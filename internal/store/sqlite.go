package store

import (
	"database/sql"
	"fmt"
	"strings"
	"time"

	"github.com/HungNth/foss-tracker/internal/domain"
	_ "modernc.org/sqlite"
)

// Store wraps SQLite persistence for all domain entities.
type Store struct {
	db *sql.DB
}

// Open initializes a pure-Go SQLite database at dsn (e.g., file path or ":memory:") and runs migrations.
func Open(dsn string) (*Store, error) {
	db, err := sql.Open("sqlite", dsn)
	if err != nil {
		return nil, fmt.Errorf("open sqlite: %w", err)
	}
	// Single open connection serializes writes cleanly in pure-Go SQLite under WAL.
	db.SetMaxOpenConns(1)

	pragmas := []string{
		"PRAGMA journal_mode = WAL;",
		"PRAGMA foreign_keys = ON;",
		"PRAGMA busy_timeout = 5000;",
		"PRAGMA synchronous = NORMAL;",
	}
	for _, p := range pragmas {
		if _, err := db.Exec(p); err != nil {
			_ = db.Close()
			return nil, fmt.Errorf("exec %q: %w", p, err)
		}
	}

	s := &Store{db: db}
	if err := s.migrate(); err != nil {
		_ = db.Close()
		return nil, fmt.Errorf("migrate sqlite: %w", err)
	}
	return s, nil
}

// Close closes the underlying SQLite connection.
func (s *Store) Close() error {
	return s.db.Close()
}

func (s *Store) migrate() error {
	ddl := []string{
		`CREATE TABLE IF NOT EXISTS groups (
			id TEXT PRIMARY KEY,
			name TEXT NOT NULL,
			sort_order INTEGER NOT NULL,
			color TEXT NOT NULL DEFAULT '',
			description TEXT NOT NULL DEFAULT ''
		);`,
		`CREATE TABLE IF NOT EXISTS tracked_repos (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			full_name TEXT NOT NULL UNIQUE COLLATE NOCASE,
			description TEXT NOT NULL DEFAULT '',
			html_url TEXT NOT NULL DEFAULT '',
			homepage_url TEXT NOT NULL DEFAULT '',
			homepage_override TEXT NOT NULL DEFAULT '',
			stars INTEGER NOT NULL DEFAULT 0,
			language TEXT NOT NULL DEFAULT '',
			topics TEXT NOT NULL DEFAULT '',
			archived INTEGER NOT NULL DEFAULT 0,
			is_private INTEGER NOT NULL DEFAULT 0,
			group_id TEXT NOT NULL REFERENCES groups(id) ON UPDATE CASCADE,
			priority INTEGER NOT NULL DEFAULT 3,
			origin TEXT NOT NULL DEFAULT 'custom',
			track_mode TEXT NOT NULL DEFAULT 'auto',
			include_prereleases INTEGER NOT NULL DEFAULT 0,
			branch_override TEXT NOT NULL DEFAULT '',
			update_cmd TEXT NOT NULL DEFAULT '',
			note TEXT NOT NULL DEFAULT '',
			latest_kind TEXT NOT NULL DEFAULT '',
			latest_label TEXT NOT NULL DEFAULT '',
			latest_title TEXT NOT NULL DEFAULT '',
			latest_summary TEXT NOT NULL DEFAULT '',
			latest_body TEXT NOT NULL DEFAULT '',
			latest_published_at TEXT NOT NULL DEFAULT '',
			latest_url TEXT NOT NULL DEFAULT '',
			latest_is_prerelease INTEGER NOT NULL DEFAULT 0,
			branch_sha TEXT NOT NULL DEFAULT '',
			branch_message TEXT NOT NULL DEFAULT '',
			branch_committed_at TEXT NOT NULL DEFAULT '',
			branch_url TEXT NOT NULL DEFAULT '',
			stale_release INTEGER NOT NULL DEFAULT 0,
			seen_label TEXT NOT NULL DEFAULT '',
			bootstrapped INTEGER NOT NULL DEFAULT 0,
			notifications_muted INTEGER NOT NULL DEFAULT 0,
			status TEXT NOT NULL DEFAULT 'pending',
			error_message TEXT NOT NULL DEFAULT '',
			error_kind TEXT NOT NULL DEFAULT '',
			error_since TEXT NOT NULL DEFAULT '',
			last_ok_at TEXT NOT NULL DEFAULT '',
			last_fetched_at TEXT NOT NULL DEFAULT ''
		);`,
		`CREATE INDEX IF NOT EXISTS idx_tracked_repos_group_prio ON tracked_repos(group_id, priority, latest_published_at DESC);`,
		`CREATE INDEX IF NOT EXISTS idx_tracked_repos_origin ON tracked_repos(origin);`,
		`CREATE TABLE IF NOT EXISTS repo_updates (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			repo_id INTEGER NOT NULL REFERENCES tracked_repos(id) ON DELETE CASCADE,
			kind TEXT NOT NULL,
			label TEXT NOT NULL,
			title TEXT NOT NULL DEFAULT '',
			summary TEXT NOT NULL DEFAULT '',
			body TEXT NOT NULL DEFAULT '',
			published_at TEXT NOT NULL,
			url TEXT NOT NULL DEFAULT '',
			is_prerelease INTEGER NOT NULL DEFAULT 0,
			UNIQUE(repo_id, kind, label)
		);`,
		`CREATE INDEX IF NOT EXISTS idx_repo_updates_repo_pub ON repo_updates(repo_id, published_at DESC);`,
		`CREATE TABLE IF NOT EXISTS excluded_repos (
			full_name TEXT PRIMARY KEY COLLATE NOCASE,
			reason TEXT NOT NULL DEFAULT '',
			excluded_at TEXT NOT NULL
		);`,
		`CREATE TABLE IF NOT EXISTS settings (
			id INTEGER PRIMARY KEY CHECK (id = 1),
			stars_enabled INTEGER NOT NULL DEFAULT 1,
			stars_default_group TEXT NOT NULL DEFAULT 'stars',
			stars_default_priority INTEGER NOT NULL DEFAULT 3,
			exclude_private INTEGER NOT NULL DEFAULT 1,
			sync_interval_minutes INTEGER NOT NULL DEFAULT 180
		);`,
		`CREATE TABLE IF NOT EXISTS sync_runs (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			status TEXT NOT NULL,
			trigger TEXT NOT NULL,
			started_at TEXT NOT NULL,
			finished_at TEXT NOT NULL DEFAULT '',
			repos_checked INTEGER NOT NULL DEFAULT 0,
			errors_count INTEGER NOT NULL DEFAULT 0,
			error_message TEXT NOT NULL DEFAULT ''
		);`,
		`CREATE TABLE IF NOT EXISTS notification_channels (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			name TEXT NOT NULL,
			provider TEXT NOT NULL,
			enabled INTEGER NOT NULL DEFAULT 1,
			config_json TEXT NOT NULL,
			delivery_mode TEXT NOT NULL DEFAULT 'instant',
			scope_mode TEXT NOT NULL DEFAULT 'filtered',
			rule_groups_json TEXT NOT NULL DEFAULT '[]',
			rule_priorities_json TEXT NOT NULL DEFAULT '[]',
			rule_repo_ids_json TEXT NOT NULL DEFAULT '[]',
			created_at TEXT NOT NULL,
			updated_at TEXT NOT NULL
		);`,
		`CREATE TABLE IF NOT EXISTS notification_deliveries (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			channel_id INTEGER NOT NULL REFERENCES notification_channels(id) ON DELETE CASCADE,
			repo_id INTEGER REFERENCES tracked_repos(id) ON DELETE SET NULL,
			repo_full_name TEXT NOT NULL DEFAULT '',
			update_kind TEXT NOT NULL DEFAULT '',
			update_label TEXT NOT NULL DEFAULT '',
			delivery_kind TEXT NOT NULL,
			status TEXT NOT NULL,
			error_message TEXT NOT NULL DEFAULT '',
			created_at TEXT NOT NULL
		);`,
		`CREATE INDEX IF NOT EXISTS idx_notification_deliveries_channel_created ON notification_deliveries(channel_id, created_at DESC, id DESC);`,
		`CREATE TABLE IF NOT EXISTS notification_sent_keys (
			channel_id INTEGER NOT NULL REFERENCES notification_channels(id) ON DELETE CASCADE,
			repo_id INTEGER NOT NULL REFERENCES tracked_repos(id) ON DELETE CASCADE,
			update_kind TEXT NOT NULL,
			update_label TEXT NOT NULL,
			sent_at TEXT NOT NULL,
			PRIMARY KEY (channel_id, repo_id, update_kind, update_label)
		);`,
		`CREATE TABLE IF NOT EXISTS repo_star_snapshots (
			repo_id INTEGER NOT NULL REFERENCES tracked_repos(id) ON DELETE CASCADE,
			captured_at TEXT NOT NULL,
			stars INTEGER NOT NULL,
			PRIMARY KEY (repo_id, captured_at)
		);`,
		`CREATE INDEX IF NOT EXISTS idx_repo_star_snapshots_repo_cap ON repo_star_snapshots(repo_id, captured_at DESC);`,
		`CREATE TABLE IF NOT EXISTS repo_star_history_cache (
			repo_id INTEGER PRIMARY KEY REFERENCES tracked_repos(id) ON DELETE CASCADE,
			fetched_at TEXT NOT NULL,
			as_of_date TEXT NOT NULL DEFAULT '',
			daily_json TEXT NOT NULL
		);`,
		`INSERT OR IGNORE INTO groups (id, name, sort_order, color, description)
			VALUES ('stars', 'GitHub Stars', 99, '#6b7280', 'Synced from GitHub Stars');`,
		`INSERT OR IGNORE INTO settings (id, stars_enabled, stars_default_group, stars_default_priority, exclude_private, sync_interval_minutes)
			VALUES (1, 1, 'stars', 3, 1, 180);`,
	}

	for _, stmt := range ddl {
		if _, err := s.db.Exec(stmt); err != nil {
			return fmt.Errorf("ddl failed: %w\nsql: %s", err, stmt)
		}
	}
	if err := s.ensureTopicsAndFTS5(); err != nil {
		return err
	}
	if err := s.ensureNotificationsSchema(); err != nil {
		return err
	}
	if err := s.ensureGistSchema(); err != nil {
		return err
	}
	if err := s.ensureSyncErrorSchema(); err != nil {
		return err
	}
	if err := s.ensureHomepageSchema(); err != nil {
		return err
	}
	if err := s.pruneAllRepoUpdates(); err != nil {
		return err
	}
	return s.CompactStarSnapshots(time.Now().UTC())
}

type columnMigration struct {
	table string
	name  string
	ddl   string
}

func (s *Store) ensureColumns(columns []columnMigration) error {
	for _, c := range columns {
		ok, err := s.columnExists(c.table, c.name)
		if err != nil {
			return err
		}
		if ok {
			continue
		}
		if _, err := s.db.Exec(c.ddl); err != nil {
			return fmt.Errorf("add %s.%s: %w", c.table, c.name, err)
		}
	}
	return nil
}

func (s *Store) ensureHomepageSchema() error {
	return s.ensureColumns([]columnMigration{
		{"tracked_repos", "homepage_url", `ALTER TABLE tracked_repos ADD COLUMN homepage_url TEXT NOT NULL DEFAULT '';`},
		{"tracked_repos", "homepage_override", `ALTER TABLE tracked_repos ADD COLUMN homepage_override TEXT NOT NULL DEFAULT '';`},
	})
}

func (s *Store) ensureSyncErrorSchema() error {
	if err := s.ensureColumns([]columnMigration{
		{"tracked_repos", "error_kind", `ALTER TABLE tracked_repos ADD COLUMN error_kind TEXT NOT NULL DEFAULT '';`},
		{"tracked_repos", "error_since", `ALTER TABLE tracked_repos ADD COLUMN error_since TEXT NOT NULL DEFAULT '';`},
		{"tracked_repos", "last_ok_at", `ALTER TABLE tracked_repos ADD COLUMN last_ok_at TEXT NOT NULL DEFAULT '';`},
	}); err != nil {
		return err
	}
	backfills := []string{
		`UPDATE tracked_repos
		 SET last_ok_at = last_fetched_at
		 WHERE status = 'ok' AND last_ok_at = '' AND last_fetched_at != '';`,
		`UPDATE tracked_repos
		 SET error_since = last_fetched_at
		 WHERE status = 'error' AND error_since = '' AND last_fetched_at != '';`,
		`UPDATE tracked_repos
		 SET error_kind = CASE
			WHEN lower(error_message) LIKE '%404%'
			  OR lower(error_message) LIKE '%not found%'
			  OR lower(error_message) LIKE '%could not resolve to a repository%'
			THEN 'not_found'
			ELSE 'fetch_error'
		 END
		 WHERE status = 'error' AND error_kind = '';`,
	}
	for _, stmt := range backfills {
		if _, err := s.db.Exec(stmt); err != nil {
			return fmt.Errorf("backfill sync error fields: %w", err)
		}
	}
	return nil
}

func (s *Store) ensureGistSchema() error {
	columns := []struct{ table, name, ddl string }{
		{"tracked_repos", "kind", `ALTER TABLE tracked_repos ADD COLUMN kind TEXT NOT NULL DEFAULT 'repo';`},
		{"tracked_repos", "gist_pushed_at", `ALTER TABLE tracked_repos ADD COLUMN gist_pushed_at TEXT NOT NULL DEFAULT '';`},
		{"tracked_repos", "gist_files", `ALTER TABLE tracked_repos ADD COLUMN gist_files TEXT NOT NULL DEFAULT '';`},
		{"excluded_repos", "kind", `ALTER TABLE excluded_repos ADD COLUMN kind TEXT NOT NULL DEFAULT 'repo';`},
	}
	for _, c := range columns {
		ok, err := s.columnExists(c.table, c.name)
		if err != nil {
			return err
		}
		if ok {
			continue
		}
		if _, err := s.db.Exec(c.ddl); err != nil {
			return fmt.Errorf("add %s.%s: %w", c.table, c.name, err)
		}
	}
	return nil
}

func (s *Store) ensureNotificationsSchema() error {
	hasMuted, err := s.columnExists("tracked_repos", "notifications_muted")
	if err != nil {
		return err
	}
	if !hasMuted {
		if _, err := s.db.Exec(`ALTER TABLE tracked_repos ADD COLUMN notifications_muted INTEGER NOT NULL DEFAULT 0;`); err != nil {
			return fmt.Errorf("add tracked_repos.notifications_muted: %w", err)
		}
	}
	_, err = s.db.Exec(`
		DELETE FROM notification_deliveries
		WHERE id IN (
			SELECT id FROM (
				SELECT id,
				       ROW_NUMBER() OVER (PARTITION BY channel_id ORDER BY created_at DESC, id DESC) AS rn
				FROM notification_deliveries
			)
			WHERE rn > ?
		)
	`, domain.MaxNotificationDeliveries)
	if err != nil {
		return fmt.Errorf("prune notification_deliveries: %w", err)
	}
	return nil
}

func (s *Store) pruneAllRepoUpdates() error {
	_, err := s.db.Exec(`
		DELETE FROM repo_updates
		WHERE id IN (
			SELECT id FROM (
				SELECT id,
				       ROW_NUMBER() OVER (PARTITION BY repo_id ORDER BY published_at DESC, id DESC) AS rn
				FROM repo_updates
			)
			WHERE rn > ?
		)
	`, domain.MaxRepoUpdates)
	if err != nil {
		return fmt.Errorf("prune repo_updates: %w", err)
	}
	return nil
}

func (s *Store) ensureTopicsAndFTS5() error {
	hasTopics, err := s.columnExists("tracked_repos", "topics")
	if err != nil {
		return err
	}
	if !hasTopics {
		if _, err := s.db.Exec(`ALTER TABLE tracked_repos ADD COLUMN topics TEXT NOT NULL DEFAULT '';`); err != nil {
			return fmt.Errorf("add tracked_repos.topics: %w", err)
		}
	}

	var ftsSQL string
	err = s.db.QueryRow(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'tracked_repos_fts'`).Scan(&ftsSQL)
	if err != nil && err != sql.ErrNoRows {
		return err
	}
	if !strings.Contains(strings.ToLower(ftsSQL), "topics") {
		isUpgrade := ftsSQL != "" || !hasTopics
		stmts := []string{
			`DROP TRIGGER IF EXISTS tracked_repos_ai;`,
			`DROP TRIGGER IF EXISTS tracked_repos_ad;`,
			`DROP TRIGGER IF EXISTS tracked_repos_au;`,
			`DROP TABLE IF EXISTS tracked_repos_fts;`,
			`CREATE VIRTUAL TABLE tracked_repos_fts USING fts5(
				full_name,
				description,
				topics,
				note,
				content='tracked_repos',
				content_rowid='id'
			);`,
			`CREATE TRIGGER tracked_repos_ai AFTER INSERT ON tracked_repos BEGIN
				INSERT INTO tracked_repos_fts(rowid, full_name, description, topics, note)
				VALUES (new.id, new.full_name, new.description, new.topics, new.note);
			END;`,
			`CREATE TRIGGER tracked_repos_ad AFTER DELETE ON tracked_repos BEGIN
				INSERT INTO tracked_repos_fts(tracked_repos_fts, rowid, full_name, description, topics, note)
				VALUES ('delete', old.id, old.full_name, old.description, old.topics, old.note);
			END;`,
			`CREATE TRIGGER tracked_repos_au AFTER UPDATE OF full_name, description, topics, note ON tracked_repos BEGIN
				INSERT INTO tracked_repos_fts(tracked_repos_fts, rowid, full_name, description, topics, note)
				VALUES ('delete', old.id, old.full_name, old.description, old.topics, old.note);
				INSERT INTO tracked_repos_fts(rowid, full_name, description, topics, note)
				VALUES (new.id, new.full_name, new.description, new.topics, new.note);
			END;`,
		}
		if isUpgrade {
			stmts = append(stmts, `INSERT INTO tracked_repos_fts(tracked_repos_fts) VALUES ('rebuild');`)
		}
		for _, stmt := range stmts {
			if _, err := s.db.Exec(stmt); err != nil {
				return fmt.Errorf("ensure fts5: %w\nsql: %s", err, stmt)
			}
		}
	}
	return nil
}

func (s *Store) columnExists(table, col string) (bool, error) {
	rows, err := s.db.Query(fmt.Sprintf(`PRAGMA table_info(%s)`, table))
	if err != nil {
		return false, err
	}
	defer rows.Close()
	for rows.Next() {
		var cid int
		var name, ctype string
		var notnull, pk int
		var dflt sql.NullString
		if err := rows.Scan(&cid, &name, &ctype, &notnull, &dflt, &pk); err != nil {
			return false, err
		}
		if strings.EqualFold(name, col) {
			return true, nil
		}
	}
	return false, rows.Err()
}
