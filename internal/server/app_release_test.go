package server_test

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/HungNth/foss-tracker/internal/apprelease"
	"github.com/HungNth/foss-tracker/internal/collector"
	"github.com/HungNth/foss-tracker/internal/domain"
	"github.com/HungNth/foss-tracker/internal/server"
	"github.com/HungNth/foss-tracker/internal/store"
)

func setupAppReleaseServer(
	t *testing.T,
	ghHandler http.Handler,
	version string,
	enabled bool,
) (*httptest.Server, *apprelease.Checker, func(time.Time)) {
	t.Helper()

	ghSrv := httptest.NewServer(ghHandler)
	t.Cleanup(ghSrv.Close)

	st, err := store.Open(filepath.Join(t.TempDir(), "test.db"))
	if err != nil {
		t.Fatalf("open store: %v", err)
	}
	t.Cleanup(func() { _ = st.Close() })

	var mu sync.Mutex
	curTime := time.Date(2026, 12, 8, 10, 0, 0, 0, time.UTC)
	nowFn := func() time.Time {
		mu.Lock()
		defer mu.Unlock()
		return curTime
	}
	setNow := func(next time.Time) {
		mu.Lock()
		curTime = next
		mu.Unlock()
	}

	checker := apprelease.New(apprelease.Options{
		CurrentVersion: version,
		RESTBaseURL:    ghSrv.URL,
		Enabled:        enabled,
		ManualCooldown: 5 * time.Minute,
		HTTPClient:     ghSrv.Client(),
		Now:            nowFn,
	})

	client := collector.NewClient(ghSrv.URL, "ghp_test", ghSrv.Client())
	syncer := collector.NewSyncer(st, client)
	srv := server.New(st, syncer, server.Config{
		Version:    version,
		AppRelease: checker,
	})
	apiSrv := httptest.NewServer(srv.Handler())
	t.Cleanup(apiSrv.Close)
	return apiSrv, checker, setNow
}

func TestAppReleaseHealthFeedSyncAndETag(t *testing.T) {
	t.Parallel()

	var releaseVer atomic.Value
	releaseVer.Store("v0.2.0")
	var failRelease atomic.Bool

	mux := http.NewServeMux()
	mux.HandleFunc("GET /repos/HungNth/foss-tracker/releases", func(w http.ResponseWriter, r *http.Request) {
		if failRelease.Load() {
			w.WriteHeader(http.StatusServiceUnavailable)
			return
		}
		ver := releaseVer.Load().(string)
		_ = json.NewEncoder(w).Encode([]map[string]any{
			{
				"tag_name":     ver,
				"html_url":     "https://github.com/HungNth/foss-tracker/releases/tag/" + ver,
				"published_at": "2026-12-08T09:00:00Z",
			},
		})
	})
	mux.HandleFunc("POST /", func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewEncoder(w).Encode(map[string]any{"data": map[string]any{}, "errors": []any{}})
	})

	apiSrv, checker, setNow := setupAppReleaseServer(t, mux, "v0.1.0", true)
	if err := checker.CheckNow(context.Background()); err != nil {
		t.Fatalf("CheckNow: %v", err)
	}

	// 1. /api/health reports running server version
	healthResp, err := http.Get(apiSrv.URL + "/api/health")
	if err != nil {
		t.Fatalf("GET /api/health: %v", err)
	}
	defer healthResp.Body.Close()
	var health map[string]string
	if err := json.NewDecoder(healthResp.Body).Decode(&health); err != nil {
		t.Fatalf("decode health: %v", err)
	}
	if health["status"] != "ok" || health["version"] != "v0.1.0" {
		t.Fatalf("health = %v, want status=ok version=v0.1.0", health)
	}

	// 2. /api/feed exposes app_release and sets ETag
	feedResp1, err := http.Get(apiSrv.URL + "/api/feed")
	if err != nil {
		t.Fatalf("GET /api/feed: %v", err)
	}
	etag1 := feedResp1.Header.Get("ETag")
	var feed1 domain.FeedResponse
	if err := json.NewDecoder(feedResp1.Body).Decode(&feed1); err != nil {
		_ = feedResp1.Body.Close()
		t.Fatalf("decode feed1: %v", err)
	}
	_ = feedResp1.Body.Close()
	if feed1.AppRelease == nil || feed1.AppRelease.LatestVersion != "v0.2.0" || !feed1.AppRelease.UpdateAvailable {
		t.Fatalf("unexpected feed1.AppRelease: %+v", feed1.AppRelease)
	}

	// Same ETag returns 304
	req304, _ := http.NewRequest(http.MethodGet, apiSrv.URL+"/api/feed", nil)
	req304.Header.Set("If-None-Match", etag1)
	res304, err := http.DefaultClient.Do(req304)
	if err != nil {
		t.Fatalf("304 check: %v", err)
	}
	_ = res304.Body.Close()
	if res304.StatusCode != http.StatusNotModified {
		t.Fatalf("status = %d, want 304", res304.StatusCode)
	}

	// 3. Advancing time beyond cooldown and posting /api/sync refreshes app_release and changes ETag
	releaseVer.Store("v0.3.0")
	setNow(time.Date(2026, 12, 8, 10, 6, 0, 0, time.UTC))
	syncResp, err := http.Post(apiSrv.URL+"/api/sync", "application/json", nil)
	if err != nil {
		t.Fatalf("POST /api/sync: %v", err)
	}
	_ = syncResp.Body.Close()

	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		if checker.Snapshot().LatestVersion == "v0.3.0" {
			break
		}
		time.Sleep(15 * time.Millisecond)
	}
	if got := checker.Snapshot().LatestVersion; got != "v0.3.0" {
		t.Fatalf("after POST /api/sync LatestVersion = %q, want v0.3.0", got)
	}

	reqNew, _ := http.NewRequest(http.MethodGet, apiSrv.URL+"/api/feed", nil)
	reqNew.Header.Set("If-None-Match", etag1)
	resNew, err := http.DefaultClient.Do(reqNew)
	if err != nil {
		t.Fatalf("GET /api/feed with old ETag: %v", err)
	}
	defer resNew.Body.Close()
	if resNew.StatusCode != http.StatusOK {
		t.Fatalf("status with stale ETag = %d, want 200", resNew.StatusCode)
	}
	var feed2 domain.FeedResponse
	if err := json.NewDecoder(resNew.Body).Decode(&feed2); err != nil {
		t.Fatalf("decode feed2: %v", err)
	}
	if feed2.AppRelease == nil || feed2.AppRelease.LatestVersion != "v0.3.0" {
		t.Fatalf("feed2.AppRelease = %+v, want v0.3.0", feed2.AppRelease)
	}

	// 4. Subsequent error preserves v0.3.0 and does not fail /api/feed
	failRelease.Store(true)
	_ = checker.CheckNow(context.Background())
	feedResp3, err := http.Get(apiSrv.URL + "/api/feed")
	if err != nil {
		t.Fatalf("GET /api/feed after upstream failure: %v", err)
	}
	defer feedResp3.Body.Close()
	if feedResp3.StatusCode != http.StatusOK {
		t.Fatalf("status = %d, want 200", feedResp3.StatusCode)
	}
	var feed3 domain.FeedResponse
	if err := json.NewDecoder(feedResp3.Body).Decode(&feed3); err != nil {
		t.Fatalf("decode feed3: %v", err)
	}
	if feed3.AppRelease == nil || feed3.AppRelease.LatestVersion != "v0.3.0" || !feed3.AppRelease.UpdateAvailable {
		t.Fatalf("expected cached v0.3.0 preserved on error, got %+v", feed3.AppRelease)
	}
}
