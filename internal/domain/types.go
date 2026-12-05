package domain

import "time"

// RepoOrigin represents the provenance of a Tracked Repo.
type RepoOrigin string

const (
	OriginCustom        RepoOrigin = "custom"
	OriginStarred       RepoOrigin = "starred"
	OriginCustomStarred RepoOrigin = "custom+starred"
)

// TrackMode determines which signal counts as a Tracked Repo's Latest Update.
type TrackMode string

const (
	TrackAuto    TrackMode = "auto"
	TrackRelease TrackMode = "release"
	TrackTag     TrackMode = "tag"
	TrackCommit  TrackMode = "commit"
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
	Stars               int                    `json:"stars"`
	Language            string                 `json:"language,omitempty"`
	Topics              []string               `json:"topics,omitempty"`
	Archived            bool                   `json:"archived"`
	IsPrivate           bool                   `json:"is_private"`
	GroupID             string                 `json:"group"`
	Priority            Priority               `json:"priority"`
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
	Bootstrapped        bool                   `json:"-"`
	LastFetchedAt       *time.Time             `json:"last_fetched_at,omitempty"`
}

// ExcludedRepo is a starred repository muted from star synchronization.
type ExcludedRepo struct {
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
	UnreadTotal    int            `json:"unread_total"`
	P1Total        int            `json:"p1_total"`
	P1Unread       int            `json:"p1_unread"`
	StaleReleases  int            `json:"stale_releases"`
	ByKind         map[string]int `json:"by_kind"`
	Errors         int            `json:"errors"`
}

// FeedResponse is the stable JSON contract returned by GET /api/feed.
type FeedResponse struct {
	SchemaVersion int           `json:"schema_version"`
	GeneratedAt   time.Time     `json:"generated_at"`
	ScheduleHours float64       `json:"schedule_hours"`
	SyncStatus    *SyncRun      `json:"sync_status,omitempty"`
	Stats         FeedStats     `json:"stats"`
	Groups        []Group       `json:"groups"`
	Repos         []TrackedRepo `json:"repos"`
}

// FeedFilter describes optional server-side filters for GET /api/feed.
type FeedFilter struct {
	Group    string
	Priority int
	Kind     string
	Unread   *bool
	Archived string // "" (default: hide starred archived) | "true" | "all"
	Since    string // "24h" | "7d" | "30d"
	Query    string
	Sort     string // "priority" (default) | "recent"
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
	UpdateCmd          string    `yaml:"update_cmd,omitempty"`
	Note               string    `yaml:"note,omitempty"`
}
