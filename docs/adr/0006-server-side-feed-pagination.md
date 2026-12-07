---
status: accepted
---

# Server-side feed pagination with lightweight projections

Extending ADR 0002, `GET /api/feed` filters, sorts, and paginates Tracked Repos and Tracked Gists on the server (`page` and `page_size`, default `300`, selectable `50 / 100 / 300`, max `300`), omits unused `latest.body` release notes from feed items, and always returns global KPI and Group counts alongside `pagination` metadata (`page`, `page_size`, `total_items`, `total_pages`, `filtered_unread_count`). The Manifest V3 Extension caches only the default page-1 snapshot (`page=1`, unfiltered, matching the saved `page_size`) in `chrome.storage.local` with `ETag` to preserve `<50ms` New Tab opens, while page `> 1` and active filter or search queries fetch directly from the server.

## Considered Options

- **Client-side pagination over full `/api/feed` snapshot**: Keeps offline filtering and zero-latency page switches in the Extension, but initial payload size, SQLite serialization, and browser memory still scale linearly as the library grows to thousands of Tracked Repos.
- **Server-side pagination + strip `latest.body` + page-1 Extension cache (chosen)**: Keeps network payload and rendered DOM bounded regardless of total Tracked Repos, unifies filtering and sorting in one server source of truth, and preserves instant `<50ms` Extension startup on the default view.

## Consequences

- On the Extension, browsing page `> 1` or applying filters/search requires server connectivity; when offline, cached page 1 remains readable and uncached queries surface a non-destructive error banner.
- `POST /api/seen/bulk` supports active feed filter criteria so "Mark filtered seen" updates every matching Unread Tracked Repo across all pages rather than only the current page.
- `NotificationsModal` lazily loads a lightweight repo projection (`id`, `full_name`, `kind`, `group`, `priority`, `archived`, `notifications_muted`) on open so Notification Rule previews (`Matches N repos`) and specific-repo pinning remain exact across all pages.
- Requests with `page > total_pages` clamp to the last valid page (`total_pages`, or `1` when empty) rather than returning an empty trailing page.
