package collector

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/HungNth/foss-tracker/internal/domain"
	"github.com/HungNth/foss-tracker/internal/store"
)

const (
	DefaultGitHubGraphQLURL = "https://api.github.com/graphql"
	DefaultBatchSize        = 15
	DefaultTagBatchSize     = 10
	maxSingleRetries        = 2
	defaultRetryBaseDelay   = 500 * time.Millisecond
)

// ErrRepoNotFound marks a GitHub repository that no longer exists or is inaccessible (404 / NOT_FOUND).
var ErrRepoNotFound = errors.New("repository not found")

// ClassifyError maps a collector error to a canonical domain ErrorKind.
func ClassifyError(err error) domain.ErrorKind {
	if err == nil {
		return domain.ErrorKindNone
	}
	if errors.Is(err, ErrRepoNotFound) || errors.Is(err, ErrGistNotFound) {
		return domain.ErrorKindNotFound
	}
	return domain.InferErrorKind(err.Error())
}

// RepoTarget specifies a repository, optional branch override, and Track Mode hints to fetch.
type RepoTarget struct {
	RepoID             int64
	FullName           string
	BranchOverride     string
	TrackMode          domain.TrackMode
	IncludePrereleases bool
}

// RepoFetchResult carries either a fetched snapshot or an isolated error for one target.
type RepoFetchResult struct {
	Target RepoTarget
	Repo   *domain.FetchedRepo
	Err    error
}

// Client queries the GitHub GraphQL API.
type Client struct {
	endpoint          string
	token             string
	httpClient        *http.Client
	batchSize         int
	tagBatchSize      int
	retryBaseDelay    time.Duration
	rateMu            sync.Mutex
	restRateRemaining int
	restRateReset     time.Time
}

// NewClient constructs a GitHub GraphQL client.
func NewClient(endpoint, token string, httpClient *http.Client) *Client {
	if strings.TrimSpace(endpoint) == "" {
		endpoint = DefaultGitHubGraphQLURL
	}
	if httpClient == nil {
		httpClient = &http.Client{Timeout: 30 * time.Second}
	}
	return &Client{
		endpoint:          endpoint,
		token:             token,
		httpClient:        httpClient,
		batchSize:         DefaultBatchSize,
		tagBatchSize:      DefaultTagBatchSize,
		retryBaseDelay:    defaultRetryBaseDelay,
		restRateRemaining: -1,
	}
}

type graphQLRequest struct {
	Query     string         `json:"query"`
	Variables map[string]any `json:"variables,omitempty"`
}

type graphQLResponse struct {
	Data   map[string]json.RawMessage `json:"data"`
	Errors []graphQLError             `json:"errors"`
}

type graphQLError struct {
	Type    string `json:"type"`
	Message string `json:"message"`
	Path    []any  `json:"path"`
}

func isGraphQLNotFound(gerr graphQLError) bool {
	if strings.EqualFold(strings.TrimSpace(gerr.Type), "NOT_FOUND") {
		return true
	}
	return strings.Contains(strings.ToLower(gerr.Message), "could not resolve to a repository")
}

type gqlRepoNode struct {
	NameWithOwner   string `json:"nameWithOwner"`
	Description     string `json:"description"`
	URL             string `json:"url"`
	HomepageURL     string `json:"homepageUrl"`
	StargazerCount  int    `json:"stargazerCount"`
	IsArchived      bool   `json:"isArchived"`
	IsPrivate       bool   `json:"isPrivate"`
	PrimaryLanguage *struct {
		Name string `json:"name"`
	} `json:"primaryLanguage"`
	RepositoryTopics *struct {
		Nodes []struct {
			Topic struct {
				Name string `json:"name"`
			} `json:"topic"`
		} `json:"nodes"`
	} `json:"repositoryTopics"`
	Releases *struct {
		Nodes []struct {
			TagName      string    `json:"tagName"`
			Name         string    `json:"name"`
			Description  string    `json:"description"`
			URL          string    `json:"url"`
			IsDraft      bool      `json:"isDraft"`
			IsPrerelease bool      `json:"isPrerelease"`
			PublishedAt  time.Time `json:"publishedAt"`
			CreatedAt    time.Time `json:"createdAt"`
		} `json:"nodes"`
	} `json:"releases"`
	Refs *struct {
		Nodes []gqlTagRef `json:"nodes"`
	} `json:"refs"`
	DefaultBranchRef *gqlBranchRef `json:"defaultBranchRef"`
	BranchRef        *gqlBranchRef `json:"branchRef"`
}

type gqlBranchRef struct {
	Name   string     `json:"name"`
	Target *gqlCommit `json:"target"`
}

type gqlCommit struct {
	OID             string    `json:"oid"`
	AbbreviatedOID  string    `json:"abbreviatedOid"`
	MessageHeadline string    `json:"messageHeadline"`
	CommittedDate   time.Time `json:"committedDate"`
	CommitURL       string    `json:"commitUrl"`
}

type gqlTagRef struct {
	Name   string `json:"name"`
	Target struct {
		// Lightweight tag -> Commit directly
		OID             string    `json:"oid"`
		AbbreviatedOID  string    `json:"abbreviatedOid"`
		MessageHeadline string    `json:"messageHeadline"`
		CommittedDate   time.Time `json:"committedDate"`
		CommitURL       string    `json:"commitUrl"`
		// Annotated tag -> Tagger + nested Commit
		Message string `json:"message"`
		Tagger  *struct {
			Date time.Time `json:"date"`
		} `json:"tagger"`
		Target *gqlCommit `json:"target"`
	} `json:"target"`
}

// FetchRepos fetches repository snapshots in two passes (metadata+releases, then refs/tags only where needed)
// with per-repo fault isolation and transient batch splitting/retries.
func (c *Client) FetchRepos(ctx context.Context, targets []RepoTarget) []RepoFetchResult {
	results := make([]RepoFetchResult, 0, len(targets))
	bs := c.batchSize
	if bs <= 0 {
		bs = DefaultBatchSize
	}
	for i := 0; i < len(targets); i += bs {
		end := min(i+bs, len(targets))
		batchRes := c.fetchBatchWithFallback(ctx, targets[i:end], c.execPass1Batch)
		results = append(results, batchRes...)
	}

	type tagWorkItem struct {
		origIdx int
		target  RepoTarget
	}
	var tagWork []tagWorkItem
	for i, res := range results {
		if res.Err != nil || res.Repo == nil {
			continue
		}
		if !needsTagsFetch(res.Target, res.Repo) {
			continue
		}
		t := res.Target
		if canonical := strings.TrimSpace(res.Repo.FullName); canonical != "" {
			t.FullName = canonical
		}
		tagWork = append(tagWork, tagWorkItem{origIdx: i, target: t})
	}
	if len(tagWork) == 0 {
		return results
	}

	tbs := c.tagBatchSize
	if tbs <= 0 {
		tbs = DefaultTagBatchSize
	}
	for i := 0; i < len(tagWork); i += tbs {
		end := min(i+tbs, len(tagWork))
		chunkTargets := make([]RepoTarget, end-i)
		for j, item := range tagWork[i:end] {
			chunkTargets[j] = item.target
		}
		tagResults := c.fetchBatchWithFallback(ctx, chunkTargets, c.execPass2TagsBatch)
		for j, tagRes := range tagResults {
			origIdx := tagWork[i+j].origIdx
			if tagRes.Err != nil {
				results[origIdx].Err = tagRes.Err
				results[origIdx].Repo = nil
				continue
			}
			if tagRes.Repo != nil {
				baseURL := results[origIdx].Repo.HTMLURL
				tags := tagRes.Repo.Tags
				for k := range tags {
					if strings.HasPrefix(tags[k].URL, "/releases/tag/") && baseURL != "" {
						tags[k].URL = baseURL + tags[k].URL
					}
				}
				results[origIdx].Repo.Tags = tags
			}
		}
	}
	return results
}

func needsTagsFetch(t RepoTarget, repo *domain.FetchedRepo) bool {
	if repo == nil {
		return false
	}
	mode := t.TrackMode
	if mode == "" {
		mode = domain.TrackAuto
	}
	switch mode {
	case domain.TrackTag:
		return true
	case domain.TrackAuto:
		return !hasQualifyingRelease(repo.Releases, t.IncludePrereleases)
	default:
		return false
	}
}

func hasQualifyingRelease(releases []domain.FetchedRelease, includePrereleases bool) bool {
	for _, r := range releases {
		if r.IsDraft || (r.IsPrerelease && !includePrereleases) {
			continue
		}
		return true
	}
	return false
}

func (c *Client) fetchBatchWithFallback(
	ctx context.Context,
	batch []RepoTarget,
	exec func(context.Context, []RepoTarget) ([]RepoFetchResult, error),
) []RepoFetchResult {
	res, err := exec(ctx, batch)
	if err == nil {
		return res
	}
	if !isTransientGraphQLErr(ctx, err) {
		return uniformBatchErrors(batch, err)
	}
	if len(batch) > 1 {
		mid := len(batch) / 2
		left := c.fetchBatchWithFallback(ctx, batch[:mid], exec)
		right := c.fetchBatchWithFallback(ctx, batch[mid:], exec)
		return append(left, right...)
	}
	for attempt := 0; attempt < maxSingleRetries; attempt++ {
		delay := c.retryBaseDelay * time.Duration(1<<attempt)
		if !sleepWithContext(ctx, delay) {
			return uniformBatchErrors(batch, ctx.Err())
		}
		res, err = exec(ctx, batch)
		if err == nil {
			return res
		}
		if !isTransientGraphQLErr(ctx, err) {
			break
		}
	}
	return uniformBatchErrors(batch, err)
}

func uniformBatchErrors(batch []RepoTarget, err error) []RepoFetchResult {
	out := make([]RepoFetchResult, len(batch))
	for i, t := range batch {
		out[i] = RepoFetchResult{Target: t, Err: err}
	}
	return out
}

func (c *Client) execPass1Batch(ctx context.Context, batch []RepoTarget) ([]RepoFetchResult, error) {
	out := make([]RepoFetchResult, len(batch))
	for i, t := range batch {
		out[i] = RepoFetchResult{Target: t}
	}

	var qb strings.Builder
	qb.WriteString("query BatchRepos {")
	aliasToIdx := make(map[string]int, len(batch))
	for i, t := range batch {
		owner, name, ok := strings.Cut(t.FullName, "/")
		if !ok {
			out[i].Err = fmt.Errorf("invalid repo name %q", t.FullName)
			continue
		}
		alias := fmt.Sprintf("r%d", i)
		aliasToIdx[alias] = i

		releasesClause := ""
		mode := t.TrackMode
		if mode == "" || mode == domain.TrackAuto || mode == domain.TrackRelease {
			releasesClause = `releases(first: 10, orderBy: {field: CREATED_AT, direction: DESC}) {
					nodes {
						tagName
						name
						description
						url
						isDraft
						isPrerelease
						publishedAt
						createdAt
					}
				}`
		}

		branchClause := ""
		if b := strings.TrimSpace(t.BranchOverride); b != "" {
			branchClause = fmt.Sprintf(`branchRef: ref(qualifiedName: %q) {
				name
				target { ... on Commit { oid abbreviatedOid messageHeadline committedDate commitUrl } }
			}`, normalizeBranchRef(b))
		}

		fmt.Fprintf(&qb, `
			%s: repository(owner: %q, name: %q) {
				nameWithOwner
				description
				url
				homepageUrl
				stargazerCount
				isArchived
				isPrivate
				primaryLanguage { name }
				repositoryTopics(first: 20) { nodes { topic { name } } }
				%s
				defaultBranchRef {
					name
					target { ... on Commit { oid abbreviatedOid messageHeadline committedDate commitUrl } }
				}
				%s
			}
		`, alias, owner, name, releasesClause, branchClause)
	}
	qb.WriteString("\n}")

	if len(aliasToIdx) == 0 {
		return out, nil
	}

	resp, err := c.doGraphQL(ctx, qb.String(), nil)
	if err != nil {
		return nil, err
	}
	populateBatchResults(aliasToIdx, out, resp)
	return out, nil
}

func (c *Client) execPass2TagsBatch(ctx context.Context, batch []RepoTarget) ([]RepoFetchResult, error) {
	out := make([]RepoFetchResult, len(batch))
	for i, t := range batch {
		out[i] = RepoFetchResult{Target: t}
	}

	var qb strings.Builder
	qb.WriteString("query BatchReposTags {")
	aliasToIdx := make(map[string]int, len(batch))
	for i, t := range batch {
		owner, name, ok := strings.Cut(t.FullName, "/")
		if !ok {
			out[i].Err = fmt.Errorf("invalid repo name %q", t.FullName)
			continue
		}
		alias := fmt.Sprintf("r%d", i)
		aliasToIdx[alias] = i

		fmt.Fprintf(&qb, `
			%s: repository(owner: %q, name: %q) {
				url
				refs(refPrefix: "refs/tags/", first: 10, orderBy: {field: TAG_COMMIT_DATE, direction: DESC}) {
					nodes {
						name
						target {
							... on Commit { oid abbreviatedOid messageHeadline committedDate commitUrl }
							... on Tag {
								message
								tagger { date }
								target { ... on Commit { oid abbreviatedOid messageHeadline committedDate commitUrl } }
							}
						}
					}
				}
			}
		`, alias, owner, name)
	}
	qb.WriteString("\n}")

	if len(aliasToIdx) == 0 {
		return out, nil
	}

	resp, err := c.doGraphQL(ctx, qb.String(), nil)
	if err != nil {
		return nil, err
	}
	populateBatchResults(aliasToIdx, out, resp)
	return out, nil
}

func indexGraphQLAliasErrors(aliasToIdx map[string]int, errs []graphQLError) map[int]graphQLError {
	aliasErrs := make(map[int]graphQLError)
	for _, gerr := range errs {
		if len(gerr.Path) > 0 {
			if alias, ok := gerr.Path[0].(string); ok {
				if idx, found := aliasToIdx[alias]; found {
					aliasErrs[idx] = gerr
				}
			}
		}
	}
	return aliasErrs
}

func populateBatchResults(aliasToIdx map[string]int, out []RepoFetchResult, resp *graphQLResponse) {
	aliasErrs := indexGraphQLAliasErrors(aliasToIdx, resp.Errors)

	for alias, idx := range aliasToIdx {
		if gerr, hasErr := aliasErrs[idx]; hasErr {
			if isGraphQLNotFound(gerr) {
				out[idx].Err = fmt.Errorf("%w: %s", ErrRepoNotFound, gerr.Message)
			} else {
				out[idx].Err = fmt.Errorf("%s", gerr.Message)
			}
			continue
		}
		raw, ok := resp.Data[alias]
		if !ok || string(bytes.TrimSpace(raw)) == "null" {
			out[idx].Err = ErrRepoNotFound
			continue
		}
		var node gqlRepoNode
		if err := json.Unmarshal(raw, &node); err != nil {
			out[idx].Err = fmt.Errorf("decode repo node: %w", err)
			continue
		}
		out[idx].Repo = convertRepoNode(node)
	}
}

// RepoProbeResult reports whether a Tracked Repo missing from GitHub Stars still exists on GitHub.
type RepoProbeResult struct {
	Target           RepoTarget
	Exists           bool
	NotFound         bool
	CanonicalName    string
	ViewerHasStarred bool
	Err              error
}

// ProbeRepoExistence checks whether repositories exist on GitHub without fetching releases or commits.
func (c *Client) ProbeRepoExistence(ctx context.Context, targets []RepoTarget) []RepoProbeResult {
	if len(targets) == 0 {
		return nil
	}
	results := make([]RepoProbeResult, 0, len(targets))
	bs := c.batchSize
	if bs <= 0 {
		bs = DefaultBatchSize
	}
	for i := 0; i < len(targets); i += bs {
		end := min(i+bs, len(targets))
		results = append(results, c.probeRepoBatch(ctx, targets[i:end])...)
	}
	return results
}

func (c *Client) probeRepoBatch(ctx context.Context, batch []RepoTarget) []RepoProbeResult {
	out := make([]RepoProbeResult, len(batch))
	var qb strings.Builder
	qb.WriteString("query BatchReposProbe {")
	aliasToIdx := make(map[string]int, len(batch))
	for i, t := range batch {
		out[i] = RepoProbeResult{Target: t}
		owner, name, ok := strings.Cut(t.FullName, "/")
		if !ok {
			out[i].Err = fmt.Errorf("invalid repo name %q", t.FullName)
			continue
		}
		alias := fmt.Sprintf("r%d", i)
		aliasToIdx[alias] = i
		fmt.Fprintf(&qb, `
			%s: repository(owner: %q, name: %q) {
				nameWithOwner
				viewerHasStarred
			}
		`, alias, owner, name)
	}
	qb.WriteString("\n}")
	if len(aliasToIdx) == 0 {
		return out
	}

	resp, err := c.doGraphQLWithRetry(ctx, qb.String(), nil)
	if err != nil {
		for _, idx := range aliasToIdx {
			out[idx].Err = err
		}
		return out
	}

	aliasErrs := indexGraphQLAliasErrors(aliasToIdx, resp.Errors)

	for alias, idx := range aliasToIdx {
		if gerr, hasErr := aliasErrs[idx]; hasErr {
			if isGraphQLNotFound(gerr) {
				out[idx].NotFound = true
			} else {
				out[idx].Err = fmt.Errorf("%s", gerr.Message)
			}
			continue
		}
		raw, ok := resp.Data[alias]
		if !ok || string(bytes.TrimSpace(raw)) == "null" {
			out[idx].NotFound = true
			continue
		}
		var node struct {
			NameWithOwner    string `json:"nameWithOwner"`
			ViewerHasStarred bool   `json:"viewerHasStarred"`
		}
		if err := json.Unmarshal(raw, &node); err != nil {
			out[idx].Err = fmt.Errorf("decode probe node: %w", err)
			continue
		}
		out[idx].Exists = true
		out[idx].CanonicalName = node.NameWithOwner
		out[idx].ViewerHasStarred = node.ViewerHasStarred
	}
	return out
}

func normalizeBranchRef(branch string) string {
	if strings.HasPrefix(branch, "refs/") {
		return branch
	}
	return "refs/heads/" + branch
}

func convertRepoNode(node gqlRepoNode) *domain.FetchedRepo {
	homepageURL, _ := domain.NormalizeHomepageURL(node.HomepageURL)
	fr := &domain.FetchedRepo{
		FullName:    node.NameWithOwner,
		Description: node.Description,
		HTMLURL:     node.URL,
		HomepageURL: homepageURL,
		Stars:       node.StargazerCount,
		Archived:    node.IsArchived,
		IsPrivate:   node.IsPrivate,
	}
	if node.PrimaryLanguage != nil {
		fr.Language = node.PrimaryLanguage.Name
	}
	if node.RepositoryTopics != nil {
		rawTopics := make([]string, 0, len(node.RepositoryTopics.Nodes))
		for _, tn := range node.RepositoryTopics.Nodes {
			rawTopics = append(rawTopics, tn.Topic.Name)
		}
		fr.Topics = domain.NormalizeTopics(rawTopics)
	}
	if node.Releases != nil {
		for _, r := range node.Releases.Nodes {
			fr.Releases = append(fr.Releases, domain.FetchedRelease{
				TagName:      r.TagName,
				Name:         r.Name,
				Body:         r.Description,
				URL:          r.URL,
				IsDraft:      r.IsDraft,
				IsPrerelease: r.IsPrerelease,
				PublishedAt:  r.PublishedAt,
				CreatedAt:    r.CreatedAt,
			})
		}
	}
	if node.Refs != nil {
		for _, t := range node.Refs.Nodes {
			var committedAt time.Time
			var msg string
			if t.Target.Target != nil {
				committedAt = t.Target.Target.CommittedDate
				msg = t.Target.Message
				if msg == "" {
					msg = t.Target.Target.MessageHeadline
				}
			} else {
				committedAt = t.Target.CommittedDate
				msg = t.Target.MessageHeadline
			}
			if committedAt.IsZero() && t.Target.Tagger != nil {
				committedAt = t.Target.Tagger.Date
			}
			fr.Tags = append(fr.Tags, domain.FetchedTag{
				Name:        t.Name,
				URL:         node.URL + "/releases/tag/" + t.Name,
				CommittedAt: committedAt,
				Message:     msg,
			})
		}
	}
	if node.DefaultBranchRef != nil && node.DefaultBranchRef.Target != nil && node.DefaultBranchRef.Target.AbbreviatedOID != "" {
		c := node.DefaultBranchRef.Target
		fr.DefaultCommit = &domain.FetchedCommit{
			ShortSHA:    c.AbbreviatedOID,
			Message:     c.MessageHeadline,
			URL:         c.CommitURL,
			CommittedAt: c.CommittedDate,
		}
	}
	if node.BranchRef != nil && node.BranchRef.Target != nil && node.BranchRef.Target.AbbreviatedOID != "" {
		c := node.BranchRef.Target
		fr.BranchCommit = &domain.FetchedCommit{
			ShortSHA:    c.AbbreviatedOID,
			Message:     c.MessageHeadline,
			URL:         c.CommitURL,
			CommittedAt: c.CommittedDate,
		}
	}
	return fr
}

type graphQLStatusError struct {
	StatusCode int
	Body       string
}

func (e *graphQLStatusError) Error() string {
	return fmt.Sprintf("github graphql status %d: %s", e.StatusCode, summarizeErrorBody(e.StatusCode, e.Body))
}

func summarizeErrorBody(statusCode int, raw string) string {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" || strings.HasPrefix(trimmed, "<") || strings.Contains(strings.ToLower(trimmed), "<html") {
		if text := http.StatusText(statusCode); text != "" {
			return text
		}
		return "upstream error"
	}
	collapsed := strings.Join(strings.Fields(trimmed), " ")
	const maxRunes = 240
	if utf8.RuneCountInString(collapsed) <= maxRunes {
		return collapsed
	}
	runes := []rune(collapsed)
	return string(runes[:maxRunes]) + "..."
}

func isTransientGraphQLErr(ctx context.Context, err error) bool {
	if err == nil || ctx.Err() != nil {
		return false
	}
	if errors.Is(err, context.Canceled) {
		return false
	}
	if errors.Is(err, context.DeadlineExceeded) {
		return true
	}
	var se *graphQLStatusError
	if errors.As(err, &se) {
		switch se.StatusCode {
		case http.StatusTooManyRequests,
			http.StatusInternalServerError,
			http.StatusBadGateway,
			http.StatusServiceUnavailable,
			http.StatusGatewayTimeout:
			return true
		default:
			return false
		}
	}
	var ne net.Error
	if errors.As(err, &ne) || errors.Is(err, io.ErrUnexpectedEOF) || errors.Is(err, io.EOF) {
		return true
	}
	return false
}

func sleepWithContext(ctx context.Context, d time.Duration) bool {
	if d <= 0 {
		return ctx.Err() == nil
	}
	t := time.NewTimer(d)
	defer t.Stop()
	select {
	case <-ctx.Done():
		return false
	case <-t.C:
		return true
	}
}

func (c *Client) doGraphQLWithRetry(ctx context.Context, query string, vars map[string]any) (*graphQLResponse, error) {
	var lastErr error
	for attempt := 0; attempt <= maxSingleRetries; attempt++ {
		if attempt > 0 {
			delay := c.retryBaseDelay * time.Duration(1<<(attempt-1))
			if !sleepWithContext(ctx, delay) {
				return nil, ctx.Err()
			}
		}
		resp, err := c.doGraphQL(ctx, query, vars)
		if err == nil {
			return resp, nil
		}
		lastErr = err
		if !isTransientGraphQLErr(ctx, err) {
			return nil, err
		}
	}
	return nil, lastErr
}

func (c *Client) doGraphQL(ctx context.Context, query string, vars map[string]any) (*graphQLResponse, error) {
	bodyBytes, err := json.Marshal(graphQLRequest{Query: query, Variables: vars})
	if err != nil {
		return nil, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.endpoint, bytes.NewReader(bodyBytes))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("User-Agent", "foss-tracker/1.0")
	if strings.TrimSpace(c.token) != "" {
		req.Header.Set("Authorization", "Bearer "+c.token)
	}

	resp, err := c.httpClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()

	rawBody, err := io.ReadAll(io.LimitReader(resp.Body, 16*1024*1024))
	if err != nil {
		return nil, err
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, &graphQLStatusError{
			StatusCode: resp.StatusCode,
			Body:       string(rawBody),
		}
	}

	var parsed graphQLResponse
	if err := json.Unmarshal(rawBody, &parsed); err != nil {
		return nil, fmt.Errorf("decode graphql response: %w", err)
	}
	if len(parsed.Data) == 0 && len(parsed.Errors) > 0 {
		return nil, fmt.Errorf("github graphql error: %s", parsed.Errors[0].Message)
	}
	return &parsed, nil
}

// FetchStarredRepos paginates viewer.starredRepositories from GitHub GraphQL API.
func (c *Client) FetchStarredRepos(ctx context.Context) ([]store.StarredRepoInput, error) {
	const query = `query StarredRepos($cursor: String) {
		viewer {
			starredRepositories(first: 100, after: $cursor) {
				pageInfo {
					hasNextPage
					endCursor
				}
				nodes {
					nameWithOwner
					isPrivate
				}
			}
		}
	}`

	var out []store.StarredRepoInput
	var cursor *string

	for {
		vars := map[string]any{}
		if cursor != nil {
			vars["cursor"] = *cursor
		}
		resp, err := c.doGraphQLWithRetry(ctx, query, vars)
		if err != nil {
			return nil, err
		}
		rawViewer, ok := resp.Data["viewer"]
		if !ok || len(bytes.TrimSpace(rawViewer)) == 0 {
			return nil, fmt.Errorf("missing viewer in starredRepositories response")
		}
		var viewer struct {
			StarredRepositories struct {
				PageInfo struct {
					HasNextPage bool   `json:"hasNextPage"`
					EndCursor   string `json:"endCursor"`
				} `json:"pageInfo"`
				Nodes []struct {
					NameWithOwner string `json:"nameWithOwner"`
					IsPrivate     bool   `json:"isPrivate"`
				} `json:"nodes"`
			} `json:"starredRepositories"`
		}
		if err := json.Unmarshal(rawViewer, &viewer); err != nil {
			return nil, fmt.Errorf("decode starredRepositories: %w", err)
		}
		for _, n := range viewer.StarredRepositories.Nodes {
			if strings.TrimSpace(n.NameWithOwner) == "" {
				continue
			}
			out = append(out, store.StarredRepoInput{
				FullName:  n.NameWithOwner,
				IsPrivate: n.IsPrivate,
			})
		}
		if !viewer.StarredRepositories.PageInfo.HasNextPage || viewer.StarredRepositories.PageInfo.EndCursor == "" {
			break
		}
		next := viewer.StarredRepositories.PageInfo.EndCursor
		cursor = &next
	}

	return out, nil
}
