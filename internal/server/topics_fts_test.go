package server_test

import (
	"context"
	"database/sql"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	_ "modernc.org/sqlite"

	"github.com/nth/github-foss-tracker/internal/collector"
	"github.com/nth/github-foss-tracker/internal/domain"
	"github.com/nth/github-foss-tracker/internal/server"
	"github.com/nth/github-foss-tracker/internal/store"
)

func TestTopicsSyncAndExtendedFTS5Search(t *testing.T) {
	now := time.Now().UTC()
	gh := newFakeGitHub()
	gh.repos["traefik/traefik"] = map[string]any{
		"nameWithOwner":   "traefik/traefik",
		"description":     "Cloud native edge router",
		"url":             "https://github.com/traefik/traefik",
		"stargazerCount":  50000,
		"primaryLanguage": map[string]any{"name": "Go"},
		"repositoryTopics": map[string]any{
			"nodes": []map[string]any{
				{"topic": map[string]any{"name": "Reverse-Proxy"}},
				{"topic": map[string]any{"name": "self-hosted"}},
				{"topic": map[string]any{"name": "reverse-proxy"}},
				{"topic": map[string]any{"name": "  c++  "}},
			},
		},
		"releases": map[string]any{
			"nodes": []map[string]any{
				{"tagName": "v3.2.0", "name": "v3.2.0", "publishedAt": now.Add(-1 * time.Hour).Format(time.RFC3339)},
			},
		},
	}

	_, syncer, apiSrv, _ := setupTestEnv(t, gh)

	req, _ := http.NewRequest(http.MethodPost, apiSrv.URL+"/api/repos",
		strings.NewReader(`{"repo":"traefik/traefik","group":"stars","priority":1}`))
	req.Header.Set("Content-Type", "application/json")
	cResp, err := http.DefaultClient.Do(req)
	if err != nil || cResp.StatusCode != http.StatusCreated {
		t.Fatalf("create repo status=%v err=%v", cResp, err)
	}
	cResp.Body.Close()

	if _, err := syncer.TriggerSync(context.Background(), "manual"); err != nil {
		t.Fatal(err)
	}

	// Verify normalized deduplicated topics in feed.
	feedResp, err := http.Get(apiSrv.URL + "/api/feed")
	if err != nil {
		t.Fatal(err)
	}
	var feed domain.FeedResponse
	_ = json.NewDecoder(feedResp.Body).Decode(&feed)
	feedResp.Body.Close()
	if len(feed.Repos) != 1 {
		t.Fatalf("expected 1 repo, got %d", len(feed.Repos))
	}
	wantTopics := []string{"reverse-proxy", "self-hosted", "c++"}
	if !slices.Equal(feed.Repos[0].Topics, wantTopics) {
		t.Fatalf("topics = %#v, want %#v", feed.Repos[0].Topics, wantTopics)
	}

	// FTS5 query on topic not present in name or description.
	ftsResp, _ := http.Get(apiSrv.URL + "/api/feed?q=reverse-proxy")
	var ftsFeed domain.FeedResponse
	_ = json.NewDecoder(ftsResp.Body).Decode(&ftsFeed)
	ftsResp.Body.Close()
	if len(ftsFeed.Repos) != 1 || ftsFeed.Repos[0].FullName != "traefik/traefik" {
		t.Fatalf("expected FTS5 match on topic 'reverse-proxy', got %+v", ftsFeed.Repos)
	}

	// Substring fallback query with punctuation ("c++") also matches topics.
	subResp, _ := http.Get(apiSrv.URL + "/api/feed?q=c%2B%2B")
	var subFeed domain.FeedResponse
	_ = json.NewDecoder(subResp.Body).Decode(&subFeed)
	subResp.Body.Close()
	if len(subFeed.Repos) != 1 || subFeed.Repos[0].FullName != "traefik/traefik" {
		t.Fatalf("expected LIKE fallback match on topic 'c++', got %+v", subFeed.Repos)
	}
}

func TestTopicsMigrationRebuildsExistingLegacyFTS5(t *testing.T) {
	dbPath := filepath.Join(t.TempDir(), "legacy.db")
	rawDB, err := sql.Open("sqlite", dbPath)
	if err != nil {
		t.Fatal(err)
	}
	// Simulate V1 schema without topics column and 3-column tracked_repos_fts.
	legacyStmts := []string{
		`CREATE TABLE groups (id TEXT PRIMARY KEY, name TEXT NOT NULL, sort_order INTEGER NOT NULL, color TEXT NOT NULL DEFAULT '', description TEXT NOT NULL DEFAULT '');`,
		`INSERT INTO groups (id, name, sort_order) VALUES ('stars', 'GitHub Stars', 99);`,
		`CREATE TABLE tracked_repos (
			id INTEGER PRIMARY KEY AUTOINCREMENT, full_name TEXT NOT NULL UNIQUE COLLATE NOCASE,
			description TEXT NOT NULL DEFAULT '', html_url TEXT NOT NULL DEFAULT '',
			stars INTEGER NOT NULL DEFAULT 0, language TEXT NOT NULL DEFAULT '',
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
			error_message TEXT NOT NULL DEFAULT '', last_fetched_at TEXT NOT NULL DEFAULT ''
		);`,
		`CREATE TABLE repo_updates (id INTEGER PRIMARY KEY AUTOINCREMENT, repo_id INTEGER NOT NULL, kind TEXT NOT NULL, label TEXT NOT NULL, title TEXT NOT NULL DEFAULT '', summary TEXT NOT NULL DEFAULT '', body TEXT NOT NULL DEFAULT '', published_at TEXT NOT NULL, url TEXT NOT NULL DEFAULT '', is_prerelease INTEGER NOT NULL DEFAULT 0, UNIQUE(repo_id, kind, label));`,
		`CREATE TABLE excluded_repos (full_name TEXT PRIMARY KEY COLLATE NOCASE, reason TEXT NOT NULL DEFAULT '', excluded_at TEXT NOT NULL);`,
		`CREATE TABLE settings (id INTEGER PRIMARY KEY CHECK (id = 1), stars_enabled INTEGER NOT NULL DEFAULT 1, stars_default_group TEXT NOT NULL DEFAULT 'stars', stars_default_priority INTEGER NOT NULL DEFAULT 3, exclude_private INTEGER NOT NULL DEFAULT 1, sync_interval_minutes INTEGER NOT NULL DEFAULT 180);`,
		`INSERT INTO settings (id) VALUES (1);`,
		`CREATE TABLE sync_runs (id INTEGER PRIMARY KEY AUTOINCREMENT, status TEXT NOT NULL, trigger TEXT NOT NULL, started_at TEXT NOT NULL, finished_at TEXT NOT NULL DEFAULT '', repos_checked INTEGER NOT NULL DEFAULT 0, errors_count INTEGER NOT NULL DEFAULT 0, error_message TEXT NOT NULL DEFAULT '');`,
		`CREATE VIRTUAL TABLE tracked_repos_fts USING fts5(full_name, description, note, content='tracked_repos', content_rowid='id');`,
		`INSERT INTO tracked_repos (full_name, description, html_url, group_id, priority, note) VALUES ('legacy/dotmgr', 'Symlink dotfiles manager', 'https://github.com/legacy/dotmgr', 'stars', 2, 'backup before stow');`,
		`INSERT INTO tracked_repos_fts(tracked_repos_fts) VALUES ('rebuild');`,
	}
	for _, s := range legacyStmts {
		if _, err := rawDB.Exec(s); err != nil {
			t.Fatalf("legacy setup failed: %v\nsql: %s", err, s)
		}
	}
	_ = rawDB.Close()

	// Re-open with store.Open -> triggers idempotent migration + FTS5 rebuild.
	st, err := store.Open(dbPath)
	if err != nil {
		t.Fatalf("migrate legacy db: %v", err)
	}
	defer st.Close()

	gh := newFakeGitHub()
	ghSrv := httptest.NewServer(gh)
	defer ghSrv.Close()
	syncer := collector.NewSyncer(st, collector.NewClient(ghSrv.URL, "tok", ghSrv.Client()))
	apiSrv := httptest.NewServer(server.New(st, syncer, server.Config{}).Handler())
	defer apiSrv.Close()

	// Pre-existing row remains immediately searchable via rebuilt 4-column FTS5.
	resp, err := http.Get(apiSrv.URL + "/api/feed?q=dotfiles")
	if err != nil {
		t.Fatal(err)
	}
	var feed domain.FeedResponse
	_ = json.NewDecoder(resp.Body).Decode(&feed)
	resp.Body.Close()
	if len(feed.Repos) != 1 || feed.Repos[0].FullName != "legacy/dotmgr" {
		t.Fatalf("expected legacy row searchable after FTS5 rebuild, got %+v", feed.Repos)
	}
}
