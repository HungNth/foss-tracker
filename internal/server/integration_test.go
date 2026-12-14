package server_test

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	_ "modernc.org/sqlite"

	"github.com/HungNth/foss-tracker/internal/collector"
	"github.com/HungNth/foss-tracker/internal/domain"
	"github.com/HungNth/foss-tracker/internal/server"
	"github.com/HungNth/foss-tracker/internal/store"
)

type fakeStar struct {
	FullName  string
	IsPrivate bool
}

type fakeGistCommit struct {
	Version     string
	CommittedAt time.Time
	Additions   int
	Deletions   int
}

type fakeGist struct {
	Owner       string
	ID          string
	Description string
	PushedAt    time.Time
	IsPublic    bool
	Files       map[string]string // filename -> language
	Commits     []fakeGistCommit  // newest first
}

func (g fakeGist) fullName() string { return g.Owner + "/" + g.ID }

type fakeGitHubHandler struct {
	gists          map[string]*fakeGist // lower(owner/id)
	starredGists   []string             // full names
	gistRESTCalls  atomic.Int32
	gistRemaining  int // when >0, reported as X-RateLimit-Remaining and decremented per REST call

	mu           sync.Mutex
	requests     []string
	authHeaders  []string
	repos        map[string]map[string]any
	stars        []fakeStar
	starsPerPage int
	aliasErrors  map[string]string // fullName -> error message
	readmes            map[string]string // lower(fullName) -> README content
	batchDelay         time.Duration
	starHistoryHandler http.HandlerFunc
	requestCount       atomic.Int32
}

func newFakeGitHub() *fakeGitHubHandler {
	return &fakeGitHubHandler{
		gists:       make(map[string]*fakeGist),
		repos:       make(map[string]map[string]any),
		aliasErrors: make(map[string]string),
		readmes:     make(map[string]string),
	}
}

var aliasRe = regexp.MustCompile(`(r\d+):\s*repository\(owner:\s*"([^"]+)",\s*name:\s*"([^"]+)"\)`)

func (f *fakeGitHubHandler) addGist(g fakeGist) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.gists[strings.ToLower(g.fullName())] = &g
}

func (f *fakeGitHubHandler) starGist(fullName string) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.starredGists = append(f.starredGists, fullName)
}

func (f *fakeGitHubHandler) gistNode(g *fakeGist) map[string]any {
	names := make([]string, 0, len(g.Files))
	for name := range g.Files {
		names = append(names, name)
	}
	sort.Strings(names)
	files := make([]map[string]any, 0, len(names))
	for _, name := range names {
		var lang any
		if l := g.Files[name]; l != "" {
			lang = map[string]any{"name": l}
		}
		files = append(files, map[string]any{"name": name, "language": lang})
	}
	return map[string]any{
		"name":        g.ID,
		"description": g.Description,
		"pushedAt":    g.PushedAt.UTC().Format(time.RFC3339),
		"isPublic":    g.IsPublic,
		"owner":       map[string]any{"login": g.Owner},
		"files":       files,
	}
}

var gistAliasRe = regexp.MustCompile(`(g\d+):\s*user\(login:\s*"([^"]+)"\)\s*\{\s*gist\(name:\s*"([^"]+)"\)`)

func (f *fakeGitHubHandler) serveGistREST(w http.ResponseWriter, r *http.Request) {
	if r.URL.Path == "/gists/starred" {
		f.mu.Lock()
		nodes := make([]map[string]any, 0, len(f.starredGists))
		for _, name := range f.starredGists {
			if g, ok := f.gists[strings.ToLower(name)]; ok {
				nodes = append(nodes, map[string]any{"id": g.ID, "public": g.IsPublic, "owner": map[string]any{"login": g.Owner}})
			}
		}
		f.mu.Unlock()
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(nodes)
		return
	}
	f.gistRESTCalls.Add(1)
	f.mu.Lock()
	f.requests = append(f.requests, "REST "+r.URL.RequestURI())
	var id string
	rest := strings.TrimPrefix(r.URL.Path, "/gists/")
	id, tail, _ := strings.Cut(rest, "/")
	var found *fakeGist
	for _, g := range f.gists {
		if strings.EqualFold(g.ID, id) {
			found = g
			break
		}
	}
	remaining := f.gistRemaining
	if f.gistRemaining > 0 {
		f.gistRemaining--
	}
	f.mu.Unlock()

	if remaining > 0 {
		w.Header().Set("X-RateLimit-Remaining", fmt.Sprint(remaining-1))
	}
	w.Header().Set("Content-Type", "application/json")
	if found == nil {
		w.WriteHeader(http.StatusNotFound)
		_, _ = w.Write([]byte(`{"message":"Not Found"}`))
		return
	}
	if tail == "commits" {
		out := make([]map[string]any, 0, len(found.Commits))
		for _, c := range found.Commits {
			out = append(out, map[string]any{
				"version":      c.Version,
				"committed_at": c.CommittedAt.UTC().Format(time.RFC3339),
				"change_status": map[string]any{
					"additions": c.Additions,
					"deletions": c.Deletions,
					"total":     c.Additions + c.Deletions,
				},
			})
		}
		_ = json.NewEncoder(w).Encode(out)
		return
	}
	_ = json.NewEncoder(w).Encode(map[string]any{"id": found.ID, "owner": map[string]any{"login": found.Owner}})
}

func (f *fakeGitHubHandler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if f.batchDelay > 0 {
		time.Sleep(f.batchDelay)
	}
	if r.Method == http.MethodGet && strings.HasPrefix(r.URL.Path, "/gists/") {
		f.serveGistREST(w, r)
		return
	}
	if r.Method == http.MethodGet && strings.HasSuffix(r.URL.Path, "/stargazers/history") && f.starHistoryHandler != nil {
		f.starHistoryHandler(w, r)
		return
	}
	var body struct {
		Query     string         `json:"query"`
		Variables map[string]any `json:"variables"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}

	f.requestCount.Add(1)
	f.mu.Lock()
	f.requests = append(f.requests, body.Query)
	f.authHeaders = append(f.authHeaders, r.Header.Get("Authorization"))
	f.mu.Unlock()

	data := make(map[string]any)
	var gqlErrors []map[string]any

	if strings.Contains(body.Query, "BatchGists") {
		for _, m := range gistAliasRe.FindAllStringSubmatch(body.Query, -1) {
			alias, owner, id := m[1], m[2], m[3]
			f.mu.Lock()
			g, ok := f.gists[strings.ToLower(owner+"/"+id)]
			f.mu.Unlock()
			if !ok {
				data[alias] = map[string]any{"gist": nil}
				continue
			}
			data[alias] = map[string]any{"gist": f.gistNode(g)}
		}
	} else if strings.Contains(body.Query, "StarredRepos") {
		f.mu.Lock()
		allStars := append([]fakeStar(nil), f.stars...)
		perPage := f.starsPerPage
		f.mu.Unlock()
		if perPage <= 0 {
			perPage = 100
		}
		start := 0
		if cur, ok := body.Variables["cursor"].(string); ok && cur != "" {
			_, _ = fmt.Sscanf(cur, "cursor-%d", &start)
		}
		end := start + perPage
		if end > len(allStars) {
			end = len(allStars)
		}
		hasNext := end < len(allStars)
		endCursor := ""
		if hasNext {
			endCursor = fmt.Sprintf("cursor-%d", end)
		}
		nodes := make([]map[string]any, 0, end-start)
		for _, s := range allStars[start:end] {
			nodes = append(nodes, map[string]any{
				"nameWithOwner": s.FullName,
				"isPrivate":     s.IsPrivate,
			})
		}
		data["viewer"] = map[string]any{
			"starredRepositories": map[string]any{
				"pageInfo": map[string]any{
					"hasNextPage": hasNext,
					"endCursor":   endCursor,
				},
				"nodes": nodes,
			},
		}
	} else if strings.Contains(body.Query, "BatchRepos") {
		matches := aliasRe.FindAllStringSubmatch(body.Query, -1)
		for _, m := range matches {
			alias, owner, name := m[1], m[2], m[3]
			fullName := owner + "/" + name
			f.mu.Lock()
			errMsg, hasErr := f.aliasErrors[strings.ToLower(fullName)]
			repoNode, ok := f.repos[strings.ToLower(fullName)]
			f.mu.Unlock()
			if hasErr {
				data[alias] = nil
				gqlErrors = append(gqlErrors, map[string]any{
					"message": errMsg,
					"path":    []string{alias},
				})
				continue
			}
			if !ok {
				data[alias] = nil
				continue
			}
			data[alias] = repoNode
		}
	} else if strings.Contains(body.Query, "RepoReadme") {
		owner, _ := body.Variables["owner"].(string)
		name, _ := body.Variables["name"].(string)
		fullName := owner + "/" + name
		f.mu.Lock()
		_, repoKnown := f.repos[strings.ToLower(fullName)]
		readme, hasReadme := f.readmes[strings.ToLower(fullName)]
		f.mu.Unlock()
		if !repoKnown && !hasReadme {
			data["repository"] = nil
		} else {
			var r1 map[string]any
			if hasReadme {
				r1 = map[string]any{
					"text":     readme,
					"byteSize": len(readme),
				}
			}
			data["repository"] = map[string]any{
				"nameWithOwner": fullName,
				"r1":            r1,
				"r2":            nil,
				"r3":            nil,
				"r4":            nil,
				"r5":            nil,
			}
		}
	}

	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]any{
		"data":   data,
		"errors": gqlErrors,
	})
}

func setupTestEnv(t *testing.T, gh *fakeGitHubHandler) (*store.Store, *collector.Syncer, *httptest.Server, *httptest.Server) {
	t.Helper()
	ghSrv := httptest.NewServer(gh)
	t.Cleanup(ghSrv.Close)

	dbPath := filepath.Join(t.TempDir(), "test.db")
	st, err := store.Open(dbPath)
	if err != nil {
		t.Fatalf("open store: %v", err)
	}
	t.Cleanup(func() { _ = st.Close() })

	client := collector.NewClient(ghSrv.URL, "ghp_secret_test_token", ghSrv.Client())
	syncer := collector.NewSyncer(st, client)
	srv := server.New(st, syncer, server.Config{})
	apiSrv := httptest.NewServer(srv.Handler())
	t.Cleanup(apiSrv.Close)

	return st, syncer, apiSrv, ghSrv
}

func TestTicket01_TrackModesStaleReleaseSummaryAndETag(t *testing.T) {
	gh := newFakeGitHub()
	now := time.Now().UTC()
	longMarkdown := "## What's Changed\n\n- Added **streaming** [parser](https://example.com/docs) with `fast` mode and `zero` allocations.\n" +
		strings.Repeat("More release changelog details for verification of word boundary truncation. ", 10)

	// 1. Auto mode with draft + prerelease + stable release, plus 15-day newer commit -> StaleRelease = true
	gh.repos["owner/stable-and-stale"] = map[string]any{
		"nameWithOwner":   "owner/stable-and-stale",
		"description":     "Stable release repo",
		"url":             "https://github.com/owner/stable-and-stale",
		"stargazerCount":  1200,
		"isArchived":      false,
		"isPrivate":       false,
		"primaryLanguage": map[string]any{"name": "Go"},
		"releases": map[string]any{
			"nodes": []map[string]any{
				{
					"tagName": "v2.0.0-draft", "name": "Draft", "isDraft": true, "isPrerelease": false,
					"publishedAt": now.Add(-1 * time.Hour).Format(time.RFC3339),
				},
				{
					"tagName": "v2.0.0-rc.1", "name": "RC1", "isDraft": false, "isPrerelease": true,
					"publishedAt": now.Add(-2 * time.Hour).Format(time.RFC3339),
				},
				{
					"tagName": "v1.9.0", "name": "Release 1.9.0", "description": longMarkdown,
					"url": "https://github.com/owner/stable-and-stale/releases/tag/v1.9.0",
					"isDraft": false, "isPrerelease": false,
					"publishedAt": now.Add(-16 * 24 * time.Hour).Format(time.RFC3339),
				},
			},
		},
		"defaultBranchRef": map[string]any{
			"name": "main",
			"target": map[string]any{
				"oid": "abcdef1234567890", "abbreviatedOid": "abcdef1",
				"messageHeadline": "feat: ongoing work",
				"committedDate":   now.Add(-1 * 24 * time.Hour).Format(time.RFC3339),
				"commitUrl":       "https://github.com/owner/stable-and-stale/commit/abcdef1",
			},
		},
	}

	// 2. Auto mode with ONLY prerelease + tag -> falls back to Tag because include_prereleases=false
	gh.repos["owner/only-pre-and-tag"] = map[string]any{
		"nameWithOwner":  "owner/only-pre-and-tag",
		"url":            "https://github.com/owner/only-pre-and-tag",
		"stargazerCount": 50,
		"releases": map[string]any{
			"nodes": []map[string]any{
				{
					"tagName": "v0.9.0-beta.1", "name": "Beta 1", "isDraft": false, "isPrerelease": true,
					"publishedAt": now.Add(-2 * time.Hour).Format(time.RFC3339),
				},
			},
		},
		"refs": map[string]any{
			"nodes": []map[string]any{
				{
					"name": "v0.8.0",
					"target": map[string]any{
						"abbreviatedOid": "1112223", "messageHeadline": "Release tag 0.8.0",
						"committedDate": now.Add(-5 * 24 * time.Hour).Format(time.RFC3339),
						"commitUrl":     "https://github.com/owner/only-pre-and-tag/commit/1112223",
					},
				},
				{
					"name": "v0.7.0",
					"target": map[string]any{
						"abbreviatedOid": "0001112", "messageHeadline": "Release tag 0.7.0",
						"committedDate": now.Add(-12 * 24 * time.Hour).Format(time.RFC3339),
						"commitUrl":     "https://github.com/owner/only-pre-and-tag/commit/0001112",
					},
				},
			},
		},
		"defaultBranchRef": map[string]any{
			"name": "main",
			"target": map[string]any{
				"abbreviatedOid": "9998887", "messageHeadline": "chore: docs",
				"committedDate": now.Add(-1 * 24 * time.Hour).Format(time.RFC3339), // 4 days newer (<14d -> not stale)
				"commitUrl":     "https://github.com/owner/only-pre-and-tag/commit/9998887",
			},
		},
	}

	// 3. Auto mode with NO releases and NO tags -> falls back to Commit
	gh.repos["owner/commit-only"] = map[string]any{
		"nameWithOwner":  "owner/commit-only",
		"url":            "https://github.com/owner/commit-only",
		"stargazerCount": 200,
		"defaultBranchRef": map[string]any{
			"name": "main",
			"target": map[string]any{
				"abbreviatedOid": "9f8e7d6", "messageHeadline": "feat: streaming parser",
				"committedDate": now.Add(-3 * time.Hour).Format(time.RFC3339),
				"commitUrl":     "https://github.com/owner/commit-only/commit/9f8e7d6",
			},
		},
	}

	// 4. Explicit include_prereleases = true
	gh.repos["owner/opt-in-pre"] = map[string]any{
		"nameWithOwner": "owner/opt-in-pre",
		"url":           "https://github.com/owner/opt-in-pre",
		"releases": map[string]any{
			"nodes": []map[string]any{
				{
					"tagName": "v2.0.0-alpha.1", "name": "Alpha 1", "isDraft": false, "isPrerelease": true,
					"url": "https://github.com/owner/opt-in-pre/releases/tag/v2.0.0-alpha.1",
					"publishedAt": now.Add(-1 * time.Hour).Format(time.RFC3339),
				},
			},
		},
	}

	// 5. Explicit track_mode=commit + branch override
	gh.repos["owner/branch-override"] = map[string]any{
		"nameWithOwner": "owner/branch-override",
		"url":           "https://github.com/owner/branch-override",
		"releases": map[string]any{
			"nodes": []map[string]any{
				{"tagName": "v1.0.0", "name": "Old Release", "publishedAt": now.Add(-100 * 24 * time.Hour).Format(time.RFC3339)},
			},
		},
		"defaultBranchRef": map[string]any{
			"name": "main",
			"target": map[string]any{
				"abbreviatedOid": "aaaa111", "messageHeadline": "main commit",
				"committedDate": now.Add(-48 * time.Hour).Format(time.RFC3339),
			},
		},
		"branchRef": map[string]any{
			"name": "next",
			"target": map[string]any{
				"abbreviatedOid": "bbbb222", "messageHeadline": "next branch commit",
				"committedDate": now.Add(-1 * time.Hour).Format(time.RFC3339),
				"commitUrl":     "https://github.com/owner/branch-override/commit/bbbb222",
			},
		},
	}

	st, _, apiSrv, _ := setupTestEnv(t, gh)

	if err := st.UpsertGroup(domain.Group{ID: "core", Name: "Core", Order: 1}); err != nil {
		t.Fatal(err)
	}
	for _, in := range []store.CreateRepoInput{
		{FullName: "owner/stable-and-stale", GroupID: "core", Priority: 1, TrackMode: domain.TrackAuto},
		{FullName: "owner/only-pre-and-tag", GroupID: "core", Priority: 2, TrackMode: domain.TrackAuto},
		{FullName: "owner/commit-only", GroupID: "core", Priority: 2, TrackMode: domain.TrackAuto},
		{FullName: "owner/opt-in-pre", GroupID: "core", Priority: 2, TrackMode: domain.TrackAuto, IncludePrereleases: true},
		{FullName: "owner/branch-override", GroupID: "core", Priority: 3, TrackMode: domain.TrackCommit, BranchOverride: "next"},
	} {
		if _, err := st.UpsertCustomRepo(in); err != nil {
			t.Fatal(err)
		}
	}

	// Trigger manual Sync Run via HTTP.
	resp, err := http.Post(apiSrv.URL+"/api/sync", "application/json", nil)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("POST /api/sync status = %d", resp.StatusCode)
	}
	var run domain.SyncRun
	if err := json.NewDecoder(resp.Body).Decode(&run); err != nil {
		t.Fatal(err)
	}
	if run.Status != "ok" || run.ReposChecked != 5 || run.ErrorsCount != 0 {
		t.Fatalf("unexpected sync run: %+v", run)
	}

	// Verify GITHUB_TOKEN was sent to GitHub and never leaked in API feed.
	gh.mu.Lock()
	if len(gh.authHeaders) == 0 || gh.authHeaders[0] != "Bearer ghp_secret_test_token" {
		t.Fatalf("expected Authorization header to GitHub, got %v", gh.authHeaders)
	}
	gh.mu.Unlock()

	// Fetch GET /api/feed and verify ETag.
	feedResp, err := http.Get(apiSrv.URL + "/api/feed")
	if err != nil {
		t.Fatal(err)
	}
	defer feedResp.Body.Close()
	if feedResp.StatusCode != http.StatusOK {
		t.Fatalf("GET /api/feed status = %d", feedResp.StatusCode)
	}
	etag := feedResp.Header.Get("ETag")
	if etag == "" {
		t.Fatal("expected non-empty ETag header")
	}

	var feed domain.FeedResponse
	if err := json.NewDecoder(feedResp.Body).Decode(&feed); err != nil {
		t.Fatal(err)
	}
	rawCheck, _ := json.Marshal(feed)
	if strings.Contains(string(rawCheck), "ghp_secret_test_token") {
		t.Fatal("GITHUB_TOKEN leaked into feed response")
	}

	if feed.SchemaVersion != 1 || feed.Stats.VisibleRepos != 5 {
		t.Fatalf("unexpected feed stats: %+v", feed.Stats)
	}

	byName := make(map[string]domain.TrackedRepo)
	for _, r := range feed.Repos {
		byName[r.FullName] = r
	}

	r1 := byName["owner/stable-and-stale"]
	if r1.Latest == nil || r1.Latest.Kind != domain.KindRelease || r1.Latest.Label != "v1.9.0" {
		t.Fatalf("expected v1.9.0 release, got %+v", r1.Latest)
	}
	if !r1.StaleRelease {
		t.Fatal("expected stale_release = true for >=14d commit gap")
	}
	if r1.Latest.Summary == "" || strings.Contains(r1.Latest.Summary, "**") || len([]rune(r1.Latest.Summary)) > 460 {
		t.Fatalf("unexpected plain-text summary: %q", r1.Latest.Summary)
	}
	if r1.DefaultBranchCommit == nil || r1.DefaultBranchCommit.SHA != "abcdef1" {
		t.Fatalf("expected default branch commit, got %+v", r1.DefaultBranchCommit)
	}

	r2 := byName["owner/only-pre-and-tag"]
	if r2.Latest == nil || r2.Latest.Kind != domain.KindTag || r2.Latest.Label != "v0.8.0" {
		t.Fatalf("expected fallback to tag v0.8.0, got %+v", r2.Latest)
	}
	if r2.StaleRelease {
		t.Fatal("expected stale_release = false for 4d commit gap")
	}
	r2UpResp, err := http.Get(fmt.Sprintf("%s/api/repos/%d/updates", apiSrv.URL, r2.ID))
	if err != nil {
		t.Fatal(err)
	}
	var r2Up struct {
		Updates []domain.Update `json:"updates"`
	}
	_ = json.NewDecoder(r2UpResp.Body).Decode(&r2Up)
	r2UpResp.Body.Close()
	if len(r2Up.Updates) != 2 || r2Up.Updates[0].Label != "v0.8.0" || r2Up.Updates[1].Label != "v0.7.0" {
		t.Fatalf("expected 2 tag updates in history on auto tag fallback, got %+v", r2Up.Updates)
	}

	r3 := byName["owner/commit-only"]
	if r3.Latest == nil || r3.Latest.Kind != domain.KindCommit || r3.Latest.Label != "9f8e7d6" {
		t.Fatalf("expected fallback to commit 9f8e7d6, got %+v", r3.Latest)
	}

	r4 := byName["owner/opt-in-pre"]
	if r4.Latest == nil || r4.Latest.Kind != domain.KindRelease || !r4.Latest.IsPrerelease || r4.Latest.Label != "v2.0.0-alpha.1" {
		t.Fatalf("expected prerelease v2.0.0-alpha.1, got %+v", r4.Latest)
	}

	r5 := byName["owner/branch-override"]
	if r5.Latest == nil || r5.Latest.Kind != domain.KindCommit || r5.Latest.Label != "bbbb222" {
		t.Fatalf("expected branch override commit bbbb222, got %+v", r5.Latest)
	}

	// Second GET /api/feed with If-None-Match should return 304.
	req304, _ := http.NewRequest(http.MethodGet, apiSrv.URL+"/api/feed", nil)
	req304.Header.Set("If-None-Match", etag)
	resp304, err := http.DefaultClient.Do(req304)
	if err != nil {
		t.Fatal(err)
	}
	defer resp304.Body.Close()
	if resp304.StatusCode != http.StatusNotModified {
		t.Fatalf("expected 304 Not Modified, got %d", resp304.StatusCode)
	}
}

func TestTicket01_BatchingAndSingleFlight(t *testing.T) {
	gh := newFakeGitHub()
	gh.batchDelay = 80 * time.Millisecond
	now := time.Now().UTC()

	st, syncer, apiSrv, _ := setupTestEnv(t, gh)
	if err := st.UpsertGroup(domain.Group{ID: "bulk", Name: "Bulk", Order: 1}); err != nil {
		t.Fatal(err)
	}
	// Seed 60 release-less repos -> 4 Pass 1 batches (60/15) + 6 Pass 2 tag batches (60/10) + 1 stars call = 11 GraphQL requests.
	for i := 0; i < 60; i++ {
		name := fmt.Sprintf("org/repo-%02d", i)
		gh.repos[name] = map[string]any{
			"nameWithOwner": name,
			"url":           "https://github.com/" + name,
			"defaultBranchRef": map[string]any{
				"name": "main",
				"target": map[string]any{
					"abbreviatedOid": "1234567", "messageHeadline": "init",
					"committedDate": now.Format(time.RFC3339),
				},
			},
		}
		if _, err := st.UpsertCustomRepo(store.CreateRepoInput{FullName: name, GroupID: "bulk", Priority: 3}); err != nil {
			t.Fatal(err)
		}
	}

	var wg sync.WaitGroup
	runs := make([]*domain.SyncRun, 4)
	for i := 0; i < 4; i++ {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			if idx%2 == 0 {
				res, err := http.Post(apiSrv.URL+"/api/sync", "application/json", nil)
				if err != nil {
					t.Errorf("http post sync: %v", err)
					return
				}
				defer res.Body.Close()
				var r domain.SyncRun
				_ = json.NewDecoder(res.Body).Decode(&r)
				runs[idx] = &r
			} else {
				r, err := syncer.TriggerSync(context.Background(), "scheduled")
				if err != nil {
					t.Errorf("trigger sync: %v", err)
					return
				}
				runs[idx] = r
			}
		}(i)
	}
	wg.Wait()

	// Single-flight coalescing: 1 stars call + 4 Pass 1 batches (60 / 15) + 6 Pass 2 tag batches (60 / 10) = 11.
	if got := gh.requestCount.Load(); got != 11 {
		t.Fatalf("expected 11 GraphQL requests from single-flight run (1 stars + 4 pass1 + 6 pass2), got %d", got)
	}
	firstID := runs[0].ID
	for i, r := range runs {
		if r == nil || r.ID != firstID || r.ReposChecked != 60 {
			t.Fatalf("caller %d did not coalesce onto run %d: %+v", i, firstID, r)
		}
	}
}

func TestTicket03_StarsLifecycleExclusionsRedirectsAndFaultIsolation(t *testing.T) {
	gh := newFakeGitHub()
	gh.starsPerPage = 2
	now := time.Now().UTC()

	makeNode := func(name string, label string, archived bool) map[string]any {
		return map[string]any{
			"nameWithOwner": name,
			"description":   "Repo " + name,
			"url":           "https://github.com/" + name,
			"isArchived":    archived,
			"releases": map[string]any{
				"nodes": []map[string]any{
					{"tagName": label, "name": label, "publishedAt": now.Add(-2 * time.Hour).Format(time.RFC3339)},
				},
			},
		}
	}

	gh.stars = []fakeStar{
		{FullName: "org/star-public", IsPrivate: false},
		{FullName: "org/star-private", IsPrivate: true},
		{FullName: "org/star-archived", IsPrivate: false},
		{FullName: "org/both-custom-star", IsPrivate: false},
		{FullName: "org/to-exclude", IsPrivate: false},
	}
	gh.repos["org/star-public"] = makeNode("org/star-public", "v1.0.0", false)
	gh.repos["org/star-archived"] = makeNode("org/star-archived", "v0.4.0", true)
	gh.repos["org/both-custom-star"] = makeNode("org/both-custom-star", "v2.0.0", false)
	gh.repos["org/to-exclude"] = makeNode("org/to-exclude", "v1.1.0", false)
	gh.repos["org/custom-archived"] = makeNode("org/custom-archived", "v3.0.0", true)
	gh.repos["oldowner/renamed-tool"] = makeNode("newowner/renamed-tool", "v5.0.0", false)
	gh.repos["newowner/renamed-tool"] = makeNode("newowner/renamed-tool", "v5.0.0", false)
	gh.repos["org/will-404"] = makeNode("org/will-404", "v1.4.0", false)

	st, _, apiSrv, _ := setupTestEnv(t, gh)
	if err := st.UpsertGroup(domain.Group{ID: "core", Name: "Core", Order: 1}); err != nil {
		t.Fatal(err)
	}
	for _, in := range []store.CreateRepoInput{
		{FullName: "org/both-custom-star", GroupID: "core", Priority: 1, Note: "pinned"},
		{FullName: "org/custom-archived", GroupID: "core", Priority: 2},
		{FullName: "oldowner/renamed-tool", GroupID: "core", Priority: 1},
		{FullName: "org/will-404", GroupID: "core", Priority: 2},
	} {
		if _, err := st.UpsertCustomRepo(in); err != nil {
			t.Fatal(err)
		}
	}

	// Sync 1: imports stars (paginated 2/page), skips private, deduplicates custom+starred, follows redirect.
	res1, err := http.Post(apiSrv.URL+"/api/sync", "application/json", nil)
	if err != nil {
		t.Fatal(err)
	}
	res1.Body.Close()

	feed1Resp, err := http.Get(apiSrv.URL + "/api/feed")
	if err != nil {
		t.Fatal(err)
	}
	var feed1 domain.FeedResponse
	_ = json.NewDecoder(feed1Resp.Body).Decode(&feed1)
	feed1Resp.Body.Close()

	if feed1.Stats.ArchivedHidden != 1 {
		t.Fatalf("expected 1 hidden archived starred repo, got %d", feed1.Stats.ArchivedHidden)
	}

	byName := map[string]domain.TrackedRepo{}
	for _, r := range feed1.Repos {
		byName[r.FullName] = r
	}
	if _, ok := byName["org/star-private"]; ok {
		t.Fatal("private starred repo must be excluded when exclude_private=true")
	}
	if _, ok := byName["org/star-archived"]; ok {
		t.Fatal("archived starred repo must be hidden from default feed")
	}
	if r, ok := byName["org/custom-archived"]; !ok || !r.Archived {
		t.Fatalf("archived custom repo must stay visible with archived=true, got %+v", byName["org/custom-archived"])
	}
	if r, ok := byName["org/both-custom-star"]; !ok || r.Origin != domain.OriginCustomStarred || r.GroupID != "core" || r.Priority != 1 || r.Note != "pinned" {
		t.Fatalf("expected deduplicated custom+starred keeping manual fields, got %+v", r)
	}
	if _, ok := byName["newowner/renamed-tool"]; !ok {
		t.Fatalf("expected redirect canonical name newowner/renamed-tool, got keys %v", byName)
	}
	if _, ok := byName["oldowner/renamed-tool"]; ok {
		t.Fatal("old name should not remain duplicated after redirect")
	}

	// Check archived=all shows the archived starred repo too.
	allArchResp, _ := http.Get(apiSrv.URL + "/api/feed?archived=all")
	var allArchFeed domain.FeedResponse
	_ = json.NewDecoder(allArchResp.Body).Decode(&allArchFeed)
	allArchResp.Body.Close()
	if allArchFeed.Stats.VisibleRepos != feed1.Stats.VisibleRepos+1 {
		t.Fatalf("expected archived=all to include hidden archived star")
	}

	// Exclude org/to-exclude via API.
	toExclude := byName["org/to-exclude"]
	exReq, _ := http.NewRequest(http.MethodPost, fmt.Sprintf("%s/api/repos/%d/exclude", apiSrv.URL, toExclude.ID), bytes.NewBufferString(`{"reason":"noisy"}`))
	exResp, err := http.DefaultClient.Do(exReq)
	if err != nil {
		t.Fatal(err)
	}
	exResp.Body.Close()
	if exResp.StatusCode != http.StatusOK {
		t.Fatalf("exclude status = %d", exResp.StatusCode)
	}

	// Simulate unstar (remove org/star-public and org/both-custom-star from stars) + 404 error on org/will-404.
	gh.mu.Lock()
	gh.stars = []fakeStar{
		{FullName: "org/star-archived", IsPrivate: false},
		{FullName: "org/to-exclude", IsPrivate: false}, // still starred on GitHub, must stay skipped!
	}
	gh.aliasErrors["org/will-404"] = "Could not resolve to a Repository (404)"
	gh.mu.Unlock()

	res2, err := http.Post(apiSrv.URL+"/api/sync", "application/json", nil)
	if err != nil {
		t.Fatal(err)
	}
	var run2 domain.SyncRun
	_ = json.NewDecoder(res2.Body).Decode(&run2)
	res2.Body.Close()
	if run2.Status != "partial_error" || run2.ErrorsCount != 1 {
		t.Fatalf("expected partial_error with 1 error, got %+v", run2)
	}

	feed2Resp, _ := http.Get(apiSrv.URL + "/api/feed")
	var feed2 domain.FeedResponse
	_ = json.NewDecoder(feed2Resp.Body).Decode(&feed2)
	feed2Resp.Body.Close()

	byName2 := map[string]domain.TrackedRepo{}
	for _, r := range feed2.Repos {
		byName2[r.FullName] = r
	}
	if _, ok := byName2["org/star-public"]; ok {
		t.Fatal("unstarred pure starred repo should be removed")
	}
	if _, ok := byName2["org/to-exclude"]; ok {
		t.Fatal("excluded repo must not be re-imported while excluded")
	}
	if r, ok := byName2["org/both-custom-star"]; !ok || r.Origin != domain.OriginCustom {
		t.Fatalf("unstarred custom+starred must downgrade to custom and remain, got %+v", r)
	}
	if r, ok := byName2["org/will-404"]; !ok || r.Status != "error" || r.Latest == nil || r.Latest.Label != "v1.4.0" {
		t.Fatalf("404 repo must isolate error and preserve previous snapshot v1.4.0, got %+v", r)
	}

	// Un-exclude org/to-exclude and sync again -> returns!
	delExReq, _ := http.NewRequest(http.MethodDelete, apiSrv.URL+"/api/excluded?full_name=org/to-exclude", nil)
	delExResp, _ := http.DefaultClient.Do(delExReq)
	delExResp.Body.Close()
	if delExResp.StatusCode != http.StatusOK {
		t.Fatalf("un-exclude status = %d", delExResp.StatusCode)
	}
	res3, _ := http.Post(apiSrv.URL+"/api/sync", "application/json", nil)
	res3.Body.Close()

	feed3Resp, _ := http.Get(apiSrv.URL + "/api/feed")
	var feed3 domain.FeedResponse
	_ = json.NewDecoder(feed3Resp.Body).Decode(&feed3)
	feed3Resp.Body.Close()
	foundRestored := false
	for _, r := range feed3.Repos {
		if r.FullName == "org/to-exclude" {
			foundRestored = true
		}
	}
	if !foundRestored {
		t.Fatal("un-excluded starred repo should be tracked again after sync")
	}
}

func TestTicket03_SettingsValidation(t *testing.T) {
	gh := newFakeGitHub()
	_, _, apiSrv, _ := setupTestEnv(t, gh)

	// Reject < 30 minutes interval.
	badReq, _ := http.NewRequest(http.MethodPatch, apiSrv.URL+"/api/settings", bytes.NewBufferString(`{"sync_interval_minutes":15}`))
	badResp, err := http.DefaultClient.Do(badReq)
	if err != nil {
		t.Fatal(err)
	}
	badResp.Body.Close()
	if badResp.StatusCode != http.StatusBadRequest {
		t.Fatalf("expected 400 for interval < 30m, got %d", badResp.StatusCode)
	}

	// Accept valid update.
	okReq, _ := http.NewRequest(http.MethodPatch, apiSrv.URL+"/api/settings", bytes.NewBufferString(`{"sync_interval_minutes":45,"exclude_private":false}`))
	okResp, err := http.DefaultClient.Do(okReq)
	if err != nil {
		t.Fatal(err)
	}
	var updated domain.Settings
	_ = json.NewDecoder(okResp.Body).Decode(&updated)
	okResp.Body.Close()
	if okResp.StatusCode != http.StatusOK || updated.SyncIntervalMinutes != 45 || updated.ExcludePrivate {
		t.Fatalf("unexpected updated settings: status=%d %+v", okResp.StatusCode, updated)
	}
}

func TestTicket04_UpdateHistoryAndCentralizedSeenMarkers(t *testing.T) {
	gh := newFakeGitHub()
	now := time.Now().UTC()

	// Repo 1: P1 with 6 historical releases (newest 2 days ago -> Unread on bootstrap) + full release notes.
	var releases []map[string]any
	for i := 6; i >= 1; i-- {
		releases = append(releases, map[string]any{
			"tagName":     fmt.Sprintf("v1.%d.0", i),
			"name":        fmt.Sprintf("Release 1.%d.0", i),
			"description": fmt.Sprintf("## Full Notes for 1.%d.0\n\nDetailed changelog body #%d", i, i),
			"url":         fmt.Sprintf("https://github.com/org/fresh-history/releases/tag/v1.%d.0", i),
			"publishedAt": now.Add(-time.Duration(7-i+1) * 24 * time.Hour).Format(time.RFC3339),
		})
	}
	gh.repos["org/fresh-history"] = map[string]any{
		"nameWithOwner": "org/fresh-history",
		"url":           "https://github.com/org/fresh-history",
		"releases":      map[string]any{"nodes": releases},
		"defaultBranchRef": map[string]any{
			"name": "main",
			"target": map[string]any{
				"abbreviatedOid": "111aaaa", "messageHeadline": "initial commit",
				"committedDate": now.Add(-12 * time.Hour).Format(time.RFC3339),
			},
		},
	}

	// Repo 2: Old release (20 days ago -> Seen on bootstrap).
	gh.repos["org/old-release"] = map[string]any{
		"nameWithOwner": "org/old-release",
		"url":           "https://github.com/org/old-release",
		"releases": map[string]any{
			"nodes": []map[string]any{
				{"tagName": "v0.5.0", "name": "Old 0.5.0", "publishedAt": now.Add(-20 * 24 * time.Hour).Format(time.RFC3339)},
			},
		},
	}

	// Repo 3: Recent release in another group for bulk seen testing.
	gh.repos["org/other-group-fresh"] = map[string]any{
		"nameWithOwner": "org/other-group-fresh",
		"url":           "https://github.com/org/other-group-fresh",
		"releases": map[string]any{
			"nodes": []map[string]any{
				{"tagName": "v3.0.0", "name": "3.0.0", "publishedAt": now.Add(-6 * time.Hour).Format(time.RFC3339)},
			},
		},
	}

	st, _, apiSrv, _ := setupTestEnv(t, gh)
	if err := st.UpsertGroup(domain.Group{ID: "core", Name: "Core", Order: 1}); err != nil {
		t.Fatal(err)
	}
	if err := st.UpsertGroup(domain.Group{ID: "dev", Name: "Dev", Order: 2}); err != nil {
		t.Fatal(err)
	}
	rFresh, _ := st.UpsertCustomRepo(store.CreateRepoInput{FullName: "org/fresh-history", GroupID: "core", Priority: 1})
	_, _ = st.UpsertCustomRepo(store.CreateRepoInput{FullName: "org/old-release", GroupID: "core", Priority: 2})
	_, _ = st.UpsertCustomRepo(store.CreateRepoInput{FullName: "org/other-group-fresh", GroupID: "dev", Priority: 2})

	res1, _ := http.Post(apiSrv.URL+"/api/sync", "application/json", nil)
	res1.Body.Close()

	// Check bootstrap Unread counts: fresh-history (2d old -> Unread), old-release (20d old -> Seen), other-group-fresh (6h -> Unread).
	feed1Resp, _ := http.Get(apiSrv.URL + "/api/feed")
	var feed1 domain.FeedResponse
	_ = json.NewDecoder(feed1Resp.Body).Decode(&feed1)
	feed1Resp.Body.Close()

	if feed1.Stats.UnreadTotal != 2 || feed1.Stats.P1Unread != 1 {
		t.Fatalf("expected UnreadTotal=2 P1Unread=1 on bootstrap, got %+v", feed1.Stats)
	}

	// Verify Update history endpoint returns at most MaxRepoUpdates (5) releases with full Markdown body.
	upResp, err := http.Get(fmt.Sprintf("%s/api/repos/%d/updates", apiSrv.URL, rFresh.ID))
	if err != nil {
		t.Fatal(err)
	}
	var upPayload struct {
		Updates []domain.Update `json:"updates"`
	}
	_ = json.NewDecoder(upResp.Body).Decode(&upPayload)
	upResp.Body.Close()
	if len(upPayload.Updates) != 5 || !strings.Contains(upPayload.Updates[0].Body, "## Full Notes for 1.6.0") || upPayload.Updates[4].Label != "v1.2.0" {
		t.Fatalf("expected 5 newest updates with full body (v1.6.0..v1.2.0), got len=%d updates=%+v", len(upPayload.Updates), upPayload.Updates)
	}

	// Mark fresh-history as seen via POST /api/repos/:id/seen.
	seenResp, _ := http.Post(fmt.Sprintf("%s/api/repos/%d/seen", apiSrv.URL, rFresh.ID), "application/json", nil)
	var seenRepo domain.TrackedRepo
	_ = json.NewDecoder(seenResp.Body).Decode(&seenRepo)
	seenResp.Body.Close()
	if seenRepo.Unread || seenRepo.SeenLabel != "v1.6.0" {
		t.Fatalf("expected fresh-history seen at v1.6.0, got %+v", seenRepo)
	}

	// Sync again with ONLY a new Default Branch Activity commit (no new release) -> must STAY seen!
	gh.mu.Lock()
	gh.repos["org/fresh-history"]["defaultBranchRef"] = map[string]any{
		"name": "main",
		"target": map[string]any{
			"abbreviatedOid": "222bbbb", "messageHeadline": "chore: update readme",
			"committedDate": now.Format(time.RFC3339),
		},
	}
	gh.mu.Unlock()
	res2, _ := http.Post(apiSrv.URL+"/api/sync", "application/json", nil)
	res2.Body.Close()

	feed2Resp, _ := http.Get(apiSrv.URL + "/api/feed")
	var feed2 domain.FeedResponse
	_ = json.NewDecoder(feed2Resp.Body).Decode(&feed2)
	feed2Resp.Body.Close()
	for _, r := range feed2.Repos {
		if r.ID == rFresh.ID && r.Unread {
			t.Fatal("default branch commit alone must NOT mark a release-tracked repo as Unread")
		}
	}

	// Now publish a new release v1.7.0 -> must flip back to Unread, stay capped at 5 newest (v1.7.0..v1.3.0), and prune v1.2.0.
	gh.mu.Lock()
	newReleases := append([]map[string]any{{
		"tagName": "v1.7.0", "name": "Release 1.7.0", "description": "Brand new release",
		"url": "https://github.com/org/fresh-history/releases/tag/v1.7.0", "publishedAt": now.Format(time.RFC3339),
	}}, releases...)
	gh.repos["org/fresh-history"]["releases"] = map[string]any{"nodes": newReleases}
	gh.mu.Unlock()

	res3, _ := http.Post(apiSrv.URL+"/api/sync", "application/json", nil)
	res3.Body.Close()

	upResp3, _ := http.Get(fmt.Sprintf("%s/api/repos/%d/updates", apiSrv.URL, rFresh.ID))
	var upPayload3 struct {
		Updates []domain.Update `json:"updates"`
	}
	_ = json.NewDecoder(upResp3.Body).Decode(&upPayload3)
	upResp3.Body.Close()
	if len(upPayload3.Updates) != 5 || upPayload3.Updates[0].Label != "v1.7.0" || upPayload3.Updates[4].Label != "v1.3.0" {
		t.Fatalf("expected 5 pruned updates (v1.7.0..v1.3.0), got len=%d updates=%+v", len(upPayload3.Updates), upPayload3.Updates)
	}

	// Bulk mark seen by group "dev" -> clears other-group-fresh while keeping core's v1.7.0 unread.
	bulkResp, _ := http.Post(apiSrv.URL+"/api/seen/bulk", "application/json", bytes.NewBufferString(`{"group":"dev"}`))
	var bulkRes struct {
		MarkedCount int `json:"marked_count"`
	}
	_ = json.NewDecoder(bulkResp.Body).Decode(&bulkRes)
	bulkResp.Body.Close()
	if bulkRes.MarkedCount != 1 {
		t.Fatalf("expected 1 repo marked in dev group, got %d", bulkRes.MarkedCount)
	}

	feed4Resp, _ := http.Get(apiSrv.URL + "/api/feed")
	var feed4 domain.FeedResponse
	_ = json.NewDecoder(feed4Resp.Body).Decode(&feed4)
	feed4Resp.Body.Close()
	if feed4.Stats.UnreadTotal != 1 || feed4.Stats.P1Unread != 1 {
		t.Fatalf("expected UnreadTotal=1 P1Unread=1 after dev bulk seen, got %+v", feed4.Stats)
	}
}

func TestTicket05_CRUDRefreshFTS5AndConfigYAML(t *testing.T) {
	gh := newFakeGitHub()
	now := time.Now().UTC()

	gh.stars = []fakeStar{{FullName: "starred/tool", IsPrivate: false}}
	gh.repos["starred/tool"] = map[string]any{
		"nameWithOwner":   "starred/tool",
		"description":     "Awesome C# desktop utility",
		"url":             "https://github.com/starred/tool",
		"primaryLanguage": map[string]any{"name": "C#"},
		"releases": map[string]any{
			"nodes": []map[string]any{
				{"tagName": "v1.0.0", "name": "1.0.0", "publishedAt": now.Add(-2 * time.Hour).Format(time.RFC3339)},
			},
		},
	}
	gh.repos["manual/cli"] = map[string]any{
		"nameWithOwner": "manual/cli",
		"description":   "Fast streaming parser in Rust",
		"url":           "https://github.com/manual/cli",
		"releases": map[string]any{
			"nodes": []map[string]any{
				{"tagName": "v2.0.0", "name": "2.0.0", "publishedAt": now.Add(-10 * 24 * time.Hour).Format(time.RFC3339)},
			},
		},
	}

	_, _, apiSrv, _ := setupTestEnv(t, gh)

	// 1. Group CRUD.
	gRes, _ := http.Post(apiSrv.URL+"/api/groups", "application/json", bytes.NewBufferString(`{"id":"core","name":"Core Tools","order":1,"color":"#ef4444"}`))
	gRes.Body.Close()
	if gRes.StatusCode != http.StatusCreated {
		t.Fatalf("create group status = %d", gRes.StatusCode)
	}
	gPatchReq, _ := http.NewRequest(http.MethodPatch, apiSrv.URL+"/api/groups/core", bytes.NewBufferString(`{"name":"Core Apps","order":0}`))
	gPatchResp, _ := http.DefaultClient.Do(gPatchReq)
	gPatchResp.Body.Close()
	if gPatchResp.StatusCode != http.StatusOK {
		t.Fatalf("patch group status = %d", gPatchResp.StatusCode)
	}

	// 2. Add custom repo via API & sync.
	cRes, _ := http.Post(apiSrv.URL+"/api/repos", "application/json", bytes.NewBufferString(`{"repo":"manual/cli","group":"core","priority":2,"update_cmd":"cargo install cli","note":"daily parser"}`))
	var createdRepo domain.TrackedRepo
	_ = json.NewDecoder(cRes.Body).Decode(&createdRepo)
	cRes.Body.Close()
	if cRes.StatusCode != http.StatusCreated || createdRepo.ID == 0 {
		t.Fatalf("create repo failed: status=%d %+v", cRes.StatusCode, createdRepo)
	}

	syncRes, _ := http.Post(apiSrv.URL+"/api/sync", "application/json", nil)
	syncRes.Body.Close()

	// 3. Inline PATCH on starred/tool upgrades starred -> custom+starred.
	fResp, _ := http.Get(apiSrv.URL + "/api/feed")
	var feed domain.FeedResponse
	_ = json.NewDecoder(fResp.Body).Decode(&feed)
	fResp.Body.Close()
	var starredID int64
	for _, r := range feed.Repos {
		if r.FullName == "starred/tool" {
			starredID = r.ID
		}
	}
	if starredID == 0 {
		t.Fatal("starred/tool not found after sync")
	}
	pReq, _ := http.NewRequest(http.MethodPatch, fmt.Sprintf("%s/api/repos/%d", apiSrv.URL, starredID), bytes.NewBufferString(`{"group":"core","priority":1,"note":"promoted star"}`))
	pResp, _ := http.DefaultClient.Do(pReq)
	var patched domain.TrackedRepo
	_ = json.NewDecoder(pResp.Body).Decode(&patched)
	pResp.Body.Close()
	if patched.Origin != domain.OriginCustomStarred || patched.Priority != 1 || patched.GroupID != "core" {
		t.Fatalf("expected starred->custom+starred upgrade, got %+v", patched)
	}

	// 4. Single-repo refresh updates only manual/cli without full sync.
	gh.mu.Lock()
	gh.repos["manual/cli"]["releases"] = map[string]any{
		"nodes": []map[string]any{
			{"tagName": "v2.1.0", "name": "2.1.0", "publishedAt": now.Add(-10 * time.Minute).Format(time.RFC3339)},
		},
	}
	reqBefore := gh.requestCount.Load()
	gh.mu.Unlock()

	refResp, _ := http.Post(fmt.Sprintf("%s/api/repos/%d/refresh", apiSrv.URL, createdRepo.ID), "application/json", nil)
	var refreshed domain.TrackedRepo
	_ = json.NewDecoder(refResp.Body).Decode(&refreshed)
	refResp.Body.Close()
	if refreshed.Latest == nil || refreshed.Latest.Label != "v2.1.0" {
		t.Fatalf("single-repo refresh did not update to v2.1.0: %+v", refreshed.Latest)
	}
	if gh.requestCount.Load()-reqBefore != 1 {
		t.Fatalf("expected exactly 1 GraphQL request for single-repo refresh")
	}

	// 5. FTS5 search (including punctuation like slash and C#) + query filters.
	for _, q := range []string{"streaming", "promoted", "manual/cli", "C#"} {
		sResp, _ := http.Get(apiSrv.URL + "/api/feed?q=" + strings.ReplaceAll(q, "#", "%23"))
		var sFeed domain.FeedResponse
		_ = json.NewDecoder(sResp.Body).Decode(&sFeed)
		sResp.Body.Close()
		if len(sFeed.Repos) != 1 {
			t.Fatalf("search %q expected 1 match, got %d", q, len(sFeed.Repos))
		}
	}

	// Filter by sort=recent & since=24h -> both manual/cli (10m ago) and starred/tool (2h ago) match, manual/cli first.
	recResp, _ := http.Get(apiSrv.URL + "/api/feed?since=24h&sort=recent")
	var recFeed domain.FeedResponse
	_ = json.NewDecoder(recResp.Body).Decode(&recFeed)
	recResp.Body.Close()
	if len(recFeed.Repos) != 2 || recFeed.Repos[0].FullName != "manual/cli" {
		t.Fatalf("expected recent sort with manual/cli first, got %+v", recFeed.Repos)
	}

	// 6. Export config.yaml and verify zero secrets.
	expResp, _ := http.Get(apiSrv.URL + "/api/config/export")
	yamlBytes, _ := io.ReadAll(expResp.Body)
	expResp.Body.Close()
	yamlStr := string(yamlBytes)
	if !strings.Contains(yamlStr, "manual/cli") || !strings.Contains(yamlStr, "starred/tool") {
		t.Fatalf("exported YAML missing custom repos:\n%s", yamlStr)
	}
	if strings.Contains(yamlStr, "ghp_secret_test_token") {
		t.Fatal("exported YAML leaked GITHUB_TOKEN")
	}

	// 7. Delete group "core" reassigning repos back to "stars", then re-import exported YAML into a fresh server.
	delGReq, _ := http.NewRequest(http.MethodDelete, apiSrv.URL+"/api/groups/core?reassign_to=stars", nil)
	delGResp, _ := http.DefaultClient.Do(delGReq)
	delGResp.Body.Close()
	if delGResp.StatusCode != http.StatusOK {
		t.Fatalf("delete group status = %d", delGResp.StatusCode)
	}

	_, _, apiSrv2, _ := setupTestEnv(t, gh)
	impResp, _ := http.Post(apiSrv2.URL+"/api/config/import", "application/yaml", bytes.NewReader(yamlBytes))
	impResp.Body.Close()
	if impResp.StatusCode != http.StatusOK {
		t.Fatalf("import config.yaml status = %d", impResp.StatusCode)
	}
	f2Resp, _ := http.Get(apiSrv2.URL + "/api/feed")
	var f2 domain.FeedResponse
	_ = json.NewDecoder(f2Resp.Body).Decode(&f2)
	f2Resp.Body.Close()
	if len(f2.Repos) != 2 || len(f2.Groups) != 2 {
		t.Fatalf("expected 2 repos and 2 groups after config.yaml import, got repos=%d groups=%d", len(f2.Repos), len(f2.Groups))
	}
}

func TestTicket06_OptionalAuthTokenAndCORS(t *testing.T) {
	gh := newFakeGitHub()

	// 1. Auth disabled when AUTH_TOKEN is unset.
	_, _, openSrv, _ := setupTestEnv(t, gh)
	stResp, _ := http.Get(openSrv.URL + "/api/auth/status")
	var openStatus struct {
		Enabled       bool `json:"enabled"`
		Authenticated bool `json:"authenticated"`
	}
	_ = json.NewDecoder(stResp.Body).Decode(&openStatus)
	stResp.Body.Close()
	if openStatus.Enabled || !openStatus.Authenticated {
		t.Fatalf("expected auth disabled & authenticated when AUTH_TOKEN unset: %+v", openStatus)
	}
	openFeed, _ := http.Get(openSrv.URL + "/api/feed")
	openFeed.Body.Close()
	if openFeed.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 without auth token, got %d", openFeed.StatusCode)
	}

	// 2. Auth enabled when AUTH_TOKEN is set.
	ghSrv := httptest.NewServer(gh)
	t.Cleanup(ghSrv.Close)
	st, err := store.Open(filepath.Join(t.TempDir(), "auth.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = st.Close() })
	client := collector.NewClient(ghSrv.URL, "ghp_tok", ghSrv.Client())
	syncer := collector.NewSyncer(st, client)
	srv := server.New(st, syncer, server.Config{
		AuthToken:   "super-secret-auth-token",
		CORSOrigins: []string{"chrome-extension://*", "https://dash.example.com"},
	})
	authSrv := httptest.NewServer(srv.Handler())
	t.Cleanup(authSrv.Close)

	// Unauthenticated /api/feed -> 401.
	unauthResp, _ := http.Get(authSrv.URL + "/api/feed")
	unauthResp.Body.Close()
	if unauthResp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401 unauthenticated, got %d", unauthResp.StatusCode)
	}

	// Wrong token login -> 401.
	badLogin, _ := http.Post(authSrv.URL+"/api/auth/login", "application/json", bytes.NewBufferString(`{"token":"wrong"}`))
	badLogin.Body.Close()
	if badLogin.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401 on wrong token, got %d", badLogin.StatusCode)
	}

	// Valid login -> HttpOnly cookie authenticates /api/feed; logout clears access.
	jar, _ := cookiejar.New(nil)
	cookieClient := &http.Client{Jar: jar}
	goodLogin, err := cookieClient.Post(authSrv.URL+"/api/auth/login", "application/json", bytes.NewBufferString(`{"token":"super-secret-auth-token"}`))
	if err != nil {
		t.Fatal(err)
	}
	var foundHttpOnly bool
	for _, c := range goodLogin.Cookies() {
		if c.Name == "foss_tracker_session" && c.HttpOnly && c.Value != "super-secret-auth-token" {
			foundHttpOnly = true
		}
	}
	goodLogin.Body.Close()
	if goodLogin.StatusCode != http.StatusOK || !foundHttpOnly {
		t.Fatalf("expected 200 with HttpOnly signed session cookie")
	}

	cookieFeed, _ := cookieClient.Get(authSrv.URL + "/api/feed")
	cookieFeed.Body.Close()
	if cookieFeed.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 with session cookie, got %d", cookieFeed.StatusCode)
	}

	logoutResp, _ := cookieClient.Post(authSrv.URL+"/api/auth/logout", "application/json", nil)
	logoutResp.Body.Close()
	afterLogout, _ := cookieClient.Get(authSrv.URL + "/api/feed")
	afterLogout.Body.Close()
	if afterLogout.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401 after logout, got %d", afterLogout.StatusCode)
	}

	// Bearer token authenticates without cookies.
	bearerReq, _ := http.NewRequest(http.MethodGet, authSrv.URL+"/api/feed", nil)
	bearerReq.Header.Set("Authorization", "Bearer super-secret-auth-token")
	bearerResp, _ := http.DefaultClient.Do(bearerReq)
	bearerResp.Body.Close()
	if bearerResp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 with Bearer token, got %d", bearerResp.StatusCode)
	}

	// CORS preflight for chrome-extension origin.
	preReq, _ := http.NewRequest(http.MethodOptions, authSrv.URL+"/api/feed", nil)
	preReq.Header.Set("Origin", "chrome-extension://abcdef123456")
	preReq.Header.Set("Access-Control-Request-Method", "GET")
	preResp, _ := http.DefaultClient.Do(preReq)
	preResp.Body.Close()
	if preResp.StatusCode != http.StatusNoContent {
		t.Fatalf("expected 204 preflight, got %d", preResp.StatusCode)
	}
	if got := preResp.Header.Get("Access-Control-Allow-Origin"); got != "chrome-extension://abcdef123456" {
		t.Fatalf("unexpected Access-Control-Allow-Origin: %q", got)
	}
}

func TestDocsTicket01_StarterConfigYAMLExampleImportsCleanly(t *testing.T) {
	raw, err := os.ReadFile(filepath.Join("..", "..", "config", "config.yaml.example"))
	if err != nil {
		t.Fatalf("read config/config.yaml.example: %v", err)
	}

	_, _, apiSrv, _ := setupTestEnv(t, newFakeGitHub())
	resp, err := http.Post(apiSrv.URL+"/api/config/import", "application/x-yaml", bytes.NewReader(raw))
	if err != nil {
		t.Fatalf("post config import: %v", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		body, _ := io.ReadAll(resp.Body)
		t.Fatalf("expected 200 on config import, got %d: %s", resp.StatusCode, string(body))
	}

	// Verify Settings from starter config.
	settingsResp, _ := http.Get(apiSrv.URL + "/api/settings")
	var settings domain.Settings
	_ = json.NewDecoder(settingsResp.Body).Decode(&settings)
	settingsResp.Body.Close()
	if !settings.StarsEnabled || settings.StarsDefaultGroup != "stars" || settings.StarsDefaultPrio != 3 || !settings.ExcludePrivate || settings.SyncIntervalMinutes != 180 {
		t.Fatalf("unexpected imported settings: %+v", settings)
	}

	// Verify Groups from starter config.
	grpResp, _ := http.Get(apiSrv.URL + "/api/groups")
	var grpWrap struct {
		Groups []domain.Group `json:"groups"`
	}
	_ = json.NewDecoder(grpResp.Body).Decode(&grpWrap)
	grpResp.Body.Close()
	if len(grpWrap.Groups) < 4 {
		t.Fatalf("expected >= 4 groups, got %d", len(grpWrap.Groups))
	}
	gotGroups := make(map[string]domain.Group, len(grpWrap.Groups))
	for _, g := range grpWrap.Groups {
		gotGroups[g.ID] = g
	}
	for _, id := range []string{"core", "dev", "ai", "stars"} {
		if _, ok := gotGroups[id]; !ok {
			t.Fatalf("missing group %q in imported config", id)
		}
	}

	// Verify Excluded Repos from starter config.
	exResp, _ := http.Get(apiSrv.URL + "/api/excluded")
	var exWrap struct {
		Excluded []domain.ExcludedRepo `json:"excluded"`
	}
	_ = json.NewDecoder(exResp.Body).Decode(&exWrap)
	exResp.Body.Close()
	if len(exWrap.Excluded) != 1 || exWrap.Excluded[0].FullName != "example-org/noisy-repo" {
		t.Fatalf("unexpected excluded repos: %+v", exWrap.Excluded)
	}

	// Verify custom Tracked Repos covering all 4 Track Modes.
	feedResp, _ := http.Get(apiSrv.URL + "/api/feed")
	var feed domain.FeedResponse
	_ = json.NewDecoder(feedResp.Body).Decode(&feed)
	feedResp.Body.Close()
	reposByName := make(map[string]domain.TrackedRepo, len(feed.Repos))
	for _, r := range feed.Repos {
		reposByName[r.FullName] = r
	}
	if r, ok := reposByName["jdx/mise"]; !ok || r.TrackMode != domain.TrackAuto || r.UpdateCmd != "mise self-update" || r.Note != "Runtime & task manager" {
		t.Fatalf("unexpected jdx/mise row: %+v (ok=%v)", r, ok)
	}
	if r, ok := reposByName["astral-sh/uv"]; !ok || r.TrackMode != domain.TrackRelease || !r.IncludePrereleases || r.UpdateCmd != "uv self update" {
		t.Fatalf("unexpected astral-sh/uv row: %+v (ok=%v)", r, ok)
	}
	if r, ok := reposByName["cli/cli"]; !ok || r.TrackMode != domain.TrackTag || r.Priority != 2 {
		t.Fatalf("unexpected cli/cli row: %+v (ok=%v)", r, ok)
	}
	if r, ok := reposByName["neovim/neovim"]; !ok || r.TrackMode != domain.TrackCommit || r.BranchOverride != "master" {
		t.Fatalf("unexpected neovim/neovim row: %+v (ok=%v)", r, ok)
	}
}

func TestBoundedHistoryStartupPruneAndPrereleaseSafety(t *testing.T) {
	now := time.Now().UTC().Truncate(time.Second)

	// 1. Verify startup DB pruning trims >MaxRepoUpdates (5) excess rows across multiple repos without touching curation.
	dbPath := filepath.Join(t.TempDir(), "legacy.db")
	st, err := store.Open(dbPath)
	if err != nil {
		t.Fatal(err)
	}
	if err := st.UpsertGroup(domain.Group{ID: "core", Name: "Core", Order: 1}); err != nil {
		t.Fatal(err)
	}
	r1, err := st.UpsertCustomRepo(store.CreateRepoInput{FullName: "org/legacy-one", GroupID: "core", Priority: 1, Note: "Keep note"})
	if err != nil {
		t.Fatal(err)
	}
	r2, err := st.UpsertCustomRepo(store.CreateRepoInput{FullName: "org/legacy-two", GroupID: "core", Priority: 2})
	if err != nil {
		t.Fatal(err)
	}
	if err := st.Close(); err != nil {
		t.Fatal(err)
	}

	rawDB, err := sql.Open("sqlite", dbPath)
	if err != nil {
		t.Fatal(err)
	}
	for _, rid := range []int64{r1.ID, r2.ID} {
		for i := 1; i <= 8; i++ {
			if _, err := rawDB.Exec(`
				INSERT INTO repo_updates (repo_id, kind, label, title, published_at, url)
				VALUES (?, 'release', ?, ?, ?, ?)
			`, rid, fmt.Sprintf("v1.%d.0", i), fmt.Sprintf("Release 1.%d.0", i),
				now.Add(-time.Duration(9-i)*24*time.Hour).Format(time.RFC3339),
				fmt.Sprintf("https://github.com/org/repo/releases/tag/v1.%d.0", i)); err != nil {
				t.Fatal(err)
			}
		}
	}
	_ = rawDB.Close()

	reopened, err := store.Open(dbPath)
	if err != nil {
		t.Fatalf("reopen store with excess history failed: %v", err)
	}
	defer reopened.Close()

	for _, rid := range []int64{r1.ID, r2.ID} {
		ups, err := reopened.GetRepoUpdates(rid)
		if err != nil {
			t.Fatal(err)
		}
		if len(ups) != domain.MaxRepoUpdates || ups[0].Label != "v1.8.0" || ups[4].Label != "v1.4.0" {
			t.Fatalf("expected repo %d pruned to newest 5 (v1.8.0..v1.4.0), got len=%d ups=%+v", rid, len(ups), ups)
		}
	}
	keptRepo, err := reopened.GetTrackedRepo(r1.ID)
	if err != nil || keptRepo.Note != "Keep note" || keptRepo.Priority != 1 {
		t.Fatalf("expected user curation untouched after prune, got repo=%+v err=%v", keptRepo, err)
	}

	// 2. Verify pre-release filtering safety: 6 newer pre-releases + stable release in top 10 still resolves stable.
	gh := newFakeGitHub()
	var nodes []map[string]any
	for i := 6; i >= 1; i-- {
		nodes = append(nodes, map[string]any{
			"tagName":      fmt.Sprintf("v2.0.0-rc.%d", i),
			"name":         fmt.Sprintf("v2.0.0-rc.%d", i),
			"isPrerelease": true,
			"publishedAt":  now.Add(-time.Duration(7-i) * time.Hour).Format(time.RFC3339),
			"url":          fmt.Sprintf("https://github.com/org/stable-finder/releases/tag/v2.0.0-rc.%d", i),
		})
	}
	for i := 5; i >= 1; i-- {
		nodes = append(nodes, map[string]any{
			"tagName":      fmt.Sprintf("v1.%d.0", i),
			"name":         fmt.Sprintf("Stable 1.%d.0", i),
			"isPrerelease": false,
			"publishedAt":  now.Add(-time.Duration(10+6-i) * 24 * time.Hour).Format(time.RFC3339),
			"url":          fmt.Sprintf("https://github.com/org/stable-finder/releases/tag/v1.%d.0", i),
		})
	}
	// Fake GitHub serves first 10 nodes matching GraphQL releases(first: 10).
	gh.repos["org/stable-finder"] = map[string]any{
		"nameWithOwner": "org/stable-finder",
		"url":           "https://github.com/org/stable-finder",
		"releases":      map[string]any{"nodes": nodes[:10]},
	}

	st2, _, apiSrv2, _ := setupTestEnv(t, gh)
	if err := st2.UpsertGroup(domain.Group{ID: "core", Name: "Core", Order: 1}); err != nil {
		t.Fatal(err)
	}
	rStable, err := st2.UpsertCustomRepo(store.CreateRepoInput{FullName: "org/stable-finder", GroupID: "core", Priority: 1, IncludePrereleases: false})
	if err != nil {
		t.Fatal(err)
	}

	syncRes, err := http.Post(apiSrv2.URL+"/api/sync", "application/json", nil)
	if err != nil {
		t.Fatal(err)
	}
	syncRes.Body.Close()

	updatedStable, err := st2.GetTrackedRepo(rStable.ID)
	if err != nil {
		t.Fatal(err)
	}
	if updatedStable.Latest == nil || updatedStable.Latest.Label != "v1.5.0" {
		t.Fatalf("expected Latest Update v1.5.0 ahead of 6 pre-releases, got %+v", updatedStable.Latest)
	}
}
