# 02: Cross-Page Bulk Seen & Lazy Notification Rule Projection

**What to build:** `Mark filtered seen` reflects and acts on all matching Unread Tracked Repos/Gists across every page in one transaction via filter-scoped `POST /api/seen/bulk`. Opening `NotificationsModal` lazily fetches a minimal repo routing projection from `GET /api/notifications/repos` so `Matches N repos` and Specific Repos pinning stay accurate across the entire library even when the feed displays only one page. Detail Drawer actions (`Mark seen`, `Save changes`, `Refresh`, `Exclude`, `Delete`, `Restore`) reconcile counts smoothly and clamp/reload cleanly if removing the last item leaves a trailing page empty.

**Parent:** [spec](../spec.md)

**Blocked by:** 01 (Server-paginated Feed API & Classic Pagination Bar)

**Status:** ready-for-agent

**Testing seam:** Go HTTP API Integration (`httptest` against real SQLite store + HTTP server) and Shared UI (`Vitest` + Testing Library over `App` and fake `RuntimeAdapter`).

**Demo path:** Filter across >1 page of Unread items, confirm `Mark filtered seen` shows the full cross-page Unread count and marks all pages Seen on click; while staying on page `1`, open `NotificationsModal` and pin a Tracked Repo from page `2`, verifying `Matches N repos` counts across the whole library.

- [ ] `POST /api/seen/bulk` accepts an optional `filter` object matching `GET /api/feed` filters (`group`, `priority`, `kind`, `item_kind`, `unread`, `stale`, `status`, `archived`, `since`, `q`) and marks all matching Unread items across all pages in one transaction (`repo_ids` → `filter` → `group` → `all` precedence)
- [ ] `Mark filtered seen` button count uses `pagination.filtered_unread_count`, disables cleanly when `0`, triggers filter-scoped `bulkMarkSeen` (even across multiple pages), and refreshes the feed smoothly
- [ ] `GET /api/notifications/repos` returns minimal routing projections (`id`, `full_name`, `kind`, `group`, `priority`, `archived`, `notifications_muted`) sorted by `full_name` behind auth middleware
- [ ] `NotificationsModal` fetches `fetchNotificationRepos` lazily when opened (not during dashboard startup) and uses the full projection for `Matches N repos` evaluation and Specific Repos pin selection
- [ ] Detail Drawer mutations reconcile pagination/global counts in place and clamp/reload cleanly when excluding or deleting empties the active trailing page
- [ ] Backend integration and UI component tests cover the above; `go vet ./...`, `go test -race -count=1 ./...`, `pnpm typecheck`, and `pnpm test` pass
