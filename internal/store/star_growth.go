package store

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/HungNth/foss-tracker/internal/domain"
)

// StarHistoryCacheEntry holds a cached GitHub stargazers/history payload for one Tracked Repo.
type StarHistoryCacheEntry struct {
	RepoID    int64
	FetchedAt time.Time
	AsOfDate  string
	Days      []domain.StarGrowthDay
}

const upsertStarSnapshotSQL = `
	INSERT INTO repo_star_snapshots (repo_id, captured_at, stars)
	VALUES (?, ?, ?)
	ON CONFLICT(repo_id, captured_at) DO UPDATE SET stars = excluded.stars
`

// RecordStarSnapshot stores or updates a Star Snapshot reading for a Tracked Repo.
func (s *Store) RecordStarSnapshot(repoID int64, stars int, capturedAt time.Time) error {
	if capturedAt.IsZero() {
		return nil
	}
	_, err := s.db.Exec(upsertStarSnapshotSQL, repoID, formatTime(capturedAt), stars)
	return err
}

// ListStarSnapshots returns all stored Star Snapshots for a Tracked Repo ordered chronologically.
func (s *Store) ListStarSnapshots(repoID int64) ([]domain.StarSnapshot, error) {
	rows, err := s.db.Query(`
		SELECT captured_at, stars
		FROM repo_star_snapshots
		WHERE repo_id = ?
		ORDER BY captured_at ASC
	`, repoID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var out []domain.StarSnapshot
	for rows.Next() {
		var ts string
		var stars int
		if err := rows.Scan(&ts, &stars); err != nil {
			return nil, err
		}
		out = append(out, domain.StarSnapshot{
			CapturedAt: parseTime(ts),
			Stars:      stars,
		})
	}
	return out, rows.Err()
}

// CompactStarSnapshots preserves all sub-daily observations from the trailing 7 days
// and compacts older rows to the latest observation per UTC calendar day, retained indefinitely.
func (s *Store) CompactStarSnapshots(now time.Time) error {
	cutoff := formatTime(now.UTC().Add(-7 * 24 * time.Hour))
	_, err := s.db.Exec(`
		DELETE FROM repo_star_snapshots
		WHERE rowid IN (
			SELECT rowid FROM (
				SELECT rowid,
				       captured_at,
				       ROW_NUMBER() OVER (
					       PARTITION BY repo_id, substr(captured_at, 1, 10)
					       ORDER BY captured_at DESC
				       ) AS rn
				FROM repo_star_snapshots
			)
			WHERE rn > 1 AND captured_at < ?
		)
	`, cutoff)
	if err != nil {
		return fmt.Errorf("compact star snapshots: %w", err)
	}
	return nil
}

// GetStarHistoryCache retrieves the cached GitHub star history for repoID, or nil if none exists.
func (s *Store) GetStarHistoryCache(repoID int64) (*StarHistoryCacheEntry, error) {
	var fetchedStr, asOfDate, dailyJSON string
	err := s.db.QueryRow(`
		SELECT fetched_at, as_of_date, daily_json
		FROM repo_star_history_cache
		WHERE repo_id = ?
	`, repoID).Scan(&fetchedStr, &asOfDate, &dailyJSON)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	var days []domain.StarGrowthDay
	if err := json.Unmarshal([]byte(dailyJSON), &days); err != nil {
		return nil, fmt.Errorf("decode star history cache: %w", err)
	}
	return &StarHistoryCacheEntry{
		RepoID:    repoID,
		FetchedAt: parseTime(fetchedStr),
		AsOfDate:  asOfDate,
		Days:      days,
	}, nil
}

// UpsertStarHistoryCache stores or updates the cached GitHub star history for a Tracked Repo.
func (s *Store) UpsertStarHistoryCache(entry StarHistoryCacheEntry) error {
	raw, err := json.Marshal(entry.Days)
	if err != nil {
		return fmt.Errorf("encode star history cache: %w", err)
	}
	_, err = s.db.Exec(`
		INSERT INTO repo_star_history_cache (repo_id, fetched_at, as_of_date, daily_json)
		VALUES (?, ?, ?, ?)
		ON CONFLICT(repo_id) DO UPDATE SET
			fetched_at = excluded.fetched_at,
			as_of_date = excluded.as_of_date,
			daily_json = excluded.daily_json
	`, entry.RepoID, formatTime(entry.FetchedAt), entry.AsOfDate, string(raw))
	return err
}
