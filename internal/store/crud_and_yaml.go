package store

import (
	"database/sql"
	"errors"
	"fmt"
	"math"
	"sort"
	"strings"
	"time"

	"gopkg.in/yaml.v3"

	"github.com/HungNth/foss-tracker/internal/domain"
)

// RepoPatchInput represents partial inline edits on a Tracked Repo.
type RepoPatchInput struct {
	GroupID                *string           `json:"group"`
	Priority               *domain.Priority  `json:"priority"`
	TrackMode              *domain.TrackMode `json:"track_mode"`
	IncludePrereleases     *bool             `json:"include_prereleases"`
	BranchOverride         *string           `json:"branch_override"`
	HomepageOverride       *string           `json:"homepage_override"`
	UpdateCmd              *string           `json:"update_cmd"`
	Note                   *string           `json:"note"`
	NotificationsMuted     *bool             `json:"notifications_muted"`
	NotificationChannelIDs *[]int64          `json:"notification_channel_ids"`
}

// HasConfigFields reports whether the patch alters config.yaml-synced Tracked Repo fields.
func (p RepoPatchInput) HasConfigFields() bool {
	return p.GroupID != nil || p.Priority != nil || p.TrackMode != nil ||
		p.IncludePrereleases != nil || p.BranchOverride != nil ||
		p.HomepageOverride != nil || p.UpdateCmd != nil || p.Note != nil
}

// CreateGroup creates a new Group; returns ErrConflict if ID already exists.
func (s *Store) CreateGroup(g domain.Group) (domain.Group, error) {
	g.ID = strings.TrimSpace(g.ID)
	g.Name = strings.TrimSpace(g.Name)
	if g.ID == "" || g.Name == "" {
		return domain.Group{}, fmt.Errorf("%w: id and name are required", ErrConflict)
	}
	var count int
	if err := s.db.QueryRow(`SELECT COUNT(*) FROM groups WHERE id = ?`, g.ID).Scan(&count); err != nil {
		return domain.Group{}, err
	}
	if count > 0 {
		return domain.Group{}, fmt.Errorf("%w: group %q already exists", ErrConflict, g.ID)
	}
	if _, err := s.db.Exec(`
		INSERT INTO groups (id, name, sort_order, color, description)
		VALUES (?, ?, ?, ?, ?)
	`, g.ID, g.Name, g.Order, g.Color, g.Description); err != nil {
		return domain.Group{}, err
	}
	return g, nil
}

// UpdateGroup patches an existing Group's display properties and order.
func (s *Store) UpdateGroup(id string, name *string, order *int, color *string, description *string) (domain.Group, error) {
	var cur domain.Group
	err := s.db.QueryRow(`SELECT id, name, sort_order, color, description FROM groups WHERE id = ?`, id).
		Scan(&cur.ID, &cur.Name, &cur.Order, &cur.Color, &cur.Description)
	if errors.Is(err, sql.ErrNoRows) {
		return domain.Group{}, ErrNotFound
	}
	if err != nil {
		return domain.Group{}, err
	}
	if name != nil {
		trimmed := strings.TrimSpace(*name)
		if trimmed == "" {
			return domain.Group{}, fmt.Errorf("%w: group name cannot be empty", ErrConflict)
		}
		cur.Name = trimmed
	}
	if order != nil {
		cur.Order = *order
	}
	if color != nil {
		cur.Color = strings.TrimSpace(*color)
	}
	if description != nil {
		cur.Description = strings.TrimSpace(*description)
	}

	if _, err := s.db.Exec(`
		UPDATE groups SET name = ?, sort_order = ?, color = ?, description = ? WHERE id = ?
	`, cur.Name, cur.Order, cur.Color, cur.Description, cur.ID); err != nil {
		return domain.Group{}, err
	}
	return cur, nil
}

// DeleteGroup removes a Group and safely reassigns any Tracked Repos (and default star group if needed).
func (s *Store) DeleteGroup(id string, reassignTo string) error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	var exists int
	if err := tx.QueryRow(`SELECT COUNT(*) FROM groups WHERE id = ?`, id).Scan(&exists); err != nil {
		return err
	}
	if exists == 0 {
		return ErrNotFound
	}

	var total int
	if err := tx.QueryRow(`SELECT COUNT(*) FROM groups`).Scan(&total); err != nil {
		return err
	}
	if total <= 1 {
		return fmt.Errorf("%w: cannot delete the sole remaining group", ErrConflict)
	}

	target := strings.TrimSpace(reassignTo)
	if target == id {
		return fmt.Errorf("%w: reassign target cannot be the deleted group", ErrConflict)
	}
	if target == "" {
		// Prefer 'stars' when deleting another group, else pick lowest sort_order remaining group.
		err := tx.QueryRow(`
			SELECT id FROM groups WHERE id != ?
			ORDER BY CASE WHEN id = 'stars' THEN 0 ELSE 1 END, sort_order ASC, id ASC LIMIT 1
		`, id).Scan(&target)
		if err != nil {
			return err
		}
	} else {
		var targetExists int
		if err := tx.QueryRow(`SELECT COUNT(*) FROM groups WHERE id = ?`, target).Scan(&targetExists); err != nil {
			return err
		}
		if targetExists == 0 {
			return fmt.Errorf("%w: reassign target group %q not found", ErrNotFound, target)
		}
	}

	if _, err := tx.Exec(`UPDATE tracked_repos SET group_id = ? WHERE group_id = ?`, target, id); err != nil {
		return err
	}
	if _, err := tx.Exec(`UPDATE settings SET stars_default_group = ? WHERE id = 1 AND stars_default_group = ?`, target, id); err != nil {
		return err
	}
	if _, err := tx.Exec(`DELETE FROM groups WHERE id = ?`, id); err != nil {
		return err
	}
	if err := removeGroupFromNotificationRulesTx(tx, id); err != nil {
		return err
	}
	return tx.Commit()
}

// PatchRepo edits user-controlled fields on a Tracked Repo and optionally updates notification mute/pins atomically.
func (s *Store) PatchRepo(id int64, patch RepoPatchInput) (domain.TrackedRepo, error) {
	cur, err := s.GetTrackedRepo(id)
	if err != nil {
		return domain.TrackedRepo{}, err
	}

	tx, err := s.db.Begin()
	if err != nil {
		return domain.TrackedRepo{}, err
	}
	defer func() { _ = tx.Rollback() }()

	if patch.GroupID != nil {
		gid := strings.TrimSpace(*patch.GroupID)
		var gExists int
		if err := tx.QueryRow(`SELECT COUNT(*) FROM groups WHERE id = ?`, gid).Scan(&gExists); err != nil {
			return domain.TrackedRepo{}, err
		}
		if gExists == 0 {
			return domain.TrackedRepo{}, fmt.Errorf("%w: group %q not found", ErrNotFound, gid)
		}
		cur.GroupID = gid
	}
	if patch.Priority != nil {
		if *patch.Priority < 1 || *patch.Priority > 3 {
			return domain.TrackedRepo{}, fmt.Errorf("%w: priority must be 1, 2, or 3", ErrConflict)
		}
		cur.Priority = *patch.Priority
	}
	if cur.Kind == domain.ItemGist {
		if patch.TrackMode != nil && *patch.TrackMode != domain.TrackCommit {
			return domain.TrackedRepo{}, fmt.Errorf("%w: gists only support track_mode %q", ErrConflict, domain.TrackCommit)
		}
		if (patch.IncludePrereleases != nil && *patch.IncludePrereleases) ||
			(patch.BranchOverride != nil && strings.TrimSpace(*patch.BranchOverride) != "") {
			return domain.TrackedRepo{}, fmt.Errorf("%w: gists have no prereleases or branches", ErrConflict)
		}
	}
	if patch.TrackMode != nil {
		switch *patch.TrackMode {
		case domain.TrackAuto, domain.TrackRelease, domain.TrackTag, domain.TrackCommit:
			cur.TrackMode = *patch.TrackMode
		default:
			return domain.TrackedRepo{}, fmt.Errorf("%w: invalid track_mode %q", ErrConflict, *patch.TrackMode)
		}
	}
	if patch.IncludePrereleases != nil {
		cur.IncludePrereleases = *patch.IncludePrereleases
	}
	if patch.BranchOverride != nil {
		cur.BranchOverride = strings.TrimSpace(*patch.BranchOverride)
	}
	if patch.HomepageOverride != nil {
		normalized, err := domain.NormalizeHomepageURL(*patch.HomepageOverride)
		if err != nil {
			return domain.TrackedRepo{}, fmt.Errorf("%w: %v", ErrConflict, err)
		}
		cur.HomepageOverride = normalized
	}
	if patch.UpdateCmd != nil {
		cur.UpdateCmd = strings.TrimSpace(*patch.UpdateCmd)
	}
	if patch.Note != nil {
		cur.Note = strings.TrimSpace(*patch.Note)
	}
	if patch.NotificationsMuted != nil {
		cur.NotificationsMuted = *patch.NotificationsMuted
	}

	newOrigin := cur.Origin
	if patch.HasConfigFields() && newOrigin == domain.OriginStarred {
		newOrigin = domain.OriginCustomStarred
	}

	if _, err := tx.Exec(`
		UPDATE tracked_repos
		SET group_id = ?, priority = ?, origin = ?, track_mode = ?,
			include_prereleases = ?, branch_override = ?, homepage_override = ?, update_cmd = ?, note = ?, notifications_muted = ?
		WHERE id = ?
	`, cur.GroupID, int(cur.Priority), string(newOrigin), string(cur.TrackMode),
		boolToInt(cur.IncludePrereleases), cur.BranchOverride, cur.HomepageOverride, cur.UpdateCmd, cur.Note,
		boolToInt(cur.NotificationsMuted), id); err != nil {
		return domain.TrackedRepo{}, err
	}

	if patch.NotificationChannelIDs != nil {
		if err := setRepoChannelPinsTx(tx, id, *patch.NotificationChannelIDs, time.Now().UTC()); err != nil {
			return domain.TrackedRepo{}, err
		}
	}

	if err := tx.Commit(); err != nil {
		return domain.TrackedRepo{}, err
	}
	return s.GetTrackedRepo(id)
}

// DeleteRepo removes a Tracked Repo by ID and strips its pins from notification rules.
func (s *Store) DeleteRepo(id int64) error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	n, err := deleteTrackedRepoTx(tx, id)
	if err != nil {
		return err
	}
	if n == 0 {
		return ErrNotFound
	}
	return tx.Commit()
}

func isValidRepoSlug(s string) bool {
	if strings.Count(s, "/") != 1 {
		return false
	}
	owner, name, _ := strings.Cut(s, "/")
	return strings.TrimSpace(owner) != "" && strings.TrimSpace(name) != "" &&
		!strings.ContainsAny(s, " \t\r\n")
}

func validateAndNormalizeConfigYAML(cfg *domain.ConfigYAML) error {
	if cfg.ScheduleHours < 0 {
		return fmt.Errorf("%w: schedule_hours cannot be negative", ErrConflict)
	}
	if len(cfg.Groups) == 0 {
		return fmt.Errorf("%w: config.yaml must define at least one group", ErrConflict)
	}

	groupIDs := make(map[string]struct{}, len(cfg.Groups))
	for i := range cfg.Groups {
		g := &cfg.Groups[i]
		g.ID = strings.TrimSpace(g.ID)
		g.Name = strings.TrimSpace(g.Name)
		g.Color = strings.TrimSpace(g.Color)
		g.Description = strings.TrimSpace(g.Description)
		if g.ID == "" || g.Name == "" {
			return fmt.Errorf("%w: group id and name are required", ErrConflict)
		}
		if _, dup := groupIDs[g.ID]; dup {
			return fmt.Errorf("%w: duplicate group id %q", ErrConflict, g.ID)
		}
		groupIDs[g.ID] = struct{}{}
	}

	cfg.Stars.DefaultGroup = strings.TrimSpace(cfg.Stars.DefaultGroup)
	if cfg.Stars.DefaultGroup == "" {
		if _, hasStars := groupIDs["stars"]; hasStars {
			cfg.Stars.DefaultGroup = "stars"
		}
	}
	if _, ok := groupIDs[cfg.Stars.DefaultGroup]; !ok {
		return fmt.Errorf("%w: stars.default_group %q does not match any group", ErrConflict, cfg.Stars.DefaultGroup)
	}
	if cfg.Stars.DefaultPriority == 0 {
		cfg.Stars.DefaultPriority = domain.PriorityLow
	}
	if cfg.Stars.DefaultPriority < domain.PriorityHigh || cfg.Stars.DefaultPriority > domain.PriorityLow {
		return fmt.Errorf("%w: stars.default_priority must be 1, 2, or 3", ErrConflict)
	}

	for i, ex := range cfg.Stars.ExcludeRepos {
		trimmed := strings.TrimSpace(ex)
		if trimmed == "" {
			cfg.Stars.ExcludeRepos[i] = ""
			continue
		}
		if !isValidRepoSlug(trimmed) {
			return fmt.Errorf("%w: invalid excluded repo %q", ErrConflict, ex)
		}
		cfg.Stars.ExcludeRepos[i] = trimmed
	}

	for i := range cfg.Repos {
		r := &cfg.Repos[i]
		r.Repo = strings.TrimSpace(r.Repo)
		if !isValidRepoSlug(r.Repo) {
			return fmt.Errorf("%w: invalid repo %q (expected owner/name)", ErrConflict, r.Repo)
		}
		r.Group = strings.TrimSpace(r.Group)
		if r.Group == "" {
			r.Group = cfg.Stars.DefaultGroup
		}
		if _, ok := groupIDs[r.Group]; !ok {
			return fmt.Errorf("%w: repo %q references unknown group %q", ErrConflict, r.Repo, r.Group)
		}
		if r.Priority == 0 {
			r.Priority = domain.PriorityMedium
		}
		if r.Priority < domain.PriorityHigh || r.Priority > domain.PriorityLow {
			return fmt.Errorf("%w: repo %q priority must be 1, 2, or 3", ErrConflict, r.Repo)
		}
		r.TrackMode = domain.TrackMode(strings.TrimSpace(string(r.TrackMode)))
		if r.TrackMode == "" {
			r.TrackMode = domain.TrackAuto
		}
		switch r.TrackMode {
		case domain.TrackAuto, domain.TrackRelease, domain.TrackTag, domain.TrackCommit:
		default:
			return fmt.Errorf("%w: repo %q has invalid track_mode %q", ErrConflict, r.Repo, r.TrackMode)
		}
		r.Branch = strings.TrimSpace(r.Branch)
		homepage, err := domain.NormalizeHomepageURL(r.Homepage)
		if err != nil {
			return fmt.Errorf("%w: repo %q %v", ErrConflict, r.Repo, err)
		}
		r.Homepage = homepage
		r.UpdateCmd = strings.TrimSpace(r.UpdateCmd)
		r.Note = strings.TrimSpace(r.Note)
	}

	for i := range cfg.Gists {
		g := &cfg.Gists[i]
		ref, err := domain.ParseGistRef(g.Gist)
		if err != nil || ref.Owner == "" {
			return fmt.Errorf("%w: invalid gist %q (expected owner/gist_id)", ErrConflict, g.Gist)
		}
		g.Gist = ref.FullName()
		g.Group = strings.TrimSpace(g.Group)
		if g.Group == "" {
			g.Group = cfg.Stars.DefaultGroup
		}
		if _, ok := groupIDs[g.Group]; !ok {
			return fmt.Errorf("%w: gist %q references unknown group %q", ErrConflict, g.Gist, g.Group)
		}
		if g.Priority == 0 {
			g.Priority = domain.PriorityMedium
		}
		if g.Priority < domain.PriorityHigh || g.Priority > domain.PriorityLow {
			return fmt.Errorf("%w: gist %q priority must be 1, 2, or 3", ErrConflict, g.Gist)
		}
		homepage, err := domain.NormalizeHomepageURL(g.Homepage)
		if err != nil {
			return fmt.Errorf("%w: gist %q %v", ErrConflict, g.Gist, err)
		}
		g.Homepage = homepage
		g.Note = strings.TrimSpace(g.Note)
	}
	return nil
}

// ImportConfigYAML parses and validates a config.yaml payload and atomically reconciles groups, settings, exclusions, and custom Tracked Repos inside a single SQLite transaction.
func (s *Store) ImportConfigYAML(raw []byte, now time.Time) error {
	var cfg domain.ConfigYAML
	if err := yaml.Unmarshal(raw, &cfg); err != nil {
		return fmt.Errorf("%w: invalid yaml: %v", ErrConflict, err)
	}
	if err := validateAndNormalizeConfigYAML(&cfg); err != nil {
		return err
	}

	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	// 1. Reconcile Groups: upsert declared groups, reassign omitted groups' repos/settings, then delete omitted groups.
	declaredGroups := make(map[string]struct{}, len(cfg.Groups))
	for _, g := range cfg.Groups {
		declaredGroups[g.ID] = struct{}{}
		if _, err := tx.Exec(`
			INSERT INTO groups (id, name, sort_order, color, description)
			VALUES (?, ?, ?, ?, ?)
			ON CONFLICT(id) DO UPDATE SET
				name = excluded.name,
				sort_order = excluded.sort_order,
				color = excluded.color,
				description = excluded.description
		`, g.ID, g.Name, g.Order, g.Color, g.Description); err != nil {
			return err
		}
	}

	var existingGroupIDs []string
	gRows, err := tx.Query(`SELECT id FROM groups`)
	if err != nil {
		return err
	}
	for gRows.Next() {
		var gid string
		if err := gRows.Scan(&gid); err != nil {
			_ = gRows.Close()
			return err
		}
		if _, keep := declaredGroups[gid]; !keep {
			existingGroupIDs = append(existingGroupIDs, gid)
		}
	}
	_ = gRows.Close()
	if err := gRows.Err(); err != nil {
		return err
	}
	for _, omittedID := range existingGroupIDs {
		if _, err := tx.Exec(`UPDATE tracked_repos SET group_id = ? WHERE group_id = ?`, cfg.Stars.DefaultGroup, omittedID); err != nil {
			return err
		}
		if _, err := tx.Exec(`UPDATE settings SET stars_default_group = ? WHERE id = 1 AND stars_default_group = ?`, cfg.Stars.DefaultGroup, omittedID); err != nil {
			return err
		}
		if _, err := tx.Exec(`DELETE FROM groups WHERE id = ?`, omittedID); err != nil {
			return err
		}
		if err := removeGroupFromNotificationRulesTx(tx, omittedID); err != nil {
			return err
		}
	}

	// 2. Reconcile Settings.
	var syncMins int
	if err := tx.QueryRow(`SELECT sync_interval_minutes FROM settings WHERE id = 1`).Scan(&syncMins); err != nil {
		return err
	}
	if cfg.ScheduleHours > 0 {
		syncMins = max(int(math.Round(cfg.ScheduleHours*60)), domain.MinSyncIntervalMinutes)
	}
	if syncMins < domain.MinSyncIntervalMinutes {
		syncMins = domain.MinSyncIntervalMinutes
	}
	if _, err := tx.Exec(`
		UPDATE settings
		SET stars_enabled = ?, stars_default_group = ?, stars_default_priority = ?, exclude_private = ?, sync_interval_minutes = ?
		WHERE id = 1
	`, boolToInt(cfg.Stars.Enabled), cfg.Stars.DefaultGroup, int(cfg.Stars.DefaultPriority), boolToInt(cfg.Stars.ExcludePrivate), syncMins); err != nil {
		return err
	}

	// Build declaredRepos index first so exclusion reconciliation knows whether a repo is also custom-tracked.
	type configItem struct {
		domain.ConfigRepoYAML
		Kind domain.ItemKind
	}
	items := make([]configItem, 0, len(cfg.Repos)+len(cfg.Gists))
	for _, r := range cfg.Repos {
		items = append(items, configItem{ConfigRepoYAML: r, Kind: domain.ItemRepo})
	}
	for _, g := range cfg.Gists {
		items = append(items, configItem{
			ConfigRepoYAML: domain.ConfigRepoYAML{Repo: g.Gist, Group: g.Group, Priority: g.Priority, TrackMode: domain.TrackCommit, Homepage: g.Homepage, Note: g.Note},
			Kind:           domain.ItemGist,
		})
	}
	declaredRepos := make(map[string]configItem, len(items))
	for _, r := range items {
		declaredRepos[strings.ToLower(r.Repo)] = r
	}

	// 3. Reconcile Excluded Repos: add listed, remove omitted.
	declaredExcluded := make(map[string]struct{}, len(cfg.Stars.ExcludeRepos))
	for _, ex := range cfg.Stars.ExcludeRepos {
		if ex == "" {
			continue
		}
		lower := strings.ToLower(ex)
		declaredExcluded[lower] = struct{}{}
		if _, err := tx.Exec(`
			INSERT INTO excluded_repos (full_name, reason, excluded_at, kind)
			VALUES (?, ?, ?, ?)
			ON CONFLICT(full_name) DO UPDATE SET excluded_at = excluded.excluded_at
		`, ex, "imported from config.yaml", formatTime(now), string(domain.KindOfSlug(ex))); err != nil {
			return err
		}
		if _, isCustom := declaredRepos[lower]; !isCustom {
			var tid int64
			var tOrigin string
			err := tx.QueryRow(`SELECT id, origin FROM tracked_repos WHERE full_name = ? COLLATE NOCASE`, ex).Scan(&tid, &tOrigin)
			if err == nil {
				if tOrigin == string(domain.OriginStarred) {
					if _, err := deleteTrackedRepoTx(tx, tid); err != nil {
						return err
					}
				} else if tOrigin == string(domain.OriginCustomStarred) {
					if _, err := tx.Exec(`UPDATE tracked_repos SET origin = 'custom' WHERE id = ?`, tid); err != nil {
						return err
					}
				}
			} else if !errors.Is(err, sql.ErrNoRows) {
				return err
			}
		}
	}

	exRows, err := tx.Query(`SELECT full_name FROM excluded_repos`)
	if err != nil {
		return err
	}
	var omittedExclusions []string
	for exRows.Next() {
		var name string
		if err := exRows.Scan(&name); err != nil {
			_ = exRows.Close()
			return err
		}
		if _, keep := declaredExcluded[strings.ToLower(name)]; !keep {
			omittedExclusions = append(omittedExclusions, name)
		}
	}
	_ = exRows.Close()
	if err := exRows.Err(); err != nil {
		return err
	}
	for _, exName := range omittedExclusions {
		if _, err := tx.Exec(`DELETE FROM excluded_repos WHERE full_name = ? COLLATE NOCASE`, exName); err != nil {
			return err
		}
	}

	// 4. Reconcile Custom Tracked Repos: upsert declared, delete omitted custom, downgrade omitted custom+starred.
	for _, r := range items {
		htmlURL := "https://github.com/" + r.Repo
		if r.Kind == domain.ItemGist {
			htmlURL = domain.GistHTMLURL(r.Repo)
		}
		var tid int64
		var existingOrigin string
		err := tx.QueryRow(`SELECT id, origin FROM tracked_repos WHERE full_name = ? COLLATE NOCASE`, r.Repo).Scan(&tid, &existingOrigin)
		if errors.Is(err, sql.ErrNoRows) {
			if _, err := tx.Exec(`
				INSERT INTO tracked_repos (
					full_name, html_url, group_id, priority, origin, track_mode,
					include_prereleases, branch_override, homepage_override, update_cmd, note, status, kind
				) VALUES (?, ?, ?, ?, 'custom', ?, ?, ?, ?, ?, ?, 'pending', ?)
			`, r.Repo, htmlURL, r.Group, int(r.Priority), string(r.TrackMode),
				boolToInt(r.IncludePrereleases), r.Branch, r.Homepage, r.UpdateCmd, r.Note, string(r.Kind)); err != nil {
				return err
			}
		} else if err != nil {
			return err
		} else {
			newOrigin := string(domain.OriginCustom)
			if existingOrigin == string(domain.OriginStarred) || existingOrigin == string(domain.OriginCustomStarred) {
				newOrigin = string(domain.OriginCustomStarred)
			}
			if _, err := tx.Exec(`
				UPDATE tracked_repos
				SET group_id = ?, priority = ?, origin = ?, track_mode = ?,
					include_prereleases = ?, branch_override = ?, homepage_override = ?, update_cmd = ?, note = ?
				WHERE id = ?
			`, r.Group, int(r.Priority), newOrigin, string(r.TrackMode),
				boolToInt(r.IncludePrereleases), r.Branch, r.Homepage, r.UpdateCmd, r.Note, tid); err != nil {
				return err
			}
		}
	}

	type customRow struct {
		id       int64
		fullName string
		origin   string
	}
	cRows, err := tx.Query(`SELECT id, full_name, origin FROM tracked_repos WHERE origin IN ('custom', 'custom+starred')`)
	if err != nil {
		return err
	}
	var toReconcile []customRow
	for cRows.Next() {
		var cr customRow
		if err := cRows.Scan(&cr.id, &cr.fullName, &cr.origin); err != nil {
			_ = cRows.Close()
			return err
		}
		if _, keep := declaredRepos[strings.ToLower(cr.fullName)]; !keep {
			toReconcile = append(toReconcile, cr)
		}
	}
	_ = cRows.Close()
	if err := cRows.Err(); err != nil {
		return err
	}
	for _, cr := range toReconcile {
		switch domain.RepoOrigin(cr.origin) {
		case domain.OriginCustom:
			if _, err := deleteTrackedRepoTx(tx, cr.id); err != nil {
				return err
			}
		case domain.OriginCustomStarred:
			if _, err := tx.Exec(`
				UPDATE tracked_repos
				SET origin = 'starred', group_id = ?, priority = ?,
					track_mode = CASE WHEN kind = 'gist' THEN 'commit' ELSE 'auto' END,
					include_prereleases = 0, branch_override = '', homepage_override = '', update_cmd = '', note = ''
				WHERE id = ?
			`, cfg.Stars.DefaultGroup, int(cfg.Stars.DefaultPriority), cr.id); err != nil {
				return err
			}
		}
	}

	return tx.Commit()
}

// ExportConfigYAML serializes Groups, custom Tracked Repos, Excluded Repos, and star settings as YAML without any secrets.
func (s *Store) ExportConfigYAML() ([]byte, error) {
	settings, err := s.getSettingsExact()
	if err != nil {
		return nil, err
	}
	groups, err := s.ListGroups()
	if err != nil {
		return nil, err
	}
	excluded, err := s.ListExcludedRepos()
	if err != nil {
		return nil, err
	}
	repos, err := s.queryRepos(`WHERE r.origin IN ('custom', 'custom+starred') ORDER BY r.priority ASC, r.full_name ASC`)
	if err != nil {
		return nil, err
	}

	exNames := make([]string, len(excluded))
	for i, e := range excluded {
		exNames[i] = e.FullName
	}
	sort.Strings(exNames)

	cfgGroups := make([]domain.ConfigGroupYAML, len(groups))
	for i, g := range groups {
		cfgGroups[i] = domain.ConfigGroupYAML{
			ID:          g.ID,
			Name:        g.Name,
			Order:       g.Order,
			Color:       g.Color,
			Description: g.Description,
		}
	}

	cfgRepos := make([]domain.ConfigRepoYAML, 0, len(repos))
	var cfgGists []domain.ConfigGistYAML
	for _, r := range repos {
		if r.Kind == domain.ItemGist {
			cfgGists = append(cfgGists, domain.ConfigGistYAML{
				Gist:     r.FullName,
				Group:    r.GroupID,
				Priority: r.Priority,
				Homepage: r.HomepageOverride,
				Note:     r.Note,
			})
			continue
		}
		cfgRepos = append(cfgRepos, domain.ConfigRepoYAML{
			Repo:               r.FullName,
			Group:              r.GroupID,
			Priority:           r.Priority,
			TrackMode:          r.TrackMode,
			IncludePrereleases: r.IncludePrereleases,
			Branch:             r.BranchOverride,
			Homepage:           r.HomepageOverride,
			UpdateCmd:          r.UpdateCmd,
			Note:               r.Note,
		})
	}

	out := domain.ConfigYAML{
		ScheduleHours: float64(settings.SyncIntervalMinutes) / 60.0,
		Stars: domain.ConfigStarsYAML{
			Enabled:         settings.StarsEnabled,
			DefaultGroup:    settings.StarsDefaultGroup,
			DefaultPriority: settings.StarsDefaultPrio,
			ExcludePrivate:  settings.ExcludePrivate,
			ExcludeRepos:    exNames,
		},
		Groups: cfgGroups,
		Repos:  cfgRepos,
		Gists:  cfgGists,
	}

	return yaml.Marshal(out)
}
