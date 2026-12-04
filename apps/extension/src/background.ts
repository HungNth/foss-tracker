import type { FeedResponse } from "@foss-tracker/ui";
import {
  clampRefreshMinutes,
  defaultChromeStorage,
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
  const local = await readLocalSnapshot(storage);

  const headers: Record<string, string> = {};
  if (cfg.apiToken) {
    headers.Authorization = `Bearer ${cfg.apiToken}`;
  }
  if (local.cached_etag) {
    headers["If-None-Match"] = local.cached_etag;
  }

  try {
    const resp = await fetchFn(`${cfg.serverUrl}/api/feed`, { headers });
    if (resp.status === 304) {
      if (local.last_fetch_error) {
        await writeLocalSnapshot(storage, { last_fetch_error: "" });
      }
      return { status: "not_modified", feed: local.cached_feed };
    }
    if (resp.status === 401) {
      const msg = "Unauthorized: verify API token in Settings";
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
