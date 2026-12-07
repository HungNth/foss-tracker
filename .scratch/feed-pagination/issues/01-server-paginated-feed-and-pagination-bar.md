# 01: Server-paginated Feed API & Classic Pagination Bar

**What to build:** Tracked Repos and Tracked Gists load from `GET /api/feed` one page at a time (`page_size` selectable `50 / 100 / 300`, default `300`), with server-side filtering and sorting across all Sidebar smart views (`All`, `Unread`, `Priority 1`, `Stale`, `Errors`, `Gists`, `Group`) and Toolbar controls (`Priority`, `Kind`, `Unread only`, `Timeframe`, `Show archived stars`, FTS5 `Search`, `Sort`). Feed list responses omit unused `latest.body` Markdown notes while preserving global KPI Strip and Group counts, clamping out-of-range pages to the last valid page, and returning deterministic `ETag`s. The shared UI renders a classic pagination bar (`Prev`, windowed numeric buttons, `Next`, `Showing X–Y of Z`, `50 / 100 / 300` selector), continuous global `Compact` row numbering, stale-while-revalidate dimming + scroll-to-top on page switches, Web `?page=` URL synchronization, and saves `pageSize` preference. Both Web Dashboard and Extension builds stay green.

**Parent:** [spec](../spec.md)

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

**Testing seam:** Go HTTP API Integration (`httptest` against real SQLite store + HTTP server) and Shared UI (`Vitest` + Testing Library over `App` and fake `RuntimeAdapter`).

**Demo path:** Open the Web Dashboard with >50 items, switch the page-size selector to `50`, advance to page `2` (`?page=2`), verify `Compact` mode starts numbering at `51`, reload the browser and stay on page `2`, then apply a filter or search query and observe automatic reset to page `1`.

- [ ] `GET /api/feed` accepts `page`, `page_size` (default `300`, clamped `1..300`), `item_kind`, `stale`, `status`, plus all existing filter/sort parameters (`group`, `priority`, `kind`, `unread`, `archived`, `since`, `q`, `sort`)
- [ ] `GET /api/feed` clears `latest.body` on feed items while Detail Drawer Update History still returns full Markdown `body`
- [ ] `GET /api/feed` returns `pagination` (`page`, `page_size`, `total_items`, `total_pages`, `filtered_unread_count`), clamps `page > total_pages` to `total_pages` (or `1` when empty), computes global `stats` and `groups`, and emits distinct `ETag`s with `304 Not Modified` support
- [ ] Shared UI replaces client-side full-feed filtering with server-backed paginated fetches via the runtime adapter, resetting `page` to `1` whenever filters, Sidebar view, search, sort, or `page_size` change
- [ ] Pagination bar shows `Showing X–Y of Z`, `50 / 100 / 300` page-size selector (persisted via preferences), and `Prev` / windowed page buttons / `Next`, hidden cleanly on empty or zero-match results and wrapping without horizontal overflow on `375px`
- [ ] `Compact` mode renders continuous global sequence numbers (`(page - 1) * page_size + index + 1`) with aligned tabular column width
- [ ] Web adapter syncs `page > 1` to `?page=` in URL (omitted for `page === 1`) and responds to browser Back/Forward (`popstate`)
- [ ] `DESIGN.md` documents the pagination bar and page-size selector
- [ ] Backend integration and UI component tests cover the above; `go vet ./...`, `go test -race -count=1 ./...`, `pnpm typecheck`, `pnpm test`, `pnpm build:web`, and `pnpm build:extension` pass
