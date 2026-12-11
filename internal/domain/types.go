package domain

import (
	"strings"
	"time"
)

// RepoOrigin represents the provenance of a Tracked Repo.
type RepoOrigin string

const (
	OriginCustom        RepoOrigin = "custom"
	OriginStarred       RepoOrigin = "starred"
	OriginCustomStarred RepoOrigin = "custom+starred"
)

// ItemKind distinguishes a Tracked Repo from a Tracked Gist.
type ItemKind string

const (
	ItemRepo ItemKind = "repo"
	ItemGist ItemKind = "gist"
)

// GistFile describes one file inside a Tracked Gist.
type GistFile struct {
	Name     string `json:"name"`
	Language string `json:"language,omitempty"`
}

// TrackMode determines which signal counts as a Tracked Repo's Latest Update.
type TrackMode string

const (
	TrackAuto    TrackMode = "auto"
	TrackRelease TrackMode = "release"
	TrackTag     TrackMode = "tag"
	TrackCommit  TrackMode = "commit"
)

// ErrorKind classifies a Sync Error recorded on a Tracked Repo or Tracked Gist.
type ErrorKind string

const (
	ErrorKindNone       ErrorKind = ""
	ErrorKindNotFound   ErrorKind = "not_found"
	ErrorKindFetchError ErrorKind = "fetch_error"
)

// UpdateKind classifies an Update snapshot.
type UpdateKind string

const (
	KindRelease UpdateKind = "release"
	KindTag     UpdateKind = "tag"
	KindCommit  UpdateKind = "commit"
)

// Priority represents urgency tier (1 = P1 High, 2 = P2 Medium, 3 = P3 Low).
type Priority int

const (
	PriorityHigh   Priority = 1
	PriorityMedium Priority = 2
	PriorityLow    Priority = 3
)

// Group organizes Tracked Repos by purpose or workflow.
type Group struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	Order       int    `json:"order"`
	Color       string `json:"color,omitempty"`
	Description string `json:"description,omitempty"`
	UnreadCount int    `json:"unread_count"`
	TotalCount  int    `json:"total_count"`
}

// Update is a recorded Release, Git Tag, or Commit snapshot for a Tracked Repo.
type Update struct {
	ID           int64      `json:"id,omitempty"`
	RepoID       int64      `json:"repo_id,omitempty"`
	Kind         UpdateKind `json:"kind"`
	Label        string     `json:"label"`
	Title        string     `json:"title"`
	Summary      string     `json:"summary,omitempty"`
	Body         string     `json:"body,omitempty"`
	PublishedAt  time.Time  `json:"published_at"`
	URL          string     `json:"url"`
	IsPrerelease bool       `json:"is_prerelease"`
}

// DefaultBranchActivity records the latest commit on the default or configured branch.
type DefaultBranchActivity struct {
	SHA         string    `json:"sha"`
	Message     string    `json:"message"`
	CommittedAt time.Time `json:"committed_at"`
	URL         string    `json:"url"`
}

// TrackedRepo represents a monitored GitHub repository and its latest state.
type TrackedRepo struct {
	ID                  int64                  `json:"id"`
	FullName            string                 `json:"full_name"`
	Description         string                 `json:"description,omitempty"`
	HTMLURL             string                 `json:"html_url"`
	HomepageURL         string                 `json:"homepage_url,omitempty"`
	HomepageOverride    string                 `json:"homepage_override,omitempty"`
	Stars               int                    `json:"stars"`
	Language            string                 `json:"language,omitempty"`
	Topics              []string               `json:"topics,omitempty"`
	Archived            bool                   `json:"archived"`
	IsPrivate           bool                   `json:"is_private"`
	GroupID             string                 `json:"group"`
	Priority            Priority               `json:"priority"`
	Kind                ItemKind               `json:"kind"`
	GistFiles           []GistFile             `json:"gist_files,omitempty"`
	GistPushedAt        string                 `json:"-"`
	Origin              RepoOrigin             `json:"origin"`
	TrackMode           TrackMode              `json:"track_mode"`
	IncludePrereleases  bool                   `json:"include_prereleases"`
	BranchOverride      string                 `json:"branch_override,omitempty"`
	UpdateCmd           string                 `json:"update_cmd,omitempty"`
	Note                string                 `json:"note,omitempty"`
	Latest              *Update                `json:"latest,omitempty"`
	DefaultBranchCommit *DefaultBranchActivity `json:"default_branch_commit,omitempty"`
	StaleRelease        bool                   `json:"stale_release"`
	SeenLabel           string                 `json:"seen_label,omitempty"`
	Unread              bool                   `json:"unread"`
	Status              string                 `json:"status"`
	Error               string                 `json:"error,omitempty"`
	ErrorKind           ErrorKind              `json:"error_kind,omitempty"`
	ErrorSince          *time.Time             `json:"error_since,omitempty"`
	LastOKAt            *time.Time             `json:"last_ok_at,omitempty"`
	Bootstrapped        bool                   `json:"-"`
	NotificationsMuted  bool                   `json:"notifications_muted"`
	LastFetchedAt       *time.Time             `json:"last_fetched_at,omitempty"`
}

// EffectiveHomepageURL returns HomepageOverride when set, falling back to the synced HomepageURL.
func (r TrackedRepo) EffectiveHomepageURL() string {
	if override := strings.TrimSpace(r.HomepageOverride); override != "" {
		return override
	}
	return strings.TrimSpace(r.HomepageURL)
}

// ExcludedRepo is a starred repository muted from star synchronization.
type ExcludedRepo struct {
	Kind       ItemKind  `json:"kind"`
	FullName   string    `json:"full_name"`
	Reason     string    `json:"reason,omitempty"`
	ExcludedAt time.Time `json:"excluded_at"`
}

// Settings holds persistent synchronization preferences.
type Settings struct {
	StarsEnabled        bool     `json:"stars_enabled"`
	StarsDefaultGroup   string   `json:"stars_default_group"`
	StarsDefaultPrio    Priority `json:"stars_default_priority"`
	ExcludePrivate      bool     `json:"exclude_private"`
	SyncIntervalMinutes int      `json:"sync_interval_minutes"`
}

// SyncRun records the state and summary of a single Sync Run.
type SyncRun struct {
	ID            int64      `json:"id"`
	Status        string     `json:"status"` // running | ok | partial_error | error
	Trigger       string     `json:"trigger"` // startup | scheduled | manual | repo
	StartedAt     time.Time  `json:"started_at"`
	FinishedAt    *time.Time `json:"finished_at,omitempty"`
	ReposChecked  int        `json:"repos_checked"`
	ErrorsCount   int        `json:"errors_count"`
	ErrorMessage  string     `json:"error_message,omitempty"`
}

// FeedStats summarizes visible and unread counts across the feed.
type FeedStats struct {
	TotalRepos     int            `json:"total_repos"`
	VisibleRepos   int            `json:"visible_repos"`
	ArchivedHidden int            `json:"archived_hidden"`
	ExcludedCount  int            `json:"excluded_count"`
	GistCount      int            `json:"gist_count"`
	UnreadTotal    int            `json:"unread_total"`
	P1Total        int            `json:"p1_total"`
	P1Unread       int            `json:"p1_unread"`
	StaleReleases  int            `json:"stale_releases"`
	ByKind         map[string]int `json:"by_kind"`
	Errors         int            `json:"errors"`
}

const (
	DefaultFeedPageSize = 300
	MaxFeedPageSize     = 300
)

// FeedPagination describes the active server-side page slice and filtered totals.
type FeedPagination struct {
	Page                int `json:"page"`
	PageSize            int `json:"page_size"`
	TotalItems          int `json:"total_items"`
	TotalPages          int `json:"total_pages"`
	FilteredUnreadCount int `json:"filtered_unread_count"`
}

// AppReleaseStatus summarizes the latest known App Release relative to the running server version.
type AppReleaseStatus struct {
	CurrentVersion  string     `json:"current_version"`
	LatestVersion   string     `json:"latest_version,omitempty"`
	ReleaseURL      string     `json:"release_url,omitempty"`
	PublishedAt     *time.Time `json:"published_at,omitempty"`
	UpdateAvailable bool       `json:"update_available"`
	CheckedAt       *time.Time `json:"checked_at,omitempty"`
}

// FeedResponse is the stable JSON contract returned by GET /api/feed.
type FeedResponse struct {
	SchemaVersion        int                  `json:"schema_version"`
	GeneratedAt          time.Time            `json:"generated_at"`
	ScheduleHours        float64              `json:"schedule_hours"`
	SyncStatus           *SyncRun             `json:"sync_status,omitempty"`
	Stats                FeedStats            `json:"stats"`
	NotificationsSummary NotificationsSummary `json:"notifications_summary"`
	AppRelease           *AppReleaseStatus    `json:"app_release,omitempty"`
	Groups               []Group              `json:"groups"`
	Pagination           FeedPagination       `json:"pagination"`
	Repos                []TrackedRepo        `json:"repos"`
}

// FeedFilter describes optional server-side filters and pagination for GET /api/feed.
type FeedFilter struct {
	Group    string `json:"group,omitempty"`
	Priority int    `json:"priority,omitempty"`
	Kind     string `json:"kind,omitempty"`
	ItemKind string `json:"item_kind,omitempty"`
	Unread   *bool  `json:"unread,omitempty"`
	Stale    *bool  `json:"stale,omitempty"`
	Status   string `json:"status,omitempty"`
	Archived string `json:"archived,omitempty"` // "" (default: hide starred archived) | "true" | "all"
	Since    string `json:"since,omitempty"`    // "24h" | "7d" | "30d"
	Query    string `json:"q,omitempty"`
	Sort     string `json:"sort,omitempty"`  // "priority" (default) | "recent" | "stars"
	Order    string `json:"order,omitempty"` // "desc" | "asc"
	Page     int    `json:"page,omitempty"`
	PageSize int    `json:"page_size,omitempty"`
}

// FetchedRelease holds raw release fields returned by GitHub GraphQL.
type FetchedRelease struct {
	TagName      string
	Name         string
	Body         string
	URL          string
	IsDraft      bool
	IsPrerelease bool
	PublishedAt  time.Time
	CreatedAt    time.Time
}

// FetchedTag holds raw tag fields returned by GitHub GraphQL.
type FetchedTag struct {
	Name        string
	URL         string
	CommittedAt time.Time
	Message     string
}

// FetchedCommit holds raw commit fields returned by GitHub GraphQL.
type FetchedCommit struct {
	ShortSHA    string
	Message     string
	URL         string
	CommittedAt time.Time
}

// FetchedRepo holds the GraphQL snapshot for a single repository.
type FetchedRepo struct {
	FullName      string
	Description   string
	HTMLURL       string
	HomepageURL   string
	Stars         int
	Language      string
	Topics        []string
	Archived      bool
	IsPrivate     bool
	Releases      []FetchedRelease
	Tags          []FetchedTag
	DefaultCommit *FetchedCommit
	BranchCommit  *FetchedCommit
}

// ConfigYAML models the portable configuration file for import/export.
type ConfigYAML struct {
	ScheduleHours float64            `yaml:"schedule_hours,omitempty"`
	Stars         ConfigStarsYAML    `yaml:"stars"`
	Groups        []ConfigGroupYAML  `yaml:"groups"`
	Repos         []ConfigRepoYAML   `yaml:"repos"`
	Gists         []ConfigGistYAML   `yaml:"gists,omitempty"`
}

// ConfigGistYAML models a manually added Tracked Gist inside config.yaml.
type ConfigGistYAML struct {
	Gist     string   `yaml:"gist"`
	Group    string   `yaml:"group"`
	Priority Priority `yaml:"priority"`
	Homepage string   `yaml:"homepage,omitempty"`
	Note     string   `yaml:"note,omitempty"`
}

// ConfigStarsYAML models star synchronization settings inside config.yaml.
type ConfigStarsYAML struct {
	Enabled         bool     `yaml:"enabled"`
	DefaultGroup    string   `yaml:"default_group"`
	DefaultPriority Priority `yaml:"default_priority"`
	ExcludePrivate  bool     `yaml:"exclude_private"`
	ExcludeRepos    []string `yaml:"exclude_repos,omitempty"`
}

// ConfigGroupYAML models a Group inside config.yaml.
type ConfigGroupYAML struct {
	ID          string `yaml:"id"`
	Name        string `yaml:"name"`
	Order       int    `yaml:"order"`
	Color       string `yaml:"color,omitempty"`
	Description string `yaml:"description,omitempty"`
}

// ConfigRepoYAML models a custom Tracked Repo inside config.yaml.
type ConfigRepoYAML struct {
	Repo               string    `yaml:"repo"`
	Group              string    `yaml:"group"`
	Priority           Priority  `yaml:"priority"`
	TrackMode          TrackMode `yaml:"track_mode,omitempty"`
	IncludePrereleases bool      `yaml:"include_prereleases,omitempty"`
	Branch             string    `yaml:"branch,omitempty"`
	Homepage           string    `yaml:"homepage,omitempty"`
	UpdateCmd          string    `yaml:"update_cmd,omitempty"`
	Note               string    `yaml:"note,omitempty"`
}

// RepoQueryFilter configures paginated server-side querying for AI agents and scripts.
type RepoQueryFilter struct {
	Query       string
	Group       string
	Priority    int
	Origin      string
	Language    string
	Status      string
	ErrorKind   ErrorKind
	Archived    string // "" (default: hide starred archived) | "true" | "false" | "all"
	Unorganized *bool
	HasNote     *bool
	Sort        string // "priority" (default) | "stars" | "updated" | "name"
	Order       string // "asc" | "desc"
	Limit       int
	Offset      int
}

// CompactRepo is a lightweight Tracked Repo projection omitting heavy release bodies.
type CompactRepo struct {
	ID            int64      `json:"id"`
	Kind          ItemKind   `json:"kind"`
	FullName      string     `json:"full_name"`
	Description   string     `json:"description,omitempty"`
	HTMLURL       string     `json:"html_url"`
	HomepageURL   string     `json:"homepage_url,omitempty"`
	Stars         int        `json:"stars"`
	Language      string     `json:"language,omitempty"`
	Topics        []string   `json:"topics,omitempty"`
	Archived      bool       `json:"archived"`
	IsPrivate     bool       `json:"is_private"`
	GroupID       string     `json:"group"`
	Priority      Priority   `json:"priority"`
	Origin        RepoOrigin `json:"origin"`
	TrackMode     TrackMode  `json:"track_mode"`
	UpdateCmd     string     `json:"update_cmd,omitempty"`
	Note          string     `json:"note,omitempty"`
	LatestKind    UpdateKind `json:"latest_kind,omitempty"`
	LatestLabel   string     `json:"latest_label,omitempty"`
	LatestSummary string     `json:"latest_summary,omitempty"`
	LatestAt      *time.Time `json:"latest_at,omitempty"`
	StaleRelease  bool       `json:"stale_release"`
	Unread        bool       `json:"unread"`
	Status        string     `json:"status"`
	Error         string     `json:"error,omitempty"`
	ErrorKind     ErrorKind  `json:"error_kind,omitempty"`
	ErrorSince    *time.Time `json:"error_since,omitempty"`
	LastOKAt      *time.Time `json:"last_ok_at,omitempty"`
	LastFetchedAt *time.Time `json:"last_fetched_at,omitempty"`
}

// RepoQueryResponse wraps paginated compact query results.
type RepoQueryResponse struct {
	Total   int           `json:"total"`
	Limit   int           `json:"limit"`
	Offset  int           `json:"offset"`
	HasMore bool          `json:"has_more"`
	Repos   []CompactRepo `json:"repos"`
}

// BulkRepoItem represents a single batch curation or exclusion change.
type BulkRepoItem struct {
	ID                 int64      `json:"id,omitempty"`
	Repo               string     `json:"repo,omitempty"`
	Group              *string    `json:"group,omitempty"`
	Priority           *Priority  `json:"priority,omitempty"`
	TrackMode          *TrackMode `json:"track_mode,omitempty"`
	IncludePrereleases *bool      `json:"include_prereleases,omitempty"`
	BranchOverride     *string    `json:"branch_override,omitempty"`
	HomepageOverride   *string    `json:"homepage_override,omitempty"`
	UpdateCmd          *string    `json:"update_cmd,omitempty"`
	Note               *string    `json:"note,omitempty"`
	Exclude            bool       `json:"exclude,omitempty"`
	ExcludeReason      string     `json:"exclude_reason,omitempty"`
}

// BulkUpdateRequest applies batch curation updates with optional overwrite protection.
type BulkUpdateRequest struct {
	Overwrite bool           `json:"overwrite"`
	Items     []BulkRepoItem `json:"items"`
}

// BulkSkippedItem reports a repository skipped because it already had manual curation.
type BulkSkippedItem struct {
	Repo   string `json:"repo"`
	Reason string `json:"reason"`
}

// BulkErrorItem reports a per-item validation or lookup failure inside a bulk request.
type BulkErrorItem struct {
	Repo  string `json:"repo"`
	Error string `json:"error"`
}

// BulkUpdateResponse summarizes updated, skipped, and errored repositories in a batch.
type BulkUpdateResponse struct {
	Updated []string          `json:"updated"`
	Skipped []BulkSkippedItem `json:"skipped"`
	Errors  []BulkErrorItem   `json:"errors"`
}

// NamedCount pairs a language or topic label with its repository count.
type NamedCount struct {
	Name  string `json:"name"`
	Count int    `json:"count"`
}

// CollectionStats summarizes collection health, organization progress, and taxonomy breakdowns.
type CollectionStats struct {
	TotalRepos     int          `json:"total_repos"`
	VisibleRepos   int          `json:"visible_repos"`
	OrganizedRepos int          `json:"organized_repos"`
	Unorganized    int          `json:"unorganized_repos"`
	WithNotes      int          `json:"with_notes"`
	ArchivedRepos  int          `json:"archived_repos"`
	ErrorRepos     int          `json:"error_repos"`
	UnreadTotal    int          `json:"unread_total"`
	Groups         []Group      `json:"groups"`
	TopLanguages   []NamedCount `json:"top_languages"`
	TopTopics      []NamedCount `json:"top_topics"`
}

// RepoEvidence holds deterministic local repository state and cached Updates without live GitHub requests.
type RepoEvidence struct {
	Repo          TrackedRepo `json:"repo"`
	RecentUpdates []Update    `json:"recent_updates"`
}

// RepoReadmeResponse returns an on-demand UTF-8 bounded README slice fetched from GitHub.
type RepoReadmeResponse struct {
	FullName   string `json:"full_name"`
	Content    string `json:"content"`
	Truncated  bool   `json:"truncated"`
	ByteLength int    `json:"byte_length"`
}

// NotificationRepoOption is a minimal Tracked Repo routing projection for Notification Rule configuration.
type NotificationRepoOption struct {
	ID                 int64    `json:"id"`
	FullName           string   `json:"full_name"`
	Kind               ItemKind `json:"kind"`
	GroupID            string   `json:"group"`
	Priority           Priority `json:"priority"`
	Archived           bool     `json:"archived"`
	NotificationsMuted bool     `json:"notifications_muted"`
}
