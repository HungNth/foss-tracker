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
});
