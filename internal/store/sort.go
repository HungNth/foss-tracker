package store

import (
	"strings"

	"github.com/HungNth/foss-tracker/internal/domain"
)

// normalizeSortOrder parses an explicit sort direction or falls back to the natural default.
func normalizeSortOrder(raw, fallback string) string {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "asc":
		return "asc"
	case "desc":
		return "desc"
	default:
		return fallback
	}
}

// compareLatestTime compares Latest Update timestamps, always keeping items with an update ahead of items without one.
func compareLatestTime(a, b domain.TrackedRepo, asc bool) (less bool, decided bool) {
	aHas := a.Latest != nil && !a.Latest.PublishedAt.IsZero()
	bHas := b.Latest != nil && !b.Latest.PublishedAt.IsZero()
	if aHas != bHas {
		return aHas, true
	}
	if !aHas {
		return false, false
	}
	if !a.Latest.PublishedAt.Equal(b.Latest.PublishedAt) {
		if asc {
			return a.Latest.PublishedAt.Before(b.Latest.PublishedAt), true
		}
		return a.Latest.PublishedAt.After(b.Latest.PublishedAt), true
	}
	return false, false
}

// compareReposByStars orders Tracked Repos by Star Count (desc or asc), keeps Tracked Gists last in both directions,
// and breaks ties by newest Latest Update then case-insensitive full_name.
func compareReposByStars(a, b domain.TrackedRepo, asc bool) bool {
	aGist := a.Kind == domain.ItemGist
	bGist := b.Kind == domain.ItemGist
	if aGist != bGist {
		return !aGist
	}
	if !aGist && a.Stars != b.Stars {
		if asc {
			return a.Stars < b.Stars
		}
		return a.Stars > b.Stars
	}
	if less, ok := compareLatestTime(a, b, false); ok {
		return less
	}
	return strings.ToLower(a.FullName) < strings.ToLower(b.FullName)
}
