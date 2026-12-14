import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { App } from "./components/App";
import { useBodyScrollLock } from "./components/useBodyScrollLock";
import {
  ARCHIVED_STAR_FIXTURE_REPO,
  EXPECTED_KNOWN_TOTALS,
  FIXTURE_NOW,
  GIST_FIXTURE_REPO,
  KNOWN_TOTALS_FEED,
  KNOWN_TOTALS_UPDATES,
} from "./fixture";
import {
  DEFAULT_FEED_PAGE_SIZE,
  type AuthStatus,
  type BulkSeenInput,
  type CreateRepoInput,
  type ExcludedRepo,
  type FeedQuery,
  type FeedResponse,
  type Group,
  type NotificationChannel,
  type NotificationDelivery,
  type NotificationRepoOption,
  type PatchRepoInput,
  type RuntimeAdapter,
  type Settings,
  type StarGrowthResponse,
  type SyncRun,
  type TrackedRepo,
  type Update,
} from "./types";
import { normalizePageSize } from "./pageSize";
import { channelRuleMatchesRepo, isDefaultFeedQuery, looksLikeGist, matchesFeedFilter, normalizeHomepageInput, resolveRepositoryUrl } from "./utils";

function cloneFeed(feed: FeedResponse): FeedResponse {
  return JSON.parse(JSON.stringify(feed)) as FeedResponse;
}

function recomputeStats(feed: FeedResponse, excludedCount?: number): FeedResponse {
  const groups = feed.groups.map((g) => ({ ...g, unread_count: 0, total_count: 0 }));
  const byId = Object.fromEntries(groups.map((g) => [g.id, g]));
  let visible = 0;
  let archivedHidden = 0;
  let unread = 0;
  let p1Total = 0;
  let p1Unread = 0;
  let stale = 0;
  let errors = 0;
  const byKind: Record<string, number> = { release: 0, tag: 0, commit: 0 };

  for (const r of feed.repos) {
    if (r.archived && r.origin === "starred") {
      archivedHidden++;
    }
    visible++;
    if (r.unread) unread++;
    if (r.priority === 1) {
      p1Total++;
      if (r.unread) p1Unread++;
    }
    if (r.stale_release) stale++;
    if (r.status === "error") errors++;
    if (r.latest) byKind[r.latest.kind] = (byKind[r.latest.kind] ?? 0) + 1;
    if (byId[r.group]) {
      byId[r.group].total_count++;
      if (r.unread) byId[r.group].unread_count++;
    }
  }

  return {
    ...feed,
    groups,
    stats: {
      total_repos: feed.repos.length,
      visible_repos: visible,
      archived_hidden: archivedHidden,
      excluded_count: excludedCount ?? feed.stats.excluded_count ?? 0,
      gist_count: feed.repos.filter((r) => r.kind === "gist").length,
      unread_total: unread,
      p1_total: p1Total,
      p1_unread: p1Unread,
      stale_releases: stale,
      by_kind: byKind,
      errors,
    },
  };
}

export function createTestAdapter(initial: FeedResponse = KNOWN_TOTALS_FEED): {
  adapter: RuntimeAdapter;
  state: {
    feed: FeedResponse;
    syncCount: number;
    channels: NotificationChannel[];
    deliveries: Record<number, NotificationDelivery[]>;
    starGrowth: Record<number, StarGrowthResponse>;
  };
} {
  const state = {
    feed: cloneFeed(initial),
    updates: JSON.parse(JSON.stringify(KNOWN_TOTALS_UPDATES)) as Record<number, Update[]>,
    excluded: [] as ExcludedRepo[],
    channels: [] as NotificationChannel[],
    deliveries: {} as Record<number, NotificationDelivery[]>,
    starGrowth: {} as Record<number, StarGrowthResponse>,
    settings: {
      stars_enabled: true,
      stars_default_group: "stars",
      stars_default_priority: 3 as const,
      exclude_private: true,
      sync_interval_minutes: 180,
    } as Settings,
    auth: { enabled: false, authenticated: true } as AuthStatus,
    syncCount: 0,
  };

  function recomputeChannelCounts(ch: NotificationChannel): NotificationChannel {
    const matched = state.feed.repos.filter((r) => channelRuleMatchesRepo(ch, r)).length;
    const latest = (state.deliveries[ch.id] ?? [])[0];
    return {
      ...ch,
      matched_repo_count: matched,
      last_status: latest?.status ?? "",
      last_sent_at: latest?.created_at,
      last_error: latest?.error_message,
    };
  }

  function refreshFeedNotifSummary() {
    const enabled = state.channels.filter((c) => c.enabled);
    const failing = enabled.filter((c) => recomputeChannelCounts(c).last_status === "failed").length;
    state.feed.notifications_summary = {
      total_channels: state.channels.length,
      enabled_channels: enabled.length,
      failing_channels: failing,
    };
  }

  function filterVisibleAndSort(query?: FeedQuery): { allVisible: TrackedRepo[]; matching: TrackedRepo[] } {
    const includeArchivedStars = query?.archived === "all";
    const allRepos = cloneFeed(state.feed).repos;
    if (includeArchivedStars && !allRepos.some((r) => r.id === ARCHIVED_STAR_FIXTURE_REPO.id)) {
      allRepos.push(JSON.parse(JSON.stringify(ARCHIVED_STAR_FIXTURE_REPO)) as TrackedRepo);
    }

    const allVisible = allRepos.filter((r) => !(r.archived && r.origin === "starred" && !includeArchivedStars));
    const matching = allVisible.filter((r) => matchesFeedFilter(r, query, FIXTURE_NOW));

    const sortMode = query?.sort ?? "priority";
    const starsAsc = query?.order === "asc";
    matching.sort((a, b) => {
      if (sortMode === "stars") {
        const aGist = a.kind === "gist";
        const bGist = b.kind === "gist";
        if (aGist !== bGist) return aGist ? 1 : -1;
        if (!aGist && a.stars !== b.stars) {
          return starsAsc ? a.stars - b.stars : b.stars - a.stars;
        }
      } else if (sortMode !== "recent" && a.priority !== b.priority) {
        return a.priority - b.priority;
      }
      const ta = a.latest?.published_at ? Date.parse(a.latest.published_at) : 0;
      const tb = b.latest?.published_at ? Date.parse(b.latest.published_at) : 0;
      if (tb !== ta) return tb - ta;
      return a.full_name.toLowerCase().localeCompare(b.full_name.toLowerCase());
    });

    return { allVisible, matching };
  }

  const adapter: RuntimeAdapter = {
    kind: "web",
    async fetchFeed(query?: FeedQuery) {
      const f = cloneFeed(state.feed);
      if (query?.archived === "all" && !f.repos.some((r) => r.id === ARCHIVED_STAR_FIXTURE_REPO.id)) {
        f.repos.push(JSON.parse(JSON.stringify(ARCHIVED_STAR_FIXTURE_REPO)) as TrackedRepo);
      }
      const computed = recomputeStats(f, state.excluded.length);
      const { matching } = filterVisibleAndSort(query);
      const pageSize = query?.page_size ? normalizePageSize(query.page_size) : DEFAULT_FEED_PAGE_SIZE;
      const totalItems = matching.length;
      const totalPages = totalItems > 0 ? Math.ceil(totalItems / pageSize) : 0;
      const requestedPage = Math.max(1, query?.page ?? 1);
      const effectivePage = totalItems > 0 ? Math.min(requestedPage, totalPages) : 1;
      const start = (effectivePage - 1) * pageSize;
      const pageSlice = matching.slice(start, start + pageSize).map((r) => ({
        ...r,
        latest: r.latest ? { ...r.latest, body: "" } : undefined,
      }));
      const filteredUnreadCount = matching.filter((r) => r.unread).length;

      return {
        ...computed,
        pagination: {
          page: effectivePage,
          page_size: pageSize,
          total_items: totalItems,
          total_pages: totalPages,
          filtered_unread_count: filteredUnreadCount,
        },
        repos: pageSlice,
      };
    },
    async fetchUpdates(repoId) {
      return state.updates[repoId] ?? [];
    },
    async fetchStarGrowth(repoId, options) {
      void options;
      const custom = state.starGrowth[repoId];
      if (custom) return custom;
      const repo = state.feed.repos.find((r) => r.id === repoId);
      if (!repo || repo.kind === "gist") throw new Error("not found");
      return {
        repo_id: repoId,
        current_stars: repo.stars,
        source: "unavailable",
        windows: {
          d1: { delta: null, percent: null },
          d7: { delta: null, percent: null },
          d30: { delta: null, percent: null },
        },
        daily_series: [],
      };
    },
    async fetchNotificationRepos(): Promise<NotificationRepoOption[]> {
      return [...state.feed.repos]
        .sort((a, b) => a.full_name.toLowerCase().localeCompare(b.full_name.toLowerCase()))
        .map((r) => ({
          id: r.id,
          full_name: r.full_name,
          kind: r.kind,
          group: r.group,
          priority: r.priority,
          archived: r.archived,
          notifications_muted: r.notifications_muted,
        }));
    },
    async triggerSync(): Promise<SyncRun> {
      state.syncCount++;
      return {
        id: state.syncCount + 1,
        status: "ok",
        trigger: "manual",
        started_at: FIXTURE_NOW.toISOString(),
        finished_at: FIXTURE_NOW.toISOString(),
        repos_checked: state.feed.repos.length,
        errors_count: 0,
      };
    },
    async refreshRepo(repoId) {
      const repo = state.feed.repos.find((r) => r.id === repoId);
      if (!repo) throw new Error("Not found");
      repo.status = "ok";
      repo.error = undefined;
      return repo;
    },
    async markSeen(repoId) {
      const repo = state.feed.repos.find((r) => r.id === repoId);
      if (!repo) throw new Error("Not found");
      repo.seen_label = repo.latest?.label ?? "";
      repo.unread = false;
      state.feed = recomputeStats(state.feed);
      return repo;
    },
    async bulkMarkSeen(input: BulkSeenInput) {
      let count = 0;
      const filterIDs = input.filter
        ? new Set(filterVisibleAndSort(input.filter).matching.map((r) => r.id))
        : null;
      for (const r of state.feed.repos) {
        const match = input.repo_ids
          ? input.repo_ids.includes(r.id)
          : filterIDs
            ? filterIDs.has(r.id)
            : input.group
              ? r.group === input.group
              : Boolean(input.all);
        if (match && r.unread) {
          r.seen_label = r.latest?.label ?? "";
          r.unread = false;
          count++;
        }
      }
      state.feed = recomputeStats(state.feed);
      return count;
    },
    async createRepo(input: CreateRepoInput) {
      const nextId = Math.max(0, ...state.feed.repos.map((r) => r.id)) + 1;
      const isGistInput = looksLikeGist(input.repo);
      const fullName = isGistInput ? input.repo.replace(/^https?:\/\/gist\.github\.com\//, "").split("#")[0] : input.repo;
      const created: TrackedRepo = {
        id: nextId,
        kind: isGistInput ? "gist" : "repo",
        full_name: fullName,
        html_url: `https://${isGistInput ? "gist.github.com" : "github.com"}/${fullName}`,
        stars: 0,
        archived: false,
        is_private: false,
        group: input.group,
        priority: input.priority,
        origin: "custom",
        track_mode: input.track_mode,
        include_prereleases: input.include_prereleases,
        branch_override: input.branch_override,
        update_cmd: input.update_cmd,
        note: input.note,
        stale_release: false,
        unread: false,
        status: "pending",
      };
      state.excluded = state.excluded.filter((e) => e.full_name.toLowerCase() !== fullName.toLowerCase());
      state.feed.repos.push(created);
      state.feed = recomputeStats(state.feed, state.excluded.length);
      return created;
    },
    async patchRepo(repoId, patch: PatchRepoInput) {
      const repo = state.feed.repos.find((r) => r.id === repoId);
      if (!repo) throw new Error("Not found");
      if (patch.notification_channel_ids) {
        const pins = new Set(patch.notification_channel_ids);
        state.channels = state.channels.map((ch) => ({
          ...ch,
          rule_repo_ids: pins.has(ch.id)
            ? Array.from(new Set([...ch.rule_repo_ids, repoId]))
            : ch.rule_repo_ids.filter((id) => id !== repoId),
        }));
      }
      const { notification_channel_ids: _ignored, ...rest } = patch;
      if (rest.homepage_override !== undefined) {
        const res = normalizeHomepageInput(rest.homepage_override);
        if (res.error) throw new Error(res.error);
        rest.homepage_override = res.value;
      }
      Object.assign(repo, rest);
      const hasConfigField =
        patch.group !== undefined ||
        patch.priority !== undefined ||
        patch.track_mode !== undefined ||
        patch.include_prereleases !== undefined ||
        patch.branch_override !== undefined ||
        patch.homepage_override !== undefined ||
        patch.update_cmd !== undefined ||
        patch.note !== undefined;
      if (hasConfigField && repo.origin === "starred") repo.origin = "custom+starred";
      return repo;
    },
    async deleteRepo(repoId) {
      state.feed.repos = state.feed.repos.filter((r) => r.id !== repoId);
    },
    async excludeRepo(repoId, reason) {
      const repo = state.feed.repos.find((r) => r.id === repoId);
      if (!repo) return;
      state.excluded.push({ kind: repo.kind, full_name: repo.full_name, reason, excluded_at: FIXTURE_NOW.toISOString() });
      state.feed.repos = state.feed.repos.filter((r) => r.id !== repoId);
      state.feed = recomputeStats(state.feed, state.excluded.length);
    },
    async fetchExcluded() {
      return state.excluded;
    },
    async restoreExcluded(fullName) {
      const target = state.excluded.find((e) => e.full_name.toLowerCase() === fullName.toLowerCase());
      if (!target) throw new Error("not found");
      state.excluded = state.excluded.filter((e) => e.full_name.toLowerCase() !== fullName.toLowerCase());
      const nextId = Math.max(0, ...state.feed.repos.map((r) => r.id)) + 1;
      const restored: TrackedRepo = {
        id: nextId,
        kind: target.kind,
        full_name: target.full_name,
        html_url: `https://${target.kind === "gist" ? "gist.github.com" : "github.com"}/${target.full_name}`,
        stars: 120,
        archived: false,
        is_private: false,
        group: state.settings.stars_default_group,
        priority: state.settings.stars_default_priority,
        origin: "starred",
        track_mode: "auto",
        include_prereleases: false,
        stale_release: false,
        unread: false,
        status: "ok",
        latest: {
          kind: "release",
          label: "v1.0.3",
          title: `${target.full_name} v1.0.3`,
          published_at: FIXTURE_NOW.toISOString(),
          url: `https://github.com/${target.full_name}/releases/tag/v1.0.3`,
          is_prerelease: false,
        },
      };
      state.feed.repos.push(restored);
      state.feed = recomputeStats(state.feed, state.excluded.length);
      return restored;
    },
    async createGroup(g) {
      const created: Group = { ...g, unread_count: 0, total_count: 0 };
      state.feed.groups.push(created);
      return created;
    },
    async patchGroup(id, patch) {
      const g = state.feed.groups.find((x) => x.id === id);
      if (!g) throw new Error("Not found");
      Object.assign(g, patch);
      return g;
    },
    async deleteGroup(id) {
      state.feed.groups = state.feed.groups.filter((g) => g.id !== id);
    },
    async fetchSettings() {
      return state.settings;
    },
    async patchSettings(patch) {
      state.settings = { ...state.settings, ...patch };
      return state.settings;
    },
    async importConfigYAML() {},
    async exportConfigYAML() {
      return "schedule_hours: 3\n";
    },
    async getAuthStatus() {
      return state.auth;
    },
    async login(token) {
      state.auth = { enabled: true, authenticated: token === "valid-token" };
      if (!state.auth.authenticated) throw new Error("Unauthorized");
      return state.auth;
    },
    async logout() {
      state.auth = { ...state.auth, authenticated: false };
    },
    async fetchNotificationChannels() {
      return state.channels.map(recomputeChannelCounts);
    },
    async createNotificationChannel(input) {
      const nextId = Math.max(0, ...state.channels.map((c) => c.id)) + 1;
      const token = input.config.bot_token ?? "";
      const masked = token.startsWith("env:")
        ? token
        : token.length <= 8
          ? "••••"
          : `${token.slice(0, 4)}…${token.slice(-4)}`;
      const created: NotificationChannel = {
        id: nextId,
        name: input.name,
        provider: input.provider,
        enabled: input.enabled ?? true,
        config: {
          bot_token_masked: masked,
          has_bot_token: Boolean(token),
          chat_id: input.config.chat_id,
          message_thread_id: input.config.message_thread_id ?? null,
          silent: input.config.silent,
          disable_link_preview: input.config.disable_link_preview,
        },
        delivery_mode: input.delivery_mode,
        scope_mode: input.scope_mode,
        rule_groups: [...input.rule_groups],
        rule_priorities: [...input.rule_priorities],
        rule_repo_ids: [...input.rule_repo_ids],
        matched_repo_count: 0,
        created_at: FIXTURE_NOW.toISOString(),
        updated_at: FIXTURE_NOW.toISOString(),
      };
      state.channels.push(created);
      refreshFeedNotifSummary();
      return recomputeChannelCounts(created);
    },
    async updateNotificationChannel(id, patch) {
      const idx = state.channels.findIndex((c) => c.id === id);
      if (idx === -1) throw new Error("Not found");
      const cur = state.channels[idx];
      const nextToken = patch.config?.bot_token;
      const updated: NotificationChannel = {
        ...cur,
        name: patch.name ?? cur.name,
        enabled: patch.enabled ?? cur.enabled,
        delivery_mode: patch.delivery_mode ?? cur.delivery_mode,
        scope_mode: patch.scope_mode ?? cur.scope_mode,
        rule_groups: patch.rule_groups ? [...patch.rule_groups] : cur.rule_groups,
        rule_priorities: patch.rule_priorities ? [...patch.rule_priorities] : cur.rule_priorities,
        rule_repo_ids: patch.rule_repo_ids ? [...patch.rule_repo_ids] : cur.rule_repo_ids,
        config: patch.config
          ? {
              ...cur.config,
              bot_token_masked: nextToken ? `${nextToken.slice(0, 4)}…${nextToken.slice(-4)}` : cur.config.bot_token_masked,
              has_bot_token: nextToken ? true : cur.config.has_bot_token,
              chat_id: patch.config.chat_id,
              message_thread_id: patch.config.message_thread_id ?? null,
              silent: patch.config.silent,
              disable_link_preview: patch.config.disable_link_preview,
            }
          : cur.config,
        updated_at: FIXTURE_NOW.toISOString(),
      };
      state.channels[idx] = updated;
      refreshFeedNotifSummary();
      return recomputeChannelCounts(updated);
    },
    async deleteNotificationChannel(id) {
      state.channels = state.channels.filter((c) => c.id !== id);
      delete state.deliveries[id];
      refreshFeedNotifSummary();
    },
    async testNotificationChannel(input) {
      if (input.config?.chat_id === "invalid-chat") {
        if (input.channel_id) {
          state.deliveries[input.channel_id] = [
            {
              id: Date.now(),
              channel_id: input.channel_id,
              delivery_kind: "test",
              status: "failed",
              error_message: "Telegram API 400: chat not found",
              created_at: FIXTURE_NOW.toISOString(),
            },
            ...(state.deliveries[input.channel_id] ?? []),
          ];
          refreshFeedNotifSummary();
        }
        return { ok: false, error: "Telegram API 400: chat not found" };
      }
      if (input.channel_id) {
        state.deliveries[input.channel_id] = [
          {
            id: Date.now(),
            channel_id: input.channel_id,
            delivery_kind: "test",
            status: "sent",
            created_at: FIXTURE_NOW.toISOString(),
          },
          ...(state.deliveries[input.channel_id] ?? []),
        ];
        refreshFeedNotifSummary();
      }
      return { ok: true, message: "Test notification sent" };
    },
    async fetchNotificationDeliveries(channelId) {
      return state.deliveries[channelId] ?? [];
    },
    readPageParam() {
      const raw = new URLSearchParams(window.location.search).get("page");
      const parsed = raw ? Number(raw) : 1;
      return Number.isInteger(parsed) && parsed > 1 ? parsed : 1;
    },
    writePageParam(nextPage, mode) {
      const url = new URL(window.location.href);
      if (nextPage > 1) url.searchParams.set("page", String(nextPage));
      else url.searchParams.delete("page");
      const nextHref = `${url.pathname}${url.search}${url.hash}`;
      const currentHref = `${window.location.pathname}${window.location.search}${window.location.hash}`;
      if (nextHref !== currentHref) {
        if (mode === "push") window.history.pushState(null, "", nextHref);
        else window.history.replaceState(null, "", nextHref);
      }
    },
    subscribePageParam(onChange) {
      const onPopState = () => {
        const raw = new URLSearchParams(window.location.search).get("page");
        const parsed = raw ? Number(raw) : 1;
        onChange(Number.isInteger(parsed) && parsed > 1 ? parsed : 1);
      };
      window.addEventListener("popstate", onPopState);
      return () => window.removeEventListener("popstate", onPopState);
    },
  };

  return { adapter, state };
}

describe("Ticket 07: Shared UI Monitoring Feed, KPIs, Navigation & Seen Actions", () => {
  it("matches every KPI tile, sidebar group count, and visible total in KNOWN_TOTALS_FIXTURE", async () => {
    const { adapter } = createTestAdapter();
    render(<App adapter={adapter} now={FIXTURE_NOW} />);

    const kpiSection = await screen.findByRole("region", { name: "Key metrics" });
    expect(within(kpiSection).getByRole("button", { name: /P1 Unread/i })).toHaveTextContent(
      String(EXPECTED_KNOWN_TOTALS.p1Unread)
    );
    expect(within(kpiSection).getByRole("button", { name: /Total Unread/i })).toHaveTextContent(
      String(EXPECTED_KNOWN_TOTALS.unreadTotal)
    );
    expect(within(kpiSection).getByRole("button", { name: /Stale Releases/i })).toHaveTextContent(
      String(EXPECTED_KNOWN_TOTALS.staleReleases)
    );
    expect(within(kpiSection).getByRole("button", { name: /Sync Errors/i })).toHaveTextContent(
      String(EXPECTED_KNOWN_TOTALS.errors)
    );

    const sidebar = screen.getByRole("complementary", { name: "Feed navigation" });
    expect(within(sidebar).getByTestId("sidebar-group-total-core")).toHaveTextContent("2");
    expect(within(sidebar).getByTestId("sidebar-group-unread-core")).toHaveTextContent(
      String(EXPECTED_KNOWN_TOTALS.groupUnread.core)
    );
    expect(within(sidebar).getByTestId("sidebar-group-total-dev")).toHaveTextContent("4");
    expect(within(sidebar).getByTestId("sidebar-group-unread-dev")).toHaveTextContent(
      String(EXPECTED_KNOWN_TOTALS.groupUnread.dev)
    );
    expect(within(sidebar).getByTestId("sidebar-group-total-ai")).toHaveTextContent("2");
    expect(within(sidebar).getByTestId("sidebar-group-unread-ai")).toHaveTextContent(
      String(EXPECTED_KNOWN_TOTALS.groupUnread.ai)
    );
    expect(within(sidebar).getByTestId("sidebar-group-total-stars")).toHaveTextContent("1");
    expect(within(sidebar).getByTestId("sidebar-group-unread-stars")).toHaveTextContent(
      String(EXPECTED_KNOWN_TOTALS.groupUnread.stars)
    );

    expect(screen.getByTestId("filtered-count")).toHaveTextContent(`${EXPECTED_KNOWN_TOTALS.visibleRepos} shown`);
  });

  it("supports Card/Compact toggle, Priority vs Recent sort, search (/), filters, Esc reset, and theme toggle", async () => {
    const user = userEvent.setup();
    const { adapter, state } = createTestAdapter();
    render(<App adapter={adapter} now={FIXTURE_NOW} />);

    await screen.findByTestId("repo-card-1");

    // Priority sort places P1 (UniGetUI) before P3 (fresh-star)
    const cards = screen.getAllByRole("article");
    expect(cards[0]).toHaveTextContent("Devolutions/UniGetUI");

    // Switch to Recent sort -> fresh-star (10:00Z) comes first
    await user.click(screen.getByRole("button", { name: "Recent" }));
    await waitFor(() => expect(screen.getAllByRole("article")[0]).toHaveTextContent("owner/fresh-star"));

    // Toggle Compact mode
    await user.click(screen.getByRole("button", { name: /Compact/i }));
    expect(screen.queryByRole("article")).not.toBeInTheDocument();
    expect(screen.getByText("Devolutions/UniGetUI")).toBeInTheDocument();

    // Switch back to Cards and test keyboard / search & Esc reset
    await user.click(screen.getByRole("button", { name: /Cards/i }));
    await user.keyboard("/");
    const searchInput = screen.getByPlaceholderText(/Search repos/i);
    expect(searchInput).toHaveFocus();
    await user.type(searchInput, "streaming");
    await waitFor(() => expect(screen.getByTestId("filtered-count")).toHaveTextContent("1 shown"));
    expect(screen.getByText("owner/commit-agent")).toBeInTheDocument();

    // Esc resets filters
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.getByTestId("filtered-count")).toHaveTextContent("9 shown"));

    // r triggers sync
    searchInput.blur();
    await user.keyboard("r");
    await waitFor(() => expect(state.syncCount).toBe(1));

    // Toggle Archived stars shows owner/archived-star (10 shown)
    await user.click(screen.getByRole("button", { name: "Archived stars" }));
    await waitFor(() => expect(screen.getByTestId("filtered-count")).toHaveTextContent("10 shown"));

    // Theme switching updates data-theme
    await user.click(screen.getByRole("button", { name: "Light theme" }));
    expect(document.documentElement.getAttribute("data-theme")).toBe("light");
    await user.click(screen.getByRole("button", { name: "Dark theme" }));
    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
  });

  it("copies update_cmd and marks individual and bulk repos Seen", async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });

    const { adapter } = createTestAdapter();
    render(<App adapter={adapter} now={FIXTURE_NOW} />);

    const card1 = await screen.findByTestId("repo-card-1");
    await user.click(within(card1).getByRole("button", { name: /Copy cmd/i }));
    expect(writeText).toHaveBeenCalledWith("winget upgrade MartiCliment.UniGetUI");
    expect(within(card1).getByText("Copied")).toBeInTheDocument();

    // Mark card 1 seen -> Total Unread drops from 5 to 4, P1 Unread drops from 2 to 1
    await user.click(within(card1).getByRole("button", { name: "Seen" }));
    const kpiSection = screen.getByRole("region", { name: "Key metrics" });
    await waitFor(() => {
      expect(within(kpiSection).getByRole("button", { name: /Total Unread/i })).toHaveTextContent("4");
      expect(within(kpiSection).getByRole("button", { name: /P1 Unread/i })).toHaveTextContent("1");
    });

    // Bulk mark remaining filtered repos seen -> Total Unread drops to 0
    await user.click(screen.getByRole("button", { name: /Mark seen \(4\)/i }));
    await waitFor(() => {
      expect(within(kpiSection).getByRole("button", { name: /Total Unread/i })).toHaveTextContent("0");
    });
  });

  it("renders Loading, Error banner, and honest Empty setup states cleanly", async () => {
    const { adapter } = createTestAdapter({
      ...KNOWN_TOTALS_FEED,
      repos: [],
      stats: { ...KNOWN_TOTALS_FEED.stats, total_repos: 0, visible_repos: 0, unread_total: 0, p1_unread: 0, stale_releases: 0, errors: 0 },
    });

    render(<App adapter={adapter} now={FIXTURE_NOW} />);
    expect(screen.getByLabelText("Loading repositories")).toBeInTheDocument();
    expect(await screen.findByText("No repositories tracked yet")).toBeInTheDocument();

    // Error state shows one page-level alert banner
    const { adapter: failingAdapter } = createTestAdapter();
    failingAdapter.fetchFeed = vi.fn().mockRejectedValue(new Error("Server unreachable"));
    render(<App adapter={failingAdapter} now={FIXTURE_NOW} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Server unreachable");
  });
});

describe("Ticket 08: Detail Drawer XSS Sanitization, Inline Editing, Settings & Auth", () => {
  it("opens Detail Drawer with Update history and strips XSS / non-https links", async () => {
    const user = userEvent.setup();
    const { adapter } = createTestAdapter();
    render(<App adapter={adapter} now={FIXTURE_NOW} />);

    const card1 = await screen.findByTestId("repo-card-1");
    await user.click(within(card1).getByRole("button", { name: "Details" }));

    const drawer = await screen.findByRole("dialog", { name: "Devolutions/UniGetUI details" });
    expect(within(drawer).getByText("UniGetUI 2026.3.6")).toBeInTheDocument();
    expect(within(drawer).getByText("UniGetUI 2026.3.4")).toBeInTheDocument();

    // XSS payload must not execute or produce script/onerror tags
    expect(drawer.innerHTML).not.toContain("<script");
    expect(drawer.innerHTML).not.toContain("onerror");
    expect(drawer.innerHTML).not.toContain("javascript:");

    const safeLink = within(drawer).getByRole("link", { name: "Release docs" });
    expect(safeLink).toHaveAttribute("href", "https://github.com/Devolutions/UniGetUI/releases/tag/v2026.3.6");
    expect(safeLink).toHaveAttribute("target", "_blank");
    expect(safeLink).toHaveAttribute("rel", "noopener noreferrer");

    // Non-https links must not have href
    const unsafeText = within(drawer).getByText("Unsafe http");
    expect(unsafeText.closest("a")?.getAttribute("href")).toBeNull();
    const badScriptText = within(drawer).getByText("Bad script");
    expect(badScriptText.closest("a")?.getAttribute("href")).toBeNull();
  });

  it("supports inline editing (starred -> custom+starred), excluding, restoring, Group CRUD, Add Repo, and Settings YAML", async () => {
    const user = userEvent.setup();
    const { adapter } = createTestAdapter();
    const importSpy = vi.spyOn(adapter, "importConfigYAML");
    render(<App adapter={adapter} now={FIXTURE_NOW} />);

    // 1. Inline edit on starred repo owner/fresh-star (id=9) -> upgrades to custom+starred
    const card9 = await screen.findByTestId("repo-card-9");
    await user.click(within(card9).getByRole("button", { name: "Details" }));
    const drawer = await screen.findByRole("dialog", { name: "owner/fresh-star details" });
    await user.selectOptions(within(drawer).getByLabelText("Priority"), "1");
    await user.click(within(drawer).getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(within(drawer).getByText("custom+starred")).toBeInTheDocument());

    // Exclude owner/fresh-star -> closes drawer and hides repo
    await user.click(within(drawer).getByRole("button", { name: "Exclude" }));
    await waitFor(() => expect(screen.queryByTestId("repo-card-9")).not.toBeInTheDocument());

    // 2. Open Settings -> verify Excluded Repos section was removed; test Export/Import YAML
    await user.click(screen.getByRole("button", { name: "Settings" }));
    const settingsDialog = await screen.findByRole("dialog", { name: "Settings" });
    expect(within(settingsDialog).queryByText(/Excluded Repos/i)).not.toBeInTheDocument();

    await user.click(within(settingsDialog).getByRole("button", { name: "Export YAML" }));
    await waitFor(() => expect(within(settingsDialog).getByLabelText("config.yaml content")).toHaveValue("schedule_hours: 3\n"));
    await user.click(within(settingsDialog).getByRole("button", { name: "Import YAML" }));
    await waitFor(() => expect(importSpy).toHaveBeenCalledWith("schedule_hours: 3\n"));
    await user.click(within(settingsDialog).getByRole("button", { name: "Close" }));

    // Restore owner/fresh-star from Sidebar Excluded view
    const sidebarNav = screen.getByRole("complementary", { name: "Feed navigation" });
    expect(within(sidebarNav).getByRole("button", { name: /Excluded/i })).toHaveTextContent("1");
    await user.click(within(sidebarNav).getByRole("button", { name: /Excluded/i }));
    const exRegion = await screen.findByRole("region", { name: "Excluded Repos" });
    expect(within(exRegion).getByText("owner/fresh-star")).toBeInTheDocument();
    await user.click(within(exRegion).getByRole("button", { name: "Restore owner/fresh-star" }));
    await waitFor(() => expect(within(exRegion).queryByRole("button", { name: "Restore owner/fresh-star" })).not.toBeInTheDocument());
    await user.click(within(sidebarNav).getByRole("button", { name: /^All/i }));
    await waitFor(() => expect(screen.getByText("owner/fresh-star")).toBeInTheDocument());

    // 3. Add Repo modal
    await user.click(screen.getByRole("button", { name: "Add repo" }));
    const addDialog = await screen.findByRole("dialog", { name: "Add Tracked Repo" });
    await user.type(within(addDialog).getByLabelText(/Repository/i), "BurntSushi/ripgrep");
    await user.click(within(addDialog).getByRole("button", { name: "Add repository" }));
    await waitFor(() => expect(screen.getByText("BurntSushi/ripgrep")).toBeInTheDocument());

    // 4. Manage Groups modal (create, rename, recolor)
    const sidebar = screen.getByRole("complementary", { name: "Feed navigation" });
    await user.click(within(sidebar).getByRole("button", { name: "Edit" }));
    const groupDialog = await screen.findByRole("dialog", { name: "Manage Groups" });
    await user.type(within(groupDialog).getByPlaceholderText(/Slug/i), "sec");
    await user.type(within(groupDialog).getByPlaceholderText(/Display name/i), "Security");
    await user.click(within(groupDialog).getByRole("button", { name: "Add group" }));
    await waitFor(() => expect(within(groupDialog).getByLabelText("Name for sec")).toHaveValue("Security"));

    const secNameInput = within(groupDialog).getByLabelText("Name for sec");
    await user.clear(secNameInput);
    await user.type(secNameInput, "SecOps");
    await user.click(within(groupDialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(within(groupDialog).getByLabelText("Name for sec")).toHaveValue("SecOps"));
  });

  it("keeps Extension Connection settings editable even when server is offline", async () => {
    const user = userEvent.setup();
    const { adapter } = createTestAdapter();
    adapter.kind = "extension";
    adapter.fetchSettings = vi.fn().mockRejectedValue(new Error("Offline"));
    const saveExt = vi.fn().mockResolvedValue(undefined);
    adapter.getExtensionSettings = vi.fn().mockResolvedValue({
      serverUrl: "http://localhost:8080",
      apiToken: "",
      refreshMinutes: 60,
    });
    adapter.saveExtensionSettings = saveExt;

    render(<App adapter={adapter} now={FIXTURE_NOW} />);
    await user.click(await screen.findByRole("button", { name: "Settings" }));
    const settingsDialog = await screen.findByRole("dialog", { name: "Settings" });
    const serverInput = await within(settingsDialog).findByLabelText("Server URL");
    await user.clear(serverInput);
    await user.type(serverInput, "https://my-tracker.example.com");
    await user.click(within(settingsDialog).getByRole("button", { name: "Save connection" }));
    await waitFor(() =>
      expect(saveExt).toHaveBeenCalledWith({
        serverUrl: "https://my-tracker.example.com",
        apiToken: "",
        refreshMinutes: 60,
      })
    );
  });

  it("renders Login screen when AUTH_TOKEN is enabled and supports sign in and sign out", async () => {
    const user = userEvent.setup();
    const { adapter } = createTestAdapter();
    let authed = false;
    adapter.getAuthStatus = async () => ({ enabled: true, authenticated: authed });
    adapter.login = async (token) => {
      if (token !== "valid-token") throw new Error("Invalid token");
      authed = true;
      return { enabled: true, authenticated: true };
    };
    adapter.logout = async () => {
      authed = false;
    };

    render(<App adapter={adapter} now={FIXTURE_NOW} />);
    expect(await screen.findByText("FOSS Tracker Sign In")).toBeInTheDocument();

    await user.type(screen.getByLabelText(/Access token/i), "bad");
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Invalid token");

    await user.clear(screen.getByLabelText(/Access token/i));
    await user.type(screen.getByLabelText(/Access token/i), "valid-token");
    await user.click(screen.getByRole("button", { name: "Sign in" }));

    expect(await screen.findByTestId("repo-card-1")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Sign out" }));
    expect(await screen.findByText("FOSS Tracker Sign In")).toBeInTheDocument();
  });

  it("closes Detail Drawer and all modals on direct backdrop click without closing on drag-selection releases", async () => {
    const user = userEvent.setup();
    const { adapter } = createTestAdapter();
    render(<App adapter={adapter} now={FIXTURE_NOW} />);

    // 1. Detail Drawer: open via Devolutions/UniGetUI button
    const opener = await screen.findByRole("button", { name: "Devolutions/UniGetUI" });
    await user.click(opener);
    const drawer = await screen.findByRole("dialog", { name: "Devolutions/UniGetUI details" });
    const drawerBackdrop = drawer.parentElement as HTMLElement;

    // Clicking inside drawer keeps it open
    await user.click(drawer);
    expect(screen.getByRole("dialog", { name: "Devolutions/UniGetUI details" })).toBeInTheDocument();

    // Dragging text selection from inside drawer onto backdrop keeps it open
    fireEvent.mouseDown(drawer);
    fireEvent.mouseUp(drawerBackdrop);
    fireEvent.click(drawerBackdrop);
    expect(screen.getByRole("dialog", { name: "Devolutions/UniGetUI details" })).toBeInTheDocument();

    // Pressing backdrop and dragging inward onto drawer keeps it open
    fireEvent.mouseDown(drawerBackdrop);
    fireEvent.mouseUp(drawer);
    fireEvent.click(drawer);
    expect(screen.getByRole("dialog", { name: "Devolutions/UniGetUI details" })).toBeInTheDocument();

    // Direct backdrop click closes drawer and restores focus to opener
    await user.click(drawerBackdrop);
    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Devolutions/UniGetUI details" })).not.toBeInTheDocument();
    });
    await waitFor(() => expect(opener).toHaveFocus());

    // 2. AddRepoModal, GroupManagerModal, and SettingsModal backdrop dismissal + drag guard
    const sidebar = screen.getByRole("complementary", { name: "Feed navigation" });
    const modalCases = [
      { open: () => user.click(screen.getByRole("button", { name: "Add repo" })), dialogName: "Add Tracked Repo" },
      { open: () => user.click(within(sidebar).getByRole("button", { name: "Edit" })), dialogName: "Manage Groups" },
      { open: () => user.click(screen.getByRole("button", { name: "Settings" })), dialogName: "Settings" },
    ];
    for (const mc of modalCases) {
      await mc.open();
      const modal = await screen.findByRole("dialog", { name: mc.dialogName });
      const backdrop = modal.parentElement as HTMLElement;

      fireEvent.mouseDown(modal);
      fireEvent.mouseUp(backdrop);
      fireEvent.click(backdrop);
      expect(screen.getByRole("dialog", { name: mc.dialogName })).toBeInTheDocument();

      await user.click(backdrop);
      await waitFor(() => {
        expect(screen.queryByRole("dialog", { name: mc.dialogName })).not.toBeInTheDocument();
      });
    }
  });

  it("renders always-visible GitHub external repo link in Cards and Compact views without triggering drawer, and omits unsafe URLs", async () => {
    const user = userEvent.setup();
    const customFeed = cloneFeed(KNOWN_TOTALS_FEED);
    // Inject an unsafe html_url on repo 2 to verify omission
    customFeed.repos[1] = { ...customFeed.repos[1], html_url: "javascript:alert(1)" };
    const { adapter } = createTestAdapter(customFeed);

    render(<App adapter={adapter} now={FIXTURE_NOW} />);

    const assertRepoLinks = async () => {
      const extLink = await screen.findByRole("link", { name: "Open Devolutions/UniGetUI on GitHub" });
      expect(extLink).toHaveAttribute("href", "https://github.com/Devolutions/UniGetUI");
      expect(extLink).toHaveAttribute("target", "_blank");
      expect(extLink).toHaveAttribute("rel", "noopener noreferrer");

      // Prevent navigation in jsdom and assert clicking external link does NOT open Detail Drawer
      extLink.addEventListener("click", (e) => e.preventDefault(), { once: true });
      await user.click(extLink);
      expect(screen.queryByRole("dialog", { name: "Devolutions/UniGetUI details" })).not.toBeInTheDocument();

      // Latest Update version link inside the Tracked Repo still points to release URL
      expect(screen.getByRole("link", { name: "v2026.3.6" })).toHaveAttribute(
        "href",
        "https://github.com/Devolutions/UniGetUI/releases/tag/v2026.3.6"
      );

      // Unsafe javascript: URL omits the external link completely
      expect(screen.queryByRole("link", { name: "Open jdx/mise on GitHub" })).not.toBeInTheDocument();
    };

    // Verify in Cards mode
    await screen.findByTestId("repo-card-1");
    await assertRepoLinks();

    // Verify in Compact mode as well
    await user.click(screen.getByRole("button", { name: "Compact" }));
    await assertRepoLinks();

    // Clicking owner/name itself still opens the Detail Drawer
    await user.click(screen.getByRole("button", { name: "Devolutions/UniGetUI" }));
    expect(await screen.findByRole("dialog", { name: "Devolutions/UniGetUI details" })).toBeInTheDocument();
  });

  it("renders Settings MCP Server (AI Agents) panel across Web and Extension modes with conditional auth placeholder and clipboard copy", async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });

    // 1. Web mode with auth disabled -> uses window.location.origin + /mcp and omits headers
    const { adapter: webAdapter } = createTestAdapter();
    render(<App adapter={webAdapter} now={FIXTURE_NOW} />);
    await screen.findByTestId("repo-card-1");
    await user.click(screen.getByRole("button", { name: "Settings" }));

    const mcpUrlInput = await screen.findByLabelText("MCP Server URL");
    const expectedWebUrl = `${window.location.origin.replace(/\/+$/, "")}/mcp`;
    expect(mcpUrlInput).toHaveValue(expectedWebUrl);

    const webSnippet = screen.getByLabelText("MCP client configuration JSON").textContent ?? "";
    expect(webSnippet).toContain(expectedWebUrl);
    expect(webSnippet).not.toContain("Authorization");

    await user.click(screen.getByRole("button", { name: "Copy URL" }));
    expect(writeText).toHaveBeenCalledWith(expectedWebUrl);
    expect(await screen.findByRole("button", { name: "Copied URL" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Copy Config" }));
    expect(writeText).toHaveBeenLastCalledWith(expect.stringContaining(expectedWebUrl));
    expect(await screen.findByRole("button", { name: "Copied Config" })).toBeInTheDocument();

    // Close Web dialog before testing Extension + auth enabled
    await user.click(screen.getByRole("button", { name: "Close" }));

    // 2. Extension mode with auth enabled -> uses configured serverUrl + /mcp and includes non-secret placeholder only
    const { adapter: extAdapter } = createTestAdapter();
    extAdapter.kind = "extension";
    extAdapter.getAuthStatus = async () => ({ enabled: true, authenticated: true });
    extAdapter.getExtensionSettings = async () => ({
      serverUrl: "https://tracker.tailnet.ts.net/",
      apiToken: "super-secret-live-token",
      refreshMinutes: 60,
    });

    render(<App adapter={extAdapter} now={FIXTURE_NOW} />);
    await user.click((await screen.findAllByRole("button", { name: "Settings" }))[1]);

    const extUrlInput = await screen.findByLabelText("MCP Server URL");
    await waitFor(() => expect(extUrlInput).toHaveValue("https://tracker.tailnet.ts.net/mcp"));

    const extSnippet = screen.getByLabelText("MCP client configuration JSON").textContent ?? "";
    expect(extSnippet).toContain("https://tracker.tailnet.ts.net/mcp");
    expect(extSnippet).toContain('"foss-tracker"');
    expect(extSnippet).not.toContain("github-foss-tracker");
    expect(extSnippet).toContain("Bearer <YOUR_AUTH_TOKEN>");
    expect(extSnippet).not.toContain("super-secret-live-token");

    // Prompt tabs include Global vs Local (Project) with placeholder when auth is enabled
    const promptPanel = screen.getByRole("tabpanel", { name: "AI agent MCP setup prompt" });
    expect(promptPanel).toHaveTextContent(/globally/i);
    expect(promptPanel).toHaveTextContent("Server name: foss-tracker");
    expect(promptPanel).not.toHaveTextContent("github-foss-tracker");
    expect(promptPanel).toHaveTextContent("Bearer <YOUR_AUTH_TOKEN>");
    expect(promptPanel).not.toHaveTextContent("super-secret-live-token");

    await user.click(screen.getByRole("tab", { name: "Local (Project)" }));
    expect(screen.getByRole("tabpanel", { name: "AI agent MCP setup prompt" })).toHaveTextContent(/current project only/i);
    expect(screen.getByRole("tabpanel", { name: "AI agent MCP setup prompt" })).toHaveTextContent(/\.mcp\.json/);
  });

  it("falls back to execCommand on non-HTTPS HTTP origins, suppresses Copied when copy fails, and copies Global/Local setup prompts", async () => {
    const user = userEvent.setup();
    const origClipboardDescriptor = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    const origIsSecureDescriptor = Object.getOwnPropertyDescriptor(window, "isSecureContext");
    const origExecCommandDescriptor = Object.getOwnPropertyDescriptor(document, "execCommand");

    const copiedTexts: string[] = [];
    let execResult = true;

    try {
      Object.defineProperty(window, "isSecureContext", { value: false, configurable: true });
      Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true });
      Object.defineProperty(document, "execCommand", {
        value: vi.fn((cmd: string) => {
          if (cmd !== "copy") return false;
          const active = document.activeElement as HTMLTextAreaElement | null;
          if (execResult && active?.tagName === "TEXTAREA") {
            copiedTexts.push(active.value);
          }
          return execResult;
        }),
        configurable: true,
      });

      const { adapter } = createTestAdapter();
      render(<App adapter={adapter} now={FIXTURE_NOW} />);
      await screen.findByTestId("repo-card-1");
      await user.click(screen.getByRole("button", { name: "Settings" }));
      await screen.findByLabelText("MCP Server URL");

      // 1. Copy URL, Config, Global Prompt, Local Prompt via execCommand fallback
      await user.click(screen.getByRole("button", { name: "Copy URL" }));
      expect(await screen.findByRole("button", { name: "Copied URL" })).toBeInTheDocument();

      await user.click(screen.getByRole("button", { name: "Copy Config" }));
      expect(await screen.findByRole("button", { name: "Copied Config" })).toBeInTheDocument();

      await user.click(screen.getByRole("button", { name: "Copy Prompt" }));
      expect(await screen.findByRole("button", { name: "Copied Prompt" })).toBeInTheDocument();

      await user.click(screen.getByRole("tab", { name: "Local (Project)" }));
      await user.click(screen.getByRole("button", { name: "Copy Prompt" }));

      expect(copiedTexts).toHaveLength(4);
      expect(copiedTexts[0]).toMatch(/\/mcp$/);
      expect(copiedTexts[1]).toContain('"mcpServers"');
      expect(copiedTexts[2]).toContain("globally");
      expect(copiedTexts[3]).toContain("current project only");

      // 2. When copy fails, button must NOT switch to Copied URL and an error alert is shown
      execResult = false;
      await user.click(screen.getByRole("button", { name: "Copy URL" }));
      expect(await screen.findByRole("alert")).toHaveTextContent(/Clipboard copy was blocked/i);
      expect(screen.queryByRole("button", { name: "Copied URL" })).not.toBeInTheDocument();
    } finally {
      if (origClipboardDescriptor) Object.defineProperty(navigator, "clipboard", origClipboardDescriptor);
      else Reflect.deleteProperty(navigator, "clipboard");

      if (origIsSecureDescriptor) Object.defineProperty(window, "isSecureContext", origIsSecureDescriptor);
      else Reflect.deleteProperty(window, "isSecureContext");

      if (origExecCommandDescriptor) Object.defineProperty(document, "execCommand", origExecCommandDescriptor);
      else Reflect.deleteProperty(document, "execCommand");
    }
  });
});

describe("Compact Row Index & Active Selection Highlight (Ticket 01)", () => {
  it("renders sequential 1..N indices in Compact mode, renumbers on filter/sort, omits in Cards, and highlights selected row/card", async () => {
    const user = userEvent.setup();
    const { adapter } = createTestAdapter();
    render(<App adapter={adapter} now={FIXTURE_NOW} />);

    await screen.findByTestId("repo-card-1");

    // Cards mode must NOT render Compact sequence indices
    expect(screen.queryByTestId("repo-row-index-1")).not.toBeInTheDocument();

    // Selecting a repo in Cards mode sets data-selected="true" and clears on close
    await user.click(within(screen.getByTestId("repo-card-1")).getByRole("button", { name: "Details" }));
    expect(screen.getByTestId("repo-card-1")).toHaveAttribute("data-selected", "true");
    await user.click(screen.getByRole("button", { name: "Close drawer" }));
    expect(screen.getByTestId("repo-card-1")).not.toHaveAttribute("data-selected");

    // Switch to Compact mode -> renders 1..9 sequentially in current sort order (P1: 1,2,3 | P2: 5,6,7,4 | P3: 9,8)
    await user.click(screen.getByRole("button", { name: "Compact" }));
    const initialIndices = await Promise.all(
      [1, 2, 3, 5, 6, 7, 4, 9, 8].map(async (id) => Number((await screen.findByTestId(`repo-row-index-${id}`)).textContent))
    );
    expect(initialIndices).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(screen.getByTestId("repo-row-index-1")).toHaveAttribute("aria-hidden", "true");

    // Clicking a row in Compact mode highlights it while DetailDrawer is open
    await user.click(within(screen.getByTestId("repo-row-4")).getByRole("button", { name: "owner/stale-cli" }));
    expect(screen.getByTestId("repo-row-4")).toHaveAttribute("data-selected", "true");
    expect(screen.getByTestId("repo-row-1")).not.toHaveAttribute("data-selected");
    await user.click(screen.getByRole("button", { name: "Close drawer" }));
    expect(screen.getByTestId("repo-row-4")).not.toHaveAttribute("data-selected");

    // Filtering by AI & Agents renumbers visible rows starting from 1
    await user.click(screen.getByRole("button", { name: /AI & Agents/i }));
    await waitFor(() => {
      expect(screen.getByTestId("repo-row-index-5")).toHaveTextContent("1");
      expect(screen.getByTestId("repo-row-index-6")).toHaveTextContent("2");
    });

    // Switching sort to Recent while filtered on Dev & CLI renumbers cleanly (id 2, 3, 4, 8 -> recent: 2, 3, 4, 8)
    await user.click(screen.getByRole("button", { name: /Dev & CLI/i }));
    await user.click(screen.getByRole("button", { name: "Recent" }));
    await waitFor(() => {
      expect(screen.getByTestId("repo-row-index-2")).toHaveTextContent("1");
      expect(screen.getByTestId("repo-row-index-3")).toHaveTextContent("2");
      expect(screen.getByTestId("repo-row-index-4")).toHaveTextContent("3");
      expect(screen.getByTestId("repo-row-index-8")).toHaveTextContent("4");
    });
  });
});

describe("In-Place Detail Drawer Save & Scroll Preservation (Ticket 02)", () => {
  it("updates repo, KPIs, and Group counts in place without fetchFeed reload, stale dim, or queued banner, shows Saved, and restores focus without scrolling", async () => {
    const user = userEvent.setup();
    const { adapter } = createTestAdapter();
    const fetchFeedSpy = vi.spyOn(adapter, "fetchFeed");
    const patchSpy = vi.spyOn(adapter, "patchRepo");

    render(<App adapter={adapter} now={FIXTURE_NOW} />);
    await screen.findByTestId("repo-card-9");
    expect(fetchFeedSpy).toHaveBeenCalledTimes(1);

    // Switch to Compact mode and hover over the list before opening drawer (simulates real mouse triage)
    await user.click(screen.getByRole("button", { name: "Compact" }));
    const row9 = await screen.findByTestId("repo-row-9");
    fireEvent.mouseEnter(row9.closest(".card-surface")!);

    const triggerBtn = within(row9).getByRole("button", { name: "owner/fresh-star" });
    const focusSpy = vi.spyOn(triggerBtn, "focus");
    await user.click(triggerBtn);

    const drawer = await screen.findByRole("dialog", { name: "owner/fresh-star details" });

    // Upgrade owner/fresh-star (id=9) from Group stars (P3 Unread) -> Group dev, P1
    await user.selectOptions(within(drawer).getByLabelText("Group"), "dev");
    await user.selectOptions(within(drawer).getByLabelText("Priority"), "1");
    await user.type(within(drawer).getByLabelText("Note"), "Keep at top");

    // Verify failure does not show Saved and preserves edited inputs
    patchSpy.mockRejectedValueOnce(new Error("Validation error"));
    await user.click(within(drawer).getByRole("button", { name: "Save changes" }));
    expect(await within(drawer).findByRole("alert")).toHaveTextContent("Validation error");
    expect(within(drawer).queryByRole("button", { name: "Saved" })).not.toBeInTheDocument();
    expect(within(drawer).getByLabelText("Note")).toHaveValue("Keep at top");

    // Succeed save -> updates in place without calling fetchFeed again or showing queued banner or stale dim
    await user.click(within(drawer).getByRole("button", { name: "Save changes" }));
    expect(await within(drawer).findByRole("button", { name: "Saved" })).toBeInTheDocument();
    expect(fetchFeedSpy).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("New feed snapshot available")).not.toBeInTheDocument();

    // Drawer remains open and upgrades origin + updates KPI (P1 Unread 2->3) & Group counts (dev 1->2, stars 1->0)
    expect(screen.getByRole("dialog", { name: "owner/fresh-star details" })).toBeInTheDocument();
    expect(within(drawer).getByText("custom+starred")).toBeInTheDocument();
    const kpiSection = screen.getByRole("region", { name: "Key metrics" });
    expect(within(kpiSection).getByRole("button", { name: /P1 Unread/i })).toHaveTextContent("3");
    const sidebar = screen.getByRole("complementary", { name: "Feed navigation" });
    expect(within(sidebar).getByTestId("sidebar-group-total-dev")).toHaveTextContent("5");
    expect(within(sidebar).getByTestId("sidebar-group-unread-dev")).toHaveTextContent("2");
    expect(within(sidebar).getByTestId("sidebar-group-total-stars")).toHaveTextContent("0");
    expect(within(sidebar).queryByTestId("sidebar-group-unread-stars")).not.toBeInTheDocument();

    // Editing any field clears transient Saved state back to Save changes
    await user.type(within(drawer).getByLabelText("Note"), "!");
    expect(within(drawer).getByRole("button", { name: "Save changes" })).toBeInTheDocument();

    // Verify Saved button auto-clears back to Save changes after ~1.5s timeout
    await user.click(within(drawer).getByRole("button", { name: "Save changes" }));
    expect(await within(drawer).findByRole("button", { name: "Saved" })).toBeInTheDocument();
    await waitFor(() => expect(within(drawer).getByRole("button", { name: "Save changes" })).toBeInTheDocument(), {
      timeout: 2500,
    });

    // Closing drawer restores focus with preventScroll: true
    await user.click(within(drawer).getByRole("button", { name: "Close drawer" }));
    await waitFor(() => expect(focusSpy).toHaveBeenCalledWith({ preventScroll: true }));
    expect(fetchFeedSpy).toHaveBeenCalledTimes(1);
  });

  it("handles Mark seen, Refresh, Switch to commit, Exclude, and Delete in place without fetchFeed reloads", async () => {
    const user = userEvent.setup();
    const { adapter } = createTestAdapter();
    const fetchFeedSpy = vi.spyOn(adapter, "fetchFeed");

    render(<App adapter={adapter} now={FIXTURE_NOW} />);
    await screen.findByTestId("repo-card-1");
    expect(fetchFeedSpy).toHaveBeenCalledTimes(1);

    const kpiSection = screen.getByRole("region", { name: "Key metrics" });
    const sidebar = screen.getByRole("complementary", { name: "Feed navigation" });

    // 1. Mark seen inside drawer updates KPI (Total Unread 5->4, P1 Unread 2->1) without calling fetchFeed
    await user.click(within(screen.getByTestId("repo-card-1")).getByRole("button", { name: "Details" }));
    let drawer = await screen.findByRole("dialog", { name: "Devolutions/UniGetUI details" });
    await user.click(within(drawer).getByRole("button", { name: "Mark seen" }));
    await waitFor(() => expect(within(kpiSection).getByRole("button", { name: /Total Unread/i })).toHaveTextContent("4"));
    expect(within(kpiSection).getByRole("button", { name: /P1 Unread/i })).toHaveTextContent("1");
    expect(within(sidebar).getByTestId("sidebar-group-total-core")).toHaveTextContent("2");
    expect(within(sidebar).queryByTestId("sidebar-group-unread-core")).not.toBeInTheDocument();
    await user.click(within(drawer).getByRole("button", { name: "Close drawer" }));

    // 2. Refresh on error repo (owner/broken-repo, id=7) updates Sync Errors KPI (1->0) in place
    await user.click(within(screen.getByTestId("repo-card-7")).getByRole("button", { name: "Details" }));
    drawer = await screen.findByRole("dialog", { name: "owner/broken-repo details" });
    await user.click(within(drawer).getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(within(kpiSection).getByRole("button", { name: /Sync Errors/i })).toHaveTextContent("0"));
    await user.click(within(drawer).getByRole("button", { name: "Close drawer" }));

    // 3. Switch to commit updates repo track_mode without calling fetchFeed
    const patchSpy = vi.spyOn(adapter, "patchRepo");
    await user.click(within(screen.getByTestId("repo-card-4")).getByRole("button", { name: "Details" }));
    drawer = await screen.findByRole("dialog", { name: "owner/stale-cli details" });
    await user.click(within(drawer).getByRole("button", { name: "Switch to commit" }));
    await waitFor(() => expect(patchSpy).toHaveBeenCalledWith(4, { track_mode: "commit" }));

    // 4. Delete inside drawer requires confirmation popup -> confirm removes repo & decrements visible count
    await user.click(within(drawer).getByRole("button", { name: "Delete" }));
    const confirmDialog = await screen.findByRole("dialog", { name: "Confirm delete repository" });
    await user.click(within(confirmDialog).getByRole("button", { name: "Delete repo" }));
    await waitFor(() => expect(screen.queryByTestId("repo-card-4")).not.toBeInTheDocument());
    expect(within(kpiSection).getByRole("button", { name: /Stale Releases/i })).toHaveTextContent("0");

    // 5. Exclude inside drawer on starred repo (owner/fresh-star, id=9, Unread) removes repo & decrements Total Unread (4->3)
    await user.click(within(screen.getByTestId("repo-card-9")).getByRole("button", { name: "Details" }));
    drawer = await screen.findByRole("dialog", { name: "owner/fresh-star details" });
    await user.click(within(drawer).getByRole("button", { name: "Exclude" }));
    await waitFor(() => expect(screen.queryByTestId("repo-card-9")).not.toBeInTheDocument());
    expect(within(kpiSection).getByRole("button", { name: /Total Unread/i })).toHaveTextContent("3");

    expect(fetchFeedSpy).toHaveBeenCalledTimes(1);
  });
});

describe("Shared Overlay Background Scroll Lock (Ticket 03)", () => {
  it("locks root scroll with scrollbar compensation when DetailDrawer and Modals open and restores on close", async () => {
    const user = userEvent.setup();
    const { adapter } = createTestAdapter();
    const origClientWidthDescriptor = Object.getOwnPropertyDescriptor(document.documentElement, "clientWidth");
    const origInnerWidthDescriptor = Object.getOwnPropertyDescriptor(window, "innerWidth");

    Object.defineProperty(document.documentElement, "clientWidth", { value: 1265, configurable: true });
    Object.defineProperty(window, "innerWidth", { value: 1280, configurable: true });

    try {
      render(<App adapter={adapter} now={FIXTURE_NOW} />);
      const card1 = await screen.findByTestId("repo-card-1");

      expect(document.documentElement.style.overflow).toBe("");
      expect(document.body.style.overflow).toBe("");

      // 1. DetailDrawer locks scroll + compensates 15px scrollbar width and contains overscroll
      await user.click(within(card1).getByRole("button", { name: "Details" }));
      await screen.findByRole("dialog", { name: "Devolutions/UniGetUI details" });
      expect(document.documentElement.style.overflow).toBe("hidden");
      expect(document.body.style.overflow).toBe("hidden");
      expect(document.body.style.paddingRight).toBe("15px");
      expect(screen.getByTestId("drawer-scroll-body")).toHaveClass("overscroll-contain");

      await user.click(screen.getByRole("button", { name: "Close drawer" }));
      expect(document.documentElement.style.overflow).toBe("");
      expect(document.body.style.overflow).toBe("");
      expect(document.body.style.paddingRight).toBe("");

      // 2. AddRepoModal, GroupManagerModal, and SettingsModal also lock/unlock background scroll
      await user.click(screen.getByRole("button", { name: "Add repo" }));
      const addDialog = await screen.findByRole("dialog", { name: "Add Tracked Repo" });
      expect(document.body.style.overflow).toBe("hidden");
      await user.click(within(addDialog).getByRole("button", { name: "Close" }));
      expect(document.body.style.overflow).toBe("");

      await user.click(screen.getByRole("button", { name: "Edit" }));
      const groupsDialog = await screen.findByRole("dialog", { name: "Manage Groups" });
      expect(document.body.style.overflow).toBe("hidden");
      await user.click(within(groupsDialog).getByRole("button", { name: "Close" }));
      expect(document.body.style.overflow).toBe("");

      await user.click(screen.getByRole("button", { name: "Settings" }));
      const settingsDialog = await screen.findByRole("dialog", { name: "Settings" });
      expect(document.body.style.overflow).toBe("hidden");
      await user.click(within(settingsDialog).getByRole("button", { name: "Close" }));
      expect(document.body.style.overflow).toBe("");
    } finally {
      if (origClientWidthDescriptor) Object.defineProperty(document.documentElement, "clientWidth", origClientWidthDescriptor);
      else Reflect.deleteProperty(document.documentElement, "clientWidth");
      if (origInnerWidthDescriptor) Object.defineProperty(window, "innerWidth", origInnerWidthDescriptor);
      else Reflect.deleteProperty(window, "innerWidth");
    }
  });

  it("reference-counts overlapping overlays so scroll stays locked until final overlay unmounts", () => {
    function LockProbe() {
      useBodyScrollLock();
      return null;
    }

    document.documentElement.style.overflow = "auto";
    document.body.style.overflow = "auto";

    const first = render(<LockProbe />);
    expect(document.documentElement.style.overflow).toBe("hidden");

    const second = render(<LockProbe />);
    expect(document.documentElement.style.overflow).toBe("hidden");

    first.unmount();
    expect(document.documentElement.style.overflow).toBe("hidden");

    second.unmount();
    expect(document.documentElement.style.overflow).toBe("auto");
    expect(document.body.style.overflow).toBe("auto");

    document.documentElement.style.overflow = "";
    document.body.style.overflow = "";
  });
});

describe("Overlay Enter/Exit Presence & Reduced Motion (Ticket 02)", () => {
  it("transitions DetailDrawer and SettingsModal cleanly through open and closing phases and unmounts after exit", async () => {
    const user = userEvent.setup();
    const { adapter } = createTestAdapter();
    render(<App adapter={adapter} now={FIXTURE_NOW} />);

    await user.click(within(await screen.findByTestId("repo-card-1")).getByRole("button", { name: "Details" }));
    const drawerDialog = await screen.findByRole("dialog", { name: "Devolutions/UniGetUI details" });
    const drawerBackdrop = drawerDialog.parentElement as HTMLElement;
    await waitFor(() => expect(drawerBackdrop).toHaveAttribute("data-state", "open"));

    await user.click(within(drawerDialog).getByRole("button", { name: "Close drawer" }));
    expect(drawerBackdrop).toHaveAttribute("data-state", "closing");
    expect(drawerBackdrop).toHaveClass("pointer-events-none");
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Devolutions/UniGetUI details" })).not.toBeInTheDocument());

    await user.click(screen.getByRole("button", { name: "Settings" }));
    const settingsDialog = await screen.findByRole("dialog", { name: "Settings" });
    const settingsBackdrop = settingsDialog.parentElement as HTMLElement;
    await waitFor(() => expect(settingsBackdrop).toHaveAttribute("data-state", "open"));

    await user.click(within(settingsDialog).getByRole("button", { name: "Close" }));
    expect(settingsBackdrop).toHaveAttribute("data-state", "closing");
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Settings" })).not.toBeInTheDocument());
  });

  it("mounts and unmounts overlays immediately when prefers-reduced-motion: reduce is active", async () => {
    const user = userEvent.setup();
    const origMatchMedia = window.matchMedia;
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: query === "(prefers-reduced-motion: reduce)",
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));

    try {
      const { adapter } = createTestAdapter();
      render(<App adapter={adapter} now={FIXTURE_NOW} />);
      await user.click(within(await screen.findByTestId("repo-card-1")).getByRole("button", { name: "Details" }));
      const drawerDialog = await screen.findByRole("dialog", { name: "Devolutions/UniGetUI details" });
      expect(drawerDialog.parentElement).toHaveAttribute("data-state", "open");

      await user.click(within(drawerDialog).getByRole("button", { name: "Close drawer" }));
      expect(screen.queryByRole("dialog", { name: "Devolutions/UniGetUI details" })).not.toBeInTheDocument();
    } finally {
      window.matchMedia = origMatchMedia;
    }
  });
});

describe("Delete Repo Confirmation Modal (Ticket 04)", () => {
  it("requires confirmation, preserves DetailDrawer on Cancel/Escape/backdrop click, shows inline error on failure, and deletes on confirm", async () => {
    const user = userEvent.setup();
    const { adapter } = createTestAdapter();
    const fetchFeedSpy = vi.spyOn(adapter, "fetchFeed");
    const deleteSpy = vi.spyOn(adapter, "deleteRepo");

    render(<App adapter={adapter} now={FIXTURE_NOW} />);

    const card1 = await screen.findByTestId("repo-card-1");
    await user.click(within(card1).getByRole("button", { name: "Details" }));
    const drawer = await screen.findByRole("dialog", { name: "Devolutions/UniGetUI details" });

    // Edit Note unsaved draft to verify cancelling delete keeps DetailDrawer open & draft intact
    const noteInput = within(drawer).getByLabelText("Note");
    await user.type(noteInput, "Unsaved draft");

    // 1. Clicking Delete opens confirmation modal without calling deleteRepo
    await user.click(within(drawer).getByRole("button", { name: "Delete" }));
    let confirmDialog = await screen.findByRole("dialog", { name: "Confirm delete repository" });
    expect(within(confirmDialog).getByText("Devolutions/UniGetUI")).toBeInTheDocument();
    expect(within(confirmDialog).getByText(/re-import it unless you use Exclude/i)).toBeInTheDocument();
    expect(deleteSpy).not.toHaveBeenCalled();

    // 2. Pressing Escape closes ONLY confirmation modal while keeping DetailDrawer open
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Confirm delete repository" })).not.toBeInTheDocument());
    expect(screen.getByRole("dialog", { name: "Devolutions/UniGetUI details" })).toBeInTheDocument();
    expect(within(drawer).getByLabelText("Note")).toHaveValue("Core Windows updaterUnsaved draft");

    // 3. Clicking Cancel closes confirmation modal without deleting
    await user.click(within(drawer).getByRole("button", { name: "Delete" }));
    confirmDialog = await screen.findByRole("dialog", { name: "Confirm delete repository" });
    await user.click(within(confirmDialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Confirm delete repository" })).not.toBeInTheDocument());
    expect(screen.getByRole("dialog", { name: "Devolutions/UniGetUI details" })).toBeInTheDocument();

    // 4. Clicking confirmation backdrop closes ONLY confirmation modal without closing drawer
    await user.click(within(drawer).getByRole("button", { name: "Delete" }));
    confirmDialog = await screen.findByRole("dialog", { name: "Confirm delete repository" });
    await user.click(confirmDialog.parentElement as HTMLElement);
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Confirm delete repository" })).not.toBeInTheDocument());
    expect(screen.getByRole("dialog", { name: "Devolutions/UniGetUI details" })).toBeInTheDocument();

    // 5. Failed delete surfaces inline alert inside confirmation modal and keeps it open
    deleteSpy.mockRejectedValueOnce(new Error("Delete forbidden"));
    await user.click(within(drawer).getByRole("button", { name: "Delete" }));
    confirmDialog = await screen.findByRole("dialog", { name: "Confirm delete repository" });
    await user.click(within(confirmDialog).getByRole("button", { name: "Delete repo" }));
    expect(await within(confirmDialog).findByRole("alert")).toHaveTextContent("Delete forbidden");
    expect(screen.getByRole("dialog", { name: "Confirm delete repository" })).toBeInTheDocument();

    // 6. Confirming Delete repo deletes, updates KPIs in place without fetchFeed, closes both dialogs, and unlocks scroll
    await user.click(within(confirmDialog).getByRole("button", { name: "Delete repo" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Confirm delete repository" })).not.toBeInTheDocument());
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Devolutions/UniGetUI details" })).not.toBeInTheDocument());
    expect(screen.queryByTestId("repo-card-1")).not.toBeInTheDocument();
    expect(document.documentElement.style.overflow).toBe("");
    expect(fetchFeedSpy).toHaveBeenCalledTimes(1);
  });
});

describe("BrandLogo & Collapsible DetailDrawer Update History", () => {
  it("renders vector BrandLogo in Header (without FT badge) and LoginScreen", async () => {
    const { adapter } = createTestAdapter();
    vi.spyOn(adapter, "getAuthStatus").mockResolvedValueOnce({ enabled: true, authenticated: false });

    const { unmount } = render(<App adapter={adapter} now={FIXTURE_NOW} />);
    await screen.findByText("FOSS Tracker Sign In");
    expect(screen.getByTestId("brand-logo")).toBeInTheDocument();
    expect(screen.queryByText("FT")).not.toBeInTheDocument();
    unmount();

    const { adapter: authedAdapter } = createTestAdapter();
    render(<App adapter={authedAdapter} now={FIXTURE_NOW} />);
    const header = await screen.findByRole("banner");
    expect(within(header).getByTestId("brand-logo")).toBeInTheDocument();
    expect(within(header).queryByText("FT")).not.toBeInTheDocument();
  });

  it("expands newest Update #1 by default, toggles older notes, resets across repo switches, and resolves View all on GitHub URLs", async () => {
    const user = userEvent.setup();
    const { adapter, state } = createTestAdapter();
    const updatesMap: Record<number, Update[]> = {
      1: [
        ...KNOWN_TOTALS_UPDATES[1],
        {
          id: 100,
          repo_id: 1,
          kind: "release",
          label: "v2026.3.3",
          title: "UniGetUI 2026.3.3",
          published_at: "2026-11-01T10:00:00Z",
          url: "https://github.com/Devolutions/UniGetUI/releases/tag/v2026.3.3",
          is_prerelease: false,
        },
      ],
      4: [
        {
          id: 401,
          repo_id: 4,
          kind: "tag",
          label: "v1.2.0",
          title: "Tag v1.2.0",
          published_at: "2026-10-01T10:00:00Z",
          url: "https://github.com/owner/stale-cli/releases/tag/v1.2.0",
          is_prerelease: false,
        },
      ],
      5: [
        {
          id: 502,
          repo_id: 5,
          kind: "commit",
          label: "9f8e7d6",
          title: "feat: add streaming parser",
          summary: "Latest commit notes",
          published_at: "2026-12-04T09:30:00Z",
          url: "https://github.com/owner/commit-agent/commit/9f8e7d6",
          is_prerelease: false,
        },
        {
          id: 501,
          repo_id: 5,
          kind: "commit",
          label: "1a2b3c4",
          title: "fix: memory leak",
          summary: "Older commit summary",
          published_at: "2026-12-01T09:30:00Z",
          url: "https://github.com/owner/commit-agent/commit/1a2b3c4",
          is_prerelease: false,
        },
      ],
    };
    vi.spyOn(adapter, "fetchUpdates").mockImplementation(async (repoId) => updatesMap[repoId] ?? []);
    state.feed.repos = state.feed.repos.map((r) =>
      r.id === 5 ? { ...r, track_mode: "commit", branch_override: "feat/v2 beta" } : r
    );

    render(<App adapter={adapter} now={FIXTURE_NOW} />);

    // 1. Open repo 1 (release): #1 expanded, #2 & #3 collapsed with toggle, #4 (no notes) has no toggle
    await user.click(within(await screen.findByTestId("repo-card-1")).getByRole("button", { name: "Details" }));
    let drawer = await screen.findByRole("dialog", { name: "Devolutions/UniGetUI details" });
    const releaseHistoryLink = within(drawer).getByRole("link", { name: /View all on GitHub/i });
    expect(releaseHistoryLink).toHaveAttribute("href", "https://github.com/Devolutions/UniGetUI/releases");

    expect(within(drawer).getByText("Faster winget caching")).toBeInTheDocument();
    expect(within(drawer).queryByText("Bug fixes for scoop source refresh.")).not.toBeInTheDocument();
    expect(within(drawer).queryByText("Initial Windows 11 25H2 compatibility pass.")).not.toBeInTheDocument();

    // Only the 2 older Updates with notes (v2026.3.5, v2026.3.4) render Show notes toggles (v2026.3.3 has none)
    const toggles = within(drawer).getAllByRole("button", { name: /Show notes/i });
    expect(toggles).toHaveLength(2);
    expect(toggles[0]).toHaveAttribute("aria-expanded", "false");

    await user.click(toggles[0]);
    expect(within(drawer).getByText("Bug fixes for scoop source refresh.")).toBeInTheDocument();
    expect(within(drawer).getByRole("button", { name: /Hide notes/i })).toHaveAttribute("aria-expanded", "true");

    await user.click(within(drawer).getByRole("button", { name: /Hide notes/i }));
    expect(within(drawer).queryByText("Bug fixes for scoop source refresh.")).not.toBeInTheDocument();

    // Expand again, then close and verify repo switch resets expanded state & updates GitHub link
    await user.click(within(drawer).getAllByRole("button", { name: /Show notes/i })[0]);
    expect(within(drawer).getByText("Bug fixes for scoop source refresh.")).toBeInTheDocument();
    await user.click(within(drawer).getByRole("button", { name: "Close drawer" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Devolutions/UniGetUI details" })).not.toBeInTheDocument());

    // 2. Open repo 5 (commit + branch_override "feat/v2 beta"): newest summary visible, older commit collapsed, URL encodes branch
    await user.click(within(screen.getByTestId("repo-card-5")).getByRole("button", { name: "Details" }));
    drawer = await screen.findByRole("dialog", { name: "owner/commit-agent details" });
    expect(within(drawer).getByRole("link", { name: /View all on GitHub/i })).toHaveAttribute(
      "href",
      "https://github.com/owner/commit-agent/commits/feat/v2%20beta"
    );
    expect(within(drawer).getByText("Latest commit notes")).toBeInTheDocument();
    expect(within(drawer).queryByText("Older commit summary")).not.toBeInTheDocument();
    await user.click(within(drawer).getByRole("button", { name: "Close drawer" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "owner/commit-agent details" })).not.toBeInTheDocument());

    // 3. Re-open repo 1 -> previous expansion state reset back to collapsed
    await user.click(within(screen.getByTestId("repo-card-1")).getByRole("button", { name: "Details" }));
    drawer = await screen.findByRole("dialog", { name: "Devolutions/UniGetUI details" });
    expect(within(drawer).queryByText("Bug fixes for scoop source refresh.")).not.toBeInTheDocument();
    await user.click(within(drawer).getByRole("button", { name: "Close drawer" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Devolutions/UniGetUI details" })).not.toBeInTheDocument());

    // 4. Open repo 4 (tag): resolves /tags
    await user.click(within(screen.getByTestId("repo-card-4")).getByRole("button", { name: "Details" }));
    drawer = await screen.findByRole("dialog", { name: "owner/stale-cli details" });
    expect(within(drawer).getByRole("link", { name: /View all on GitHub/i })).toHaveAttribute(
      "href",
      "https://github.com/owner/stale-cli/tags"
    );
  });
});

describe("Notifications Workspace (List and detail) & Header Indicator", () => {
  it("shows calm Header button when healthy, shows red failure dot when failing, and supports multi-channel CRUD, pre-save Send test, rule matching, and deliveries", async () => {
    const user = userEvent.setup();
    const { adapter, state } = createTestAdapter();
    state.channels.push({
      id: 1,
      name: "Broken Channel",
      provider: "telegram",
      enabled: true,
      config: {
        bot_token_masked: "1111…9999",
        has_bot_token: true,
        chat_id: "12345",
        silent: false,
        disable_link_preview: true,
      },
      delivery_mode: "instant",
      scope_mode: "all",
      rule_groups: [],
      rule_priorities: [],
      rule_repo_ids: [],
      matched_repo_count: 9,
      last_status: "failed",
      last_error: "Telegram API 401: Unauthorized",
      created_at: FIXTURE_NOW.toISOString(),
      updated_at: FIXTURE_NOW.toISOString(),
    });
    state.deliveries[1] = [
      {
        id: 1,
        channel_id: 1,
        repo_full_name: "Devolutions/UniGetUI",
        update_kind: "release",
        update_label: "v2026.3.6",
        delivery_kind: "instant",
        status: "failed",
        error_message: "Telegram API 401: Unauthorized",
        created_at: FIXTURE_NOW.toISOString(),
      },
    ];
    state.feed.notifications_summary = { total_channels: 1, enabled_channels: 1, failing_channels: 1 };

    const testSpy = vi.spyOn(adapter, "testNotificationChannel");

    render(<App adapter={adapter} now={FIXTURE_NOW} />);

    // 1. Header Notifications button shows failure dot because failing_channels > 0
    const headerBtn = await screen.findByRole("button", { name: "Notifications" });
    expect(screen.getByTestId("notifications-failure-dot")).toBeInTheDocument();

    // 2. Open Notifications modal -> see saved channel and its failed delivery log
    await user.click(headerBtn);
    const dialog = await screen.findByRole("dialog", { name: "Notifications" });
    expect(within(dialog).getByText("Telegram API 401: Unauthorized")).toBeInTheDocument();

    // 3. Create a second Telegram channel targeting a Forum Topic and run pre-save Send test (first failing chat_id, then valid)
    await user.click(within(dialog).getByRole("button", { name: "Add channel" }));
    await user.type(within(dialog).getByLabelText("Channel Name"), "AI Forum Topic");
    await user.type(within(dialog).getByLabelText(/Bot Token/i), "99998888:TEST_SECRET_ABC");
    const chatInput = within(dialog).getByLabelText(/Chat ID/i);
    await user.type(chatInput, "invalid-chat");
    await user.type(within(dialog).getByLabelText(/Topic \/ Thread ID/i), "42");

    // Pre-save Send test with invalid chat returns specific error before saving
    await user.click(within(dialog).getByRole("button", { name: "Send test" }));
    expect(await within(dialog).findByText("Telegram API 400: chat not found")).toBeInTheDocument();
    expect(testSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        channel_id: undefined,
        name: "AI Forum Topic",
        provider: "telegram",
      })
    );

    // Fix chat_id, toggle P1 rule, watch live match count update, test again, then create
    await user.clear(chatInput);
    await user.type(chatInput, "-100999888777");
    await user.click(within(dialog).getByRole("button", { name: "P1" }));
    expect(within(dialog).getByText(/Matches 3 repos/i)).toBeInTheDocument();

    await user.click(within(dialog).getByRole("button", { name: "Send test" }));
    expect(await within(dialog).findByText("Test notification sent")).toBeInTheDocument();

    await user.click(within(dialog).getByRole("button", { name: "Create channel" }));
    expect(await within(dialog).findByText("Channel created")).toBeInTheDocument();
    expect(state.channels).toHaveLength(2);

    // 3b. Edit saved channel Chat ID and run Send test -> unsaved edit stays intact in the form
    const savedChatInput = within(dialog).getByLabelText(/Chat ID/i) as HTMLInputElement;
    await user.clear(savedChatInput);
    await user.type(savedChatInput, "-100111222333");
    await user.click(within(dialog).getByRole("button", { name: "Send test" }));
    expect(await within(dialog).findByText("Test notification sent")).toBeInTheDocument();
    expect(savedChatInput.value).toBe("-100111222333");

    // 4. Delete the broken channel -> Header failure dot disappears
    await user.click(within(dialog).getByText("Broken Channel"));
    await user.click(within(dialog).getByRole("button", { name: "Delete" }));
    await user.click(within(dialog).getByRole("button", { name: "Confirm delete" }));
    expect(await within(dialog).findByText("Channel deleted")).toBeInTheDocument();

    await user.click(within(dialog).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Notifications" })).not.toBeInTheDocument());
    expect(screen.queryByTestId("notifications-failure-dot")).not.toBeInTheDocument();
  });

  it("DetailDrawer shows Configure notifications CTA when no channels exist, displays matched chips, and saves mute & channel pins", async () => {
    const user = userEvent.setup();
    const { adapter, state } = createTestAdapter();
    const patchSpy = vi.spyOn(adapter, "patchRepo");

    // 1. No channels configured -> CTA opens Notifications workspace directly
    const { unmount } = render(<App adapter={adapter} now={FIXTURE_NOW} />);
    await user.click(within(await screen.findByTestId("repo-card-1")).getByRole("button", { name: "Details" }));
    let drawer = await screen.findByRole("dialog", { name: "Devolutions/UniGetUI details" });
    await user.click(within(drawer).getByRole("button", { name: "Configure notifications" }));
    expect(await screen.findByRole("dialog", { name: "Notifications" })).toBeInTheDocument();
    unmount();

    // 2. With channels configured -> matched chips, pin toggle, Mute notifications & reset on repo switch
    state.channels.push(
      {
        id: 1,
        name: "P1 Alerts",
        provider: "telegram",
        enabled: true,
        config: {
          bot_token_masked: "1111…2222",
          has_bot_token: true,
          chat_id: "11111",
          silent: false,
          disable_link_preview: true,
        },
        delivery_mode: "instant",
        scope_mode: "filtered",
        rule_groups: [],
        rule_priorities: [1],
        rule_repo_ids: [],
        matched_repo_count: 3,
        created_at: FIXTURE_NOW.toISOString(),
        updated_at: FIXTURE_NOW.toISOString(),
      },
      {
        id: 2,
        name: "AI Topic",
        provider: "telegram",
        enabled: true,
        config: {
          bot_token_masked: "3333…4444",
          has_bot_token: true,
          chat_id: "-100222",
          message_thread_id: 9,
          silent: false,
          disable_link_preview: true,
        },
        delivery_mode: "instant",
        scope_mode: "filtered",
        rule_groups: ["ai"],
        rule_priorities: [],
        rule_repo_ids: [],
        matched_repo_count: 2,
        created_at: FIXTURE_NOW.toISOString(),
        updated_at: FIXTURE_NOW.toISOString(),
      }
    );

    render(<App adapter={adapter} now={FIXTURE_NOW} />);
    await user.click(within(await screen.findByTestId("repo-card-1")).getByRole("button", { name: "Details" }));
    drawer = await screen.findByRole("dialog", { name: "Devolutions/UniGetUI details" });

    // Repo 1 is P1 core -> matches "P1 Alerts", does not match "AI Topic"
    const matchedArea = within(drawer).getByLabelText("Matched notification channels");
    expect(within(matchedArea).getByText("P1 Alerts")).toBeInTheDocument();
    expect(within(matchedArea).queryByText("AI Topic")).not.toBeInTheDocument();

    // Pin "AI Topic" -> appears in matched preview & persists via Save changes
    await user.click(within(drawer).getByRole("button", { name: "+ AI Topic" }));
    expect(within(matchedArea).getByText("AI Topic")).toBeInTheDocument();

    // Toggle Mute notifications -> matched preview turns to Muted
    const muteCheckbox = within(drawer).getByLabelText("Mute notifications");
    await user.click(muteCheckbox);
    expect(within(matchedArea).getByText("Muted")).toBeInTheDocument();

    await user.click(within(drawer).getByRole("button", { name: "Save changes" }));
    expect(patchSpy).toHaveBeenCalledWith(
      1,
      expect.objectContaining({
        notifications_muted: true,
        notification_channel_ids: [2],
      })
    );

    // Switch to repo 5 (not muted, ai P2) -> drawer notification controls reset cleanly to repo 5 state
    await user.click(within(drawer).getByRole("button", { name: "Close drawer" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Devolutions/UniGetUI details" })).not.toBeInTheDocument());
    await user.click(within(screen.getByTestId("repo-card-5")).getByRole("button", { name: "Details" }));
    drawer = await screen.findByRole("dialog", { name: "owner/commit-agent details" });
    expect(within(drawer).getByLabelText("Mute notifications")).not.toBeChecked();
    expect(within(within(drawer).getByLabelText("Matched notification channels")).getByText("AI Topic")).toBeInTheDocument();
  });
});

describe("Excluded Repos View & Instant Restore (Ticket 02)", () => {
  it("hides Exclude for pure custom repos, updates Sidebar Excluded count, filters excluded repos, restores with 1 click, and opens restored repo in DetailDrawer", async () => {
    const user = userEvent.setup();
    const { adapter } = createTestAdapter();
    const excludeSpy = vi.spyOn(adapter, "excludeRepo");
    const restoreSpy = vi.spyOn(adapter, "restoreExcluded");

    render(<App adapter={adapter} now={FIXTURE_NOW} />);
    await screen.findByTestId("repo-card-2");

    // 1. Pure custom repo (jdx/mise, id=2) must NOT show Exclude button; Delete stays visible.
    await user.click(within(screen.getByTestId("repo-card-2")).getByRole("button", { name: "Details" }));
    let drawer = await screen.findByRole("dialog", { name: "jdx/mise details" });
    expect(within(drawer).queryByRole("button", { name: "Exclude" })).not.toBeInTheDocument();
    expect(within(drawer).getByRole("button", { name: "Delete" })).toBeInTheDocument();
    await user.click(within(drawer).getByRole("button", { name: "Close drawer" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "jdx/mise details" })).not.toBeInTheDocument());

    // 2. Exclude starred repo (owner/fresh-star, id=9) and custom+starred (astral-sh/uv, id=3)
    const sidebar = screen.getByRole("complementary", { name: "Feed navigation" });
    expect(within(sidebar).getByRole("button", { name: /Excluded/i })).toHaveTextContent("0");

    await user.click(within(screen.getByTestId("repo-card-9")).getByRole("button", { name: "Details" }));
    drawer = await screen.findByRole("dialog", { name: "owner/fresh-star details" });
    await user.click(within(drawer).getByRole("button", { name: "Exclude" }));
    await waitFor(() => expect(screen.queryByTestId("repo-card-9")).not.toBeInTheDocument());
    expect(excludeSpy).toHaveBeenCalledWith(9, "Muted from detail drawer");
    expect(within(sidebar).getByRole("button", { name: /Excluded/i })).toHaveTextContent("1");

    await user.click(within(screen.getByTestId("repo-card-3")).getByRole("button", { name: "Details" }));
    drawer = await screen.findByRole("dialog", { name: "astral-sh/uv details" });
    await user.click(within(drawer).getByRole("button", { name: "Exclude" }));
    await waitFor(() => expect(screen.queryByTestId("repo-card-3")).not.toBeInTheDocument());
    expect(within(sidebar).getByRole("button", { name: /Excluded/i })).toHaveTextContent("2");

    // 3. Switch to Excluded view (and check mobile Menu also lists Excluded with count)
    await user.click(screen.getByRole("button", { name: "Menu" }));
    const mobileMenu = await screen.findByRole("dialog", { name: "Navigation menu" });
    expect(within(mobileMenu).getByRole("button", { name: /Excluded/i })).toHaveTextContent("2");
    await user.click(within(mobileMenu).getByRole("button", { name: /Excluded/i }));

    const excludedView = await screen.findByRole("region", { name: "Excluded Repos" });
    expect(within(excludedView).getByText("owner/fresh-star")).toBeInTheDocument();
    expect(within(excludedView).getByText("astral-sh/uv")).toBeInTheDocument();
    expect(within(excludedView).getAllByText("Muted from detail drawer")).toHaveLength(2);

    // 4. Client-side search filters by name and clears via both Clear search button and Escape
    const searchInput = within(excludedView).getByLabelText("Search excluded repositories");
    await user.type(searchInput, "nope-missing");
    expect(within(excludedView).getByText("No excluded repositories match filters")).toBeInTheDocument();
    await user.click(within(excludedView).getByRole("button", { name: "Clear search" }));
    await user.type(searchInput, "fresh-star");
    expect(within(excludedView).getByText("owner/fresh-star")).toBeInTheDocument();
    expect(within(excludedView).queryByText("astral-sh/uv")).not.toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(searchInput).toHaveValue("");
    expect(within(excludedView).getByText("astral-sh/uv")).toBeInTheDocument();
    await user.type(searchInput, "fresh-star");

    // 5. Restore failure keeps row in list and surfaces alert without decrementing count
    restoreSpy.mockRejectedValueOnce(new Error("GitHub unavailable"));
    await user.click(within(excludedView).getByRole("button", { name: "Restore owner/fresh-star" }));
    expect(await within(excludedView).findByRole("alert")).toHaveTextContent("GitHub unavailable");
    expect(within(excludedView).getByText("owner/fresh-star")).toBeInTheDocument();
    expect(within(sidebar).getByRole("button", { name: /Excluded/i })).toHaveTextContent("2");

    // 6. Successful 1-click Restore removes row, decrements Excluded count, and lets Open launch DetailDrawer
    await user.click(within(excludedView).getByRole("button", { name: "Restore owner/fresh-star" }));
    await waitFor(() => expect(within(excludedView).queryByRole("button", { name: "Restore owner/fresh-star" })).not.toBeInTheDocument());
    expect(restoreSpy).toHaveBeenLastCalledWith("owner/fresh-star");
    expect(within(sidebar).getByRole("button", { name: /Excluded/i })).toHaveTextContent("1");

    const notice = await within(excludedView).findByRole("status");
    expect(notice).toHaveTextContent("Restored owner/fresh-star (v1.0.3)");
    await user.click(within(notice).getByRole("button", { name: "Open" }));
    const restoredDrawer = await screen.findByRole("dialog", { name: "owner/fresh-star details" });
    expect(within(restoredDrawer).getByText("starred")).toBeInTheDocument();

    await user.click(within(restoredDrawer).getByRole("button", { name: "Close drawer" }));
    await user.click(within(sidebar).getByRole("button", { name: /^All/i }));
    await waitFor(() => expect(screen.getByText("owner/fresh-star")).toBeInTheDocument());
  });
});

describe("Tracked Gists (Ticket 01-03)", () => {
  function feedWithGist(): FeedResponse {
    const feed = cloneFeed(KNOWN_TOTALS_FEED);
    feed.repos.push({ ...GIST_FIXTURE_REPO } as TrackedRepo);
    feed.stats.total_repos += 1;
    feed.stats.visible_repos += 1;
    feed.stats.unread_total += 1;
    feed.stats.gist_count = 1;
    return feed;
  }

  it("shows the Gists view with count, Gist badge, revision label, and a drawer without Track Mode controls", async () => {
    const user = userEvent.setup();
    const { adapter } = createTestAdapter(feedWithGist());
    const patchSpy = vi.spyOn(adapter, "patchRepo");

    render(<App adapter={adapter} now={FIXTURE_NOW} />);
    await screen.findByTestId("repo-card-11");

    const sidebar = screen.getByRole("complementary", { name: "Feed navigation" });
    const gistsEntry = within(sidebar).getByRole("button", { name: /Gists/i });
    expect(gistsEntry).toHaveTextContent("1");

    const card = screen.getByTestId("repo-card-11");
    expect(within(card).getByText("Handy shell prompt snippets")).toBeInTheDocument();
    expect(within(card).getByText("Gist")).toBeInTheDocument();
    expect(within(card).getByText("Revision")).toBeInTheDocument();
    expect(within(card).getByText("abc1234")).toBeInTheDocument();

    await user.click(gistsEntry);
    await waitFor(() => expect(screen.queryByTestId("repo-card-1")).not.toBeInTheDocument());
    expect(screen.getByTestId("repo-card-11")).toBeInTheDocument();

    await user.click(within(screen.getByTestId("repo-card-11")).getByRole("button", { name: "Details" }));
    const drawer = await screen.findByRole("dialog", { name: "octocat/a1b2c3d4e5f60718293a4b5c6d7e8f90 details" });
    expect(within(drawer).getByText("prompt.sh")).toBeInTheDocument();
    expect(within(drawer).getByText("README.txt")).toBeInTheDocument();
    expect(within(drawer).queryByLabelText("Track Mode")).not.toBeInTheDocument();
    expect(within(drawer).queryByLabelText("Branch override")).not.toBeInTheDocument();
    expect(within(drawer).queryByText("Include pre-releases")).not.toBeInTheDocument();
    expect(within(drawer).queryByRole("button", { name: "Switch to commit" })).not.toBeInTheDocument();
    expect(within(drawer).getByRole("link", { name: /View all on GitHub/i })).toHaveAttribute(
      "href",
      "https://gist.github.com/octocat/a1b2c3d4e5f60718293a4b5c6d7e8f90/revisions"
    );

    await user.click(within(drawer).getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(patchSpy).toHaveBeenCalled());
    expect(patchSpy.mock.calls[0][1]).toMatchObject({ track_mode: "commit", include_prereleases: false, branch_override: "" });
  });

  it("adds a gist from a URL and hides repo-only fields", async () => {
    const user = userEvent.setup();
    const { adapter } = createTestAdapter();
    const createSpy = vi.spyOn(adapter, "createRepo");

    render(<App adapter={adapter} now={FIXTURE_NOW} />);
    await screen.findByTestId("repo-card-2");

    await user.click(screen.getByRole("button", { name: "Add repo" }));
    const addDialog = await screen.findByRole("dialog", { name: "Add Tracked Repo" });
    expect(within(addDialog).getByLabelText("Track Mode")).toBeInTheDocument();
    await user.type(within(addDialog).getByLabelText(/Repository/i), "https://gist.github.com/octocat/a1b2c3d4e5f60718293a4b5c6d7e8f90");
    expect(within(addDialog).queryByLabelText("Track Mode")).not.toBeInTheDocument();
    expect(within(addDialog).queryByLabelText("Branch override")).not.toBeInTheDocument();
    expect(within(addDialog).getByText("Gist: tracked by revisions only.")).toBeInTheDocument();
    await user.click(within(addDialog).getByRole("button", { name: "Add repository" }));
    await waitFor(() => expect(createSpy).toHaveBeenCalled());
    expect(createSpy.mock.calls[0][0]).toMatchObject({ track_mode: "commit", include_prereleases: false });

    const sidebar = screen.getByRole("complementary", { name: "Feed navigation" });
    await waitFor(() => expect(within(sidebar).getByRole("button", { name: /Gists/i })).toHaveTextContent("1"));
  });

  it("excludes a starred gist and restores it from the Excluded view with a Gist badge", async () => {
    const user = userEvent.setup();
    const { adapter } = createTestAdapter(feedWithGist());

    render(<App adapter={adapter} now={FIXTURE_NOW} />);
    await user.click(within(await screen.findByTestId("repo-card-11")).getByRole("button", { name: "Details" }));
    const drawer = await screen.findByRole("dialog", { name: "octocat/a1b2c3d4e5f60718293a4b5c6d7e8f90 details" });
    await user.click(within(drawer).getByRole("button", { name: "Exclude" }));
    await waitFor(() => expect(screen.queryByTestId("repo-card-11")).not.toBeInTheDocument());

    const sidebar = screen.getByRole("complementary", { name: "Feed navigation" });
    await user.click(within(sidebar).getByRole("button", { name: /Excluded/i }));
    const excludedView = await screen.findByRole("region", { name: "Excluded Repos" });
    expect(within(excludedView).getByText("Gist")).toBeInTheDocument();
    expect(within(excludedView).getByRole("link", { name: /Open octocat\/a1b2c3d4e5f60718293a4b5c6d7e8f90 on GitHub/i })).toHaveAttribute(
      "href",
      "https://gist.github.com/octocat/a1b2c3d4e5f60718293a4b5c6d7e8f90"
    );
    await user.click(within(excludedView).getByRole("button", { name: "Restore octocat/a1b2c3d4e5f60718293a4b5c6d7e8f90" }));
    await waitFor(() => expect(within(excludedView).queryByRole("button", { name: /^Restore octocat/ })).not.toBeInTheDocument());
    expect(within(sidebar).getByRole("button", { name: /Gists/i })).toHaveTextContent("1");
  });
});

describe("Header GitHub repository button", () => {
  it("normalizes package.json repository values and rejects unsafe URLs", () => {
    expect(
      resolveRepositoryUrl({ type: "git", url: "git+https://github.com/HungNth/foss-tracker.git" })
    ).toBe("https://github.com/HungNth/foss-tracker");
    expect(resolveRepositoryUrl("github:HungNth/foss-tracker")).toBe("https://github.com/HungNth/foss-tracker");
    expect(resolveRepositoryUrl("git@github.com:HungNth/foss-tracker.git")).toBe(
      "https://github.com/HungNth/foss-tracker"
    );
    expect(resolveRepositoryUrl("HungNth/foss-tracker")).toBe("https://github.com/HungNth/foss-tracker");
    expect(resolveRepositoryUrl("http://github.com/HungNth/foss-tracker")).toBeNull();
    expect(resolveRepositoryUrl("javascript:alert(1)")).toBeNull();
    expect(resolveRepositoryUrl("")).toBeNull();
    expect(resolveRepositoryUrl(undefined)).toBeNull();
  });

  it("renders a safe external link to the project repository from root package.json", async () => {
    const { adapter } = createTestAdapter();
    render(<App adapter={adapter} now={FIXTURE_NOW} />);

    const header = await screen.findByRole("banner");
    const repoLink = within(header).getByRole("link", { name: "GitHub repository" });
    expect(repoLink).toHaveAttribute("href", "https://github.com/HungNth/foss-tracker");
    expect(repoLink).toHaveAttribute("target", "_blank");
    expect(repoLink).toHaveAttribute("rel", "noopener noreferrer");
  });
});

describe("Server-Side Feed Pagination, Bulk Seen & Lazy Notifications Projection (Tickets 01-02)", () => {
  function buildManyReposFeed(total: number): FeedResponse {
    const base = cloneFeed(KNOWN_TOTALS_FEED);
    const repos: TrackedRepo[] = Array.from({ length: total }, (_, idx) => {
      const id = idx + 1;
      const num = String(id).padStart(3, "0");
      return {
        id,
        kind: "repo",
        full_name: `acme/tool-${num}`,
        description: id % 2 === 0 ? "Target pagination item" : "Plain utility",
        html_url: `https://github.com/acme/tool-${num}`,
        stars: 100 + id,
        language: "Go",
        archived: false,
        is_private: false,
        group: id % 2 === 0 ? "dev" : "core",
        priority: id <= 20 ? 1 : id <= 40 ? 2 : 3,
        origin: "custom",
        track_mode: "auto",
        include_prereleases: false,
        latest: {
          kind: "release",
          label: `v1.0.${id}`,
          title: `Release ${id}`,
          summary: "Summary",
          published_at: new Date(FIXTURE_NOW.getTime() - id * 60_000).toISOString(),
          url: `https://github.com/acme/tool-${num}/releases/tag/v1.0.${id}`,
          is_prerelease: false,
        },
        stale_release: false,
        seen_label: id % 3 === 0 ? `v1.0.${id}` : "",
        unread: id % 3 !== 0,
        status: "ok",
      };
    });
    return recomputeStats({ ...base, repos });
  }

  it("defaults to page_size=300, supports 50/100/300 switching & persistence, Compact global index, ?page= URL sync, popstate, and filter reset", async () => {
    window.history.replaceState(null, "", "/");
    try {
      const user = userEvent.setup();
      const { adapter } = createTestAdapter(buildManyReposFeed(60));
      let savedPrefs: { theme?: "dark" | "light" | "system"; viewMode?: "cards" | "compact"; pageSize?: 50 | 100 | 300 } = {};
      adapter.loadPreferences = vi.fn(async () => savedPrefs);
      adapter.savePreferences = vi.fn(async (next) => {
        savedPrefs = { ...savedPrefs, ...next };
      });
      const fetchFeedSpy = vi.spyOn(adapter, "fetchFeed");

      render(<App adapter={adapter} now={FIXTURE_NOW} />);

      await screen.findByTestId("repo-card-1");
      expect(fetchFeedSpy).toHaveBeenCalledWith(expect.objectContaining({ page: 1, page_size: 300 }));
      expect(screen.getByTestId("pagination-summary")).toHaveTextContent("Showing 1–60 of 60");
      expect(screen.getByLabelText("Items per page")).toHaveValue("300");

      // Switch page size to 50 -> persists, resets to page 1, shows Prev / page 1 / page 2 / Next
      await user.selectOptions(screen.getByLabelText("Items per page"), "50");
      await waitFor(() => expect(screen.getByTestId("pagination-summary")).toHaveTextContent("Showing 1–50 of 60"));
      expect(savedPrefs.pageSize).toBe(50);

      // Navigate to page 2 -> updates URL ?page=2, Compact mode numbers 51..60
      await user.click(screen.getByRole("button", { name: "Page 2" }));
      await waitFor(() => expect(screen.getByTestId("pagination-summary")).toHaveTextContent("Showing 51–60 of 60"));
      expect(window.location.search).toContain("page=2");

      await user.click(screen.getByRole("button", { name: "Compact" }));
      expect(await screen.findByTestId("repo-row-index-51")).toHaveTextContent("51");
      expect(screen.getByTestId("repo-row-index-60")).toHaveTextContent("60");

      // Browser popstate back to page 1 loads page 1
      window.history.replaceState(null, "", "/");
      fireEvent(window, new PopStateEvent("popstate"));
      await waitFor(() => expect(screen.getByTestId("pagination-summary")).toHaveTextContent("Showing 1–50 of 60"));
      expect(screen.getByTestId("repo-row-index-1")).toHaveTextContent("1");

      // Navigate to page 2 again, then apply a filter -> resets to page 1 and clears ?page=2
      await user.click(screen.getByRole("button", { name: "Next page" }));
      await waitFor(() => expect(window.location.search).toContain("page=2"));
      await user.click(screen.getByRole("button", { name: "P1" }));
      await waitFor(() => expect(screen.getByTestId("pagination-summary")).toHaveTextContent("Showing 1–20 of 20"));
      expect(window.location.search).toBe("");
    } finally {
      window.history.replaceState(null, "", "/");
    }
  });

  it("initializes from ?page=2 URL param and reloads cleanly when deleting the sole item on page 2", async () => {
    window.history.replaceState(null, "", "/?page=2");
    try {
      const user = userEvent.setup();
      const { adapter } = createTestAdapter(buildManyReposFeed(51));
      adapter.loadPreferences = vi.fn(async () => ({ pageSize: 50 as const }));

      render(<App adapter={adapter} now={FIXTURE_NOW} />);

      await waitFor(() => expect(screen.getByTestId("pagination-summary")).toHaveTextContent("Showing 51–51 of 51"));
      const card51 = await screen.findByTestId("repo-card-51");
      await user.click(within(card51).getByRole("button", { name: "Details" }));
      const drawer = await screen.findByRole("dialog", { name: "acme/tool-051 details" });
      await user.click(within(drawer).getByRole("button", { name: "Delete" }));
      const confirm = await screen.findByRole("dialog", { name: "Confirm delete repository" });
      await user.click(within(confirm).getByRole("button", { name: "Delete repo" }));

      // Deleting sole item on page 2 triggers clamp back to page 1 with all 50 remaining items
      await waitFor(() => expect(screen.getByTestId("pagination-summary")).toHaveTextContent("Showing 1–50 of 50"));
      expect(window.location.search).toBe("");
    } finally {
      window.history.replaceState(null, "", "/");
    }
  });

  it("marks filtered items across all pages via filter-scoped bulkMarkSeen and lazily loads NotificationsModal repo projection", async () => {
    window.history.replaceState(null, "", "/");
    try {
      const user = userEvent.setup();
      const { adapter, state } = createTestAdapter(buildManyReposFeed(60));
      adapter.loadPreferences = vi.fn(async () => ({ pageSize: 50 as const }));
      const bulkSpy = vi.spyOn(adapter, "bulkMarkSeen");
      const notifReposSpy = vi.spyOn(adapter, "fetchNotificationRepos");

      render(<App adapter={adapter} now={FIXTURE_NOW} />);
      await screen.findByTestId("repo-card-1");

      // fetchNotificationRepos must NOT run on initial dashboard startup
      expect(notifReposSpy).not.toHaveBeenCalled();

      // Filter by Dev & CLI (30 items: 20 unread across the filtered set; wait pageSize=50 fits 30, so let's also test all 40 unread across 2 pages!)
      // Across all 60 items (page_size=50): ids not divisible by 3 are unread = 40 unread across page 1 & page 2
      const markBtn = screen.getByRole("button", { name: /Mark seen \(40\)/i });
      await user.click(markBtn);
      await waitFor(() => expect(bulkSpy).toHaveBeenCalledWith({ filter: {} }));
      await waitFor(() => expect(screen.getByRole("button", { name: /Mark seen \(0\)/i })).toBeDisabled());
      expect(state.feed.repos.every((r) => !r.unread)).toBe(true);

      // Open NotificationsModal while on page 1 -> lazily fetches full repo projection including page-2 repo tool-060
      await user.click(screen.getByRole("button", { name: "Notifications" }));
      const notifDialog = await screen.findByRole("dialog", { name: "Notifications" });
      await waitFor(() => expect(notifReposSpy).toHaveBeenCalledTimes(1));

      await user.click(within(notifDialog).getByRole("button", { name: "All Tracked Repos" }));
      expect(await within(notifDialog).findByText(/Matches 60 repos/i)).toBeInTheDocument();

      await user.click(within(notifDialog).getByRole("button", { name: "Filtered" }));
      await user.type(within(notifDialog).getByLabelText("Filter specific repos"), "tool-060");
      const pinCheckbox = await within(notifDialog).findByRole("checkbox", { name: /acme\/tool-060/i });
      await user.click(pinCheckbox);
      expect(within(notifDialog).getByText(/Matches 1 repo\b/i)).toBeInTheDocument();
    } finally {
      window.history.replaceState(null, "", "/");
    }
  });

  it("reconciles filtered views in place on DetailDrawer Seen and resolves Priority 1 sidebar vs P2 toolbar cleanly", async () => {
    window.history.replaceState(null, "", "/");
    try {
      const user = userEvent.setup();
      const { adapter } = createTestAdapter();
      render(<App adapter={adapter} now={FIXTURE_NOW} />);
      await screen.findByTestId("repo-card-1");

      // Switch to Sidebar Unread view (5 items), then Mark seen on card 1 inside DetailDrawer
      const sidebar = screen.getByRole("complementary", { name: "Feed navigation" });
      await user.click(within(sidebar).getByRole("button", { name: /^Unread/i }));
      await waitFor(() => expect(screen.getByTestId("pagination-summary")).toHaveTextContent("Showing 1–5 of 5"));

      await user.click(within(screen.getByTestId("repo-card-1")).getByRole("button", { name: "Details" }));
      const drawer = await screen.findByRole("dialog", { name: "Devolutions/UniGetUI details" });
      await user.click(within(drawer).getByRole("button", { name: "Mark seen" }));

      // Card 1 leaves the Unread view immediately and pagination total updates 5 -> 4
      await waitFor(() => expect(screen.queryByTestId("repo-card-1")).not.toBeInTheDocument());
      expect(screen.getByTestId("pagination-summary")).toHaveTextContent("Showing 1–4 of 4");
      await user.click(within(drawer).getByRole("button", { name: "Close drawer" }));

      // Switch to Priority 1 sidebar view, then click P2 in Toolbar -> shows P2 repos (4 items) and deactivates Priority 1 sidebar pill
      await user.click(within(sidebar).getByRole("button", { name: /Priority 1/i }));
      await waitFor(() => expect(screen.getByTestId("pagination-summary")).toHaveTextContent("Showing 1–3 of 3"));

      await user.click(screen.getByRole("button", { name: /^P2$/ }));
      await waitFor(() => expect(screen.getByTestId("pagination-summary")).toHaveTextContent("Showing 1–4 of 4"));
      expect(screen.getByTestId("repo-card-5")).toBeInTheDocument();
    } finally {
      window.history.replaceState(null, "", "/");
    }
  });

  it("shows dismissible App Release banner on Web & Extension, persists per-version dismiss, and displays server version in Settings", async () => {
    const user = userEvent.setup();
    const baseFeed = cloneFeed(KNOWN_TOTALS_FEED);
    baseFeed.app_release = {
      current_version: "v0.1.0",
      latest_version: "v0.2.0",
      release_url: "https://github.com/HungNth/foss-tracker/releases/tag/v0.2.0",
      update_available: true,
    };

    const { adapter } = createTestAdapter(baseFeed);
    let storedPrefs: { dismissedAppVersion?: string; theme?: "dark" | "light" | "system"; viewMode?: "cards" | "compact"; pageSize?: 50 | 100 | 300 } = {};
    adapter.kind = "extension";
    adapter.loadPreferences = vi.fn(async () => storedPrefs);
    adapter.savePreferences = vi.fn(async (next) => {
      storedPrefs = { ...storedPrefs, ...next };
    });

    const writeTextMock = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", {
      ...navigator,
      clipboard: { writeText: writeTextMock },
    });

    try {
      const { unmount } = render(<App adapter={adapter} now={FIXTURE_NOW} />);
      const banner = await screen.findByTestId("app-release-banner");
      expect(banner).toHaveTextContent("v0.1.0");
      expect(banner).toHaveTextContent("v0.2.0");

      const releaseLink = within(banner).getByRole("link", { name: /View release/i });
      expect(releaseLink).toHaveAttribute("href", "https://github.com/HungNth/foss-tracker/releases/tag/v0.2.0");
      expect(releaseLink).toHaveAttribute("target", "_blank");
      expect(releaseLink).toHaveAttribute("rel", "noopener noreferrer");

      // One-click copy upgrade command
      await user.click(within(banner).getByRole("button", { name: /Copy upgrade cmd/i }));
      await waitFor(() => expect(writeTextMock).toHaveBeenCalledWith("docker compose pull && docker compose up -d"));
      expect(await within(banner).findByText("Copied")).toBeInTheDocument();

      // Open Settings modal -> displays running server version and latest App Release link
      await user.click(screen.getByRole("button", { name: "Settings" }));
      const settingsDialog = await screen.findByRole("dialog", { name: "Settings" });
      expect(within(settingsDialog).getByText("Server version")).toBeInTheDocument();
      expect(within(settingsDialog).getByText("v0.1.0")).toBeInTheDocument();
      expect(within(settingsDialog).getByRole("link", { name: /Latest:\s*v0\.2\.0/i })).toHaveAttribute(
        "href",
        "https://github.com/HungNth/foss-tracker/releases/tag/v0.2.0"
      );
      await user.click(within(settingsDialog).getByRole("button", { name: "Close" }));
      await waitFor(() => expect(screen.queryByRole("dialog", { name: "Settings" })).not.toBeInTheDocument());

      // Dismiss hides v0.2.0 across remounts/reloads
      await user.click(within(banner).getByRole("button", { name: /Dismiss/i }));
      expect(screen.queryByTestId("app-release-banner")).not.toBeInTheDocument();
      expect(storedPrefs.dismissedAppVersion).toBe("v0.2.0");
      unmount();

      // Remount with same v0.2.0 -> still hidden
      const secondMount = render(<App adapter={adapter} now={FIXTURE_NOW} />);
      await screen.findByTestId("repo-card-1");
      expect(screen.queryByTestId("app-release-banner")).not.toBeInTheDocument();
      secondMount.unmount();

      // Newer version v0.3.0 with unsafe URL -> banner reappears, unsafe link stripped, failed clipboard keeps button uncopied
      const writeTextFail = vi.fn().mockRejectedValue(new Error("clipboard denied"));
      vi.stubGlobal("navigator", {
        ...navigator,
        clipboard: { writeText: writeTextFail },
      });
      const newerFeed = cloneFeed(KNOWN_TOTALS_FEED);
      newerFeed.app_release = {
        current_version: "v0.1.0",
        latest_version: "v0.3.0",
        release_url: "javascript:alert(1)",
        update_available: true,
      };
      const { adapter: adapter3 } = createTestAdapter(newerFeed);
      adapter3.loadPreferences = vi.fn(async () => storedPrefs);
      const thirdMount = render(<App adapter={adapter3} now={FIXTURE_NOW} />);
      const banner3 = await screen.findByTestId("app-release-banner");
      expect(banner3).toHaveTextContent("v0.3.0");
      expect(within(banner3).queryByRole("link")).not.toBeInTheDocument();
      await user.click(within(banner3).getByRole("button", { name: /Copy upgrade cmd/i }));
      await waitFor(() => expect(writeTextFail).toHaveBeenCalledTimes(1));
      expect(within(banner3).queryByText("Copied")).not.toBeInTheDocument();
      thirdMount.unmount();

      // dev build -> banner suppressed even if update_available is false while Settings shows dev
      const devFeed = cloneFeed(KNOWN_TOTALS_FEED);
      devFeed.app_release = {
        current_version: "dev",
        latest_version: "v0.3.0",
        release_url: "https://github.com/HungNth/foss-tracker/releases/tag/v0.3.0",
        update_available: false,
      };
      const { adapter: devAdapter } = createTestAdapter(devFeed);
      const devMount = render(<App adapter={devAdapter} now={FIXTURE_NOW} />);
      await screen.findByTestId("repo-card-1");
      expect(screen.queryByTestId("app-release-banner")).not.toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "Settings" }));
      const devSettings = await screen.findByRole("dialog", { name: "Settings" });
      expect(within(devSettings).getByText("dev")).toBeInTheDocument();
      expect(within(devSettings).getByRole("link", { name: /Latest:\s*v0\.3\.0/i })).toBeInTheDocument();
      await user.click(within(devSettings).getByRole("button", { name: "Close" }));
      await waitFor(() => expect(screen.queryByRole("dialog", { name: "Settings" })).not.toBeInTheDocument());
      devMount.unmount();

      // Newer running version than GitHub latest (update_available=false) hides both banner and older "Latest:" link
      const aheadFeed = cloneFeed(KNOWN_TOTALS_FEED);
      aheadFeed.app_release = {
        current_version: "v1.10.0",
        latest_version: "v1.2.0",
        release_url: "https://github.com/HungNth/foss-tracker/releases/tag/v1.2.0",
        update_available: false,
      };
      const { adapter: aheadAdapter } = createTestAdapter(aheadFeed);
      render(<App adapter={aheadAdapter} now={FIXTURE_NOW} />);
      await screen.findByTestId("repo-card-1");
      expect(screen.queryByTestId("app-release-banner")).not.toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "Settings" }));
      const aheadSettings = await screen.findByRole("dialog", { name: "Settings" });
      expect(within(aheadSettings).getByText("v1.10.0")).toBeInTheDocument();
      expect(within(aheadSettings).queryByRole("link", { name: /Latest:/i })).not.toBeInTheDocument();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("supports Extension Sign In with editable Server URL, unified Access token (AUTH_TOKEN) labels, Header Sign out, MCP Bearer placeholder, and offline cached fallback", async () => {
    const user = userEvent.setup();
    const { adapter } = createTestAdapter();
    let serverUrl = "http://localhost:8080";
    let token = "";
    let offline = false;

    const extAdapter: RuntimeAdapter = {
      ...adapter,
      kind: "extension",
      readCachedFeed: async () => ({ feed: cloneFeed(KNOWN_TOTALS_FEED), lastError: null }),
      getExtensionSettings: async () => ({ serverUrl, apiToken: token, refreshMinutes: 60 }),
      saveExtensionSettings: async (next) => {
        serverUrl = next.serverUrl;
        token = next.apiToken;
      },
      getAuthStatus: async () => {
        if (offline) throw new Error("Network failure");
        if (serverUrl === "https://open.example.com") {
          return { enabled: false, authenticated: true };
        }
        return { enabled: true, authenticated: token === "good-secret" };
      },
      login: async (nextToken, options) => {
        const nextUrl = options?.serverUrl ?? serverUrl;
        if (nextUrl === "https://open.example.com") {
          serverUrl = nextUrl;
          token = "";
          return { enabled: false, authenticated: true };
        }
        if (nextToken !== "good-secret") {
          throw new Error("Invalid Access token (AUTH_TOKEN)");
        }
        serverUrl = nextUrl;
        token = nextToken;
        return { enabled: true, authenticated: true };
      },
      logout: async () => {
        token = "";
      },
    };

    const view = render(<App adapter={extAdapter} now={FIXTURE_NOW} />);

    // 1. Unauthenticated Extension opens Sign In with pre-filled Server URL & Access token (AUTH_TOKEN)
    expect(await screen.findByText("FOSS Tracker Sign In")).toBeInTheDocument();
    const urlInput = screen.getByLabelText("Server URL") as HTMLInputElement;
    const tokenInput = screen.getByLabelText(/Access token \(AUTH_TOKEN\)/i) as HTMLInputElement;
    expect(urlInput.value).toBe("http://localhost:8080");

    // 2. Wrong token keeps edited Server URL and displays inline error
    await user.clear(urlInput);
    await user.type(urlInput, "https://tracker.example.com");
    await user.type(tokenInput, "wrong-secret");
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Invalid Access token (AUTH_TOKEN)");
    expect((screen.getByLabelText("Server URL") as HTMLInputElement).value).toBe("https://tracker.example.com");

    // 3. Valid token signs in, shows Header Sign out button & Settings unified label + MCP Bearer placeholder
    await user.clear(screen.getByLabelText(/Access token \(AUTH_TOKEN\)/i));
    await user.type(screen.getByLabelText(/Access token \(AUTH_TOKEN\)/i), "good-secret");
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByTestId("repo-card-1")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sign out" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Settings" }));
    const settingsDialog = await screen.findByRole("dialog", { name: "Settings" });
    expect(within(settingsDialog).getByLabelText(/Access token \(AUTH_TOKEN\)/i)).toBeInTheDocument();
    expect(within(settingsDialog).getByLabelText("MCP client configuration JSON")).toHaveTextContent(
      "Bearer <YOUR_AUTH_TOKEN>"
    );
    await user.click(within(settingsDialog).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Settings" })).not.toBeInTheDocument());

    // 4. Signing out returns to Sign In, where user can switch to an auth-disabled Server URL with blank token
    await user.click(screen.getByRole("button", { name: "Sign out" }));
    expect(await screen.findByText("FOSS Tracker Sign In")).toBeInTheDocument();
    const urlInputAfterLogout = screen.getByLabelText("Server URL") as HTMLInputElement;
    await user.clear(urlInputAfterLogout);
    await user.type(urlInputAfterLogout, "https://open.example.com");
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByTestId("repo-card-1")).toBeInTheDocument();
    view.unmount();

    // 5. Offline network error preserves cached dashboard and displays error banner instead of Sign In
    offline = true;
    serverUrl = "https://tracker.example.com";
    token = "good-secret";
    render(<App adapter={extAdapter} now={FIXTURE_NOW} />);
    expect(await screen.findByTestId("repo-card-1")).toBeInTheDocument();
    expect(await screen.findByRole("alert")).toHaveTextContent(/Couldn't refresh: Network failure/);
    expect(screen.queryByText("FOSS Tracker Sign In")).not.toBeInTheDocument();
  });

  it("displays Star Count in Cards, Compact, and Detail Drawer (including 0-star repos) and omits it for Tracked Gists", async () => {
    const user = userEvent.setup();
    const mixedFeed = cloneFeed(KNOWN_TOTALS_FEED);
    const zeroStarRepo: TrackedRepo = {
      ...cloneFeed(KNOWN_TOTALS_FEED).repos[3],
      id: 90,
      full_name: "owner/zero-stars",
      stars: 0,
      group: "dev",
      priority: 3,
      latest: {
        kind: "release",
        label: "v0.1.0",
        title: "Initial release",
        published_at: "2026-12-04T05:00:00Z",
        url: "https://github.com/owner/zero-stars/releases/tag/v0.1.0",
        is_prerelease: false,
      },
      stale_release: false,
      unread: false,
    };
    const oneStarRepo: TrackedRepo = {
      ...zeroStarRepo,
      id: 91,
      full_name: "owner/one-star",
      stars: 1,
    };
    mixedFeed.repos.push(zeroStarRepo, oneStarRepo, JSON.parse(JSON.stringify(GIST_FIXTURE_REPO)) as TrackedRepo);
    const syncedFeed = recomputeStats(mixedFeed);

    const { adapter } = createTestAdapter(syncedFeed);
    render(<App adapter={adapter} now={FIXTURE_NOW} />);

    // Cards mode: 27.5k + exact tooltip, explicit ★ 0, singular 1 star tooltip, omitted on gist
    const card1 = await screen.findByTestId("repo-card-1");
    const card1Stars = within(card1).getByTestId("repo-stars-1");
    expect(card1Stars).toHaveTextContent("★ 27.5k");
    expect(card1Stars).toHaveAttribute("title", "27,500 stars");

    const cardZeroStars = within(screen.getByTestId("repo-card-90")).getByTestId("repo-stars-90");
    expect(cardZeroStars).toHaveTextContent("★ 0");
    expect(cardZeroStars).toHaveAttribute("title", "0 stars");

    const cardOneStar = within(screen.getByTestId("repo-card-91")).getByTestId("repo-stars-91");
    expect(cardOneStar).toHaveTextContent("★ 1");
    expect(cardOneStar).toHaveAttribute("title", "1 star");

    const gistCard = screen.getByTestId(`repo-card-${GIST_FIXTURE_REPO.id}`);
    expect(within(gistCard).queryByTestId(`repo-stars-${GIST_FIXTURE_REPO.id}`)).not.toBeInTheDocument();

    // Compact mode: same Star Count formatting + exact tooltips + omitted on gist
    await user.click(screen.getByRole("button", { name: "Compact" }));
    const row1 = await screen.findByTestId("repo-row-1");
    const row1Stars = within(row1).getByTestId("repo-stars-1");
    expect(row1Stars).toHaveTextContent("★ 27.5k");
    expect(row1Stars).toHaveAttribute("title", "27,500 stars");

    const rowZeroStars = within(screen.getByTestId("repo-row-90")).getByTestId("repo-stars-90");
    expect(rowZeroStars).toHaveTextContent("★ 0");
    expect(rowZeroStars).toHaveAttribute("title", "0 stars");

    const gistRow = screen.getByTestId(`repo-row-${GIST_FIXTURE_REPO.id}`);
    expect(within(gistRow).queryByTestId(`repo-stars-${GIST_FIXTURE_REPO.id}`)).not.toBeInTheDocument();

    // Detail Drawer: exact comma-formatted ★ 27,500 on repo, ★ 0 on zero-star repo, omitted on gist
    await user.click(within(row1).getByRole("button", { name: "Devolutions/UniGetUI" }));
    const drawerDialog = await screen.findByRole("dialog", { name: /Devolutions\/UniGetUI details/i });
    const drawerStars = within(drawerDialog).getByTestId("drawer-repo-stars");
    expect(drawerStars).toHaveTextContent("★ 27,500");
    expect(drawerStars).toHaveAttribute("title", "27,500 stars");
    await user.click(within(drawerDialog).getByRole("button", { name: "Close drawer" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: /Devolutions\/UniGetUI details/i })).not.toBeInTheDocument());

    await user.click(within(screen.getByTestId("repo-row-90")).getByRole("button", { name: "owner/zero-stars" }));
    const zeroDrawer = await screen.findByRole("dialog", { name: /owner\/zero-stars details/i });
    expect(within(zeroDrawer).getByTestId("drawer-repo-stars")).toHaveTextContent("★ 0");
    await user.click(within(zeroDrawer).getByRole("button", { name: "Close drawer" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: /owner\/zero-stars details/i })).not.toBeInTheDocument());

    await user.click(within(gistRow).getByRole("button", { name: GIST_FIXTURE_REPO.description }));
    const gistDrawer = await screen.findByRole("dialog", { name: new RegExp(GIST_FIXTURE_REPO.full_name, "i") });
    expect(within(gistDrawer).queryByTestId("drawer-repo-stars")).not.toBeInTheDocument();
  });

  it("toggles Stars ↓/↑ sorting, resets to page 1, preserves sort across Reset, and keeps ADR 0006 default cache check", async () => {
    const user = userEvent.setup();
    const feedWithGistAndZero = cloneFeed(KNOWN_TOTALS_FEED);
    const zeroStarRepo: TrackedRepo = {
      ...cloneFeed(KNOWN_TOTALS_FEED).repos[3],
      id: 92,
      full_name: "owner/zero-star-repo",
      stars: 0,
      group: "dev",
      priority: 3,
      latest: {
        kind: "release",
        label: "v0.1.0",
        title: "v0.1.0",
        published_at: "2026-12-04T05:00:00Z",
        url: "https://github.com/owner/zero-star-repo/releases/tag/v0.1.0",
        is_prerelease: false,
      },
      stale_release: false,
      unread: false,
    };
    feedWithGistAndZero.repos.push(zeroStarRepo, JSON.parse(JSON.stringify(GIST_FIXTURE_REPO)) as TrackedRepo);
    const syncedFeed = recomputeStats(feedWithGistAndZero);

    const { adapter } = createTestAdapter(syncedFeed);
    const fetchSpy = vi.spyOn(adapter, "fetchFeed");

    const view = render(<App adapter={adapter} now={FIXTURE_NOW} />);
    await screen.findByTestId("repo-card-1");

    // ADR 0006: only unfiltered Priority page-1 without order is eligible as default cache query
    expect(isDefaultFeedQuery({ page: 1, page_size: DEFAULT_FEED_PAGE_SIZE })).toBe(true);
    expect(isDefaultFeedQuery({ page: 1, page_size: DEFAULT_FEED_PAGE_SIZE, sort: "stars", order: "desc" })).toBe(false);
    expect(isDefaultFeedQuery({ page: 1, page_size: DEFAULT_FEED_PAGE_SIZE, order: "asc" })).toBe(false);

    // Click Stars -> sorts descending (astral-sh/uv id=3 with 41,000 stars first, Gist last)
    const sortGroup = screen.getByRole("group", { name: "Sort order" });
    await user.click(within(sortGroup).getByRole("button", { name: /^Stars/i }));

    await waitFor(() => {
      const lastQuery = fetchSpy.mock.calls.at(-1)?.[0];
      expect(lastQuery).toMatchObject({ sort: "stars", order: "desc", page: 1 });
    });
    expect(within(sortGroup).getByRole("button", { name: /Stars descending/i })).toHaveAttribute("aria-pressed", "true");
    const cardsDesc = screen.getAllByTestId(/^repo-card-/);
    expect(cardsDesc[0]).toHaveAttribute("data-testid", "repo-card-3");
    expect(cardsDesc[cardsDesc.length - 1]).toHaveAttribute("data-testid", `repo-card-${GIST_FIXTURE_REPO.id}`);

    // Click Stars again -> toggles to ascending (0-star repo first, Gist still last)
    await user.click(within(sortGroup).getByRole("button", { name: /Stars descending/i }));
    await waitFor(() => {
      const lastQuery = fetchSpy.mock.calls.at(-1)?.[0];
      expect(lastQuery).toMatchObject({ sort: "stars", order: "asc", page: 1 });
    });
    expect(within(sortGroup).getByRole("button", { name: /Stars ascending/i })).toHaveAttribute("aria-pressed", "true");
    const cardsAsc = screen.getAllByTestId(/^repo-card-/);
    expect(cardsAsc[0]).toHaveAttribute("data-testid", "repo-card-92");
    expect(cardsAsc[cardsAsc.length - 1]).toHaveAttribute("data-testid", `repo-card-${GIST_FIXTURE_REPO.id}`);

    // Apply a filter, then Reset -> preserves active Stars ↑ sort/order
    await user.click(screen.getByRole("button", { name: /^P1$/ }));
    await waitFor(() => expect(screen.getByRole("button", { name: /Reset/i })).toBeInTheDocument());
    await user.click(screen.getByRole("button", { name: /Reset/i }));
    await waitFor(() => {
      const lastQuery = fetchSpy.mock.calls.at(-1)?.[0];
      expect(lastQuery).toMatchObject({ sort: "stars", order: "asc", page: 1 });
    });

    // Switch to Priority -> clears order; clicking Stars again starts fresh at desc
    await user.click(within(sortGroup).getByRole("button", { name: /^Priority$/ }));
    await waitFor(() => {
      const lastQuery = fetchSpy.mock.calls.at(-1)?.[0];
      expect(lastQuery?.sort).toBeUndefined();
      expect(lastQuery?.order).toBeUndefined();
    });
    await user.click(within(sortGroup).getByRole("button", { name: /^Stars/i }));
    await waitFor(() => {
      const lastQuery = fetchSpy.mock.calls.at(-1)?.[0];
      expect(lastQuery).toMatchObject({ sort: "stars", order: "desc", page: 1 });
    });

    // Changing sort/order from page 2 resets pagination to page 1
    view.unmount();
    window.history.replaceState(null, "", "/");
    const bigFeed = buildManyReposFeed(60);
    const { adapter: pagedAdapter } = createTestAdapter(bigFeed);
    pagedAdapter.loadPreferences = vi.fn(async () => ({ pageSize: 50 as const }));
    const pagedSpy = vi.spyOn(pagedAdapter, "fetchFeed");

    const pagedView = render(<App adapter={pagedAdapter} now={FIXTURE_NOW} />);
    await waitFor(() => expect(pagedView.getByTestId("pagination-summary")).toHaveTextContent("Showing 1–50 of 60"));
    const pagedSortGroup = pagedView.getByRole("group", { name: "Sort order" });
    await user.click(pagedView.getByRole("button", { name: "Page 2" }));
    await waitFor(() => expect(pagedView.getByTestId("pagination-summary")).toHaveTextContent("Showing 51–60 of 60"));
    await user.click(within(pagedSortGroup).getByRole("button", { name: /^Stars/i }));
    await waitFor(() => {
      const lastQuery = pagedSpy.mock.calls.at(-1)?.[0];
      expect(lastQuery).toMatchObject({ sort: "stars", order: "desc", page: 1 });
    });
    expect(pagedView.getByTestId("pagination-summary")).toHaveTextContent("Showing 1–50 of 60");
    await user.click(pagedView.getByRole("button", { name: "Page 2" }));
    await waitFor(() => expect(pagedView.getByTestId("pagination-summary")).toHaveTextContent("Showing 51–60 of 60"));
    await user.click(within(pagedSortGroup).getByRole("button", { name: /Stars descending/i }));
    await waitFor(() => {
      const lastQuery = pagedSpy.mock.calls.at(-1)?.[0];
      expect(lastQuery).toMatchObject({ sort: "stars", order: "asc", page: 1 });
    });
    expect(pagedView.getByTestId("pagination-summary")).toHaveTextContent("Showing 1–50 of 60");
  });

  it("displays Not found (404) and general Sync Error badges, failure windows, and Detail Drawer callout across Views", async () => {
    const user = userEvent.setup();
    const feed = cloneFeed(KNOWN_TOTALS_FEED);
    const gatewayErrRepo: TrackedRepo = {
      id: 93,
      kind: "repo",
      full_name: "owner/gateway-error",
      description: "Repo failing on initial fetch",
      html_url: "https://github.com/owner/gateway-error",
      stars: 42,
      language: "TypeScript",
      archived: false,
      is_private: false,
      group: "dev",
      priority: 2,
      origin: "custom",
      track_mode: "auto",
      include_prereleases: false,
      stale_release: false,
      unread: false,
      status: "error",
      error: "502 Bad Gateway",
      error_kind: "fetch_error",
      error_since: "2026-12-04T09:00:00Z",
      last_fetched_at: "2026-12-04T11:45:00Z",
    };
    feed.repos.push(gatewayErrRepo);
    const syncedFeed = recomputeStats(feed);

    const { adapter } = createTestAdapter(syncedFeed);
    render(<App adapter={adapter} now={FIXTURE_NOW} />);
    await screen.findByTestId("repo-card-7");

    // 1. Cards view: 404 repo shows Not found (404) + Missing since / Last OK; fetch_error without last_ok_at omits Last OK
    expect(screen.getByTestId("repo-error-badge-7")).toHaveTextContent("Not found (404)");
    expect(screen.getByTestId("repo-error-window-7")).toHaveTextContent(/Missing since 2d ago\s*·\s*Last OK/);

    expect(screen.getByTestId("repo-error-badge-93")).toHaveTextContent("Error");
    expect(screen.getByTestId("repo-error-window-93")).toHaveTextContent("Failing since 3h ago");
    expect(screen.getByTestId("repo-error-window-93")).not.toHaveTextContent("Last OK");

    // 2. Click Sync Errors KPI tile -> filters cleanly to both failing items
    const kpiSection = screen.getByRole("region", { name: "Key metrics" });
    await user.click(within(kpiSection).getByRole("button", { name: /Sync Errors/i }));
    await waitFor(() => {
      expect(screen.queryByTestId("repo-card-1")).not.toBeInTheDocument();
      expect(screen.getByTestId("repo-card-7")).toBeInTheDocument();
      expect(screen.getByTestId("repo-card-93")).toBeInTheDocument();
    });

    // 3. Compact mode shows short age chips and full local-timestamp tooltips
    await user.click(screen.getByRole("button", { name: "Compact" }));
    const compact404Badge = screen.getByTestId("repo-error-badge-7");
    expect(compact404Badge).toHaveTextContent("Not found · 2d");
    const compact404Title = compact404Badge.getAttribute("title") ?? "";
    expect(compact404Title).toContain("Not found (404)");
    expect(compact404Title).toContain("Detected:");
    expect(compact404Title).toContain("Last OK:");
    expect(compact404Title).toContain("404 Not Found");

    const compactFetchBadge = screen.getByTestId("repo-error-badge-93");
    expect(compactFetchBadge).toHaveTextContent("Error · 3h");
    const compactFetchTitle = compactFetchBadge.getAttribute("title") ?? "";
    expect(compactFetchTitle).toContain("Sync error");
    expect(compactFetchTitle).toContain("Detected:");
    expect(compactFetchTitle).not.toContain("Last OK:");

    // 4. Detail Drawer shows structured 3-timestamp callout for 404 and "Never" for never-OK repo
    await user.click(within(screen.getByTestId("repo-row-7")).getByRole("button", { name: "owner/broken-repo" }));
    let drawer = await screen.findByRole("dialog", { name: "owner/broken-repo details" });
    expect(within(drawer).getByTestId("drawer-header-error-badge")).toHaveTextContent("Not found (404)");
    const callout404 = within(drawer).getByTestId("drawer-error-callout");
    expect(callout404).toHaveTextContent("Repository unavailable (404)");
    expect(callout404).toHaveTextContent("Last accessible");
    expect(callout404).toHaveTextContent("(2d ago)");
    expect(callout404).toHaveTextContent("First detected");
    expect(callout404).toHaveTextContent("Last checked");
    expect(callout404).toHaveTextContent("Stored Update History, notes, and metadata remain preserved until you delete this repository.");
    await user.click(within(drawer).getByRole("button", { name: "Close drawer" }));

    await user.click(within(screen.getByTestId("repo-row-93")).getByRole("button", { name: "owner/gateway-error" }));
    drawer = await screen.findByRole("dialog", { name: "owner/gateway-error details" });
    expect(within(drawer).getByTestId("drawer-header-error-badge")).toHaveTextContent("Sync error");
    const calloutNever = within(drawer).getByTestId("drawer-error-callout");
    expect(calloutNever).toHaveTextContent("Sync error");
    expect(calloutNever).toHaveTextContent("Last accessibleNever");
  });

  it("displays and edits homepage URL only in DetailDrawer and renders Sidebar Group total + ↑ unread counts across Desktop and Mobile", async () => {
    const user = userEvent.setup();
    const feed = cloneFeed(KNOWN_TOTALS_FEED);
    feed.repos.push(JSON.parse(JSON.stringify(GIST_FIXTURE_REPO)) as TrackedRepo);
    const syncedFeed = recomputeStats(feed);

    const { adapter } = createTestAdapter(syncedFeed);
    const patchSpy = vi.spyOn(adapter, "patchRepo");

    render(<App adapter={adapter} now={FIXTURE_NOW} />);
    await screen.findByTestId("repo-card-1");

    // 1. Cards & Compact must NOT expose homepage text/links
    expect(within(screen.getByTestId("repo-card-1")).queryByText(/marticliment\.com/i)).not.toBeInTheDocument();
    expect(within(screen.getByTestId("repo-card-2")).queryByText(/mise\.jdx\.dev/i)).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Compact" }));
    expect(within(screen.getByTestId("repo-row-2")).queryByText(/mise\.jdx\.dev/i)).not.toBeInTheDocument();

    // 2. Desktop & Mobile Menu show Group total_count and conditional ↑ unread_count badge (absent when 0)
    const desktopSidebar = screen.getByRole("complementary", { name: "Feed navigation" });
    expect(within(desktopSidebar).getByTestId("sidebar-group-total-core")).toHaveTextContent("2");
    expect(within(desktopSidebar).getByTestId("sidebar-group-unread-core")).toHaveTextContent("1");
    expect(within(desktopSidebar).getByTestId("sidebar-group-total-dev")).toHaveTextContent("4");
    expect(within(desktopSidebar).getByTestId("sidebar-group-unread-dev")).toHaveTextContent("1");

    // Mark Devolutions/UniGetUI seen -> Core Apps keeps total=2 and drops ↑ unread badge in both Desktop & Mobile Menu
    await user.click(within(screen.getByTestId("repo-row-1")).getByRole("button", { name: "Seen" }));
    await waitFor(() => expect(within(desktopSidebar).queryByTestId("sidebar-group-unread-core")).not.toBeInTheDocument());
    expect(within(desktopSidebar).getByTestId("sidebar-group-total-core")).toHaveTextContent("2");

    await user.click(screen.getByRole("button", { name: "Menu" }));
    const mobileMenu = await screen.findByRole("dialog", { name: "Navigation menu" });
    expect(within(mobileMenu).getByTestId("mobile-group-total-core")).toHaveTextContent("2");
    expect(within(mobileMenu).queryByTestId("mobile-group-unread-core")).not.toBeInTheDocument();
    expect(within(mobileMenu).getByTestId("mobile-group-total-dev")).toHaveTextContent("4");
    expect(within(mobileMenu).getByTestId("mobile-group-unread-dev")).toHaveTextContent("1");
    await user.keyboard("{Escape}");

    // 3. Detail Drawer displays read-first clickable Website URL, copies URL, toggles inline Edit (Esc / Enter / Save changes / Reset), and works on Gists
    const origClipboardDescriptor = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    const writeTextMock = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: writeTextMock },
      configurable: true,
    });
    try {
      await user.click(within(screen.getByTestId("repo-row-2")).getByRole("button", { name: "jdx/mise" }));
      let drawer = await screen.findByRole("dialog", { name: "jdx/mise details" });
      const syncedLink = within(drawer).getByTestId("drawer-repo-homepage");
      expect(syncedLink).toHaveAttribute("href", "https://mise.jdx.dev/");
      expect(syncedLink).toHaveTextContent("mise.jdx.dev");

      const bodyWebsiteLink = within(drawer).getByTestId("drawer-website-link");
      expect(bodyWebsiteLink).toHaveAttribute("href", "https://mise.jdx.dev/");
      expect(bodyWebsiteLink).toHaveAttribute("target", "_blank");
      expect(bodyWebsiteLink).toHaveAttribute("rel", "noopener noreferrer");
      expect(within(drawer).getByTestId("drawer-website-source")).toHaveTextContent("GitHub");
      expect(within(drawer).queryByRole("textbox", { name: "Website URL" })).not.toBeInTheDocument();

      // Copy failure keeps label as Copy website URL
      writeTextMock.mockRejectedValueOnce(new Error("clipboard denied"));
      await user.click(within(drawer).getByRole("button", { name: "Copy website URL" }));
      await waitFor(() => expect(writeTextMock).toHaveBeenCalledWith("https://mise.jdx.dev/"));
      expect(within(drawer).getByRole("button", { name: "Copy website URL" })).toBeInTheDocument();
      expect(within(drawer).queryByRole("button", { name: "Copied website URL" })).not.toBeInTheDocument();

      // Copy succeeds -> writes full URL & shows Copied state
      await user.click(within(drawer).getByRole("button", { name: "Copy website URL" }));
      await waitFor(() => expect(writeTextMock).toHaveBeenCalledTimes(2));
      expect(within(drawer).getByRole("button", { name: "Copied website URL" })).toBeInTheDocument();

      // Edit pencil focuses pre-filled input; Escape & Cancel button exit inline edit without closing DetailDrawer or showing Reset when unoverridden
      await user.click(within(drawer).getByRole("button", { name: "Edit website URL" }));
      const websiteInput = within(drawer).getByRole("textbox", { name: "Website URL" });
      expect(websiteInput).toHaveFocus();
      expect(websiteInput).toHaveValue("https://mise.jdx.dev");
      expect(within(drawer).queryByRole("button", { name: "Reset to GitHub" })).not.toBeInTheDocument();
      await user.keyboard("{Escape}");
      expect(within(drawer).queryByRole("textbox", { name: "Website URL" })).not.toBeInTheDocument();
      expect(screen.getByRole("dialog", { name: "jdx/mise details" })).toBeInTheDocument();

      await user.click(within(drawer).getByRole("button", { name: "Edit website URL" }));
      await user.type(within(drawer).getByRole("textbox", { name: "Website URL" }), "/ignored");
      await user.click(within(drawer).getByRole("button", { name: "Cancel editing website URL" }));
      expect(within(drawer).queryByRole("textbox", { name: "Website URL" })).not.toBeInTheDocument();
      expect(within(drawer).getByTestId("drawer-website-link")).toHaveAttribute("href", "https://mise.jdx.dev/");

      // Saving unchanged GitHub URL persists homepage_override: "" without creating redundant override
      await user.click(within(drawer).getByRole("button", { name: "Edit website URL" }));
      await user.click(within(drawer).getByRole("button", { name: "Save website URL" }));
      await waitFor(() => expect(patchSpy).toHaveBeenLastCalledWith(2, { homepage_override: "" }));
      expect(within(drawer).getByTestId("drawer-website-source")).toHaveTextContent("GitHub");
      expect(within(drawer).queryByRole("textbox", { name: "Website URL" })).not.toBeInTheDocument();

      // Rejects unsafe URL on Enter and keeps inline edit open with draft preserved
      await user.click(within(drawer).getByRole("button", { name: "Edit website URL" }));
      await user.clear(within(drawer).getByRole("textbox", { name: "Website URL" }));
      await user.type(within(drawer).getByRole("textbox", { name: "Website URL" }), "javascript:alert(1){Enter}");
      expect(await within(drawer).findByRole("alert")).toHaveTextContent(/http:\/\/ or https:\/\//i);
      expect(patchSpy).toHaveBeenCalledTimes(1);
      expect(within(drawer).getByRole("textbox", { name: "Website URL" })).toHaveValue("javascript:alert(1)");

      // Enter saves valid bare domain as custom override without clobbering unsaved Note edits or marking Save changes as Saved
      await user.type(within(drawer).getByLabelText(/Note/i), "Draft note kept");
      await user.clear(within(drawer).getByRole("textbox", { name: "Website URL" }));
      await user.type(within(drawer).getByRole("textbox", { name: "Website URL" }), "custom-mise.example.org/docs{Enter}");
      await waitFor(() =>
        expect(within(drawer).getByTestId("drawer-website-link")).toHaveAttribute("href", "https://custom-mise.example.org/docs")
      );
      expect(within(drawer).getByTestId("drawer-repo-homepage")).toHaveAttribute("href", "https://custom-mise.example.org/docs");
      expect(within(drawer).getByTestId("drawer-website-source")).toHaveTextContent("Custom");
      expect(within(drawer).queryByRole("textbox", { name: "Website URL" })).not.toBeInTheDocument();
      expect(within(drawer).getByLabelText(/Note/i)).toHaveValue("Draft note kept");
      expect(within(drawer).getByRole("button", { name: "Save changes" })).toBeInTheDocument();

      // Reset to GitHub inside Edit mode reverts to GitHub URL & read mode
      await user.click(within(drawer).getByRole("button", { name: "Edit website URL" }));
      await user.click(within(drawer).getByRole("button", { name: "Reset to GitHub" }));
      await waitFor(() =>
        expect(within(drawer).getByTestId("drawer-website-link")).toHaveAttribute("href", "https://mise.jdx.dev/")
      );
      expect(within(drawer).getByTestId("drawer-website-source")).toHaveTextContent("GitHub");

      // Closing drawer while Copied feedback and inline Edit are open resets both cleanly on reopen
      await user.click(within(drawer).getByRole("button", { name: "Copy website URL" }));
      await waitFor(() => expect(within(drawer).getByRole("button", { name: "Copied website URL" })).toBeInTheDocument());
      await user.click(within(drawer).getByRole("button", { name: "Edit website URL" }));
      await user.click(within(drawer).getByRole("button", { name: "Close drawer" }));
      await user.click(within(screen.getByTestId("repo-row-2")).getByRole("button", { name: "jdx/mise" }));
      drawer = await screen.findByRole("dialog", { name: "jdx/mise details" });
      expect(within(drawer).queryByRole("textbox", { name: "Website URL" })).not.toBeInTheDocument();
      expect(within(drawer).getByRole("button", { name: "Copy website URL" })).toBeInTheDocument();

      // Pending inline edit also saves when clicking main Save changes button
      await user.click(within(drawer).getByRole("button", { name: "Edit website URL" }));
      await user.clear(within(drawer).getByRole("textbox", { name: "Website URL" }));
      await user.type(within(drawer).getByRole("textbox", { name: "Website URL" }), "via-main-save.example.org");
      await user.click(within(drawer).getByRole("button", { name: "Save changes" }));
      await waitFor(() =>
        expect(within(drawer).getByTestId("drawer-website-link")).toHaveAttribute("href", "https://via-main-save.example.org/")
      );
      expect(within(drawer).queryByRole("textbox", { name: "Website URL" })).not.toBeInTheDocument();
      await user.click(within(drawer).getByRole("button", { name: "Close drawer" }));

      // Tracked Gist shows No website URL without Copy, and adds manual Website URL via inline Edit
      await user.click(within(desktopSidebar).getByRole("button", { name: /Gists/i }));
      await waitFor(() => expect(screen.getByTestId("repo-row-11")).toBeInTheDocument());
      await user.click(within(screen.getByTestId("repo-row-11")).getByRole("button", { name: /Handy shell prompt snippets/i }));
      drawer = await screen.findByRole("dialog", { name: `${GIST_FIXTURE_REPO.full_name} details` });
      expect(within(drawer).queryByTestId("drawer-repo-homepage")).not.toBeInTheDocument();
      expect(within(drawer).getByTestId("drawer-website-row")).toHaveTextContent("No website URL");
      expect(within(drawer).queryByRole("button", { name: /Copy website URL/i })).not.toBeInTheDocument();
      await user.click(within(drawer).getByRole("button", { name: "Edit website URL" }));
      await user.type(within(drawer).getByRole("textbox", { name: "Website URL" }), "notes.example.org/gist");
      await user.click(within(drawer).getByRole("button", { name: "Save website URL" }));
      await waitFor(() =>
        expect(within(drawer).getByTestId("drawer-website-link")).toHaveAttribute("href", "https://notes.example.org/gist")
      );
      expect(within(drawer).getByRole("button", { name: "Copy website URL" })).toBeInTheDocument();
    } finally {
      if (origClipboardDescriptor) Object.defineProperty(navigator, "clipboard", origClipboardDescriptor);
      else Reflect.deleteProperty(navigator, "clipboard");
    }
  });

  it("displays Star Growth card with 24h/7d/30d deltas, sparkline, tooltips, force refresh, offline fallback, and gist omission", async () => {
    const user = userEvent.setup();
    const feed = cloneFeed(KNOWN_TOTALS_FEED);
    feed.repos.push(JSON.parse(JSON.stringify(GIST_FIXTURE_REPO)) as TrackedRepo);
    const { adapter, state } = createTestAdapter(recomputeStats(feed));
    state.starGrowth[1] = {
      repo_id: 1,
      current_stars: 27500,
      source: "github_history",
      fetched_at: "2026-12-04T11:30:00Z",
      as_of_date: "2026-12-03",
      windows: {
        d1: { delta: 42, percent: 0.2 },
        d7: { delta: 310, percent: 1.1 },
        d30: { delta: 1250, percent: 4.8 },
      },
      daily_series: [
        { date: "2026-12-01", delta: 35 },
        { date: "2026-12-02", delta: 50 },
        { date: "2026-12-03", delta: 42 },
      ],
    };
    state.starGrowth[2] = {
      repo_id: 2,
      current_stars: 12000,
      source: "local_snapshots",
      earliest_snapshot_at: "2026-12-02T10:00:00Z",
      windows: {
        d1: { delta: -3, percent: -0.02, baseline_at: "2026-12-03T12:00:00Z" },
        d7: { delta: 0, percent: 0, baseline_at: "2026-11-27T12:00:00Z" },
        d30: { delta: null, percent: null },
      },
      daily_series: [
        { date: "2026-12-02", delta: 3 },
        { date: "2026-12-03", delta: -3 },
      ],
    };

    const fetchStarGrowthSpy = vi.spyOn(adapter, "fetchStarGrowth");
    render(<App adapter={adapter} now={FIXTURE_NOW} />);
    await waitFor(() => expect(screen.getByTestId("repo-card-1")).toBeInTheDocument());

    // Cards/Compact views omit Star Growth
    expect(screen.queryByTestId("drawer-star-growth")).not.toBeInTheDocument();

    // Open Devolutions/UniGetUI Detail Drawer -> Star Growth sits below Quick Actions and above config form
    await user.click(within(screen.getByTestId("repo-card-1")).getByRole("button", { name: "Devolutions/UniGetUI" }));
    let drawer = await screen.findByRole("dialog", { name: "Devolutions/UniGetUI details" });
    const growthCard = await within(drawer).findByTestId("drawer-star-growth");
    const refreshBtn = within(drawer).getByRole("button", { name: "Refresh" });
    const groupSelect = within(drawer).getByLabelText("Group");
    expect(refreshBtn.compareDocumentPosition(growthCard) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(growthCard.compareDocumentPosition(groupSelect) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    await waitFor(() => expect(within(growthCard).getByTestId("star-growth-source")).toHaveTextContent("GitHub history"));
    expect(within(growthCard).getByTestId("star-growth-24h")).toHaveTextContent("+42");
    expect(within(growthCard).getByTestId("star-growth-24h").querySelector(".text-up")).toBeInTheDocument();
    expect(within(growthCard).getByTestId("star-growth-7d")).toHaveTextContent("+310");
    expect(within(growthCard).getByTestId("star-growth-30d")).toHaveTextContent("+1,250");
    expect(within(growthCard).getByTestId("star-growth-24h")).toHaveAttribute("title", expect.stringContaining("+0.2%"));
    expect(within(growthCard).getByTestId("star-growth-24h")).toHaveAttribute("title", expect.stringContaining("2026-12-03"));
    expect(within(growthCard).getByTestId("star-growth-sparkline")).toBeInTheDocument();

    // Clicking Refresh triggers force: true and updates values in place without closing drawer
    state.starGrowth[1] = {
      ...state.starGrowth[1],
      windows: {
        ...state.starGrowth[1].windows,
        d1: { delta: 55, percent: 0.2 },
      },
    };
    await user.click(refreshBtn);
    await waitFor(() => expect(fetchStarGrowthSpy).toHaveBeenCalledWith(1, { force: true }));
    await waitFor(() => expect(within(growthCard).getByTestId("star-growth-24h")).toHaveTextContent("+55"));

    // Switch to jdx/mise: negative -3 and zero 0 use muted tone, missing 30d renders "—" with earliest_snapshot_at tooltip
    await user.click(within(drawer).getByRole("button", { name: "Close drawer" }));
    await user.click(within(screen.getByTestId("repo-card-2")).getByRole("button", { name: "jdx/mise" }));
    drawer = await screen.findByRole("dialog", { name: "jdx/mise details" });
    const miseGrowth = await within(drawer).findByTestId("drawer-star-growth");
    await waitFor(() => expect(within(miseGrowth).getByTestId("star-growth-source")).toHaveTextContent("Local snapshots"));
    expect(within(miseGrowth).getByTestId("star-growth-24h")).toHaveTextContent("-3");
    expect(within(miseGrowth).getByTestId("star-growth-24h").querySelector(".text-muted")).toBeInTheDocument();
    expect(within(miseGrowth).getByTestId("star-growth-7d")).toHaveTextContent("0");
    expect(within(miseGrowth).getByTestId("star-growth-30d")).toHaveTextContent("—");
    expect(within(miseGrowth).getByTestId("star-growth-30d")).toHaveAttribute("title", expect.stringContaining("Needs 30 days of snapshots"));

    // Error resilience: endpoint failure shows calm inline unavailable state without breaking drawer
    await user.click(within(drawer).getByRole("button", { name: "Close drawer" }));
    fetchStarGrowthSpy.mockRejectedValueOnce(new Error("Offline"));
    await user.click(within(screen.getByTestId("repo-card-3")).getByRole("button", { name: "astral-sh/uv" }));
    drawer = await screen.findByRole("dialog", { name: "astral-sh/uv details" });
    const uvGrowth = await within(drawer).findByTestId("drawer-star-growth");
    await waitFor(() => expect(within(uvGrowth).getByTestId("star-growth-source")).toHaveTextContent("Unavailable"));
    expect(within(drawer).queryByRole("alert")).not.toBeInTheDocument();

    // Tracked Gist Detail Drawer omits Star Growth completely
    await user.click(within(drawer).getByRole("button", { name: "Close drawer" }));
    await user.click(within(screen.getByRole("complementary", { name: "Feed navigation" })).getByRole("button", { name: /Gists/i }));
    await waitFor(() => expect(screen.getByTestId("repo-card-11")).toBeInTheDocument());
    await user.click(within(screen.getByTestId("repo-card-11")).getByRole("button", { name: /Handy shell prompt snippets/i }));
    const gistDrawer = await screen.findByRole("dialog", { name: `${GIST_FIXTURE_REPO.full_name} details` });
    expect(within(gistDrawer).queryByTestId("drawer-star-growth")).not.toBeInTheDocument();
  });
});
