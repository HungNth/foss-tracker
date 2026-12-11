package store

import (
	"database/sql"
	"errors"
	"fmt"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/HungNth/foss-tracker/internal/domain"
)

const (
	defaultQueryLimit = 30
	maxQueryLimit     = 100
	maxBulkItems      = 100
)

// GetTrackedRepoByRef looks up a Tracked Repo either by positive integer ID or owner/name slug.
func (s *Store) GetTrackedRepoByRef(ref string) (domain.TrackedRepo, error) {
	trimmed := strings.TrimSpace(ref)
	if trimmed == "" {
		return domain.TrackedRepo{}, ErrNotFound
	}
	if id, err := strconv.ParseInt(trimmed, 10, 64); err == nil && id > 0 {
		return s.GetTrackedRepo(id)
	}
	repos, err := s.queryRepos(`WHERE r.full_name = ? COLLATE NOCASE`, trimmed)
	if err != nil {
		return domain.TrackedRepo{}, err
	}
	if len(repos) == 0 {
		return domain.TrackedRepo{}, ErrNotFound
	}
	return repos[0], nil
}

// QueryRepos performs paginated search and multi-facet filtering over Tracked Repos with compact projections.
func (s *Store) QueryRepos(filter domain.RepoQueryFilter) (domain.RepoQueryResponse, error) {
	limit := filter.Limit
	if limit <= 0 {
		limit = defaultQueryLimit
	}
	if limit > maxQueryLimit {
		limit = maxQueryLimit
	}
	offset := max(filter.Offset, 0)

	var ftsMatchedIDs map[int64]struct{}
	if q := strings.TrimSpace(filter.Query); q != "" {
		matched, err := s.searchRepoIDs(q)
		if err != nil {
			return domain.RepoQueryResponse{}, err
		}
		ftsMatchedIDs = matched
	}

	allRepos, err := s.queryRepos(`ORDER BY r.id ASC`)
	if err != nil {
		return domain.RepoQueryResponse{}, err
	}

	langFilter := strings.TrimSpace(filter.Language)
	groupFilter := strings.TrimSpace(filter.Group)
	originFilter := strings.TrimSpace(filter.Origin)
	statusFilter := strings.TrimSpace(filter.Status)
	errorKindFilter := strings.TrimSpace(string(filter.ErrorKind))

	matched := make([]domain.TrackedRepo, 0)
	for _, r := range allRepos {
		switch filter.Archived {
		case "true":
			if !r.Archived {
				continue
			}
		case "false":
			if r.Archived {
				continue
			}
		case "all":
			// keep all
		default:
			if r.Archived && r.Origin == domain.OriginStarred {
				continue
			}
		}

		if groupFilter != "" && r.GroupID != groupFilter {
			continue
		}
		if filter.Priority > 0 && int(r.Priority) != filter.Priority {
			continue
		}
		if originFilter != "" && string(r.Origin) != originFilter {
			continue
		}
		if langFilter != "" && !strings.EqualFold(r.Language, langFilter) {
			continue
		}
		if statusFilter != "" && !strings.EqualFold(r.Status, statusFilter) {
			continue
		}
		if errorKindFilter != "" && !strings.EqualFold(string(r.ErrorKind), errorKindFilter) {
			continue
		}
		if filter.Unorganized != nil {
			isUnorg := r.Origin == domain.OriginStarred
			if isUnorg != *filter.Unorganized {
				continue
			}
		}
		if filter.HasNote != nil {
			hasNote := strings.TrimSpace(r.Note) != ""
			if hasNote != *filter.HasNote {
				continue
			}
		}
		if ftsMatchedIDs != nil {
			if _, ok := ftsMatchedIDs[r.ID]; !ok {
				continue
			}
		}
		matched = append(matched, r)
	}

	sortMode := strings.ToLower(strings.TrimSpace(filter.Sort))
	sort.SliceStable(matched, func(i, j int) bool {
		a, b := matched[i], matched[j]
		switch sortMode {
		case "stars":
			return compareReposByStars(a, b, normalizeSortOrder(filter.Order, "desc") == "asc")
		case "updated":
			asc := normalizeSortOrder(filter.Order, "desc") == "asc"
			if less, ok := compareLatestTime(a, b, asc); ok {
				return less
			}
		case "name":
			if normalizeSortOrder(filter.Order, "asc") == "desc" {
				return strings.ToLower(a.FullName) > strings.ToLower(b.FullName)
			}
			return strings.ToLower(a.FullName) < strings.ToLower(b.FullName)
		default: // "priority"
			desc := normalizeSortOrder(filter.Order, "asc") == "desc"
			if a.Priority != b.Priority {
				if desc {
					return a.Priority > b.Priority
				}
				return a.Priority < b.Priority
			}
			if less, ok := compareLatestTime(a, b, false); ok {
				return less
			}
		}
		return strings.ToLower(a.FullName) < strings.ToLower(b.FullName)
	})

	total := len(matched)
	end := min(offset+limit, total)
	if offset > total {
		offset = total
		end = total
	}
	page := matched[offset:end]
	compact := make([]domain.CompactRepo, len(page))
	for i, r := range page {
		c := domain.CompactRepo{
			ID:           r.ID,
			Kind:         r.Kind,
			FullName:     r.FullName,
			Description:  r.Description,
			HTMLURL:      r.HTMLURL,
			HomepageURL:  r.EffectiveHomepageURL(),
			Stars:        r.Stars,
			Language:     r.Language,
			Topics:       r.Topics,
			Archived:     r.Archived,
			IsPrivate:    r.IsPrivate,
			GroupID:      r.GroupID,
			Priority:     r.Priority,
			Origin:       r.Origin,
			TrackMode:    r.TrackMode,
			UpdateCmd:    r.UpdateCmd,
			Note:         r.Note,
			StaleRelease:  r.StaleRelease,
			Unread:        r.Unread,
			Status:        r.Status,
			Error:         r.Error,
			ErrorKind:     r.ErrorKind,
			ErrorSince:    r.ErrorSince,
			LastOKAt:      r.LastOKAt,
			LastFetchedAt: r.LastFetchedAt,
		}
		if r.Latest != nil {
			c.LatestKind = r.Latest.Kind
			c.LatestLabel = r.Latest.Label
			c.LatestSummary = r.Latest.Summary
			if !r.Latest.PublishedAt.IsZero() {
				t := r.Latest.PublishedAt
				c.LatestAt = &t
			}
		}
		compact[i] = c
	}

	return domain.RepoQueryResponse{
		Total:   total,
		Limit:   limit,
		Offset:  offset,
		HasMore: end < total,
		Repos:   compact,
	}, nil
}

// BulkUpdateRepos applies batch curation or exclusions inside one transaction while protecting manual edits by default.
func (s *Store) BulkUpdateRepos(req domain.BulkUpdateRequest, now time.Time) (domain.BulkUpdateResponse, error) {
	if len(req.Items) > maxBulkItems {
		return domain.BulkUpdateResponse{}, fmt.Errorf("%w: bulk request exceeds maximum of %d items", ErrConflict, maxBulkItems)
	}

	resp := domain.BulkUpdateResponse{
		Updated: []string{},
		Skipped: []domain.BulkSkippedItem{},
		Errors:  []domain.BulkErrorItem{},
	}
	if len(req.Items) == 0 {
		return resp, nil
	}

	settings, err := s.getSettingsExact()
	if err != nil {
		return domain.BulkUpdateResponse{}, err
	}

	tx, err := s.db.Begin()
	if err != nil {
		return domain.BulkUpdateResponse{}, err
	}
	defer func() { _ = tx.Rollback() }()

	groupExists := make(map[string]bool)
	gRows, err := tx.Query(`SELECT id FROM groups`)
	if err != nil {
		return domain.BulkUpdateResponse{}, err
	}
	for gRows.Next() {
		var gid string
		if err := gRows.Scan(&gid); err != nil {
			_ = gRows.Close()
			return domain.BulkUpdateResponse{}, err
		}
		groupExists[gid] = true
	}
	_ = gRows.Close()
	if err := gRows.Err(); err != nil {
		return domain.BulkUpdateResponse{}, err
	}

	for _, item := range req.Items {
		label := strings.TrimSpace(item.Repo)
		if label == "" && item.ID > 0 {
			label = fmt.Sprintf("#%d", item.ID)
		}

		var (
			id                 int64
			fullName           string
			groupID            string
			priority           domain.Priority
			origin             string
			trackMode          string
			includePrereleases int
			branchOverride     string
			homepageOverride   string
			updateCmd          string
			note               string
			kind               string
		)
		var qErr error
		if item.ID > 0 {
			qErr = tx.QueryRow(`
				SELECT id, full_name, group_id, priority, origin, track_mode, include_prereleases, branch_override, homepage_override, update_cmd, note, kind
				FROM tracked_repos WHERE id = ?
			`, item.ID).Scan(&id, &fullName, &groupID, &priority, &origin, &trackMode, &includePrereleases, &branchOverride, &homepageOverride, &updateCmd, &note, &kind)
		} else if label != "" {
			qErr = tx.QueryRow(`
				SELECT id, full_name, group_id, priority, origin, track_mode, include_prereleases, branch_override, homepage_override, update_cmd, note, kind
				FROM tracked_repos WHERE full_name = ? COLLATE NOCASE
			`, label).Scan(&id, &fullName, &groupID, &priority, &origin, &trackMode, &includePrereleases, &branchOverride, &homepageOverride, &updateCmd, &note, &kind)
		} else {
			resp.Errors = append(resp.Errors, domain.BulkErrorItem{Repo: label, Error: "id or repo is required"})
			continue
		}

		if errors.Is(qErr, sql.ErrNoRows) {
			resp.Errors = append(resp.Errors, domain.BulkErrorItem{Repo: label, Error: "repository not found"})
			continue
		}
		if qErr != nil {
			return domain.BulkUpdateResponse{}, qErr
		}

		if !req.Overwrite {
			isManuallyCurated := origin != string(domain.OriginStarred) ||
				strings.TrimSpace(note) != "" ||
				strings.TrimSpace(homepageOverride) != "" ||
				(settings.StarsDefaultGroup != "" && groupID != settings.StarsDefaultGroup)
			if isManuallyCurated {
				resp.Skipped = append(resp.Skipped, domain.BulkSkippedItem{
					Repo:   fullName,
					Reason: "already manually curated; pass overwrite=true to update",
				})
				continue
			}
		}

		if item.Exclude {
			reason := strings.TrimSpace(item.ExcludeReason)
			if reason == "" {
				reason = "excluded via bulk curation"
			}
			if _, err := tx.Exec(`
				INSERT INTO excluded_repos (full_name, reason, excluded_at, kind)
				VALUES (?, ?, ?, ?)
				ON CONFLICT(full_name) DO UPDATE SET reason = excluded.reason, excluded_at = excluded.excluded_at, kind = excluded.kind
			`, fullName, reason, formatTime(now), kind); err != nil {
				return domain.BulkUpdateResponse{}, err
			}
			if _, err := deleteTrackedRepoTx(tx, id); err != nil {
				return domain.BulkUpdateResponse{}, err
			}
			resp.Updated = append(resp.Updated, fullName)
			continue
		}

		if item.Group != nil {
			gid := strings.TrimSpace(*item.Group)
			if !groupExists[gid] {
				resp.Errors = append(resp.Errors, domain.BulkErrorItem{Repo: fullName, Error: fmt.Sprintf("group %q not found", gid)})
				continue
			}
			groupID = gid
		}
		if item.Priority != nil {
			if *item.Priority < domain.PriorityHigh || *item.Priority > domain.PriorityLow {
				resp.Errors = append(resp.Errors, domain.BulkErrorItem{Repo: fullName, Error: "priority must be 1, 2, or 3"})
				continue
			}
			priority = *item.Priority
		}
		if kind == string(domain.ItemGist) {
			if (item.TrackMode != nil && *item.TrackMode != domain.TrackCommit) ||
				(item.IncludePrereleases != nil && *item.IncludePrereleases) ||
				(item.BranchOverride != nil && strings.TrimSpace(*item.BranchOverride) != "") {
				resp.Errors = append(resp.Errors, domain.BulkErrorItem{Repo: fullName, Error: "gists only support track_mode commit and have no prereleases or branches"})
				continue
			}
		}
		if item.TrackMode != nil {
			switch *item.TrackMode {
			case domain.TrackAuto, domain.TrackRelease, domain.TrackTag, domain.TrackCommit:
				trackMode = string(*item.TrackMode)
			default:
				resp.Errors = append(resp.Errors, domain.BulkErrorItem{Repo: fullName, Error: fmt.Sprintf("invalid track_mode %q", *item.TrackMode)})
				continue
			}
		}
		if item.IncludePrereleases != nil {
			includePrereleases = boolToInt(*item.IncludePrereleases)
		}
		if item.BranchOverride != nil {
			branchOverride = strings.TrimSpace(*item.BranchOverride)
		}
		if item.HomepageOverride != nil {
			normalized, err := domain.NormalizeHomepageURL(*item.HomepageOverride)
			if err != nil {
				resp.Errors = append(resp.Errors, domain.BulkErrorItem{Repo: fullName, Error: err.Error()})
				continue
			}
			homepageOverride = normalized
		}
		if item.UpdateCmd != nil {
			updateCmd = strings.TrimSpace(*item.UpdateCmd)
		}
		if item.Note != nil {
			note = strings.TrimSpace(*item.Note)
		}

		newOrigin := origin
		if newOrigin == string(domain.OriginStarred) {
			newOrigin = string(domain.OriginCustomStarred)
		}

		if _, err := tx.Exec(`
			UPDATE tracked_repos
			SET group_id = ?, priority = ?, origin = ?, track_mode = ?,
				include_prereleases = ?, branch_override = ?, homepage_override = ?, update_cmd = ?, note = ?
			WHERE id = ?
		`, groupID, int(priority), newOrigin, trackMode, includePrereleases, branchOverride, homepageOverride, updateCmd, note, id); err != nil {
			return domain.BulkUpdateResponse{}, err
		}
		resp.Updated = append(resp.Updated, fullName)
	}

	if err := tx.Commit(); err != nil {
		return domain.BulkUpdateResponse{}, err
	}
	return resp, nil
}

// GetCollectionStats computes aggregate organization, language, topic, and Group statistics.
func (s *Store) GetCollectionStats() (domain.CollectionStats, error) {
	groups, err := s.ListGroups()
	if err != nil {
		return domain.CollectionStats{}, err
	}
	allRepos, err := s.queryRepos(`ORDER BY r.id ASC`)
	if err != nil {
		return domain.CollectionStats{}, err
	}

	stats := domain.CollectionStats{
		TotalRepos:   len(allRepos),
		Groups:       groups,
		TopLanguages: []domain.NamedCount{},
		TopTopics:    []domain.NamedCount{},
	}
	if stats.Groups == nil {
		stats.Groups = []domain.Group{}
	}

	groupIdx := make(map[string]int, len(stats.Groups))
	for i, g := range stats.Groups {
		groupIdx[g.ID] = i
	}
	langCounts := make(map[string]int)
	topicCounts := make(map[string]int)

	for _, r := range allRepos {
		if r.Archived {
			stats.ArchivedRepos++
		}
		if !(r.Archived && r.Origin == domain.OriginStarred) {
			stats.VisibleRepos++
			if r.Unread {
				stats.UnreadTotal++
			}
			if idx, ok := groupIdx[r.GroupID]; ok {
				stats.Groups[idx].TotalCount++
				if r.Unread {
					stats.Groups[idx].UnreadCount++
				}
			}
		}
		if r.Origin == domain.OriginStarred {
			stats.Unorganized++
		} else {
			stats.OrganizedRepos++
		}
		if strings.TrimSpace(r.Note) != "" {
			stats.WithNotes++
		}
		if r.Status == "error" {
			stats.ErrorRepos++
		}
		if strings.TrimSpace(r.Language) != "" {
			langCounts[r.Language]++
		}
		for _, t := range r.Topics {
			topicCounts[t]++
		}
	}

	stats.TopLanguages = topNamedCounts(langCounts, 15)
	stats.TopTopics = topNamedCounts(topicCounts, 25)
	return stats, nil
}

func topNamedCounts(counts map[string]int, limit int) []domain.NamedCount {
	out := make([]domain.NamedCount, 0, len(counts))
	for name, count := range counts {
		out = append(out, domain.NamedCount{Name: name, Count: count})
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].Count != out[j].Count {
			return out[i].Count > out[j].Count
		}
		return strings.ToLower(out[i].Name) < strings.ToLower(out[j].Name)
	})
	if len(out) > limit {
		out = out[:limit]
	}
	return out
}

// GetRepoEvidence returns deterministic local state and up to domain.MaxRepoUpdates (5) cached Updates without hitting GitHub.
func (s *Store) GetRepoEvidence(ref string) (domain.RepoEvidence, error) {
	repo, err := s.GetTrackedRepoByRef(ref)
	if err != nil {
		return domain.RepoEvidence{}, err
	}
	updates, err := s.GetRepoUpdates(repo.ID)
	if err != nil {
		return domain.RepoEvidence{}, err
	}
	if updates == nil {
		updates = []domain.Update{}
	}
	return domain.RepoEvidence{
		Repo:          repo,
		RecentUpdates: updates,
	}, nil
}
