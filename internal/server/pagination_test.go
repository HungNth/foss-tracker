package server_test

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/HungNth/foss-tracker/internal/collector"
	"github.com/HungNth/foss-tracker/internal/domain"
	"github.com/HungNth/foss-tracker/internal/server"
	"github.com/HungNth/foss-tracker/internal/store"
)

func seedPaginationRepoNode(name, desc, tagName, body string, pubAt, commitAt time.Time) map[string]any {
	return map[string]any{
		"nameWithOwner":   name,
		"description":     desc,
		"url":             "https://github.com/" + name,
		"stargazerCount":  100,
		"primaryLanguage": map[string]any{"name": "Go"},
		"releases": map[string]any{
			"nodes": []map[string]any{
				{
					"tagName":      tagName,
					"name":         name + " " + tagName,
					"description":  body,
					"url":          "https://github.com/" + name + "/releases/tag/" + tagName,
					"isDraft":      false,
					"isPrerelease": false,
					"publishedAt":  pubAt.Format(time.RFC3339),
					"createdAt":    pubAt.Format(time.RFC3339),
				},
			},
		},
		"defaultBranchRef": map[string]any{
			"name": "main",
			"target": map[string]any{
				"abbreviatedOid":  "abc1234",
				"messageHeadline": "latest commit",
				"committedDate":   commitAt.Format(time.RFC3339),
				"commitUrl":       "https://github.com/" + name + "/commit/abc1234",
			},
		},
	}
}

func fetchJSONFeed(t *testing.T, url string) (domain.FeedResponse, string) {
	t.Helper()
	resp, err := http.Get(url)
	if err != nil {
		t.Fatalf("GET %s: %v", url, err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("GET %s status = %d", url, resp.StatusCode)
	}
	var out domain.FeedResponse
	if err := json.NewDecoder(resp.Body).Decode(&out); err != nil {
		t.Fatalf("decode feed: %v", err)
	}
	return out, resp.Header.Get("ETag")
}

func TestFeedPaginationFiltersBodyOmissionAndETag(t *testing.T) {
	now := time.Now().UTC()
	gh := newFakeGitHub()

	const fullReleaseBody = "## Changelog\n\n- Detailed release markdown that must be omitted in /api/feed"
	gh.repos["acme/alpha"] = seedPaginationRepoNode("acme/alpha", "Alpha search target", "v1.0.0", fullReleaseBody, now.Add(-1*time.Hour), now.Add(-1*time.Hour))
	gh.repos["acme/bravo"] = seedPaginationRepoNode("acme/bravo", "Bravo CLI", "v2.0.0", "Bravo notes", now.Add(-3*time.Hour), now.Add(-3*time.Hour))
	gh.repos["acme/charlie"] = seedPaginationRepoNode("acme/charlie", "Charlie stale target", "v0.9.0", "Charlie notes", now.Add(-30*24*time.Hour), now.Add(-1*time.Hour))
	gh.repos["acme/delta"] = seedPaginationRepoNode("acme/delta", "Delta search target", "v3.1.0", "Delta notes", now.Add(-2*time.Hour), now.Add(-2*time.Hour))
	gh.aliasErrors["acme/echo-err"] = "404 Not Found"
	gh.addGist(fakeGist{
		Owner:       "octo",
		ID:          "a1b2c3d4e5f60718293a4b5c6d7e8f90",
		Description: "Gist search target",
		PushedAt:    now.Add(-4 * time.Hour),
		IsPublic:    true,
		Files:       map[string]string{"run.sh": "Shell"},
		Commits: []fakeGistCommit{
			{Version: "deadbeef12345678", CommittedAt: now.Add(-4 * time.Hour), Additions: 5, Deletions: 1},
		},
	})

	st, syncer, apiSrv, _ := setupTestEnv(t, gh)

	for i, gid := range []string{"core", "dev", "ai"} {
		if err := st.UpsertGroup(domain.Group{ID: gid, Name: strings.ToUpper(gid), Order: i + 1}); err != nil {
			t.Fatalf("upsert group %s: %v", gid, err)
		}
	}

	specs := []struct {
		repo string
		grp  string
		prio domain.Priority
		kind domain.ItemKind
		mode domain.TrackMode
	}{
		{"acme/alpha", "core", domain.PriorityHigh, domain.ItemRepo, domain.TrackAuto},
		{"acme/bravo", "dev", domain.PriorityMedium, domain.ItemRepo, domain.TrackAuto},
		{"acme/charlie", "dev", domain.PriorityLow, domain.ItemRepo, domain.TrackAuto},
		{"acme/delta", "ai", domain.PriorityHigh, domain.ItemRepo, domain.TrackAuto},
		{"acme/echo-err", "core", domain.PriorityMedium, domain.ItemRepo, domain.TrackAuto},
		{"octo/a1b2c3d4e5f60718293a4b5c6d7e8f90", "stars", domain.PriorityLow, domain.ItemGist, domain.TrackCommit},
	}
	var alphaID int64
	for _, s := range specs {
		created, err := st.UpsertCustomRepo(store.CreateRepoInput{
			Kind:      s.kind,
			FullName:  s.repo,
			GroupID:   s.grp,
			Priority:  s.prio,
			TrackMode: s.mode,
		})
		if err != nil {
			t.Fatalf("upsert %s: %v", s.repo, err)
		}
		if s.repo == "acme/alpha" {
			alphaID = created.ID
		}
	}

	if _, err := syncer.TriggerSync(context.Background(), "manual"); err != nil {
		t.Fatalf("TriggerSync: %v", err)
	}

	// 1. Default page_size is 300, page_size > 300 clamps to 300, and latest.body is omitted while updates endpoint preserves it.
	defaultFeed, _ := fetchJSONFeed(t, apiSrv.URL+"/api/feed")
	if defaultFeed.Pagination.Page != 1 || defaultFeed.Pagination.PageSize != 300 ||
		defaultFeed.Pagination.TotalItems != 6 || defaultFeed.Pagination.TotalPages != 1 ||
		defaultFeed.Pagination.FilteredUnreadCount != 4 {
		t.Fatalf("unexpected default pagination: %+v", defaultFeed.Pagination)
	}
	for _, r := range defaultFeed.Repos {
		if r.Latest != nil && r.Latest.Body != "" {
			t.Fatalf("expected latest.body cleared in /api/feed for %s, got %q", r.FullName, r.Latest.Body)
		}
	}

	upResp, err := http.Get(fmt.Sprintf("%s/api/repos/%d/updates", apiSrv.URL, alphaID))
	if err != nil {
		t.Fatal(err)
	}
	var upOut struct {
		Updates []domain.Update `json:"updates"`
	}
	_ = json.NewDecoder(upResp.Body).Decode(&upOut)
	upResp.Body.Close()
	if len(upOut.Updates) == 0 || !strings.Contains(upOut.Updates[0].Body, "Detailed release markdown") {
		t.Fatalf("expected full body in /api/repos/:id/updates, got %+v", upOut.Updates)
	}

	overMaxFeed, _ := fetchJSONFeed(t, apiSrv.URL+"/api/feed?page_size=999")
	if overMaxFeed.Pagination.PageSize != 300 {
		t.Fatalf("expected max clamped page_size=300, got %d", overMaxFeed.Pagination.PageSize)
	}

	// 2. Paginated slices with page_size=2 preserve deterministic priority sort, global stats/groups, and distinct ETags.
	p1, etag1 := fetchJSONFeed(t, apiSrv.URL+"/api/feed?page=1&page_size=2")
	p2, etag2 := fetchJSONFeed(t, apiSrv.URL+"/api/feed?page=2&page_size=2")
	p3, _ := fetchJSONFeed(t, apiSrv.URL+"/api/feed?page=3&page_size=2")
	clamped, _ := fetchJSONFeed(t, apiSrv.URL+"/api/feed?page=99&page_size=2")

	if etag1 == "" || etag2 == "" || etag1 == etag2 {
		t.Fatalf("expected distinct ETags across pages, got %q vs %q", etag1, etag2)
	}
	req304, _ := http.NewRequest(http.MethodGet, apiSrv.URL+"/api/feed?page=2&page_size=2", nil)
	req304.Header.Set("If-None-Match", etag2)
	resp304, err := http.DefaultClient.Do(req304)
	if err != nil {
		t.Fatal(err)
	}
	resp304.Body.Close()
	if resp304.StatusCode != http.StatusNotModified {
		t.Fatalf("expected 304 Not Modified for page=2, got %d", resp304.StatusCode)
	}

	if p1.Pagination.TotalItems != 6 || p1.Pagination.TotalPages != 3 || p1.Pagination.FilteredUnreadCount != 4 {
		t.Fatalf("unexpected page 1 pagination: %+v", p1.Pagination)
	}
	// Priority order: P1 (alpha -1h, delta -2h), P2 (bravo -3h, echo-err nil), P3 (octo -4h, charlie -30d).
	if len(p1.Repos) != 2 || p1.Repos[0].FullName != "acme/alpha" || p1.Repos[1].FullName != "acme/delta" {
		t.Fatalf("unexpected page 1 repos: %+v", p1.Repos)
	}
	if len(p2.Repos) != 2 || p2.Repos[0].FullName != "acme/bravo" || p2.Repos[1].FullName != "acme/echo-err" {
		t.Fatalf("unexpected page 2 repos: %+v", p2.Repos)
	}
	if len(p3.Repos) != 2 || p3.Repos[0].Kind != domain.ItemGist || p3.Repos[1].FullName != "acme/charlie" {
		t.Fatalf("unexpected page 3 repos: %+v", p3.Repos)
	}
	if clamped.Pagination.Page != 3 || len(clamped.Repos) != 2 {
		t.Fatalf("expected clamped page 3, got %+v", clamped.Pagination)
	}
	if p2.Stats.VisibleRepos != 6 || p2.Stats.UnreadTotal != 4 || p2.Stats.GistCount != 1 {
		t.Fatalf("expected global stats preserved on page 2, got %+v", p2.Stats)
	}

	// 3. New server filter params (item_kind=gist, stale=true, status=error) + empty zero-match state.
	gistFeed, _ := fetchJSONFeed(t, apiSrv.URL+"/api/feed?item_kind=gist")
	if gistFeed.Pagination.TotalItems != 1 || gistFeed.Repos[0].Kind != domain.ItemGist || gistFeed.Stats.VisibleRepos != 6 {
		t.Fatalf("unexpected item_kind=gist result: pagination=%+v stats=%+v", gistFeed.Pagination, gistFeed.Stats)
	}
	staleFeed, _ := fetchJSONFeed(t, apiSrv.URL+"/api/feed?stale=true")
	if staleFeed.Pagination.TotalItems != 1 || staleFeed.Repos[0].FullName != "acme/charlie" {
		t.Fatalf("unexpected stale=true result: %+v", staleFeed.Repos)
	}
	errFeed, _ := fetchJSONFeed(t, apiSrv.URL+"/api/feed?status=error")
	if errFeed.Pagination.TotalItems != 1 || errFeed.Repos[0].FullName != "acme/echo-err" {
		t.Fatalf("unexpected status=error result: %+v", errFeed.Repos)
	}
	emptyFeed, _ := fetchJSONFeed(t, apiSrv.URL+"/api/feed?q=no-match-anywhere&page=3&page_size=2")
	if emptyFeed.Pagination.Page != 1 || emptyFeed.Pagination.TotalPages != 0 || emptyFeed.Pagination.TotalItems != 0 || len(emptyFeed.Repos) != 0 {
		t.Fatalf("unexpected empty match pagination: %+v", emptyFeed.Pagination)
	}

	// 4. Filter-scoped POST /api/seen/bulk marks matching Unread items across multiple pages (q=target spans P1, P3).
	bulkReq, _ := http.NewRequest(
		http.MethodPost,
		apiSrv.URL+"/api/seen/bulk",
		strings.NewReader(`{"filter":{"q":"target"}}`),
	)
	bulkReq.Header.Set("Content-Type", "application/json")
	bulkResp, err := http.DefaultClient.Do(bulkReq)
	if err != nil {
		t.Fatal(err)
	}
	var bulkOut struct {
		MarkedCount int `json:"marked_count"`
	}
	_ = json.NewDecoder(bulkResp.Body).Decode(&bulkOut)
	bulkResp.Body.Close()
	if bulkOut.MarkedCount != 3 { // alpha, delta, octo gist (charlie was >7d so already seen)
		t.Fatalf("expected 3 marked_count across pages for q=target, got %d", bulkOut.MarkedCount)
	}
	afterBulkFeed, _ := fetchJSONFeed(t, apiSrv.URL+"/api/feed")
	if afterBulkFeed.Pagination.FilteredUnreadCount != 1 || afterBulkFeed.Stats.UnreadTotal != 1 {
		t.Fatalf("expected only bravo remaining unread after bulk filter seen, got pagination=%+v stats=%+v",
			afterBulkFeed.Pagination, afterBulkFeed.Stats)
	}

	// 5. GET /api/notifications/repos returns sorted minimal projections omitting heavy body/summary fields.
	notifReposResp, err := http.Get(apiSrv.URL + "/api/notifications/repos")
	if err != nil {
		t.Fatal(err)
	}
	defer notifReposResp.Body.Close()
	if notifReposResp.StatusCode != http.StatusOK {
		t.Fatalf("GET /api/notifications/repos status = %d", notifReposResp.StatusCode)
	}
	var notifProj struct {
		Repos []map[string]any `json:"repos"`
	}
	if err := json.NewDecoder(notifReposResp.Body).Decode(&notifProj); err != nil {
		t.Fatal(err)
	}
	if len(notifProj.Repos) != 6 {
		t.Fatalf("expected 6 notification repo options, got %d", len(notifProj.Repos))
	}
	if _, hasBody := notifProj.Repos[0]["latest"]; hasBody {
		t.Fatalf("expected minimal projection without latest field, got %+v", notifProj.Repos[0])
	}
	if mutedVal, hasMuted := notifProj.Repos[0]["notifications_muted"]; !hasMuted || mutedVal != false {
		t.Fatalf("expected explicit notifications_muted: false key, got hasMuted=%v val=%v", hasMuted, mutedVal)
	}
	if notifProj.Repos[0]["full_name"] != "acme/alpha" || notifProj.Repos[5]["full_name"] != "octo/a1b2c3d4e5f60718293a4b5c6d7e8f90" {
		t.Fatalf("expected alphabetical order, got first=%v last=%v", notifProj.Repos[0]["full_name"], notifProj.Repos[5]["full_name"])
	}
}

func TestNotificationReposRequiresAuthWhenEnabled(t *testing.T) {
	gh := newFakeGitHub()
	ghSrv := httptest.NewServer(gh)
	t.Cleanup(ghSrv.Close)

	st, err := store.Open(filepath.Join(t.TempDir(), "auth.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = st.Close() })

	client := collector.NewClient(ghSrv.URL, "", ghSrv.Client())
	syncer := collector.NewSyncer(st, client)
	srv := server.New(st, syncer, server.Config{AuthToken: "top-secret"})
	apiSrv := httptest.NewServer(srv.Handler())
	t.Cleanup(apiSrv.Close)

	unauthResp, err := http.Get(apiSrv.URL + "/api/notifications/repos")
	if err != nil {
		t.Fatal(err)
	}
	unauthResp.Body.Close()
	if unauthResp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401 without auth token, got %d", unauthResp.StatusCode)
	}

	req, _ := http.NewRequest(http.MethodGet, apiSrv.URL+"/api/notifications/repos", nil)
	req.Header.Set("Authorization", "Bearer top-secret")
	authResp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	authResp.Body.Close()
	if authResp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 with bearer token, got %d", authResp.StatusCode)
	}
}

func TestFeedSortStarsAscendingDescendingAndGistsLast(t *testing.T) {
	now := time.Now().UTC()
	gh := newFakeGitHub()

	makeNode := func(name string, stars int, pubOffset time.Duration, hasRelease bool) map[string]any {
		node := map[string]any{
			"nameWithOwner":   name,
			"description":     name + " desc",
			"url":             "https://github.com/" + name,
			"stargazerCount":  stars,
			"primaryLanguage": map[string]any{"name": "Go"},
		}
		if hasRelease {
			pub := now.Add(pubOffset).Format(time.RFC3339)
			node["releases"] = map[string]any{
				"nodes": []map[string]any{
					{
						"tagName":     "v1.0.0",
						"name":        name + " v1.0.0",
						"description": "notes",
						"url":         "https://github.com/" + name + "/releases/tag/v1.0.0",
						"publishedAt": pub,
						"createdAt":   pub,
					},
				},
			}
		}
		return node
	}

	gh.repos["acme/top"] = makeNode("acme/top", 5000, -4*time.Hour, true)
	gh.repos["acme/tie-newer"] = makeNode("acme/tie-newer", 1200, -1*time.Hour, true)
	gh.repos["acme/tie-older-a"] = makeNode("acme/tie-older-a", 1200, -3*time.Hour, true)
	gh.repos["acme/tie-older-b"] = makeNode("acme/tie-older-b", 1200, -3*time.Hour, true)
	gh.repos["acme/zero"] = makeNode("acme/zero", 0, -2*time.Hour, true)
	gh.addGist(fakeGist{
		Owner:       "octo",
		ID:          "b2c3d4e5f60718293a4b5c6d7e8f9012",
		Description: "Starred gist",
		PushedAt:    now.Add(-30 * time.Minute),
		IsPublic:    true,
		Files:       map[string]string{"note.md": "Markdown"},
		Commits: []fakeGistCommit{
			{Version: "1122334455667788", CommittedAt: now.Add(-30 * time.Minute), Additions: 2, Deletions: 0},
		},
	})

	st, syncer, apiSrv, _ := setupTestEnv(t, gh)
	for _, r := range []struct {
		name string
		kind domain.ItemKind
		mode domain.TrackMode
	}{
		{"acme/zero", domain.ItemRepo, domain.TrackAuto},
		{"acme/tie-older-b", domain.ItemRepo, domain.TrackAuto},
		{"acme/tie-older-a", domain.ItemRepo, domain.TrackAuto},
		{"acme/tie-newer", domain.ItemRepo, domain.TrackAuto},
		{"acme/top", domain.ItemRepo, domain.TrackAuto},
		{"octo/b2c3d4e5f60718293a4b5c6d7e8f9012", domain.ItemGist, domain.TrackCommit},
	} {
		if _, err := st.UpsertCustomRepo(store.CreateRepoInput{
			Kind:      r.kind,
			FullName:  r.name,
			GroupID:   "stars",
			Priority:  domain.PriorityLow,
			TrackMode: r.mode,
		}); err != nil {
			t.Fatalf("upsert %s: %v", r.name, err)
		}
	}

	if _, err := syncer.TriggerSync(context.Background(), "manual"); err != nil {
		t.Fatalf("TriggerSync: %v", err)
	}

	extractNames := func(repos []domain.TrackedRepo) []string {
		out := make([]string, len(repos))
		for i, r := range repos {
			out[i] = r.FullName
		}
		return out
	}

	wantDesc := []string{
		"acme/top",
		"acme/tie-newer",
		"acme/tie-older-a",
		"acme/tie-older-b",
		"acme/zero",
		"octo/b2c3d4e5f60718293a4b5c6d7e8f9012",
	}
	wantAsc := []string{
		"acme/zero",
		"acme/tie-newer",
		"acme/tie-older-a",
		"acme/tie-older-b",
		"acme/top",
		"octo/b2c3d4e5f60718293a4b5c6d7e8f9012",
	}

	defaultStars, etagDefault := fetchJSONFeed(t, apiSrv.URL+"/api/feed?sort=stars")
	explicitDesc, etagDesc := fetchJSONFeed(t, apiSrv.URL+"/api/feed?sort=stars&order=desc")
	invalidOrder, _ := fetchJSONFeed(t, apiSrv.URL+"/api/feed?sort=stars&order=sideways")
	explicitAsc, etagAsc := fetchJSONFeed(t, apiSrv.URL+"/api/feed?sort=stars&order=asc")

	for _, tc := range []struct {
		name string
		got  []string
		want []string
	}{
		{"omitted order", extractNames(defaultStars.Repos), wantDesc},
		{"order=desc", extractNames(explicitDesc.Repos), wantDesc},
		{"invalid order", extractNames(invalidOrder.Repos), wantDesc},
		{"order=asc", extractNames(explicitAsc.Repos), wantAsc},
	} {
		if strings.Join(tc.got, ",") != strings.Join(tc.want, ",") {
			t.Fatalf("%s: got %v, want %v", tc.name, tc.got, tc.want)
		}
	}

	if etagDefault == "" || etagDesc == "" || etagAsc == "" || etagDefault != etagDesc || etagDesc == etagAsc {
		t.Fatalf("unexpected ETags: default=%q desc=%q asc=%q", etagDefault, etagDesc, etagAsc)
	}

	// Paginated ascending verifies sort applies across the full dataset before slicing.
	ascPage1, _ := fetchJSONFeed(t, apiSrv.URL+"/api/feed?sort=stars&order=asc&page=1&page_size=3")
	ascPage2, _ := fetchJSONFeed(t, apiSrv.URL+"/api/feed?sort=stars&order=asc&page=2&page_size=3")
	if strings.Join(extractNames(ascPage1.Repos), ",") != strings.Join(wantAsc[:3], ",") {
		t.Fatalf("asc page 1 = %v, want %v", extractNames(ascPage1.Repos), wantAsc[:3])
	}
	if strings.Join(extractNames(ascPage2.Repos), ",") != strings.Join(wantAsc[3:], ",") {
		t.Fatalf("asc page 2 = %v, want %v", extractNames(ascPage2.Repos), wantAsc[3:])
	}
}
