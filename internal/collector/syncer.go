package collector

import (
	"context"
	"errors"
	"fmt"
	"log"
	"strings"
	"sync"
	"time"

	"github.com/HungNth/foss-tracker/internal/domain"
	"github.com/HungNth/foss-tracker/internal/store"
)

type inflightSync struct {
	done chan struct{}
	run  *domain.SyncRun
	err  error
}

// Syncer orchestrates single-flight scheduled and manual Sync Runs.
type Syncer struct {
	store          *store.Store
	client         *Client
	now            func() time.Time
	onUpdates      func([]domain.UpdateNotice)
	onScheduleWait func(time.Duration)

	mu       sync.Mutex
	inflight *inflightSync

	resetCh chan struct{}
}

// NewSyncer constructs a Syncer backed by store and GraphQL client.
func NewSyncer(st *store.Store, client *Client) *Syncer {
	return &Syncer{
		store:   st,
		client:  client,
		now:     func() time.Time { return time.Now().UTC() },
		resetCh: make(chan struct{}, 1),
	}
}

// SetNow overrides the clock function used by Syncer (intended for deterministic tests).
func (s *Syncer) SetNow(fn func() time.Time) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if fn == nil {
		s.now = func() time.Time { return time.Now().UTC() }
		return
	}
	s.now = fn
}

func (s *Syncer) currentNow() time.Time {
	s.mu.Lock()
	fn := s.now
	s.mu.Unlock()
	return fn()
}

// SetOnUpdates registers a callback invoked asynchronously after post-bootstrap Latest Updates change.
func (s *Syncer) SetOnUpdates(fn func([]domain.UpdateNotice)) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.onUpdates = fn
}

// NotifyScheduleChanged wakes the periodic scheduler so updated intervals take effect immediately.
func (s *Syncer) NotifyScheduleChanged() {
	select {
	case s.resetCh <- struct{}{}:
	default:
	}
}

func (s *Syncer) canSync() bool {
	return s.client.token != "" || s.client.endpoint != DefaultGitHubGraphQLURL
}

func nextScheduledDelay(now time.Time, lastRun *domain.SyncRun, interval time.Duration) time.Duration {
	if lastRun == nil {
		return interval
	}
	anchor := lastRun.StartedAt
	if lastRun.FinishedAt != nil && !lastRun.FinishedAt.IsZero() {
		anchor = *lastRun.FinishedAt
	}
	remaining := anchor.Add(interval).Sub(now)
	if remaining <= 0 {
		return 0
	}
	return remaining
}

// StartScheduler runs periodic Sync Runs in the background until ctx is cancelled.
func (s *Syncer) StartScheduler(ctx context.Context) {
	go func() {
		for {
			// Drain prior schedule notifications before reading state so a completed
			// scheduled sync doesn't immediately double-trigger its own wait calculation.
			select {
			case <-s.resetCh:
			default:
			}

			interval := 3 * time.Hour
			if settings, err := s.store.GetSettings(); err == nil && settings.SyncIntervalMinutes >= domain.MinSyncIntervalMinutes {
				interval = time.Duration(settings.SyncIntervalMinutes) * time.Minute
			}
			delay := interval
			if lastRun, err := s.store.LatestSyncRun(); err == nil {
				delay = nextScheduledDelay(s.currentNow(), lastRun, interval)
			}
			if !s.canSync() && delay == 0 {
				delay = interval
			}

			s.mu.Lock()
			waitHook := s.onScheduleWait
			s.mu.Unlock()
			if waitHook != nil {
				waitHook(delay)
			}

			timer := time.NewTimer(delay)
			select {
			case <-ctx.Done():
				timer.Stop()
				return
			case <-s.resetCh:
				timer.Stop()
				continue
			case <-timer.C:
				if !s.canSync() {
					continue
				}
				run, err := s.TriggerSync(ctx, "scheduled")
				if err != nil {
					log.Printf("scheduled sync failed: %v", err)
					retryTimer := time.NewTimer(min(interval, time.Minute))
					select {
					case <-ctx.Done():
						retryTimer.Stop()
						return
					case <-s.resetCh:
						retryTimer.Stop()
					case <-retryTimer.C:
					}
					continue
				}
				if run != nil {
					log.Printf("scheduled sync finished: status=%s repos=%d errors=%d", run.Status, run.ReposChecked, run.ErrorsCount)
				}
			}
		}
	}()
}

// MaybeStartInitialSync triggers a non-blocking initial Sync Run on first boot before any Sync Run exists.
func (s *Syncer) MaybeStartInitialSync(ctx context.Context) {
	lastRun, err := s.store.LatestSyncRun()
	if err != nil || lastRun != nil {
		return
	}
	if !s.canSync() {
		return
	}
	go func() {
		_, _ = s.TriggerSync(ctx, "startup")
	}()
}

// TriggerSync executes a Sync Run with single-flight coalescing across concurrent callers.
func (s *Syncer) TriggerSync(ctx context.Context, trigger string) (*domain.SyncRun, error) {
	s.mu.Lock()
	if s.inflight != nil {
		flight := s.inflight
		s.mu.Unlock()
		select {
		case <-flight.done:
			return flight.run, flight.err
		case <-ctx.Done():
			return nil, ctx.Err()
		}
	}
	flight := &inflightSync{done: make(chan struct{})}
	s.inflight = flight
	s.mu.Unlock()

	run, err := s.executeFullSync(ctx, trigger)

	s.mu.Lock()
	flight.run = run
	flight.err = err
	close(flight.done)
	s.inflight = nil
	s.mu.Unlock()

	s.NotifyScheduleChanged()
	return run, err
}

func (s *Syncer) executeFullSync(ctx context.Context, trigger string) (*domain.SyncRun, error) {
	started := s.currentNow()
	runID, err := s.store.StartSyncRun(trigger, started)
	if err != nil {
		return nil, err
	}

	settings, err := s.store.GetSettings()
	if err != nil {
		_ = s.store.FinishSyncRun(runID, "error", 0, 1, err.Error(), s.currentNow())
		return nil, err
	}

	var starsErr string
	if settings.StarsEnabled && s.canSync() {
		starred, err := s.client.FetchStarredRepos(ctx)
		if err == nil {
			var starredGists []store.StarredRepoInput
			// Reconcile only when both lists loaded, otherwise a partial list would drop tracked stars.
			if starredGists, err = s.client.FetchStarredGists(ctx); err == nil {
				starred = append(starred, starredGists...)
			}
		}
		if err != nil {
			starsErr = fmt.Sprintf("stars sync failed: %v", err)
		} else {
			retainMissing, skipInsert := s.probeMissingStarred(ctx, starred)
			if err := s.store.ReconcileStarredRepos(starred, settings, retainMissing, skipInsert); err != nil {
				starsErr = fmt.Sprintf("stars reconcile failed: %v", err)
			}
		}
	}

	repos, err := s.store.ListAllTrackedRepos()
	if err != nil {
		_ = s.store.FinishSyncRun(runID, "error", 0, 1, err.Error(), s.currentNow())
		return nil, err
	}

	targets := make([]RepoTarget, 0, len(repos))
	var gistRepos []domain.TrackedRepo
	repoByID := make(map[int64]domain.TrackedRepo, len(repos))
	for _, r := range repos {
		if r.Kind == domain.ItemGist {
			gistRepos = append(gistRepos, r)
			continue
		}
		targets = append(targets, RepoTarget{
			RepoID:             r.ID,
			FullName:           r.FullName,
			BranchOverride:     r.BranchOverride,
			TrackMode:          r.TrackMode,
			IncludePrereleases: r.IncludePrereleases,
		})
		repoByID[r.ID] = r
	}

	results := s.client.FetchRepos(ctx, targets)
	checked := len(results)
	errCount := 0
	var newRepoIDs []int64
	for _, res := range results {
		repo := repoByID[res.Target.RepoID]
		if res.Err != nil {
			errCount++
			_ = s.store.MarkRepoError(repo.ID, ClassifyError(res.Err), res.Err.Error(), s.currentNow())
			continue
		}
		isNew, err := s.persistFetchedRepo(repo, res.Repo, s.currentNow())
		if err != nil {
			errCount++
			_ = s.store.MarkRepoError(repo.ID, domain.ErrorKindFetchError, fmt.Sprintf("save snapshot: %v", err), s.currentNow())
			continue
		}
		if isNew {
			newRepoIDs = append(newRepoIDs, repo.ID)
		}
	}

	gistChecked, gistErrs, newGistIDs := s.syncGists(ctx, gistRepos)
	checked += gistChecked
	errCount += gistErrs
	newRepoIDs = append(newRepoIDs, newGistIDs...)

	status := "ok"
	errMsg := starsErr
	if errCount > 0 {
		if errCount == checked && checked > 0 {
			status = "error"
		} else {
			status = "partial_error"
		}
		if errMsg != "" {
			errMsg = fmt.Sprintf("%s; %d repository error(s)", errMsg, errCount)
		} else {
			errMsg = fmt.Sprintf("%d repository error(s)", errCount)
		}
	} else if starsErr != "" {
		status = "partial_error"
	}

	finished := s.currentNow()
	_ = s.store.CompactStarSnapshots(finished)
	if err := s.store.FinishSyncRun(runID, status, checked, errCount, errMsg, finished); err != nil {
		return nil, err
	}
	s.emitNewUpdates(newRepoIDs)
	return s.store.LatestSyncRun()
}

func (s *Syncer) probeMissingStarred(ctx context.Context, starred []store.StarredRepoInput) (map[string]struct{}, map[string]struct{}) {
	existing, err := s.store.ListAllTrackedRepos()
	if err != nil || len(existing) == 0 {
		return nil, nil
	}
	rawStarredSet := make(map[string]struct{}, len(starred))
	for _, st := range starred {
		key := strings.ToLower(strings.TrimSpace(st.FullName))
		if key != "" {
			rawStarredSet[key] = struct{}{}
		}
	}

	var repoTargets []RepoTarget
	var gistTargets []GistTarget
	for _, r := range existing {
		if r.Origin != domain.OriginStarred && r.Origin != domain.OriginCustomStarred {
			continue
		}
		if r.Status == "error" && r.ErrorKind == domain.ErrorKindNotFound {
			continue
		}
		key := strings.ToLower(strings.TrimSpace(r.FullName))
		if _, ok := rawStarredSet[key]; ok {
			continue
		}
		if r.Kind == domain.ItemGist {
			gistTargets = append(gistTargets, GistTarget{RepoID: r.ID, FullName: r.FullName})
		} else {
			repoTargets = append(repoTargets, RepoTarget{RepoID: r.ID, FullName: r.FullName})
		}
	}

	if len(repoTargets) == 0 && len(gistTargets) == 0 {
		return nil, nil
	}

	retain := make(map[string]struct{})
	skipInsert := make(map[string]struct{})
	for _, res := range s.client.ProbeRepoExistence(ctx, repoTargets) {
		key := strings.ToLower(strings.TrimSpace(res.Target.FullName))
		if res.NotFound || res.Err != nil || res.ViewerHasStarred {
			retain[key] = struct{}{}
			continue
		}
		if res.Exists && res.CanonicalName != "" {
			canonKey := strings.ToLower(strings.TrimSpace(res.CanonicalName))
			if _, ok := rawStarredSet[canonKey]; ok {
				retain[key] = struct{}{}
				skipInsert[canonKey] = struct{}{}
			}
		}
	}
	for _, res := range s.client.ProbeGistExistence(ctx, gistTargets) {
		key := strings.ToLower(strings.TrimSpace(res.Target.FullName))
		if res.Err != nil || res.Gist == nil {
			retain[key] = struct{}{}
		}
	}
	if len(retain) == 0 && len(skipInsert) == 0 {
		return nil, nil
	}
	return retain, skipInsert
}

// RefreshRepo fetches and persists fresh metadata for a single Tracked Repo immediately.
func (s *Syncer) RefreshRepo(ctx context.Context, repoID int64) (domain.TrackedRepo, error) {
	repo, err := s.store.GetTrackedRepo(repoID)
	if err != nil {
		return domain.TrackedRepo{}, err
	}
	if repo.Kind == domain.ItemGist {
		_, _, newIDs := s.syncGists(ctx, []domain.TrackedRepo{repo})
		s.emitNewUpdates(newIDs)
		return s.store.GetTrackedRepo(repo.ID)
	}
	results := s.client.FetchRepos(ctx, []RepoTarget{{
		RepoID:             repo.ID,
		FullName:           repo.FullName,
		BranchOverride:     repo.BranchOverride,
		TrackMode:          repo.TrackMode,
		IncludePrereleases: repo.IncludePrereleases,
	}})
	if len(results) == 0 {
		return domain.TrackedRepo{}, fmt.Errorf("empty fetch result")
	}
	res := results[0]
	if res.Err != nil {
		_ = s.store.MarkRepoError(repo.ID, ClassifyError(res.Err), res.Err.Error(), s.currentNow())
		return s.store.GetTrackedRepo(repo.ID)
	}
	isNew, err := s.persistFetchedRepo(repo, res.Repo, s.currentNow())
	if err != nil {
		_ = s.store.MarkRepoError(repo.ID, domain.ErrorKindFetchError, err.Error(), s.currentNow())
		return s.store.GetTrackedRepo(repo.ID)
	}
	if isNew {
		s.emitNewUpdates([]int64{repo.ID})
	}
	return s.store.GetTrackedRepo(repo.ID)
}

func (s *Syncer) emitNewUpdates(repoIDs []int64) {
	if len(repoIDs) == 0 {
		return
	}
	s.mu.Lock()
	cb := s.onUpdates
	s.mu.Unlock()
	if cb == nil {
		return
	}
	groups, _ := s.store.ListGroups()
	groupNames := make(map[string]string, len(groups))
	for _, g := range groups {
		groupNames[g.ID] = g.Name
	}
	notices := make([]domain.UpdateNotice, 0, len(repoIDs))
	for _, id := range repoIDs {
		r, err := s.store.GetTrackedRepo(id)
		if err != nil || r.Latest == nil {
			continue
		}
		notices = append(notices, domain.UpdateNotice{
			Repo:      r,
			GroupName: groupNames[r.GroupID],
			Update:    *r.Latest,
		})
	}
	if len(notices) > 0 {
		cb(notices)
	}
}

const starHistoryCacheTTL = 6 * time.Hour

// GetRepoStarGrowth resolves 24h, 7d, and 30d Star Growth for a Tracked Repo using
// graduated local Star Snapshots, on-demand GitHub /stargazers/history (6h TTL), and ordered fallback.
func (s *Syncer) GetRepoStarGrowth(ctx context.Context, repoID int64, force bool) (domain.StarGrowthResponse, error) {
	repo, err := s.store.GetTrackedRepo(repoID)
	if err != nil {
		return domain.StarGrowthResponse{}, err
	}
	if repo.Kind == domain.ItemGist {
		return domain.StarGrowthResponse{}, fmt.Errorf("%w: gists have no star growth", store.ErrNotFound)
	}

	now := s.currentNow().UTC()
	snapshots, err := s.store.ListStarSnapshots(repo.ID)
	if err != nil {
		return domain.StarGrowthResponse{}, err
	}
	localResp, graduated, coveredCount := domain.ComputeLocalStarGrowth(repo.ID, repo.Stars, snapshots, now)
	if graduated {
		return localResp, nil
	}

	cache, _ := s.store.GetStarHistoryCache(repo.ID)
	if !force && cache != nil && now.Sub(cache.FetchedAt) < starHistoryCacheTTL && len(cache.Days) > 0 {
		return domain.ComputeGitHubStarGrowth(repo.ID, repo.Stars, cache.Days, cache.AsOfDate, cache.FetchedAt, domain.StarGrowthSourceGitHubHistory), nil
	}

	canFetchRemote := !(repo.Status == "error" && repo.ErrorKind == domain.ErrorKindNotFound) && !s.client.isRESTRateLimited(now)
	if canFetchRemote {
		days, asOfDate, fetchErr := s.client.FetchRepoStarHistory(ctx, repo.FullName, now)
		if fetchErr == nil && len(days) > 0 {
			_ = s.store.UpsertStarHistoryCache(store.StarHistoryCacheEntry{
				RepoID:    repo.ID,
				FetchedAt: now,
				AsOfDate:  asOfDate,
				Days:      days,
			})
			return domain.ComputeGitHubStarGrowth(repo.ID, repo.Stars, days, asOfDate, now, domain.StarGrowthSourceGitHubHistory), nil
		}
	}

	if coveredCount > 0 {
		return localResp, nil
	}
	if cache != nil && len(cache.Days) > 0 {
		return domain.ComputeGitHubStarGrowth(repo.ID, repo.Stars, cache.Days, cache.AsOfDate, cache.FetchedAt, domain.StarGrowthSourceGitHubHistoryCached), nil
	}
	return localResp, nil
}

// FetchRepoReadme resolves a Tracked Repo by ID or owner/name and fetches its README on demand without storing it.
func (s *Syncer) FetchRepoReadme(ctx context.Context, ref string, maxBytes int) (domain.RepoReadmeResponse, error) {
	repo, err := s.store.GetTrackedRepoByRef(ref)
	if err != nil {
		return domain.RepoReadmeResponse{}, err
	}
	if repo.Kind == domain.ItemGist {
		return domain.RepoReadmeResponse{}, fmt.Errorf("%w: gists have no README", store.ErrConflict)
	}
	return s.client.FetchRepoReadme(ctx, repo.FullName, maxBytes)
}

func (s *Syncer) persistFetchedRepo(repo domain.TrackedRepo, fetched *domain.FetchedRepo, fetchedAt time.Time) (bool, error) {
	commit := fetched.DefaultCommit
	if repo.BranchOverride != "" && fetched.BranchCommit != nil {
		commit = fetched.BranchCommit
	}

	latest := domain.ResolveTrackMode(repo.TrackMode, repo.IncludePrereleases, fetched.Releases, fetched.Tags, commit)
	var branchActivity *domain.DefaultBranchActivity
	if commit != nil && commit.ShortSHA != "" {
		branchActivity = &domain.DefaultBranchActivity{
			SHA:         commit.ShortSHA,
			Message:     domain.FirstLine(commit.Message),
			CommittedAt: commit.CommittedAt.UTC(),
			URL:         commit.URL,
		}
	}

	stale := domain.IsStaleRelease(latest, branchActivity)
	history := domain.CollectHistoryUpdates(repo.TrackMode, repo.IncludePrereleases, fetched.Releases, fetched.Tags, latest, domain.MaxRepoUpdates)

	return s.store.ApplyRepoSnapshot(store.RepoSnapshotUpdate{
		RepoID:        repo.ID,
		CanonicalName: fetched.FullName,
		Description:   fetched.Description,
		HTMLURL:       fetched.HTMLURL,
		HomepageURL:   fetched.HomepageURL,
		Stars:         fetched.Stars,
		Language:      fetched.Language,
		Topics:        fetched.Topics,
		Archived:      fetched.Archived,
		IsPrivate:     fetched.IsPrivate,
		Latest:        latest,
		BranchCommit:  branchActivity,
		StaleRelease: stale,
		History:      history,
		FetchedAt:    fetchedAt,
	})
}

// syncGists fetches and persists Tracked Gists, returning checked and error counts plus IDs with genuinely new revisions.
func (s *Syncer) syncGists(ctx context.Context, gists []domain.TrackedRepo) (checked, errCount int, newIDs []int64) {
	if len(gists) == 0 {
		return 0, 0, nil
	}
	targets := make([]GistTarget, len(gists))
	byID := make(map[int64]domain.TrackedRepo, len(gists))
	for i, g := range gists {
		targets[i] = GistTarget{RepoID: g.ID, FullName: g.FullName, KnownPushedAt: g.GistPushedAt}
		byID[g.ID] = g
	}
	for _, res := range s.client.FetchGists(ctx, targets) {
		checked++
		repo := byID[res.Target.RepoID]
		if res.Err != nil {
			errCount++
			// A rate-limited gist keeps its previous state and is retried on the next run.
			if !errors.Is(res.Err, ErrRateLimited) {
				_ = s.store.MarkRepoError(repo.ID, ClassifyError(res.Err), res.Err.Error(), s.currentNow())
			}
			continue
		}
		isNew, err := s.persistFetchedGist(repo, res.Gist, s.currentNow())
		if err != nil {
			errCount++
			_ = s.store.MarkRepoError(repo.ID, domain.ErrorKindFetchError, fmt.Sprintf("save snapshot: %v", err), s.currentNow())
			continue
		}
		if isNew {
			newIDs = append(newIDs, repo.ID)
		}
	}
	return checked, errCount, newIDs
}

func (s *Syncer) persistFetchedGist(repo domain.TrackedRepo, g *domain.FetchedGist, fetchedAt time.Time) (bool, error) {
	latest := repo.Latest
	var history []domain.Update
	if len(g.Revisions) > 0 {
		latest = &g.Revisions[0]
		history = g.Revisions
	}
	language := ""
	for _, f := range g.Files {
		if f.Language != "" {
			language = f.Language
			break
		}
	}
	return s.store.ApplyRepoSnapshot(store.RepoSnapshotUpdate{
		RepoID:        repo.ID,
		CanonicalName: g.FullName,
		Description:   g.Description,
		HTMLURL:       g.HTMLURL,
		Language:      language,
		IsPrivate:     !g.IsPublic,
		Latest:        latest,
		History:       history,
		GistPushedAt:  g.PushedAt,
		GistFiles:     g.Files,
		FetchedAt:     fetchedAt,
	})
}

// ResolveGist verifies a gist exists on GitHub and returns its canonical `owner/<gist_id>` name.
func (s *Syncer) ResolveGist(ctx context.Context, ref domain.GistRef) (string, error) {
	return s.client.ResolveGist(ctx, ref)
}
