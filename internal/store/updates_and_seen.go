package store

import (
	"database/sql"
	"errors"
	"strings"
	"time"

	"github.com/HungNth/foss-tracker/internal/domain"
)

// BulkSeenInput selects which Tracked Repos to mark as Seen in one transaction.
type BulkSeenInput struct {
	GroupID string             `json:"group"`
	RepoIDs []int64            `json:"repo_ids"`
	Filter  *domain.FeedFilter `json:"filter,omitempty"`
	All     bool               `json:"all"`
}

// GetRepoUpdates returns stored Update history for a Tracked Repo ordered newest first.
func (s *Store) GetRepoUpdates(repoID int64) ([]domain.Update, error) {
	var exists int
	if err := s.db.QueryRow(`SELECT COUNT(*) FROM tracked_repos WHERE id = ?`, repoID).Scan(&exists); err != nil {
		return nil, err
	}
	if exists == 0 {
		return nil, ErrNotFound
	}

	rows, err := s.db.Query(`
		SELECT id, repo_id, kind, label, title, summary, body, published_at, url, is_prerelease
		FROM repo_updates
		WHERE repo_id = ?
		ORDER BY published_at DESC, id DESC
		LIMIT ?
	`, repoID, domain.MaxRepoUpdates)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var out []domain.Update
	for rows.Next() {
		var u domain.Update
		var kind, pub string
		var pre int
		if err := rows.Scan(&u.ID, &u.RepoID, &kind, &u.Label, &u.Title, &u.Summary, &u.Body, &pub, &u.URL, &pre); err != nil {
			return nil, err
		}
		u.Kind = domain.UpdateKind(kind)
		u.PublishedAt = parseTime(pub)
		u.IsPrerelease = pre == 1
		out = append(out, u)
	}
	if out == nil {
		out = []domain.Update{}
	}
	return out, rows.Err()
}

// MarkRepoSeen updates a Tracked Repo's Seen Marker to its current Latest Update label.
func (s *Store) MarkRepoSeen(repoID int64) (domain.TrackedRepo, error) {
	res, err := s.db.Exec(`
		UPDATE tracked_repos
		SET seen_label = latest_label
		WHERE id = ? AND latest_label != ''
	`, repoID)
	if err != nil {
		return domain.TrackedRepo{}, err
	}
	n, err := res.RowsAffected()
	if err != nil {
		return domain.TrackedRepo{}, err
	}
	if n == 0 {
		// Check if repo exists at all (maybe latest_label is empty).
		var id int64
		if err := s.db.QueryRow(`SELECT id FROM tracked_repos WHERE id = ?`, repoID).Scan(&id); errors.Is(err, sql.ErrNoRows) {
			return domain.TrackedRepo{}, ErrNotFound
		} else if err != nil {
			return domain.TrackedRepo{}, err
		}
	}
	return s.GetTrackedRepo(repoID)
}

func (s *Store) markRepoIDsSeenTx(repoIDs []int64) (int, error) {
	if len(repoIDs) == 0 {
		return 0, nil
	}
	tx, err := s.db.Begin()
	if err != nil {
		return 0, err
	}
	defer func() { _ = tx.Rollback() }()
	total := 0
	for _, id := range repoIDs {
		res, err := tx.Exec(`
			UPDATE tracked_repos
			SET seen_label = latest_label
			WHERE id = ? AND latest_label != '' AND seen_label != latest_label
		`, id)
		if err != nil {
			return 0, err
		}
		n, _ := res.RowsAffected()
		total += int(n)
	}
	if err := tx.Commit(); err != nil {
		return 0, err
	}
	return total, nil
}

// BulkMarkSeen transactionally marks matching Tracked Repos as Seen at their current Latest Update label.
func (s *Store) BulkMarkSeen(in BulkSeenInput, now time.Time) (int, error) {
	if len(in.RepoIDs) > 0 {
		return s.markRepoIDsSeenTx(in.RepoIDs)
	}

	if in.Filter != nil {
		var ftsMatchedIDs map[int64]struct{}
		if q := strings.TrimSpace(in.Filter.Query); q != "" {
			matched, err := s.searchRepoIDs(q)
			if err != nil {
				return 0, err
			}
			ftsMatchedIDs = matched
		}
		allRepos, err := s.queryRepos(`ORDER BY r.id ASC`)
		if err != nil {
			return 0, err
		}
		visible := make([]domain.TrackedRepo, 0, len(allRepos))
		for _, r := range allRepos {
			if feedArchivedVisible(r, in.Filter.Archived) {
				visible = append(visible, r)
			}
		}
		matched := filterReposForFeed(visible, *in.Filter, ftsMatchedIDs, now)
		ids := make([]int64, 0, len(matched))
		for _, r := range matched {
			if r.Unread && r.Latest != nil && r.Latest.Label != "" {
				ids = append(ids, r.ID)
			}
		}
		return s.markRepoIDsSeenTx(ids)
	}

	if gid := strings.TrimSpace(in.GroupID); gid != "" {
		res, err := s.db.Exec(`
			UPDATE tracked_repos
			SET seen_label = latest_label
			WHERE group_id = ? AND latest_label != '' AND seen_label != latest_label
		`, gid)
		if err != nil {
			return 0, err
		}
		n, _ := res.RowsAffected()
		return int(n), nil
	}

	if in.All {
		res, err := s.db.Exec(`
			UPDATE tracked_repos
			SET seen_label = latest_label
			WHERE latest_label != '' AND seen_label != latest_label
		`)
		if err != nil {
			return 0, err
		}
		n, _ := res.RowsAffected()
		return int(n), nil
	}

	return 0, nil
}
