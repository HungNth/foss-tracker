package server_test

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/modelcontextprotocol/go-sdk/mcp"
	_ "modernc.org/sqlite"

	"github.com/HungNth/foss-tracker/internal/collector"
	"github.com/HungNth/foss-tracker/internal/configsync"
	"github.com/HungNth/foss-tracker/internal/domain"
	"github.com/HungNth/foss-tracker/internal/server"
	"github.com/HungNth/foss-tracker/internal/store"
)

func TestHomepageURL_SyncOverrideConfigMCPAndMigration(t *testing.T) {
	gh := newFakeGitHub()
	now := time.Date(2026, 12, 11, 10, 0, 0, 0, time.UTC)

	makeNode := func(full, homepage string) map[string]any {
		return map[string]any{
			"nameWithOwner":  full,
			"description":    "Repo " + full,
			"url":            "https://github.com/" + full,
			"homepageUrl":    homepage,
			"stargazerCount": 500,
		}
	}

	gh.repos["org/synced-site"] = makeNode("org/synced-site", "https://docs.example.dev/guide")
	gh.repos["org/bare-domain"] = makeNode("org/bare-domain", "astro.build")
	gh.repos["org/unsafe-upstream"] = makeNode("org/unsafe-upstream", "javascript:alert(1)")
	gh.repos["org/starred-site"] = makeNode("org/starred-site", "https://original.example.com")
	gh.repos["org/starred-bulk"] = makeNode("org/starred-bulk", "")
	gh.repos["org/starred-bad"] = makeNode("org/starred-bad", "")
	gh.stars = []fakeStar{
		{FullName: "org/starred-site"},
		{FullName: "org/starred-bulk"},
		{FullName: "org/starred-bad"},
	}

	gistID := "aa00bb11cc22dd33ee44ff5566778899"
	gistFull := "alice/" + gistID
	gh.addGist(fakeGist{
		Owner:       "alice",
		ID:          gistID,
		Description: "Gist with guide",
		PushedAt:    now,
		IsPublic:    true,
		Files:       map[string]string{"guide.md": "Markdown"},
		Commits:     []fakeGistCommit{{Version: "1111222233334444555566667777888899990000", CommittedAt: now, Additions: 5}},
	})

	ghSrv := httptest.NewServer(gh)
	defer ghSrv.Close()

	tmpDir := t.TempDir()
	dbPath := filepath.Join(tmpDir, "homepage.db")
	cfgPath := filepath.Join(tmpDir, "config.yaml")

	st, err := store.Open(dbPath)
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()

	for _, name := range []string{"org/synced-site", "org/bare-domain", "org/unsafe-upstream"} {
		if _, err := st.UpsertCustomRepo(store.CreateRepoInput{FullName: name, GroupID: "stars", Priority: 2}); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := st.UpsertCustomRepo(store.CreateRepoInput{Kind: domain.ItemGist, FullName: gistFull, GroupID: "stars", Priority: 2}); err != nil {
		t.Fatal(err)
	}

	client := collector.NewClient(ghSrv.URL, "ghp_tok", ghSrv.Client())
	syncer := collector.NewSyncer(st, client)
	mgr := configsync.New(st, cfgPath, configsync.Options{})
	if err := mgr.Init(); err != nil {
		t.Fatal(err)
	}
	var cfgWrites atomic.Int32
	srv := server.New(st, syncer, server.Config{
		OnConfigMutated: func() {
			cfgWrites.Add(1)
			if err := mgr.SyncToFile(); err != nil {
				t.Errorf("sync yaml: %v", err)
			}
		},
	})
	apiSrv := httptest.NewServer(srv.Handler())
	defer apiSrv.Close()

	// 1. Initial Sync Run populates normalized homepageUrl and discards unsafe schemes.
	if _, err := syncer.TriggerSync(context.Background(), "manual"); err != nil {
		t.Fatal(err)
	}

	feed1, _ := fetchJSONFeed(t, apiSrv.URL+"/api/feed")
	byName := map[string]domain.TrackedRepo{}
	for _, r := range feed1.Repos {
		byName[r.FullName] = r
	}
	if got := byName["org/synced-site"].HomepageURL; got != "https://docs.example.dev/guide" {
		t.Fatalf("synced-site HomepageURL = %q", got)
	}
	if got := byName["org/bare-domain"].HomepageURL; got != "https://astro.build" {
		t.Fatalf("bare-domain HomepageURL = %q, want https://astro.build", got)
	}
	if got := byName["org/unsafe-upstream"].HomepageURL; got != "" {
		t.Fatalf("unsafe upstream HomepageURL = %q, want empty", got)
	}

	// Verify URL tokens are NOT indexed in FTS5.
	ftsFeed, _ := fetchJSONFeed(t, apiSrv.URL+"/api/feed?q=astro")
	if len(ftsFeed.Repos) != 0 {
		t.Fatalf("expected homepage_url excluded from FTS5 search, got %d hits", len(ftsFeed.Repos))
	}

	// 2. PATCH validates bad schemes (400), sets bare-domain override, upgrades starred -> custom+starred, and supports Tracked Gist.
	starredRepo := byName["org/starred-site"]
	badPatch := func(payload string) int {
		req, _ := http.NewRequest(http.MethodPatch, fmt.Sprintf("%s/api/repos/%d", apiSrv.URL, starredRepo.ID), strings.NewReader(payload))
		req.Header.Set("Content-Type", "application/json")
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		resp.Body.Close()
		return resp.StatusCode
	}
	if code := badPatch(`{"homepage_override":"javascript:alert(1)"}`); code != http.StatusBadRequest {
		t.Fatalf("expected 400 for javascript: scheme, got %d", code)
	}
	if code := badPatch(`{"homepage_override":"data:text/html,hi"}`); code != http.StatusBadRequest {
		t.Fatalf("expected 400 for data: scheme, got %d", code)
	}
	if code := badPatch(`{"homepage_override":"file:///etc/passwd"}`); code != http.StatusBadRequest {
		t.Fatalf("expected 400 for file: scheme, got %d", code)
	}

	var patched domain.TrackedRepo
	if code := mustJSONRequest(t, http.MethodPatch, fmt.Sprintf("%s/api/repos/%d", apiSrv.URL, starredRepo.ID), map[string]any{
		"homepage_override": "custom.example.org/docs",
	}, &patched); code != http.StatusOK {
		t.Fatalf("patch starred homepage_override failed: %d", code)
	}
	if patched.HomepageOverride != "https://custom.example.org/docs" || patched.Origin != domain.OriginCustomStarred {
		t.Fatalf("unexpected patched repo: %+v", patched)
	}

	gistRepo := byName[gistFull]
	var patchedGist domain.TrackedRepo
	if code := mustJSONRequest(t, http.MethodPatch, fmt.Sprintf("%s/api/repos/%d", apiSrv.URL, gistRepo.ID), map[string]any{
		"homepage_override": "https://gist-docs.example.org",
	}, &patchedGist); code != http.StatusOK {
		t.Fatalf("patch gist homepage_override failed: %d", code)
	}
	if patchedGist.HomepageOverride != "https://gist-docs.example.org" {
		t.Fatalf("unexpected patched gist: %+v", patchedGist)
	}
	if cfgWrites.Load() == 0 {
		t.Fatalf("expected OnConfigMutated callback to be invoked after homepage_override PATCH")
	}

	var feedResp domain.FeedResponse
	if code := mustJSONRequest(t, http.MethodGet, apiSrv.URL+"/api/feed", nil, &feedResp); code != http.StatusOK {
		t.Fatalf("GET /api/feed failed: %d", code)
	}
	var foundStarred bool
	for _, r := range feedResp.Repos {
		if r.FullName == "org/starred-site" {
			foundStarred = true
			if r.HomepageURL != "https://original.example.com" || r.HomepageOverride != "https://custom.example.org/docs" {
				t.Fatalf("unexpected GET /api/feed homepage fields: %+v", r)
			}
		}
	}
	if !foundStarred {
		t.Fatalf("org/starred-site missing from GET /api/feed")
	}

	// 3. Subsequent Sync Run updates upstream homepage_url without overwriting manual homepage_override.
	gh.mu.Lock()
	gh.repos["org/starred-site"] = makeNode("org/starred-site", "https://upstream-changed.example.com")
	gh.mu.Unlock()
	if _, err := syncer.TriggerSync(context.Background(), "scheduled"); err != nil {
		t.Fatal(err)
	}
	afterSync, err := st.GetTrackedRepo(starredRepo.ID)
	if err != nil {
		t.Fatal(err)
	}
	if afterSync.HomepageURL != "https://upstream-changed.example.com" ||
		afterSync.HomepageOverride != "https://custom.example.org/docs" ||
		afterSync.EffectiveHomepageURL() != "https://custom.example.org/docs" {
		t.Fatalf("Sync Run corrupted override or missed upstream update: %+v", afterSync)
	}

	// 4. config.yaml export + import round-trip preserves homepage for repos and gists, and rejects bad URLs.
	expResp, err := http.Get(apiSrv.URL + "/api/config/export")
	if err != nil {
		t.Fatal(err)
	}
	var yamlBuf bytes.Buffer
	_, _ = yamlBuf.ReadFrom(expResp.Body)
	expResp.Body.Close()
	yamlStr := yamlBuf.String()
	if !strings.Contains(yamlStr, "homepage: https://custom.example.org/docs") || !strings.Contains(yamlStr, "homepage: https://gist-docs.example.org") {
		t.Fatalf("expected homepage fields in exported YAML:\n%s", yamlStr)
	}

	impBadReq, _ := http.NewRequest(http.MethodPost, apiSrv.URL+"/api/config/import", strings.NewReader(`
stars:
  enabled: true
  default_group: stars
  default_priority: 3
groups:
  - id: stars
    name: GitHub Stars
    order: 99
repos:
  - repo: org/synced-site
    group: stars
    priority: 2
    homepage: javascript:evil()
`))
	impBadResp, err := http.DefaultClient.Do(impBadReq)
	if err != nil {
		t.Fatal(err)
	}
	impBadResp.Body.Close()
	if impBadResp.StatusCode != http.StatusBadRequest {
		t.Fatalf("expected 400 on invalid homepage in YAML import, got %d", impBadResp.StatusCode)
	}

	// Re-import clean exported YAML into a fresh empty store to exercise the INSERT path for homepage.
	freshSt, err := store.Open(filepath.Join(tmpDir, "fresh-import.db"))
	if err != nil {
		t.Fatalf("store.Open fresh-import: %v", err)
	}
	defer freshSt.Close()
	if err := freshSt.ImportConfigYAML([]byte(yamlStr), now); err != nil {
		t.Fatalf("import exported YAML into fresh store failed: %v", err)
	}
	freshRepo, err := freshSt.GetTrackedRepoByRef("org/starred-site")
	if err != nil || freshRepo.HomepageOverride != "https://custom.example.org/docs" {
		t.Fatalf("expected fresh YAML import homepage_override, got %+v (err=%v)", freshRepo, err)
	}
	freshGist, err := freshSt.GetTrackedRepoByRef(gistFull)
	if err != nil || freshGist.HomepageOverride != "https://gist-docs.example.org" {
		t.Fatalf("expected fresh YAML import gist homepage_override, got %+v (err=%v)", freshGist, err)
	}

	// Re-import clean exported YAML into the same store cleanly.
	impOKResp, err := http.Post(apiSrv.URL+"/api/config/import", "application/yaml", strings.NewReader(yamlStr))
	if err != nil {
		t.Fatal(err)
	}
	impOKResp.Body.Close()
	if impOKResp.StatusCode != http.StatusOK {
		t.Fatalf("re-import exported YAML failed: %d", impOKResp.StatusCode)
	}

	// 5. REST /api/repos/query & MCP search_repos, get_repo, bulk_update_repos.
	qResp, err := http.Get(apiSrv.URL + "/api/repos/query?q=starred-site")
	if err != nil {
		t.Fatal(err)
	}
	var qOut domain.RepoQueryResponse
	if err := json.NewDecoder(qResp.Body).Decode(&qOut); err != nil {
		qResp.Body.Close()
		t.Fatalf("decode /api/repos/query: %v", err)
	}
	qResp.Body.Close()
	if qOut.Total != 1 || qOut.Repos[0].HomepageURL != "https://custom.example.org/docs" {
		t.Fatalf("expected effective homepage_url in CompactRepo, got %+v", qOut)
	}

	mcpClient := mcp.NewClient(&mcp.Implementation{Name: "hp-test", Version: "1.0.0"}, nil)
	session, err := mcpClient.Connect(context.Background(), &mcp.StreamableClientTransport{
		Endpoint:             apiSrv.URL + "/mcp",
		DisableStandaloneSSE: true,
	}, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer session.Close()

	var mcpSearch domain.RepoQueryResponse
	callMCPToolJSON(t, session, "search_repos", map[string]any{"query": "synced-site"}, &mcpSearch)
	if mcpSearch.Total != 1 || mcpSearch.Repos[0].HomepageURL != "https://docs.example.dev/guide" {
		t.Fatalf("unexpected MCP search_repos homepage: %+v", mcpSearch)
	}

	var mcpRepo domain.TrackedRepo
	callMCPToolJSON(t, session, "get_repo", map[string]any{"id_or_repo": "org/starred-site"}, &mcpRepo)
	if mcpRepo.HomepageURL != "https://upstream-changed.example.com" || mcpRepo.HomepageOverride != "https://custom.example.org/docs" {
		t.Fatalf("unexpected MCP get_repo homepage fields: %+v", mcpRepo)
	}

	// bulk_update_repos updates pure starred repo, skips curated starred-site with overwrite=false, rejects invalid scheme.
	var bulkOut domain.BulkUpdateResponse
	callMCPToolJSON(t, session, "bulk_update_repos", map[string]any{
		"items": []map[string]any{
			{"repo": "org/starred-bulk", "homepage_override": "custom-upstream.dev"},
			{"repo": "org/starred-site", "homepage_override": "https://should-skip.dev"},
			{"repo": "org/starred-bad", "homepage_override": "javascript:bad()"},
		},
	}, &bulkOut)
	if len(bulkOut.Updated) != 1 || bulkOut.Updated[0] != "org/starred-bulk" ||
		len(bulkOut.Skipped) != 1 || bulkOut.Skipped[0].Repo != "org/starred-site" ||
		len(bulkOut.Errors) != 1 || bulkOut.Errors[0].Repo != "org/starred-bad" {
		t.Fatalf("unexpected bulk_update_repos homepage result: %+v", bulkOut)
	}
	bulkRepo, err := st.GetTrackedRepoByRef("org/starred-bulk")
	if err != nil || bulkRepo.HomepageOverride != "https://custom-upstream.dev" || bulkRepo.Origin != domain.OriginCustomStarred {
		t.Fatalf("expected starred-bulk homepage_override and custom+starred origin, got %+v (err=%v)", bulkRepo, err)
	}

	// Clearing override falls back to upstream synced URL.
	var cleared domain.TrackedRepo
	if code := mustJSONRequest(t, http.MethodPatch, fmt.Sprintf("%s/api/repos/%d", apiSrv.URL, starredRepo.ID), map[string]any{
		"homepage_override": "",
	}, &cleared); code != http.StatusOK {
		t.Fatalf("clear override failed: %d", code)
	}
	if cleared.HomepageOverride != "" || cleared.EffectiveHomepageURL() != "https://upstream-changed.example.com" {
		t.Fatalf("expected fallback to upstream homepage_url, got %+v", cleared)
	}

	// 6. Legacy SQLite DB migration without homepage_url / homepage_override columns succeeds cleanly.
	legacyPath := filepath.Join(tmpDir, "legacy-hp.db")
	rawDB, err := sql.Open("sqlite", legacyPath)
	if err != nil {
		t.Fatal(err)
	}
	for _, s := range []string{
		`CREATE TABLE groups (id TEXT PRIMARY KEY, name TEXT NOT NULL, sort_order INTEGER NOT NULL, color TEXT NOT NULL DEFAULT '', description TEXT NOT NULL DEFAULT '');`,
		`INSERT INTO groups (id, name, sort_order) VALUES ('stars', 'GitHub Stars', 99);`,
		`CREATE TABLE tracked_repos (
			id INTEGER PRIMARY KEY AUTOINCREMENT, full_name TEXT NOT NULL UNIQUE COLLATE NOCASE,
			description TEXT NOT NULL DEFAULT '', html_url TEXT NOT NULL DEFAULT '',
			stars INTEGER NOT NULL DEFAULT 0, language TEXT NOT NULL DEFAULT '', topics TEXT NOT NULL DEFAULT '',
			archived INTEGER NOT NULL DEFAULT 0, is_private INTEGER NOT NULL DEFAULT 0,
			group_id TEXT NOT NULL REFERENCES groups(id), priority INTEGER NOT NULL DEFAULT 3,
			origin TEXT NOT NULL DEFAULT 'custom', track_mode TEXT NOT NULL DEFAULT 'auto',
			include_prereleases INTEGER NOT NULL DEFAULT 0, branch_override TEXT NOT NULL DEFAULT '',
			update_cmd TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '',
			latest_kind TEXT NOT NULL DEFAULT '', latest_label TEXT NOT NULL DEFAULT '',
			latest_title TEXT NOT NULL DEFAULT '', latest_summary TEXT NOT NULL DEFAULT '',
			latest_body TEXT NOT NULL DEFAULT '', latest_published_at TEXT NOT NULL DEFAULT '',
			latest_url TEXT NOT NULL DEFAULT '', latest_is_prerelease INTEGER NOT NULL DEFAULT 0,
			branch_sha TEXT NOT NULL DEFAULT '', branch_message TEXT NOT NULL DEFAULT '',
			branch_committed_at TEXT NOT NULL DEFAULT '', branch_url TEXT NOT NULL DEFAULT '',
			stale_release INTEGER NOT NULL DEFAULT 0, seen_label TEXT NOT NULL DEFAULT '',
			bootstrapped INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'ok',
			error_message TEXT NOT NULL DEFAULT '', error_kind TEXT NOT NULL DEFAULT '',
			error_since TEXT NOT NULL DEFAULT '', last_ok_at TEXT NOT NULL DEFAULT '',
			last_fetched_at TEXT NOT NULL DEFAULT ''
		);`,
		`INSERT INTO tracked_repos (full_name, group_id) VALUES ('legacy/repo', 'stars');`,
	} {
		if _, err := rawDB.Exec(s); err != nil {
			t.Fatalf("legacy setup: %v", err)
		}
	}
	_ = rawDB.Close()

	legacySt, err := store.Open(legacyPath)
	if err != nil {
		t.Fatalf("store.Open legacy DB: %v", err)
	}
	_ = legacySt.Close()

	// Re-open to verify migration is idempotent.
	legacySt2, err := store.Open(legacyPath)
	if err != nil {
		t.Fatalf("store.Open legacy DB (2nd open): %v", err)
	}
	defer legacySt2.Close()
	legRepo, err := legacySt2.GetTrackedRepoByRef("legacy/repo")
	if err != nil || legRepo.HomepageURL != "" || legRepo.HomepageOverride != "" {
		t.Fatalf("unexpected legacy repo after migration: %+v (err=%v)", legRepo, err)
	}
}
