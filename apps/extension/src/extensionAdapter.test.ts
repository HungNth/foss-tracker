import { describe, expect, it, vi } from "vitest";
import { KNOWN_TOTALS_FEED } from "@foss-tracker/ui";
import { refreshCachedFeed } from "./background";
import { createExtensionAdapter } from "./extensionAdapter";
import type { ChromeStorageLike, StorageAreaLike } from "./storage";

function createMemoryStorage(): {
  storage: ChromeStorageLike;
  localData: Record<string, unknown>;
  syncData: Record<string, unknown>;
  localSetCalls: number;
} {
  const localData: Record<string, unknown> = {};
  const syncData: Record<string, unknown> = {};
  const state = { localSetCalls: 0 };

  const makeArea = (store: Record<string, unknown>, onSet?: () => void): StorageAreaLike => ({
    async get(keys) {
      const list = Array.isArray(keys) ? keys : [keys];
      const out: Record<string, unknown> = {};
      for (const k of list) {
        if (k in store) out[k] = store[k];
      }
      return out;
    },
    async set(items) {
      onSet?.();
      Object.assign(store, items);
    },
    async remove(keys) {
      const list = Array.isArray(keys) ? keys : [keys];
      for (const k of list) {
        delete store[k];
      }
    },
  });

  return {
    storage: {
      local: makeArea(localData, () => {
        state.localSetCalls++;
      }),
      sync: makeArea(syncData),
    },
    localData,
    syncData,
    get localSetCalls() {
      return state.localSetCalls;
    },
  };
}

describe("Ticket 09: Manifest V3 Extension Adapter & Background Cache", () => {
  it("reads cached feed snapshot instantaneously from local storage without waiting on network", async () => {
    const mem = createMemoryStorage();
    mem.localData.cached_feed = KNOWN_TOTALS_FEED;
    const hangingFetch = vi.fn(() => new Promise<Response>(() => {}));

    const adapter = createExtensionAdapter({ storage: mem.storage, fetchFn: hangingFetch });
    const start = performance.now();
    const snap = await adapter.readCachedFeed!();
    const elapsed = performance.now() - start;

    expect(elapsed).toBeLessThan(50);
    expect(snap.feed?.stats.visible_repos).toBe(9);
    expect(hangingFetch).not.toHaveBeenCalled();
  });

  it("background refresh sends ETag If-None-Match, skips local write on 304, and updates on 200", async () => {
    const mem = createMemoryStorage();
    mem.syncData.serverUrl = "https://tracker.local";
    mem.localData.apiToken = "secret-bearer";

    const fetch200 = vi.fn().mockResolvedValue(
      new Response(JSON.stringify(KNOWN_TOTALS_FEED), {
        status: 200,
        headers: { "Content-Type": "application/json", ETag: '"etag-v1"' },
      })
    );
    const out1 = await refreshCachedFeed(mem.storage, fetch200);
    expect(out1.status).toBe("updated");
    expect(mem.localData.cached_etag).toBe('"etag-v1"');
    const setsAfter200 = mem.localSetCalls;

    const fetch304 = vi.fn().mockResolvedValue(new Response(null, { status: 304 }));
    const out2 = await refreshCachedFeed(mem.storage, fetch304);
    expect(out2.status).toBe("not_modified");
    expect(fetch304).toHaveBeenCalledWith(
      "https://tracker.local/api/feed?page=1&page_size=300",
      expect.objectContaining({
        headers: expect.objectContaining({
          Authorization: "Bearer secret-bearer",
          "If-None-Match": '"etag-v1"',
        }),
      })
    );
    expect(mem.localSetCalls).toBe(setsAfter200);
  });

  it("optimistically marks Seen in local cache, reverts and surfaces error when offline, and keeps sync storage minimal", async () => {
    const mem = createMemoryStorage();
    mem.localData.cached_feed = JSON.parse(JSON.stringify(KNOWN_TOTALS_FEED));
    mem.syncData.serverUrl = "https://tracker.local";
    mem.localData.apiToken = "bearer-tok";

    // Offline failure reverts optimistic local cache and surfaces clear message
    const offlineFetch = vi.fn().mockRejectedValue(new Error("Network offline"));
    const adapter = createExtensionAdapter({ storage: mem.storage, fetchFn: offlineFetch });
    await expect(adapter.markSeen(1)).rejects.toThrow(/Offline or sync failed/);
    const revertedSnap = await adapter.readCachedFeed!();
    expect(revertedSnap.feed?.repos.find((r) => r.id === 1)?.unread).toBe(true);

    // Online markSeen sends Bearer token and persists optimistic seen state
    const onlineFetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ ...KNOWN_TOTALS_FEED.repos[0], unread: false, seen_label: "v2026.3.6" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
    );
    const onlineAdapter = createExtensionAdapter({ storage: mem.storage, fetchFn: onlineFetch });
    await onlineAdapter.markSeen(1);
    const seenSnap = await onlineAdapter.readCachedFeed!();
    expect(seenSnap.feed?.stats.unread_total).toBe(KNOWN_TOTALS_FEED.stats.unread_total - 1);
    expect(seenSnap.feed?.stats.p1_unread).toBe(KNOWN_TOTALS_FEED.stats.p1_unread - 1);
    expect(seenSnap.feed?.groups.find((g) => g.id === "core")?.unread_count).toBe(0);
    expect(onlineFetch).toHaveBeenCalledWith(
      "https://tracker.local/api/repos/1/seen",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({ Authorization: "Bearer bearer-tok" }),
      })
    );

    // Save preferences & extension settings: sync storage must contain ONLY lightweight non-secret config
    await onlineAdapter.savePreferences?.({ theme: "dark", viewMode: "compact", pageSize: 100 });
    await onlineAdapter.saveExtensionSettings?.({ serverUrl: "https://tracker.local", apiToken: "bearer-tok", refreshMinutes: 90 });
    expect(Object.keys(mem.syncData).sort()).toEqual(["pageSize", "refreshMinutes", "serverUrl", "theme", "viewMode"]);
    expect(mem.localData.apiToken).toBe("bearer-tok");
    expect(mem.syncData.pageSize).toBe(100);
    expect(mem.syncData).not.toHaveProperty("apiToken");
    expect(mem.syncData).not.toHaveProperty("repos");
    expect(mem.syncData).not.toHaveProperty("seen_map");
  });

  it("updates cached_feed and derived counts in place on patchRepo, excludeRepo, and deleteRepo", async () => {
    const mem = createMemoryStorage();
    mem.localData.cached_feed = JSON.parse(JSON.stringify(KNOWN_TOTALS_FEED));
    mem.syncData.serverUrl = "https://tracker.local";

    const patchedRepo = {
      ...KNOWN_TOTALS_FEED.repos.find((r) => r.id === 9)!,
      group: "dev",
      priority: 1 as const,
      origin: "custom+starred" as const,
      note: "Updated via drawer",
    };

    const restoredRepo = {
      ...KNOWN_TOTALS_FEED.repos.find((r) => r.id === 9)!,
      id: 99,
      origin: "starred" as const,
      unread: false,
      status: "ok",
    };

    const createdRepo = {
      ...KNOWN_TOTALS_FEED.repos.find((r) => r.id === 1)!,
      id: 100,
      full_name: "BurntSushi/ripgrep",
      origin: "custom" as const,
      group: "dev",
      priority: 1 as const,
      unread: false,
      status: "pending",
    };

    const fetchFn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/api/repos") && init?.method === "POST") {
        return new Response(JSON.stringify(createdRepo), {
          status: 201,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.endsWith("/api/repos/7/refresh")) {
        return new Response(
          JSON.stringify({
            ...KNOWN_TOTALS_FEED.repos.find((r) => r.id === 7)!,
            status: "ok",
            error: undefined,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url.endsWith("/api/repos/9")) {
        return new Response(JSON.stringify(patchedRepo), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.endsWith("/api/excluded/restore")) {
        return new Response(JSON.stringify(restoredRepo), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(JSON.stringify({ status: "ok" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });

    const adapter = createExtensionAdapter({ storage: mem.storage, fetchFn });

    await adapter.refreshRepo(7);
    let snap = await adapter.readCachedFeed!();
    expect(snap.feed?.repos.find((r) => r.id === 7)?.status).toBe("ok");
    expect(snap.feed?.stats.errors).toBe(0);

    await adapter.patchRepo(9, { group: "dev", priority: 1, note: "Updated via drawer" });
    snap = await adapter.readCachedFeed!();
    expect(snap.feed?.repos.find((r) => r.id === 9)?.note).toBe("Updated via drawer");
    expect(snap.feed?.stats.p1_unread).toBe(3);
    expect(snap.feed?.groups.find((g) => g.id === "dev")?.unread_count).toBe(2);
    expect(snap.feed?.groups.find((g) => g.id === "stars")?.unread_count).toBe(0);

    await adapter.excludeRepo(9, "No longer needed");
    snap = await adapter.readCachedFeed!();
    expect(snap.feed?.repos.find((r) => r.id === 9)).toBeUndefined();
    expect(snap.feed?.stats.visible_repos).toBe(8);
    expect(snap.feed?.stats.excluded_count).toBe(1);
    expect(snap.feed?.stats.p1_unread).toBe(2);

    const out = await adapter.restoreExcluded("owner/fresh-star");
    expect(out.id).toBe(99);
    snap = await adapter.readCachedFeed!();
    expect(snap.feed?.repos.find((r) => r.id === 99)?.full_name).toBe("owner/fresh-star");
    expect(snap.feed?.stats.excluded_count).toBe(0);
    expect(snap.feed?.stats.visible_repos).toBe(9);
    expect(fetchFn).toHaveBeenCalledWith(
      "https://tracker.local/api/excluded/restore",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ full_name: "owner/fresh-star" }),
      })
    );

    await adapter.deleteRepo(8);
    snap = await adapter.readCachedFeed!();
    expect(snap.feed?.repos.find((r) => r.id === 8)).toBeUndefined();
    expect(snap.feed?.stats.visible_repos).toBe(8);

    const added = await adapter.createRepo({
      repo: "BurntSushi/ripgrep",
      group: "dev",
      priority: 1,
      track_mode: "auto",
      include_prereleases: false,
    });
    expect(added.id).toBe(100);
    snap = await adapter.readCachedFeed!();
    expect(snap.feed?.repos.find((r) => r.id === 100)?.full_name).toBe("BurntSushi/ripgrep");
    expect(snap.feed?.stats.visible_repos).toBe(9);
  });

  it("keeps gist_count in cached_feed across createRepo, excludeRepo, and deleteRepo of gists", async () => {
    const mem = createMemoryStorage();
    mem.localData.cached_feed = JSON.parse(JSON.stringify(KNOWN_TOTALS_FEED));
    mem.syncData.serverUrl = "https://tracker.local";

    const gist = {
      ...KNOWN_TOTALS_FEED.repos.find((r) => r.id === 1)!,
      id: 200,
      kind: "gist" as const,
      full_name: "octocat/a1b2c3d4e5f60718293a4b5c6d7e8f90",
      origin: "starred" as const,
      track_mode: "commit" as const,
      status: "ok",
    };
    const fetchFn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/api/repos") && init?.method === "POST") {
        return new Response(JSON.stringify(gist), { status: 201, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify({ status: "ok" }), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    const adapter = createExtensionAdapter({ storage: mem.storage, fetchFn });

    await adapter.createRepo({
      repo: "https://gist.github.com/octocat/a1b2c3d4e5f60718293a4b5c6d7e8f90",
      group: "stars",
      priority: 2,
      track_mode: "commit",
      include_prereleases: false,
    });
    let snap = await adapter.readCachedFeed!();
    expect(snap.feed?.stats.gist_count).toBe(1);

    await adapter.excludeRepo(200, "noisy");
    snap = await adapter.readCachedFeed!();
    expect(snap.feed?.stats.gist_count).toBe(0);
    expect(snap.feed?.stats.excluded_count).toBe(1);

    await adapter.createRepo({
      repo: "octocat/a1b2c3d4e5f60718293a4b5c6d7e8f90",
      group: "stars",
      priority: 2,
      track_mode: "commit",
      include_prereleases: false,
    });
    await adapter.deleteRepo(200);
    snap = await adapter.readCachedFeed!();
    expect(snap.feed?.stats.gist_count).toBe(0);
  });

  it("caches only default page-1 snapshots, invalidates ETag on pageSize change, fetches page > 1/filters live, and supports notification repos + filter bulk seen", async () => {
    const mem = createMemoryStorage();
    mem.syncData.serverUrl = "https://tracker.local";

    const page1Feed = {
      ...JSON.parse(JSON.stringify(KNOWN_TOTALS_FEED)),
      pagination: { page: 1, page_size: 50, total_items: 60, total_pages: 2, filtered_unread_count: 5 },
    };
    const page2Feed = {
      ...JSON.parse(JSON.stringify(KNOWN_TOTALS_FEED)),
      repos: [],
      pagination: { page: 2, page_size: 50, total_items: 60, total_pages: 2, filtered_unread_count: 5 },
    };

    const fetchFn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/api/notifications/repos")) {
        return new Response(
          JSON.stringify({
            repos: [
              { id: 1, full_name: "Devolutions/UniGetUI", kind: "repo", group: "core", priority: 1, archived: false },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url.endsWith("/api/seen/bulk") && init?.method === "POST") {
        return new Response(JSON.stringify({ marked_count: 1 }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.includes("page=2")) {
        return new Response(JSON.stringify(page2Feed), {
          status: 200,
          headers: { "Content-Type": "application/json", ETag: '"etag-page2"' },
        });
      }
      if (url.includes("q=mise")) {
        return new Response(JSON.stringify(page2Feed), {
          status: 200,
          headers: { "Content-Type": "application/json", ETag: '"etag-filtered"' },
        });
      }
      return new Response(JSON.stringify(page1Feed), {
        status: 200,
        headers: { "Content-Type": "application/json", ETag: '"etag-50"' },
      });
    });

    const adapter = createExtensionAdapter({ storage: mem.storage, fetchFn });

    // Persist pageSize = 50 -> default page-1 feed fetches ?page=1&page_size=50 and caches it
    await adapter.savePreferences?.({ pageSize: 50 });
    const loadedPrefs = await adapter.loadPreferences?.();
    expect(loadedPrefs?.pageSize).toBe(50);

    await adapter.fetchFeed({ page: 1, page_size: 50 });
    expect(fetchFn).toHaveBeenCalledWith(
      "https://tracker.local/api/feed?page=1&page_size=50",
      expect.any(Object)
    );
    expect(mem.localData.cached_etag).toBe('"etag-50"');

    // Fetching page 2 or filtered query hits server directly WITHOUT overwriting page-1 cache/ETag
    const p2 = await adapter.fetchFeed({ page: 2, page_size: 50 });
    expect(p2.pagination.page).toBe(2);
    await adapter.fetchFeed({ page: 1, page_size: 50, q: "mise" });
    expect(mem.localData.cached_etag).toBe('"etag-50"');
    expect((mem.localData.cached_feed as typeof page1Feed).pagination.page).toBe(1);

    // Changing pageSize clears stale cached_etag
    await adapter.savePreferences?.({ pageSize: 100 });
    expect(mem.localData.cached_etag).toBe("");

    // fetchNotificationRepos + filter-scoped bulkMarkSeen work cleanly
    const options = await adapter.fetchNotificationRepos();
    expect(options).toHaveLength(1);
    expect(options[0].full_name).toBe("Devolutions/UniGetUI");

    await adapter.bulkMarkSeen({ filter: { group: "core" } });
    const snapAfterBulk = await adapter.readCachedFeed!();
    expect(snapAfterBulk.feed?.repos.find((r) => r.group === "core")?.unread).toBe(false);
    expect(snapAfterBulk.feed?.repos.find((r) => r.id === 2)?.unread).toBe(true);

    // Multi-page cached page 1 clears cross-page filtered_unread_count optimistically on empty default filter
    mem.localData.cached_feed = {
      ...JSON.parse(JSON.stringify(KNOWN_TOTALS_FEED)),
      pagination: { page: 1, page_size: 50, total_items: 60, total_pages: 2, filtered_unread_count: 25 },
    };
    await adapter.bulkMarkSeen({ filter: {} });
    const snapMulti = await adapter.readCachedFeed!();
    expect(snapMulti.feed?.pagination.filtered_unread_count).toBe(0);
    expect(snapMulti.feed?.stats.unread_total).toBe(0);

    // Persists dismissedAppVersion without clobbering existing preferences
    await adapter.savePreferences?.({ dismissedAppVersion: "v1.1.0" });
    const prefsAfterDismiss = await adapter.loadPreferences?.();
    expect(prefsAfterDismiss?.dismissedAppVersion).toBe("v1.1.0");
    expect(prefsAfterDismiss?.pageSize).toBe(100);
  });

  it("queries real /api/auth/status with local Bearer token, validates login before persisting, clears cache on 401/logout, and keeps cache offline", async () => {
    const mem = createMemoryStorage();
    mem.syncData.serverUrl = "https://wrong.local";
    mem.localData.apiToken = "stale-tok";
    mem.localData.cached_feed = JSON.parse(JSON.stringify(KNOWN_TOTALS_FEED));
    mem.localData.cached_etag = '"old-etag"';

    const fetchFn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const authHeader = (init?.headers as Record<string, string> | undefined)?.Authorization;
      if (url === "https://wrong.local/api/auth/status") {
        if (authHeader === "Bearer valid-tok") {
          return new Response(JSON.stringify({ enabled: true, authenticated: true }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        return new Response(JSON.stringify({ enabled: true, authenticated: false }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url === "https://open.local/api/auth/status") {
        return new Response(JSON.stringify({ enabled: false, authenticated: true }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url === "https://unreachable.local/api/auth/status") {
        throw new Error("Network failure");
      }
      return new Response(JSON.stringify({ error: "unauthorized" }), { status: 401 });
    });

    const adapter = createExtensionAdapter({ storage: mem.storage, fetchFn });

    // Unauthenticated status clears cached feed & etag while keeping serverUrl
    const statusBefore = await adapter.getAuthStatus();
    expect(statusBefore).toEqual({ enabled: true, authenticated: false });
    expect(mem.localData.cached_feed).toBeUndefined();
    expect(mem.localData.cached_etag).toBeUndefined();

    // Invalid token login throws and preserves previous serverUrl and token
    await expect(adapter.login("bad-tok", { serverUrl: "https://wrong.local" })).rejects.toThrow(
      "Invalid Access token (AUTH_TOKEN)"
    );
    expect(mem.syncData.serverUrl).toBe("https://wrong.local");
    expect(mem.localData.apiToken).toBe("stale-tok");

    // Empty token on auth-enabled server throws required message
    await expect(adapter.login("", { serverUrl: "https://wrong.local" })).rejects.toThrow(
      "Access token (AUTH_TOKEN) is required"
    );

    // Unreachable server throws and leaves saved settings untouched
    await expect(adapter.login("valid-tok", { serverUrl: "https://unreachable.local/" })).rejects.toThrow(
      "Cannot reach server at https://unreachable.local"
    );
    expect(mem.syncData.serverUrl).toBe("https://wrong.local");

    // Valid login updates serverUrl (sync) and apiToken (local), and resets stale cache/etag
    const okLogin = await adapter.login("  valid-tok  ", { serverUrl: "https://wrong.local/" });
    expect(okLogin).toEqual({ enabled: true, authenticated: true });
    expect(mem.syncData.serverUrl).toBe("https://wrong.local");
    expect(mem.syncData.apiToken).toBeUndefined();
    expect(mem.localData.apiToken).toBe("valid-tok");

    const connCfg = await adapter.getExtensionSettings!();
    expect(connCfg.serverUrl).toBe("https://wrong.local");
    expect(connCfg.apiToken).toBe("valid-tok");

    // Logout clears local secret and cache while retaining serverUrl
    mem.localData.cached_feed = JSON.parse(JSON.stringify(KNOWN_TOTALS_FEED));
    mem.localData.cached_etag = '"etag-x"';
    mem.localData.last_fetch_error = "stale err";
    await adapter.logout();
    expect(mem.localData.apiToken).toBeUndefined();
    expect(mem.localData.cached_feed).toBeUndefined();
    expect(mem.localData.cached_etag).toBeUndefined();
    expect(mem.localData.last_fetch_error).toBeUndefined();
    expect(mem.syncData.serverUrl).toBe("https://wrong.local");

    // Switching to an auth-disabled server allows empty token and succeeds
    const openLogin = await adapter.login("", { serverUrl: "https://open.local/" });
    expect(openLogin).toEqual({ enabled: false, authenticated: true });
    expect(mem.syncData.serverUrl).toBe("https://open.local");
    expect(mem.localData.apiToken).toBeUndefined();

    // 401 in background refresh clears cached_feed & cached_etag and sets Access token error message; offline preserves cached_feed
    mem.localData.cached_feed = JSON.parse(JSON.stringify(KNOWN_TOTALS_FEED));
    mem.localData.cached_etag = '"keep-until-401"';
    const fetchNetworkErr = vi.fn().mockRejectedValue(new Error("Offline"));
    const offlineOut = await refreshCachedFeed(mem.storage, fetchNetworkErr);
    expect(offlineOut.status).toBe("error");
    expect(mem.localData.cached_feed).toBeDefined();
    expect(mem.localData.cached_etag).toBe('"keep-until-401"');

    const fetch401 = vi.fn().mockResolvedValue(new Response(null, { status: 401 }));
    const unauthOut = await refreshCachedFeed(mem.storage, fetch401);
    expect(unauthOut).toEqual({ status: "error", error: "Unauthorized: verify Access token (AUTH_TOKEN)" });
    expect(mem.localData.cached_feed).toBeUndefined();
    expect(mem.localData.cached_etag).toBeUndefined();

    // HTTP 401 on /api/auth/status clears local cache and reports unauthenticated
    mem.localData.cached_feed = JSON.parse(JSON.stringify(KNOWN_TOTALS_FEED));
    mem.localData.cached_etag = '"etag-before-401-status"';
    const statusAdapter = createExtensionAdapter({ storage: mem.storage, fetchFn: fetch401 });
    expect(await statusAdapter.getAuthStatus()).toEqual({ enabled: true, authenticated: false });
    expect(mem.localData.cached_feed).toBeUndefined();
    expect(mem.localData.cached_etag).toBeUndefined();
  });

  it("fetchStarGrowth requests /api/repos/:id/star-growth (with ?force=1 when requested) and handles offline errors", async () => {
    const mem = createMemoryStorage();
    mem.syncData.serverUrl = "https://tracker.local";
    mem.localData.apiToken = "secret-bearer";
    mem.localData.cached_feed = JSON.parse(JSON.stringify(KNOWN_TOTALS_FEED));

    const payload = {
      repo_id: 1,
      current_stars: 27500,
      source: "github_history",
      as_of_date: "2026-12-03",
      windows: {
        d1: { delta: 12, percent: 0.1 },
        d7: { delta: 72, percent: 0.3 },
        d30: { delta: 192, percent: 0.7 },
      },
      daily_series: [{ date: "2026-12-03", delta: 12 }],
    };

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify(payload), { status: 200, headers: { "Content-Type": "application/json" } }))
      .mockResolvedValueOnce(new Response(JSON.stringify(payload), { status: 200, headers: { "Content-Type": "application/json" } }))
      .mockRejectedValueOnce(new Error("Network error"));

    const adapter = createExtensionAdapter({ storage: mem.storage, fetchFn: fetchMock });

    const res = await adapter.fetchStarGrowth(1);
    expect(res.source).toBe("github_history");
    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      "https://tracker.local/api/repos/1/star-growth",
      expect.objectContaining({ headers: expect.objectContaining({ Authorization: "Bearer secret-bearer" }) })
    );

    await adapter.fetchStarGrowth(1, { force: true });
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      "https://tracker.local/api/repos/1/star-growth?force=1",
      expect.anything()
    );

    await expect(adapter.fetchStarGrowth(1)).rejects.toThrow("Network error");
    expect(mem.localData.cached_feed).toBeDefined();
  });
});
