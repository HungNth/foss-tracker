import { repository as rootPackageRepository } from "../../../package.json";
import type {
  FeedResponse,
  FeedStats,
  Group,
  NotificationScopeMode,
  Priority,
  SortMode,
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

export function safeHttpsUrl(raw: string | undefined): string | null {
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === "https:") {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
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
}

const SMART_VIEWS = new Set(["all", "unread", "p1", "stale", "errors", "gists"]);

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

export function filterAndSortRepos(
  feed: FeedResponse | null,
  filter: ClientFilterState,
  now: Date = new Date()
): TrackedRepo[] {
  if (!feed || filter.sidebarView === "excluded") return [];
  const q = filter.query.trim().toLowerCase();

  let cutoffMs = 0;
  if (filter.timeframe === "24h") cutoffMs = now.getTime() - 24 * 3600 * 1000;
  else if (filter.timeframe === "7d") cutoffMs = now.getTime() - 7 * 24 * 3600 * 1000;
  else if (filter.timeframe === "30d") cutoffMs = now.getTime() - 30 * 24 * 3600 * 1000;

  const list = feed.repos.filter((r) => {
    if (!filter.showArchivedStars && r.archived && r.origin === "starred") {
      return false;
    }
    if (filter.sidebarView === "unread" && !r.unread) return false;
    else if (filter.sidebarView === "p1" && r.priority !== 1) return false;
    else if (filter.sidebarView === "stale" && !r.stale_release) return false;
    else if (filter.sidebarView === "errors" && r.status !== "error") return false;
    else if (filter.sidebarView === "gists" && r.kind !== "gist") return false;
    else if (
      !SMART_VIEWS.has(filter.sidebarView) &&
      r.group !== filter.sidebarView
    ) {
      return false;
    }

    if (filter.priority !== 0 && r.priority !== filter.priority) return false;
    if (filter.kind && r.latest?.kind !== filter.kind) return false;
    if (filter.unreadOnly && !r.unread) return false;
    if (cutoffMs > 0) {
      const pubMs = r.latest?.published_at ? Date.parse(r.latest.published_at) : 0;
      if (!pubMs || pubMs < cutoffMs) return false;
    }
    if (q) {
      const hay = `${r.full_name} ${r.description ?? ""} ${r.note ?? ""} ${r.latest?.title ?? ""} ${r.latest?.summary ?? ""}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  return [...list].sort((a, b) => {
    if (filter.sort === "priority" && a.priority !== b.priority) {
      return a.priority - b.priority;
    }
    const ta = a.latest?.published_at ? Date.parse(a.latest.published_at) : 0;
    const tb = b.latest?.published_at ? Date.parse(b.latest.published_at) : 0;
    if (tb !== ta) return tb - ta;
    return a.full_name.toLowerCase().localeCompare(b.full_name.toLowerCase());
  });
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

function cloneFeedCounters(feed: FeedResponse): { stats: FeedStats; groups: Group[] } {
  return {
    stats: {
      ...feed.stats,
      by_kind: { ...feed.stats.by_kind },
    },
    groups: feed.groups.map((g) => ({ ...g })),
  };
}

function upsertRepoInFeed(
  feed: FeedResponse,
  repo: TrackedRepo,
  includeArchivedStars: boolean,
  options: { requireExisting?: boolean; excludedDelta?: number } = {}
): FeedResponse {
  const existingIdx = feed.repos.findIndex((r) => r.id === repo.id);
  if (options.requireExisting && existingIdx === -1) {
    return feed;
  }

  const { stats, groups } = cloneFeedCounters(feed);
  if (options.excludedDelta) {
    stats.excluded_count = Math.max(0, (stats.excluded_count ?? 0) + options.excludedDelta);
  }

  if (existingIdx !== -1) {
    const oldRepo = feed.repos[existingIdx];
    applyRepoDelta(stats, groups, oldRepo, -1, includeArchivedStars);
    applyRepoDelta(stats, groups, repo, 1, includeArchivedStars);
    const nextRepos = isCountedVisible(repo, includeArchivedStars)
      ? feed.repos.map((r, i) => (i === existingIdx ? { ...repo } : r))
      : feed.repos.filter((_, i) => i !== existingIdx);
    return {
      ...feed,
      stats,
      groups,
      repos: nextRepos,
    };
  }

  stats.total_repos += 1;
  applyRepoDelta(stats, groups, repo, 1, includeArchivedStars);
  const nextRepos = isCountedVisible(repo, includeArchivedStars)
    ? [...feed.repos, { ...repo }]
    : feed.repos;

  return {
    ...feed,
    stats,
    groups,
    repos: nextRepos,
  };
}

/** Update a single Tracked Repo inside FeedResponse and recompute stats & Group counts in place. */
export function applyRepoUpdateToFeed(
  feed: FeedResponse,
  updated: TrackedRepo,
  includeArchivedStars: boolean
): FeedResponse {
  return upsertRepoInFeed(feed, updated, includeArchivedStars, { requireExisting: true });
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

  const { stats, groups } = cloneFeedCounters(feed);
  applyRepoDelta(stats, groups, existing, -1, includeArchivedStars);
  stats.total_repos = Math.max(0, stats.total_repos - 1);

  return {
    ...feed,
    stats,
    groups,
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
