import { AlertTriangle, BellDot, Clock, Inbox } from "lucide-react";
import type { FeedStats } from "../types";

export type KpiFilterKey = "p1" | "unread" | "stale" | "errors";

interface KpiStripProps {
  stats: FeedStats;
  activeView: string;
  onSelect: (key: KpiFilterKey) => void;
}

export function KpiStrip({ stats, activeView, onSelect }: KpiStripProps) {
  const tiles: Array<{
    key: KpiFilterKey;
    label: string;
    value: number;
    baseline: string;
    tooltip: string;
    icon: typeof BellDot;
    tone: "default" | "accent" | "warn" | "down";
  }> = [
    {
      key: "p1",
      label: "P1 Unread",
      value: stats.p1_unread,
      baseline: `of ${stats.p1_total} P1`,
      tooltip: `${stats.p1_unread} unread Priority 1 repositories out of ${stats.p1_total} Priority 1 total`,
      icon: BellDot,
      tone: stats.p1_unread > 0 ? "warn" : "default",
    },
    {
      key: "unread",
      label: "Total Unread",
      value: stats.unread_total,
      baseline: `of ${stats.visible_repos} visible`,
      tooltip: `${stats.unread_total} unread repositories out of ${stats.visible_repos} visible (${stats.archived_hidden} archived stars hidden)`,
      icon: Inbox,
      tone: stats.unread_total > 0 ? "accent" : "default",
    },
    {
      key: "stale",
      label: "Stale Releases",
      value: stats.stale_releases,
      baseline: "≥14d behind",
      tooltip: `${stats.stale_releases} release/tag-tracked repositories with default branch commits ≥14 days newer`,
      icon: Clock,
      tone: stats.stale_releases > 0 ? "warn" : "default",
    },
    {
      key: "errors",
      label: "Sync Errors",
      value: stats.errors,
      baseline: "last run",
      tooltip: `${stats.errors} repositories reported errors in the latest fetch`,
      icon: AlertTriangle,
      tone: stats.errors > 0 ? "down" : "default",
    },
  ];

  return (
    <section
      aria-label="Key metrics"
      className="grid grid-cols-2 divide-x divide-y divide-line overflow-hidden rounded-2xl border border-line bg-card card-surface md:grid-cols-4 md:divide-y-0"
    >
      {tiles.map((t) => {
        const selected = activeView === t.key;
        const Icon = t.icon;
        const valueColor =
          t.tone === "down"
            ? "text-down"
            : t.tone === "warn"
              ? "text-warn"
              : t.tone === "accent"
                ? "text-accent"
                : selected
                  ? "text-ink"
                  : "text-ink-2";

        return (
          <div key={t.key} className="p-2">
            <button
              type="button"
              aria-pressed={selected}
              title={t.tooltip}
              onClick={() => onSelect(t.key)}
              className={`group flex w-full flex-col items-start rounded-xl px-3.5 py-3 text-left transition-all duration-150 ease-out active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                selected ? "bg-accent/[.06] ring-1 ring-inset ring-accent/25" : "hover:bg-soft/70"
              }`}
            >
              <div className="flex w-full items-center justify-between gap-2">
                <span className={`text-[13px] transition-colors duration-150 ${selected ? "font-medium text-ink" : "text-ink-2"}`}>{t.label}</span>
                <span className="flex h-6 w-6 items-center justify-center rounded-md bg-soft text-muted transition-colors duration-150 group-hover:text-ink">
                  <Icon size={14} strokeWidth={1.3} />
                </span>
              </div>
              <div className="mt-1.5 flex items-baseline gap-2">
                {t.key === "p1" && t.value > 0 && (
                  <span aria-hidden="true" className="h-2 w-2 self-center rounded-full bg-warn" />
                )}
                <span className={`tnum text-[28px] font-semibold leading-none tracking-[-.03em] ${valueColor}`}>
                  {t.value}
                </span>
                <span className="tnum text-[12px] text-muted">{t.baseline}</span>
              </div>
            </button>
          </div>
        );
      })}
    </section>
  );
}
