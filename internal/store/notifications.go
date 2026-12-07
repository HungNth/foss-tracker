package store

import (
	"bytes"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"

	"github.com/HungNth/foss-tracker/internal/domain"
	"github.com/HungNth/foss-tracker/internal/notify"
)

// HasNonNullJSON reports whether raw contains a JSON payload other than empty or literal null.
func HasNonNullJSON(raw json.RawMessage) bool {
	trimmed := bytes.TrimSpace(raw)
	return len(trimmed) > 0 && !bytes.Equal(trimmed, []byte("null"))
}
type deliverySummary struct {
	status    string
	createdAt time.Time
	errMsg    string
}

func scanNotificationChannel(scanner interface{ Scan(...any) error }) (domain.NotificationChannel, error) {
	var ch domain.NotificationChannel
	var provider, cfgJSON, dMode, sMode, gJSON, pJSON, rJSON, cAt, uAt string
	var enabled int
	if err := scanner.Scan(
		&ch.ID, &ch.Name, &provider, &enabled, &cfgJSON,
		&dMode, &sMode, &gJSON, &pJSON, &rJSON, &cAt, &uAt,
	); err != nil {
		return domain.NotificationChannel{}, err
	}
	ch.Provider = domain.NotificationProvider(provider)
	ch.Enabled = enabled == 1
	ch.ConfigJSON = json.RawMessage(cfgJSON)
	ch.DeliveryMode = domain.NotificationDeliveryMode(dMode)
	ch.ScopeMode = domain.NotificationScopeMode(sMode)
	ch.CreatedAt = parseTime(cAt)
	ch.UpdatedAt = parseTime(uAt)

	_ = json.Unmarshal([]byte(gJSON), &ch.RuleGroups)
	_ = json.Unmarshal([]byte(pJSON), &ch.RulePriorities)
	_ = json.Unmarshal([]byte(rJSON), &ch.RuleRepoIDs)
	if ch.RuleGroups == nil {
		ch.RuleGroups = []string{}
	}
	if ch.RulePriorities == nil {
		ch.RulePriorities = []domain.Priority{}
	}
	if ch.RuleRepoIDs == nil {
		ch.RuleRepoIDs = []int64{}
	}
	return ch, nil
}

// ListNotificationRepoOptions returns minimal Tracked Repo projections ordered by full_name for Notification Rules.
func (s *Store) ListNotificationRepoOptions() ([]domain.NotificationRepoOption, error) {
	rows, err := s.db.Query(`
		SELECT id, full_name, kind, group_id, priority, archived, notifications_muted
		FROM tracked_repos
		ORDER BY LOWER(full_name) ASC, id ASC
	`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var out []domain.NotificationRepoOption
	for rows.Next() {
		var opt domain.NotificationRepoOption
		var kind string
		var archived, muted int
		if err := rows.Scan(&opt.ID, &opt.FullName, &kind, &opt.GroupID, &opt.Priority, &archived, &muted); err != nil {
			return nil, err
		}
		opt.Kind = domain.ItemKind(kind)
		opt.Archived = archived == 1
		opt.NotificationsMuted = muted == 1
		out = append(out, opt)
	}
	if out == nil {
		out = []domain.NotificationRepoOption{}
	}
	return out, rows.Err()
}

// ListNotificationChannels returns all persisted Notification Channels ordered by ID ascending.
func (s *Store) ListNotificationChannels() ([]domain.NotificationChannel, error) {
	rows, err := s.db.Query(`
		SELECT id, name, provider, enabled, config_json, delivery_mode, scope_mode,
		       rule_groups_json, rule_priorities_json, rule_repo_ids_json, created_at, updated_at
		FROM notification_channels
		ORDER BY id ASC
	`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var out []domain.NotificationChannel
	for rows.Next() {
		ch, err := scanNotificationChannel(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, ch)
	}
	if out == nil {
		out = []domain.NotificationChannel{}
	}
	return out, rows.Err()
}

// GetNotificationChannel fetches a single Notification Channel by ID.
func (s *Store) GetNotificationChannel(id int64) (domain.NotificationChannel, error) {
	row := s.db.QueryRow(`
		SELECT id, name, provider, enabled, config_json, delivery_mode, scope_mode,
		       rule_groups_json, rule_priorities_json, rule_repo_ids_json, created_at, updated_at
		FROM notification_channels
		WHERE id = ?
	`, id)
	ch, err := scanNotificationChannel(row)
	if errors.Is(err, sql.ErrNoRows) {
		return domain.NotificationChannel{}, ErrNotFound
	}
	return ch, err
}

// ListNotificationChannelViews returns secret-masked channel views enriched with match counts and latest delivery.
func (s *Store) ListNotificationChannelViews(reg *notify.Registry) ([]domain.NotificationChannelView, error) {
	channels, err := s.ListNotificationChannels()
	if err != nil {
		return nil, err
	}
	repos, err := s.ListAllTrackedRepos()
	if err != nil {
		return nil, err
	}
	latestMap, err := s.latestDeliveriesByChannel()
	if err != nil {
		return nil, err
	}

	out := make([]domain.NotificationChannelView, 0, len(channels))
	for _, ch := range channels {
		out = append(out, buildChannelView(ch, reg, repos, latestMap[ch.ID]))
	}
	return out, nil
}

// GetNotificationChannelView returns one secret-masked channel view by ID.
func (s *Store) GetNotificationChannelView(id int64, reg *notify.Registry) (domain.NotificationChannelView, error) {
	ch, err := s.GetNotificationChannel(id)
	if err != nil {
		return domain.NotificationChannelView{}, err
	}
	repos, err := s.ListAllTrackedRepos()
	if err != nil {
		return domain.NotificationChannelView{}, err
	}
	latestMap, err := s.latestDeliveriesByChannel()
	if err != nil {
		return domain.NotificationChannelView{}, err
	}
	return buildChannelView(ch, reg, repos, latestMap[ch.ID]), nil
}

func buildChannelView(ch domain.NotificationChannel, reg *notify.Registry, repos []domain.TrackedRepo, latest *deliverySummary) domain.NotificationChannelView {
	var maskedCfg any
	if n, ok := reg.Get(ch.Provider); ok {
		maskedCfg = n.MaskConfig(ch.ConfigJSON)
	}
	matched := 0
	for _, r := range repos {
		if domain.ChannelRuleMatchesRepo(ch, r) {
			matched++
		}
	}
	view := domain.NotificationChannelView{
		ID:               ch.ID,
		Name:             ch.Name,
		Provider:         ch.Provider,
		Enabled:          ch.Enabled,
		Config:           maskedCfg,
		DeliveryMode:     ch.DeliveryMode,
		ScopeMode:        ch.ScopeMode,
		RuleGroups:       ch.RuleGroups,
		RulePriorities:   ch.RulePriorities,
		RuleRepoIDs:      ch.RuleRepoIDs,
		MatchedRepoCount: matched,
		CreatedAt:        ch.CreatedAt,
		UpdatedAt:        ch.UpdatedAt,
	}
	if latest != nil {
		view.LastStatus = latest.status
		ts := latest.createdAt
		view.LastSentAt = &ts
		view.LastError = latest.errMsg
	}
	return view
}

// CreateNotificationChannel validates and inserts a new Notification Channel.
func (s *Store) CreateNotificationChannel(in domain.NotificationChannelInput, reg *notify.Registry, now time.Time) (domain.NotificationChannelView, error) {
	name := strings.TrimSpace(in.Name)
	if name == "" {
		return domain.NotificationChannelView{}, fmt.Errorf("%w: channel name is required", ErrConflict)
	}
	n, ok := reg.Get(in.Provider)
	if !ok {
		return domain.NotificationChannelView{}, fmt.Errorf("%w: unsupported provider %q", ErrConflict, in.Provider)
	}
	dMode, err := normalizeDeliveryMode(in.DeliveryMode)
	if err != nil {
		return domain.NotificationChannelView{}, err
	}
	sMode, err := normalizeScopeMode(in.ScopeMode)
	if err != nil {
		return domain.NotificationChannelView{}, err
	}
	if err := n.ValidateConfig(in.Config); err != nil {
		return domain.NotificationChannelView{}, fmt.Errorf("%w: %v", ErrConflict, err)
	}
	enabled := true
	if in.Enabled != nil {
		enabled = *in.Enabled
	}
	groups := uniqStrings(in.RuleGroups)
	prios, err := normalizePriorities(in.RulePriorities)
	if err != nil {
		return domain.NotificationChannelView{}, err
	}
	repoIDs := uniqInt64s(in.RuleRepoIDs)

	gJSON, _ := json.Marshal(groups)
	pJSON, _ := json.Marshal(prios)
	rJSON, _ := json.Marshal(repoIDs)
	ts := formatTime(now)

	res, err := s.db.Exec(`
		INSERT INTO notification_channels (
			name, provider, enabled, config_json, delivery_mode, scope_mode,
			rule_groups_json, rule_priorities_json, rule_repo_ids_json, created_at, updated_at
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
	`, name, string(in.Provider), boolToInt(enabled), string(in.Config), string(dMode), string(sMode),
		string(gJSON), string(pJSON), string(rJSON), ts, ts)
	if err != nil {
		return domain.NotificationChannelView{}, err
	}
	id, err := res.LastInsertId()
	if err != nil {
		return domain.NotificationChannelView{}, err
	}
	return s.GetNotificationChannelView(id, reg)
}

// UpdateNotificationChannel validates and applies partial updates to an existing Notification Channel.
func (s *Store) UpdateNotificationChannel(id int64, patch domain.NotificationChannelPatch, reg *notify.Registry, now time.Time) (domain.NotificationChannelView, error) {
	cur, err := s.GetNotificationChannel(id)
	if err != nil {
		return domain.NotificationChannelView{}, err
	}
	n, ok := reg.Get(cur.Provider)
	if !ok {
		return domain.NotificationChannelView{}, fmt.Errorf("%w: unsupported provider %q", ErrConflict, cur.Provider)
	}

	if patch.Name != nil {
		trimmed := strings.TrimSpace(*patch.Name)
		if trimmed == "" {
			return domain.NotificationChannelView{}, fmt.Errorf("%w: channel name cannot be empty", ErrConflict)
		}
		cur.Name = trimmed
	}
	if patch.Enabled != nil {
		cur.Enabled = *patch.Enabled
	}
	if patch.DeliveryMode != nil {
		dMode, err := normalizeDeliveryMode(*patch.DeliveryMode)
		if err != nil {
			return domain.NotificationChannelView{}, err
		}
		cur.DeliveryMode = dMode
	}
	if patch.ScopeMode != nil {
		sMode, err := normalizeScopeMode(*patch.ScopeMode)
		if err != nil {
			return domain.NotificationChannelView{}, err
		}
		cur.ScopeMode = sMode
	}
	if patch.RuleGroups != nil {
		cur.RuleGroups = uniqStrings(*patch.RuleGroups)
	}
	if patch.RulePriorities != nil {
		prios, err := normalizePriorities(*patch.RulePriorities)
		if err != nil {
			return domain.NotificationChannelView{}, err
		}
		cur.RulePriorities = prios
	}
	if patch.RuleRepoIDs != nil {
		cur.RuleRepoIDs = uniqInt64s(*patch.RuleRepoIDs)
	}
	if HasNonNullJSON(patch.Config) {
		merged, err := n.MergeConfig(cur.ConfigJSON, patch.Config)
		if err != nil {
			return domain.NotificationChannelView{}, fmt.Errorf("%w: %v", ErrConflict, err)
		}
		if err := n.ValidateConfig(merged); err != nil {
			return domain.NotificationChannelView{}, fmt.Errorf("%w: %v", ErrConflict, err)
		}
		cur.ConfigJSON = merged
	}

	gJSON, _ := json.Marshal(cur.RuleGroups)
	pJSON, _ := json.Marshal(cur.RulePriorities)
	rJSON, _ := json.Marshal(cur.RuleRepoIDs)

	if _, err := s.db.Exec(`
		UPDATE notification_channels
		SET name = ?, enabled = ?, config_json = ?, delivery_mode = ?, scope_mode = ?,
		    rule_groups_json = ?, rule_priorities_json = ?, rule_repo_ids_json = ?, updated_at = ?
		WHERE id = ?
	`, cur.Name, boolToInt(cur.Enabled), string(cur.ConfigJSON), string(cur.DeliveryMode), string(cur.ScopeMode),
		string(gJSON), string(pJSON), string(rJSON), formatTime(now), cur.ID); err != nil {
		return domain.NotificationChannelView{}, err
	}
	return s.GetNotificationChannelView(cur.ID, reg)
}

// deleteTrackedRepoTx cleans up notification pin references and deletes a Tracked Repo row in one tx.
func deleteTrackedRepoTx(tx *sql.Tx, repoID int64) (int64, error) {
	if err := removeRepoFromNotificationRulesTx(tx, repoID); err != nil {
		return 0, err
	}
	res, err := tx.Exec(`DELETE FROM tracked_repos WHERE id = ?`, repoID)
	if err != nil {
		return 0, err
	}
	return res.RowsAffected()
}

// DeleteNotificationChannel removes a Notification Channel and cascades its deliveries and sent keys.
func (s *Store) DeleteNotificationChannel(id int64) error {
	res, err := s.db.Exec(`DELETE FROM notification_channels WHERE id = ?`, id)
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

// RecordNotificationDelivery appends a delivery record and prunes channel history to MaxNotificationDeliveries.
func (s *Store) RecordNotificationDelivery(d domain.NotificationDelivery) error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	if _, err := tx.Exec(`
		INSERT INTO notification_deliveries (
			channel_id, repo_id, repo_full_name, update_kind, update_label,
			delivery_kind, status, error_message, created_at
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
	`, d.ChannelID, d.RepoID, d.RepoFullName, d.UpdateKind, d.UpdateLabel,
		string(d.DeliveryKind), string(d.Status), d.ErrorMessage, formatTime(d.CreatedAt)); err != nil {
		return err
	}

	if _, err := tx.Exec(`
		DELETE FROM notification_deliveries
		WHERE channel_id = ?
		  AND id NOT IN (
			SELECT id FROM notification_deliveries
			WHERE channel_id = ?
			ORDER BY created_at DESC, id DESC
			LIMIT ?
		  )
	`, d.ChannelID, d.ChannelID, domain.MaxNotificationDeliveries); err != nil {
		return err
	}

	return tx.Commit()
}

// ListNotificationDeliveries returns up to MaxNotificationDeliveries recent entries newest first.
func (s *Store) ListNotificationDeliveries(channelID int64) ([]domain.NotificationDelivery, error) {
	var exists int
	if err := s.db.QueryRow(`SELECT COUNT(*) FROM notification_channels WHERE id = ?`, channelID).Scan(&exists); err != nil {
		return nil, err
	}
	if exists == 0 {
		return nil, ErrNotFound
	}

	rows, err := s.db.Query(`
		SELECT id, channel_id, repo_id, repo_full_name, update_kind, update_label,
		       delivery_kind, status, error_message, created_at
		FROM notification_deliveries
		WHERE channel_id = ?
		ORDER BY created_at DESC, id DESC
		LIMIT ?
	`, channelID, domain.MaxNotificationDeliveries)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var out []domain.NotificationDelivery
	for rows.Next() {
		var d domain.NotificationDelivery
		var repoID sql.NullInt64
		var dKind, status, createdAt string
		if err := rows.Scan(
			&d.ID, &d.ChannelID, &repoID, &d.RepoFullName, &d.UpdateKind, &d.UpdateLabel,
			&dKind, &status, &d.ErrorMessage, &createdAt,
		); err != nil {
			return nil, err
		}
		if repoID.Valid {
			v := repoID.Int64
			d.RepoID = &v
		}
		d.DeliveryKind = domain.NotificationDeliveryKind(dKind)
		d.Status = domain.NotificationDeliveryStatus(status)
		d.CreatedAt = parseTime(createdAt)
		out = append(out, d)
	}
	if out == nil {
		out = []domain.NotificationDelivery{}
	}
	return out, rows.Err()
}

// GetNotificationsSummary computes channel totals and how many enabled channels are currently failing.
func (s *Store) GetNotificationsSummary() (domain.NotificationsSummary, error) {
	var sum domain.NotificationsSummary
	if err := s.db.QueryRow(`
		SELECT
			COUNT(*),
			COALESCE(SUM(CASE WHEN enabled = 1 THEN 1 ELSE 0 END), 0)
		FROM notification_channels
	`).Scan(&sum.TotalChannels, &sum.EnabledChannels); err != nil {
		return sum, err
	}

	latest, err := s.latestDeliveriesByChannel()
	if err != nil {
		return sum, err
	}
	rows, err := s.db.Query(`SELECT id FROM notification_channels WHERE enabled = 1`)
	if err != nil {
		return sum, err
	}
	defer rows.Close()
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			return sum, err
		}
		if d := latest[id]; d != nil && d.status == string(domain.DeliveryStatusFailed) {
			sum.FailingChannels++
		}
	}
	return sum, rows.Err()
}

func (s *Store) latestDeliveriesByChannel() (map[int64]*deliverySummary, error) {
	rows, err := s.db.Query(`
		SELECT channel_id, status, error_message, created_at
		FROM (
			SELECT channel_id, status, error_message, created_at,
			       ROW_NUMBER() OVER (PARTITION BY channel_id ORDER BY created_at DESC, id DESC) AS rn
			FROM notification_deliveries
		)
		WHERE rn = 1
	`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := make(map[int64]*deliverySummary)
	for rows.Next() {
		var chID int64
		var status, errMsg, createdAt string
		if err := rows.Scan(&chID, &status, &errMsg, &createdAt); err != nil {
			return nil, err
		}
		out[chID] = &deliverySummary{
			status:    status,
			createdAt: parseTime(createdAt),
			errMsg:    errMsg,
		}
	}
	return out, rows.Err()
}

// IsNotificationSent checks deduplication history for a given channel and Update snapshot.
func (s *Store) IsNotificationSent(channelID, repoID int64, kind domain.UpdateKind, label string) (bool, error) {
	var count int
	err := s.db.QueryRow(`
		SELECT COUNT(*) FROM notification_sent_keys
		WHERE channel_id = ? AND repo_id = ? AND update_kind = ? AND update_label = ?
	`, channelID, repoID, string(kind), label).Scan(&count)
	return count > 0, err
}

// MarkNotificationsSent records deduplication keys for successfully delivered updates.
func (s *Store) MarkNotificationsSent(channelID int64, updates []domain.UpdateNotice, sentAt time.Time) error {
	if len(updates) == 0 {
		return nil
	}
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	ts := formatTime(sentAt)
	for _, ev := range updates {
		if ev.Repo.ID <= 0 || ev.Update.Label == "" {
			continue
		}
		if _, err := tx.Exec(`
			INSERT OR IGNORE INTO notification_sent_keys (channel_id, repo_id, update_kind, update_label, sent_at)
			VALUES (?, ?, ?, ?, ?)
		`, channelID, ev.Repo.ID, string(ev.Update.Kind), ev.Update.Label, ts); err != nil {
			return err
		}
	}
	return tx.Commit()
}

func removeGroupFromNotificationRulesTx(tx *sql.Tx, groupID string) error {
	rows, err := tx.Query(`SELECT id, rule_groups_json FROM notification_channels`)
	if err != nil {
		return err
	}
	type updateRow struct {
		id     int64
		groups []string
	}
	var updates []updateRow
	for rows.Next() {
		var id int64
		var raw string
		if err := rows.Scan(&id, &raw); err != nil {
			_ = rows.Close()
			return err
		}
		var groups []string
		_ = json.Unmarshal([]byte(raw), &groups)
		if !slices.Contains(groups, groupID) {
			continue
		}
		filtered := make([]string, 0, len(groups))
		for _, g := range groups {
			if g != groupID {
				filtered = append(filtered, g)
			}
		}
		updates = append(updates, updateRow{id: id, groups: filtered})
	}
	_ = rows.Close()
	if err := rows.Err(); err != nil {
		return err
	}
	for _, u := range updates {
		b, _ := json.Marshal(u.groups)
		if _, err := tx.Exec(`UPDATE notification_channels SET rule_groups_json = ? WHERE id = ?`, string(b), u.id); err != nil {
			return err
		}
	}
	return nil
}

func removeRepoFromNotificationRulesTx(tx *sql.Tx, repoID int64) error {
	rows, err := tx.Query(`SELECT id, rule_repo_ids_json FROM notification_channels`)
	if err != nil {
		return err
	}
	type updateRow struct {
		id      int64
		repoIDs []int64
	}
	var updates []updateRow
	for rows.Next() {
		var id int64
		var raw string
		if err := rows.Scan(&id, &raw); err != nil {
			_ = rows.Close()
			return err
		}
		var repoIDs []int64
		_ = json.Unmarshal([]byte(raw), &repoIDs)
		if !slices.Contains(repoIDs, repoID) {
			continue
		}
		filtered := make([]int64, 0, len(repoIDs))
		for _, rid := range repoIDs {
			if rid != repoID {
				filtered = append(filtered, rid)
			}
		}
		updates = append(updates, updateRow{id: id, repoIDs: filtered})
	}
	_ = rows.Close()
	if err := rows.Err(); err != nil {
		return err
	}
	for _, u := range updates {
		b, _ := json.Marshal(u.repoIDs)
		if _, err := tx.Exec(`UPDATE notification_channels SET rule_repo_ids_json = ? WHERE id = ?`, string(b), u.id); err != nil {
			return err
		}
	}
	return nil
}

func setRepoChannelPinsTx(tx *sql.Tx, repoID int64, channelIDs []int64, updatedAt time.Time) error {
	cleanIDs := uniqInt64s(channelIDs)
	pinSet := make(map[int64]struct{}, len(cleanIDs))
	for _, cid := range cleanIDs {
		pinSet[cid] = struct{}{}
	}

	rows, err := tx.Query(`SELECT id, rule_repo_ids_json FROM notification_channels`)
	if err != nil {
		return err
	}
	type channelRow struct {
		id      int64
		repoIDs []int64
	}
	var allChannels []channelRow
	existingIDs := make(map[int64]struct{})
	for rows.Next() {
		var cr channelRow
		var raw string
		if err := rows.Scan(&cr.id, &raw); err != nil {
			_ = rows.Close()
			return err
		}
		_ = json.Unmarshal([]byte(raw), &cr.repoIDs)
		allChannels = append(allChannels, cr)
		existingIDs[cr.id] = struct{}{}
	}
	_ = rows.Close()
	if err := rows.Err(); err != nil {
		return err
	}

	for cid := range pinSet {
		if _, ok := existingIDs[cid]; !ok {
			return fmt.Errorf("%w: notification channel %d not found", ErrNotFound, cid)
		}
	}

	ts := formatTime(updatedAt)
	for _, cr := range allChannels {
		_, wantPinned := pinSet[cr.id]
		alreadyPinned := slices.Contains(cr.repoIDs, repoID)
		if wantPinned == alreadyPinned {
			continue
		}
		next := make([]int64, 0, len(cr.repoIDs)+1)
		for _, rid := range cr.repoIDs {
			if rid != repoID {
				next = append(next, rid)
			}
		}
		if wantPinned {
			next = append(next, repoID)
		}
		b, _ := json.Marshal(next)
		if _, err := tx.Exec(`UPDATE notification_channels SET rule_repo_ids_json = ?, updated_at = ? WHERE id = ?`, string(b), ts, cr.id); err != nil {
			return err
		}
	}
	return nil
}

func normalizeDeliveryMode(mode domain.NotificationDeliveryMode) (domain.NotificationDeliveryMode, error) {
	if mode == "" {
		return domain.DeliveryInstant, nil
	}
	switch mode {
	case domain.DeliveryInstant, domain.DeliveryDigest:
		return mode, nil
	default:
		return "", fmt.Errorf("%w: invalid delivery_mode %q", ErrConflict, mode)
	}
}

func normalizeScopeMode(mode domain.NotificationScopeMode) (domain.NotificationScopeMode, error) {
	if mode == "" {
		return domain.ScopeFiltered, nil
	}
	switch mode {
	case domain.ScopeAll, domain.ScopeFiltered:
		return mode, nil
	default:
		return "", fmt.Errorf("%w: invalid scope_mode %q", ErrConflict, mode)
	}
}

func normalizePriorities(in []domain.Priority) ([]domain.Priority, error) {
	out := make([]domain.Priority, 0, len(in))
	seen := make(map[domain.Priority]struct{}, len(in))
	for _, p := range in {
		if p < domain.PriorityHigh || p > domain.PriorityLow {
			return nil, fmt.Errorf("%w: priority must be 1, 2, or 3", ErrConflict)
		}
		if _, dup := seen[p]; dup {
			continue
		}
		seen[p] = struct{}{}
		out = append(out, p)
	}
	return out, nil
}

func uniqStrings(in []string) []string {
	out := make([]string, 0, len(in))
	seen := make(map[string]struct{}, len(in))
	for _, item := range in {
		trimmed := strings.TrimSpace(item)
		if trimmed == "" {
			continue
		}
		if _, dup := seen[trimmed]; dup {
			continue
		}
		seen[trimmed] = struct{}{}
		out = append(out, trimmed)
	}
	return out
}

func uniqInt64s(in []int64) []int64 {
	out := make([]int64, 0, len(in))
	seen := make(map[int64]struct{}, len(in))
	for _, id := range in {
		if id <= 0 {
			continue
		}
		if _, dup := seen[id]; dup {
			continue
		}
		seen[id] = struct{}{}
		out = append(out, id)
	}
	return out
}
