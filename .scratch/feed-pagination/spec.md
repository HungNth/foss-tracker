# Server-Side Feed Pagination

Status: ready-for-agent

## Problem Statement

FOSS Tracker currently returns every visible Tracked Repo and Tracked Gist in a single unpaginated feed response—including unused full Markdown release bodies inside each item's Latest Update—and renders every card or compact row into the browser DOM at once.

As a user's starred and custom library grows into the hundreds or thousands:
- Initial loads, background refreshes, and Extension local cache writes transfer and serialize increasingly heavy JSON payloads.
- Rendering hundreds or thousands of cards/rows at once creates excessive DOM nodes and degrades scrolling and interaction responsiveness, especially on mobile and lower-powered devices.

## Solution

Move feed filtering, sorting, and classic page-based pagination onto the server, strip unused Markdown bodies from feed list snapshots, and paginate the shared Web Dashboard and Manifest V3 Browser Extension UI with a classic page navigation bar and selectable page size (`50 / 100 / 300`, defaulting to `300`), while keeping global counters, cross-page bulk Seen, Notification Rule matching, and instant `<50ms` Extension startup intact (ADR 0006).

## User Stories

1. As a user with a large library of Tracked Repos and Tracked Gists, I want the feed to load one page at a time from the server (defaulting to `300` items), so that startup, refreshes, and scrolling stay fast regardless of total library size.
2. As a user, I want to switch the page size between `50`, `100`, and `300` from the pagination controls, so that I can trade off denser scanning against lighter DOM rendering.
3. As a user, I want my selected page size preference saved in both the Web Dashboard and the Browser Extension, so that future sessions open with my preferred page size.
4. As a user, I want unused full Markdown release bodies omitted from feed list responses, so that network payloads and browser cache snapshots stay small while full Update History remains available when opening the Detail Drawer.
5. As a user, I want a classic pagination bar (`Prev`, page numbers with ellipses, `Next`) and a `Showing X–Y of Z` range summary below the list, so that I always know where I am and can jump directly to any page.
6. As a user, I want KPI Strip counts (`P1 Unread`, `Total Unread`, `Stale Releases`, `Sync Errors`) and Sidebar smart-view/Group counts to reflect my entire visible library rather than only the current page, so that top-level triage signals remain accurate.
7. As a user, I want switching Sidebar smart views (`All`, `Unread`, `Priority 1`, `Stale`, `Errors`, `Gists`, or a specific `Group`) to filter across all Tracked Repos on the server, so that items on later pages are included.
8. As a user, I want changing Toolbar filters (`Priority`, `Kind`, `Unread only`, `Timeframe`, `Show archived stars`), search query, or sort order (`Priority` vs `Recent`) to filter and sort across the entire library on the server, so that matching items on later pages appear immediately from page 1.
9. As a user, I want switching any filter, Sidebar view, search query, sort mode, or page size to automatically reset the page back to `1`, so that I never land on an empty out-of-range page after narrowing results.
10. As a user, I want the server to clamp requests whose `page` exceeds `total_pages` back to the last valid page (or `1` when empty), so that deleting, excluding, or bookmarking an earlier high page number never leaves me stuck on a blank page.
11. As a user in `Compact` view mode, I want row sequence numbers to continue cleanly across pages (e.g., `1–300` on page 1, `301–600` on page 2) with aligned tabular column width, so that positions stay meaningful across pages.
12. As a Web Dashboard user, I want the current page reflected in the URL query parameter (`?page=2`, omitted when on page `1`), so that reloading the page or using browser Back/Forward preserves or restores my page position.
13. As a user, I want switching pages to smoothly dim the existing list while the next page loads (`stale-while-revalidate`) and scroll back to the top of the feed once loaded, so that page transitions feel calm and predictable.
14. As a user with hundreds of filtered items spanning multiple pages, I want `Mark filtered seen` to display the total matching Unread count across all pages and mark all of them Seen in one action, so that I do not have to step through every page manually.
15. As a user, I want `Mark filtered seen` to disable cleanly when zero matching items across all pages are Unread, so that redundant actions are prevented.
16. As a user, I want Detail Drawer actions (`Mark seen`, `Save changes`, `Refresh`, `Exclude`, `Delete`, `Restore`) to update counts and keep me calmly on the current page (or clamp cleanly if the last item on a trailing page is removed), so that curation never feels jarring.
17. As a user hovering over the list while a background refresh finishes, I want incoming snapshot updates queued behind the `"New feed snapshot available"` banner without jumping rows under my cursor, so that accidental clicks are prevented.
18. As a user configuring Notification Rules inside `NotificationsModal`, I want `Matches N repos` and the Specific Repos pin selector to include every Tracked Repo and Tracked Gist across all pages, so that rule setup remains complete and accurate even when only page 1 is displayed.
19. As a user with many Tracked Repos, I want `NotificationsModal` to fetch its lightweight repo routing list only when opened, so that normal dashboard page loads pay zero extra cost.
20. As a Browser Extension user, I want the Extension to cache the default page-1 snapshot (`page=1`, unfiltered, matching my saved page size) with an `ETag` in local storage, so that opening a New Tab still renders cached data in under 50ms even when offline.
21. As a Browser Extension user, I want navigating to page `> 1` or applying filters/search to fetch live from the server without overwriting the instant page-1 New Tab cache, and show a non-destructive error banner if the server is unreachable while keeping cached page 1 readable.
22. As a user whose server returns HTTP `304 Not Modified` for an unchanged paginated feed request (`If-None-Match`), I want unchanged responses skipped efficiently, so that periodic refreshes stay lightweight.
23. As a user on a `375px` phone viewport, I want the pagination bar and page-size selector to wrap cleanly with zero horizontal overflow, so that mobile browsing remains ergonomic.
24. As a user with an empty library or zero filter matches, I want the pagination bar hidden and the honest empty / empty-filtered state shown (`No repositories tracked yet` or `No repositories match active filters`), so that the UI shows zero clutter.

## Implementation Decisions

This specification follows **ADR 0001** (Go + SQLite), **ADR 0002** (server-side Seen Marker with Extension cache), **ADR 0003** (shared TypeScript UI + thin runtime adapters), **ADR 0005** (SQLite Notification Channels), and **ADR 0006** (server-side feed pagination with lightweight projections).

1. **No SQLite schema changes required**
   All sorting, filtering, FTS5 search, Seen updates, and paginated slicing operate over the existing tables and indexes.

2. **`GET /api/feed` server-side filtering, sorting, pagination, and body omission**
   - Query parameters supported on the feed endpoint:
     - Existing: `group`, `priority`, `kind` (Update kind: `release | tag | commit`), `unread`, `archived` (`"" | "true" | "all"`), `since` (`24h | 7d | 30d`), `q` (FTS5 query), `sort` (`priority | recent`).
     - New filter params for full Sidebar parity: `item_kind` (`repo | gist`), `stale` (`true | false`), `status` (`error | ok | pending`).
     - New pagination params: `page` (1-based integer, defaults to `1`), `page_size` (integer `1..300`, defaults to `300`, clamped to `300` max).
   - `stats` and `groups` (including `TotalCount` and `UnreadCount`) are always computed globally across visible Tracked Repos/Gists, independent of active query filters or pagination.
   - `Repos` in the feed response contains only the requested page slice after filtering and sorting, with `latest.body` cleared (`""`) to eliminate redundant Markdown payload weight. Update History endpoints continue returning full `body` notes when a Detail Drawer opens.
   - `FeedResponse` includes a new required `pagination` metadata object:
     ```text
     pagination: {
       page: int,                  // 1-based effective page after clamping
       page_size: int,             // effective page size (1..300, default 300)
       total_items: int,           // total repos matching active filters before slicing
       total_pages: int,           // max(1, ceil(total_items / page_size)) when total_items > 0, or 0
       filtered_unread_count: int  // unread count among all items matching active filters across all pages
     }
     ```
   - Clamping rule: if `page < 1`, treat as `1`; if `total_items == 0`, return `page = 1, total_pages = 0, repos = []`; if `total_items > 0` and `page > total_pages`, clamp `page` to `total_pages` and return that last page's slice.
   - Deterministic `ETag` continues hashing the full `FeedResponse` (including `pagination`), returning `304 Not Modified` when `If-None-Match` matches.

3. **`POST /api/seen/bulk` filter-scoped cross-page bulk Seen**
   - Extend the bulk Seen request payload to accept an optional `filter` object matching the feed filter parameters (`group`, `priority`, `kind`, `item_kind`, `unread`, `stale`, `status`, `archived`, `since`, `q`).
   - Precedence: `repo_ids` → `filter` → `group` → `all`.
   - When `filter` is provided, the store evaluates the exact same feed filtering predicate across all matching Tracked Repos/Gists and transactionally updates `seen_label = latest_label` for every matching item whose `latest_label != ''` and `seen_label != latest_label`, returning `marked_count`.

4. **Lightweight Notification Rule repo projection endpoint (`GET /api/notifications/repos`)**
   - Returns a compact projection array for all non-excluded Tracked Repos/Gists sorted alphabetically by `full_name`:
     `{ id, full_name, kind, group, priority, archived, notifications_muted }`.
   - Protected by the same authentication middleware as other `/api/*` endpoints.
   - `NotificationsModal` calls this projection lazily on modal open via the runtime adapter (`fetchNotificationRepos`), using it for `Matches N repos` rule evaluation and Specific Repos pin selection.

5. **Shared UI & Runtime Adapter changes (ADR 0003)**
   - Replace client-side full-feed filtering (`filterAndSortRepos`) as the source of rendered rows: `App` passes the active filter, sort, `page`, and `pageSize` into `adapter.fetchFeed(query)` and renders the server-returned page directly, discarding superseded responses via request sequence tracking.
   - Changing any filter, Sidebar view, search query, sort order, or `pageSize` resets `page` to `1` and triggers a server fetch (debounced `150ms` for search typing; immediate for clicks/selects).
   - `Compact` mode sequence index starts at `(pagination.page - 1) * pagination.page_size + 1` and scales column width (`min-w-[2ch]` / `3ch` / `4ch`) by the highest visible index on the page.
   - Add a `PaginationBar` component positioned at the bottom of `RepoList` when `pagination.total_items > 0`, containing:
     - `Showing X–Y of Z` tabular summary
     - Page-size selector (`50 / 100 / 300`, defaulting to `300`)
     - Classic page navigation (`Prev`, windowed numeric buttons with `…` ellipses for large page counts, `Next`, active page highlighted) when `total_pages > 1` or always showing range + page-size control cleanly.
   - Persist `pageSize` (`50 | 100 | 300`, default `300`) alongside `theme` and `viewMode` in adapter preferences (Web `localStorage`, Extension `chrome.storage.sync`).
   - Web runtime adapter synchronizes `page` with `window.location.search` (`?page=N` when `N > 1`, removed when `N === 1`), preserving existing query params cleanly and listening to `popstate` for browser navigation.
   - In-place Detail Drawer mutations (`Mark seen`, `Save changes`, `Refresh`, `Exclude`, `Delete`, `Restore`) keep immediate responsive feedback and reconcile feed state without losing scroll position; deleting/excluding items or switching filters reloads/clamps cleanly when page boundaries shift.
   - Update `DESIGN.md` alongside the shared UI pagination bar additions.

6. **Extension cache & background refresh adaptation (ADR 0002 + ADR 0006)**
   - Only default unfiltered page-1 requests (`page === 1`, default filter/sort, `archived` not `"all"`, matching saved `pageSize`) read from and write to `chrome.storage.local` (`cached_feed`, `cached_etag`).
   - Background `chrome.alarms` refresh reads the saved `pageSize` from `chrome.storage.sync` and fetches `/api/feed?page=1&page_size=<saved>` with `If-None-Match`.
   - Changing `pageSize` in the Extension clears/invalidates the stale `cached_etag` so the next fetch pulls the right page size.
   - Non-default requests (`page > 1` or any active filter/search/sort) call `/api/feed` directly without overwriting `cached_feed` or `cached_etag`.
   - Optimistic `markSeen`, `bulkMarkSeen`, `patchRepo`, `excludeRepo`, `deleteRepo`, `restoreExcluded` continue updating local state safely when viewing cached page 1 and handle multi-page `filtered_unread_count` cleanly.

## Testing Decisions

Tests must verify **external behavior and contracts** at high-level seams rather than testing internal helpers or SQL queries in isolation. Every new capability will be verified across the repository's three existing seams:

1. **Go HTTP API Integration Seam (`httptest` against real SQLite store + HTTP router)**
   - *Prior art:* Existing server integration tests (`internal/server/integration_test.go`, `notifications_test.go`, `gist_test.go`).
   - *Coverage:* Verify `/api/feed` omits `latest.body`, enforces default `page_size=300` and max clamp `300`, paginates deterministic priority/recent sort slices, clamps `page > total_pages`, filters across all Sidebar/Toolbar facets (`item_kind`, `stale`, `status`, `group`, `priority`, `kind`, `unread`, `since`, `archived`, `q`) while keeping global `stats`/`groups` intact, computes accurate `filtered_unread_count` and distinct `ETag`s per page, marks all cross-page matching repos in `POST /api/seen/bulk` with `filter`, and serves the minimal `GET /api/notifications/repos` projection.

2. **Shared UI & Extension Adapter Seam (`Vitest` + React Testing Library over `App` and fake `RuntimeAdapter`; Extension unit tests over fake `chrome.storage` + `fetch`)**
   - *Prior art:* Existing UI component suite (`packages/ui/src/App.test.tsx`) and Extension adapter suite (`apps/extension/src/extensionAdapter.test.ts`).
   - *Coverage:* Verify default `page_size=300`, switching `50 / 100 / 300` and persistence, classic pagination bar (`Prev`, page numbers, `Next`, `Showing X–Y of Z`), global Compact sequence index continuity (`301..600`), filter/sort/search reset to page `1`, cross-page `Mark filtered seen` count & action, lazy loading of `fetchNotificationRepos` in `NotificationsModal` (`Matches N repos` and repo pinning across pages), Web `?page=` URL sync, and Extension default page-1 cache hit / `ETag` `304` / non-overwriting page `> 1` behavior.

3. **Real-Binary Browser E2E Seam (`Playwright` against compiled Go binary + embedded Web UI at `1440×900` desktop and `375×812` phone)**
   - *Prior art:* Existing real-binary E2E suite (`e2e/dashboard.spec.ts`).
   - *Coverage:* Seed a multi-page dataset (e.g. >50 items with `page_size=50` and verify default `300`), navigate between pages via UI controls and `?page=2` reload, confirm Compact continuous numbering, switch filters to reset to page 1, verify `Mark filtered seen` marks across pages, confirm Detail Drawer still shows full `body` Markdown despite `/api/feed` stripping it, verify `NotificationsModal` rule count sees repos on page 2, and assert zero horizontal overflow at `375px` phone width.

## Out of Scope

- Pagination for the `Excluded Repos` view (`GET /api/excluded`), which remains unpaginated.
- Infinite scroll or append-style `Load more` pagination modes.
- Client-side virtualized list/windowing (`react-window` / `react-virtual`).
- Changes to `/mcp` tool signatures or `GET /api/repos/query` agent pagination limits.
- SQLite schema migrations or adding manual SQL pagination indexes unless profiling later requires them.

## Further Notes

- Per repository engineering standards, replace client-only unpaginated list filtering (`filterAndSortRepos`) directly with server-backed paginated feed state rather than keeping duplicate fallback client filtering paths.
- Keep `packages/ui` fixture and helper updates clean across both `@foss-tracker/web` and `@foss-tracker/extension` builds.
