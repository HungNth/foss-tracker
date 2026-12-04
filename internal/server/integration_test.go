package server_test

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/nth/github-foss-tracker/internal/collector"
	"github.com/nth/github-foss-tracker/internal/domain"
	"github.com/nth/github-foss-tracker/internal/server"
	"github.com/nth/github-foss-tracker/internal/store"
)

type fakeGitHubHandler struct {
	mu           sync.Mutex
	requests     []string
	authHeaders  []string
	repos        map[string]map[string]any
	aliasErrors  map[string]string // fullName -> error message
	batchDelay   time.Duration
	requestCount atomic.Int32
}

func newFakeGitHub() *fakeGitHubHandler {
	return &fakeGitHubHandler{
		repos:       make(map[string]map[string]any),
		aliasErrors: make(map[string]string),
	}
}

var aliasRe = regexp.MustCompile(`(r\d+):\s*repository\(owner:\s*"([^"]+)",\s*name:\s*"([^"]+)"\)`)

func (f *fakeGitHubHandler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if f.batchDelay > 0 {
		time.Sleep(f.batchDelay)
	}
	var body struct {
		Query string `json:"query"`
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

	if strings.Contains(body.Query, "BatchRepos") {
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
	// Seed 60 repos -> batch size 50 => 2 GraphQL requests per Sync Run.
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

	// Single-flight coalescing: only 2 batch GraphQL calls total (60 repos / 50 per batch), not 8.
	if got := gh.requestCount.Load(); got != 2 {
		t.Fatalf("expected 2 batched GraphQL requests from single-flight run, got %d", got)
	}
	firstID := runs[0].ID
	for i, r := range runs {
		if r == nil || r.ID != firstID || r.ReposChecked != 60 {
			t.Fatalf("caller %d did not coalesce onto run %d: %+v", i, firstID, r)
		}
	}
}
