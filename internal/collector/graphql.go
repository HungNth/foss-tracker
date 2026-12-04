package collector

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"

	"github.com/nth/github-foss-tracker/internal/domain"
	"github.com/nth/github-foss-tracker/internal/store"
)

const (
	DefaultGitHubGraphQLURL = "https://api.github.com/graphql"
	DefaultBatchSize        = 50
)

// RepoTarget specifies a repository and optional branch override to fetch.
type RepoTarget struct {
	RepoID         int64
	FullName       string
	BranchOverride string
}

// RepoFetchResult carries either a fetched snapshot or an isolated error for one target.
type RepoFetchResult struct {
	Target RepoTarget
	Repo   *domain.FetchedRepo
	Err    error
}

// Client queries the GitHub GraphQL API.
type Client struct {
	endpoint   string
	token      string
	httpClient *http.Client
	batchSize  int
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
		endpoint:   endpoint,
		token:      token,
		httpClient: httpClient,
		batchSize:  DefaultBatchSize,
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
	Message string `json:"message"`
	Path    []any  `json:"path"`
}

type gqlRepoNode struct {
	NameWithOwner   string `json:"nameWithOwner"`
	Description     string `json:"description"`
	URL             string `json:"url"`
	StargazerCount  int    `json:"stargazerCount"`
	IsArchived      bool   `json:"isArchived"`
	IsPrivate       bool   `json:"isPrivate"`
	PrimaryLanguage *struct {
		Name string `json:"name"`
	} `json:"primaryLanguage"`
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

// FetchRepos fetches repository snapshots in batches of DefaultBatchSize with per-repo fault isolation.
func (c *Client) FetchRepos(ctx context.Context, targets []RepoTarget) []RepoFetchResult {
	results := make([]RepoFetchResult, 0, len(targets))
	bs := c.batchSize
	if bs <= 0 {
		bs = DefaultBatchSize
	}
	for i := 0; i < len(targets); i += bs {
		end := i + bs
		if end > len(targets) {
			end = len(targets)
		}
		batchRes := c.fetchBatch(ctx, targets[i:end])
		results = append(results, batchRes...)
	}
	return results
}

func (c *Client) fetchBatch(ctx context.Context, batch []RepoTarget) []RepoFetchResult {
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
				stargazerCount
				isArchived
				isPrivate
				primaryLanguage { name }
				releases(first: 10, orderBy: {field: CREATED_AT, direction: DESC}) {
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
				}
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
				defaultBranchRef {
					name
					target { ... on Commit { oid abbreviatedOid messageHeadline committedDate commitUrl } }
				}
				%s
			}
		`, alias, owner, name, branchClause)
	}
	qb.WriteString("\n}")

	if len(aliasToIdx) == 0 {
		return out
	}

	resp, err := c.doGraphQL(ctx, qb.String(), nil)
	if err != nil {
		for idx := range aliasToIdx {
			i := aliasToIdx[idx]
			out[i].Err = err
		}
		return out
	}

	aliasErrs := make(map[int]string)
	for _, gerr := range resp.Errors {
		if len(gerr.Path) > 0 {
			if alias, ok := gerr.Path[0].(string); ok {
				if idx, found := aliasToIdx[alias]; found {
					aliasErrs[idx] = gerr.Message
					continue
				}
			}
		}
	}

	for alias, idx := range aliasToIdx {
		if msg, hasErr := aliasErrs[idx]; hasErr {
			out[idx].Err = fmt.Errorf("%s", msg)
			continue
		}
		raw, ok := resp.Data[alias]
		if !ok || string(bytes.TrimSpace(raw)) == "null" {
			out[idx].Err = fmt.Errorf("repository not found")
			continue
		}
		var node gqlRepoNode
		if err := json.Unmarshal(raw, &node); err != nil {
			out[idx].Err = fmt.Errorf("decode repo node: %w", err)
			continue
		}
		out[idx].Repo = convertRepoNode(node)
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
	fr := &domain.FetchedRepo{
		FullName:    node.NameWithOwner,
		Description: node.Description,
		HTMLURL:     node.URL,
		Stars:       node.StargazerCount,
		Archived:    node.IsArchived,
		IsPrivate:   node.IsPrivate,
	}
	if node.PrimaryLanguage != nil {
		fr.Language = node.PrimaryLanguage.Name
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
	req.Header.Set("User-Agent", "github-foss-tracker/1.0")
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
		return nil, fmt.Errorf("github graphql status %d: %s", resp.StatusCode, strings.TrimSpace(string(rawBody)))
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
		resp, err := c.doGraphQL(ctx, query, vars)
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
