import {
  serializeFeedQueryParams,
  type AuthStatus,
  type BulkSeenInput,
  type ClientPreferences,
  type CreateRepoInput,
  type ExcludedRepo,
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

const PREFS_KEY = "foss_tracker_ui_prefs";

async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const resp = await fetch(path, {
    credentials: "same-origin",
    ...init,
    headers: {
      ...(init?.body && typeof init.body === "string" && !init.headers ? { "Content-Type": "application/json" } : {}),
      ...(init?.headers ?? {}),
    },
  });
  if (resp.status === 401) {
    throw new Error("Unauthorized");
  }
  if (!resp.ok) {
    let msg = `HTTP ${resp.status}`;
    try {
      const errBody = (await resp.json()) as { error?: string };
      if (errBody.error) msg = errBody.error;
    } catch {
      // ignore non-json error body
    }
    throw new Error(msg);
  }
  const ct = resp.headers.get("content-type") ?? "";
  if (ct.includes("application/json")) {
    return (await resp.json()) as T;
  }
  return (await resp.text()) as unknown as T;
}

export function createWebAdapter(): RuntimeAdapter {
  return {
    kind: "web",
    fetchFeed(query?: FeedQuery) {
      const params = serializeFeedQueryParams(query);
      const qs = params.toString();
      return apiFetch<FeedResponse>(`/api/feed${qs ? `?${qs}` : ""}`);
    },
    async fetchUpdates(repoId: number) {
      const res = await apiFetch<{ updates: Update[] }>(`/api/repos/${repoId}/updates`);
      return res.updates;
    },
    fetchStarGrowth(repoId: number, options?: { force?: boolean }) {
      const qs = options?.force ? "?force=1" : "";
      return apiFetch<StarGrowthResponse>(`/api/repos/${repoId}/star-growth${qs}`);
    },
    async fetchNotificationRepos() {
      const res = await apiFetch<{ repos: NotificationRepoOption[] }>("/api/notifications/repos");
      return res.repos;
    },
    triggerSync() {
      return apiFetch<SyncRun>("/api/sync", { method: "POST" });
    },
    refreshRepo(repoId: number) {
      return apiFetch<TrackedRepo>(`/api/repos/${repoId}/refresh`, { method: "POST" });
    },
    markSeen(repoId: number) {
      return apiFetch<TrackedRepo>(`/api/repos/${repoId}/seen`, { method: "POST" });
    },
    async bulkMarkSeen(input: BulkSeenInput) {
      const res = await apiFetch<{ marked_count: number }>("/api/seen/bulk", {
        method: "POST",
        body: JSON.stringify(input),
      });
      return res.marked_count;
    },
    createRepo(input: CreateRepoInput) {
      return apiFetch<TrackedRepo>("/api/repos", {
        method: "POST",
        body: JSON.stringify(input),
      });
    },
    patchRepo(repoId: number, patch: PatchRepoInput) {
      return apiFetch<TrackedRepo>(`/api/repos/${repoId}`, {
        method: "PATCH",
        body: JSON.stringify(patch),
      });
    },
    async deleteRepo(repoId: number) {
      await apiFetch(`/api/repos/${repoId}`, { method: "DELETE" });
    },
    async excludeRepo(repoId: number, reason?: string) {
      await apiFetch(`/api/repos/${repoId}/exclude`, {
        method: "POST",
        body: JSON.stringify({ reason: reason ?? "" }),
      });
    },
    async fetchExcluded() {
      const res = await apiFetch<{ excluded: ExcludedRepo[] }>("/api/excluded");
      return res.excluded;
    },
    restoreExcluded(fullName: string) {
      return apiFetch<TrackedRepo>("/api/excluded/restore", {
        method: "POST",
        body: JSON.stringify({ full_name: fullName }),
      });
    },
    createGroup(group) {
      return apiFetch<Group>("/api/groups", {
        method: "POST",
        body: JSON.stringify(group),
      });
    },
    patchGroup(id, patch) {
      return apiFetch<Group>(`/api/groups/${encodeURIComponent(id)}`, {
        method: "PATCH",
        body: JSON.stringify(patch),
      });
    },
    async deleteGroup(id, reassignTo) {
      const q = reassignTo ? `?reassign_to=${encodeURIComponent(reassignTo)}` : "";
      await apiFetch(`/api/groups/${encodeURIComponent(id)}${q}`, { method: "DELETE" });
    },
    fetchSettings() {
      return apiFetch<Settings>("/api/settings");
    },
    patchSettings(patch) {
      return apiFetch<Settings>("/api/settings", {
        method: "PATCH",
        body: JSON.stringify(patch),
      });
    },
    async importConfigYAML(yamlText: string) {
      await apiFetch("/api/config/import", {
        method: "POST",
        headers: { "Content-Type": "application/yaml" },
        body: yamlText,
      });
    },
    exportConfigYAML() {
      return apiFetch<string>("/api/config/export");
    },
    async fetchNotificationChannels() {
      const res = await apiFetch<{ channels: NotificationChannel[] }>("/api/notifications/channels");
      return res.channels;
    },
    createNotificationChannel(input: NotificationChannelInput) {
      return apiFetch<NotificationChannel>("/api/notifications/channels", {
        method: "POST",
        body: JSON.stringify(input),
      });
    },
    updateNotificationChannel(id: number, patch: NotificationChannelPatch) {
      return apiFetch<NotificationChannel>(`/api/notifications/channels/${id}`, {
        method: "PATCH",
        body: JSON.stringify(patch),
      });
    },
    async deleteNotificationChannel(id: number) {
      await apiFetch(`/api/notifications/channels/${id}`, { method: "DELETE" });
    },
    testNotificationChannel(input: NotificationTestInput) {
      return apiFetch<NotificationTestResult>("/api/notifications/test", {
        method: "POST",
        body: JSON.stringify(input),
      });
    },
    async fetchNotificationDeliveries(channelId: number) {
      const res = await apiFetch<{ deliveries: NotificationDelivery[] }>(`/api/notifications/channels/${channelId}/deliveries`);
      return res.deliveries;
    },
    getAuthStatus() {
      return apiFetch<AuthStatus>("/api/auth/status");
    },
    login(token: string) {
      return apiFetch<AuthStatus>("/api/auth/login", {
        method: "POST",
        body: JSON.stringify({ token }),
      });
    },
    async logout() {
      await apiFetch("/api/auth/logout", { method: "POST" });
    },
    async loadPreferences() {
      try {
        const raw = localStorage.getItem(PREFS_KEY);
        if (!raw) return {};
        return JSON.parse(raw) as ClientPreferences;
      } catch {
        return {};
      }
    },
    async savePreferences(prefs) {
      try {
        const raw = localStorage.getItem(PREFS_KEY);
        const existing = raw ? (JSON.parse(raw) as ClientPreferences) : {};
        localStorage.setItem(PREFS_KEY, JSON.stringify({ ...existing, ...prefs }));
      } catch {
        // ignore storage restrictions
      }
    },
    readPageParam() {
      if (typeof window === "undefined") return 1;
      const raw = new URLSearchParams(window.location.search).get("page");
      const parsed = raw ? Number(raw) : 1;
      return Number.isInteger(parsed) && parsed > 1 ? parsed : 1;
    },
    writePageParam(nextPage: number, mode: "push" | "replace") {
      if (typeof window === "undefined") return;
      const url = new URL(window.location.href);
      if (nextPage > 1) {
        url.searchParams.set("page", String(nextPage));
      } else {
        url.searchParams.delete("page");
      }
      const nextHref = `${url.pathname}${url.search}${url.hash}`;
      const currentHref = `${window.location.pathname}${window.location.search}${window.location.hash}`;
      if (nextHref !== currentHref) {
        if (mode === "push") {
          window.history.pushState(null, "", nextHref);
        } else {
          window.history.replaceState(null, "", nextHref);
        }
      }
    },
    subscribePageParam(onChange: (nextPage: number) => void) {
      if (typeof window === "undefined") return () => undefined;
      const onPopState = () => {
        const raw = new URLSearchParams(window.location.search).get("page");
        const parsed = raw ? Number(raw) : 1;
        onChange(Number.isInteger(parsed) && parsed > 1 ? parsed : 1);
      };
      window.addEventListener("popstate", onPopState);
      return () => window.removeEventListener("popstate", onPopState);
    },
  };
}
