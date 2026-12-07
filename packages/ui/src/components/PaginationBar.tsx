import { ChevronLeft, ChevronRight } from "lucide-react";
import { FEED_PAGE_SIZES, type FeedPageSize, type FeedPagination } from "../types";

interface PaginationBarProps {
  pagination: FeedPagination;
  pageSize: FeedPageSize;
  reposOnPage: number;
  disabled?: boolean;
  onPageChange: (page: number) => void;
  onPageSizeChange: (pageSize: FeedPageSize) => void;
}

type PageToken = number | "ellipsis-left" | "ellipsis-right";

function buildPageTokens(current: number, total: number): PageToken[] {
  if (total <= 7) {
    return Array.from({ length: total }, (_, idx) => idx + 1);
  }
  const tokens: PageToken[] = [1];
  const windowStart = Math.max(2, current - 1);
  const windowEnd = Math.min(total - 1, current + 1);

  if (windowStart > 3) {
    tokens.push("ellipsis-left");
  } else if (windowStart === 3) {
    tokens.push(2);
  }

  for (let p = windowStart; p <= windowEnd; p++) {
    tokens.push(p);
  }

  if (windowEnd < total - 2) {
    tokens.push("ellipsis-right");
  } else if (windowEnd === total - 2) {
    tokens.push(total - 1);
  }

  tokens.push(total);
  return tokens;
}

export function PaginationBar({
  pagination,
  pageSize,
  reposOnPage,
  disabled = false,
  onPageChange,
  onPageSizeChange,
}: PaginationBarProps) {
  if (pagination.total_items <= 0) {
    return null;
  }

  const start = (pagination.page - 1) * pagination.page_size + 1;
  const end =
    reposOnPage > 0
      ? Math.min(pagination.total_items, start + reposOnPage - 1)
      : Math.min(pagination.total_items, pagination.page * pagination.page_size);
  const tokens = pagination.total_pages > 1 ? buildPageTokens(pagination.page, pagination.total_pages) : [];

  return (
    <nav
      aria-label="Pagination"
      className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-card px-4 py-2.5 card-surface"
    >
      <p data-testid="pagination-summary" className="tnum text-[12px] text-muted">
        Showing <span className="font-medium text-ink">{start}–{end}</span> of{" "}
        <span className="font-medium text-ink">{pagination.total_items}</span>
      </p>

      <div className="flex flex-wrap items-center gap-2 sm:gap-3">
        <label className="flex items-center gap-1.5 text-[12px] text-muted">
          <span>Per page</span>
          <select
            aria-label="Items per page"
            value={pageSize}
            disabled={disabled}
            onChange={(e) => onPageSizeChange(Number(e.target.value) as FeedPageSize)}
            className="h-8 rounded-lg border border-line bg-page px-2 text-[12px] font-medium text-ink tnum transition-colors duration-150 ease-out hover:border-line-strong focus:border-accent focus:outline-none disabled:opacity-50"
          >
            {FEED_PAGE_SIZES.map((sz) => (
              <option key={sz} value={sz}>
                {sz}
              </option>
            ))}
          </select>
        </label>

        {pagination.total_pages > 1 && (
          <div className="flex flex-wrap items-center gap-1">
            <button
              type="button"
              disabled={disabled || pagination.page <= 1}
              onClick={() => onPageChange(pagination.page - 1)}
              aria-label="Previous page"
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-line bg-page px-2.5 text-[12px] font-medium text-ink-2 transition-all duration-150 ease-out hover:border-line-strong hover:bg-soft hover:text-ink active:scale-[0.98] disabled:pointer-events-none disabled:opacity-40"
            >
              <ChevronLeft size={14} strokeWidth={1.4} />
              <span>Prev</span>
            </button>

            {tokens.map((tok) =>
              typeof tok === "string" ? (
                <span key={tok} aria-hidden="true" className="px-1 text-[12px] text-muted select-none">
                  …
                </span>
              ) : (
                <button
                  key={tok}
                  type="button"
                  disabled={disabled}
                  aria-label={`Page ${tok}`}
                  aria-current={tok === pagination.page ? "page" : undefined}
                  onClick={() => onPageChange(tok)}
                  className={`tnum inline-flex h-8 min-w-8 items-center justify-center rounded-lg border px-2 text-[12px] font-medium transition-all duration-150 ease-out active:scale-[0.98] disabled:opacity-50 ${
                    tok === pagination.page
                      ? "border-accent/40 bg-accent/15 text-ink ring-1 ring-inset ring-accent/20"
                      : "border-line bg-page text-ink-2 hover:border-line-strong hover:bg-soft hover:text-ink"
                  }`}
                >
                  {tok}
                </button>
              )
            )}

            <button
              type="button"
              disabled={disabled || pagination.page >= pagination.total_pages}
              onClick={() => onPageChange(pagination.page + 1)}
              aria-label="Next page"
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-line bg-page px-2.5 text-[12px] font-medium text-ink-2 transition-all duration-150 ease-out hover:border-line-strong hover:bg-soft hover:text-ink active:scale-[0.98] disabled:pointer-events-none disabled:opacity-40"
            >
              <span>Next</span>
              <ChevronRight size={14} strokeWidth={1.4} />
            </button>
          </div>
        )}
      </div>
    </nav>
  );
}
