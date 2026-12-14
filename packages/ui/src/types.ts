import {
  DEFAULT_FEED_PAGE_SIZE,
  FEED_PAGE_SIZES,
  type FeedPageSize,
} from "./pageSize";
export { DEFAULT_FEED_PAGE_SIZE, FEED_PAGE_SIZES, type FeedPageSize };

export type ItemKind = "repo" | "gist";
export type RepoOrigin = "custom" | "starred" | "custom+starred";
export type TrackMode = "auto" | "release" | "tag" | "commit";
export type UpdateKind = "release" | "tag" | "commit";
export type Priority = 1 | 2 | 3;
export type ViewMode = "cards" | "compact";
export type ThemeMode = "dark" | "light" | "system";
export type SortMode = "priority" | "recent" | "stars";
export type SortOrder = "asc" | "desc";
export type ErrorKind = "" | "not_found" | "fetch_error";
export type Timeframe = "24h" | "7d" | "30d" | "all";
export type StarGrowthSource = "local_snapshots" | "github_history" | "github_history_cached" | "unavailable";
export type NotificationProvider = "telegram";
export type NotificationDeliveryMode = "instant" | "digest";
export type NotificationScopeMode = "all" | "filtered";
export type NotificationDeliveryKind = "instant" | "digest" | "test";
export type NotificationDeliveryStatus = "sent" | "failed";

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

export interface GistFile {
  name: string;
  language?: string;
}

export interface TrackedRepo {
  id: number;
  kind: ItemKind;
  gist_files?: GistFile[];
  full_name: string;
  description?: string;
  html_url: string;
  homepage_url?: string;
  homepage_override?: string;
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
  notifications_muted?: boolean;
  status: string;
  error?: string;
  error_kind?: ErrorKind;
  error_since?: string;
  last_ok_at?: string;
  last_fetched_at?: string;
}

export interface ExcludedRepo {
  kind: ItemKind;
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
  excluded_count: number;
  gist_count: number;
  unread_total: number;
  p1_total: number;
  p1_unread: number;
  stale_releases: number;
  by_kind: Record<string, number>;
  errors: number;
}

export interface NotificationsSummary {
  total_channels: number;
  enabled_channels: number;
  failing_channels: number;
}

export interface TelegramChannelConfigMasked {
  bot_token_masked: string;
  has_bot_token: boolean;
  chat_id: string;
  message_thread_id?: number | null;
  silent: boolean;
  disable_link_preview: boolean;
}

export interface TelegramChannelConfigInput {
  bot_token?: string;
  chat_id: string;
  message_thread_id?: number | null;
  silent: boolean;
  disable_link_preview: boolean;
}

export interface NotificationChannel {
  id: number;
  name: string;
  provider: NotificationProvider;
  enabled: boolean;
  config: TelegramChannelConfigMasked;
  delivery_mode: NotificationDeliveryMode;
  scope_mode: NotificationScopeMode;
  rule_groups: string[];
  rule_priorities: Priority[];
  rule_repo_ids: number[];
  matched_repo_count: number;
  last_status?: NotificationDeliveryStatus | "";
  last_sent_at?: string;
  last_error?: string;
  created_at: string;
  updated_at: string;
}

export interface NotificationChannelInput {
  name: string;
  provider: NotificationProvider;
  enabled?: boolean;
  config: TelegramChannelConfigInput;
  delivery_mode: NotificationDeliveryMode;
  scope_mode: NotificationScopeMode;
  rule_groups: string[];
  rule_priorities: Priority[];
  rule_repo_ids: number[];
}

export interface NotificationChannelPatch {
  name?: string;
  enabled?: boolean;
  config?: TelegramChannelConfigInput;
  delivery_mode?: NotificationDeliveryMode;
  scope_mode?: NotificationScopeMode;
  rule_groups?: string[];
  rule_priorities?: Priority[];
  rule_repo_ids?: number[];
}

export interface NotificationTestInput {
  channel_id?: number;
  name?: string;
  provider?: NotificationProvider;
  config?: TelegramChannelConfigInput;
}

export interface NotificationTestResult {
  ok: boolean;
  message?: string;
  error?: string;
}

export interface NotificationDelivery {
  id: number;
  channel_id: number;
  repo_id?: number;
  repo_full_name?: string;
  update_kind?: string;
  update_label?: string;
  delivery_kind: NotificationDeliveryKind;
  status: NotificationDeliveryStatus;
  error_message?: string;
  created_at: string;
}

export interface FeedPagination {
  page: number;
  page_size: number;
  total_items: number;
  total_pages: number;
  filtered_unread_count: number;
}

export interface FeedFilterParams {
  group?: string;
  priority?: Priority;
  kind?: UpdateKind;
  item_kind?: ItemKind;
  unread?: boolean;
  stale?: boolean;
  status?: string;
  archived?: "all" | "true";
  since?: Exclude<Timeframe, "all">;
  q?: string;
  sort?: SortMode;
  order?: SortOrder;
}

export interface FeedQuery extends FeedFilterParams {
  page?: number;
  page_size?: FeedPageSize;
}

export interface NotificationRepoOption {
  id: number;
  full_name: string;
  kind: ItemKind;
  group: string;
  priority: Priority;
  archived: boolean;
  notifications_muted?: boolean;
}

export interface AppReleaseStatus {
  current_version: string;
  latest_version?: string;
  release_url?: string;
  published_at?: string;
  update_available: boolean;
  checked_at?: string;
}

export interface ClientPreferences {
  theme?: ThemeMode;
  viewMode?: ViewMode;
  pageSize?: FeedPageSize;
  dismissedAppVersion?: string;
}

export interface FeedResponse {
  schema_version: number;
  generated_at: string;
  schedule_hours: number;
  sync_status?: SyncRun;
  stats: FeedStats;
  notifications_summary?: NotificationsSummary;
  app_release?: AppReleaseStatus;
  groups: Group[];
  pagination: FeedPagination;
  repos: TrackedRepo[];
}

export interface StarGrowthWindow {
  delta: number | null;
  percent: number | null;
  baseline_at?: string;
}

export interface StarGrowthWindows {
  d1: StarGrowthWindow;
  d7: StarGrowthWindow;
  d30: StarGrowthWindow;
}

export interface StarGrowthDay {
  date: string;
  delta: number;
}

export interface StarGrowthResponse {
  repo_id: number;
  current_stars: number;
  source: StarGrowthSource;
  fetched_at?: string;
  as_of_date?: string;
  earliest_snapshot_at?: string;
  windows: StarGrowthWindows;
  daily_series: StarGrowthDay[];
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
  homepage_override?: string;
  update_cmd?: string;
  note?: string;
  notifications_muted?: boolean;
  notification_channel_ids?: number[];
}

export interface BulkSeenInput {
  group?: string;
  repo_ids?: number[];
  filter?: FeedFilterParams;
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
  fetchFeed: (query?: FeedQuery) => Promise<FeedResponse>;
  fetchUpdates: (repoId: number) => Promise<Update[]>;
  fetchStarGrowth: (repoId: number, options?: { force?: boolean }) => Promise<StarGrowthResponse>;
  fetchNotificationRepos: () => Promise<NotificationRepoOption[]>;
  triggerSync: () => Promise<SyncRun>;
  refreshRepo: (repoId: number) => Promise<TrackedRepo>;
  markSeen: (repoId: number) => Promise<TrackedRepo>;
  bulkMarkSeen: (input: BulkSeenInput) => Promise<number>;
  createRepo: (input: CreateRepoInput) => Promise<TrackedRepo>;
  patchRepo: (repoId: number, patch: PatchRepoInput) => Promise<TrackedRepo>;
  deleteRepo: (repoId: number) => Promise<void>;
  excludeRepo: (repoId: number, reason?: string) => Promise<void>;
  fetchExcluded: () => Promise<ExcludedRepo[]>;
  restoreExcluded: (fullName: string) => Promise<TrackedRepo>;
  createGroup: (group: Pick<Group, "id" | "name" | "order" | "color" | "description">) => Promise<Group>;
  patchGroup: (id: string, patch: Partial<Pick<Group, "name" | "order" | "color" | "description">>) => Promise<Group>;
  deleteGroup: (id: string, reassignTo?: string) => Promise<void>;
  fetchSettings: () => Promise<Settings>;
  patchSettings: (patch: Partial<Settings>) => Promise<Settings>;
  importConfigYAML: (yamlText: string) => Promise<void>;
  exportConfigYAML: () => Promise<string>;
  fetchNotificationChannels: () => Promise<NotificationChannel[]>;
  createNotificationChannel: (input: NotificationChannelInput) => Promise<NotificationChannel>;
  updateNotificationChannel: (id: number, patch: NotificationChannelPatch) => Promise<NotificationChannel>;
  deleteNotificationChannel: (id: number) => Promise<void>;
  testNotificationChannel: (input: NotificationTestInput) => Promise<NotificationTestResult>;
  fetchNotificationDeliveries: (channelId: number) => Promise<NotificationDelivery[]>;
  getAuthStatus: () => Promise<AuthStatus>;
  login: (token: string, options?: { serverUrl?: string }) => Promise<AuthStatus>;
  logout: () => Promise<void>;
  /** Optional Extension-specific hooks (never used directly via chrome.* inside shared UI). */
  getExtensionSettings?: () => Promise<ExtensionConnectionSettings>;
  saveExtensionSettings?: (next: ExtensionConnectionSettings) => Promise<void>;
  openBrowserNewTab?: () => void;
  openBrowserBookmarks?: () => void;
  loadPreferences?: () => Promise<ClientPreferences>;
  savePreferences?: (prefs: ClientPreferences) => Promise<void>;
  readPageParam?: () => number;
  writePageParam?: (page: number, mode: "push" | "replace") => void;
  subscribePageParam?: (onChange: (page: number) => void) => () => void;
}
