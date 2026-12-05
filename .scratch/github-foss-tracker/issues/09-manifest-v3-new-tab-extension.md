# 09: Manifest V3 New Tab Browser Extension

**Parent specification:** `.scratch/github-foss-tracker/spec.md`

**What to build:** A Manifest V3 Browser Extension (`chrome_url_overrides.newtab`) for Chromium browsers (Chrome, Edge, Brave) wrapping the shared UI core with a dedicated Extension Runtime Adapter. Opening a new tab renders immediately (<50ms) from the feed snapshot cached in `chrome.storage.local` with no blank loading screen; a background service worker refreshes the cache periodically via `chrome.alarms` (default 60 minutes, configurable 30–180 minutes, plus manual refresh `r`) using `ETag` conditional requests to skip unchanged writes; marking repos seen or editing inline applies optimistic UI + local cache updates while posting to the server (surfacing a clear sync failure banner if offline); `chrome.storage.sync` stores only lightweight settings (`server_url`, optional `api_token`, theme, Card/Compact); and the New Tab stays focused on FOSS updates with only a compact Default New Tab / Bookmarks shortcut. Built via a single `pnpm build:extension` command for Load Unpacked installation.

**Testing seam:** Seam 2 — Extension Runtime Adapter integration tests against a minimal `chrome.storage` / `chrome.alarms` + fake `fetch` boundary, plus verifying the unpacked build output manifest and assets.

**Demo path:** Run `pnpm build:extension`, load the unpacked extension in Chrome/Edge, configure `server_url` (and optional `api_token`) in Extension Settings, open a new tab to verify instant cached rendering, mark a repo seen and verify it reflects on the Web Dashboard, and simulate offline mode to observe the sync failure banner.

**Blocked by:** 08: Shared UI: Update history detail drawer, inline repo/Group editing, Settings, and Web Auth login

**Status:** done

- [ ] Manifest V3 configuration overrides `newtab`, configures minimal required permissions, and builds cleanly into an unpacked bundle via a single `pnpm build:extension` command.
- [ ] New Tab renders cached feed data immediately (<50ms) from `chrome.storage.local` without a blocking network wait or loading flash.
- [ ] Background service worker runs configurable `chrome.alarms` refresh (default 60 min) using `ETag` / `If-None-Match` (skipping redundant `chrome.storage.local` writes on `304`).
- [ ] Marking a Tracked Repo seen (or bulk seen / inline edits) updates UI and `chrome.storage.local` optimistically while posting to the configured server with optional `Authorization: Bearer` token, and displays a clear error banner if the server write fails offline.
- [ ] `chrome.storage.sync` stores only lightweight settings (`server_url`, optional `api_token`, refresh interval, theme, layout preference)—never Seen Markers or feed snapshots.
- [ ] Extension UI remains focused on FOSS updates, adding only a compact shortcut for the browser's Default New Tab / Bookmarks (no clocks, weather, or web search widgets).
- [ ] All adapter behaviors (instant cache read, `ETag` background refresh, optimistic write + offline failure, minimal sync storage) are verified via Seam 2 tests.
