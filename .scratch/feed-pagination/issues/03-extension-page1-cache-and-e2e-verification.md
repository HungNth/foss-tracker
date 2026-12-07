# 03: Extension Page-1 Cache, Preferences & Real-Binary E2E Verification

**What to build:** The Manifest V3 Browser Extension supports paginated feeds per ADR 0006: `pageSize` (`50 / 100 / 300`, default `300`) persists in `chrome.storage.sync`, default unfiltered page-1 snapshots (`page=1`, unfiltered, matching saved `pageSize`) cache in `chrome.storage.local` with `ETag` `304` and automatic `ETag` invalidation on `pageSize` change for `<50ms` New Tab startup, while navigating to `page > 1` or applying filters/search fetches live from the server without overwriting the page-1 cache and keeps cached page 1 readable with a non-destructive error banner when offline. Real-binary Playwright E2E tests verify the complete pagination workflow end to end across desktop (`1440px`) and phone (`375px`) viewports.

**Parent:** [spec](../spec.md)

**Blocked by:** 01 (Server-paginated Feed API & Classic Pagination Bar), 02 (Cross-Page Bulk Seen & Lazy Notification Rule Projection)

**Status:** ready-for-agent

**Testing seam:** Extension Adapter unit tests (`Vitest` over fake `chrome.storage` + `fetch`) and Real-Binary Browser E2E (`Playwright` against compiled Go binary + embedded Web UI at `1440×900` and `375×812`).

**Demo path:** Verify Extension adapter caches default `page=1` with saved `pageSize` + `ETag`, leaves cache untouched on `page=2` or filtered queries, and run the Playwright suite against a compiled Go binary with >50 items showing pagination, `?page=2` reload, Compact numbering, cross-page bulk Seen, full Detail Drawer Markdown, cross-page `NotificationsModal` rule preview, and zero horizontal overflow on `375px`.

- [ ] Extension persists `pageSize` (`50 / 100 / 300`, default `300`) in `chrome.storage.sync` and uses it for initial load and background `chrome.alarms` refreshes
- [ ] Changing `pageSize` in the Extension invalidates stale `cached_etag` so the next fetch pulls the updated page size
- [ ] Extension caches only default unfiltered `page === 1` snapshots matching saved `pageSize` in `chrome.storage.local`; `page > 1` and active filter/search/sort queries hit the server directly without overwriting cached page 1
- [ ] Extension implements `fetchNotificationRepos`, filter-scoped `bulkMarkSeen`, and optimistic local cache updates compatible with `pagination`
- [ ] Extension unit tests verify page-1 cache hit, `ETag` `304`, cache preservation on `page > 1`/filters, `pageSize` persistence + `ETag` reset, and offline fallback
- [ ] Real-binary Playwright E2E verifies multi-page navigation (`50` vs `300` page size), `?page=2` reload persistence, Compact continuous numbering, filter reset to page `1`, cross-page `Mark filtered seen`, full `latest.body` Markdown inside Detail Drawer, `NotificationsModal` counting repos on page `2`, and zero horizontal overflow at `1440px` and `375px`
- [ ] `go vet ./...`, `go test -race -count=1 ./...`, `pnpm typecheck`, `pnpm test`, `pnpm build:web`, `pnpm build:extension`, and `pnpm test:e2e` all pass
