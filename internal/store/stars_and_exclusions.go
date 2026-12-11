package store

import (
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/HungNth/foss-tracker/internal/domain"
)

// StarredRepoInput represents one repository returned by GitHub Stars pagination.
type StarredRepoInput struct {
	Kind      domain.ItemKind
	FullName  string
	IsPrivate bool
}

// ListExcludedRepos returns all Excluded Repos ordered by most recently excluded.
func (s *Store) ListExcludedRepos() ([]domain.ExcludedRepo, error) {
	rows, err := s.db.Query(`SELECT full_name, reason, excluded_at, kind FROM excluded_repos ORDER BY excluded_at DESC, full_name ASC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var out []domain.ExcludedRepo
	for rows.Next() {
		var e domain.ExcludedRepo
		var ts, kind string
		if err := rows.Scan(&e.FullName, &e.Reason, &ts, &kind); err != nil {
			return nil, err
		}
		e.Kind = domain.ItemKind(kind)
		e.ExcludedAt = parseTime(ts)
		out = append(out, e)
	}
	if out == nil {
		out = []domain.ExcludedRepo{}
	}
	return out, rows.Err()
}

// AddExcludedRepo mutes a repository from future GitHub Stars syncs and removes any pure starred row.
func (s *Store) AddExcludedRepo(fullName, reason string, now time.Time) error {
	fullName = strings.TrimSpace(fullName)
	if !strings.Contains(fullName, "/") {
		return fmt.Errorf("%w: repo must be in owner/name format", ErrConflict)
	}

	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	if _, err := tx.Exec(`
		INSERT INTO excluded_repos (full_name, reason, excluded_at, kind)
		VALUES (?, ?, ?, ?)
		ON CONFLICT(full_name) DO UPDATE SET reason = excluded.reason, excluded_at = excluded.excluded_at
	`, fullName, reason, formatTime(now), string(domain.KindOfSlug(fullName))); err != nil {
		return err
	}

	// Remove pure starred row or downgrade custom+starred to custom.
	var id int64
	var origin string
	err = tx.QueryRow(`SELECT id, origin FROM tracked_repos WHERE full_name = ? COLLATE NOCASE`, fullName).Scan(&id, &origin)
	if err == nil {
		if origin == string(domain.OriginStarred) {
			if _, err := deleteTrackedRepoTx(tx, id); err != nil {
				return err
			}
		} else if origin == string(domain.OriginCustomStarred) {
			if _, err := tx.Exec(`UPDATE tracked_repos SET origin = 'custom' WHERE id = ?`, id); err != nil {
				return err
			}
		}
	} else if !errors.Is(err, sql.ErrNoRows) {
		return err
	}

	return tx.Commit()
}

// ExcludeRepoByID mutes a starred Tracked Repo by ID, removing it from active tracking so it is skipped in Stars syncs.
func (s *Store) ExcludeRepoByID(id int64, reason string, now time.Time) error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	var fullName, origin, kind string
	if err := tx.QueryRow(`SELECT full_name, origin, kind FROM tracked_repos WHERE id = ?`, id).Scan(&fullName, &origin, &kind); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return ErrNotFound
		}
		return err
	}
	if origin == string(domain.OriginCustom) {
		return ErrOriginNotExcludable
	}

	if _, err := tx.Exec(`
		INSERT INTO excluded_repos (full_name, reason, excluded_at, kind)
		VALUES (?, ?, ?, ?)
		ON CONFLICT(full_name) DO UPDATE SET reason = excluded.reason, excluded_at = excluded.excluded_at, kind = excluded.kind
	`, fullName, reason, formatTime(now), kind); err != nil {
		return err
	}

	if _, err := deleteTrackedRepoTx(tx, id); err != nil {
		return err
	}
	return tx.Commit()
}

// RestoreExcludedRepo atomically removes an Excluded Repo and creates a starred Tracked Repo
// with configured defaults and bootstrapped=0 so immediate fetch will not spam notifications.
func (s *Store) RestoreExcludedRepo(fullName string) (domain.TrackedRepo, error) {
	trimmed := strings.TrimSpace(fullName)
	if trimmed == "" {
		return domain.TrackedRepo{}, fmt.Errorf("%w: full_name is required", ErrConflict)
	}

	tx, err := s.db.Begin()
	if err != nil {
		return domain.TrackedRepo{}, err
	}
	defer func() { _ = tx.Rollback() }()

	var storedFullName, kind string
	if err := tx.QueryRow(`SELECT full_name, kind FROM excluded_repos WHERE full_name = ? COLLATE NOCASE`, trimmed).Scan(&storedFullName, &kind); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return domain.TrackedRepo{}, ErrNotFound
		}
		return domain.TrackedRepo{}, err
	}

	if _, err := tx.Exec(`DELETE FROM excluded_repos WHERE full_name = ? COLLATE NOCASE`, storedFullName); err != nil {
		return domain.TrackedRepo{}, err
	}

	var id int64
	err = tx.QueryRow(`SELECT id FROM tracked_repos WHERE full_name = ? COLLATE NOCASE`, storedFullName).Scan(&id)
	if errors.Is(err, sql.ErrNoRows) {
		var defaultGroup string
		var defaultPrio domain.Priority
		if err := tx.QueryRow(`SELECT stars_default_group, stars_default_priority FROM settings WHERE id = 1`).Scan(&defaultGroup, &defaultPrio); err != nil {
			return domain.TrackedRepo{}, err
		}
		if defaultPrio < 1 || defaultPrio > 3 {
			defaultPrio = domain.PriorityLow
		}
		var groupExists int
		if err := tx.QueryRow(`SELECT COUNT(*) FROM groups WHERE id = ?`, defaultGroup).Scan(&groupExists); err != nil {
			return domain.TrackedRepo{}, err
		}
		if groupExists == 0 {
			defaultGroup = "stars"
		}

		htmlURL, trackMode := "https://github.com/"+storedFullName, domain.TrackAuto
		if domain.ItemKind(kind) == domain.ItemGist {
			htmlURL, trackMode = domain.GistHTMLURL(storedFullName), domain.TrackCommit
		}
		res, err := tx.Exec(`
			INSERT INTO tracked_repos (
				full_name, html_url, is_private, group_id, priority, origin, track_mode, status, kind
			) VALUES (?, ?, 0, ?, ?, 'starred', ?, 'pending', ?)
		`, storedFullName, htmlURL, defaultGroup, int(defaultPrio), string(trackMode), kind)
		if err != nil {
			return domain.TrackedRepo{}, err
		}
		id, err = res.LastInsertId()
		if err != nil {
			return domain.TrackedRepo{}, err
		}
	} else if err != nil {
		return domain.TrackedRepo{}, err
	}

	if err := tx.Commit(); err != nil {
		return domain.TrackedRepo{}, err
	}
	return s.GetTrackedRepo(id)
}

// RemoveExcludedRepo un-mutes a repository so future Stars syncs can track it again.
func (s *Store) RemoveExcludedRepo(fullName string) error {
	res, err := s.db.Exec(`DELETE FROM excluded_repos WHERE full_name = ? COLLATE NOCASE`, strings.TrimSpace(fullName))
	if err != nil {
		return err
	}
	n, err := res.RowsAffected()
	if err != nil {
		return err
	}
	if n == 0 {
		return ErrNotFound
	}
	return nil
}

// ReconcileStarredRepos merges fetched GitHub Stars with existing Tracked Repos and Excluded Repos,
// retaining missing Tracked Repos and Tracked Gists listed in retainMissing or already marked as not_found Sync Errors,
// and skipping redundant inserts for canonical rename targets listed in skipInsert.
func (s *Store) ReconcileStarredRepos(starred []StarredRepoInput, settings domain.Settings, retainMissing, skipInsert map[string]struct{}) error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	excluded := make(map[string]struct{})
	exRows, err := tx.Query(`SELECT full_name FROM excluded_repos`)
	if err != nil {
		return err
	}
	for exRows.Next() {
		var name string
		if err := exRows.Scan(&name); err != nil {
			_ = exRows.Close()
			return err
		}
		excluded[strings.ToLower(name)] = struct{}{}
	}
	_ = exRows.Close()
	if err := exRows.Err(); err != nil {
		return err
	}

	starredSet := make(map[string]StarredRepoInput, len(starred))
	for _, st := range starred {
		if settings.ExcludePrivate && st.IsPrivate && st.Kind != domain.ItemGist {
			continue
		}
		key := strings.ToLower(strings.TrimSpace(st.FullName))
		if key == "" {
			continue
		}
		if _, muted := excluded[key]; muted {
			continue
		}
		starredSet[key] = st
	}

	type existingRow struct {
		id        int64
		fullName  string
		origin    string
		status    string
		errorKind string
	}
	existing := make(map[string]existingRow)
	rows, err := tx.Query(`SELECT id, full_name, origin, status, error_kind FROM tracked_repos`)
	if err != nil {
		return err
	}
	for rows.Next() {
		var r existingRow
		if err := rows.Scan(&r.id, &r.fullName, &r.origin, &r.status, &r.errorKind); err != nil {
			_ = rows.Close()
			return err
		}
		existing[strings.ToLower(r.fullName)] = r
	}
	_ = rows.Close()
	if err := rows.Err(); err != nil {
		return err
	}

	// Ensure default group exists; fallback to 'stars' if missing.
	defaultGroup := settings.StarsDefaultGroup
	var groupExists int
	if err := tx.QueryRow(`SELECT COUNT(*) FROM groups WHERE id = ?`, defaultGroup).Scan(&groupExists); err != nil {
		return err
	}
	if groupExists == 0 {
		defaultGroup = "stars"
	}

	for key, st := range starredSet {
		if row, ok := existing[key]; ok {
			if row.origin == string(domain.OriginCustom) {
				if _, err := tx.Exec(`UPDATE tracked_repos SET origin = 'custom+starred' WHERE id = ?`, row.id); err != nil {
					return err
				}
			}
			continue
		}
		if _, skip := skipInsert[key]; skip {
			continue
		}
		kind, htmlURL, trackMode := domain.ItemRepo, "https://github.com/"+st.FullName, domain.TrackAuto
		if st.Kind == domain.ItemGist {
			kind, htmlURL, trackMode = domain.ItemGist, domain.GistHTMLURL(st.FullName), domain.TrackCommit
		}
		if _, err := tx.Exec(`
			INSERT INTO tracked_repos (
				full_name, html_url, is_private, group_id, priority, origin, track_mode, status, kind
			) VALUES (?, ?, ?, ?, ?, 'starred', ?, 'pending', ?)
		`, st.FullName, htmlURL, boolToInt(st.IsPrivate), defaultGroup, int(settings.StarsDefaultPrio), string(trackMode), string(kind)); err != nil {
			return err
		}
	}

	for key, row := range existing {
		if _, stillStarred := starredSet[key]; stillStarred {
			continue
		}
		if row.status == "error" && domain.ErrorKind(row.errorKind) == domain.ErrorKindNotFound {
			continue
		}
		if _, keep := retainMissing[key]; keep {
			continue
		}
		switch domain.RepoOrigin(row.origin) {
		case domain.OriginStarred:
			if _, err := deleteTrackedRepoTx(tx, row.id); err != nil {
				return err
			}
		case domain.OriginCustomStarred:
			if _, err := tx.Exec(`UPDATE tracked_repos SET origin = 'custom' WHERE id = ?`, row.id); err != nil {
				return err
			}
		}
	}

	return tx.Commit()
}
