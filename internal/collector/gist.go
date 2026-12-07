package collector

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/HungNth/foss-tracker/internal/domain"
	"github.com/HungNth/foss-tracker/internal/store"
)

const (
	defaultGitHubRESTURL = "https://api.github.com"
	gistBatchSize        = 15
	// restRateLimitFloor stops REST revision fetches before the quota is exhausted.
	restRateLimitFloor = 10
)

var (
	// ErrGistNotFound marks a gist that GitHub no longer serves.
	ErrGistNotFound = errors.New("gist not found or deleted")
	// ErrRateLimited marks a gist skipped because the REST quota is nearly exhausted; it is retried next run.
	ErrRateLimited = errors.New("github rate limit nearly exhausted; gist deferred to next sync")
)

// GistTarget describes a Tracked Gist to fetch and the pushedAt value stored from the previous fetch.
type GistTarget struct {
	RepoID        int64
	FullName      string
	KnownPushedAt string
}

// GistFetchResult carries either a fetched gist snapshot or an isolated error for one target.
type GistFetchResult struct {
	Target GistTarget
	Gist   *domain.FetchedGist
	Err    error
}

type gqlGistNode struct {
	Name        string `json:"name"`
	Description string `json:"description"`
	PushedAt    string `json:"pushedAt"`
	IsPublic    bool   `json:"isPublic"`
	Owner       struct {
		Login string `json:"login"`
	} `json:"owner"`
	Files []struct {
		Name     string `json:"name"`
		Language *struct {
			Name string `json:"name"`
		} `json:"language"`
	} `json:"files"`
}

func (n gqlGistNode) fullName() string { return n.Owner.Login + "/" + n.Name }

func (n gqlGistNode) toFetched() *domain.FetchedGist {
	g := &domain.FetchedGist{
		FullName:    n.fullName(),
		Description: strings.TrimSpace(n.Description),
		HTMLURL:     domain.GistHTMLURL(n.fullName()),
		PushedAt:    n.PushedAt,
		IsPublic:    n.IsPublic,
	}
	for _, f := range n.Files {
		file := domain.GistFile{Name: f.Name}
		if f.Language != nil {
			file.Language = f.Language.Name
		}
		g.Files = append(g.Files, file)
	}
	return g
}

type restGistCommit struct {
	Version      string    `json:"version"`
	CommittedAt  time.Time `json:"committed_at"`
	ChangeStatus struct {
		Additions int `json:"additions"`
		Deletions int `json:"deletions"`
	} `json:"change_status"`
}

// FetchGists fetches gist metadata in GraphQL batches and revision history over REST
// only for gists whose pushedAt differs from the stored value.
func (c *Client) FetchGists(ctx context.Context, targets []GistTarget) []GistFetchResult {
	results := make([]GistFetchResult, 0, len(targets))
	for i := 0; i < len(targets); i += gistBatchSize {
		end := min(i+gistBatchSize, len(targets))
		results = append(results, c.fetchGistMetaBatch(ctx, targets[i:end])...)
	}

	remaining := -1
	for i := range results {
		res := &results[i]
		if res.Err != nil || res.Gist == nil {
			continue
		}
		if res.Target.KnownPushedAt != "" && res.Target.KnownPushedAt == res.Gist.PushedAt {
			continue
		}
		if remaining >= 0 && remaining <= restRateLimitFloor {
			res.Err = ErrRateLimited
			res.Gist = nil
			continue
		}
		revs, left, err := c.fetchGistRevisions(ctx, res.Gist.FullName)
		if left >= 0 {
			remaining = left
		}
		if err != nil {
			res.Err = err
			res.Gist = nil
			continue
		}
		res.Gist.Revisions = revs
	}
	return results
}

func (c *Client) fetchGistMetaBatch(ctx context.Context, batch []GistTarget) []GistFetchResult {
	out := make([]GistFetchResult, len(batch))
	var qb strings.Builder
	qb.WriteString("query BatchGists {")
	aliasToIdx := make(map[string]int, len(batch))
	for i, t := range batch {
		out[i] = GistFetchResult{Target: t}
		owner, id, ok := strings.Cut(t.FullName, "/")
		if !ok || owner == "" || id == "" {
			out[i].Err = fmt.Errorf("invalid gist name %q", t.FullName)
			continue
		}
		alias := fmt.Sprintf("g%d", i)
		aliasToIdx[alias] = i
		fmt.Fprintf(&qb, `
			%s: user(login: %q) {
				gist(name: %q) {
					name
					description
					pushedAt
					isPublic
					owner { login }
					files(limit: 50) { name language { name } }
				}
			}
		`, alias, owner, id)
	}
	qb.WriteString("\n}")
	if len(aliasToIdx) == 0 {
		return out
	}

	resp, err := c.doGraphQLWithRetry(ctx, qb.String(), nil)
	if err != nil {
		for i := range out {
			if out[i].Err == nil {
				out[i].Err = err
			}
		}
		return out
	}

	aliasErrs := make(map[string]string)
	for _, gerr := range resp.Errors {
		if len(gerr.Path) > 0 {
			if alias, ok := gerr.Path[0].(string); ok {
				aliasErrs[alias] = gerr.Message
			}
		}
	}
	for alias, idx := range aliasToIdx {
		var holder struct {
			Gist *gqlGistNode `json:"gist"`
		}
		raw := bytes.TrimSpace(resp.Data[alias])
		if len(raw) > 0 && string(raw) != "null" {
			if err := json.Unmarshal(raw, &holder); err != nil {
				out[idx].Err = fmt.Errorf("decode gist node: %w", err)
				continue
			}
		}
		if holder.Gist != nil {
			out[idx].Gist = holder.Gist.toFetched()
			continue
		}
		if msg, bad := aliasErrs[alias]; bad && !strings.Contains(msg, "Could not resolve") {
			out[idx].Err = errors.New(msg)
			continue
		}
		out[idx].Err = ErrGistNotFound
	}
	return out
}

func (c *Client) restBaseURL() string {
	return strings.TrimSuffix(strings.TrimRight(c.endpoint, "/"), "/graphql")
}

func (c *Client) fetchGistRevisions(ctx context.Context, fullName string) ([]domain.Update, int, error) {
	var commits []restGistCommit
	path := fmt.Sprintf("/gists/%s/commits?per_page=%d", url.PathEscape(domain.GistIDOf(fullName)), domain.MaxRepoUpdates)
	remaining, err := c.doREST(ctx, path, &commits)
	if err != nil {
		return nil, remaining, err
	}
	updates := make([]domain.Update, 0, len(commits))
	for _, rc := range commits {
		if rc.Version == "" {
			continue
		}
		updates = append(updates, domain.GistRevisionUpdate(fullName, rc.Version, rc.ChangeStatus.Additions, rc.ChangeStatus.Deletions, rc.CommittedAt))
	}
	return updates, remaining, nil
}

// ResolveGist verifies a gist exists and returns its canonical `owner/<gist_id>` name.
// A ref without owner is resolved from GitHub; a ref with owner must match the real owner.
func (c *Client) ResolveGist(ctx context.Context, ref domain.GistRef) (string, error) {
	var gist struct {
		ID    string `json:"id"`
		Owner struct {
			Login string `json:"login"`
		} `json:"owner"`
	}
	if _, err := c.doREST(ctx, "/gists/"+url.PathEscape(ref.ID), &gist); err != nil {
		return "", err
	}
	if gist.Owner.Login == "" {
		return "", fmt.Errorf("gist %s has no public owner", ref.ID)
	}
	if ref.Owner != "" && !strings.EqualFold(ref.Owner, gist.Owner.Login) {
		return "", fmt.Errorf("%w: gist %s belongs to %s, not %s", ErrGistNotFound, ref.ID, gist.Owner.Login, ref.Owner)
	}
	return domain.GistRef{Owner: gist.Owner.Login, ID: strings.ToLower(ref.ID)}.FullName(), nil
}

// doREST performs a GET with transient retries and returns the remaining REST quota (-1 when unknown).
func (c *Client) doREST(ctx context.Context, path string, out any) (int, error) {
	remaining := -1
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, c.restBaseURL()+path, nil)
	if err != nil {
		return remaining, err
	}
	req.Header.Set("Accept", "application/vnd.github+json")
	req.Header.Set("User-Agent", "foss-tracker/1.0")
	if strings.TrimSpace(c.token) != "" {
		req.Header.Set("Authorization", "Bearer "+c.token)
	}

	var lastErr error
	for attempt := 0; attempt <= maxSingleRetries; attempt++ {
		if attempt > 0 && !sleepWithContext(ctx, c.retryBaseDelay*time.Duration(1<<(attempt-1))) {
			return remaining, ctx.Err()
		}
		resp, err := c.httpClient.Do(req)
		if err != nil {
			lastErr = err
			if isTransientGraphQLErr(ctx, err) {
				continue
			}
			return remaining, err
		}
		body, readErr := io.ReadAll(io.LimitReader(resp.Body, 4*1024*1024))
		_ = resp.Body.Close()
		if left, convErr := strconv.Atoi(resp.Header.Get("X-RateLimit-Remaining")); convErr == nil {
			remaining = left
		}
		if readErr != nil {
			lastErr = readErr
			continue
		}
		switch {
		case resp.StatusCode == http.StatusNotFound:
			return remaining, ErrGistNotFound
		case resp.StatusCode == http.StatusForbidden || resp.StatusCode == http.StatusTooManyRequests:
			if remaining == 0 {
				return remaining, ErrRateLimited
			}
			return remaining, &graphQLStatusError{StatusCode: resp.StatusCode, Body: string(body)}
		case resp.StatusCode < 200 || resp.StatusCode >= 300:
			lastErr = &graphQLStatusError{StatusCode: resp.StatusCode, Body: string(body)}
			if isTransientGraphQLErr(ctx, lastErr) {
				continue
			}
			return remaining, lastErr
		}
		if err := json.Unmarshal(body, out); err != nil {
			return remaining, fmt.Errorf("decode github rest response: %w", err)
		}
		return remaining, nil
	}
	return remaining, lastErr
}

// FetchStarredGists paginates viewer.starredGists from the GitHub GraphQL API.
func (c *Client) FetchStarredGists(ctx context.Context) ([]store.StarredRepoInput, error) {
	const query = `query StarredGists($cursor: String) {
		viewer {
			starredGists(first: 100, after: $cursor) {
				pageInfo { hasNextPage endCursor }
				nodes {
					name
					isPublic
					owner { login }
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
			return nil, fmt.Errorf("missing viewer in starredGists response")
		}
		var viewer struct {
			StarredGists struct {
				PageInfo struct {
					HasNextPage bool   `json:"hasNextPage"`
					EndCursor   string `json:"endCursor"`
				} `json:"pageInfo"`
				Nodes []gqlGistNode `json:"nodes"`
			} `json:"starredGists"`
		}
		if err := json.Unmarshal(rawViewer, &viewer); err != nil {
			return nil, fmt.Errorf("decode starredGists: %w", err)
		}
		for _, n := range viewer.StarredGists.Nodes {
			if n.Name == "" || n.Owner.Login == "" {
				continue
			}
			out = append(out, store.StarredRepoInput{
				Kind:      domain.ItemGist,
				FullName:  n.fullName(),
				IsPrivate: !n.IsPublic,
			})
		}
		page := viewer.StarredGists.PageInfo
		if !page.HasNextPage || page.EndCursor == "" {
			return out, nil
		}
		next := page.EndCursor
		cursor = &next
	}
}
