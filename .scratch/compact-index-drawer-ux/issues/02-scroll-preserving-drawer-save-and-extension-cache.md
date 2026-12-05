# 02: Scroll-Preserving In-Place Detail Drawer Save & Extension Cache Sync

**What to build:** Replace full-feed reloads on Detail Drawer mutations with deterministic in-place feed updates and strict scroll preservation so saving edits (including Priority or Group changes) never dims the list, shows spurious sync banners, or jumps back to the top of the page.

**Blocked by:** None (can start immediately)

**Status:** done

- [x] `Save changes`, `Mark seen`, `Refresh`, `Switch to commit`, `Exclude`, and `Delete` inside the Detail Drawer update `Tracked Repo` state and recompute KPI and Group counts in place without calling `fetchFeed`, without dimming the list (`stale`), and without mounting `"New feed snapshot available"`.
- [x] Vertical scroll position (`window.scrollY`) stays preserved across saves (even when Priority or Group changes move/remove rows) and across Detail Drawer close via `{ preventScroll: true }` focus restoration.
- [x] `Save changes` keeps the Detail Drawer open and shows a transient `Saved` checkmark confirmation (~1.5s), clearing on field edit or timeout, and shows an inline error alert without false `Saved` feedback on failure.
- [x] Browser Extension adapter updates local `cached_feed` on `patchRepo`, `refreshRepo`, `deleteRepo`, and `excludeRepo` so freshly opened tabs stay consistent immediately.
- [x] Shared UI integration tests and Extension adapter tests verify in-place reconciliation, scroll/focus behavior, `Saved` confirmation/error states, and Extension cache updates.
