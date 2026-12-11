package collector

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"regexp"
	"strings"
	"sync"
	"sync/atomic"
	"testing"

	"github.com/HungNth/foss-tracker/internal/domain"
)

var testAliasRe = regexp.MustCompile(`(r\d+):\s*repository\(owner:\s*"([^"]+)",\s*name:\s*"([^"]+)"\)`)

func TestFetchRepos_DefaultBatchSizeWithinSafeLimit(t *testing.T) {
	if DefaultBatchSize > 20 {
		t.Fatalf("DefaultBatchSize = %d, want <= 20 to avoid GitHub GraphQL 10s gateway 502s", DefaultBatchSize)
	}
}

func TestFetchRepos_TwoPassTagsSkipsTagsForReleaseRepos(t *testing.T) {
	var mu sync.Mutex
	var queries []string

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if ua := r.Header.Get("User-Agent"); ua != "foss-tracker/1.0" {
			t.Errorf("expected User-Agent foss-tracker/1.0, got %q", ua)
		}
		var req graphQLRequest
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		mu.Lock()
		queries = append(queries, req.Query)
		mu.Unlock()

		data := make(map[string]any)
		for _, m := range testAliasRe.FindAllStringSubmatch(req.Query, -1) {
			alias, owner, name := m[1], m[2], m[3]
			full := owner + "/" + name
			switch full {
			case "org/with-release":
				data[alias] = map[string]any{
					"nameWithOwner": "org/with-release",
					"url":           "https://github.com/org/with-release",
					"releases": map[string]any{
						"nodes": []map[string]any{
							{
								"tagName":      "v1.2.0",
								"name":         "v1.2.0",
								"url":          "https://github.com/org/with-release/releases/tag/v1.2.0",
								"isDraft":      false,
								"isPrerelease": false,
								"publishedAt":  "2026-12-01T10:00:00Z",
								"createdAt":    "2026-12-01T10:00:00Z",
							},
						},
					},
				}
			case "org/prerelease-only":
				data[alias] = map[string]any{
					"nameWithOwner": "org/prerelease-only",
					"url":           "https://github.com/org/prerelease-only",
					"releases": map[string]any{
						"nodes": []map[string]any{
							{
								"tagName":      "v2.0.0-rc1",
								"name":         "v2.0.0-rc1",
								"url":          "https://github.com/org/prerelease-only/releases/tag/v2.0.0-rc1",
								"isDraft":      false,
								"isPrerelease": true,
								"publishedAt":  "2026-12-02T10:00:00Z",
								"createdAt":    "2026-12-02T10:00:00Z",
							},
						},
					},
					"refs": map[string]any{
						"nodes": []map[string]any{
							{
								"name": "v1.9.0",
								"target": map[string]any{
									"abbreviatedOid":  "abc1234",
									"messageHeadline": "Release 1.9.0",
									"committedDate":   "2026-11-20T10:00:00Z",
									"commitUrl":       "https://github.com/org/prerelease-only/commit/abc1234",
								},
							},
						},
					},
				}
			case "org/tag-mode":
				data[alias] = map[string]any{
					"nameWithOwner": "org/tag-mode",
					"url":           "https://github.com/org/tag-mode",
					"refs": map[string]any{
						"nodes": []map[string]any{
							{
								"name": "v3.1.0",
								"target": map[string]any{
									"abbreviatedOid":  "def5678",
									"messageHeadline": "Release 3.1.0",
									"committedDate":   "2026-11-25T10:00:00Z",
									"commitUrl":       "https://github.com/org/tag-mode/commit/def5678",
								},
							},
						},
					},
				}
			case "org/commit-mode":
				data[alias] = map[string]any{
					"nameWithOwner": "org/commit-mode",
					"url":           "https://github.com/org/commit-mode",
					"defaultBranchRef": map[string]any{
						"name": "main",
						"target": map[string]any{
							"abbreviatedOid":  "fed9999",
							"messageHeadline": "Latest commit",
							"committedDate":   "2026-12-03T10:00:00Z",
							"commitUrl":       "https://github.com/org/commit-mode/commit/fed9999",
						},
					},
				}
			}
		}

		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{"data": data})
	}))
	defer srv.Close()

	client := NewClient(srv.URL, "token", srv.Client())
	client.retryBaseDelay = 0
	targets := []RepoTarget{
		{RepoID: 1, FullName: "org/with-release", TrackMode: domain.TrackAuto},
		{RepoID: 2, FullName: "org/prerelease-only", TrackMode: domain.TrackAuto, IncludePrereleases: false},
		{RepoID: 3, FullName: "org/tag-mode", TrackMode: domain.TrackTag},
		{RepoID: 4, FullName: "org/commit-mode", TrackMode: domain.TrackCommit},
	}
	results := client.FetchRepos(context.Background(), targets)
	if len(results) != len(targets) {
		t.Fatalf("expected %d results, got %d", len(targets), len(results))
	}
	for _, res := range results {
		if res.Err != nil || res.Repo == nil {
			t.Fatalf("unexpected error for %s: %v", res.Target.FullName, res.Err)
		}
	}
	if len(results[1].Repo.Tags) == 0 || results[1].Repo.Tags[0].Name != "v1.9.0" {
		t.Fatalf("expected Pass 2 tag v1.9.0 for org/prerelease-only, got %+v", results[1].Repo.Tags)
	}
	if len(results[2].Repo.Tags) == 0 || results[2].Repo.Tags[0].Name != "v3.1.0" {
		t.Fatalf("expected Pass 2 tag v3.1.0 for org/tag-mode, got %+v", results[2].Repo.Tags)
	}
	if results[3].Repo.DefaultCommit == nil || results[3].Repo.DefaultCommit.ShortSHA != "fed9999" {
		t.Fatalf("expected commit fed9999 for org/commit-mode, got %+v", results[3].Repo.DefaultCommit)
	}

	if len(queries) != 2 {
		t.Fatalf("expected 2 queries (Pass 1 metadata/releases without tags, Pass 2 tags only for fallback/tag repos), got %d", len(queries))
	}
	if strings.Contains(queries[0], `refs(refPrefix: "refs/tags/"`) {
		t.Fatalf("Pass 1 query must not fetch refs/tags: %s", queries[0])
	}
	idxR2 := strings.Index(queries[0], "r2:")
	if idxR2 == -1 || strings.Contains(queries[0][idxR2:], "releases(first:") {
		t.Fatalf("expected Pass 1 to omit releases for TrackTag and TrackCommit: %s", queries[0])
	}
	for _, skipped := range []string{`"with-release"`, `"commit-mode"`} {
		if strings.Contains(queries[1], skipped) {
			t.Fatalf("Pass 2 tag query must skip %s: %s", skipped, queries[1])
		}
	}
	for _, needed := range []string{`"prerelease-only"`, `"tag-mode"`} {
		if !strings.Contains(queries[1], needed) {
			t.Fatalf("Pass 2 tag query must include %s: %s", needed, queries[1])
		}
	}
}

func TestFetchRepos_SplitsBatchOn502AndIsolatesSlowRepo(t *testing.T) {
	const html502 = "<html>\r\n<head><title>502 Bad Gateway</title></head>\r\n<body>\r\n<center><h1>502 Bad Gateway</h1></center>\r\n<hr><center>nginx</center>\r\n</body>\r\n</html>"
	var transientHits atomic.Int32

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if ua := r.Header.Get("User-Agent"); ua != "foss-tracker/1.0" {
			t.Errorf("expected User-Agent foss-tracker/1.0, got %q", ua)
		}
		var req graphQLRequest
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		matches := testAliasRe.FindAllStringSubmatch(req.Query, -1)
		if len(matches) > 3 {
			w.WriteHeader(http.StatusBadGateway)
			_, _ = w.Write([]byte(html502))
			return
		}

		data := make(map[string]any)
		for _, m := range matches {
			alias, owner, name := m[1], m[2], m[3]
			full := owner + "/" + name
			if full == "org/persistent-502" {
				w.WriteHeader(http.StatusBadGateway)
				_, _ = w.Write([]byte(html502))
				return
			}
			if full == "org/transient-502" && len(matches) == 1 && transientHits.Add(1) == 1 {
				w.WriteHeader(http.StatusBadGateway)
				_, _ = w.Write([]byte(html502))
				return
			}
			data[alias] = map[string]any{
				"nameWithOwner": full,
				"url":           "https://github.com/" + full,
				"releases": map[string]any{
					"nodes": []map[string]any{
						{
							"tagName":     "v1.0.0",
							"name":        "v1.0.0",
							"url":         "https://github.com/" + full + "/releases/tag/v1.0.0",
							"publishedAt": "2026-12-01T00:00:00Z",
							"createdAt":   "2026-12-01T00:00:00Z",
						},
					},
				},
			}
		}

		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{"data": data})
	}))
	defer srv.Close()

	client := NewClient(srv.URL, "token", srv.Client())
	client.retryBaseDelay = 0
	targets := []RepoTarget{
		{RepoID: 1, FullName: "org/ok-1"},
		{RepoID: 2, FullName: "org/ok-2"},
		{RepoID: 3, FullName: "org/transient-502"},
		{RepoID: 4, FullName: "org/ok-3"},
		{RepoID: 5, FullName: "org/persistent-502"},
		{RepoID: 6, FullName: "org/ok-4"},
	}

	results := client.FetchRepos(context.Background(), targets)
	if len(results) != len(targets) {
		t.Fatalf("expected %d results, got %d", len(targets), len(results))
	}

	for _, res := range results {
		if res.Target.FullName == "org/persistent-502" {
			if res.Err == nil {
				t.Fatalf("expected org/persistent-502 to fail")
			}
			if strings.Contains(strings.ToLower(res.Err.Error()), "<html") {
				t.Fatalf("expected summarized 502 error without raw HTML, got %q", res.Err.Error())
			}
			if !strings.Contains(res.Err.Error(), "502") {
				t.Fatalf("expected 502 in error message, got %q", res.Err.Error())
			}
			continue
		}
		if res.Err != nil || res.Repo == nil {
			t.Fatalf("expected %s to succeed via batch split/retry, got err=%v", res.Target.FullName, res.Err)
		}
	}
}

func TestFetchRepos_DoesNotRetryOrSplitOn401(t *testing.T) {
	var count atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		count.Add(1)
		w.WriteHeader(http.StatusUnauthorized)
		_, _ = w.Write([]byte(`{"message":"Bad credentials"}`))
	}))
	defer srv.Close()

	client := NewClient(srv.URL, "bad-token", srv.Client())
	client.retryBaseDelay = 0
	targets := []RepoTarget{
		{RepoID: 1, FullName: "org/a"},
		{RepoID: 2, FullName: "org/b"},
		{RepoID: 3, FullName: "org/c"},
		{RepoID: 4, FullName: "org/d"},
	}
	results := client.FetchRepos(context.Background(), targets)
	if got := count.Load(); got != 1 {
		t.Fatalf("expected exactly 1 request on 401 Unauthorized (no split/retry), got %d", got)
	}
	for _, res := range results {
		if res.Err == nil || !strings.Contains(res.Err.Error(), "401") {
			t.Fatalf("expected 401 error for %s, got %v", res.Target.FullName, res.Err)
		}
	}
}

func TestFetchStarredRepos_RetriesTransient502(t *testing.T) {
	var attempts atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if attempts.Add(1) == 1 {
			w.WriteHeader(http.StatusBadGateway)
			_, _ = w.Write([]byte("<html><title>502 Bad Gateway</title></html>"))
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{
			"data": map[string]any{
				"viewer": map[string]any{
					"starredRepositories": map[string]any{
						"pageInfo": map[string]any{
							"hasNextPage": false,
							"endCursor":   "",
						},
						"nodes": []map[string]any{
							{"nameWithOwner": "org/starred-one", "isPrivate": false},
						},
					},
				},
			},
		})
	}))
	defer srv.Close()

	client := NewClient(srv.URL, "token", srv.Client())
	client.retryBaseDelay = 0
	stars, err := client.FetchStarredRepos(context.Background())
	if err != nil {
		t.Fatalf("expected FetchStarredRepos to recover from transient 502, got err=%v", err)
	}
	if len(stars) != 1 || stars[0].FullName != "org/starred-one" {
		t.Fatalf("unexpected stars: %+v", stars)
	}
}

func TestProbeRepoExistence_ClassifiesNotFoundExistsAndErrors(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{
			"data": map[string]any{
				"r0": nil,
				"r1": nil,
				"r2": map[string]any{
					"nameWithOwner":    "org/renamed-target",
					"viewerHasStarred": false,
				},
				"r3": nil,
			},
			"errors": []map[string]any{
				{
					"type":    "NOT_FOUND",
					"message": "Resource gone",
					"path":    []string{"r0"},
				},
				{
					"type":    "SERVICE_UNAVAILABLE",
					"message": "temporary upstream timeout",
					"path":    []string{"r3"},
				},
			},
		})
	}))
	defer srv.Close()

	client := NewClient(srv.URL, "token", srv.Client())
	res := client.ProbeRepoExistence(context.Background(), []RepoTarget{
		{RepoID: 1, FullName: "org/deleted-type"},
		{RepoID: 2, FullName: "org/deleted-null"},
		{RepoID: 3, FullName: "org/old-name"},
		{RepoID: 4, FullName: "org/transient"},
	})
	if len(res) != 4 {
		t.Fatalf("expected 4 probe results, got %d", len(res))
	}
	if !res[0].NotFound || res[0].Exists || res[0].Err != nil {
		t.Fatalf("r0 NOT_FOUND mismatch: %+v", res[0])
	}
	if !res[1].NotFound || res[1].Exists || res[1].Err != nil {
		t.Fatalf("r1 null node mismatch: %+v", res[1])
	}
	if !res[2].Exists || res[2].NotFound || res[2].CanonicalName != "org/renamed-target" || res[2].ViewerHasStarred {
		t.Fatalf("r2 existing renamed mismatch: %+v", res[2])
	}
	if res[3].NotFound || res[3].Exists || res[3].Err == nil {
		t.Fatalf("r3 transient error mismatch: %+v", res[3])
	}
}
