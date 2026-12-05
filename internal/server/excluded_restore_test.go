package server_test

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/HungNth/foss-tracker/internal/collector"
	"github.com/HungNth/foss-tracker/internal/configsync"
	"github.com/HungNth/foss-tracker/internal/domain"
	"github.com/HungNth/foss-tracker/internal/server"
	"github.com/HungNth/foss-tracker/internal/store"
)

func TestTicket01_ExcludedRestoreFeedCountAndDomainGuards(t *testing.T) {
	tmpDir := t.TempDir()
	dbPath := filepath.Join(tmpDir, "tracker.db")
	cfgPath := filepath.Join(tmpDir, "config.yaml")

	st, err := store.Open(dbPath)
	if err != nil {
		t.Fatalf("store.Open: %v", err)
	}
	t.Cleanup(func() { _ = st.Close() })

	now := time.Now().UTC()
	gh := newFakeGitHub()
	ghSrv := httptest.NewServer(gh)
	t.Cleanup(ghSrv.Close)

	makeNode := func(name, label string) map[string]any {
		return map[string]any{
			"nameWithOwner": name,
			"description":   "Repo " + name,
			"url":           "https://github.com/" + name,
			"releases": map[string]any{
				"nodes": []map[string]any{
					{"tagName": label, "name": label, "publishedAt": now.Add(-time.Hour).Format(time.RFC3339)},
				},
			},
		}
	}

	gh.stars = []fakeStar{
		{FullName: "org/starred-one"},
		{FullName: "org/custom-starred"},
		{FullName: "org/to-restore-fail"},
		{FullName: "org/to-manual-add"},
	}
	gh.repos["org/starred-one"] = makeNode("org/starred-one", "v1.2.3")
	gh.repos["org/custom-starred"] = makeNode("org/custom-starred", "v2.0.0")
	gh.repos["org/custom-only"] = makeNode("org/custom-only", "v0.9.0")
	gh.repos["org/to-manual-add"] = makeNode("org/to-manual-add", "v3.1.0")
	gh.aliasErrors["org/to-restore-fail"] = "upstream gateway timeout"

	client := collector.NewClient(ghSrv.URL, "tok", ghSrv.Client())
	syncer := collector.NewSyncer(st, client)

	var noticesFired atomic.Int32
	syncer.SetOnUpdates(func(notices []domain.UpdateNotice) {
		noticesFired.Add(int32(len(notices)))
	})

	cfgSync := configsync.New(st, cfgPath, configsync.Options{})
	if err := cfgSync.Init(); err != nil {
		t.Fatalf("cfgSync.Init: %v", err)
	}

	srv := server.New(st, syncer, server.Config{
		OnConfigMutated: func() { _ = cfgSync.SyncToFile() },
	})
	apiSrv := httptest.NewServer(srv.Handler())
	t.Cleanup(apiSrv.Close)

	if _, err := st.CreateGroup(domain.Group{ID: "tools", Name: "Tools", Order: 1}); err != nil {
		t.Fatalf("CreateGroup: %v", err)
	}
	if _, err := st.UpdateSettings(domain.Settings{
		StarsEnabled:        true,
		StarsDefaultGroup:   "tools",
		StarsDefaultPrio:    domain.PriorityMedium,
		ExcludePrivate:      true,
		SyncIntervalMinutes: 180,
	}); err != nil {
		t.Fatalf("UpdateSettings: %v", err)
	}

	// Create one pure custom repo and one custom+starred seed before initial stars sync.
	if _, err := st.UpsertCustomRepo(store.CreateRepoInput{FullName: "org/custom-only", GroupID: "tools", Priority: domain.PriorityHigh}); err != nil {
		t.Fatalf("UpsertCustomRepo custom-only: %v", err)
	}
	if _, err := st.UpsertCustomRepo(store.CreateRepoInput{FullName: "org/custom-starred", GroupID: "tools", Priority: domain.PriorityHigh}); err != nil {
		t.Fatalf("UpsertCustomRepo custom-starred: %v", err)
	}

	if _, err := syncer.TriggerSync(context.Background(), "manual"); err != nil {
		t.Fatalf("TriggerSync: %v", err)
	}

	getFeed := func() domain.FeedResponse {
		t.Helper()
		resp, err := http.Get(apiSrv.URL + "/api/feed")
		if err != nil {
			t.Fatalf("GET /api/feed: %v", err)
		}
		defer resp.Body.Close()
		if resp.StatusCode != http.StatusOK {
			t.Fatalf("GET /api/feed status = %d", resp.StatusCode)
		}
		var out domain.FeedResponse
		if err := json.NewDecoder(resp.Body).Decode(&out); err != nil {
			t.Fatalf("decode feed: %v", err)
		}
		return out
	}

	feed := getFeed()
	if feed.Stats.ExcludedCount != 0 {
		t.Fatalf("initial excluded_count = %d, want 0", feed.Stats.ExcludedCount)
	}

	byName := make(map[string]domain.TrackedRepo, len(feed.Repos))
	for _, r := range feed.Repos {
		byName[r.FullName] = r
	}

	// 1. Pure custom repo CANNOT be excluded via POST /api/repos/{id}/exclude (409 Conflict).
	customOnly := byName["org/custom-only"]
	if status := mustJSONRequest(t, http.MethodPost, fmt.Sprintf("%s/api/repos/%d/exclude", apiSrv.URL, customOnly.ID), map[string]any{"reason": "should fail"}, nil); status != http.StatusConflict {
		t.Fatalf("exclude pure custom repo status = %d, want 409", status)
	}

	// 2. Both starred and custom+starred repos CAN be excluded, incrementing stats.excluded_count.
	starredOne := byName["org/starred-one"]
	if status := mustJSONRequest(t, http.MethodPost, fmt.Sprintf("%s/api/repos/%d/exclude", apiSrv.URL, starredOne.ID), map[string]any{"reason": "noisy"}, nil); status != http.StatusOK {
		t.Fatalf("exclude starred repo status = %d, want 200", status)
	}
	customStarred := byName["org/custom-starred"]
	if status := mustJSONRequest(t, http.MethodPost, fmt.Sprintf("%s/api/repos/%d/exclude", apiSrv.URL, customStarred.ID), map[string]any{"reason": "temporary"}, nil); status != http.StatusOK {
		t.Fatalf("exclude custom+starred repo status = %d, want 200", status)
	}

	feedAfterExclude := getFeed()
	if feedAfterExclude.Stats.ExcludedCount != 2 {
		t.Fatalf("excluded_count after 2 excludes = %d, want 2", feedAfterExclude.Stats.ExcludedCount)
	}

	// 3. Invalid or unknown restore requests.
	if status := mustJSONRequest(t, http.MethodPost, apiSrv.URL+"/api/excluded/restore", map[string]any{"full_name": "   "}, nil); status != http.StatusBadRequest {
		t.Fatalf("blank restore status = %d, want 400", status)
	}
	if status := mustJSONRequest(t, http.MethodPost, apiSrv.URL+"/api/excluded/restore", map[string]any{"full_name": "org/not-excluded"}, nil); status != http.StatusNotFound {
		t.Fatalf("unknown restore status = %d, want 404", status)
	}

	// 4. Instant restore happy path (case-insensitive match on full_name):
	// resets notice counter first to confirm bootstrapped=0 produces zero notification dispatches on immediate fetch.
	noticesFired.Store(0)
	var restored domain.TrackedRepo
	if status := mustJSONRequest(t, http.MethodPost, apiSrv.URL+"/api/excluded/restore", map[string]any{"full_name": "ORG/STARRED-ONE"}, &restored); status != http.StatusOK {
		t.Fatalf("restore status = %d, want 200", status)
	}
	if restored.FullName != "org/starred-one" || restored.Origin != domain.OriginStarred {
		t.Fatalf("unexpected restored repo identity/origin: %+v", restored)
	}
	if restored.GroupID != "tools" || restored.Priority != domain.PriorityMedium {
		t.Fatalf("expected restored repo defaults group=tools priority=2, got group=%s priority=%d", restored.GroupID, restored.Priority)
	}
	if restored.Status != "ok" || restored.Latest == nil || restored.Latest.Label != "v1.2.3" {
		t.Fatalf("expected immediate GitHub refresh Latest Update v1.2.3, got %+v", restored)
	}
	if noticesFired.Load() != 0 {
		t.Fatalf("expected zero notification notices on un-bootstrapped restore, got %d", noticesFired.Load())
	}

	// Verify RefreshRepo bootstrapped the restored repo cleanly (future updates will notify) while suppressing notices on restore itself,
	// and config.yaml drops org/starred-one from exclude_repos without adding to repos:.
	stored, err := st.GetTrackedRepo(restored.ID)
	if err != nil {
		t.Fatalf("GetTrackedRepo: %v", err)
	}
	if !stored.Bootstrapped {
		t.Fatalf("expected restored repo to become bootstrapped after successful RefreshRepo")
	}

	cfgRaw, err := os.ReadFile(cfgPath)
	if err != nil {
		t.Fatalf("ReadFile config.yaml: %v", err)
	}
	cfgStr := string(cfgRaw)
	if strings.Contains(cfgStr, "org/starred-one") {
		t.Fatalf("expected config.yaml neither to list restored starred repo in exclude_repos nor repos:, got:\n%s", cfgStr)
	}

	feedAfterRestore := getFeed()
	if feedAfterRestore.Stats.ExcludedCount != 1 {
		t.Fatalf("excluded_count after restore = %d, want 1", feedAfterRestore.Stats.ExcludedCount)
	}

	// 5. GitHub fetch error on restore still commits un-exclusion and Tracked Repo with status='error'.
	toFail := byName["org/to-restore-fail"]
	if status := mustJSONRequest(t, http.MethodPost, fmt.Sprintf("%s/api/repos/%d/exclude", apiSrv.URL, toFail.ID), map[string]any{"reason": "temp"}, nil); status != http.StatusOK {
		t.Fatalf("exclude to-restore-fail = %d", status)
	}
	var failedRestored domain.TrackedRepo
	if status := mustJSONRequest(t, http.MethodPost, apiSrv.URL+"/api/excluded/restore", map[string]any{"full_name": "org/to-restore-fail"}, &failedRestored); status != http.StatusOK {
		t.Fatalf("restore with upstream error status = %d, want 200", status)
	}
	if failedRestored.Status != "error" || !strings.Contains(failedRestored.Error, "gateway timeout") {
		t.Fatalf("expected status=error with gateway timeout, got %+v", failedRestored)
	}
	storedFailed, err := st.GetTrackedRepo(failedRestored.ID)
	if err != nil {
		t.Fatalf("GetTrackedRepo failedRestored: %v", err)
	}
	if storedFailed.Bootstrapped {
		t.Fatalf("expected failed restore to stay un-bootstrapped (bootstrapped=false)")
	}
	excludedList, err := st.ListExcludedRepos()
	if err != nil {
		t.Fatalf("ListExcludedRepos: %v", err)
	}
	for _, ex := range excludedList {
		if ex.FullName == "org/to-restore-fail" {
			t.Fatalf("expected org/to-restore-fail removed from excluded_repos even when GitHub refresh fails")
		}
	}

	// 6. Manual Add repo (POST /api/repos) atomically removes matching entry from excluded_repos.
	toManual := byName["org/to-manual-add"]
	if status := mustJSONRequest(t, http.MethodPost, fmt.Sprintf("%s/api/repos/%d/exclude", apiSrv.URL, toManual.ID), map[string]any{"reason": "muted earlier"}, nil); status != http.StatusOK {
		t.Fatalf("exclude to-manual-add = %d", status)
	}
	var addedManual domain.TrackedRepo
	if status := mustJSONRequest(t, http.MethodPost, apiSrv.URL+"/api/repos", map[string]any{
		"repo":     "org/to-manual-add",
		"group":    "tools",
		"priority": 1,
	}, &addedManual); status != http.StatusCreated {
		t.Fatalf("POST /api/repos status = %d, want 201", status)
	}
	excludedAfterAdd, err := st.ListExcludedRepos()
	if err != nil {
		t.Fatalf("ListExcludedRepos after manual add: %v", err)
	}
	for _, ex := range excludedAfterAdd {
		if strings.EqualFold(ex.FullName, "org/to-manual-add") {
			t.Fatalf("expected POST /api/repos to clear excluded entry org/to-manual-add, still got %+v", excludedAfterAdd)
		}
	}
	cfgAfterAdd, _ := os.ReadFile(cfgPath)
	if !strings.Contains(string(cfgAfterAdd), "org/to-manual-add") {
		t.Fatalf("expected custom repo in config.yaml repos section")
	}
	// Make sure org/to-manual-add only appears once (in repos:, not in exclude_repos:)
	if strings.Count(string(cfgAfterAdd), "org/to-manual-add") != 1 {
		t.Fatalf("expected org/to-manual-add to appear only once in config.yaml, got:\n%s", string(cfgAfterAdd))
	}
}
