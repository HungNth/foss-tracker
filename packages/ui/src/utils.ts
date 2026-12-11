import { repository as rootPackageRepository } from "../../../package.json";
import {
  DEFAULT_FEED_PAGE_SIZE,
  normalizePageSize,
  type FeedPageSize,
} from "./pageSize";
import type {
  FeedFilterParams,
  FeedPagination,
  FeedQuery,
  FeedResponse,
  FeedStats,
  Group,
  NotificationScopeMode,
  Priority,
  SortMode,
  SortOrder,
  Timeframe,
  TrackedRepo,
  UpdateKind,
} from "./types";

export function isGist(repo: Pick<TrackedRepo, "kind">): boolean {
  return repo.kind === "gist";
}

/** Gists are named by description, then first filename; repos by `owner/name`. */
export function repoDisplayName(repo: Pick<TrackedRepo, "kind" | "full_name" | "description" | "gist_files">): string {
  if (repo.kind !== "gist") return repo.full_name;
  return repo.description?.trim() || repo.gist_files?.[0]?.name || repo.full_name;
}

const GIST_ID = /^[0-9a-f]{20,32}$/i;

/** Mirrors the server's Add-input detection: gist URL, bare gist ID, or `owner/<gist_id>`. */
export function looksLikeGist(input: string): boolean {
  const value = input.trim();
  if (!value) return false;
  if (value.toLowerCase().includes("gist.github.com")) return true;
  if (GIST_ID.test(value)) return true;
  const [owner, id, ...rest] = value.split("/");
  return rest.length === 0 && !!owner && !!id && GIST_ID.test(id);
}

export function formatRelativeTime(iso: string | undefined, now: Date = new Date()): string {
  if (!iso) return "—";
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return "—";
  const diffSec = Math.max(0, Math.floor((now.getTime() - ts) / 1000));
  if (diffSec < 60) return "just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDays = Math.floor(diffHr / 24);
  if (diffDays < 30) return `${diffDays}d ago`;
  const diffMonths = Math.floor(diffDays / 30);
  if (diffMonths < 12) return `${diffMonths}mo ago`;
  return `${Math.floor(diffMonths / 12)}y ago`;
}

export function formatLocalDateTime(iso: string | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

export function formatShortLocalDateTime(iso: string | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, {
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function formatShortRelativeAge(iso: string | undefined, now: Date = new Date()): string {
  if (!iso) return "";
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return "";
  const diffSec = Math.max(0, Math.floor((now.getTime() - ts) / 1000));
  if (diffSec < 60) return "<1m";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h`;
  const diffDays = Math.floor(diffHr / 24);
  if (diffDays < 30) return `${diffDays}d`;
  const diffMonths = Math.floor(diffDays / 30);
  if (diffMonths < 12) return `${diffMonths}mo`;
  return `${Math.floor(diffMonths / 12)}y`;
}

export function isNotFoundError(repo: Pick<TrackedRepo, "status" | "error_kind">): boolean {
  return repo.status === "error" && repo.error_kind === "not_found";
}

export function formatSyncErrorTooltip(
  repo: Pick<TrackedRepo, "status" | "error" | "error_kind" | "error_since" | "last_ok_at">
): string {
  const parts: string[] = [isNotFoundError(repo) ? "Not found (404)" : "Sync error"];
  if (repo.error_since) {
    parts.push(`Detected: ${formatLocalDateTime(repo.error_since)}`);
  }
  if (repo.last_ok_at) {
    parts.push(`Last OK: ${formatLocalDateTime(repo.last_ok_at)}`);
  }
  if (repo.error) {
    parts.push(repo.error);
  }
  return parts.join(" · ");
}

function safeUrlByProtocols(raw: string | undefined, protocols: readonly string[]): string | null {
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (protocols.includes(parsed.protocol)) {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export function safeHttpsUrl(raw: string | undefined): string | null {
  return safeUrlByProtocols(raw, ["https:"]);
}

export function safeHttpUrl(raw: string | undefined): string | null {
  return safeUrlByProtocols(raw, ["https:", "http:"]);
}

export function resolveEffectiveHomepage(
  repo: Pick<TrackedRepo, "homepage_url" | "homepage_override">
): string | null {
  const candidate = repo.homepage_override?.trim() || repo.homepage_url?.trim();
  return safeHttpUrl(candidate);
}

export function formatHomepageDisplay(raw: string): string {
  return raw.replace(/^https?:\/\//i, "").replace(/\/+$/, "");
}

function isValidHomepageHost(host: string): boolean {
  if (!host || host.startsWith(".") || host.endsWith(".") || host.includes("..")) {
    return false;
  }
  return host.toLowerCase() === "localhost" || host.includes(".");
}

export function normalizeHomepageInput(raw: string): { value: string; error?: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { value: "" };
  if (/\s/.test(trimmed)) {
    return { value: trimmed, error: "Website URL must not contain whitespace" };
  }
  const lower = trimmed.toLowerCase();
  let candidate = trimmed;
  if (!lower.startsWith("https://") && !lower.startsWith("http://")) {
    const slashIdx = lower.search(/[/?#]/);
    const beforeSlash = slashIdx === -1 ? lower : lower.slice(0, slashIdx);
    const colonIdx = lower.indexOf(":");
    const firstSlash = lower.indexOf("/");
    const dotIdx = lower.indexOf(".");
    const schemePrefix = colonIdx === -1 ? "" : lower.slice(0, colonIdx);
    if (
      colonIdx !== -1 &&
      (firstSlash === -1 || colonIdx < firstSlash) &&
      (dotIdx === -1 || colonIdx < dotIdx) &&
      schemePrefix !== "localhost"
    ) {
      return { value: trimmed, error: "Website URL must use http:// or https://" };
    }
    if (!beforeSlash.includes(".") && beforeSlash !== "localhost" && !beforeSlash.startsWith("localhost:")) {
      return { value: trimmed, error: "Invalid Website URL" };
    }
    candidate = `https://${trimmed}`;
  }
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return { value: trimmed, error: "Website URL must use http:// or https://" };
    }
    if (parsed.username || parsed.password) {
      return { value: trimmed, error: "Invalid Website URL" };
    }
    if (!isValidHomepageHost(parsed.hostname)) {
      return { value: trimmed, error: "Invalid Website URL" };
    }
    return { value: parsed.toString() };
  } catch {
    return { value: trimmed, error: "Invalid Website URL" };
  }
}

export type PackageRepositoryField = string | { type?: string; url?: string } | undefined;

/** Normalize a package.json `repository` field into a safe https:// URL. */
export function resolveRepositoryUrl(repository: PackageRepositoryField): string | null {
  const raw = typeof repository === "string" ? repository : repository?.url;
  const trimmed = raw?.trim();
  if (!trimmed) return null;

  let candidate = trimmed;
  if (/^github:/i.test(candidate)) {
    candidate = `https://github.com/${candidate.slice("github:".length)}`;
  } else if (/^git@github\.com:/i.test(candidate)) {
    candidate = `https://github.com/${candidate.slice("git@github.com:".length)}`;
  } else if (/^[^/:]+\/[^/:]+$/.test(candidate)) {
    candidate = `https://github.com/${candidate}`;
  } else {
    candidate = candidate.replace(/^git\+/i, "");
  }

  candidate = candidate.replace(/\.git$/i, "");
  return safeHttpsUrl(candidate);
}

export const PROJECT_REPOSITORY_URL = resolveRepositoryUrl(rootPackageRepository);

export interface ClientFilterState {
  sidebarView: "all" | "unread" | "p1" | "stale" | "errors" | "gists" | "excluded" | string; // group id when not smart view
  priority: 0 | 1 | 2 | 3;
  kind: "" | UpdateKind;
  unreadOnly: boolean;
  timeframe: Timeframe;
  showArchivedStars: boolean;
  query: string;
  sort: SortMode;
  order?: SortOrder;
}

export const DEFAULT_FILTER: ClientFilterState = {
  sidebarView: "all",
  priority: 0,
  kind: "",
  unreadOnly: false,
  timeframe: "all",
  showArchivedStars: false,
  query: "",
  sort: "priority",
};

export function buildFeedFilterParams(filter: ClientFilterState): FeedFilterParams {
  const params: FeedFilterParams = {};
  if (filter.sidebarView === "unread") {
    params.unread = true;
  } else if (filter.sidebarView === "p1") {
    params.priority = 1;
  } else if (filter.sidebarView === "stale") {
    params.stale = true;
  } else if (filter.sidebarView === "errors") {
    params.status = "error";
  } else if (filter.sidebarView === "gists") {
    params.item_kind = "gist";
  } else if (filter.sidebarView !== "all" && filter.sidebarView !== "excluded") {
    params.group = filter.sidebarView;
  }

  if (filter.priority !== 0) {
    params.priority = filter.priority;
  }
  if (filter.kind) {
    params.kind = filter.kind;
  }
  if (filter.unreadOnly) {
    params.unread = true;
  }
  if (filter.timeframe !== "all") {
    params.since = filter.timeframe;
  }
  if (filter.showArchivedStars) {
    params.archived = "all";
  }
  const q = filter.query.trim();
  if (q) {
    params.q = q;
  }
  if (filter.sort === "stars") {
    params.sort = "stars";
    params.order = filter.order ?? "desc";
  } else if (filter.sort && filter.sort !== "priority") {
    params.sort = filter.sort;
  }
  return params;
}

export function buildFeedQuery(filter: ClientFilterState, page: number, pageSize: FeedPageSize): FeedQuery {
  return {
    ...buildFeedFilterParams(filter),
    page: Math.max(1, Math.floor(page) || 1),
    page_size: normalizePageSize(pageSize),
  };
}

export function isDefaultFeedQuery(query: FeedQuery | undefined, expectedPageSize: FeedPageSize = DEFAULT_FEED_PAGE_SIZE): boolean {
  if (!query) return true;
  if (query.page !== undefined && query.page !== 1) return false;
  if (query.page_size !== undefined && normalizePageSize(query.page_size) !== normalizePageSize(expectedPageSize)) {
    return false;
  }
  if (query.sort && query.sort !== "priority") return false;
  if (query.order) return false;
  return !(
    query.group ||
    query.priority ||
    query.kind ||
    query.item_kind ||
    query.unread !== undefined ||
    query.stale !== undefined ||
    query.status ||
    query.archived ||
    query.since ||
    query.q?.trim()
  );
}

export function serializeFeedQueryParams(query?: FeedQuery): URLSearchParams {
  const params = new URLSearchParams();
  if (!query) return params;
  if (query.group) params.set("group", query.group);
  if (query.priority) params.set("priority", String(query.priority));
  if (query.kind) params.set("kind", query.kind);
  if (query.item_kind) params.set("item_kind", query.item_kind);
  if (query.unread !== undefined) params.set("unread", String(query.unread));
  if (query.stale !== undefined) params.set("stale", String(query.stale));
  if (query.status) params.set("status", query.status);
  if (query.archived) params.set("archived", query.archived);
  if (query.since) params.set("since", query.since);
  const q = query.q?.trim();
  if (q) params.set("q", q);
  if (query.sort && query.sort !== "priority") params.set("sort", query.sort);
  if (query.order) params.set("order", query.order);
  if (query.page && query.page > 1) params.set("page", String(query.page));
  if (query.page_size) params.set("page_size", String(normalizePageSize(query.page_size)));
  return params;
}

export function matchesFeedFilter(
  repo: TrackedRepo,
  filter?: FeedFilterParams,
  now: Date = new Date()
): boolean {
  const includeArchivedStars = filter?.archived === "all";
  if (repo.archived && repo.origin === "starred" && !includeArchivedStars) {
    return false;
  }
  if (!filter) return true;
  if (filter.archived === "true" && !repo.archived) return false;
  if (filter.group && repo.group !== filter.group) return false;
  if (filter.priority && repo.priority !== filter.priority) return false;
  if (filter.kind && repo.latest?.kind !== filter.kind) return false;
  if (filter.item_kind && repo.kind !== filter.item_kind) return false;
  if (filter.unread !== undefined && repo.unread !== filter.unread) return false;
  if (filter.stale !== undefined && repo.stale_release !== filter.stale) return false;
  if (filter.status && repo.status !== filter.status) return false;

  if (filter.since) {
    let cutoffMs = 0;
    if (filter.since === "24h") cutoffMs = now.getTime() - 24 * 3600 * 1000;
    else if (filter.since === "7d") cutoffMs = now.getTime() - 7 * 24 * 3600 * 1000;
    else if (filter.since === "30d") cutoffMs = now.getTime() - 30 * 24 * 3600 * 1000;
    if (cutoffMs > 0) {
      const pubMs = repo.latest?.published_at ? Date.parse(repo.latest.published_at) : 0;
      if (!pubMs || pubMs < cutoffMs) return false;
    }
  }

  const q = filter.q?.trim().toLowerCase();
  if (q) {
    const hay = `${repo.full_name} ${repo.description ?? ""} ${repo.note ?? ""} ${repo.latest?.title ?? ""} ${repo.latest?.summary ?? ""}`.toLowerCase();
    if (!hay.includes(q)) return false;
  }
  return true;
}

export function formatCompactStars(n: number): string {
  if (n < 1000) return String(n);
  if (n < 1_000_000) {
    const truncated = Math.floor(n / 100) / 10;
    return `${truncated}k`;
  }
  const truncated = Math.floor(n / 100_000) / 10;
  return `${truncated}M`;
}

const exactStarsFormatter = new Intl.NumberFormat("en-US");

export function formatExactStars(n: number): string {
  return exactStarsFormatter.format(n);
}

export function formatStarsTooltip(n: number): string {
  return `${formatExactStars(n)} ${n === 1 ? "star" : "stars"}`;
}

/** Copy text using Clipboard API when available in a secure context, falling back to execCommand for non-HTTPS LAN/Tailscale origins. */
export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (!text) return false;
  if (
    typeof navigator !== "undefined" &&
    typeof navigator.clipboard?.writeText === "function" &&
    (typeof window === "undefined" || window.isSecureContext !== false)
  ) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to execCommand fallback
    }
  }
  if (typeof document === "undefined" || typeof document.execCommand !== "function") {
    return false;
  }
  const active = document.activeElement as HTMLElement | null;
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.top = "-9999px";
  textarea.style.left = "-9999px";
  textarea.style.opacity = "0";
  document.body.appendChild(textarea);
  try {
    textarea.focus();
    textarea.select();
    textarea.setSelectionRange(0, text.length);
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    document.body.removeChild(textarea);
    if (active && typeof active.focus === "function") {
      active.focus();
    }
  }
}

function isCountedVisible(repo: TrackedRepo, includeArchivedStars: boolean): boolean {
  return !(repo.archived && repo.origin === "starred" && !includeArchivedStars);
}

function applyRepoDelta(
  stats: FeedStats,
  groups: Group[],
  repo: TrackedRepo,
  sign: 1 | -1,
  includeArchivedStars: boolean
): void {
  if (!isCountedVisible(repo, includeArchivedStars)) {
    stats.archived_hidden = Math.max(0, stats.archived_hidden + sign);
    return;
  }
  stats.visible_repos = Math.max(0, stats.visible_repos + sign);
  if (repo.kind === "gist") {
    stats.gist_count = Math.max(0, (stats.gist_count ?? 0) + sign);
  }
  if (repo.unread) {
    stats.unread_total = Math.max(0, stats.unread_total + sign);
  }
  if (repo.priority === 1) {
    stats.p1_total = Math.max(0, stats.p1_total + sign);
    if (repo.unread) {
      stats.p1_unread = Math.max(0, stats.p1_unread + sign);
    }
  }
  if (repo.stale_release) {
    stats.stale_releases = Math.max(0, stats.stale_releases + sign);
  }
  if (repo.status === "error") {
    stats.errors = Math.max(0, stats.errors + sign);
  }
  if (repo.latest?.kind) {
    const k = repo.latest.kind;
    stats.by_kind[k] = Math.max(0, (stats.by_kind[k] ?? 0) + sign);
  }
  const grp = groups.find((g) => g.id === repo.group);
  if (grp) {
    grp.total_count = Math.max(0, grp.total_count + sign);
    if (repo.unread) {
      grp.unread_count = Math.max(0, grp.unread_count + sign);
    }
  }
}

function cloneFeedCounters(feed: FeedResponse): {
  stats: FeedStats;
  groups: Group[];
  pagination: FeedPagination;
} {
  const pageSize = normalizePageSize(feed.pagination.page_size);
  const totalItems = feed.pagination.total_items;
  return {
    stats: {
      ...feed.stats,
      by_kind: { ...feed.stats.by_kind },
    },
    groups: feed.groups.map((g) => ({ ...g })),
    pagination: {
      page: feed.pagination.page,
      page_size: pageSize,
      total_items: totalItems,
      total_pages: feed.pagination.total_pages,
      filtered_unread_count: feed.pagination.filtered_unread_count,
    },
  };
}

function recomputeTotalPages(pagination: FeedPagination): void {
  pagination.total_pages =
    pagination.total_items > 0 ? Math.max(1, Math.ceil(pagination.total_items / pagination.page_size)) : 0;
  if (pagination.total_pages > 0 && pagination.page > pagination.total_pages) {
    pagination.page = pagination.total_pages;
  } else if (pagination.total_pages === 0) {
    pagination.page = 1;
  }
}

function upsertRepoInFeed(
  feed: FeedResponse,
  repo: TrackedRepo,
  includeArchivedStars: boolean,
  options: { requireExisting?: boolean; excludedDelta?: number; activeFilter?: FeedFilterParams } = {}
): FeedResponse {
  const existingIdx = feed.repos.findIndex((r) => r.id === repo.id);
  if (options.requireExisting && existingIdx === -1) {
    return feed;
  }

  const { stats, groups, pagination } = cloneFeedCounters(feed);
  if (options.excludedDelta) {
    stats.excluded_count = Math.max(0, (stats.excluded_count ?? 0) + options.excludedDelta);
  }

  const effectiveFilter = options.activeFilter ?? (includeArchivedStars ? { archived: "all" as const } : undefined);
  const matchesNow = matchesFeedFilter(repo, effectiveFilter);

  if (existingIdx !== -1) {
    const oldRepo = feed.repos[existingIdx];
    applyRepoDelta(stats, groups, oldRepo, -1, includeArchivedStars);
    applyRepoDelta(stats, groups, repo, 1, includeArchivedStars);
    if (oldRepo.unread) {
      pagination.filtered_unread_count = Math.max(0, pagination.filtered_unread_count - 1);
    }
    if (matchesNow && repo.unread) {
      pagination.filtered_unread_count += 1;
    }
    if (!matchesNow) {
      pagination.total_items = Math.max(0, pagination.total_items - 1);
      recomputeTotalPages(pagination);
    }
    const nextRepos = matchesNow
      ? feed.repos.map((r, i) => (i === existingIdx ? { ...repo } : r))
      : feed.repos.filter((_, i) => i !== existingIdx);
    return {
      ...feed,
      stats,
      groups,
      pagination,
      repos: nextRepos,
    };
  }

  stats.total_repos += 1;
  applyRepoDelta(stats, groups, repo, 1, includeArchivedStars);
  if (matchesNow) {
    pagination.total_items += 1;
    if (repo.unread) {
      pagination.filtered_unread_count += 1;
    }
    recomputeTotalPages(pagination);
  }
  const canAppendToPage = matchesNow && feed.repos.length < pagination.page_size;
  const nextRepos = canAppendToPage ? [...feed.repos, { ...repo }] : feed.repos;

  return {
    ...feed,
    stats,
    groups,
    pagination,
    repos: nextRepos,
  };
}

/** Update a single Tracked Repo inside FeedResponse and recompute stats & Group counts in place. */
export function applyRepoUpdateToFeed(
  feed: FeedResponse,
  updated: TrackedRepo,
  includeArchivedStars: boolean,
  activeFilter?: FeedFilterParams
): FeedResponse {
  return upsertRepoInFeed(feed, updated, includeArchivedStars, { requireExisting: true, activeFilter });
}

/** Insert or replace a manually added Tracked Repo in FeedResponse and recompute stats & Group counts. */
export function applyRepoCreateToFeed(
  feed: FeedResponse,
  created: TrackedRepo,
  includeArchivedStars: boolean
): FeedResponse {
  return upsertRepoInFeed(feed, created, includeArchivedStars);
}

export function channelRuleMatchesRepo(
  rule: {
    scope_mode: NotificationScopeMode;
    rule_groups: string[];
    rule_priorities: Priority[];
    rule_repo_ids: number[];
  },
  repo: Pick<TrackedRepo, "id" | "group" | "priority" | "archived" | "notifications_muted">
): boolean {
  if (repo.notifications_muted || repo.archived) {
    return false;
  }
  if (rule.scope_mode === "all") {
    return true;
  }
  if (rule.scope_mode !== "filtered") {
    return false;
  }
  const explicit = rule.rule_repo_ids.includes(repo.id);
  let groupPrio = false;
  if (rule.rule_groups.length > 0 || rule.rule_priorities.length > 0) {
    const groupOK = rule.rule_groups.length === 0 || rule.rule_groups.includes(repo.group);
    const prioOK = rule.rule_priorities.length === 0 || rule.rule_priorities.includes(repo.priority);
    groupPrio = groupOK && prioOK;
  }
  return groupPrio || explicit;
}

/** Insert or replace a restored Tracked Repo in FeedResponse and decrement excluded_count. */
export function applyRepoRestoreToFeed(
  feed: FeedResponse,
  restored: TrackedRepo,
  includeArchivedStars: boolean
): FeedResponse {
  return upsertRepoInFeed(feed, restored, includeArchivedStars, { excludedDelta: -1 });
}

/** Remove a Tracked Repo by ID from FeedResponse and recompute stats & Group counts in place. */
export function removeRepoFromFeed(
  feed: FeedResponse,
  repoId: number,
  includeArchivedStars: boolean
): FeedResponse {
  const existing = feed.repos.find((r) => r.id === repoId);
  if (!existing) return feed;

  const { stats, groups, pagination } = cloneFeedCounters(feed);
  applyRepoDelta(stats, groups, existing, -1, includeArchivedStars);
  stats.total_repos = Math.max(0, stats.total_repos - 1);
  if (isCountedVisible(existing, includeArchivedStars)) {
    pagination.total_items = Math.max(0, pagination.total_items - 1);
    if (existing.unread) {
      pagination.filtered_unread_count = Math.max(0, pagination.filtered_unread_count - 1);
    }
    recomputeTotalPages(pagination);
  }

  return {
    ...feed,
    stats,
    groups,
    pagination,
    repos: feed.repos.filter((r) => r.id !== repoId),
  };
}

/** Exclude a starred Tracked Repo by ID from FeedResponse and increment excluded_count. */
export function excludeRepoFromFeed(
  feed: FeedResponse,
  repoId: number,
  includeArchivedStars: boolean
): FeedResponse {
  const next = removeRepoFromFeed(feed, repoId, includeArchivedStars);
  if (next === feed) return feed;
  return {
    ...next,
    stats: {
      ...next.stats,
      excluded_count: (next.stats.excluded_count ?? 0) + 1,
    },
  };
}
