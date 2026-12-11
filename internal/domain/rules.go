package domain

import (
	"fmt"
	"net/url"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"
)

const (
	// StaleReleaseThreshold defines when Default Branch Activity marks a Release/Tag stale.
	StaleReleaseThreshold = 14 * 24 * time.Hour

	// BootstrapUnreadWindow marks updates older than 7 days as already seen on initial import.
	BootstrapUnreadWindow = 7 * 24 * time.Hour

	// DefaultSummaryMaxRunes limits concise plain-text release summaries.
	DefaultSummaryMaxRunes = 450

	// MinSyncIntervalMinutes prevents aggressive polling.
	MinSyncIntervalMinutes = 30

	// MaxRepoUpdates limits how many historical Updates are retained per Tracked Repo.
	MaxRepoUpdates = 5

	// MaxNotificationDeliveries limits how many Notification Delivery rows are kept per channel.
	MaxNotificationDeliveries = 50

	// AutoDigestThreshold collapses an Instant Notification Channel batch into a Digest when exceeded.
	AutoDigestThreshold = 5

	// TelegramMaxMessageRunes is Telegram Bot API's per-message length limit.
	TelegramMaxMessageRunes = 4096
)

var (
	reMarkdownImage = regexp.MustCompile(`!\[[^\]]*\]\([^)]*\)`)
	reMarkdownLink  = regexp.MustCompile(`\[([^\]]+)\]\([^)]*\)`)
	reHTMLTag       = regexp.MustCompile(`<[^>]+>`)
	reHeading       = regexp.MustCompile(`(?m)^#{1,6}\s+`)
	reBullet        = regexp.MustCompile(`(?m)^\s*([-*+]|\d+\.)\s+`)
	reBlockquote    = regexp.MustCompile(`(?m)^>\s?`)
	reCodeFence     = regexp.MustCompile("(?s)```.*?```")
	reInlineCode    = regexp.MustCompile("`([^`]*)`")
	reWhitespace    = regexp.MustCompile(`\s+`)
)

func releaseToUpdate(r FetchedRelease) Update {
	ts := r.PublishedAt
	if ts.IsZero() {
		ts = r.CreatedAt
	}
	title := strings.TrimSpace(r.Name)
	if title == "" {
		title = r.TagName
	}
	return Update{
		Kind:         KindRelease,
		Label:        r.TagName,
		Title:        title,
		Summary:      SummarizeMarkdown(r.Body, DefaultSummaryMaxRunes),
		Body:         r.Body,
		PublishedAt:  ts.UTC(),
		URL:          r.URL,
		IsPrerelease: r.IsPrerelease,
	}
}

func tagToUpdate(t FetchedTag) Update {
	title := FirstLine(t.Message)
	if title == "" {
		title = t.Name
	}
	return Update{
		Kind:        KindTag,
		Label:       t.Name,
		Title:       title,
		PublishedAt: t.CommittedAt.UTC(),
		URL:         t.URL,
	}
}

// ResolveTrackMode selects the Latest Update for a repo according to its Track Mode and pre-release policy.
func ResolveTrackMode(mode TrackMode, includePrereleases bool, releases []FetchedRelease, tags []FetchedTag, commit *FetchedCommit) *Update {
	if mode == "" {
		mode = TrackAuto
	}

	pickRelease := func() *Update {
		for _, r := range releases {
			if r.IsDraft || (r.IsPrerelease && !includePrereleases) {
				continue
			}
			u := releaseToUpdate(r)
			return &u
		}
		return nil
	}

	pickTag := func() *Update {
		if len(tags) == 0 {
			return nil
		}
		u := tagToUpdate(tags[0])
		return &u
	}

	pickCommit := func() *Update {
		if commit == nil || commit.ShortSHA == "" {
			return nil
		}
		return &Update{
			Kind:        KindCommit,
			Label:       commit.ShortSHA,
			Title:       FirstLine(commit.Message),
			PublishedAt: commit.CommittedAt.UTC(),
			URL:         commit.URL,
		}
	}

	switch mode {
	case TrackRelease:
		return pickRelease()
	case TrackTag:
		return pickTag()
	case TrackCommit:
		return pickCommit()
	case TrackAuto:
		if u := pickRelease(); u != nil {
			return u
		}
		if u := pickTag(); u != nil {
			return u
		}
		return pickCommit()
	default:
		return nil
	}
}

// CollectHistoryUpdates converts qualifying releases and tags into historical Updates (newest first).
func CollectHistoryUpdates(mode TrackMode, includePrereleases bool, releases []FetchedRelease, tags []FetchedTag, latest *Update, limit int) []Update {
	if limit <= 0 {
		limit = MaxRepoUpdates
	}
	seen := make(map[string]struct{})
	out := make([]Update, 0, limit)

	if latest != nil && latest.Label != "" {
		seen[string(latest.Kind)+":"+latest.Label] = struct{}{}
		out = append(out, *latest)
	}

	hasQualifyingReleases := false
	if mode == TrackAuto || mode == TrackRelease {
		for _, r := range releases {
			if r.IsDraft || (r.IsPrerelease && !includePrereleases) {
				continue
			}
			hasQualifyingReleases = true
			if len(out) >= limit {
				break
			}
			key := string(KindRelease) + ":" + r.TagName
			if _, ok := seen[key]; ok {
				continue
			}
			seen[key] = struct{}{}
			out = append(out, releaseToUpdate(r))
		}
	}

	if mode == TrackTag || (mode == TrackAuto && !hasQualifyingReleases) {
		for _, t := range tags {
			if len(out) >= limit {
				break
			}
			key := string(KindTag) + ":" + t.Name
			if _, ok := seen[key]; ok {
				continue
			}
			seen[key] = struct{}{}
			out = append(out, tagToUpdate(t))
		}
	}

	return out
}

// IsStaleRelease returns true when Default Branch Activity is at least 14 days newer than a release/tag Latest Update.
func IsStaleRelease(latest *Update, branchCommit *DefaultBranchActivity) bool {
	if latest == nil || branchCommit == nil {
		return false
	}
	if latest.Kind != KindRelease && latest.Kind != KindTag {
		return false
	}
	if latest.PublishedAt.IsZero() || branchCommit.CommittedAt.IsZero() {
		return false
	}
	return branchCommit.CommittedAt.Sub(latest.PublishedAt) >= StaleReleaseThreshold
}

// BootstrapSeenLabel determines the initial Seen Marker on first import using the 7-day bootstrap window.
func BootstrapSeenLabel(latest *Update, now time.Time) string {
	if latest == nil || latest.Label == "" {
		return ""
	}
	if latest.PublishedAt.IsZero() {
		return ""
	}
	if now.Sub(latest.PublishedAt) <= BootstrapUnreadWindow {
		return ""
	}
	return latest.Label
}

// IsUnread returns true iff Latest Update exists and its label differs from the Seen Marker.
func IsUnread(latest *Update, seenLabel string) bool {
	if latest == nil || latest.Label == "" {
		return false
	}
	return latest.Label != seenLabel
}

// SummarizeMarkdown converts Markdown release notes into a concise plain-text summary.
func SummarizeMarkdown(md string, maxRunes int) string {
	if maxRunes <= 0 {
		maxRunes = DefaultSummaryMaxRunes
	}
	s := strings.TrimSpace(md)
	if s == "" {
		return ""
	}
	s = reCodeFence.ReplaceAllString(s, " ")
	s = reMarkdownImage.ReplaceAllString(s, " ")
	s = reMarkdownLink.ReplaceAllString(s, "$1")
	s = reHTMLTag.ReplaceAllString(s, " ")
	s = reHeading.ReplaceAllString(s, "")
	s = reBullet.ReplaceAllString(s, "• ")
	s = reBlockquote.ReplaceAllString(s, "")
	s = reInlineCode.ReplaceAllString(s, "$1")
	s = strings.NewReplacer("**", "", "__", "", "*", "", "_", "", "~~", "").Replace(s)
	s = reWhitespace.ReplaceAllString(s, " ")
	s = strings.TrimSpace(s)

	if utf8.RuneCountInString(s) <= maxRunes {
		return s
	}
	runes := []rune(s)
	cut := maxRunes
	// Backtrack slightly to avoid splitting mid-word when possible.
	for i := maxRunes; i > maxRunes-40 && i > 0; i-- {
		if runes[i] == ' ' {
			cut = i
			break
		}
	}
	return strings.TrimSpace(string(runes[:cut])) + "…"
}

// NormalizeTopics trims, lowercases, and deduplicates repository topic slugs in stable order.
func NormalizeTopics(raw []string) []string {
	if len(raw) == 0 {
		return nil
	}
	seen := make(map[string]struct{}, len(raw))
	out := make([]string, 0, len(raw))
	for _, t := range raw {
		tok := strings.ToLower(strings.TrimSpace(t))
		if tok == "" {
			continue
		}
		if _, dup := seen[tok]; dup {
			continue
		}
		seen[tok] = struct{}{}
		out = append(out, tok)
	}
	return out
}

// FirstLine returns the trimmed first non-empty line of a multi-line message.
func FirstLine(msg string) string {
	for _, line := range strings.Split(msg, "\n") {
		trimmed := strings.TrimSpace(line)
		if trimmed != "" {
			return trimmed
		}
	}
	return ""
}

// InferErrorKind classifies a raw Sync Error message into a canonical ErrorKind.
func InferErrorKind(errMsg string) ErrorKind {
	lower := strings.ToLower(strings.TrimSpace(errMsg))
	if lower == "" {
		return ErrorKindNone
	}
	if strings.Contains(lower, "404") ||
		strings.Contains(lower, "not found") ||
		strings.Contains(lower, "could not resolve to a repository") {
		return ErrorKindNotFound
	}
	return ErrorKindFetchError
}

func isValidHomepageHost(host string) bool {
	if host == "" || strings.HasPrefix(host, ".") || strings.HasSuffix(host, ".") || strings.Contains(host, "..") {
		return false
	}
	return strings.EqualFold(host, "localhost") || strings.Contains(host, ".")
}

// NormalizeHomepageURL trims and validates a repository homepage URL, prepending https:// to bare domains
// and rejecting non-HTTP(S) schemes or malformed values.
func NormalizeHomepageURL(raw string) (string, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return "", nil
	}
	if strings.ContainsAny(trimmed, " \t\r\n") {
		return "", fmt.Errorf("homepage URL must not contain whitespace")
	}
	lower := strings.ToLower(trimmed)
	candidate := trimmed
	if !strings.HasPrefix(lower, "https://") && !strings.HasPrefix(lower, "http://") {
		beforeSlash := lower
		if idx := strings.IndexAny(beforeSlash, "/?#"); idx != -1 {
			beforeSlash = beforeSlash[:idx]
		}
		if scheme, _, hasColon := strings.Cut(lower, ":"); hasColon && !strings.Contains(scheme, "/") && !strings.Contains(scheme, ".") && scheme != "localhost" {
			return "", fmt.Errorf("homepage URL must use http:// or https://")
		}
		if !strings.Contains(beforeSlash, ".") && beforeSlash != "localhost" && !strings.HasPrefix(beforeSlash, "localhost:") {
			return "", fmt.Errorf("invalid homepage URL %q", raw)
		}
		candidate = "https://" + trimmed
	}
	parsed, err := url.Parse(candidate)
	if err != nil {
		return "", fmt.Errorf("invalid homepage URL: %w", err)
	}
	if parsed.Scheme != "http" && parsed.Scheme != "https" {
		return "", fmt.Errorf("homepage URL must use http:// or https://")
	}
	if parsed.User != nil {
		return "", fmt.Errorf("invalid homepage URL userinfo")
	}
	host := parsed.Hostname()
	if !isValidHomepageHost(host) {
		return "", fmt.Errorf("invalid homepage URL host %q", host)
	}
	return parsed.String(), nil
}
