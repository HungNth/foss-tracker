# 04: Custom Delete Repo Confirmation Popup Inside Detail Drawer

**What to build:** Protect Tracked Repo deletion inside the Detail Drawer behind a custom animated confirmation modal showing the exact repository name and consequence note so accidental clicks never remove personal curation.

**Blocked by:** 02

**Status:** done

- [x] Clicking `Delete` inside the Detail Drawer opens a custom animated confirmation modal (never `window.confirm`) displaying the Tracked Repo's `owner/name` and a short consequence note (removed from FOSS Tracker; still-starred repos re-import on the next Sync Run unless muted via `Exclude`) without calling delete yet.
- [x] Clicking `Cancel`, clicking the confirmation backdrop, or pressing `Escape` dismisses only the confirmation modal while keeping the Detail Drawer open behind it with unsaved edits intact.
- [x] Clicking the destructive `Delete repo` button shows a busy state while running, removes the Tracked Repo in place (updating KPI/Group counts without full feed reload or scroll jump), and closes both the confirmation modal and Detail Drawer.
- [x] A failed delete request displays an inline error alert inside the confirmation modal while keeping it open for retry or cancel.
- [x] `Exclude` remains a single-click action; Shared UI integration tests verify cancel, Escape layering, backdrop dismiss, confirm success, and error handling.
