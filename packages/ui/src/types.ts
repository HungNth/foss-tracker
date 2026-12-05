export type RepoOrigin = "custom" | "starred" | "custom+starred";
export type TrackMode = "auto" | "release" | "tag" | "commit";
export type UpdateKind = "release" | "tag" | "commit";
export type Priority = 1 | 2 | 3;
export type ViewMode = "cards" | "compact";
export type ThemeMode = "dark" | "light" | "system";
export type SortMode = "priority" | "recent";
export type Timeframe = "24h" | "7d" | "30d" | "all";

export interface Group {
  id: string;
  name: string;
  order: number;
  color?: string;
  description?: string;
  unread_count: number;
  total_count: number;
}

export interface Update {
  id?: number;
  repo_id?: number;
  kind: UpdateKind;
  label: string;
  title: string;
  summary?: string;
  body?: string;
  published_at: string;
  url: string;
  is_prerelease: boolean;
}

export interface DefaultBranchActivity {
  sha: string;
  message: string;
  committed_at: string;
  url: string;
}

export interface TrackedRepo {
  id: number;
  full_name: string;
  description?: string;
  html_url: string;
  stars: number;
  language?: string;
  topics?: string[];
  archived: boolean;
  is_private: boolean;
  group: string;
  priority: Priority;
  origin: RepoOrigin;
  track_mode: TrackMode;
  include_prereleases: boolean;
  branch_override?: string;
  update_cmd?: string;
  note?: string;
  latest?: Update;
  default_branch_commit?: DefaultBranchActivity;
  stale_release: boolean;
  seen_label?: string;
  unread: boolean;
  status: string;
  error?: string;
  last_fetched_at?: string;
}

export interface ExcludedRepo {
  full_name: string;
  reason?: string;
  excluded_at: string;
}

export interface Settings {
  stars_enabled: boolean;
  stars_default_group: string;
  stars_default_priority: Priority;
  exclude_private: boolean;
  sync_interval_minutes: number;
}

export interface SyncRun {
  id: number;
  status: string;
  trigger: string;
  started_at: string;
  finished_at?: string;
  repos_checked: number;
  errors_count: number;
  error_message?: string;
}

export interface FeedStats {
  total_repos: number;
  visible_repos: number;
  archived_hidden: number;
  unread_total: number;
  p1_total: number;
  p1_unread: number;
  stale_releases: number;
  by_kind: Record<string, number>;
  errors: number;
}

export interface FeedResponse {
  schema_version: number;
  generated_at: string;
  schedule_hours: number;
  sync_status?: SyncRun;
  stats: FeedStats;
  groups: Group[];
  repos: TrackedRepo[];
}

export interface AuthStatus {
  enabled: boolean;
  authenticated: boolean;
}

export interface CreateRepoInput {
  repo: string;
  group: string;
  priority: Priority;
  track_mode: TrackMode;
  include_prereleases: boolean;
  branch_override?: string;
  update_cmd?: string;
  note?: string;
}

export interface PatchRepoInput {
  group?: string;
  priority?: Priority;
  track_mode?: TrackMode;
  include_prereleases?: boolean;
  branch_override?: string;
  update_cmd?: string;
  note?: string;
}

export interface BulkSeenInput {
  group?: string;
  repo_ids?: number[];
  all?: boolean;
}

export interface ExtensionConnectionSettings {
  serverUrl: string;
  apiToken: string;
  refreshMinutes: number;
}

export interface InitialSnapshot {
  feed: FeedResponse | null;
  lastError?: string | null;
}

export interface RuntimeAdapter {
  kind: "web" | "extension";
  /** Optional instant cached snapshot (Extension reads chrome.storage.local in <50ms). */
  readCachedFeed?: () => Promise<InitialSnapshot>;
  fetchFeed: (includeArchivedStars?: boolean, searchQuery?: string) => Promise<FeedResponse>;
  fetchUpdates: (repoId: number) => Promise<Update[]>;
  triggerSync: () => Promise<SyncRun>;
  refreshRepo: (repoId: number) => Promise<TrackedRepo>;
  markSeen: (repoId: number) => Promise<TrackedRepo>;
  bulkMarkSeen: (input: BulkSeenInput) => Promise<number>;
  createRepo: (input: CreateRepoInput) => Promise<TrackedRepo>;
  patchRepo: (repoId: number, patch: PatchRepoInput) => Promise<TrackedRepo>;
  deleteRepo: (repoId: number) => Promise<void>;
  excludeRepo: (repoId: number, reason?: string) => Promise<void>;
  fetchExcluded: () => Promise<ExcludedRepo[]>;
  removeExcluded: (fullName: string) => Promise<void>;
  createGroup: (group: Pick<Group, "id" | "name" | "order" | "color" | "description">) => Promise<Group>;
  patchGroup: (id: string, patch: Partial<Pick<Group, "name" | "order" | "color" | "description">>) => Promise<Group>;
  deleteGroup: (id: string, reassignTo?: string) => Promise<void>;
  fetchSettings: () => Promise<Settings>;
  patchSettings: (patch: Partial<Settings>) => Promise<Settings>;
  importConfigYAML: (yamlText: string) => Promise<void>;
  exportConfigYAML: () => Promise<string>;
  getAuthStatus: () => Promise<AuthStatus>;
  login: (token: string) => Promise<AuthStatus>;
  logout: () => Promise<void>;
  /** Optional Extension-specific hooks (never used directly via chrome.* inside shared UI). */
  getExtensionSettings?: () => Promise<ExtensionConnectionSettings>;
  saveExtensionSettings?: (next: ExtensionConnectionSettings) => Promise<void>;
  openBrowserNewTab?: () => void;
  openBrowserBookmarks?: () => void;
  loadPreferences?: () => Promise<{ theme?: ThemeMode; viewMode?: ViewMode }>;
  savePreferences?: (prefs: { theme?: ThemeMode; viewMode?: ViewMode }) => Promise<void>;
}
