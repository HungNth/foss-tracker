import type { FeedResponse, SortMode, Timeframe, TrackedRepo, UpdateKind } from "./types";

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

export interface ClientFilterState {
  sidebarView: "all" | "unread" | "p1" | "stale" | "errors" | string; // group id when not smart view
  priority: 0 | 1 | 2 | 3;
  kind: "" | UpdateKind;
  unreadOnly: boolean;
  timeframe: Timeframe;
  showArchivedStars: boolean;
  query: string;
  sort: SortMode;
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

export function filterAndSortRepos(
  feed: FeedResponse | null,
  filter: ClientFilterState,
  now: Date = new Date()
): TrackedRepo[] {
  if (!feed) return [];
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
    else if (
      filter.sidebarView !== "all" &&
      filter.sidebarView !== "unread" &&
      filter.sidebarView !== "p1" &&
      filter.sidebarView !== "stale" &&
      filter.sidebarView !== "errors" &&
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
