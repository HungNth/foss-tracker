import type {
  ExtensionConnectionSettings,
  FeedResponse,
  ThemeMode,
  ViewMode,
} from "@foss-tracker/ui";
import {
  DEFAULT_FEED_PAGE_SIZE,
  normalizePageSize,
  type FeedPageSize,
} from "@foss-tracker/ui/pageSize";

export interface StorageAreaLike {
  get(keys: string | string[]): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
  remove(keys: string | string[]): Promise<void>;
}

export interface ChromeStorageLike {
  local: StorageAreaLike;
  sync: StorageAreaLike;
}

export interface ExtensionSyncState extends Omit<ExtensionConnectionSettings, "apiToken"> {
  theme?: ThemeMode;
  viewMode?: ViewMode;
  pageSize?: FeedPageSize;
  dismissedAppVersion?: string;
}

export interface ExtensionLocalSnapshot {
  cached_feed?: FeedResponse;
  cached_etag?: string;
  last_fetch_error?: string;
}

export const DEFAULT_SYNC_SETTINGS: ExtensionSyncState = {
  serverUrl: "http://localhost:8080",
  refreshMinutes: 60,
  theme: "dark",
  viewMode: "cards",
  pageSize: DEFAULT_FEED_PAGE_SIZE,
};

export function normalizeServerUrl(url: string): string {
  return url.trim().replace(/\/+$/, "");
}

export function buildAuthHeaders(token: string): Record<string, string> {
  return token ? { Authorization: `Bearer ${token}` } : {};
}

export function clampRefreshMinutes(minutes: number): number {
  if (!Number.isFinite(minutes)) return 60;
  return Math.min(180, Math.max(30, Math.round(minutes)));
}

export function defaultChromeStorage(): ChromeStorageLike {
  return {
    local: chrome.storage.local,
    sync: chrome.storage.sync,
  };
}

export async function readSyncSettings(storage: ChromeStorageLike): Promise<ExtensionSyncState> {
  const raw = await storage.sync.get([
    "serverUrl",
    "refreshMinutes",
    "theme",
    "viewMode",
    "pageSize",
    "dismissedAppVersion",
  ]);
  const normalizedUrl = typeof raw.serverUrl === "string" ? normalizeServerUrl(raw.serverUrl) : "";
  return {
    serverUrl: normalizedUrl || DEFAULT_SYNC_SETTINGS.serverUrl,
    refreshMinutes: clampRefreshMinutes(typeof raw.refreshMinutes === "number" ? raw.refreshMinutes : 60),
    theme: (raw.theme as ThemeMode) ?? "dark",
    viewMode: (raw.viewMode as ViewMode) ?? "cards",
    pageSize: normalizePageSize(raw.pageSize),
    dismissedAppVersion:
      typeof raw.dismissedAppVersion === "string" && raw.dismissedAppVersion.trim()
        ? raw.dismissedAppVersion.trim()
        : undefined,
  };
}

export async function writeSyncSettings(storage: ChromeStorageLike, next: Partial<ExtensionSyncState>): Promise<void> {
  const payload: Record<string, unknown> = {};
  if (next.serverUrl !== undefined) payload.serverUrl = normalizeServerUrl(next.serverUrl);
  if (next.refreshMinutes !== undefined) payload.refreshMinutes = clampRefreshMinutes(next.refreshMinutes);
  if (next.theme !== undefined) payload.theme = next.theme;
  if (next.viewMode !== undefined) payload.viewMode = next.viewMode;
  if (next.pageSize !== undefined) payload.pageSize = normalizePageSize(next.pageSize);
  if (next.dismissedAppVersion !== undefined) payload.dismissedAppVersion = next.dismissedAppVersion;
  if (Object.keys(payload).length > 0) {
    await storage.sync.set(payload);
  }
}

export async function readAuthToken(storage: ChromeStorageLike): Promise<string> {
  const raw = await storage.local.get("apiToken");
  return typeof raw.apiToken === "string" ? raw.apiToken.trim() : "";
}

export async function writeAuthToken(storage: ChromeStorageLike, token: string): Promise<void> {
  const trimmed = token.trim();
  if (!trimmed) {
    await storage.local.remove("apiToken");
    return;
  }
  await storage.local.set({ apiToken: trimmed });
}

export async function clearLocalCache(
  storage: ChromeStorageLike,
  options?: { clearError?: boolean }
): Promise<void> {
  const keys = options?.clearError
    ? ["cached_feed", "cached_etag", "last_fetch_error"]
    : ["cached_feed", "cached_etag"];
  await storage.local.remove(keys);
}

export async function clearAuthSession(storage: ChromeStorageLike): Promise<void> {
  await storage.local.remove(["apiToken", "cached_feed", "cached_etag", "last_fetch_error"]);
}

export async function readLocalSnapshot(storage: ChromeStorageLike): Promise<ExtensionLocalSnapshot> {
  const raw = await storage.local.get(["cached_feed", "cached_etag", "last_fetch_error"]);
  return {
    cached_feed: raw.cached_feed as FeedResponse | undefined,
    cached_etag: typeof raw.cached_etag === "string" ? raw.cached_etag : undefined,
    last_fetch_error: typeof raw.last_fetch_error === "string" ? raw.last_fetch_error : undefined,
  };
}

export async function writeLocalSnapshot(
  storage: ChromeStorageLike,
  snapshot: Partial<ExtensionLocalSnapshot>
): Promise<void> {
  await storage.local.set(snapshot as Record<string, unknown>);
}
