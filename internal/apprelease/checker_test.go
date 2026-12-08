package apprelease_test

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/HungNth/foss-tracker/internal/apprelease"
)

func TestSemVerCompareAndAvailability(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name    string
		current string
		latest  string
		want    bool
	}{
		{"minor multi-digit numerically newer", "v1.2.0", "v1.10.0", true},
		{"same version not update", "v1.2.0", "v1.2.0", false},
		{"older latest not downgrade", "v1.10.0", "v1.2.0", false},
		{"stable ignores prerelease", "v1.0.0", "v1.1.0-rc.1", false},
		{"prerelease accepts newer prerelease", "v1.1.0-beta.2", "v1.1.0-beta.10", true},
		{"prerelease accepts numeric over earlier alpha", "v1.1.0-1", "v1.1.0-alpha", true},
		{"prerelease accepts stable same core", "v1.1.0-rc.1", "v1.1.0", true},
		{"dev build suppresses update available", "dev", "v9.9.9", false},
		{"non-semver latest ignored", "v1.0.0", "nightly", false},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := apprelease.IsUpdateAvailable(tc.current, tc.latest); got != tc.want {
				t.Fatalf("IsUpdateAvailable(%q, %q) = %v, want %v", tc.current, tc.latest, got, tc.want)
			}
		})
	}
}

func TestCheckerPrefersReleaseIgnoresDraftsAndPrereleases(t *testing.T) {
	t.Parallel()

	var authHeader atomic.Value
	pubV2 := time.Date(2026, 12, 8, 9, 0, 0, 0, time.UTC)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		authHeader.Store(r.Header.Get("Authorization"))
		if r.URL.Path == "/repos/HungNth/foss-tracker/releases" {
			_ = json.NewEncoder(w).Encode([]map[string]any{
				{
					"tag_name":   "v9.9.9",
					"html_url":   "https://github.com/HungNth/foss-tracker/releases/tag/v9.9.9",
					"draft":      true,
					"prerelease": false,
				},
				{
					"tag_name":   "v2.0.0-rc.1",
					"html_url":   "https://github.com/HungNth/foss-tracker/releases/tag/v2.0.0-rc.1",
					"draft":      false,
					"prerelease": true,
				},
				{
					"tag_name":     "v1.10.0",
					"html_url":     "https://github.com/HungNth/foss-tracker/releases/tag/v1.10.0",
					"draft":        false,
					"prerelease":   false,
					"published_at": pubV2.Format(time.RFC3339),
				},
				{
					"tag_name":     "v1.2.0",
					"html_url":     "https://github.com/HungNth/foss-tracker/releases/tag/v1.2.0",
					"draft":        false,
					"prerelease":   false,
					"published_at": pubV2.Add(-24 * time.Hour).Format(time.RFC3339),
				},
			})
			return
		}
		http.NotFound(w, r)
	}))
	defer srv.Close()

	now := time.Date(2026, 12, 8, 10, 0, 0, 0, time.UTC)
	chk := apprelease.New(apprelease.Options{
		CurrentVersion: "v1.2.0",
		RESTBaseURL:    srv.URL,
		Token:          "secret-tok",
		Enabled:        true,
		Now:            func() time.Time { return now },
	})
	if err := chk.CheckNow(context.Background()); err != nil {
		t.Fatalf("CheckNow: %v", err)
	}

	snap := chk.Snapshot()
	if snap.CurrentVersion != "v1.2.0" {
		t.Fatalf("CurrentVersion = %q, want v1.2.0", snap.CurrentVersion)
	}
	if snap.LatestVersion != "v1.10.0" {
		t.Fatalf("LatestVersion = %q, want v1.10.0", snap.LatestVersion)
	}
	if snap.ReleaseURL != "https://github.com/HungNth/foss-tracker/releases/tag/v1.10.0" {
		t.Fatalf("ReleaseURL = %q", snap.ReleaseURL)
	}
	if snap.PublishedAt == nil || !snap.PublishedAt.Equal(pubV2) {
		t.Fatalf("PublishedAt = %v, want %v", snap.PublishedAt, pubV2)
	}
	if !snap.UpdateAvailable {
		t.Fatalf("UpdateAvailable = false, want true")
	}
	if snap.CheckedAt == nil || !snap.CheckedAt.Equal(now) {
		t.Fatalf("CheckedAt = %v, want %v", snap.CheckedAt, now)
	}
	if got, _ := authHeader.Load().(string); got != "Bearer secret-tok" {
		t.Fatalf("Authorization = %q, want Bearer secret-tok", got)
	}
}

func TestCheckerFallsBackToTagsWhenNoReleaseExists(t *testing.T) {
	t.Parallel()

	for _, status := range []int{http.StatusNotFound, http.StatusOK} {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			switch r.URL.Path {
			case "/repos/HungNth/foss-tracker/releases":
				w.WriteHeader(status)
				if status == http.StatusOK {
					_, _ = w.Write([]byte("[]"))
				}
			case "/repos/HungNth/foss-tracker/tags":
				_ = json.NewEncoder(w).Encode([]map[string]any{
					{"name": "not-semver"},
					{"name": "v0.3.0-rc.1"},
					{"name": "v0.2.0"},
					{"name": "v0.1.5"},
				})
			default:
				http.NotFound(w, r)
			}
		}))

		chk := apprelease.New(apprelease.Options{
			CurrentVersion: "v0.1.0",
			RESTBaseURL:    srv.URL,
			Enabled:        true,
		})
		if err := chk.CheckNow(context.Background()); err != nil {
			srv.Close()
			t.Fatalf("status=%d CheckNow: %v", status, err)
		}
		snap := chk.Snapshot()
		srv.Close()

		if snap.LatestVersion != "v0.2.0" {
			t.Fatalf("status=%d LatestVersion = %q, want v0.2.0", status, snap.LatestVersion)
		}
		if snap.ReleaseURL != "https://github.com/HungNth/foss-tracker/releases/tag/v0.2.0" {
			t.Fatalf("status=%d ReleaseURL = %q", status, snap.ReleaseURL)
		}
		if snap.PublishedAt != nil {
			t.Fatalf("status=%d PublishedAt = %v, want nil for tag fallback", status, snap.PublishedAt)
		}
		if !snap.UpdateAvailable {
			t.Fatalf("status=%d UpdateAvailable = false, want true", status)
		}
	}
}

func TestCheckerDevPopulatesLatestWithoutUpdateFlag(t *testing.T) {
	t.Parallel()

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewEncoder(w).Encode([]map[string]any{
			{
				"tag_name": "v1.0.0",
				"html_url": "https://github.com/HungNth/foss-tracker/releases/tag/v1.0.0",
			},
		})
	}))
	defer srv.Close()

	chk := apprelease.New(apprelease.Options{
		CurrentVersion: "dev",
		RESTBaseURL:    srv.URL,
		Enabled:        true,
	})
	if err := chk.CheckNow(context.Background()); err != nil {
		t.Fatalf("CheckNow: %v", err)
	}
	snap := chk.Snapshot()
	if snap.LatestVersion != "v1.0.0" || snap.ReleaseURL == "" {
		t.Fatalf("expected latest release populated for dev build: %+v", snap)
	}
	if snap.UpdateAvailable {
		t.Fatalf("UpdateAvailable = true for dev build, want false")
	}
}

func TestCheckerErrorPreservesCacheAndDisabledMakesZeroCalls(t *testing.T) {
	t.Parallel()

	var calls atomic.Int32
	var fail atomic.Bool
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		if fail.Load() {
			w.WriteHeader(http.StatusInternalServerError)
			return
		}
		_ = json.NewEncoder(w).Encode([]map[string]any{
			{
				"tag_name": "v0.2.0",
				"html_url": "https://github.com/HungNth/foss-tracker/releases/tag/v0.2.0",
			},
		})
	}))
	defer srv.Close()

	disabled := apprelease.New(apprelease.Options{
		CurrentVersion: "v0.1.0",
		RESTBaseURL:    srv.URL,
		Enabled:        false,
	})
	ctx, cancel := context.WithCancel(context.Background())
	disabled.Start(ctx)
	_ = disabled.TriggerRefresh(ctx)
	_ = disabled.CheckNow(ctx)
	cancel()
	if calls.Load() != 0 {
		t.Fatalf("disabled checker made %d calls, want 0", calls.Load())
	}

	chk := apprelease.New(apprelease.Options{
		CurrentVersion: "v0.1.0",
		RESTBaseURL:    srv.URL,
		Enabled:        true,
	})
	if err := chk.CheckNow(context.Background()); err != nil {
		t.Fatalf("initial CheckNow: %v", err)
	}
	fail.Store(true)
	if err := chk.CheckNow(context.Background()); err == nil {
		t.Fatalf("expected error on 500 response")
	}
	snap := chk.Snapshot()
	if snap.LatestVersion != "v0.2.0" || !snap.UpdateAvailable {
		t.Fatalf("cache was lost on error: %+v", snap)
	}
}

func TestCheckerTriggerRefreshCooldown(t *testing.T) {
	t.Parallel()

	var calls atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/repos/HungNth/foss-tracker/releases" {
			calls.Add(1)
			_ = json.NewEncoder(w).Encode([]map[string]any{
				{
					"tag_name": "v0.1.0",
					"html_url": "https://github.com/HungNth/foss-tracker/releases/tag/v0.1.0",
				},
			})
			return
		}
		http.NotFound(w, r)
	}))
	defer srv.Close()

	var nowMu sync.Mutex
	now := time.Date(2026, 12, 8, 10, 0, 0, 0, time.UTC)
	chk := apprelease.New(apprelease.Options{
		CurrentVersion: "v0.1.0",
		RESTBaseURL:    srv.URL,
		Enabled:        true,
		ManualCooldown: 5 * time.Minute,
		Now: func() time.Time {
			nowMu.Lock()
			defer nowMu.Unlock()
			return now
		},
	})

	if !chk.TriggerRefresh(context.Background()) {
		t.Fatalf("first TriggerRefresh should start check")
	}
	deadline := time.Now().Add(2 * time.Second)
	for calls.Load() < 1 && time.Now().Before(deadline) {
		time.Sleep(10 * time.Millisecond)
	}
	if calls.Load() != 1 {
		t.Fatalf("calls = %d, want 1", calls.Load())
	}

	nowMu.Lock()
	now = now.Add(2 * time.Minute)
	nowMu.Unlock()
	if chk.TriggerRefresh(context.Background()) {
		t.Fatalf("TriggerRefresh within cooldown should return false")
	}

	nowMu.Lock()
	now = now.Add(4 * time.Minute)
	nowMu.Unlock()
	if !chk.TriggerRefresh(context.Background()) {
		t.Fatalf("TriggerRefresh after cooldown should return true")
	}
	deadline = time.Now().Add(2 * time.Second)
	for calls.Load() < 2 && time.Now().Before(deadline) {
		time.Sleep(10 * time.Millisecond)
	}
	if calls.Load() != 2 {
		t.Fatalf("calls = %d, want 2", calls.Load())
	}
}

func TestCheckerPaginatesPastPrereleasesOnPage1(t *testing.T) {
	t.Parallel()

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/repos/HungNth/foss-tracker/releases" {
			page := r.URL.Query().Get("page")
			if page == "1" || page == "" {
				page1 := make([]map[string]any, 100)
				for i := range page1 {
					page1[i] = map[string]any{
						"tag_name":   "v2.0.0-rc.1",
						"prerelease": true,
					}
				}
				_ = json.NewEncoder(w).Encode(page1)
				return
			}
			_ = json.NewEncoder(w).Encode([]map[string]any{
				{
					"tag_name": "v1.5.0",
					"html_url": "https://github.com/HungNth/foss-tracker/releases/tag/v1.5.0",
				},
			})
			return
		}
		http.NotFound(w, r)
	}))
	defer srv.Close()

	chk := apprelease.New(apprelease.Options{
		CurrentVersion: "v1.0.0",
		RESTBaseURL:    srv.URL,
		Enabled:        true,
	})
	if err := chk.CheckNow(context.Background()); err != nil {
		t.Fatalf("CheckNow: %v", err)
	}
	snap := chk.Snapshot()
	if snap.LatestVersion != "v1.5.0" || !snap.UpdateAvailable {
		t.Fatalf("expected v1.5.0 from page 2, got %+v", snap)
	}
}
