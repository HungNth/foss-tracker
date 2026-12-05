package server_test

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/nth/github-foss-tracker/internal/collector"
	"github.com/nth/github-foss-tracker/internal/configsync"
	"github.com/nth/github-foss-tracker/internal/domain"
	"github.com/nth/github-foss-tracker/internal/server"
	"github.com/nth/github-foss-tracker/internal/store"
)

func setupLiveConfigEnv(t *testing.T, gh *fakeGitHubHandler, configPath string) (*store.Store, *collector.Syncer, *configsync.Manager, *httptest.Server, *atomic.Int32) {
	t.Helper()
	ghSrv := httptest.NewServer(gh)
	t.Cleanup(ghSrv.Close)

	dbPath := filepath.Join(t.TempDir(), "live.db")
	st, err := store.Open(dbPath)
	if err != nil {
		t.Fatalf("open store: %v", err)
	}
	t.Cleanup(func() { _ = st.Close() })

	client := collector.NewClient(ghSrv.URL, "ghp_test_token", ghSrv.Client())
	syncer := collector.NewSyncer(st, client)

	var reloads atomic.Int32
	mgr := configsync.New(st, configPath, configsync.Options{
		PollInterval: 15 * time.Millisecond,
		Debounce:     15 * time.Millisecond,
		OnReload: func() {
			syncer.NotifyScheduleChanged()
			reloads.Add(1)
		},
	})
	srv := server.New(st, syncer, server.Config{
		OnConfigMutated: func() {
			if err := mgr.SyncToFile(); err != nil {
				t.Errorf("sync config to file: %v", err)
			}
		},
	})
	apiSrv := httptest.NewServer(srv.Handler())
	t.Cleanup(apiSrv.Close)

	return st, syncer, mgr, apiSrv, &reloads
}

func TestConfigSync_StartupBootstrapAndReconcile(t *testing.T) {
	tmpDir := t.TempDir()
	cfgPath := filepath.Join(tmpDir, "config", "config.yaml")

	gh := newFakeGitHub()
	st, _, mgr, _, reloads := setupLiveConfigEnv(t, gh, cfgPath)

	// Seed pre-existing SQLite state before config.yaml exists.
	if err := st.UpsertGroup(domain.Group{ID: "dev", Name: "Dev Tools", Order: 1, Color: "#3b82f6"}); err != nil {
		t.Fatal(err)
	}
	if _, err := st.UpsertCustomRepo(store.CreateRepoInput{
		FullName:  "jdx/mise",
		GroupID:   "dev",
		Priority:  1,
		TrackMode: domain.TrackAuto,
		UpdateCmd: "mise self-update",
		Note:      "Runtime manager",
	}); err != nil {
		t.Fatal(err)
	}
	if err := st.AddExcludedRepo("noisy/repo", "too noisy", time.Now().UTC()); err != nil {
		t.Fatal(err)
	}

	// Missing CONFIG_PATH -> Init must bootstrap YAML from SQLite without losing data.
	if err := mgr.Init(); err != nil {
		t.Fatalf("Init bootstrap failed: %v", err)
	}
	raw, err := os.ReadFile(cfgPath)
	if err != nil {
		t.Fatalf("expected bootstrapped config.yaml at %s: %v", cfgPath, err)
	}
	if !strings.Contains(string(raw), "jdx/mise") || !strings.Contains(string(raw), "noisy/repo") {
		t.Fatalf("bootstrapped YAML missing seeded entries:\n%s", string(raw))
	}
	count, err := st.CountTrackedRepos()
	if err != nil || count != 1 {
		t.Fatalf("expected 1 tracked repo preserved after bootstrap, got %d (err=%v)", count, err)
	}
	_ = st.Close()

	// Re-open against an existing edited config.yaml -> Init must reconcile into SQLite.
	editedYAML := `schedule_hours: 2
stars:
  enabled: true
  default_group: stars
  default_priority: 3
  exclude_private: true
  exclude_repos:
    - other/muted
groups:
  - id: core
    name: Core Tools
    order: 1
  - id: stars
    name: GitHub Stars
    order: 99
repos:
  - repo: cli/cli
    group: core
    priority: 1
    track_mode: release
`
	if err := os.WriteFile(cfgPath, []byte(editedYAML), 0o644); err != nil {
		t.Fatal(err)
	}

	st2, _, mgr2, apiSrv2, reloads2 := setupLiveConfigEnv(t, gh, cfgPath)
	_ = st2
	if err := mgr2.Init(); err != nil {
		t.Fatalf("Init reconcile failed: %v", err)
	}
	if reloads2.Load() != 1 || reloads.Load() != 0 {
		t.Fatalf("unexpected reload counts: reloads2=%d reloads1=%d", reloads2.Load(), reloads.Load())
	}

	var settings domain.Settings
	resp, _ := http.Get(apiSrv2.URL + "/api/settings")
	_ = json.NewDecoder(resp.Body).Decode(&settings)
	resp.Body.Close()
	if settings.SyncIntervalMinutes != 120 {
		t.Fatalf("expected schedule_hours=2 -> 120m, got %d", settings.SyncIntervalMinutes)
	}

	feedResp, _ := http.Get(apiSrv2.URL + "/api/feed")
	var feed domain.FeedResponse
	_ = json.NewDecoder(feedResp.Body).Decode(&feed)
	feedResp.Body.Close()
	if len(feed.Repos) != 1 || feed.Repos[0].FullName != "cli/cli" {
		t.Fatalf("expected reconciled repo cli/cli, got %+v", feed.Repos)
	}
}

func TestConfigSync_LiveHostEditsFullReconciliationAndLoopGuard(t *testing.T) {
	tmpDir := t.TempDir()
	cfgPath := filepath.Join(tmpDir, "config.yaml")

	now := time.Now().UTC()
	gh := newFakeGitHub()
	gh.stars = []fakeStar{
		{FullName: "starred/pure"},
		{FullName: "starred/customized"},
	}
	gh.repos["starred/pure"] = map[string]any{
		"nameWithOwner": "starred/pure", "url": "https://github.com/starred/pure",
		"releases": map[string]any{"nodes": []map[string]any{{"tagName": "v1.0.0", "name": "v1.0.0", "publishedAt": now.Add(-1 * time.Hour).Format(time.RFC3339)}}},
	}
	gh.repos["starred/customized"] = map[string]any{
		"nameWithOwner": "starred/customized", "url": "https://github.com/starred/customized",
		"releases": map[string]any{"nodes": []map[string]any{{"tagName": "v2.0.0", "name": "v2.0.0", "publishedAt": now.Add(-1 * time.Hour).Format(time.RFC3339)}}},
	}
	gh.repos["custom/only"] = map[string]any{
		"nameWithOwner": "custom/only", "url": "https://github.com/custom/only",
		"releases": map[string]any{"nodes": []map[string]any{{"tagName": "v0.5.0", "name": "v0.5.0", "publishedAt": now.Add(-1 * time.Hour).Format(time.RFC3339)}}},
	}

	initialYAML := `schedule_hours: 3
stars:
  enabled: true
  default_group: stars
  default_priority: 3
  exclude_private: true
  exclude_repos:
    - temp/excluded
groups:
  - id: tools
    name: Tools
    order: 1
  - id: stars
    name: GitHub Stars
    order: 99
repos:
  - repo: starred/customized
    group: tools
    priority: 1
    track_mode: release
    update_cmd: brew upgrade customized
    note: Keep history
  - repo: custom/only
    group: tools
    priority: 2
`
	if err := os.WriteFile(cfgPath, []byte(initialYAML), 0o644); err != nil {
		t.Fatal(err)
	}

	st, syncer, mgr, apiSrv, reloads := setupLiveConfigEnv(t, gh, cfgPath)
	if err := mgr.Init(); err != nil {
		t.Fatal(err)
	}
	if _, err := syncer.TriggerSync(context.Background(), "manual"); err != nil {
		t.Fatal(err)
	}

	// Mark starred/customized as seen so we can verify downgrade preserves Seen Marker and Updates.
	repos, _ := st.ListAllTrackedRepos()
	var customStarredID int64
	for _, r := range repos {
		if r.FullName == "starred/customized" {
			customStarredID = r.ID
		}
	}
	if customStarredID == 0 {
		t.Fatal("missing starred/customized")
	}
	if _, err := st.MarkRepoSeen(customStarredID); err != nil {
		t.Fatal(err)
	}

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	mgr.Start(ctx)

	// 1. Write malformed YAML on host -> SQLite state must stay intact.
	if err := os.WriteFile(cfgPath, []byte(":::bad: [yaml"), 0o644); err != nil {
		t.Fatal(err)
	}
	time.Sleep(100 * time.Millisecond)
	reloadsBeforeBad := reloads.Load()
	countStill, _ := st.CountTrackedRepos()
	if countStill != 3 {
		t.Fatalf("malformed YAML changed repo count to %d", countStill)
	}

	// 2. Write valid updated YAML via atomic rename (removing tools group, custom/only, starred/customized, and temp/excluded; bumping schedule_hours=6).
	updatedYAML := `schedule_hours: 6
stars:
  enabled: true
  default_group: stars
  default_priority: 3
  exclude_private: true
groups:
  - id: stars
    name: GitHub Stars
    order: 99
repos: []
`
	tmpWrite := cfgPath + ".editor-tmp"
	if err := os.WriteFile(tmpWrite, []byte(updatedYAML), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.Rename(tmpWrite, cfgPath); err != nil {
		t.Fatal(err)
	}

	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		if reloads.Load() > reloadsBeforeBad {
			break
		}
		time.Sleep(20 * time.Millisecond)
	}
	if reloads.Load() <= reloadsBeforeBad {
		t.Fatal("timed out waiting for live external config reload")
	}

	// Verify full reconciliation effects.
	afterRepos, _ := st.ListAllTrackedRepos()
	byName := make(map[string]domain.TrackedRepo, len(afterRepos))
	for _, r := range afterRepos {
		byName[r.FullName] = r
	}
	if _, exists := byName["custom/only"]; exists {
		t.Fatal("expected omitted custom-only repo custom/only to be deleted")
	}
	if _, exists := byName["starred/pure"]; !exists {
		t.Fatal("expected pure starred repo starred/pure to remain untouched")
	}
	downgraded, ok := byName["starred/customized"]
	if !ok {
		t.Fatal("expected omitted custom+starred repo to remain as starred")
	}
	if downgraded.Origin != domain.OriginStarred || downgraded.GroupID != "stars" || downgraded.Priority != 3 ||
		downgraded.Note != "" || downgraded.UpdateCmd != "" || downgraded.SeenLabel != "v2.0.0" || downgraded.Latest == nil {
		t.Fatalf("unexpected downgraded state: %+v", downgraded)
	}
	updates, err := st.GetRepoUpdates(downgraded.ID)
	if err != nil || len(updates) == 0 {
		t.Fatalf("expected Update history preserved after downgrade, got len=%d err=%v", len(updates), err)
	}
	excluded, _ := st.ListExcludedRepos()
	if len(excluded) != 0 {
		t.Fatalf("expected omitted exclusion temp/excluded to be removed, got %+v", excluded)
	}
	groups, _ := st.ListGroups()
	if len(groups) != 1 || groups[0].ID != "stars" {
		t.Fatalf("expected omitted group tools deleted, got %+v", groups)
	}
	settings, _ := st.GetSettings()
	if settings.SyncIntervalMinutes != 360 {
		t.Fatalf("expected schedule_hours=6 -> 360m, got %d", settings.SyncIntervalMinutes)
	}

	// 3. Mutate via HTTP API -> must write back atomically to config.yaml WITHOUT triggering a reload loop.
	reloadsBeforeAPI := reloads.Load()
	addGroupBody := `{"id":"ai","name":"AI & Agents","order":1}`
	gResp, err := http.Post(apiSrv.URL+"/api/groups", "application/json", strings.NewReader(addGroupBody))
	if err != nil || gResp.StatusCode != http.StatusCreated {
		t.Fatalf("create group via API failed: status=%v err=%v", gResp, err)
	}
	gResp.Body.Close()

	addRepoBody := `{"repo":"cli/cli","group":"ai","priority":1,"track_mode":"release","note":"API synced"}`
	rResp, err := http.Post(apiSrv.URL+"/api/repos", "application/json", bytes.NewBufferString(addRepoBody))
	if err != nil || rResp.StatusCode != http.StatusCreated {
		t.Fatalf("create repo via API failed: status=%v err=%v", rResp, err)
	}
	rResp.Body.Close()

	// Wait past several poll+debounce cycles to verify write-back content and zero self-reload loops.
	time.Sleep(150 * time.Millisecond)
	diskYAML, err := os.ReadFile(cfgPath)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(diskYAML), "cli/cli") || !strings.Contains(string(diskYAML), "API synced") || !strings.Contains(string(diskYAML), "id: ai") {
		t.Fatalf("expected API mutations written back to config.yaml:\n%s", string(diskYAML))
	}
	if got := reloads.Load(); got != reloadsBeforeAPI {
		t.Fatalf("expected zero self-reload ticks after server write-back, got +%d reloads", got-reloadsBeforeAPI)
	}

	// 4. Omitted stars.default_group without "stars" group must be rejected; omitted group reassigns to configured default_group.
	badDefaultYAML := `stars:
  enabled: true
groups:
  - id: only
    name: Only Group
    order: 1
`
	if err := st.ImportConfigYAML([]byte(badDefaultYAML), time.Now().UTC()); err == nil {
		t.Fatal("expected error when stars.default_group omitted and 'stars' missing from groups")
	}

	customDefaultYAML := `stars:
  enabled: true
  default_group: inbox
  default_priority: 3
groups:
  - id: inbox
    name: Inbox
    order: 10
  - id: alpha
    name: Alpha
    order: 1
repos:
  - repo: cli/cli
    group: inbox
    priority: 1
`
	if err := st.ImportConfigYAML([]byte(customDefaultYAML), time.Now().UTC()); err != nil {
		t.Fatalf("unexpected error importing custom default_group: %v", err)
	}
	rAfter, _ := st.ListAllTrackedRepos()
	for _, r := range rAfter {
		if r.FullName == "starred/customized" && r.GroupID != "inbox" {
			t.Fatalf("expected omitted group's repo reassigned to stars.default_group 'inbox', got %q", r.GroupID)
		}
	}
}

func TestComposeAndEnvExampleParity(t *testing.T) {
	composeRaw, err := os.ReadFile(filepath.Join("..", "..", "docker-compose.yml"))
	if err != nil {
		t.Fatalf("read docker-compose.yml: %v", err)
	}
	envRaw, err := os.ReadFile(filepath.Join("..", "..", ".env.example"))
	if err != nil {
		t.Fatalf("read .env.example: %v", err)
	}
	composeStr := string(composeRaw)
	envStr := string(envRaw)

	for _, legacy := range []string{"CONFIG_SEED_PATH", "SYNC_INTERVAL"} {
		if strings.Contains(composeStr, legacy) {
			t.Fatalf("docker-compose.yml still references removed variable %s", legacy)
		}
		if strings.Contains(envStr, legacy) {
			t.Fatalf(".env.example still references removed variable %s", legacy)
		}
	}

	if !strings.Contains(composeStr, "./config:/config") {
		t.Fatal("docker-compose.yml must mount ./config:/config read-write")
	}

	varRe := regexp.MustCompile(`\$\{([A-Z0-9_]+)[^}]*\}`)
	matches := varRe.FindAllStringSubmatch(composeStr, -1)
	if len(matches) == 0 {
		t.Fatal("no template variables found in docker-compose.yml")
	}
	seen := make(map[string]struct{})
	for _, m := range matches {
		name := m[1]
		if _, ok := seen[name]; ok {
			continue
		}
		seen[name] = struct{}{}
		entryRe := regexp.MustCompile(`(?m)^#?\s*` + regexp.QuoteMeta(name) + `=`)
		if !entryRe.MatchString(envStr) {
			t.Fatalf(".env.example is missing Compose variable %s", name)
		}
	}
}
