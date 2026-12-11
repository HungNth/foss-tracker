package server_test

import (
	"context"
	"database/sql"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	_ "modernc.org/sqlite"

	"github.com/HungNth/foss-tracker/internal/domain"
	"github.com/HungNth/foss-tracker/internal/store"
)

func TestSyncError_404RetentionTimestampsAndRecovery(t *testing.T) {
	gh := newFakeGitHub()
	t0 := time.Date(2026, 12, 10, 9, 0, 0, 0, time.UTC)

	repoSlug := "alice/vanishing-repo"
	curated404Slug := "alice/curated-vanishing-star"
	unstarSlug := "alice/unstarred-repo"
	transientSlug := "alice/transient-missing-star"
	customErrSlug := "bob/flaky-custom"
	bothSlug := "alice/both-custom-star"

	gistID404 := "aa11bb22cc33dd44ee55ff6677889900"
	gistName404 := "alice/" + gistID404
	gistIDUnstar := "11223344556677889900aabbccddeeff"
	gistNameUnstar := "alice/" + gistIDUnstar

	makeRepoNode := func(full string, stars int, tag string, publishedAt time.Time) map[string]any {
		return map[string]any{
			"nameWithOwner":   full,
			"description":     "Tracked tool " + full,
			"url":             "https://github.com/" + full,
			"stargazerCount":  stars,
			"isArchived":      false,
			"isPrivate":       false,
			"primaryLanguage": map[string]any{"name": "Go"},
			"releases": map[string]any{
				"nodes": []map[string]any{
					{
						"tagName":      tag,
						"name":         "Release " + tag,
						"description":  "Initial tracked release notes",
						"url":          "https://github.com/" + full + "/releases/tag/" + tag,
						"isDraft":      false,
						"isPrerelease": false,
						"publishedAt":  publishedAt.Format(time.RFC3339),
					},
				},
			},
		}
	}

	gh.repos[strings.ToLower(repoSlug)] = makeRepoNode(repoSlug, 4210, "v1.2.0", t0.Add(-2*time.Hour))
	gh.repos[strings.ToLower(curated404Slug)] = makeRepoNode(curated404Slug, 999, "v3.1.0", t0.Add(-90*time.Minute))
	gh.repos[strings.ToLower(unstarSlug)] = makeRepoNode(unstarSlug, 100, "v0.9.0", t0.Add(-4*time.Hour))
	gh.repos[strings.ToLower(transientSlug)] = makeRepoNode(transientSlug, 55, "v0.3.0", t0.Add(-5*time.Hour))
	gh.repos[strings.ToLower(customErrSlug)] = makeRepoNode(customErrSlug, 88, "v2.0.0", t0.Add(-3*time.Hour))
	gh.repos[strings.ToLower(bothSlug)] = makeRepoNode(bothSlug, 300, "v1.0.0", t0.Add(-6*time.Hour))

	gh.addGist(fakeGist{
		Owner:       "alice",
		ID:          gistID404,
		Description: "vanishing-gist.sh",
		PushedAt:    t0.Add(-time.Hour),
		IsPublic:    true,
		Files:       map[string]string{"vanishing-gist.sh": "Shell"},
		Commits:     []fakeGistCommit{{Version: "aaaa1111bbbb2222cccc3333dddd4444eeee5555", CommittedAt: t0.Add(-time.Hour), Additions: 10, Deletions: 2}},
	})
	gh.addGist(fakeGist{
		Owner:       "alice",
		ID:          gistIDUnstar,
		Description: "unstar-gist.txt",
		PushedAt:    t0.Add(-2 * time.Hour),
		IsPublic:    true,
		Files:       map[string]string{"unstar-gist.txt": "Text"},
		Commits:     []fakeGistCommit{{Version: "bbbb2222cccc3333dddd4444eeee5555ffff6666", CommittedAt: t0.Add(-2 * time.Hour), Additions: 3, Deletions: 1}},
	})

	gh.stars = []fakeStar{
		{FullName: repoSlug},
		{FullName: curated404Slug},
		{FullName: unstarSlug},
		{FullName: transientSlug},
		{FullName: bothSlug},
	}
	gh.starredGists = []string{gistName404, gistNameUnstar}

	st, syncer, apiSrv, _ := setupTestEnv(t, gh)

	var clockMu sync.Mutex
	curNow := t0
	syncer.SetNow(func() time.Time {
		clockMu.Lock()
		defer clockMu.Unlock()
		return curNow
	})
	setNow := func(next time.Time) {
		clockMu.Lock()
		defer clockMu.Unlock()
		curNow = next
	}

	if err := st.UpsertGroup(domain.Group{ID: "tools", Name: "Tools", Order: 1, Color: "#3b82f6"}); err != nil {
		t.Fatal(err)
	}
	if _, err := st.UpsertCustomRepo(store.CreateRepoInput{
		FullName:  customErrSlug,
		GroupID:   "tools",
		Priority:  domain.PriorityHigh,
		TrackMode: domain.TrackRelease,
	}); err != nil {
		t.Fatal(err)
	}
	if _, err := st.UpsertCustomRepo(store.CreateRepoInput{
		FullName:  bothSlug,
		GroupID:   "tools",
		Priority:  domain.PriorityMedium,
		TrackMode: domain.TrackRelease,
	}); err != nil {
		t.Fatal(err)
	}

	// Pass 1 (T0): initial Sync Run succeeds for everything.
	if _, err := syncer.TriggerSync(context.Background(), "manual"); err != nil {
		t.Fatalf("sync T0 failed: %v", err)
	}

	// Add personal curation to curated404Slug while leaving repoSlug and gistName404 pure origin='starred'.
	curated404Repo, err := st.GetTrackedRepoByRef(curated404Slug)
	if err != nil {
		t.Fatal(err)
	}
	toolsGroup := "tools"
	p1 := domain.PriorityHigh
	repoNote := "Critical backup reference"
	if _, err := st.PatchRepo(curated404Repo.ID, store.RepoPatchInput{
		GroupID:  &toolsGroup,
		Priority: &p1,
		Note:     &repoNote,
	}); err != nil {
		t.Fatal(err)
	}

	// Pass 2 (T0 + 3h):
	// - vanishing-repo, curated-vanishing-star, & vanishing-gist deleted upstream (404 / dropped from Stars)
	// - unstarred-repo & unstar-gist unstarred intentionally (still exist on GitHub)
	// - both-custom-star unstarred (should downgrade custom+starred -> custom)
	// - transient-missing-star dropped from Stars with transient 502 probe error (must NOT delete)
	// - flaky-custom returns generic GraphQL fetch error
	t1 := t0.Add(3 * time.Hour)
	setNow(t1)

	gh.mu.Lock()
	delete(gh.repos, strings.ToLower(repoSlug))
	delete(gh.repos, strings.ToLower(curated404Slug))
	delete(gh.gists, strings.ToLower(gistName404))
	gh.aliasErrors[strings.ToLower(transientSlug)] = "upstream 502 Bad Gateway"
	gh.aliasErrors[strings.ToLower(customErrSlug)] = "API rate limit exceeded"
	gh.stars = nil
	gh.starredGists = nil
	gh.mu.Unlock()

	if _, err := syncer.TriggerSync(context.Background(), "scheduled"); err != nil {
		t.Fatalf("sync T1 failed: %v", err)
	}

	feed1, _ := fetchJSONFeed(t, apiSrv.URL+"/api/feed")
	if feed1.Stats.Errors != 5 {
		t.Fatalf("expected stats.errors = 5 (2 404 repos, 404 gist, transient repo, flaky custom), got %d", feed1.Stats.Errors)
	}

	byName := map[string]domain.TrackedRepo{}
	for _, r := range feed1.Repos {
		byName[r.FullName] = r
	}
	if _, ok := byName[unstarSlug]; ok {
		t.Fatalf("intentionally unstarred pure starred repo %s should be deleted", unstarSlug)
	}
	if _, ok := byName[gistNameUnstar]; ok {
		t.Fatalf("intentionally unstarred pure starred gist %s should be deleted", gistNameUnstar)
	}
	if r, ok := byName[bothSlug]; !ok || r.Origin != domain.OriginCustom {
		t.Fatalf("expected %s downgraded to custom, got %+v", bothSlug, r)
	}
	if r, ok := byName[transientSlug]; !ok || r.Status != "error" || r.ErrorKind != domain.ErrorKindFetchError {
		t.Fatalf("transient probe failure must retain %s as fetch_error, got %+v", transientSlug, r)
	}

	assertTimeEq := func(label string, got *time.Time, want time.Time) {
		t.Helper()
		if got == nil || !got.Equal(want) {
			t.Fatalf("%s = %v, want %s", label, got, want)
		}
	}

	r404, ok := byName[repoSlug]
	if !ok {
		t.Fatalf("404 starred repo %s was deleted", repoSlug)
	}
	if r404.Origin != domain.OriginStarred || r404.Status != "error" || r404.ErrorKind != domain.ErrorKindNotFound {
		t.Fatalf("unexpected 404 repo state: %+v", r404)
	}
	if r404.Stars != 4210 {
		t.Fatalf("404 repo lost stars: %+v", r404)
	}
	if r404.Latest == nil || r404.Latest.Label != "v1.2.0" {
		t.Fatalf("404 repo lost latest update: %+v", r404)
	}
	assertTimeEq("r404.LastOKAt", r404.LastOKAt, t0)
	assertTimeEq("r404.ErrorSince", r404.ErrorSince, t1)
	assertTimeEq("r404.LastFetchedAt", r404.LastFetchedAt, t1)

	c404, ok := byName[curated404Slug]
	if !ok || c404.Origin != domain.OriginCustomStarred || c404.ErrorKind != domain.ErrorKindNotFound ||
		c404.GroupID != "tools" || c404.Priority != domain.PriorityHigh || c404.Note != repoNote {
		t.Fatalf("curated custom+starred 404 repo must preserve origin and curation: %+v", c404)
	}
	assertTimeEq("c404.LastOKAt", c404.LastOKAt, t0)
	assertTimeEq("c404.ErrorSince", c404.ErrorSince, t1)
	assertTimeEq("c404.LastFetchedAt", c404.LastFetchedAt, t1)

	updates, err := st.GetRepoUpdates(r404.ID)
	if err != nil || len(updates) != 1 || updates[0].Label != "v1.2.0" {
		t.Fatalf("expected preserved Update History for 404 repo, got %+v (err=%v)", updates, err)
	}

	g404, ok := byName[gistName404]
	if !ok {
		t.Fatalf("404 starred gist %s was deleted", gistName404)
	}
	if g404.Origin != domain.OriginStarred || g404.Kind != domain.ItemGist || g404.Status != "error" || g404.ErrorKind != domain.ErrorKindNotFound {
		t.Fatalf("unexpected 404 gist state: %+v", g404)
	}
	assertTimeEq("g404.LastOKAt", g404.LastOKAt, t0)
	assertTimeEq("g404.ErrorSince", g404.ErrorSince, t1)
	assertTimeEq("g404.LastFetchedAt", g404.LastFetchedAt, t1)

	cErr := byName[customErrSlug]
	if cErr.Status != "error" || cErr.ErrorKind != domain.ErrorKindFetchError {
		t.Fatalf("expected fetch_error for %s, got %+v", customErrSlug, cErr)
	}
	assertTimeEq("cErr.LastOKAt", cErr.LastOKAt, t0)
	assertTimeEq("cErr.ErrorSince", cErr.ErrorSince, t1)

	// Verify /api/feed?status=error includes 404 repos & gist.
	errFeed, _ := fetchJSONFeed(t, apiSrv.URL+"/api/feed?status=error")
	if len(errFeed.Repos) != 5 {
		t.Fatalf("expected 5 repos in ?status=error feed, got %d", len(errFeed.Repos))
	}

	// Pass 3 (T0 + 6h): still 404 -> last_ok_at and error_since stay unchanged; last_fetched_at advances to T2.
	t2 := t0.Add(6 * time.Hour)
	setNow(t2)
	if _, err := syncer.TriggerSync(context.Background(), "scheduled"); err != nil {
		t.Fatalf("sync T2 failed: %v", err)
	}
	r404T2, err := st.GetTrackedRepo(r404.ID)
	if err != nil {
		t.Fatal(err)
	}
	assertTimeEq("r404T2.LastOKAt", r404T2.LastOKAt, t0)
	assertTimeEq("r404T2.ErrorSince", r404T2.ErrorSince, t1)
	assertTimeEq("r404T2.LastFetchedAt", r404T2.LastFetchedAt, t2)

	g404T2, err := st.GetTrackedRepo(g404.ID)
	if err != nil {
		t.Fatal(err)
	}
	assertTimeEq("g404T2.LastOKAt", g404T2.LastOKAt, t0)
	assertTimeEq("g404T2.ErrorSince", g404T2.ErrorSince, t1)
	assertTimeEq("g404T2.LastFetchedAt", g404T2.LastFetchedAt, t2)

	// Pass 4 (T0 + 9h): upstream restores 404 repo & gist -> automatic recovery clears error fields and updates last_ok_at.
	t3 := t0.Add(9 * time.Hour)
	setNow(t3)
	gh.mu.Lock()
	gh.repos[strings.ToLower(repoSlug)] = makeRepoNode(repoSlug, 4250, "v1.3.0", t3.Add(-15*time.Minute))
	gh.repos[strings.ToLower(curated404Slug)] = makeRepoNode(curated404Slug, 1005, "v3.1.0", t3.Add(-20*time.Minute))
	gh.gists[strings.ToLower(gistName404)] = &fakeGist{
		Owner:       "alice",
		ID:          gistID404,
		Description: "vanishing-gist.sh",
		PushedAt:    t3.Add(-10 * time.Minute),
		IsPublic:    true,
		Files:       map[string]string{"vanishing-gist.sh": "Shell"},
		Commits:     []fakeGistCommit{{Version: "ffff9999aaaa0000bbbb1111cccc2222dddd3333", CommittedAt: t3.Add(-10 * time.Minute), Additions: 2, Deletions: 0}},
	}
	delete(gh.aliasErrors, strings.ToLower(transientSlug))
	delete(gh.aliasErrors, strings.ToLower(customErrSlug))
	gh.stars = []fakeStar{{FullName: repoSlug}, {FullName: curated404Slug}, {FullName: transientSlug}}
	gh.starredGists = []string{gistName404}
	gh.mu.Unlock()

	if _, err := syncer.TriggerSync(context.Background(), "scheduled"); err != nil {
		t.Fatalf("sync T3 failed: %v", err)
	}
	recoveredFeed, _ := fetchJSONFeed(t, apiSrv.URL+"/api/feed")
	if recoveredFeed.Stats.Errors != 0 {
		t.Fatalf("expected 0 errors after recovery, got %d", recoveredFeed.Stats.Errors)
	}
	rRecovered, err := st.GetTrackedRepo(r404.ID)
	if err != nil {
		t.Fatal(err)
	}
	if rRecovered.Status != "ok" || rRecovered.Error != "" || rRecovered.ErrorKind != domain.ErrorKindNone || rRecovered.ErrorSince != nil {
		t.Fatalf("expected clean recovery for repo, got %+v", rRecovered)
	}
	assertTimeEq("rRecovered.LastOKAt", rRecovered.LastOKAt, t3)
	assertTimeEq("rRecovered.LastFetchedAt", rRecovered.LastFetchedAt, t3)

	gRecovered, err := st.GetTrackedRepo(g404.ID)
	if err != nil {
		t.Fatal(err)
	}
	if gRecovered.Status != "ok" || gRecovered.Error != "" || gRecovered.ErrorKind != domain.ErrorKindNone || gRecovered.ErrorSince != nil {
		t.Fatalf("expected clean recovery for gist, got %+v", gRecovered)
	}
	assertTimeEq("gRecovered.LastOKAt", gRecovered.LastOKAt, t3)
}

func TestSyncError_LegacyMigrationBackfill(t *testing.T) {
	dbPath := filepath.Join(t.TempDir(), "legacy-sync-err.db")
	rawDB, err := sql.Open("sqlite", dbPath)
	if err != nil {
		t.Fatal(err)
	}
	stmts := []string{
		`CREATE TABLE groups (id TEXT PRIMARY KEY, name TEXT NOT NULL, sort_order INTEGER NOT NULL, color TEXT NOT NULL DEFAULT '', description TEXT NOT NULL DEFAULT '');`,
		`INSERT INTO groups (id, name, sort_order) VALUES ('stars', 'GitHub Stars', 99);`,
		`CREATE TABLE tracked_repos (
			id INTEGER PRIMARY KEY AUTOINCREMENT, full_name TEXT NOT NULL UNIQUE COLLATE NOCASE,
			description TEXT NOT NULL DEFAULT '', html_url TEXT NOT NULL DEFAULT '',
			stars INTEGER NOT NULL DEFAULT 0, language TEXT NOT NULL DEFAULT '',
			topics TEXT NOT NULL DEFAULT '',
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
		`INSERT INTO tracked_repos (full_name, group_id, status, error_message, last_fetched_at) VALUES
			('org/healthy', 'stars', 'ok', '', '2026-12-10T06:00:00Z'),
			('org/missing-404', 'stars', 'error', 'Could not resolve to a Repository with the name ''org/missing-404''.', '2026-12-10T09:00:00Z'),
			('org/bad-gateway', 'stars', 'error', 'github graphql status 502: Bad Gateway', '2026-12-10T09:15:00Z');`,
	}
	for _, s := range stmts {
		if _, err := rawDB.Exec(s); err != nil {
			t.Fatalf("legacy sql failed: %v\n%s", err, s)
		}
	}
	_ = rawDB.Close()

	st, err := store.Open(dbPath)
	if err != nil {
		t.Fatalf("store.Open: %v", err)
	}
	defer st.Close()

	healthy, err := st.GetTrackedRepoByRef("org/healthy")
	if err != nil {
		t.Fatal(err)
	}
	if healthy.LastOKAt == nil || healthy.LastOKAt.Format(time.RFC3339) != "2026-12-10T06:00:00Z" || healthy.ErrorSince != nil || healthy.ErrorKind != "" {
		t.Fatalf("unexpected healthy backfill: %+v", healthy)
	}

	missing, err := st.GetTrackedRepoByRef("org/missing-404")
	if err != nil {
		t.Fatal(err)
	}
	if missing.ErrorKind != domain.ErrorKindNotFound || missing.ErrorSince == nil || missing.ErrorSince.Format(time.RFC3339) != "2026-12-10T09:00:00Z" || missing.LastOKAt != nil {
		t.Fatalf("unexpected 404 backfill: %+v", missing)
	}

	badGW, err := st.GetTrackedRepoByRef("org/bad-gateway")
	if err != nil {
		t.Fatal(err)
	}
	if badGW.ErrorKind != domain.ErrorKindFetchError || badGW.ErrorSince == nil || badGW.ErrorSince.Format(time.RFC3339) != "2026-12-10T09:15:00Z" || badGW.LastOKAt != nil {
		t.Fatalf("unexpected 502 backfill: %+v", badGW)
	}
}
