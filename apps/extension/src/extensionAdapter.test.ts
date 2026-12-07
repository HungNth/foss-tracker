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
    mem.syncData.apiToken = "secret-bearer";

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
      "https://tracker.local/api/feed",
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
    mem.syncData.apiToken = "bearer-tok";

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

    // Save preferences & extension settings: sync storage must contain ONLY lightweight config
    await onlineAdapter.savePreferences?.({ theme: "dark", viewMode: "compact" });
    await onlineAdapter.saveExtensionSettings?.({ serverUrl: "https://tracker.local", apiToken: "bearer-tok", refreshMinutes: 90 });
    expect(Object.keys(mem.syncData).sort()).toEqual(["apiToken", "refreshMinutes", "serverUrl", "theme", "viewMode"]);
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
});
