package store

import (
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"sort"
	"strings"
	"time"

	"github.com/HungNth/foss-tracker/internal/domain"
)

var (
	// ErrNotFound indicates a requested entity does not exist.
	ErrNotFound = errors.New("not found")
	// ErrConflict indicates an invalid state or uniqueness conflict.
	ErrConflict = errors.New("conflict")
	// ErrOriginNotExcludable indicates a pure custom Tracked Repo cannot be excluded.
	ErrOriginNotExcludable = errors.New("only starred repositories can be excluded; delete custom repositories instead")
)

func boolToInt(b bool) int {
	if b {
		return 1
	}
	return 0
}

func formatTime(t time.Time) string {
	if t.IsZero() {
		return ""
	}
	return t.UTC().Format(time.RFC3339)
}

func parseTime(s string) time.Time {
	if s == "" {
		return time.Time{}
	}
	t, err := time.Parse(time.RFC3339Nano, s)
	if err != nil {
		t, err = time.Parse(time.RFC3339, s)
		if err != nil {
			return time.Time{}
		}
	}
	return t.UTC()
}

// CountTrackedRepos returns the total number of Tracked Repos in SQLite.
func (s *Store) CountTrackedRepos() (int, error) {
	var count int
	err := s.db.QueryRow(`SELECT COUNT(*) FROM tracked_repos`).Scan(&count)
	return count, err
}

// GetSettings returns the singleton Settings row.
func (s *Store) GetSettings() (domain.Settings, error) {
	return s.getSettingsExact()
}

func (s *Store) getSettingsExact() (domain.Settings, error) {
	var out domain.Settings
	var starsEnabled, excludePrivate int
	err := s.db.QueryRow(`
		SELECT stars_enabled, stars_default_group, stars_default_priority, exclude_private, sync_interval_minutes
		FROM settings WHERE id = 1
	`).Scan(&starsEnabled, &out.StarsDefaultGroup, &out.StarsDefaultPrio, &excludePrivate, &out.SyncIntervalMinutes)
	if err != nil {
		return out, err
	}
	out.StarsEnabled = starsEnabled == 1
	out.ExcludePrivate = excludePrivate == 1
	return out, nil
}

// UpdateSettings updates singleton settings, validating minimum sync interval and default group existence.
func (s *Store) UpdateSettings(in domain.Settings) (domain.Settings, error) {
	if in.SyncIntervalMinutes < domain.MinSyncIntervalMinutes {
		return domain.Settings{}, fmt.Errorf("%w: sync_interval_minutes must be at least %d", ErrConflict, domain.MinSyncIntervalMinutes)
	}
	if in.StarsDefaultPrio < 1 || in.StarsDefaultPrio > 3 {
		in.StarsDefaultPrio = domain.PriorityLow
	}
	if strings.TrimSpace(in.StarsDefaultGroup) == "" {
		in.StarsDefaultGroup = "stars"
	}
	var exists int
	if err := s.db.QueryRow(`SELECT COUNT(*) FROM groups WHERE id = ?`, in.StarsDefaultGroup).Scan(&exists); err != nil {
		return domain.Settings{}, err
	}
	if exists == 0 {
		return domain.Settings{}, fmt.Errorf("%w: group %q does not exist", ErrNotFound, in.StarsDefaultGroup)
	}

	_, err := s.db.Exec(`
		UPDATE settings
		SET stars_enabled = ?, stars_default_group = ?, stars_default_priority = ?, exclude_private = ?, sync_interval_minutes = ?
		WHERE id = 1
	`, boolToInt(in.StarsEnabled), in.StarsDefaultGroup, int(in.StarsDefaultPrio), boolToInt(in.ExcludePrivate), in.SyncIntervalMinutes)
	if err != nil {
		return domain.Settings{}, err
	}
	return s.getSettingsExact()
}

// ListGroups returns all Groups ordered by sort_order ASC, id ASC.
func (s *Store) ListGroups() ([]domain.Group, error) {
	rows, err := s.db.Query(`SELECT id, name, sort_order, color, description FROM groups ORDER BY sort_order ASC, id ASC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var groups []domain.Group
	for rows.Next() {
		var g domain.Group
		if err := rows.Scan(&g.ID, &g.Name, &g.Order, &g.Color, &g.Description); err != nil {
			return nil, err
		}
		groups = append(groups, g)
	}
	return groups, rows.Err()
}

// UpsertGroup inserts or updates a Group.
func (s *Store) UpsertGroup(g domain.Group) error {
	if strings.TrimSpace(g.ID) == "" || strings.TrimSpace(g.Name) == "" {
		return fmt.Errorf("%w: group id and name are required", ErrConflict)
	}
	_, err := s.db.Exec(`
		INSERT INTO groups (id, name, sort_order, color, description)
		VALUES (?, ?, ?, ?, ?)
		ON CONFLICT(id) DO UPDATE SET
			name = excluded.name,
			sort_order = excluded.sort_order,
			color = excluded.color,
			description = excluded.description
	`, g.ID, g.Name, g.Order, g.Color, g.Description)
	return err
}

// CreateRepoInput holds parameters for inserting or upserting a custom Tracked Repo.
type CreateRepoInput struct {
	Kind               domain.ItemKind
	FullName           string
	GroupID            string
	Priority           domain.Priority
	TrackMode          domain.TrackMode
	IncludePrereleases bool
	BranchOverride     string
	UpdateCmd          string
	Note               string
}

// UpsertCustomRepo inserts a manual Tracked Repo or upgrades an existing starred repo to custom+starred,
// clearing any matching Excluded Repo entry atomically.
func (s *Store) UpsertCustomRepo(in CreateRepoInput) (domain.TrackedRepo, error) {
	fullName := strings.TrimSpace(in.FullName)
	if !strings.Contains(fullName, "/") || strings.Count(fullName, "/") != 1 {
		return domain.TrackedRepo{}, fmt.Errorf("%w: repo must be in owner/name format", ErrConflict)
	}
	if in.Priority < 1 || in.Priority > 3 {
		in.Priority = domain.PriorityMedium
	}
	if in.Kind == "" {
		in.Kind = domain.ItemRepo
	}
	if in.Kind == domain.ItemGist {
		if (in.TrackMode != "" && in.TrackMode != domain.TrackAuto && in.TrackMode != domain.TrackCommit) ||
			in.IncludePrereleases || strings.TrimSpace(in.BranchOverride) != "" {
			return domain.TrackedRepo{}, fmt.Errorf("%w: gists only support track_mode %q and have no prereleases or branches", ErrConflict, domain.TrackCommit)
		}
		in.TrackMode = domain.TrackCommit
	}
	if in.TrackMode == "" {
		in.TrackMode = domain.TrackAuto
	}
	if in.GroupID == "" {
		in.GroupID = "stars"
	}
	htmlURL := "https://github.com/" + fullName
	if in.Kind == domain.ItemGist {
		htmlURL = domain.GistHTMLURL(fullName)
	}

	tx, err := s.db.Begin()
	if err != nil {
		return domain.TrackedRepo{}, err
	}
	defer func() { _ = tx.Rollback() }()

	if _, err := tx.Exec(`DELETE FROM excluded_repos WHERE full_name = ? COLLATE NOCASE`, fullName); err != nil {
		return domain.TrackedRepo{}, err
	}

	var id int64
	var existingOrigin string
	err = tx.QueryRow(`SELECT id, origin FROM tracked_repos WHERE full_name = ? COLLATE NOCASE`, fullName).Scan(&id, &existingOrigin)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return domain.TrackedRepo{}, err
	}

	if errors.Is(err, sql.ErrNoRows) {
		res, err := tx.Exec(`
			INSERT INTO tracked_repos (
				full_name, html_url, group_id, priority, origin, track_mode,
				include_prereleases, branch_override, update_cmd, note, status, kind
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)
		`, fullName, htmlURL, in.GroupID, int(in.Priority), string(domain.OriginCustom), string(in.TrackMode),
			boolToInt(in.IncludePrereleases), in.BranchOverride, in.UpdateCmd, in.Note, string(in.Kind))
		if err != nil {
			return domain.TrackedRepo{}, err
		}
		id, err = res.LastInsertId()
		if err != nil {
			return domain.TrackedRepo{}, err
		}
	} else {
		newOrigin := string(domain.OriginCustom)
		if existingOrigin == string(domain.OriginStarred) || existingOrigin == string(domain.OriginCustomStarred) {
			newOrigin = string(domain.OriginCustomStarred)
		}
		_, err := tx.Exec(`
			UPDATE tracked_repos
			SET group_id = ?, priority = ?, origin = ?, track_mode = ?,
				include_prereleases = ?, branch_override = ?, update_cmd = ?, note = ?
			WHERE id = ?
		`, in.GroupID, int(in.Priority), newOrigin, string(in.TrackMode),
			boolToInt(in.IncludePrereleases), in.BranchOverride, in.UpdateCmd, in.Note, id)
		if err != nil {
			return domain.TrackedRepo{}, err
		}
	}

	if err := tx.Commit(); err != nil {
		return domain.TrackedRepo{}, err
	}
	return s.GetTrackedRepo(id)
}

// GetTrackedRepo fetches a single Tracked Repo by ID.
func (s *Store) GetTrackedRepo(id int64) (domain.TrackedRepo, error) {
	repos, err := s.queryRepos(`WHERE r.id = ?`, id)
	if err != nil {
		return domain.TrackedRepo{}, err
	}
	if len(repos) == 0 {
		return domain.TrackedRepo{}, ErrNotFound
	}
	return repos[0], nil
}

// ListAllTrackedRepos returns all Tracked Repos regardless of visibility filters.
func (s *Store) ListAllTrackedRepos() ([]domain.TrackedRepo, error) {
	return s.queryRepos(`ORDER BY r.id ASC`)
}

func joinTopics(topics []string) string {
	return strings.Join(domain.NormalizeTopics(topics), " ")
}

func splitTopics(raw string) []string {
	fields := strings.Fields(raw)
	if len(fields) == 0 {
		return nil
	}
	return fields
}

func (s *Store) queryRepos(whereAndOrder string, args ...any) ([]domain.TrackedRepo, error) {
	query := `
		SELECT r.id, r.full_name, r.description, r.html_url, r.homepage_url, r.homepage_override, r.stars, r.language, r.topics,
			r.archived, r.is_private, r.group_id, r.priority, r.origin, r.track_mode,
			r.include_prereleases, r.branch_override, r.update_cmd, r.note,
			r.latest_kind, r.latest_label, r.latest_title, r.latest_summary, r.latest_body,
			r.latest_published_at, r.latest_url, r.latest_is_prerelease,
			r.branch_sha, r.branch_message, r.branch_committed_at, r.branch_url,
			r.stale_release, r.seen_label, r.bootstrapped, r.notifications_muted, r.status, r.error_message, r.error_kind, r.error_since, r.last_ok_at, r.last_fetched_at,
			r.kind, r.gist_pushed_at, r.gist_files
		FROM tracked_repos r
	` + whereAndOrder

	rows, err := s.db.Query(query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var out []domain.TrackedRepo
	for rows.Next() {
		var r domain.TrackedRepo
		var archived, isPriv, incPre, latestPre, stale, bootstrapped, notificationsMuted int
		var topicsRaw, origin, mode string
		var lKind, lLabel, lTitle, lSum, lBody, lPub, lURL string
		var bSHA, bMsg, bComm, bURL string
		var errKind, errSince, lastOK, lastFetched, kind, gistFiles string

		if err := rows.Scan(
			&r.ID, &r.FullName, &r.Description, &r.HTMLURL, &r.HomepageURL, &r.HomepageOverride, &r.Stars, &r.Language, &topicsRaw,
			&archived, &isPriv, &r.GroupID, &r.Priority, &origin, &mode,
			&incPre, &r.BranchOverride, &r.UpdateCmd, &r.Note,
			&lKind, &lLabel, &lTitle, &lSum, &lBody, &lPub, &lURL, &latestPre,
			&bSHA, &bMsg, &bComm, &bURL,
			&stale, &r.SeenLabel, &bootstrapped, &notificationsMuted, &r.Status, &r.Error, &errKind, &errSince, &lastOK, &lastFetched,
			&kind, &r.GistPushedAt, &gistFiles,
		); err != nil {
			return nil, err
		}

		r.Kind = domain.ItemKind(kind)
		r.ErrorKind = domain.ErrorKind(errKind)
		if gistFiles != "" {
			if err := json.Unmarshal([]byte(gistFiles), &r.GistFiles); err != nil {
				return nil, fmt.Errorf("decode gist_files for repo %d: %w", r.ID, err)
			}
		}

		r.Topics = splitTopics(topicsRaw)
		r.Archived = archived == 1
		r.IsPrivate = isPriv == 1
		r.Origin = domain.RepoOrigin(origin)
		r.TrackMode = domain.TrackMode(mode)
		r.IncludePrereleases = incPre == 1
		r.StaleRelease = stale == 1
		r.Bootstrapped = bootstrapped == 1
		r.NotificationsMuted = notificationsMuted == 1
		if errSince != "" {
			t := parseTime(errSince)
			r.ErrorSince = &t
		}
		if lastOK != "" {
			t := parseTime(lastOK)
			r.LastOKAt = &t
		}
		if lastFetched != "" {
			t := parseTime(lastFetched)
			r.LastFetchedAt = &t
		}
		if lLabel != "" {
			r.Latest = &domain.Update{
				RepoID:       r.ID,
				Kind:         domain.UpdateKind(lKind),
				Label:        lLabel,
				Title:        lTitle,
				Summary:      lSum,
				PublishedAt:  parseTime(lPub),
				URL:          lURL,
				IsPrerelease: latestPre == 1,
			}
		}
		if bSHA != "" {
			r.DefaultBranchCommit = &domain.DefaultBranchActivity{
				SHA:         bSHA,
				Message:     bMsg,
				CommittedAt: parseTime(bComm),
				URL:         bURL,
			}
		}
		r.Unread = domain.IsUnread(r.Latest, r.SeenLabel)
		out = append(out, r)
	}
	return out, rows.Err()
}

// RepoSnapshotUpdate carries the resolved GitHub state to persist after fetching a Tracked Repo.
type RepoSnapshotUpdate struct {
	RepoID        int64
	CanonicalName string
	Description   string
	HTMLURL       string
	HomepageURL   string
	Stars         int
	Language      string
	Topics        []string
	Archived      bool
	IsPrivate     bool
	Latest        *domain.Update
	BranchCommit  *domain.DefaultBranchActivity
	StaleRelease  bool
	History       []domain.Update
	GistPushedAt string
	GistFiles    []domain.GistFile
	FetchedAt    time.Time
}

// ApplyRepoSnapshot persists a successful fetch for a Tracked Repo, including bootstrap Seen Marker and Update history.
// It returns true when a genuinely new Latest Update was recorded on an already-bootstrapped, non-archived repo.
func (s *Store) ApplyRepoSnapshot(up RepoSnapshotUpdate) (bool, error) {
	tx, err := s.db.Begin()
	if err != nil {
		return false, err
	}
	defer func() { _ = tx.Rollback() }()

	var currentFullName, seenLabel, prevKind, prevLabel, kind string
	var bootstrapped int
	if err := tx.QueryRow(`SELECT full_name, seen_label, bootstrapped, latest_kind, latest_label, kind FROM tracked_repos WHERE id = ?`, up.RepoID).
		Scan(&currentFullName, &seenLabel, &bootstrapped, &prevKind, &prevLabel, &kind); err != nil {
		return false, err
	}

	targetName := strings.TrimSpace(up.CanonicalName)
	if targetName == "" {
		targetName = currentFullName
	}

	// Handle redirect/rename collision cleanly if canonical target name already exists as another row.
	if !strings.EqualFold(targetName, currentFullName) {
		var existingID int64
		err := tx.QueryRow(`SELECT id FROM tracked_repos WHERE full_name = ? COLLATE NOCASE AND id != ?`, targetName, up.RepoID).Scan(&existingID)
		if err == nil {
			// Merge into existingID if duplicate exists, or keep current and remove stale duplicate.
			// Keep the higher-priority custom row if current is custom and existing is starred.
			var curOrigin, existOrigin string
			_ = tx.QueryRow(`SELECT origin FROM tracked_repos WHERE id = ?`, up.RepoID).Scan(&curOrigin)
			_ = tx.QueryRow(`SELECT origin FROM tracked_repos WHERE id = ?`, existingID).Scan(&existOrigin)
			if curOrigin == string(domain.OriginStarred) && existOrigin != string(domain.OriginStarred) {
				// Current starred row duplicated an already-tracked custom row; remove current.
				if _, err := deleteTrackedRepoTx(tx, up.RepoID); err != nil {
					return false, err
				}
				return false, tx.Commit()
			}
			// Otherwise remove the stale duplicate so current row assumes canonical name.
			if _, err := deleteTrackedRepoTx(tx, existingID); err != nil {
				return false, err
			}
			if curOrigin != existOrigin && (curOrigin == string(domain.OriginCustom) || existOrigin == string(domain.OriginCustom)) {
				_, _ = tx.Exec(`UPDATE tracked_repos SET origin = 'custom+starred' WHERE id = ?`, up.RepoID)
			}
		} else if !errors.Is(err, sql.ErrNoRows) {
			return false, err
		}
	}

	isNewUpdate := bootstrapped == 1 &&
		!up.Archived &&
		up.Latest != nil &&
		up.Latest.Label != "" &&
		(string(up.Latest.Kind) != prevKind || up.Latest.Label != prevLabel)

	if bootstrapped == 0 {
		seenLabel = domain.BootstrapSeenLabel(up.Latest, up.FetchedAt)
		bootstrapped = 1
	}

	var lKind, lLabel, lTitle, lSum, lBody, lPub, lURL string
	var lPre int
	if up.Latest != nil {
		lKind = string(up.Latest.Kind)
		lLabel = up.Latest.Label
		lTitle = up.Latest.Title
		lSum = up.Latest.Summary
		lBody = up.Latest.Body
		lPub = formatTime(up.Latest.PublishedAt)
		lURL = up.Latest.URL
		lPre = boolToInt(up.Latest.IsPrerelease)
	}

	var bSHA, bMsg, bComm, bURL string
	if up.BranchCommit != nil {
		bSHA = up.BranchCommit.SHA
		bMsg = up.BranchCommit.Message
		bComm = formatTime(up.BranchCommit.CommittedAt)
		bURL = up.BranchCommit.URL
	}

	gistFiles := ""
	if len(up.GistFiles) > 0 {
		raw, err := json.Marshal(up.GistFiles)
		if err != nil {
			return false, err
		}
		gistFiles = string(raw)
	}

	fetchedStr := formatTime(up.FetchedAt)
	_, err = tx.Exec(`
		UPDATE tracked_repos SET
			gist_pushed_at = ?, gist_files = ?,
			full_name = ?, description = ?, html_url = ?, homepage_url = ?, stars = ?, language = ?, topics = ?,
			archived = ?, is_private = ?,
			latest_kind = ?, latest_label = ?, latest_title = ?, latest_summary = ?, latest_body = ?,
			latest_published_at = ?, latest_url = ?, latest_is_prerelease = ?,
			branch_sha = ?, branch_message = ?, branch_committed_at = ?, branch_url = ?,
			stale_release = ?, seen_label = ?, bootstrapped = ?,
			status = 'ok', error_message = '', error_kind = '', error_since = '', last_ok_at = ?, last_fetched_at = ?
		WHERE id = ?
	`, up.GistPushedAt, gistFiles, targetName, up.Description, up.HTMLURL, up.HomepageURL, up.Stars, up.Language, joinTopics(up.Topics),
		boolToInt(up.Archived), boolToInt(up.IsPrivate),
		lKind, lLabel, lTitle, lSum, lBody, lPub, lURL, lPre,
		bSHA, bMsg, bComm, bURL,
		boolToInt(up.StaleRelease), seenLabel, bootstrapped, fetchedStr, fetchedStr,
		up.RepoID)
	if err != nil {
		return false, err
	}

	for _, h := range up.History {
		if h.Label == "" {
			continue
		}
		_, err := tx.Exec(`
			INSERT INTO repo_updates (repo_id, kind, label, title, summary, body, published_at, url, is_prerelease)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
			ON CONFLICT(repo_id, kind, label) DO UPDATE SET
				title = excluded.title,
				summary = CASE WHEN excluded.summary != '' THEN excluded.summary ELSE repo_updates.summary END,
				body = CASE WHEN excluded.body != '' THEN excluded.body ELSE repo_updates.body END,
				published_at = excluded.published_at,
				url = excluded.url,
				is_prerelease = excluded.is_prerelease
		`, up.RepoID, string(h.Kind), h.Label, h.Title, h.Summary, h.Body, formatTime(h.PublishedAt), h.URL, boolToInt(h.IsPrerelease))
		if err != nil {
			return false, err
		}
	}

	if _, err := tx.Exec(`
		DELETE FROM repo_updates
		WHERE repo_id = ?
		  AND id NOT IN (
			SELECT id FROM repo_updates
			WHERE repo_id = ?
			ORDER BY published_at DESC, id DESC
			LIMIT ?
		  )
	`, up.RepoID, up.RepoID, domain.MaxRepoUpdates); err != nil {
		return false, err
	}

	if kind != string(domain.ItemGist) && !up.FetchedAt.IsZero() {
		if _, err := tx.Exec(upsertStarSnapshotSQL, up.RepoID, fetchedStr, up.Stars); err != nil {
			return false, err
		}
	}

	if err := tx.Commit(); err != nil {
		return false, err
	}
	return isNewUpdate, nil
}

// MarkRepoError records an isolated Sync Error on a Tracked Repo or Tracked Gist without clearing its snapshot or last_ok_at.
func (s *Store) MarkRepoError(repoID int64, errKind domain.ErrorKind, errMsg string, fetchedAt time.Time) error {
	if errKind == "" {
		errKind = domain.ErrorKindFetchError
	}
	fetchedStr := formatTime(fetchedAt)
	_, err := s.db.Exec(`
		UPDATE tracked_repos
		SET status = 'error',
			error_message = ?,
			error_kind = ?,
			error_since = CASE WHEN status = 'error' AND error_since != '' THEN error_since ELSE ? END,
			last_fetched_at = ?
		WHERE id = ?
	`, errMsg, string(errKind), fetchedStr, fetchedStr, repoID)
	return err
}

// StartSyncRun inserts a running SyncRun record.
func (s *Store) StartSyncRun(trigger string, startedAt time.Time) (int64, error) {
	res, err := s.db.Exec(`
		INSERT INTO sync_runs (status, trigger, started_at)
		VALUES ('running', ?, ?)
	`, trigger, formatTime(startedAt))
	if err != nil {
		return 0, err
	}
	return res.LastInsertId()
}

// FinishSyncRun updates a SyncRun record upon completion.
func (s *Store) FinishSyncRun(id int64, status string, checked, errCount int, errMsg string, finishedAt time.Time) error {
	_, err := s.db.Exec(`
		UPDATE sync_runs
		SET status = ?, finished_at = ?, repos_checked = ?, errors_count = ?, error_message = ?
		WHERE id = ?
	`, status, formatTime(finishedAt), checked, errCount, errMsg, id)
	return err
}

// LatestSyncRun returns the most recent SyncRun if any exists.
func (s *Store) LatestSyncRun() (*domain.SyncRun, error) {
	var run domain.SyncRun
	var startedAt, finishedAt string
	err := s.db.QueryRow(`
		SELECT id, status, trigger, started_at, finished_at, repos_checked, errors_count, error_message
		FROM sync_runs ORDER BY id DESC LIMIT 1
	`).Scan(&run.ID, &run.Status, &run.Trigger, &startedAt, &finishedAt, &run.ReposChecked, &run.ErrorsCount, &run.ErrorMessage)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	run.StartedAt = parseTime(startedAt)
	if finishedAt != "" {
		t := parseTime(finishedAt)
		run.FinishedAt = &t
	}
	return &run, nil
}

// GetFeed builds the versioned FeedResponse and deterministic ETag for GET /api/feed.
func (s *Store) GetFeed(filter domain.FeedFilter, now time.Time) (domain.FeedResponse, string, error) {
	settings, err := s.getSettingsExact()
	if err != nil {
		return domain.FeedResponse{}, "", err
	}
	groups, err := s.ListGroups()
	if err != nil {
		return domain.FeedResponse{}, "", err
	}
	syncRun, err := s.LatestSyncRun()
	if err != nil {
		return domain.FeedResponse{}, "", err
	}

	// Optional FTS5 pre-filter when Query is supplied.
	var ftsMatchedIDs map[int64]struct{}
	if q := strings.TrimSpace(filter.Query); q != "" {
		matched, err := s.searchRepoIDs(q)
		if err != nil {
			return domain.FeedResponse{}, "", err
		}
		ftsMatchedIDs = matched
	}

	allRepos, err := s.queryRepos(`ORDER BY r.id ASC`)
	if err != nil {
		return domain.FeedResponse{}, "", err
	}

	var excludedCount int
	if err := s.db.QueryRow(`SELECT COUNT(*) FROM excluded_repos`).Scan(&excludedCount); err != nil {
		return domain.FeedResponse{}, "", err
	}

	stats := domain.FeedStats{
		TotalRepos:    len(allRepos),
		ExcludedCount: excludedCount,
		ByKind: map[string]int{
			string(domain.KindRelease): 0,
			string(domain.KindTag):     0,
			string(domain.KindCommit):  0,
		},
	}

	for _, r := range allRepos {
		if r.Kind == domain.ItemGist {
			stats.GistCount++
		}
	}

	groupIndex := make(map[string]int, len(groups))
	for i, g := range groups {
		groupIndex[g.ID] = i
	}

	// First pass: compute global and group visibility counts (default excludes archived starred).
	visibleRepos := make([]domain.TrackedRepo, 0, len(allRepos))
	for _, r := range allRepos {
		if !feedArchivedVisible(r, filter.Archived) {
			if r.Archived && r.Origin == domain.OriginStarred {
				stats.ArchivedHidden++
			}
			continue
		}

		visibleRepos = append(visibleRepos, r)
		stats.VisibleRepos++
		if r.Unread {
			stats.UnreadTotal++
		}
		if r.Priority == domain.PriorityHigh {
			stats.P1Total++
			if r.Unread {
				stats.P1Unread++
			}
		}
		if r.StaleRelease {
			stats.StaleReleases++
		}
		if r.Status == "error" {
			stats.Errors++
		}
		if r.Latest != nil {
			stats.ByKind[string(r.Latest.Kind)]++
		}
		if idx, ok := groupIndex[r.GroupID]; ok {
			groups[idx].TotalCount++
			if r.Unread {
				groups[idx].UnreadCount++
			}
		}
	}

	// Second pass: apply query filters (group, priority, kind, item_kind, unread, stale, status, since, FTS query).
	filtered := filterReposForFeed(visibleRepos, filter, ftsMatchedIDs, now)

	sortMode := strings.ToLower(strings.TrimSpace(filter.Sort))
	starsAsc := normalizeSortOrder(filter.Order, "desc") == "asc"
	sort.SliceStable(filtered, func(i, j int) bool {
		a, b := filtered[i], filtered[j]
		switch sortMode {
		case "stars":
			return compareReposByStars(a, b, starsAsc)
		case "recent":
			if less, ok := compareLatestTime(a, b, false); ok {
				return less
			}
			return strings.ToLower(a.FullName) < strings.ToLower(b.FullName)
		default: // "priority"
			if a.Priority != b.Priority {
				return a.Priority < b.Priority
			}
			if less, ok := compareLatestTime(a, b, false); ok {
				return less
			}
			return strings.ToLower(a.FullName) < strings.ToLower(b.FullName)
		}
	})

	filteredUnreadCount := 0
	for _, r := range filtered {
		if r.Unread {
			filteredUnreadCount++
		}
	}

	pageSize := filter.PageSize
	if pageSize <= 0 {
		pageSize = domain.DefaultFeedPageSize
	} else if pageSize > domain.MaxFeedPageSize {
		pageSize = domain.MaxFeedPageSize
	}

	totalItems := len(filtered)
	totalPages := 0
	page := max(filter.Page, 1)
	if totalItems > 0 {
		totalPages = (totalItems + pageSize - 1) / pageSize
		if page > totalPages {
			page = totalPages
		}
	} else {
		page = 1
	}

	pageRepos := []domain.TrackedRepo{}
	if totalItems > 0 {
		start := (page - 1) * pageSize
		end := min(start+pageSize, totalItems)
		pageRepos = make([]domain.TrackedRepo, end-start)
		for i, r := range filtered[start:end] {
			if r.Latest != nil {
				latestCopy := *r.Latest
				latestCopy.Body = ""
				r.Latest = &latestCopy
			}
			pageRepos[i] = r
		}
	}

	generatedAt := time.Unix(0, 0).UTC()
	if syncRun != nil {
		if syncRun.FinishedAt != nil {
			generatedAt = *syncRun.FinishedAt
		} else {
			generatedAt = syncRun.StartedAt
		}
	}

	if groups == nil {
		groups = []domain.Group{}
	}
	notifSummary, err := s.GetNotificationsSummary()
	if err != nil {
		return domain.FeedResponse{}, "", err
	}

	resp := domain.FeedResponse{
		SchemaVersion:        1,
		GeneratedAt:          generatedAt,
		ScheduleHours:        float64(settings.SyncIntervalMinutes) / 60.0,
		SyncStatus:           syncRun,
		Stats:                stats,
		NotificationsSummary: notifSummary,
		Groups:               groups,
		Pagination: domain.FeedPagination{
			Page:                page,
			PageSize:            pageSize,
			TotalItems:          totalItems,
			TotalPages:          totalPages,
			FilteredUnreadCount: filteredUnreadCount,
		},
		Repos: pageRepos,
	}

	payload, err := json.Marshal(resp)
	if err != nil {
		return domain.FeedResponse{}, "", err
	}
	sum := sha256.Sum256(payload)
	etag := `"` + hex.EncodeToString(sum[:16]) + `"`
	return resp, etag, nil
}

func feedArchivedVisible(r domain.TrackedRepo, archivedMode string) bool {
	isArchivedStarred := r.Archived && r.Origin == domain.OriginStarred
	if isArchivedStarred && archivedMode != "all" && archivedMode != "true" {
		return false
	}
	if archivedMode == "true" && !r.Archived {
		return false
	}
	return true
}

func filterReposForFeed(
	repos []domain.TrackedRepo,
	filter domain.FeedFilter,
	ftsMatchedIDs map[int64]struct{},
	now time.Time,
) []domain.TrackedRepo {
	var cutoff time.Time
	switch filter.Since {
	case "24h":
		cutoff = now.Add(-24 * time.Hour)
	case "7d":
		cutoff = now.Add(-7 * 24 * time.Hour)
	case "30d":
		cutoff = now.Add(-30 * 24 * time.Hour)
	}

	groupFilter := strings.TrimSpace(filter.Group)
	kindFilter := strings.TrimSpace(filter.Kind)
	itemKindFilter := strings.TrimSpace(filter.ItemKind)
	statusFilter := strings.TrimSpace(filter.Status)

	out := make([]domain.TrackedRepo, 0, len(repos))
	for _, r := range repos {
		if groupFilter != "" && r.GroupID != groupFilter {
			continue
		}
		if filter.Priority > 0 && int(r.Priority) != filter.Priority {
			continue
		}
		if kindFilter != "" && (r.Latest == nil || string(r.Latest.Kind) != kindFilter) {
			continue
		}
		if itemKindFilter != "" && string(r.Kind) != itemKindFilter {
			continue
		}
		if filter.Unread != nil && r.Unread != *filter.Unread {
			continue
		}
		if filter.Stale != nil && r.StaleRelease != *filter.Stale {
			continue
		}
		if statusFilter != "" && r.Status != statusFilter {
			continue
		}
		if !cutoff.IsZero() && (r.Latest == nil || r.Latest.PublishedAt.Before(cutoff)) {
			continue
		}
		if ftsMatchedIDs != nil {
			if _, ok := ftsMatchedIDs[r.ID]; !ok {
				continue
			}
		}
		out = append(out, r)
	}
	return out
}
