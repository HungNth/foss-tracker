package collector

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"
	"time"

	"github.com/HungNth/foss-tracker/internal/domain"
	"github.com/HungNth/foss-tracker/internal/store"
)

func newTestSyncerStore(t *testing.T) (*store.Store, *httptest.Server) {
	t.Helper()
	st, err := store.Open(filepath.Join(t.TempDir(), "test.db"))
	if err != nil {
		t.Fatalf("open test store: %v", err)
	}
	t.Cleanup(func() { _ = st.Close() })

	ghSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var req graphQLRequest
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		data := make(map[string]any)
		for _, m := range testAliasRe.FindAllStringSubmatch(req.Query, -1) {
			alias, owner, name := m[1], m[2], m[3]
			full := owner + "/" + name
			data[alias] = map[string]any{
				"nameWithOwner": full,
				"url":           "https://github.com/" + full,
				"releases":      map[string]any{"nodes": []map[string]any{}},
				"refs":          map[string]any{"nodes": []map[string]any{}},
			}
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{"data": data})
	}))
	t.Cleanup(ghSrv.Close)

	return st, ghSrv
}

func seedSyncRun(t *testing.T, st *store.Store, trigger string, startedAt, finishedAt *time.Time) int64 {
	t.Helper()
	start := time.Now().UTC()
	if startedAt != nil {
		start = *startedAt
	}
	runID, err := st.StartSyncRun(trigger, start)
	if err != nil {
		t.Fatalf("StartSyncRun: %v", err)
	}
	if finishedAt != nil {
		if err := st.FinishSyncRun(runID, "ok", 0, 0, "", *finishedAt); err != nil {
			t.Fatalf("FinishSyncRun: %v", err)
		}
	}
	return runID
}

func updateSyncInterval(t *testing.T, st *store.Store, minutes int) {
	t.Helper()
	_, err := st.UpdateSettings(domain.Settings{
		StarsEnabled:        false,
		StarsDefaultGroup:   "stars",
		StarsDefaultPrio:    domain.PriorityLow,
		ExcludePrivate:      true,
		SyncIntervalMinutes: minutes,
	})
	if err != nil {
		t.Fatalf("UpdateSettings(%d): %v", minutes, err)
	}
}

func expectScheduleWait(t *testing.T, waits <-chan time.Duration) time.Duration {
	t.Helper()
	select {
	case d := <-waits:
		return d
	case <-time.After(2 * time.Second):
		t.Fatalf("timed out waiting for scheduler wait notification")
		return 0
	}
}

func TestNextScheduledDelay(t *testing.T) {
	now := time.Date(2026, 12, 5, 15, 0, 0, 0, time.UTC)
	interval := 3 * time.Hour

	finished5hAgo := now.Add(-5 * time.Hour)
	finished2hAgo := now.Add(-2 * time.Hour)
	started4hAgo := now.Add(-4 * time.Hour)
	finishedFuture := now.Add(10 * time.Second)

	tests := []struct {
		name    string
		lastRun *domain.SyncRun
		want    time.Duration
	}{
		{
			name:    "no prior run uses full interval",
			lastRun: nil,
			want:    interval,
		},
		{
			name: "finished 5h ago on 3h interval is overdue",
			lastRun: &domain.SyncRun{
				StartedAt:  finished5hAgo.Add(-time.Minute),
				FinishedAt: &finished5hAgo,
			},
			want: 0,
		},
		{
			name: "finished 2h ago on 3h interval leaves 1h",
			lastRun: &domain.SyncRun{
				StartedAt:  finished2hAgo.Add(-time.Minute),
				FinishedAt: &finished2hAgo,
			},
			want: time.Hour,
		},
		{
			name: "unfinished run falls back to started_at",
			lastRun: &domain.SyncRun{
				StartedAt:  started4hAgo,
				FinishedAt: nil,
			},
			want: 0,
		},
		{
			name: "future finished_at adds skew to interval",
			lastRun: &domain.SyncRun{
				StartedAt:  now,
				FinishedAt: &finishedFuture,
			},
			want: interval + 10*time.Second,
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			got := nextScheduledDelay(now, tc.lastRun, interval)
			if got != tc.want {
				t.Fatalf("nextScheduledDelay() = %v, want %v", got, tc.want)
			}
		})
	}
}

func TestStartScheduler_CatchesUpImmediatelyWhenOverdueOnBoot(t *testing.T) {
	st, ghSrv := newTestSyncerStore(t)
	updateSyncInterval(t, st, 180)

	now := time.Now().UTC()
	start := now.Add(-5*time.Hour - time.Minute)
	finish := now.Add(-5 * time.Hour)
	runID := seedSyncRun(t, st, "manual", &start, &finish)

	syncer := NewSyncer(st, NewClient(ghSrv.URL, "tok", ghSrv.Client()))
	ctx, cancel := context.WithCancel(context.Background())
	t.Cleanup(cancel)

	syncer.StartScheduler(ctx)

	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		latest, err := st.LatestSyncRun()
		if err != nil {
			t.Fatalf("LatestSyncRun: %v", err)
		}
		if latest != nil && latest.ID > runID && latest.Trigger == "scheduled" && latest.Status == "ok" {
			return
		}
		time.Sleep(20 * time.Millisecond)
	}

	latest, _ := st.LatestSyncRun()
	t.Fatalf("expected overdue scheduled catch-up sync within 2s, latest run remained %+v", latest)
}

func TestStartScheduler_PreservesRemainingDelayAcrossRestartAndReload(t *testing.T) {
	st, ghSrv := newTestSyncerStore(t)
	updateSyncInterval(t, st, 180)

	now := time.Now().UTC()
	start := now.Add(-2*time.Hour - time.Minute)
	finish := now.Add(-2 * time.Hour)
	runID := seedSyncRun(t, st, "manual", &start, &finish)

	waits := make(chan time.Duration, 10)
	syncer := NewSyncer(st, NewClient(ghSrv.URL, "tok", ghSrv.Client()))
	syncer.onScheduleWait = func(d time.Duration) {
		waits <- d
	}

	ctx, cancel := context.WithCancel(context.Background())
	t.Cleanup(cancel)
	syncer.StartScheduler(ctx)

	firstWait := expectScheduleWait(t, waits)
	if firstWait < 59*time.Minute || firstWait > 61*time.Minute {
		t.Fatalf("first wait = %v, want within [59m, 61m]", firstWait)
	}

	syncer.NotifyScheduleChanged()
	secondWait := expectScheduleWait(t, waits)
	if secondWait < 59*time.Minute || secondWait > 61*time.Minute {
		t.Fatalf("wait after unrelated reload = %v, want within [59m, 61m]", secondWait)
	}

	updateSyncInterval(t, st, 60)
	syncer.NotifyScheduleChanged()

	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		latest, err := st.LatestSyncRun()
		if err != nil {
			t.Fatalf("LatestSyncRun: %v", err)
		}
		if latest != nil && latest.ID > runID && latest.Trigger == "scheduled" && latest.Status == "ok" {
			return
		}
		time.Sleep(20 * time.Millisecond)
	}

	latest, _ := st.LatestSyncRun()
	t.Fatalf("expected immediate scheduled sync after reducing interval to 60m, latest=%+v", latest)
}

func TestStartScheduler_ManualSyncResetsNextScheduledDue(t *testing.T) {
	st, ghSrv := newTestSyncerStore(t)
	updateSyncInterval(t, st, 180)

	now := time.Now().UTC()
	start := now.Add(-2*time.Hour - 51*time.Minute)
	finish := now.Add(-2*time.Hour - 50*time.Minute)
	seedSyncRun(t, st, "scheduled", &start, &finish)

	waits := make(chan time.Duration, 10)
	syncer := NewSyncer(st, NewClient(ghSrv.URL, "tok", ghSrv.Client()))
	syncer.onScheduleWait = func(d time.Duration) {
		waits <- d
	}

	ctx, cancel := context.WithCancel(context.Background())
	t.Cleanup(cancel)
	syncer.StartScheduler(ctx)

	firstWait := expectScheduleWait(t, waits)
	if firstWait < 9*time.Minute || firstWait > 11*time.Minute {
		t.Fatalf("initial wait = %v, want within [9m, 11m]", firstWait)
	}

	if _, err := syncer.TriggerSync(ctx, "manual"); err != nil {
		t.Fatalf("manual TriggerSync: %v", err)
	}

	afterManual := expectScheduleWait(t, waits)
	if afterManual < 179*time.Minute || afterManual > 181*time.Minute {
		t.Fatalf("wait after manual sync = %v, want within [179m, 181m]", afterManual)
	}
}

func TestStartScheduler_NoTokenDoesNotBusyLoop(t *testing.T) {
	st, _ := newTestSyncerStore(t)
	updateSyncInterval(t, st, 180)

	now := time.Now().UTC()
	start := now.Add(-5*time.Hour - time.Minute)
	finish := now.Add(-5 * time.Hour)
	seedSyncRun(t, st, "manual", &start, &finish)

	waits := make(chan time.Duration, 10)
	syncer := NewSyncer(st, NewClient(DefaultGitHubGraphQLURL, "", nil))
	syncer.onScheduleWait = func(d time.Duration) {
		waits <- d
	}

	ctx, cancel := context.WithCancel(context.Background())
	t.Cleanup(cancel)
	syncer.StartScheduler(ctx)

	firstWait := expectScheduleWait(t, waits)
	if firstWait != 3*time.Hour {
		t.Fatalf("no-token overdue wait = %v, want %v", firstWait, 3*time.Hour)
	}
}
