package store

import (
	"database/sql"
	"errors"
	"fmt"
	"math"
	"strings"
	"time"

	"gopkg.in/yaml.v3"

	"github.com/nth/github-foss-tracker/internal/domain"
)

// RepoPatchInput represents partial inline edits on a Tracked Repo.
type RepoPatchInput struct {
	GroupID            *string           `json:"group"`
	Priority           *domain.Priority  `json:"priority"`
	TrackMode          *domain.TrackMode `json:"track_mode"`
	IncludePrereleases *bool             `json:"include_prereleases"`
	BranchOverride     *string           `json:"branch_override"`
	UpdateCmd          *string           `json:"update_cmd"`
	Note               *string           `json:"note"`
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
	return tx.Commit()
}

// PatchRepo edits user-controlled fields on a Tracked Repo and upgrades starred -> custom+starred.
func (s *Store) PatchRepo(id int64, patch RepoPatchInput) (domain.TrackedRepo, error) {
	cur, err := s.GetTrackedRepo(id)
	if err != nil {
		return domain.TrackedRepo{}, err
	}

	if patch.GroupID != nil {
		gid := strings.TrimSpace(*patch.GroupID)
		var gExists int
		if err := s.db.QueryRow(`SELECT COUNT(*) FROM groups WHERE id = ?`, gid).Scan(&gExists); err != nil {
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
	if patch.UpdateCmd != nil {
		cur.UpdateCmd = strings.TrimSpace(*patch.UpdateCmd)
	}
	if patch.Note != nil {
		cur.Note = strings.TrimSpace(*patch.Note)
	}

	newOrigin := cur.Origin
	if newOrigin == domain.OriginStarred {
		newOrigin = domain.OriginCustomStarred
	}

	if _, err := s.db.Exec(`
		UPDATE tracked_repos
		SET group_id = ?, priority = ?, origin = ?, track_mode = ?,
			include_prereleases = ?, branch_override = ?, update_cmd = ?, note = ?
		WHERE id = ?
	`, cur.GroupID, int(cur.Priority), string(newOrigin), string(cur.TrackMode),
		boolToInt(cur.IncludePrereleases), cur.BranchOverride, cur.UpdateCmd, cur.Note, id); err != nil {
		return domain.TrackedRepo{}, err
	}
	return s.GetTrackedRepo(id)
}

// DeleteRepo removes a Tracked Repo by ID.
func (s *Store) DeleteRepo(id int64) error {
	res, err := s.db.Exec(`DELETE FROM tracked_repos WHERE id = ?`, id)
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

// ImportConfigYAML parses a config.yaml payload and idempotently upserts groups, settings, custom repos, and exclusions.
func (s *Store) ImportConfigYAML(raw []byte, now time.Time) error {
	var cfg domain.ConfigYAML
	if err := yaml.Unmarshal(raw, &cfg); err != nil {
		return fmt.Errorf("%w: invalid yaml: %v", ErrConflict, err)
	}

	for _, g := range cfg.Groups {
		if err := s.UpsertGroup(domain.Group{
			ID:          g.ID,
			Name:        g.Name,
			Order:       g.Order,
			Color:       g.Color,
			Description: g.Description,
		}); err != nil {
			return err
		}
	}

	curSettings, err := s.getSettingsExact()
	if err != nil {
		return err
	}
	if cfg.ScheduleHours > 0 {
		mins := int(math.Round(cfg.ScheduleHours * 60))
		if mins < domain.MinSyncIntervalMinutes {
			mins = domain.MinSyncIntervalMinutes
		}
		curSettings.SyncIntervalMinutes = mins
	}
	if cfg.Stars.DefaultGroup != "" {
		curSettings.StarsDefaultGroup = cfg.Stars.DefaultGroup
	}
	if cfg.Stars.DefaultPriority >= 1 && cfg.Stars.DefaultPriority <= 3 {
		curSettings.StarsDefaultPrio = cfg.Stars.DefaultPriority
	}
	curSettings.StarsEnabled = cfg.Stars.Enabled
	curSettings.ExcludePrivate = cfg.Stars.ExcludePrivate
	if _, err := s.UpdateSettings(curSettings); err != nil {
		return err
	}

	for _, ex := range cfg.Stars.ExcludeRepos {
		if strings.TrimSpace(ex) == "" {
			continue
		}
		if err := s.AddExcludedRepo(ex, "imported from config.yaml", now); err != nil {
			return err
		}
	}

	for _, r := range cfg.Repos {
		if _, err := s.UpsertCustomRepo(CreateRepoInput{
			FullName:           r.Repo,
			GroupID:            r.Group,
			Priority:           r.Priority,
			TrackMode:          r.TrackMode,
			IncludePrereleases: r.IncludePrereleases,
			BranchOverride:     r.Branch,
			UpdateCmd:          r.UpdateCmd,
			Note:               r.Note,
		}); err != nil {
			return err
		}
	}

	return nil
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

	cfgRepos := make([]domain.ConfigRepoYAML, len(repos))
	for i, r := range repos {
		cfgRepos[i] = domain.ConfigRepoYAML{
			Repo:               r.FullName,
			Group:              r.GroupID,
			Priority:           r.Priority,
			TrackMode:          r.TrackMode,
			IncludePrereleases: r.IncludePrereleases,
			Branch:             r.BranchOverride,
			UpdateCmd:          r.UpdateCmd,
			Note:               r.Note,
		}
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
	}

	return yaml.Marshal(out)
}
