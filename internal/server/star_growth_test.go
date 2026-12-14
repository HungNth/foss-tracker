package server_test

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strconv"
	"sync/atomic"
	"testing"
	"time"

	"github.com/HungNth/foss-tracker/internal/collector"
	"github.com/HungNth/foss-tracker/internal/domain"
	"github.com/HungNth/foss-tracker/internal/server"
	"github.com/HungNth/foss-tracker/internal/store"
)

func TestStarGrowth_LocalSnapshotsCompactionAndEndpoint(t *testing.T) {
	gh := newFakeGitHub()
	now := time.Date(2026, 12, 14, 12, 0, 0, 0, time.UTC)

	setStars := func(stars int) {
		gh.mu.Lock()
		defer gh.mu.Unlock()
		gh.repos["org/momentum"] = map[string]any{
			"nameWithOwner":  "org/momentum",
			"description":    "Momentum tracker",
			"url":            "https://github.com/org/momentum",
			"stargazerCount": stars,
		}
	}
	setStars(100)

	gistID := "11223344556677889900aabbccddeeff"
	gh.addGist(fakeGist{
		Owner:       "alice",
		ID:          gistID,
		Description: "Gist without stars",
		PushedAt:    now.Add(-40 * 24 * time.Hour),
		IsPublic:    true,
		Files:       map[string]string{"note.md": "Markdown"},
		Commits:     []fakeGistCommit{{Version: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", CommittedAt: now.Add(-40 * 24 * time.Hour), Additions: 1}},
	})

	ghSrv := httptest.NewServer(gh)
	defer ghSrv.Close()

	st, err := store.Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()

	repo, err := st.UpsertCustomRepo(store.CreateRepoInput{FullName: "org/momentum", GroupID: "stars", Priority: 2})
	if err != nil {
		t.Fatal(err)
	}
	gist, err := st.UpsertCustomRepo(store.CreateRepoInput{Kind: domain.ItemGist, FullName: "alice/" + gistID, GroupID: "stars", Priority: 3})
	if err != nil {
		t.Fatal(err)
	}

	client := collector.NewClient(ghSrv.URL+"/graphql", "ghp_test", ghSrv.Client())
	syncer := collector.NewSyncer(st, client)
	current := now.Add(-40 * 24 * time.Hour)
	syncer.SetNow(func() time.Time { return current })

	srv := server.New(st, syncer, server.Config{AuthToken: "secret-token"})
	ts := httptest.NewServer(srv.Handler())
	defer ts.Close()

	// Auth protection check.
	unauthResp, err := http.Get(ts.URL + "/api/repos/" + itoa64(repo.ID) + "/star-growth")
	if err != nil {
		t.Fatal(err)
	}
	_ = unauthResp.Body.Close()
	if unauthResp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401 without auth, got %d", unauthResp.StatusCode)
	}

	doAuthGet := func(path string) *http.Response {
		req, _ := http.NewRequest(http.MethodGet, ts.URL+path, nil)
		req.Header.Set("Authorization", "Bearer secret-token")
		r, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		return r
	}

	// Empty repo returns 200 unavailable.
	emptyResp := doAuthGet("/api/repos/" + itoa64(repo.ID) + "/star-growth")
	var emptyGrowth domain.StarGrowthResponse
	if err := json.NewDecoder(emptyResp.Body).Decode(&emptyGrowth); err != nil {
		t.Fatal(err)
	}
	_ = emptyResp.Body.Close()
	if emptyResp.StatusCode != http.StatusOK || emptyGrowth.Source != domain.StarGrowthSourceUnavailable {
		t.Fatalf("expected 200 unavailable before snapshots, got status=%d source=%s", emptyResp.StatusCode, emptyGrowth.Source)
	}

	// Tracked Gist returns 404.
	gistResp := doAuthGet("/api/repos/" + itoa64(gist.ID) + "/star-growth")
	_ = gistResp.Body.Close()
	if gistResp.StatusCode != http.StatusNotFound {
		t.Fatalf("expected 404 for gist star-growth, got %d", gistResp.StatusCode)
	}

	// Invalid ID returns 400; unknown ID returns 404.
	badIDResp := doAuthGet("/api/repos/abc/star-growth")
	_ = badIDResp.Body.Close()
	if badIDResp.StatusCode != http.StatusBadRequest {
		t.Fatalf("expected 400 for invalid id, got %d", badIDResp.StatusCode)
	}
	missingResp := doAuthGet("/api/repos/99999/star-growth")
	_ = missingResp.Body.Close()
	if missingResp.StatusCode != http.StatusNotFound {
		t.Fatalf("expected 404 for missing id, got %d", missingResp.StatusCode)
	}

	// Simulate Sync Runs > 7 days ago with multiple readings on the same UTC day to verify compaction.
	// Day -40: 100 then 105 (compaction must keep 105).
	setStars(100)
	if _, err := syncer.TriggerSync(context.Background(), "scheduled"); err != nil {
		t.Fatal(err)
	}
	current = current.Add(3 * time.Hour)
	setStars(105)
	if _, err := syncer.TriggerSync(context.Background(), "scheduled"); err != nil {
		t.Fatal(err)
	}

	// Daily snapshots from -35d to -8d (2 rows per day on -30d to verify latest-of-day retained).
	for d := 35; d >= 8; d-- {
		dayBase := now.Add(time.Duration(-d) * 24 * time.Hour)
		current = dayBase.Add(-2 * time.Hour)
		setStars(200 + (35 - d)*10)
		if _, err := syncer.TriggerSync(context.Background(), "scheduled"); err != nil {
			t.Fatal(err)
		}
		current = dayBase
		setStars(200 + (35-d)*10 + 5)
		if _, err := syncer.TriggerSync(context.Background(), "scheduled"); err != nil {
			t.Fatal(err)
		}
	}

	// Trailing 7 days (-7d..now): sub-daily observations must NOT be compacted.
	for d := 7; d >= 1; d-- {
		dayBase := now.Add(time.Duration(-d) * 24 * time.Hour)
		current = dayBase.Add(-4 * time.Hour)
		setStars(500 + (7-d)*20)
		if _, err := syncer.TriggerSync(context.Background(), "scheduled"); err != nil {
			t.Fatal(err)
		}
		current = dayBase
		setStars(500 + (7-d)*20 + 2)
		if _, err := syncer.TriggerSync(context.Background(), "scheduled"); err != nil {
			t.Fatal(err)
		}
	}

	// Final Sync Run and manual Refresh at `now` with net decrease (unstar vs yesterday: 622 -> 617 => -5).
	current = now
	setStars(619)
	if _, err := syncer.TriggerSync(context.Background(), "scheduled"); err != nil {
		t.Fatal(err)
	}
	setStars(617)
	if _, err := syncer.RefreshRepo(context.Background(), repo.ID); err != nil {
		t.Fatal(err)
	}

	// Verify Tracked Gist never recorded any snapshots.
	gistSnaps, err := st.ListStarSnapshots(gist.ID)
	if err != nil {
		t.Fatal(err)
	}
	if len(gistSnaps) != 0 {
		t.Fatalf("expected 0 snapshots for gist, got %d", len(gistSnaps))
	}

	// Verify 2-tier compaction: >7d has 1 row per UTC day, <=7d preserves multiple sub-daily rows.
	snaps, err := st.ListStarSnapshots(repo.ID)
	if err != nil {
		t.Fatal(err)
	}
	cutoff := now.UTC().Add(-7 * 24 * time.Hour)
	oldPerDay := map[string]int{}
	recentPerDay := map[string]int{}
	for _, s := range snaps {
		day := s.CapturedAt.UTC().Format("2006-01-02")
		if s.CapturedAt.Before(cutoff) {
			oldPerDay[day]++
		} else {
			recentPerDay[day]++
		}
	}
	for day, cnt := range oldPerDay {
		if cnt != 1 {
			t.Fatalf("expected 1 compacted snapshot for old UTC day %s, got %d", day, cnt)
		}
	}
	// -7d falls at or just after cutoff depending on hour; -6d..-1d have 2 sub-daily rows each.
	subDailyMulti := 0
	for _, cnt := range recentPerDay {
		if cnt >= 2 {
			subDailyMulti++
		}
	}
	if subDailyMulti < 6 {
		t.Fatalf("expected at least 6 recent days preserving sub-daily rows, got %d (%v)", subDailyMulti, recentPerDay)
	}

	// Verify long-term retention > 365 days is NOT pruned by compaction.
	veryOld := now.Add(-400 * 24 * time.Hour)
	if err := st.RecordStarSnapshot(repo.ID, 50, veryOld); err != nil {
		t.Fatal(err)
	}
	if err := st.CompactStarSnapshots(now); err != nil {
		t.Fatal(err)
	}
	snapsAfter, err := st.ListStarSnapshots(repo.ID)
	if err != nil {
		t.Fatal(err)
	}
	if !snapsAfter[0].CapturedAt.Equal(veryOld) {
		t.Fatalf("expected >365d daily snapshot retained indefinitely, got earliest %v", snapsAfter[0].CapturedAt)
	}

	// Verify Star Growth response:
	// - d1 baseline (-1d at `now-24h`): 500 + 6*20 + 2 = 622 => 617 - 622 = -5 (negative unstar delta!).
	// - d7 baseline (-7d at `now-7d`): 502 => 617 - 502 = +115.
	// - d30 baseline (-30d at `now-30d`): 200 + 5*10 + 5 = 255 => 617 - 255 = +362.
	resp := doAuthGet("/api/repos/" + itoa64(repo.ID) + "/star-growth")
	var growth domain.StarGrowthResponse
	if err := json.NewDecoder(resp.Body).Decode(&growth); err != nil {
		t.Fatal(err)
	}
	_ = resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200, got %d", resp.StatusCode)
	}
	if growth.Source != domain.StarGrowthSourceLocalSnapshots {
		t.Fatalf("expected local_snapshots, got %s", growth.Source)
	}
	if growth.Windows.D1.Delta == nil || *growth.Windows.D1.Delta != -5 {
		t.Fatalf("expected d1 delta -5, got %#v", growth.Windows.D1)
	}
	if growth.Windows.D7.Delta == nil || *growth.Windows.D7.Delta != 115 {
		t.Fatalf("expected d7 delta +115, got %#v", growth.Windows.D7)
	}
	if growth.Windows.D30.Delta == nil || *growth.Windows.D30.Delta != 362 {
		t.Fatalf("expected d30 delta +362, got %#v", growth.Windows.D30)
	}
	if growth.Windows.D30.Percent == nil || *growth.Windows.D30.Percent != 142.0 {
		t.Fatalf("expected d30 percent 142.0, got %#v", growth.Windows.D30.Percent)
	}
	if len(growth.DailySeries) == 0 || len(growth.DailySeries) > 30 {
		t.Fatalf("expected 1..30 daily series points, got %d", len(growth.DailySeries))
	}

	// Partial history: fresh repo with 2 days of snapshots covers d1 only; d7 & d30 are nil with earliest_snapshot_at.
	partialRepo, err := st.UpsertCustomRepo(store.CreateRepoInput{FullName: "org/partial", GroupID: "stars", Priority: 2})
	if err != nil {
		t.Fatal(err)
	}
	if err := st.RecordStarSnapshot(partialRepo.ID, 100, now.Add(-48*time.Hour)); err != nil {
		t.Fatal(err)
	}
	if err := st.RecordStarSnapshot(partialRepo.ID, 110, now.Add(-24*time.Hour)); err != nil {
		t.Fatal(err)
	}
	if _, err := st.ApplyRepoSnapshot(store.RepoSnapshotUpdate{
		RepoID:        partialRepo.ID,
		CanonicalName: "org/partial",
		Stars:         125,
		FetchedAt:     now,
	}); err != nil {
		t.Fatal(err)
	}

	pResp := doAuthGet("/api/repos/" + itoa64(partialRepo.ID) + "/star-growth")
	var pGrowth domain.StarGrowthResponse
	if err := json.NewDecoder(pResp.Body).Decode(&pGrowth); err != nil {
		t.Fatal(err)
	}
	_ = pResp.Body.Close()
	if pGrowth.Source != domain.StarGrowthSourceLocalSnapshots {
		t.Fatalf("expected partial local_snapshots, got %s", pGrowth.Source)
	}
	if pGrowth.Windows.D1.Delta == nil || *pGrowth.Windows.D1.Delta != 15 {
		t.Fatalf("expected d1=+15, got %#v", pGrowth.Windows.D1)
	}
	if pGrowth.Windows.D7.Delta != nil || pGrowth.Windows.D30.Delta != nil {
		t.Fatalf("expected uncovered d7/d30 nil, got d7=%v d30=%v", pGrowth.Windows.D7, pGrowth.Windows.D30)
	}
	if pGrowth.EarliestSnapshotAt == nil || !pGrowth.EarliestSnapshotAt.Equal(now.Add(-48*time.Hour)) {
		t.Fatalf("expected earliest_snapshot_at=%v, got %v", now.Add(-48*time.Hour), pGrowth.EarliestSnapshotAt)
	}

	// Delete repo cascades deletion to repo_star_snapshots.
	reqDel, _ := http.NewRequest(http.MethodDelete, ts.URL+"/api/repos/"+itoa64(repo.ID), nil)
	reqDel.Header.Set("Authorization", "Bearer secret-token")
	delResp, err := http.DefaultClient.Do(reqDel)
	if err != nil {
		t.Fatal(err)
	}
	_ = delResp.Body.Close()
	if delResp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 delete, got %d", delResp.StatusCode)
	}
	rem, err := st.ListStarSnapshots(repo.ID)
	if err != nil {
		t.Fatal(err)
	}
	if len(rem) != 0 {
		t.Fatalf("expected cascade delete of snapshots, got %d remaining", len(rem))
	}
}

func itoa64(v int64) string {
	return strconv.FormatInt(v, 10)
}

func TestStarGrowth_DualSourceGitHubHistoryGraduationAndFallback(t *testing.T) {
	gh := newFakeGitHub()
	// Monday Dec 14, 2026 12:00 UTC -> Sunday week starts Dec 13, Dec 6, Nov 29, Nov 22, Nov 15, Nov 8.
	now := time.Date(2026, 12, 14, 12, 0, 0, 0, time.UTC)

	current := now
	var historyCalls atomic.Int32
	var forceStatus atomic.Int32
	var remainingHeader atomic.Int32
	remainingHeader.Store(4500)

	// Build 6 Sunday-start weeks ending on the current week (Sun Dec 13), with today (Dec 14 = index 1) = 0 to test UTC lag trim.
	// Sun Dec 13 = 12, Mon Dec 14 = 0 (trimmed), Dec 6..12 = 10/day (70), earlier weeks = 5/day (35/week).
	buildWeeks := func(todayVal, sunVal int) []map[string]any {
		sunThisWeek := time.Date(2026, 12, 13, 0, 0, 0, 0, time.UTC)
		return []map[string]any{
			{"week": sunThisWeek.Unix(), "total": sunVal + todayVal, "days": [7]int{sunVal, todayVal, 0, 0, 0, 0, 0}},
			{"week": sunThisWeek.AddDate(0, 0, -7).Unix(), "total": 70, "days": [7]int{10, 10, 10, 10, 10, 10, 10}},
			{"week": sunThisWeek.AddDate(0, 0, -14).Unix(), "total": 35, "days": [7]int{5, 5, 5, 5, 5, 5, 5}},
			{"week": sunThisWeek.AddDate(0, 0, -21).Unix(), "total": 35, "days": [7]int{5, 5, 5, 5, 5, 5, 5}},
			{"week": sunThisWeek.AddDate(0, 0, -28).Unix(), "total": 35, "days": [7]int{5, 5, 5, 5, 5, 5, 5}},
			{"week": sunThisWeek.AddDate(0, 0, -35).Unix(), "total": 35, "days": [7]int{5, 5, 5, 5, 5, 5, 5}},
		}
	}
	sunVal := 12

	gh.starHistoryHandler = func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/repos/org/redirected/stargazers/history" {
			http.Redirect(w, r, "/repositories/999/stargazers/history", http.StatusMovedPermanently)
			return
		}
		historyCalls.Add(1)
		if rem := remainingHeader.Load(); rem >= 0 {
			w.Header().Set("X-RateLimit-Remaining", strconv.Itoa(int(rem)))
			w.Header().Set("X-RateLimit-Reset", strconv.FormatInt(current.Add(1*time.Hour).Unix(), 10))
		}
		if code := forceStatus.Load(); code != 0 {
			w.WriteHeader(int(code))
			_, _ = w.Write([]byte(`{"message":"upstream error"}`))
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(buildWeeks(0, sunVal))
	}

	ghSrv := httptest.NewServer(gh)
	defer ghSrv.Close()

	st, err := store.Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()

	client := collector.NewClient(ghSrv.URL+"/graphql", "ghp_test", ghSrv.Client())
	syncer := collector.NewSyncer(st, client)
	syncer.SetNow(func() time.Time { return current })

	srv := server.New(st, syncer, server.Config{})
	ts := httptest.NewServer(srv.Handler())
	defer ts.Close()

	getGrowth := func(id int64, query string) (int, domain.StarGrowthResponse) {
		resp, err := http.Get(ts.URL + "/api/repos/" + itoa64(id) + "/star-growth" + query)
		if err != nil {
			t.Fatal(err)
		}
		defer resp.Body.Close()
		var out domain.StarGrowthResponse
		if err := json.NewDecoder(resp.Body).Decode(&out); err != nil {
			t.Fatal(err)
		}
		return resp.StatusCode, out
	}

	// 1. Newly added redirected repo fetches GitHub stargazers/history via 301 redirect and trims today=0 UTC lag.
	redirRepo, err := st.UpsertCustomRepo(store.CreateRepoInput{FullName: "org/redirected", GroupID: "stars", Priority: 2})
	if err != nil {
		t.Fatal(err)
	}
	_, _ = st.ApplyRepoSnapshot(store.RepoSnapshotUpdate{
		RepoID: redirRepo.ID, CanonicalName: "org/redirected", Stars: 1000, FetchedAt: current,
	})

	code, g1 := getGrowth(redirRepo.ID, "")
	if code != http.StatusOK || g1.Source != domain.StarGrowthSourceGitHubHistory {
		t.Fatalf("expected 200 github_history, got code=%d source=%s", code, g1.Source)
	}
	if historyCalls.Load() != 1 {
		t.Fatalf("expected 1 GitHub history call, got %d", historyCalls.Load())
	}
	if g1.AsOfDate != "2026-12-13" {
		t.Fatalf("expected UTC lag trim to 2026-12-13, got %q", g1.AsOfDate)
	}
	// Last 1 day = Dec 13 (12); last 7d = Dec 7..13 (6*10 + 12 = 72); last 30d = 12 + 70 + 22*5 = 192.
	if g1.Windows.D1.Delta == nil || *g1.Windows.D1.Delta != 12 {
		t.Fatalf("expected d1=12, got %#v", g1.Windows.D1)
	}
	if g1.Windows.D7.Delta == nil || *g1.Windows.D7.Delta != 72 {
		t.Fatalf("expected d7=72, got %#v", g1.Windows.D7)
	}
	if g1.Windows.D30.Delta == nil || *g1.Windows.D30.Delta != 192 {
		t.Fatalf("expected d30=192, got %d", *g1.Windows.D30.Delta)
	}
	if len(g1.DailySeries) != 30 {
		t.Fatalf("expected 30 daily points, got %d", len(g1.DailySeries))
	}

	// 2. Repeated request within 6h hits SQLite cache (0 extra GitHub REST calls).
	current = now.Add(3 * time.Hour)
	_, gCached := getGrowth(redirRepo.ID, "")
	if historyCalls.Load() != 1 || gCached.Source != domain.StarGrowthSourceGitHubHistory {
		t.Fatalf("expected cache hit within 6h (calls=%d, source=%s)", historyCalls.Load(), gCached.Source)
	}

	// 3. ?force=1 bypasses fresh 6h cache and updates cached values.
	sunVal = 20
	_, gForced := getGrowth(redirRepo.ID, "?force=1")
	if historyCalls.Load() != 2 || gForced.Windows.D1.Delta == nil || *gForced.Windows.D1.Delta != 20 {
		t.Fatalf("expected force=1 refresh to re-fetch d1=20 (calls=%d, d1=%#v)", historyCalls.Load(), gForced.Windows.D1)
	}

	// 4. After 6h TTL expires, if GitHub fails (500) and local snapshots cover zero windows, fall back to stale cache!
	current = current.Add(7 * time.Hour)
	forceStatus.Store(http.StatusInternalServerError)
	_, gStale := getGrowth(redirRepo.ID, "")
	if gStale.Source != domain.StarGrowthSourceGitHubHistoryCached || gStale.FetchedAt == nil {
		t.Fatalf("expected stale github_history_cached fallback, got %#v", gStale)
	}

	// 5. Partial local snapshot fallback beats stale cache when at least 1 window is covered.
	partial, err := st.UpsertCustomRepo(store.CreateRepoInput{FullName: "org/fallback-partial", GroupID: "stars", Priority: 2})
	if err != nil {
		t.Fatal(err)
	}
	_ = st.RecordStarSnapshot(partial.ID, 500, current.Add(-24*time.Hour))
	_, _ = st.ApplyRepoSnapshot(store.RepoSnapshotUpdate{
		RepoID: partial.ID, CanonicalName: "org/fallback-partial", Stars: 525, FetchedAt: current,
	})
	forceStatus.Store(http.StatusForbidden)
	_, gPartial := getGrowth(partial.ID, "")
	if gPartial.Source != domain.StarGrowthSourceLocalSnapshots || gPartial.Windows.D1.Delta == nil || *gPartial.Windows.D1.Delta != 25 || gPartial.Windows.D7.Delta != nil {
		t.Fatalf("expected partial local_snapshots fallback on 403, got %#v", gPartial)
	}

	// 6. 404 Sync Error skips remote fetch completely and falls back cleanly.
	forceStatus.Store(0)
	errRepo, err := st.UpsertCustomRepo(store.CreateRepoInput{FullName: "org/gone-404", GroupID: "stars", Priority: 2})
	if err != nil {
		t.Fatal(err)
	}
	_ = st.MarkRepoError(errRepo.ID, domain.ErrorKindNotFound, "404 Not Found", current)
	callsBefore404 := historyCalls.Load()
	_, g404 := getGrowth(errRepo.ID, "")
	if historyCalls.Load() != callsBefore404 || g404.Source != domain.StarGrowthSourceUnavailable {
		t.Fatalf("expected 404 repo to skip GitHub API and return unavailable, calls %d->%d source=%s", callsBefore404, historyCalls.Load(), g404.Source)
	}

	// 7. Automatic 30-day graduation -> 0 GitHub REST calls even with ?force=1, and downtime-gap reversion.
	gradRepo, err := st.UpsertCustomRepo(store.CreateRepoInput{FullName: "org/graduated", GroupID: "stars", Priority: 2})
	if err != nil {
		t.Fatal(err)
	}
	_ = st.RecordStarSnapshot(gradRepo.ID, 100, current.Add(-30*24*time.Hour))
	_ = st.RecordStarSnapshot(gradRepo.ID, 130, current.Add(-7*24*time.Hour))
	_ = st.RecordStarSnapshot(gradRepo.ID, 145, current.Add(-24*time.Hour))
	_, _ = st.ApplyRepoSnapshot(store.RepoSnapshotUpdate{
		RepoID: gradRepo.ID, CanonicalName: "org/graduated", Stars: 150, FetchedAt: current,
	})
	callsBeforeGrad := historyCalls.Load()
	_, gGrad := getGrowth(gradRepo.ID, "?force=1")
	if historyCalls.Load() != callsBeforeGrad {
		t.Fatalf("expected 0 REST calls once graduated, got %d->%d", callsBeforeGrad, historyCalls.Load())
	}
	if gGrad.Source != domain.StarGrowthSourceLocalSnapshots || *gGrad.Windows.D1.Delta != 5 || *gGrad.Windows.D7.Delta != 20 || *gGrad.Windows.D30.Delta != 50 {
		t.Fatalf("unexpected graduated local_snapshots result: %#v", gGrad)
	}

	// Simulate 4-day server downtime leaving 24h uncovered: current advances 4 days without snapshots -> reverts to GitHub history!
	current = current.Add(4 * 24 * time.Hour)
	sunVal = 33
	_, gGap := getGrowth(gradRepo.ID, "")
	if gGap.Source != domain.StarGrowthSourceGitHubHistory || historyCalls.Load() != callsBeforeGrad+1 {
		t.Fatalf("expected temporary revert to github_history on downtime gap, got source=%s calls=%d", gGap.Source, historyCalls.Load())
	}

	// 8. Rate-limit safety floor (X-RateLimit-Remaining <= 10) skips subsequent remote calls.
	remainingHeader.Store(10)
	rateRepo, err := st.UpsertCustomRepo(store.CreateRepoInput{FullName: "org/rate-limited-1", GroupID: "stars", Priority: 2})
	if err != nil {
		t.Fatal(err)
	}
	// First call sees X-RateLimit-Remaining: 10 in header and updates client's tracked quota.
	_, _ = getGrowth(rateRepo.ID, "")
	callsAtFloor := historyCalls.Load()
	rateRepo2, err := st.UpsertCustomRepo(store.CreateRepoInput{FullName: "org/rate-limited-2", GroupID: "stars", Priority: 2})
	if err != nil {
		t.Fatal(err)
	}
	_, gFloor := getGrowth(rateRepo2.ID, "")
	if historyCalls.Load() != callsAtFloor || gFloor.Source != domain.StarGrowthSourceUnavailable {
		t.Fatalf("expected rate-limit floor to skip remote call (calls %d->%d, source=%s)", callsAtFloor, historyCalls.Load(), gFloor.Source)
	}

	// 9. Deleting a repo cascades deletion to repo_star_history_cache.
	reqDel, _ := http.NewRequest(http.MethodDelete, ts.URL+"/api/repos/"+itoa64(redirRepo.ID), nil)
	delResp, err := http.DefaultClient.Do(reqDel)
	if err != nil {
		t.Fatal(err)
	}
	_ = delResp.Body.Close()
	cachedAfterDel, err := st.GetStarHistoryCache(redirRepo.ID)
	if err != nil {
		t.Fatal(err)
	}
	if cachedAfterDel != nil {
		t.Fatalf("expected cascade delete of repo_star_history_cache, got %#v", cachedAfterDel)
	}
}
