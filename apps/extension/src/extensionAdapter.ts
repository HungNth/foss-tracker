import {
  applyRepoCreateToFeed,
  applyRepoRestoreToFeed,
  applyRepoUpdateToFeed,
  excludeRepoFromFeed,
  isDefaultFeedQuery,
  matchesFeedFilter,
  normalizePageSize,
  removeRepoFromFeed,
  serializeFeedQueryParams,
  type AuthStatus,
  type BulkSeenInput,
  type CreateRepoInput,
  type ExcludedRepo,
  type ExtensionConnectionSettings,
  type FeedQuery,
  type FeedResponse,
  type Group,
  type NotificationChannel,
  type NotificationChannelInput,
  type NotificationChannelPatch,
  type NotificationDelivery,
  type NotificationRepoOption,
  type NotificationTestInput,
  type NotificationTestResult,
  type PatchRepoInput,
  type RuntimeAdapter,
  type Settings,
  type StarGrowthResponse,
  type SyncRun,
  type TrackedRepo,
  type Update,
} from "@foss-tracker/ui";
import { ensureRefreshAlarm, refreshCachedFeed } from "./background";
import {
  buildAuthHeaders,
  clearAuthSession,
  clearLocalCache,
  defaultChromeStorage,
  normalizeServerUrl,
  readAuthToken,
  readLocalSnapshot,
  readSyncSettings,
  writeAuthToken,
  writeLocalSnapshot,
  writeSyncSettings,
  type ChromeStorageLike,
} from "./storage";

export interface ExtensionAdapterDeps {
  storage?: ChromeStorageLike;
  fetchFn?: typeof fetch;
  openTab?: (url: string) => void;
}

export function createExtensionAdapter(deps: ExtensionAdapterDeps = {}): RuntimeAdapter {
  const storage = deps.storage ?? defaultChromeStorage();
  const fetchFn = deps.fetchFn ?? fetch;

  async function request<T>(path: string, init?: RequestInit): Promise<T> {
    const [cfg, apiToken] = await Promise.all([readSyncSettings(storage), readAuthToken(storage)]);
    const headers = buildAuthHeaders(apiToken);
    if (init?.body && typeof init.body === "string") {
      headers["Content-Type"] = "application/json";
    }
    const mergedHeaders = { ...headers, ...(init?.headers as Record<string, string> | undefined) };
    const resp = await fetchFn(`${cfg.serverUrl}${path}`, {
      ...init,
      headers: mergedHeaders,
    });
    if (resp.status === 401) {
      await clearLocalCache(storage);
      throw new Error("Unauthorized: verify Access token (AUTH_TOKEN)");
    }
    if (!resp.ok) {
      let msg = `HTTP ${resp.status}`;
      try {
        const body = (await resp.json()) as { error?: string };
        if (body.error) msg = body.error;
      } catch {
        // ignore
      }
      throw new Error(msg);
    }
    const ct = resp.headers.get("content-type") ?? "";
    if (ct.includes("application/json")) {
      return (await resp.json()) as T;
    }
    return (await resp.text()) as unknown as T;
  }

  async function reconcileConnectionCache(prevUrl: string, nextUrl: string, tokenChanged: boolean): Promise<void> {
    if (nextUrl !== prevUrl) {
      await clearLocalCache(storage, { clearError: true });
    } else if (tokenChanged) {
      await writeLocalSnapshot(storage, { cached_etag: "", last_fetch_error: "" });
    }
  }

  async function syncCachedFeed(mutator: (feed: FeedResponse) => FeedResponse): Promise<void> {
    try {
      const snap = await readLocalSnapshot(storage);
      if (snap.cached_feed) {
        await writeLocalSnapshot(storage, { cached_feed: mutator(snap.cached_feed) });
      }
    } catch {
      // Non-blocking: cached snapshot will reconcile on next background alarm
    }
  }

  async function withOptimisticFeedUpdate<T>(
    mutator: (feed: FeedResponse) => FeedResponse,
    action: () => Promise<T>
  ): Promise<T> {
    const snap = await readLocalSnapshot(storage);
    const prevFeed = snap.cached_feed;
    if (prevFeed) {
      await writeLocalSnapshot(storage, { cached_feed: mutator(prevFeed) });
    }
    try {
      return await action();
    } catch (err) {
      if (prevFeed) {
        await writeLocalSnapshot(storage, { cached_feed: prevFeed });
      }
      throw new Error(`Offline or sync failed: ${err instanceof Error ? err.message : "unknown error"}`);
    }
  }

  return {
    kind: "extension",
    async readCachedFeed() {
      const snap = await readLocalSnapshot(storage);
      return {
        feed: snap.cached_feed ?? null,
        lastError: snap.last_fetch_error || null,
      };
    },
    async fetchFeed(query?: FeedQuery) {
      const cfg = await readSyncSettings(storage);
      const savedPageSize = normalizePageSize(cfg.pageSize);
      if (!isDefaultFeedQuery(query, savedPageSize)) {
        const effectiveQuery: FeedQuery = {
          ...query,
          page_size: query?.page_size ? normalizePageSize(query.page_size) : savedPageSize,
        };
        const qs = serializeFeedQueryParams(effectiveQuery).toString();
        return request<FeedResponse>(`/api/feed${qs ? `?${qs}` : ""}`);
      }
      const outcome = await refreshCachedFeed(storage, fetchFn);
      if (outcome.status === "error") {
        throw new Error(outcome.error ?? "Failed to fetch feed");
      }
      if (outcome.feed) {
        return outcome.feed;
      }
      const local = await readLocalSnapshot(storage);
      if (local.cached_feed) return local.cached_feed;
      return request<FeedResponse>(`/api/feed?page=1&page_size=${savedPageSize}`);
    },
    async fetchUpdates(repoId) {
      const res = await request<{ updates: Update[] }>(`/api/repos/${repoId}/updates`);
      return res.updates;
    },
    fetchStarGrowth(repoId, options) {
      const qs = options?.force ? "?force=1" : "";
      return request<StarGrowthResponse>(`/api/repos/${repoId}/star-growth${qs}`);
    },
    async fetchNotificationRepos() {
      const res = await request<{ repos: NotificationRepoOption[] }>("/api/notifications/repos");
      return res.repos;
    },
    triggerSync() {
      return request<SyncRun>("/api/sync", { method: "POST" });
    },
    async refreshRepo(repoId) {
      const updated = await request<TrackedRepo>(`/api/repos/${repoId}/refresh`, { method: "POST" });
      await syncCachedFeed((feed) => applyRepoUpdateToFeed(feed, updated, false));
      return updated;
    },
    markSeen(repoId) {
      return withOptimisticFeedUpdate(
        (feed) => {
          const target = feed.repos.find((r) => r.id === repoId);
          return target
            ? applyRepoUpdateToFeed(
                feed,
                { ...target, unread: false, seen_label: target.latest?.label ?? target.seen_label },
                false
              )
            : feed;
        },
        () => request<TrackedRepo>(`/api/repos/${repoId}/seen`, { method: "POST" })
      );
    },
    async bulkMarkSeen(input: BulkSeenInput) {
      return withOptimisticFeedUpdate(
        (feed) => {
          let nextFeed = feed;
          const clearsAllDefault = Boolean(
            input.all || (input.filter && isDefaultFeedQuery(input.filter, normalizePageSize(feed.pagination.page_size)))
          );
          for (const r of feed.repos) {
            const match = input.repo_ids
              ? input.repo_ids.includes(r.id)
              : input.filter
                ? matchesFeedFilter(r, input.filter)
                : input.group
                  ? r.group === input.group
                  : Boolean(input.all);
            if (match && r.unread) {
              nextFeed = applyRepoUpdateToFeed(
                nextFeed,
                { ...r, unread: false, seen_label: r.latest?.label ?? r.seen_label },
                false
              );
            }
          }
          if (clearsAllDefault) {
            nextFeed = {
              ...nextFeed,
              stats: { ...nextFeed.stats, unread_total: 0, p1_unread: 0 },
              groups: nextFeed.groups.map((g) => ({ ...g, unread_count: 0 })),
              pagination: { ...nextFeed.pagination, filtered_unread_count: 0 },
            };
          }
          return nextFeed;
        },
        async () => {
          const res = await request<{ marked_count: number }>("/api/seen/bulk", {
            method: "POST",
            body: JSON.stringify(input),
          });
          return res.marked_count;
        }
      );
    },
    async createRepo(input: CreateRepoInput) {
      const created = await request<TrackedRepo>("/api/repos", { method: "POST", body: JSON.stringify(input) });
      await syncCachedFeed((feed) => applyRepoCreateToFeed(feed, created, false));
      return created;
    },
    async patchRepo(repoId: number, patch: PatchRepoInput) {
      const updated = await request<TrackedRepo>(`/api/repos/${repoId}`, {
        method: "PATCH",
        body: JSON.stringify(patch),
      });
      await syncCachedFeed((feed) => applyRepoUpdateToFeed(feed, updated, false));
      return updated;
    },
    async deleteRepo(repoId: number) {
      await request(`/api/repos/${repoId}`, { method: "DELETE" });
      await syncCachedFeed((feed) => removeRepoFromFeed(feed, repoId, false));
    },
    async excludeRepo(repoId: number, reason?: string) {
      await request(`/api/repos/${repoId}/exclude`, {
        method: "POST",
        body: JSON.stringify({ reason: reason ?? "" }),
      });
      await syncCachedFeed((feed) => excludeRepoFromFeed(feed, repoId, false));
    },
    async fetchExcluded() {
      const res = await request<{ excluded: ExcludedRepo[] }>("/api/excluded");
      return res.excluded;
    },
    async restoreExcluded(fullName: string) {
      const restored = await request<TrackedRepo>("/api/excluded/restore", {
        method: "POST",
        body: JSON.stringify({ full_name: fullName }),
      });
      await syncCachedFeed((feed) => applyRepoRestoreToFeed(feed, restored, false));
      return restored;
    },
    createGroup(group) {
      return request<Group>("/api/groups", { method: "POST", body: JSON.stringify(group) });
    },
    patchGroup(id, patch) {
      return request<Group>(`/api/groups/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(patch) });
    },
    async deleteGroup(id, reassignTo) {
      const q = reassignTo ? `?reassign_to=${encodeURIComponent(reassignTo)}` : "";
      await request(`/api/groups/${encodeURIComponent(id)}${q}`, { method: "DELETE" });
    },
    fetchSettings() {
      return request<Settings>("/api/settings");
    },
    patchSettings(patch) {
      return request<Settings>("/api/settings", { method: "PATCH", body: JSON.stringify(patch) });
    },
    async importConfigYAML(yamlText: string) {
      await request("/api/config/import", {
        method: "POST",
        headers: { "Content-Type": "application/yaml" },
        body: yamlText,
      });
    },
    exportConfigYAML() {
      return request<string>("/api/config/export");
    },
    async fetchNotificationChannels() {
      const res = await request<{ channels: NotificationChannel[] }>("/api/notifications/channels");
      return res.channels;
    },
    createNotificationChannel(input: NotificationChannelInput) {
      return request<NotificationChannel>("/api/notifications/channels", {
        method: "POST",
        body: JSON.stringify(input),
      });
    },
    updateNotificationChannel(id: number, patch: NotificationChannelPatch) {
      return request<NotificationChannel>(`/api/notifications/channels/${id}`, {
        method: "PATCH",
        body: JSON.stringify(patch),
      });
    },
    async deleteNotificationChannel(id: number) {
      await request(`/api/notifications/channels/${id}`, { method: "DELETE" });
    },
    testNotificationChannel(input: NotificationTestInput) {
      return request<NotificationTestResult>("/api/notifications/test", {
        method: "POST",
        body: JSON.stringify(input),
      });
    },
    async fetchNotificationDeliveries(channelId: number) {
      const res = await request<{ deliveries: NotificationDelivery[] }>(`/api/notifications/channels/${channelId}/deliveries`);
      return res.deliveries;
    },
    async getAuthStatus(): Promise<AuthStatus> {
      const [cfg, apiToken] = await Promise.all([readSyncSettings(storage), readAuthToken(storage)]);
      const resp = await fetchFn(`${cfg.serverUrl}/api/auth/status`, {
        headers: buildAuthHeaders(apiToken),
      });
      if (resp.status === 401) {
        await clearLocalCache(storage);
        return { enabled: true, authenticated: false };
      }
      if (!resp.ok) {
        throw new Error(`HTTP ${resp.status}`);
      }
      const status = (await resp.json()) as AuthStatus;
      if (status.enabled && !status.authenticated) {
        await clearLocalCache(storage);
      }
      return status;
    },
    async login(token: string, options?: { serverUrl?: string }): Promise<AuthStatus> {
      const prevCfg = await readSyncSettings(storage);
      const targetUrl = options?.serverUrl !== undefined ? normalizeServerUrl(options.serverUrl) : prevCfg.serverUrl;
      if (!/^https?:\/\/.+/i.test(targetUrl)) {
        throw new Error("Server URL must start with http:// or https://");
      }
      const trimmedToken = token.trim();

      let resp: Response;
      try {
        resp = await fetchFn(`${targetUrl}/api/auth/status`, {
          headers: buildAuthHeaders(trimmedToken),
        });
      } catch {
        throw new Error(`Cannot reach server at ${targetUrl}`);
      }
      if (resp.status === 401) {
        throw new Error(trimmedToken ? "Invalid Access token (AUTH_TOKEN)" : "Access token (AUTH_TOKEN) is required");
      }
      if (!resp.ok) {
        throw new Error(`Server returned HTTP ${resp.status}`);
      }

      const status = (await resp.json()) as AuthStatus;
      if (status.enabled && !status.authenticated) {
        throw new Error(trimmedToken ? "Invalid Access token (AUTH_TOKEN)" : "Access token (AUTH_TOKEN) is required");
      }

      await writeSyncSettings(storage, { serverUrl: targetUrl });
      await writeAuthToken(storage, trimmedToken);
      await reconcileConnectionCache(prevCfg.serverUrl, targetUrl, true);
      return status;
    },
    async logout() {
      await clearAuthSession(storage);
    },
    async getExtensionSettings(): Promise<ExtensionConnectionSettings> {
      const [s, apiToken] = await Promise.all([readSyncSettings(storage), readAuthToken(storage)]);
      return {
        serverUrl: s.serverUrl,
        apiToken,
        refreshMinutes: s.refreshMinutes,
      };
    },
    async saveExtensionSettings(next: ExtensionConnectionSettings) {
      const [prevCfg, prevToken] = await Promise.all([readSyncSettings(storage), readAuthToken(storage)]);
      const nextUrl = normalizeServerUrl(next.serverUrl);
      const nextToken = next.apiToken.trim();
      await writeSyncSettings(storage, {
        serverUrl: nextUrl,
        refreshMinutes: next.refreshMinutes,
      });
      await writeAuthToken(storage, nextToken);
      await reconcileConnectionCache(prevCfg.serverUrl, nextUrl, nextToken !== prevToken);
      await ensureRefreshAlarm(next.refreshMinutes);
    },
    openBrowserNewTab() {
      const open = deps.openTab ?? ((url: string) => chrome.tabs?.update?.({ url }));
      open("chrome-search://local-ntp/local-ntp.html");
    },
    openBrowserBookmarks() {
      const open = deps.openTab ?? ((url: string) => chrome.tabs?.update?.({ url }));
      open("chrome://bookmarks");
    },
    async loadPreferences() {
      const s = await readSyncSettings(storage);
      return {
        theme: s.theme,
        viewMode: s.viewMode,
        pageSize: normalizePageSize(s.pageSize),
        dismissedAppVersion: s.dismissedAppVersion,
      };
    },
    async savePreferences(prefs) {
      const prev = await readSyncSettings(storage);
      await writeSyncSettings(storage, prefs);
      if (prefs.pageSize !== undefined && normalizePageSize(prefs.pageSize) !== normalizePageSize(prev.pageSize)) {
        await writeLocalSnapshot(storage, { cached_etag: "" });
      }
    },
  };
}
