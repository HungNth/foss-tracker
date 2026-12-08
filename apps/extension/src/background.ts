import type { FeedResponse } from "@foss-tracker/ui";
import { normalizePageSize } from "@foss-tracker/ui/pageSize";
import {
  buildAuthHeaders,
  clampRefreshMinutes,
  clearLocalCache,
  defaultChromeStorage,
  readAuthToken,
  readLocalSnapshot,
  readSyncSettings,
  writeLocalSnapshot,
  type ChromeStorageLike,
} from "./storage";

export const REFRESH_ALARM_NAME = "foss-tracker-refresh";

export interface RefreshOutcome {
  status: "updated" | "not_modified" | "error";
  feed?: FeedResponse;
  error?: string;
}

export async function refreshCachedFeed(
  storage: ChromeStorageLike,
  fetchFn: typeof fetch = fetch
): Promise<RefreshOutcome> {
  const cfg = await readSyncSettings(storage);
  if (!cfg.serverUrl) {
    return { status: "error", error: "Server URL is not configured" };
  }
  const apiToken = await readAuthToken(storage);
  const pageSize = normalizePageSize(cfg.pageSize);
  const local = await readLocalSnapshot(storage);
  const etagValidForPageSize =
    Boolean(local.cached_etag) &&
    (!local.cached_feed || normalizePageSize(local.cached_feed.pagination?.page_size) === pageSize);

  const headers = buildAuthHeaders(apiToken);
  if (etagValidForPageSize && local.cached_etag) {
    headers["If-None-Match"] = local.cached_etag;
  }

  try {
    const params = new URLSearchParams({
      page: "1",
      page_size: String(pageSize),
    });
    const resp = await fetchFn(`${cfg.serverUrl}/api/feed?${params.toString()}`, { headers });
    if (resp.status === 304) {
      if (local.last_fetch_error) {
        await writeLocalSnapshot(storage, { last_fetch_error: "" });
      }
      return { status: "not_modified", feed: local.cached_feed };
    }
    if (resp.status === 401) {
      const msg = "Unauthorized: verify Access token (AUTH_TOKEN)";
      await clearLocalCache(storage);
      await writeLocalSnapshot(storage, { last_fetch_error: msg });
      return { status: "error", error: msg };
    }
    if (!resp.ok) {
      const msg = `Server returned HTTP ${resp.status}`;
      await writeLocalSnapshot(storage, { last_fetch_error: msg });
      return { status: "error", error: msg };
    }
    const feed = (await resp.json()) as FeedResponse;
    const etag = resp.headers.get("ETag") ?? "";
    await writeLocalSnapshot(storage, {
      cached_feed: feed,
      cached_etag: etag,
      last_fetch_error: "",
    });
    return { status: "updated", feed };
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Network error";
    await writeLocalSnapshot(storage, { last_fetch_error: msg });
    return { status: "error", error: msg };
  }
}

export async function ensureRefreshAlarm(minutes: number): Promise<void> {
  if (typeof chrome === "undefined" || !chrome.alarms) return;
  const periodInMinutes = clampRefreshMinutes(minutes);
  await chrome.alarms.clear(REFRESH_ALARM_NAME);
  chrome.alarms.create(REFRESH_ALARM_NAME, { periodInMinutes });
}

if (typeof chrome !== "undefined" && chrome.runtime?.onInstalled) {
  const storage = defaultChromeStorage();
  chrome.runtime.onInstalled.addListener(() => {
    void readSyncSettings(storage).then(async (cfg) => {
      await ensureRefreshAlarm(cfg.refreshMinutes);
      await refreshCachedFeed(storage);
    });
  });

  chrome.runtime.onStartup?.addListener(() => {
    void readSyncSettings(storage).then(async (cfg) => {
      await ensureRefreshAlarm(cfg.refreshMinutes);
      await refreshCachedFeed(storage);
    });
  });

  chrome.alarms?.onAlarm.addListener((alarm) => {
    if (alarm.name === REFRESH_ALARM_NAME) {
      void refreshCachedFeed(storage);
    }
  });
}
