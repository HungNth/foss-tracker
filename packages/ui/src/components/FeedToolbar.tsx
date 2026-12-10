import type { RefObject } from "react";
import { ArrowDown, ArrowUp, CheckCheck, Plus, Search, X } from "lucide-react";
import type { Priority, SortMode, Timeframe, UpdateKind } from "../types";
import type { ClientFilterState } from "../utils";

interface FeedToolbarProps {
  filter: ClientFilterState;
  filteredCount: number;
  filteredUnreadCount: number;
  searchInputRef: RefObject<HTMLInputElement | null>;
  onChangeFilter: (next: Partial<ClientFilterState>) => void;
  onResetFilters: () => void;
  onOpenAddRepo: () => void;
  onMarkFilteredSeen: () => void;
}

export function FeedToolbar({
  filter,
  filteredCount,
  filteredUnreadCount,
  searchInputRef,
  onChangeFilter,
  onResetFilters,
  onOpenAddRepo,
  onMarkFilteredSeen,
}: FeedToolbarProps) {
  const hasActiveFilter =
    filter.priority !== 0 ||
    filter.kind !== "" ||
    filter.unreadOnly ||
    filter.timeframe !== "all" ||
    filter.showArchivedStars ||
    filter.query.trim() !== "" ||
    filter.sidebarView !== "all";

  return (
    <div className="flex flex-col gap-2.5 rounded-2xl border border-line bg-card p-3 card-surface">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="relative min-w-[200px] flex-1">
          <Search size={15} strokeWidth={1.3} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
          <input
            ref={searchInputRef}
            type="search"
            value={filter.query}
            onChange={(e) => onChangeFilter({ query: e.target.value })}
            placeholder="Search repos, descriptions, notes (/)"
            aria-label="Search repositories"
            className="h-9 w-full rounded-lg border border-line bg-page pl-9 pr-8 text-[13px] text-ink placeholder:text-muted focus:border-accent focus:outline-none"
          />
          {filter.query && (
            <button
              type="button"
              aria-label="Clear search"
              onClick={() => onChangeFilter({ query: "" })}
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted hover:text-ink"
            >
              <X size={14} />
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div role="group" aria-label="Sort order" className="inline-flex rounded-lg border border-line bg-page p-0.5">
            {(
              [
                { id: "priority", label: "Priority" },
                { id: "recent", label: "Recent" },
              ] as Array<{ id: Extract<SortMode, "priority" | "recent">; label: string }>
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                aria-pressed={filter.sort === opt.id}
                onClick={() => onChangeFilter({ sort: opt.id, order: undefined })}
                className={`rounded-md px-2.5 py-1 text-[12px] font-medium transition-all duration-150 ease-out active:scale-[0.98] ${
                  filter.sort === opt.id ? "bg-accent/[.10] text-ink" : "text-muted hover:text-ink"
                }`}
              >
                {opt.label}
              </button>
            ))}
            {(() => {
              const isStarsActive = filter.sort === "stars";
              const starsOrder = filter.order ?? "desc";
              const ariaLabel = isStarsActive
                ? starsOrder === "asc"
                  ? "Stars ascending (click to sort descending)"
                  : "Stars descending (click to sort ascending)"
                : "Stars (sort highest first)";
              const title = isStarsActive
                ? starsOrder === "asc"
                  ? "Sorted by Star Count ascending — click to sort descending"
                  : "Sorted by Star Count descending — click to sort ascending"
                : "Sort by Star Count (highest first)";
              return (
                <button
                  type="button"
                  aria-pressed={isStarsActive}
                  aria-label={ariaLabel}
                  title={title}
                  onClick={() =>
                    onChangeFilter(
                      isStarsActive
                        ? { sort: "stars", order: starsOrder === "asc" ? "desc" : "asc" }
                        : { sort: "stars", order: "desc" }
                    )
                  }
                  className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[12px] font-medium transition-all duration-150 ease-out active:scale-[0.98] ${
                    isStarsActive ? "bg-accent/[.10] text-ink" : "text-muted hover:text-ink"
                  }`}
                >
                  <span>Stars</span>
                  {isStarsActive &&
                    (starsOrder === "asc" ? (
                      <ArrowUp size={12} strokeWidth={1.6} aria-hidden="true" />
                    ) : (
                      <ArrowDown size={12} strokeWidth={1.6} aria-hidden="true" />
                    ))}
                </button>
              );
            })()}
          </div>

          <button
            type="button"
            onClick={onOpenAddRepo}
            className="inline-flex items-center gap-1 rounded-lg bg-accent px-2.5 py-1.5 text-[12px] font-medium text-on-accent transition-all duration-150 ease-out hover:opacity-90 active:scale-[0.98]"
          >
            <Plus size={14} strokeWidth={1.6} />
            <span>Add repo</span>
          </button>

          <button
            type="button"
            disabled={filteredUnreadCount === 0}
            onClick={onMarkFilteredSeen}
            title={`Mark ${filteredUnreadCount} visible unread repositories as seen`}
            className="inline-flex items-center gap-1 rounded-lg border border-line bg-page px-2.5 py-1.5 text-[12px] font-medium text-ink-2 transition-all duration-150 ease-out hover:border-line-strong hover:bg-soft hover:text-ink active:scale-[0.98] disabled:opacity-40 disabled:active:scale-100"
          >
            <CheckCheck size={14} strokeWidth={1.4} />
            <span className="tnum">Mark seen ({filteredUnreadCount})</span>
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
        <div className="flex flex-wrap items-center gap-1.5">
          {/* Priority pills */}
          <div role="group" aria-label="Priority filter" className="inline-flex rounded-lg border border-line bg-page p-0.5">
            {([0, 1, 2, 3] as Array<0 | Priority>).map((p) => (
              <button
                key={p}
                type="button"
                aria-pressed={filter.priority === p}
                onClick={() => onChangeFilter({ priority: p })}
                className={`rounded-md px-2 py-0.5 text-[12px] transition-all duration-150 ease-out active:scale-[0.97] ${
                  filter.priority === p ? "bg-accent/[.10] font-medium text-ink" : "text-muted hover:text-ink"
                }`}
              >
                {p === 0 ? "All P" : `P${p}`}
              </button>
            ))}
          </div>

          {/* Kind pills */}
          <div role="group" aria-label="Update kind filter" className="inline-flex rounded-lg border border-line bg-page p-0.5">
            {(
              [
                { id: "", label: "All kinds" },
                { id: "release", label: "Release" },
                { id: "tag", label: "Tag" },
                { id: "commit", label: "Commit" },
              ] as Array<{ id: "" | UpdateKind; label: string }>
            ).map((k) => (
              <button
                key={k.id || "all"}
                type="button"
                aria-pressed={filter.kind === k.id}
                onClick={() => onChangeFilter({ kind: k.id })}
                className={`rounded-md px-2 py-0.5 text-[12px] transition-all duration-150 ease-out active:scale-[0.97] ${
                  filter.kind === k.id ? "bg-accent/[.10] font-medium text-ink" : "text-muted hover:text-ink"
                }`}
              >
                {k.label}
              </button>
            ))}
          </div>

          {/* Timeframe pills */}
          <div role="group" aria-label="Timeframe filter" className="inline-flex rounded-lg border border-line bg-page p-0.5">
            {(["all", "24h", "7d", "30d"] as Timeframe[]).map((tf) => (
              <button
                key={tf}
                type="button"
                aria-pressed={filter.timeframe === tf}
                onClick={() => onChangeFilter({ timeframe: tf })}
                className={`rounded-md px-2 py-0.5 text-[12px] transition-all duration-150 ease-out active:scale-[0.97] ${
                  filter.timeframe === tf ? "bg-accent/[.10] font-medium text-ink" : "text-muted hover:text-ink"
                }`}
              >
                {tf === "all" ? "All time" : tf}
              </button>
            ))}
          </div>

          <button
            type="button"
            aria-pressed={filter.unreadOnly}
            onClick={() => onChangeFilter({ unreadOnly: !filter.unreadOnly })}
            className={`rounded-lg border px-2.5 py-1 text-[12px] transition-all duration-150 ease-out active:scale-[0.98] ${
              filter.unreadOnly
                ? "border-accent/30 bg-accent/[.08] font-medium text-ink"
                : "border-line bg-page text-muted hover:border-line-strong hover:text-ink"
            }`}
          >
            Unread only
          </button>

          <button
            type="button"
            aria-pressed={filter.showArchivedStars}
            onClick={() => onChangeFilter({ showArchivedStars: !filter.showArchivedStars })}
            className={`rounded-lg border px-2.5 py-1 text-[12px] transition-all duration-150 ease-out active:scale-[0.98] ${
              filter.showArchivedStars
                ? "border-accent/30 bg-accent/[.08] font-medium text-ink"
                : "border-line bg-page text-muted hover:border-line-strong hover:text-ink"
            }`}
          >
            Archived stars
          </button>
        </div>

        <div className="flex items-center gap-2 text-muted">
          <span className="tnum" data-testid="filtered-count">
            {filteredCount} shown
          </span>
          {hasActiveFilter && (
            <button
              type="button"
              onClick={onResetFilters}
              className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[12px] text-ink-2 transition-all duration-150 ease-out hover:bg-soft hover:text-ink active:scale-[0.98]"
            >
              <span>Reset</span>
              <kbd className="rounded border border-line bg-soft px-1 text-[10px]">Esc</kbd>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
