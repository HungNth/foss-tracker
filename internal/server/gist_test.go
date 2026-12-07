package server_test

import (
	"context"
	"fmt"
	"net/http"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/HungNth/foss-tracker/internal/domain"
	"github.com/HungNth/foss-tracker/internal/notify"
	"github.com/HungNth/foss-tracker/internal/store"
)

const (
	gistIDA = "a1b2c3d4e5f60718293a4b5c6d7e8f90"
	gistIDB = "0f1e2d3c4b5a69788796a5b4c3d2e1f0"
	gistIDC = "123456789abcdef0123456789abcdef0"
)

func newTestGist(owner, id string, now time.Time, shas ...string) fakeGist {
	g := fakeGist{
		Owner:       owner,
		ID:          id,
		Description: "Gist " + id[:6],
		PushedAt:    now.Add(-30 * 24 * time.Hour),
		IsPublic:    true,
		Files:       map[string]string{"main.go": "Go", "notes.txt": ""},
	}
	for i, sha := range shas {
		g.Commits = append(g.Commits, fakeGistCommit{
			Version:     sha,
			CommittedAt: now.Add(-time.Duration(30+i) * 24 * time.Hour),
			Additions:   3 - i,
			Deletions:   i,
		})
	}
	return g
}

func feedRepo(t *testing.T, apiSrv string, fullName string) (domain.TrackedRepo, domain.FeedResponse) {
	t.Helper()
	var feed domain.FeedResponse
	if s := mustJSONRequest(t, http.MethodGet, apiSrv+"/api/feed?archived=all", nil, &feed); s != http.StatusOK {
		t.Fatalf("GET /api/feed status = %d", s)
	}
	for _, r := range feed.Repos {
		if strings.EqualFold(r.FullName, fullName) {
			return r, feed
		}
	}
	return domain.TrackedRepo{}, feed
}

func TestGistTicket01_StarredGistSyncPushedAtGateAndGuards(t *testing.T) {
	now := time.Now().UTC()
	gh := newFakeGitHub()
	gh.addGist(newTestGist("alice", gistIDA, now, "aaaaaaa1111111111111111111111111111111aa", "bbbbbbb2222222222222222222222222222222bb"))
	gh.starGist("alice/" + gistIDA)

	st, syncer, apiSrv, _ := setupTestEnv(t, gh)
	var notices atomic.Int32
	syncer.SetOnUpdates(func(n []domain.UpdateNotice) { notices.Add(int32(len(n))) })
	_ = st

	if _, err := syncer.TriggerSync(context.Background(), "manual"); err != nil {
		t.Fatalf("TriggerSync: %v", err)
	}
	name := "alice/" + gistIDA
	repo, feed := feedRepo(t, apiSrv.URL, name)
	if repo.ID == 0 || repo.Kind != domain.ItemGist || repo.Origin != domain.OriginStarred || repo.TrackMode != domain.TrackCommit {
		t.Fatalf("unexpected starred gist: %+v", repo)
	}
	if repo.Latest == nil || repo.Latest.Kind != domain.KindCommit || repo.Latest.Label != "aaaaaaa" || repo.Latest.Title != "Revision aaaaaaa (+3 \u22120)" {
		t.Fatalf("unexpected latest update: %+v", repo.Latest)
	}
	if repo.HTMLURL != "https://gist.github.com/"+name || repo.Description != "Gist a1b2c3" || repo.Language != "Go" {
		t.Fatalf("unexpected gist metadata: %+v", repo)
	}
	if len(repo.GistFiles) != 2 || repo.GistFiles[0] != (domain.GistFile{Name: "main.go", Language: "Go"}) {
		t.Fatalf("unexpected gist files: %+v", repo.GistFiles)
	}
	if feed.Stats.GistCount != 1 || repo.Unread || notices.Load() != 0 {
		t.Fatalf("first sync must bootstrap silently: gist_count=%d unread=%v notices=%d", feed.Stats.GistCount, repo.Unread, notices.Load())
	}
	if got := gh.gistRESTCalls.Load(); got != 1 {
		t.Fatalf("first sync REST calls = %d, want 1", got)
	}

	if hist := feedHistory(t, apiSrv.URL, repo.ID); len(hist) != 2 || hist[0].Label != "aaaaaaa" || hist[1].Title != "Revision bbbbbbb (+2 \u22121)" {
		t.Fatalf("unexpected revision history: %+v", hist)
	}

	// Unchanged pushedAt costs zero REST calls and preserves the Latest Update.
	if _, err := syncer.TriggerSync(context.Background(), "manual"); err != nil {
		t.Fatalf("TriggerSync 2: %v", err)
	}
	if got := gh.gistRESTCalls.Load(); got != 1 {
		t.Fatalf("unchanged gist REST calls = %d, want still 1", got)
	}
	if again, _ := feedRepo(t, apiSrv.URL, name); again.Latest == nil || again.Latest.Label != "aaaaaaa" {
		t.Fatalf("latest lost after unchanged sync: %+v", again.Latest)
	}

	// A new revision triggers one REST call, marks Unread and emits one notice.
	gh.mu.Lock()
	g := gh.gists[strings.ToLower(name)]
	g.PushedAt = now
	g.Commits = append([]fakeGistCommit{{Version: "ccccccc3333333333333333333333333333333cc", CommittedAt: now, Additions: 7, Deletions: 2}}, g.Commits...)
	gh.mu.Unlock()
	if _, err := syncer.TriggerSync(context.Background(), "manual"); err != nil {
		t.Fatalf("TriggerSync 3: %v", err)
	}
	if got := gh.gistRESTCalls.Load(); got != 2 {
		t.Fatalf("changed gist REST calls = %d, want 2", got)
	}
	repo, _ = feedRepo(t, apiSrv.URL, name)
	if repo.Latest == nil || repo.Latest.Label != "ccccccc" || repo.Latest.Title != "Revision ccccccc (+7 \u22122)" || !repo.Unread {
		t.Fatalf("new revision not recorded: %+v unread=%v", repo.Latest, repo.Unread)
	}
	if notices.Load() != 1 {
		t.Fatalf("notices after new revision = %d, want 1", notices.Load())
	}

	// Track Mode guard: only commit is accepted for gists.
	url := fmt.Sprintf("%s/api/repos/%d", apiSrv.URL, repo.ID)
	if s := mustJSONRequest(t, http.MethodPatch, url, map[string]any{"track_mode": "release"}, nil); s != http.StatusBadRequest {
		t.Fatalf("PATCH release on gist = %d, want 400", s)
	}
	if s := mustJSONRequest(t, http.MethodPatch, url, map[string]any{"track_mode": "commit", "note": "keep"}, nil); s != http.StatusOK {
		t.Fatalf("PATCH commit on gist = %d, want 200", s)
	}
	if s := mustJSONRequest(t, http.MethodGet, fmt.Sprintf("%s/api/repos/%d/readme", apiSrv.URL, repo.ID), nil, nil); s != http.StatusBadRequest {
		t.Fatalf("gist README = %d, want 400", s)
	}

	// Deleted gist: error status, data kept, never auto-removed.
	gh.mu.Lock()
	delete(gh.gists, strings.ToLower(name))
	gh.mu.Unlock()
	if _, err := syncer.TriggerSync(context.Background(), "manual"); err != nil {
		t.Fatalf("TriggerSync 4: %v", err)
	}
	repo, _ = feedRepo(t, apiSrv.URL, name)
	if repo.Status != "error" || !strings.Contains(repo.Error, "gist not found or deleted") || repo.Latest == nil || repo.Latest.Label != "ccccccc" {
		t.Fatalf("deleted gist should keep data with error: status=%q err=%q latest=%+v", repo.Status, repo.Error, repo.Latest)
	}
}

func TestGistTicket01_RateLimitDefersRemainingGistsToNextRun(t *testing.T) {
	now := time.Now().UTC()
	gh := newFakeGitHub()
	ids := []string{gistIDA, gistIDB, gistIDC}
	for i, id := range ids {
		gh.addGist(newTestGist("bob", id, now, fmt.Sprintf("%07d%s", i+1, strings.Repeat("a", 33))))
		gh.starGist("bob/" + id)
	}
	gh.gistRemaining = 11 // first call reports 10 remaining, the floor, so the rest are deferred

	_, syncer, apiSrv, _ := setupTestEnv(t, gh)
	run, err := syncer.TriggerSync(context.Background(), "manual")
	if err != nil {
		t.Fatalf("TriggerSync: %v", err)
	}
	if run.Status != "partial_error" || run.ErrorsCount != 2 {
		t.Fatalf("expected partial_error with 2 deferred gists, got %+v", run)
	}
	var loaded int
	for _, id := range ids {
		if r, _ := feedRepo(t, apiSrv.URL, "bob/"+id); r.Latest != nil {
			loaded++
		}
	}
	if loaded != 1 {
		t.Fatalf("loaded gists = %d, want 1 before quota resets", loaded)
	}

	gh.mu.Lock()
	gh.gistRemaining = 0
	gh.mu.Unlock()
	run, err = syncer.TriggerSync(context.Background(), "manual")
	if err != nil || run.Status != "ok" {
		t.Fatalf("second run = %+v err=%v, want ok", run, err)
	}
	for _, id := range ids {
		if r, _ := feedRepo(t, apiSrv.URL, "bob/"+id); r.Latest == nil || r.Status != "ok" {
			t.Fatalf("gist %s not loaded after resume: %+v", id, r)
		}
	}
}

func TestGistTicket02_ManualAddForms_ConfigRoundTripAndRemove(t *testing.T) {
	now := time.Now().UTC()
	gh := newFakeGitHub()
	gh.addGist(newTestGist("carol", gistIDA, now, "aaaaaaa1111111111111111111111111111111aa"))
	gh.addGist(newTestGist("carol", gistIDB, now, "bbbbbbb2222222222222222222222222222222bb"))
	gh.addGist(newTestGist("carol", gistIDC, now, "ddddddd4444444444444444444444444444444dd"))

	st, _, apiSrv, _ := setupTestEnv(t, gh)

	add := func(input string) (int, domain.TrackedRepo) {
		var out domain.TrackedRepo
		var raw map[string]any
		s := mustJSONRequest(t, http.MethodPost, apiSrv.URL+"/api/repos", map[string]any{"repo": input, "group": "stars", "priority": 2, "note": "n"}, &raw)
		if s == http.StatusCreated {
			out.ID = int64(raw["id"].(float64))
			out.FullName, _ = raw["full_name"].(string)
			out.Kind = domain.ItemKind(raw["kind"].(string))
			out.Origin = domain.RepoOrigin(raw["origin"].(string))
			out.TrackMode = domain.TrackMode(raw["track_mode"].(string))
		}
		return s, out
	}

	// URL form.
	s, a := add("https://gist.github.com/carol/" + gistIDA + "#file-main-go")
	if s != http.StatusCreated || a.FullName != "carol/"+gistIDA || a.Kind != domain.ItemGist || a.Origin != domain.OriginCustom || a.TrackMode != domain.TrackCommit {
		t.Fatalf("URL add = %d %+v", s, a)
	}
	// owner/id form, case-insensitive owner.
	if s, b := add("CAROL/" + gistIDB); s != http.StatusCreated || b.FullName != "carol/"+gistIDB {
		t.Fatalf("owner/id add = %d %+v", s, b)
	}
	// Bare ID resolves the owner from GitHub.
	if s, c := add(gistIDC); s != http.StatusCreated || c.FullName != "carol/"+gistIDC {
		t.Fatalf("bare id add = %d %+v", s, c)
	}
	// Errors are clear and nothing is created.
	if s, _ := add("https://gist.github.com/carol/" + strings.Repeat("e", 32)); s != http.StatusNotFound {
		t.Fatalf("unknown gist add = %d, want 404", s)
	}
	if s, _ := add("https://gist.github.com/carol/not-a-hex-id"); s != http.StatusBadRequest {
		t.Fatalf("malformed gist URL add = %d, want 400", s)
	}
	if s, _ := add("mallory/" + gistIDA); s != http.StatusNotFound {
		t.Fatalf("wrong-owner gist add = %d, want 404", s)
	}

	// Create rejects repo-only settings for gists.
	if s := mustJSONRequest(t, http.MethodPost, apiSrv.URL+"/api/repos", map[string]any{"repo": "carol/" + gistIDA, "track_mode": "release"}, nil); s != http.StatusBadRequest {
		t.Fatalf("create gist with release mode = %d, want 400", s)
	}
	if s := mustJSONRequest(t, http.MethodPost, apiSrv.URL+"/api/repos", map[string]any{"repo": "carol/" + gistIDA, "branch_override": "main"}, nil); s != http.StatusBadRequest {
		t.Fatalf("create gist with branch override = %d, want 400", s)
	}

	// Refresh fetches the Latest Update immediately.
	var refreshed map[string]any
	if s := mustJSONRequest(t, http.MethodPost, fmt.Sprintf("%s/api/repos/%d/refresh", apiSrv.URL, a.ID), nil, &refreshed); s != http.StatusOK {
		t.Fatalf("refresh gist = %d", s)
	}
	if latest, _ := refreshed["latest"].(map[string]any); latest == nil || latest["label"] != "aaaaaaa" {
		t.Fatalf("refreshed latest = %+v", refreshed["latest"])
	}

	// config.yaml exports gists in their own section and re-imports them.
	raw, err := st.ExportConfigYAML()
	if err != nil {
		t.Fatalf("ExportConfigYAML: %v", err)
	}
	yml := string(raw)
	if !strings.Contains(yml, "gists:") || !strings.Contains(yml, "gist: carol/"+gistIDA) {
		t.Fatalf("exported yaml lacks gists section:\n%s", yml)
	}
	if err := st.DeleteRepo(a.ID); err != nil {
		t.Fatalf("DeleteRepo: %v", err)
	}
	if err := st.ImportConfigYAML(raw, now); err != nil {
		t.Fatalf("ImportConfigYAML: %v", err)
	}
	if got, _ := feedRepo(t, apiSrv.URL, "carol/"+gistIDA); got.Kind != domain.ItemGist || got.Origin != domain.OriginCustom || got.Note != "n" {
		t.Fatalf("gist not restored from yaml: %+v", got)
	}

	// An invalid gist id is rejected.
	invalid := strings.Replace(yml, "- gist: carol/"+gistIDB, "- gist: carol/"+gistIDB+"x", 1)
	if err := st.ImportConfigYAML([]byte(invalid), now); err == nil {
		t.Fatalf("expected invalid gist id in yaml to be rejected")
	}

	// A gist omitted from the yaml is removed on import, like a repo.
	var kept []string
	for _, block := range strings.Split(yml, "  - gist: ") {
		if strings.HasPrefix(block, "carol/"+gistIDB) {
			continue
		}
		kept = append(kept, block)
	}
	if err := st.ImportConfigYAML([]byte(strings.Join(kept, "  - gist: ")), now); err != nil {
		t.Fatalf("ImportConfigYAML without gist B: %v", err)
	}
	if gone, _ := feedRepo(t, apiSrv.URL, "carol/"+gistIDB); gone.ID != 0 {
		t.Fatalf("omitted gist should be removed on import: %+v", gone)
	}
	if err := st.ImportConfigYAML(raw, now); err != nil {
		t.Fatalf("re-import full yaml: %v", err)
	}

	// Remove works.
	got, _ := feedRepo(t, apiSrv.URL, "carol/"+gistIDB)
	if s := mustJSONRequest(t, http.MethodDelete, fmt.Sprintf("%s/api/repos/%d", apiSrv.URL, got.ID), nil, nil); s != http.StatusOK {
		t.Fatalf("delete gist = %d", s)
	}
	if again, _ := feedRepo(t, apiSrv.URL, "carol/"+gistIDB); again.ID != 0 {
		t.Fatalf("gist still present after delete")
	}
}

func TestGistTicket03_ExcludeRestoreDropOutAndNotifications(t *testing.T) {
	now := time.Now().UTC()
	gh := newFakeGitHub()
	nameA, nameB := "dave/"+gistIDA, "dave/"+gistIDB
	gh.addGist(newTestGist("dave", gistIDA, now, "aaaaaaa1111111111111111111111111111111aa"))
	gh.addGist(newTestGist("dave", gistIDB, now, "bbbbbbb2222222222222222222222222222222bb"))
	gh.starGist(nameA)
	gh.starGist(nameB)

	st, syncer, apiSrv, _ := setupTestEnv(t, gh)
	var notices atomic.Int32
	syncer.SetOnUpdates(func(n []domain.UpdateNotice) { notices.Add(int32(len(n))) })
	if _, err := syncer.TriggerSync(context.Background(), "manual"); err != nil {
		t.Fatalf("TriggerSync: %v", err)
	}

	a, _ := feedRepo(t, apiSrv.URL, nameA)
	b, _ := feedRepo(t, apiSrv.URL, nameB)
	if a.ID == 0 || b.ID == 0 {
		t.Fatalf("starred gists missing: a=%+v b=%+v", a, b)
	}

	// Exclude a starred gist; it joins the Excluded list with kind gist.
	if s := mustJSONRequest(t, http.MethodPost, fmt.Sprintf("%s/api/repos/%d/exclude", apiSrv.URL, a.ID), map[string]any{"reason": "noisy"}, nil); s != http.StatusOK {
		t.Fatalf("exclude starred gist = %d", s)
	}
	var excluded struct {
		Excluded []domain.ExcludedRepo `json:"excluded"`
	}
	mustJSONRequest(t, http.MethodGet, apiSrv.URL+"/api/excluded", nil, &excluded)
	if len(excluded.Excluded) != 1 || excluded.Excluded[0].FullName != nameA || excluded.Excluded[0].Kind != domain.ItemGist {
		t.Fatalf("excluded list = %+v", excluded.Excluded)
	}
	// A later star sync must not bring it back.
	if _, err := syncer.TriggerSync(context.Background(), "manual"); err != nil {
		t.Fatalf("TriggerSync: %v", err)
	}
	if got, _ := feedRepo(t, apiSrv.URL, nameA); got.ID != 0 {
		t.Fatalf("excluded gist returned after sync")
	}

	// Restore recreates it as starred gist, fetches it at once and sends no notice.
	var restored map[string]any
	if s := mustJSONRequest(t, http.MethodPost, apiSrv.URL+"/api/excluded/restore", map[string]any{"full_name": nameA}, &restored); s != http.StatusOK {
		t.Fatalf("restore gist = %d", s)
	}
	if restored["kind"] != "gist" || restored["origin"] != "starred" || restored["track_mode"] != "commit" || restored["latest"] == nil {
		t.Fatalf("restored gist = %+v", restored)
	}
	if notices.Load() != 0 {
		t.Fatalf("restore must not notify, got %d", notices.Load())
	}

	// Pure custom gist cannot be excluded (409).
	custom, err := st.UpsertCustomRepo(store.CreateRepoInput{Kind: domain.ItemGist, FullName: "dave/" + gistIDC, GroupID: "stars", Priority: domain.PriorityMedium})
	if err != nil {
		t.Fatalf("UpsertCustomRepo gist: %v", err)
	}
	if s := mustJSONRequest(t, http.MethodPost, fmt.Sprintf("%s/api/repos/%d/exclude", apiSrv.URL, custom.ID), map[string]any{}, nil); s != http.StatusConflict {
		t.Fatalf("exclude pure custom gist = %d, want 409", s)
	}

	// Unstarring drops a pure starred gist and keeps a manually added one as custom.
	if _, err := st.UpsertCustomRepo(store.CreateRepoInput{Kind: domain.ItemGist, FullName: nameB, GroupID: "stars", Priority: domain.PriorityHigh}); err != nil {
		t.Fatalf("manual add of starred gist: %v", err)
	}
	gh.mu.Lock()
	gh.starredGists = nil
	gh.mu.Unlock()
	if _, err := syncer.TriggerSync(context.Background(), "manual"); err != nil {
		t.Fatalf("TriggerSync: %v", err)
	}
	if got, _ := feedRepo(t, apiSrv.URL, nameA); got.ID != 0 {
		t.Fatalf("unstarred pure-starred gist should drop out: %+v", got)
	}
	if got, _ := feedRepo(t, apiSrv.URL, nameB); got.Origin != domain.OriginCustom || got.Kind != domain.ItemGist {
		t.Fatalf("custom+starred gist should stay as custom: %+v", got)
	}
}

func TestGistTicket03_NewRevisionNotifiesAndMCPReportsKind(t *testing.T) {
	now := time.Now().UTC()
	gh := newFakeGitHub()
	name := "erin/" + gistIDA
	gh.addGist(newTestGist("erin", gistIDA, now, "aaaaaaa1111111111111111111111111111111aa"))
	gh.starGist(name)

	st, syncer, apiSrv, _ := setupTestEnv(t, gh)
	var got []domain.UpdateNotice
	var mu atomic.Int32
	syncer.SetOnUpdates(func(n []domain.UpdateNotice) { got = append(got, n...); mu.Add(1) })
	if _, err := syncer.TriggerSync(context.Background(), "manual"); err != nil {
		t.Fatalf("TriggerSync: %v", err)
	}

	gh.mu.Lock()
	g := gh.gists[strings.ToLower(name)]
	g.PushedAt = now
	g.Commits = append([]fakeGistCommit{{Version: "eeeeeee5555555555555555555555555555555ee", CommittedAt: now, Additions: 1, Deletions: 1}}, g.Commits...)
	gh.mu.Unlock()
	if _, err := syncer.TriggerSync(context.Background(), "manual"); err != nil {
		t.Fatalf("TriggerSync 2: %v", err)
	}
	if mu.Load() != 1 || len(got) != 1 {
		t.Fatalf("notice callbacks = %d notices = %d, want 1/1", mu.Load(), len(got))
	}
	if n := got[0]; n.Repo.Kind != domain.ItemGist || n.Repo.FullName != name || n.Update.Label != "eeeeeee" {
		t.Fatalf("unexpected notice: %+v", n)
	}

	resp, err := st.QueryRepos(domain.RepoQueryFilter{Query: "erin", Limit: 10})
	if err != nil {
		t.Fatalf("QueryRepos: %v", err)
	}
	if len(resp.Repos) != 1 || resp.Repos[0].Kind != domain.ItemGist {
		t.Fatalf("agent query should report gist kind: %+v", resp.Repos)
	}
	_ = apiSrv
}

func TestGistTicket03_TelegramTextNamesGistRevision(t *testing.T) {
	ev := domain.UpdateNotice{
		Repo:   domain.TrackedRepo{Kind: domain.ItemGist, FullName: "erin/" + gistIDA, Priority: domain.PriorityHigh, HTMLURL: "https://gist.github.com/erin/" + gistIDA},
		Update: domain.Update{Kind: domain.KindCommit, Label: "eeeeeee", Title: "Revision eeeeeee (+1 \u22121)"},
	}
	instant := notify.FormatInstantHTML(ev)
	if !strings.Contains(instant, "Gist revision") || !strings.Contains(instant, "Open gist") {
		t.Fatalf("instant text lacks gist wording: %s", instant)
	}
	digest := strings.Join(notify.FormatDigestHTMLChunks([]domain.UpdateNotice{ev}), "\n")
	if !strings.Contains(digest, "Gist revision") {
		t.Fatalf("digest text lacks gist wording: %s", digest)
	}
}

func feedHistory(t *testing.T, apiSrv string, repoID int64) []domain.Update {
	t.Helper()
	var out struct {
		Updates []domain.Update `json:"updates"`
	}
	if s := mustJSONRequest(t, http.MethodGet, fmt.Sprintf("%s/api/repos/%d/updates", apiSrv, repoID), nil, &out); s != http.StatusOK {
		t.Fatalf("GET updates = %d", s)
	}
	return out.Updates
}
