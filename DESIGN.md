# DESIGN.md — FOSS Tracker

Design specification for the shared TypeScript UI used by both the embedded Web Dashboard and the Manifest V3 New Tab Browser Extension, built with the `dashboard-design` methodology.

---

## 1. Screen Question, Numbers, Problem Rules & Actions

### Screen's One Question
> **"Which Tracked Repos have updates or issues that need my attention right now?"**

### Headline Numbers (4 KPI Tiles)
Displayed in a single hairline-divided strip (`grid-cols-2 md:grid-cols-4`), clickable to filter the main list. Tabular numerals (`font-variant-numeric: tabular-nums`), final values on load (no count-up), zero sub-line sentences (explanations live in tooltips only).

| # | Label | Form | Baseline (1–2 words) | Attention / Hue Rule |
|---|-------|------|----------------------|----------------------|
| 1 | **P1 Unread** | Big tabular count + status dot | `of {N} P1` | `warn`/`down` attention when `> 0`; calm muted grey when `0` |
| 2 | **Total Unread** | Big tabular count | `of {N} visible` | `accent` when `> 0`; calm muted grey when `0` |
| 3 | **Stale Releases** | Big tabular count + clock/branch icon | `≥14d behind` | `warn` amber when `> 0`; calm muted grey when `0` |
| 4 | **Sync Errors** | Big tabular count + alert icon | `last run` | `down` red when `> 0`; calm muted grey when `0` |

### Numeric Problem Rules & One-Click Actions

| Problem Rule | Visual Salience on Data | One-Click Action Beside Problem |
|---|---|---|
| `P1` && `Unread` | Pinned at top of Priority sort; high-contrast `Unread` dot + soft ring tint (`bg-accent/[.06] ring-accent/20`); `P1` badge | `Mark seen` button (`✓`) + `Copy cmd` button (`update_cmd`) |
| `status == "error"` | Red `Not found (404)` (for `error_kind == "not_found"`) or `Error` chip with triangle/alert icon (`Not found · <age>` / `Error · <age>` in Compact mode); error detail + tabular failure window (`Missing since … · Last OK …` / `Failing since …`) | `Refresh` icon button (`POST /api/repos/:id/refresh`) |
| `stale_release == true` (`Default Branch Activity` ≥ 14d newer than Release/Tag `Latest Update`) | Amber `Stale ≥14d` chip with branch icon | Open Detail Drawer → 1-click `Switch to commit` (`PATCH /api/repos/:id`) |
| `archived == true` on `custom` / `custom+starred` | Muted `Archived` chip with archive icon; always kept visible in default feed | Open Detail Drawer → `Edit / Remove` |

---

## 2. Named Layout & Visual Hierarchy

### Considered Layout Options (`dashboard-design`)
1. **List and detail (Selected):** KPI strip above a left Group navigation sidebar, a filterable/sortable Tracked Repo list (`Cards` or `Compact` mode), and a slide-over / side Detail Drawer showing Update history, sanitized Markdown release notes, and inline editing.
2. **Monitor grid (Rejected):** Activity heatmap matrix across Groups × days beside a `Needs attention` panel above the repository list. Rejected because monitoring FOSS releases requires scanning version labels, plain-text release summaries, and copyable `update_cmd` actions immediately rather than daily cell density.

### Desktop Wide (`1440px` & `>=112.5rem / 1800px`) & Phone (`375px`) Structure

- **Width:** Dashboard shell expands on large screens up to `min-[112.5rem]:max-w-[1640px]` (explicit `rem` breakpoint to avoid Tailwind v4 `px` vs `rem` ordering bug; all responsive classes kept literal). Settings and Login forms cap at `max-w-[1180px]`.
- **Page Order (F-pattern, top-to-bottom):**
  1. **Header Pill Row & Brand Identity:** Vector `BrandLogo` mark (derived alongside Web SVG/`32×32`/`180×180` favicons and Extension Manifest V3 `16`/`32`/`48`/`128` PNGs from one canonical geometric SVG) + title (`FOSS Tracker`) left · Freshness pill (`Updated 12m ago`, green breathing dot *only* while `Sync Run` is active) · `Sync now` (`r`) · View mode segmented toggle (`Cards | Compact`) · Theme toggle (`Dark | Light | System`) · `Notifications` (calm bell button showing a compact `down` red indicator dot *only* when an enabled Notification Channel's latest Notification Delivery failed, `failing_channels > 0`) · `Settings` · `GitHub repository` icon link (resolved from root `package.json` `repository`) · Extension-only compact `Chrome Tab / Bookmarks` link · `Sign out` (when `AUTH_TOKEN` is enabled on Web or Extension) right. `LoginScreen` shares the same `BrandLogo`; in Extension mode it shows an editable pre-filled `Server URL` above `Access token (AUTH_TOKEN)` (allowing blank token when pointing to an unauthenticated server) and verifies against `/api/auth/status` before persisting `serverUrl` to `chrome.storage.sync` and the token to `chrome.storage.local` (never storing the secret in `chrome.storage.sync`). `Sign out` and `401 Unauthorized` clear the Extension's local cached feed/ETag, whereas offline/network errors retain the cached dashboard alongside an error banner.
  2. **Page-Level Status Banner (conditional):** Shown directly below the Header only for sync/offline errors (`"Couldn't refresh. Showing cached data…"` + `Retry`), queued hover snapshots, initial empty states, or a calm dismissible **App Release** upgrade banner (`vA.B.C → vX.Y.Z`, release link, one-click `docker compose pull && docker compose up -d` copy, and per-version `Dismiss` persisted in client preferences) — never repeated inside individual cards.
  3. **KPI Strip (4 tiles):** Single `rounded-2xl border border-line bg-card` container with `border-r border-line` hairline dividers. Selected KPI filter tile takes `rounded-xl bg-accent/[.06] ring-1 ring-inset ring-accent/20`.
  4. **Workspace Split (fits above the fold at `1440×900`):**
     - **Left Sidebar (`300px` desktop; `Menu` 3-column popover grid on `375px` phone — never sideways scroll):**
       - Smart views: `All`, `Unread`, `Priority 1`, `Gists`, `Excluded` (each with right-aligned `tabular-nums` count; `Gists` sourced from `stats.gist_count`, `Excluded` from `stats.excluded_count`).
       - **Tracked Gists** share the feed with Tracked Repos: a quiet `Gist` pill (file-code icon, `border-line bg-soft`) beside the name, which is the gist description (first filename when empty; full `owner/<id>` in the tooltip), and a `Revision` kind badge in place of Release/Tag/Commit. Gists show no Stale chip, branch, pre-release or Track Mode controls anywhere (Add dialog hides them once the input looks like a gist URL/ID; the Detail Drawer lists `Files` with language and links `View all on GitHub` to `/revisions`). Excluded view rows carry the same `Gist` pill and link to `gist.github.com`.
       - Ordered `Groups` (`order` asc) with group colour dot + name + tabular `total_count` and, when `unread_count > 0`, an adjacent accent upward-arrow pill (`↑ <unread_count>`, on both Desktop Sidebar and Mobile `Menu` popover) + `+ Group` action. (Smart views keep single counts.)
     - **Main Feed Column (`flex-1 min-w-0`):**
       - When `Excluded` is active: renders `ExcludedReposView` with client-side search (`full_name` and `reason`), `https://` GitHub link, exclusion timestamp/reason, honest empty states, 1-click `Restore` (`Restoring…` busy state that un-excludes, re-tracks as `origin = "starred"`, and fetches GitHub immediately), and a dismissible confirmation banner with an `Open` button launching the restored repo's Detail Drawer.
       - **Toolbar:** Search input (`/` shortcut, `Esc` clears) · Filter pills (`Priority: All/P1/P2/P3`, `Kind: All/Release/Tag/Commit`, `Unread only`, `Time: 24h/7d/30d/All`, `Show archived stars`) · Sort toggle (`Priority | Recent | Stars ↓/↑`, where selecting `Stars` defaults to descending and clicking again toggles ascending; Tracked Gists always sort last under `Stars`) · `+ Repo` · `Mark filtered seen`.
       - **Tracked Repo List:**
         - **Cards mode (`daily.dev`-inspired):** Responsive grid (`[overflow-anchor:none]`, `grid-cols-1 md:grid-cols-2 xl:grid-cols-3 min-[112.5rem]:grid-cols-4 gap-4`). Compact card anatomy: header (`owner/name` + always-visible `ExternalLink` icon opening `html_url` in a new tab, Group pill, compact **Star Count** `★ 27.5k` including `★ 0` with exact comma-formatted tooltip, language, Priority pill `P1/P2/P3`, `Unread` dot; Star Count omitted on Tracked Gists) → `Latest Update` row (`Release`/`Tag`/`Commit` shape+colour badge, `label`, relative time + exact local-time tooltip, `Pre-release`/`Stale`/`Archived`/`Not found (404)`/`Error` status chips) → 2–3 line `summary` / commit headline / `Sync Error` detail + tabular failure window (`Missing since … · Last OK …` / `Failing since … · Last OK …`) → subtle `Default Branch Activity` line if newer → footer actions (`Copy cmd` if `update_cmd` present, `✓ Seen` / `Seen`, `Open Drawer`). The card whose Detail Drawer is open takes active selection highlight (`border-accent/45 bg-accent/[.06] ring-1 ring-inset ring-accent/20`).
         - **Compact mode:** Dense table/list rows (`[overflow-anchor:none]`, `h-11`–`h-12`, hairline separators, zero tinted row blocks except active selection `bg-accent/[.06] ring-1 ring-inset ring-accent/20` while its Detail Drawer is open): leading right-aligned global continuous `tabular-nums` `(page - 1) * page_size + 1..N` sequence index (`min-w-[2ch]` / `3ch` / `4ch` scaled to page end index so `owner/name` aligns vertically) · `Unread` dot · `P1/P2/P3` · `owner/name` + `ExternalLink` icon · Group dot · compact **Star Count** (`★ 27.5k`, including `★ 0`, with exact tooltip; omitted on Tracked Gists) · Kind icon + `label` · `Not found · <age>` / `Error · <age>` chip with full local-timestamp tooltip · `summary`/headline truncated · relative time · `Copy cmd` + `✓ Seen`.
         - **Pagination Bar:** Positioned below the list whenever matching items `> 0`; renders tabular `Showing X–Y of Z`, a persisted `Per page` selector (`50 / 100 / 300`, defaulting to `300`), and classic `Prev` · windowed numeric page buttons (`…` ellipses when `> 7` pages) · `Next` controls (`total_pages > 1`), syncing `?page=` in the Web URL and resetting to page `1` whenever filters, Sidebar view, search, sort, or page size change.
     - **Right Detail Drawer (`460px` slide-over on desktop; full-screen sheet on `375px` phone):**
       - Opens when selecting any Tracked Repo; locks root background scrolling with scrollbar-width compensation via shared `useBodyScrollLock` + `overscroll-contain` on the scrollable body so wheel/touch scrolling stays inside the drawer; closes via `Esc`, `X`, or direct backdrop click (ignoring drags started inside the panel).
       - In-drawer mutations (`Save changes`, `Mark seen`, `Refresh`, `Switch to commit`, and `Exclude` which remains single-click on `starred` / `custom+starred` repos and hidden on pure `custom` repos) reconcile feed state and KPI/Group/`Excluded` counts in place without triggering full-feed `stale` reloads, queued-snapshot banners, or scroll jumps (`window.scrollY` preserved and focus restored with `{ preventScroll: true }` on close). `Save changes` keeps the drawer open with transient `Saved ✓` confirmation (`~1.5s`). Clicking `Delete` opens a stacked confirmation modal (`ConfirmDeleteRepoModal`, `z-[60]`) displaying `owner/name` and consequence text; `Escape`, backdrop click, and `Cancel` dismiss only the confirmation modal while keeping the Detail Drawer open.
       - Displays header metadata (origin, exact comma-formatted **Star Count** `★ 27,500` including `★ 0` for Tracked Repos and omitted on Tracked Gists, primary language, clickable `Globe` effective Website link `homepage_override || homepage_url` omitted from Cards/Compact, and compact `Not found (404)` / `Sync error` pill) + structured **Sync Error** callout at the top of the drawer body when `status == "error"` (`Repository unavailable (404)` / `Gist unavailable (404)` / `Sync error`, tabular `Last accessible` (`Never` when absent), `First detected`, and `Last checked`, error detail, and preserved-history notice) + **Star Growth** card placed directly below the Quick Action bar and above the inline configuration form for Tracked Repos only (omitted on Tracked Gists and Cards/Compact views): header row with `Star Growth` and source indicator (`GitHub history`, `Local snapshots`, `Cached · <age>`, or `Unavailable`), a 3-column hairline-divided tabular strip (`24h`, `7d`, `30d`) rendering positive `+N` in `up`, `0` / negative `-N` / missing `—` in `muted` with `%` and date/source tooltips, a compact 30-day inline SVG sparkline when daily series data exists (zero animation), calm static loading / inline non-destructive error fallback, and in-place `?force=1` refresh on drawer `Refresh` + inline edit controls (`Group`, `Priority`, `Track Mode`, `branch`, `include_prereleases`, read-first `Website URL` row showing a clickable external link with `GitHub`/`Custom` source badge, `Copy` icon button using the shared clipboard helper, and `Edit` pencil toggle into inline `Save` / `Cancel` / `Reset to GitHub` editing, `update_cmd`, `note`, plus a compact **Notifications** section showing matched enabled Notification Channels, `Mute notifications`, explicit channel pin toggles, or a `Configure notifications` CTA when unconfigured; `Refresh`, `Exclude` / `Delete`), plus a bounded chronological `Update History` timeline (up to 5 recent Updates, newest `#1` expanded by default and older `#2..#5` collapsed behind accessible `Show notes` toggles when notes exist) paired with a `"View all on GitHub"` link resolving `/releases`, `/tags`, or `/commits` with XSS-sanitized Markdown release notes (`https://`-only links).
     - **Modals (`AddRepoModal`, `GroupManagerModal`, `NotificationsModal`, `SettingsModal`, `ConfirmDeleteRepoModal`):** Share `useOverlayPresence` enter/exit transitions, `useBodyScrollLock`, and `overscroll-contain` background scroll lock parity with the Detail Drawer.
     - **Notifications Modal (`NotificationsModal`, `List and detail` layout):**
       - `max-w-5xl` responsive split on desktop (`w-[300px]` left channel list with status icon + text + colour pill `Enabled`/`Paused`/`Failed`, destination summary `chat_id` + optional Topic `#id`, scope badge; `flex-1` right detail panel) folding to single-column list↔detail drill-in (`Back to channels`) at `375px` phone width with zero horizontal overflow.
       - Configuration supports multi-instance Telegram bots (private User ID, Group, Supergroup, Forum Topic `message_thread_id`, `@channel`, `env:VAR_NAME` indirection with masked secret readback), `Instant` vs `Digest` delivery mode, `Silent` & `Disable link preview` toggles, live pre-save & saved **`Send test`** verification, an explicit `All Tracked Repos` vs `Filtered` (`(Group ∧ Priority) ∨ Specific Repos`) Notification Rule builder with live tabular matched-repo count, and a bounded log of up to 50 recent Notification Deliveries per channel.
     - **Settings Modal (`SettingsModal`):**
       - Includes optional Extension Connection (Extension runtime only: `Server URL`, alarm interval, and `Access token (AUTH_TOKEN)` stored in `chrome.storage.local`), Sync & Stars preferences, **MCP Server (AI Agents)** panel, `config.yaml` Import/Export, and a compact running **Server version** footer (`dev` or `vX.Y.Z`, with a subtle link to the latest App Release when newer). (Excluded Repos moved to the dedicated Sidebar `Excluded` view.)
       - **MCP Server (AI Agents) panel:** Displays the resolved Streamable HTTP `/mcp` URL (`window.location.origin + /mcp` in Web mode; configured `serverUrl + /mcp` in Extension mode), a copy-ready JSON client configuration snippet, one-click `Copy URL` / `Copy Config` buttons, and a 2-tab **Agent Setup Prompt** (`Global` vs `Local (Project)`) with `Copy Prompt` so users can paste ready instructions directly into an AI agent. Clipboard copy uses `navigator.clipboard.writeText` in secure contexts with an offscreen `execCommand('copy')` fallback on non-HTTPS LAN/Tailscale HTTP origins, and never displays `Copied` feedback if copying fails. When server authentication is active, the JSON snippet and prompts insert a non-secret `"Authorization": "Bearer <YOUR_AUTH_TOKEN>"` placeholder without ever revealing a real secret token in API responses or DOM.
- **Phone (`375px`) Folding Rules:**
  - Zero horizontal overflow (`document.documentElement.scrollWidth === innerWidth`).
  - Sidebar collapses to `Menu` button opening a 3-column grid popover (closes on tap, `Esc`, outside click, or route change).
  - Repo rows fold secondary metadata (Group, Star count, `Default Branch Activity`) onto a muted second line before truncating `owner/name`.

---

## 3. Design Tokens (Dark Default + Light Mode)

Every colour is defined as a semantic token with both Light and Dark values. Dark mode is the default (`data-theme="dark"` unless overridden to `light` or `system`).

```css
:root,
:root[data-theme="light"] {
  color-scheme: light;
  --color-page: #f8f8f6;
  --color-card: #ffffff;
  --color-soft: #f1f1ef;
  --color-side: #f3f3f1;
  --color-ink: #17171a;
  --color-ink-2: #48484d;
  --color-muted: #5e5e66; /* >= 4.5:1 on card, soft, and page */
  --color-line: rgb(0 0 0 / 0.08);
  --color-line-strong: rgb(0 0 0 / 0.16);
  --color-accent: #3e63dd;
  --color-on-accent: #ffffff;
  --color-up: #0f7f57; /* Release badge / copy success */
  --color-tag: #2563eb; /* Tag badge */
  --color-commit: #6b7280; /* Commit badge */
  --color-warn: #b45309; /* Stale release / Pre-release */
  --color-down: #c93238; /* Sync error */
  --color-tip: #1f2530;
  --color-live: #12a150;
  --shadow-card: 0 1px 2px rgb(0 0 0 / 0.04), 0 1px 1px rgb(0 0 0 / 0.02);
  --shadow-pop: 0 12px 32px -8px rgb(0 0 0 / 0.18), 0 0 0 1px rgb(0 0 0 / 0.06);
}

:root[data-theme="dark"] {
  color-scheme: dark;
  --color-page: #0b0b0d;
  --color-card: #141417;
  --color-soft: #1c1c20;
  --color-side: #101013;
  --color-ink: #f3f3f5;
  --color-ink-2: #c4c4ca;
  --color-muted: #94949e; /* >= 4.5:1 on #0b0b0d, #141417, #1c1c20 */
  --color-line: rgb(255 255 255 / 0.08);
  --color-line-strong: rgb(255 255 255 / 0.16);
  --color-accent: #7b96ff;
  --color-on-accent: #0b0b0d;
  --color-up: #34c48b;
  --color-tag: #60a5fa;
  --color-commit: #9ca3af;
  --color-warn: #f6b100;
  --color-down: #ff6b70;
  --color-tip: #222836;
  --color-live: #22c55e;
  --shadow-card: 0 1px 2px rgb(0 0 0 / 0.35);
  --shadow-pop: 0 16px 40px -8px rgb(0 0 0 / 0.55), 0 0 0 1px rgb(255 255 255 / 0.08);
}
```

### Intensity & Accessibility Rules
- **Three intensities:** Pale (`7%–15%` token alpha) for inactive chips and tracks; Medium (`100%` token) for icons/active labels; Bright/High-contrast only for `P1 Unread`, `Stale Release Indicator`, and `Error`.
- **Shape + Text with Colour:** Every status badge pairs colour with a distinct icon + text label (`Release` tag-check, `Tag` tag, `Commit` git-commit, `Pre-release` flask/beaker, `Stale ≥14d` clock, `Archived` archive, `Error` alert-triangle) so deuteranopia/protanopia/achromatopsia users distinguish every state.
- **Typography & Density:** Base `14px`, compact rows/metadata `13px`, KPI numbers `28–32px` semibold `tracking-[-.03em]`, icons `16px` (`1.2` default stroke, `1.5` active), `tabular-nums` on every count and timestamp.

---

## 4. Motion, Interaction & States

### Motion Rules
- **Final on load:** Every KPI and list item renders with final values immediately (no count-up, no staggered entrance).
- **Calm settled screen:** No pulsing/shimmering on settled screens; only the `Sync Run` pill shows a subtle dot while actively syncing.
- **Hold order on hover & calm in-place edits:** While the user hovers or focuses inside the repository list, incoming background refresh data queues behind a `"Updates available · Refresh"` pill instead of jumping rows under the pointer. User-initiated in-drawer mutations apply immediately in place without dimming the list or losing `window.scrollY`.
- **Overlay transitions & anti-jank rendering:** `useOverlayPresence` drives GPU-composited (`transform`/`opacity`) enter/exit phases while desktop `scrollbar-gutter: stable` (`≥ 640px`), memoized `RepoList`, stabilized callbacks, and `useBodyScrollLock(active)` prevent layout shifts and full-list re-renders when opening overlays. Detail Drawer slides horizontally (`260ms` enter, `200ms` exit, `cubic-bezier(.2,.8,.2,1)`); modals (`SettingsModal`, `AddRepoModal`, `GroupManagerModal`, `ConfirmDeleteRepoModal`) fade + scale subtly (`200ms` enter `ease-out`, `150ms` exit `ease-in`, zero bounce).
- **Calm micro-interactions:** Interactive buttons, filter pills, segmented toggles, KPI tiles, sidebar items, and cards/rows apply `120–150ms ease-out` hover/border transitions and subtle tactile active-press feedback (`active:scale-[0.98]`, disabled when `disabled`), while settled screens remain completely still.
- **Overlay scroll lock & containment:** Open overlays (`DetailDrawer`, `AddRepoModal`, `GroupManagerModal`, `SettingsModal`, `ConfirmDeleteRepoModal`) lock background scroll via reference-counted `useBodyScrollLock(active)` with scrollbar-width compensation and `overscroll-contain`, keeping background context stationary.
- **Reduced motion:** `@media (prefers-reduced-motion: reduce)` forces CSS transitions to `1ms` and `useOverlayPresence` mounts/unmounts immediately without animation delay.
- **Keyboard & overlay shortcuts:** `/` focuses search (ignored inside inputs), `r` triggers `Sync Run`, `Esc` clears active search/filters or closes the Detail Drawer / active modal / popover menu. Clicking directly on the dimmed backdrop of the Detail Drawer or any modal (`AddRepo`, `Manage Groups`, `Settings`) closes it when both pointer press and click target the backdrop (preventing accidental closes on text-selection drags).

### Required UI States
1. **Loading (first load without cache):** Skeleton KPI strip + skeleton cards matching final dimensions (Extension never hits this on normal tab open because `chrome.storage.local` renders in `<50ms`).
2. **Stale-while-revalidate (filter/sync/background refresh):** Existing feed stays visible, dimmed (`opacity-40 pointer-events-none` on filter reload or subtle header spinner during background `Sync Run`); never flashes zeros; out-of-order responses discarded.
3. **Error (offline or server failure):** One page-level banner (`"Couldn't reach server · Showing cached data"` with `Retry`), keeping cached data readable.
4. **Empty (zero Tracked Repos):** Honest setup state with direct actions (`"No repositories tracked yet"` + `Add repo` / `Import config.yaml` / `Enable Stars sync`), never an "All caught up" false positive.
5. **Empty Filtered Result:** `"No repositories match filters"` + `Reset filters (Esc)`.
6. **Tiny Dataset (1–3 repos):** Suppresses redundant filter noise; shows clean counts without fake percentages.

---

## 5. Deterministic Known-Totals Fixture (Seam 2 & Playwright QA)

All numbers below are anchored to reference timestamp **`2026-12-04T12:00:00Z`** (`last_sync_at: 2026-12-04T11:45:00Z`).

### Groups (ordered)
1. `core` — `"Core Apps"` (`order: 1`, `#ef4444`)
2. `dev` — `"Dev & CLI"` (`order: 2`, `#3b82f6`)
3. `ai` — `"AI & Agents"` (`order: 3`, `#8b5cf6`)
4. `stars` — `"GitHub Stars"` (`order: 99`, `#6b7280`)

### 10 Seeded Tracked Repos
1. `Devolutions/UniGetUI` — `core`, `P1`, `custom+starred`, `release` `v2026.3.6` (`2026-12-04T08:00:00Z`), `seen_label: "v2026.3.5"` → **Unread**, `update_cmd: "winget upgrade MartiCliment.UniGetUI"`, `summary` present, 3 history updates.
2. `jdx/mise` — `dev`, `P1`, `custom`, `release` `v2026.12.0` (`2026-12-04T06:00:00Z`), `seen_label: "v2026.11.9"` → **Unread**, `update_cmd: "mise self-update"`.
3. `astral-sh/uv` — `dev`, `P1`, `custom+starred`, `release` `0.5.8` (`2026-12-03T18:00:00Z`), `seen_label: "0.5.8"` → **Seen**.
4. `owner/stale-cli` — `dev`, `P2`, `custom`, `tag` `v1.2.0` (`2026-10-01T10:00:00Z`), `default_branch_commit` `2026-11-20T10:00:00Z` (50 days newer ≥ 14d), `seen_label: "v1.2.0"` → **Seen**, **`stale_release: true`**.
5. `owner/commit-agent` — `ai`, `P2`, `custom`, `commit` `9f8e7d6` (`2026-12-04T09:30:00Z`), `seen_label: "1a2b3c4"` → **Unread**.
6. `owner/beta-tool` — `ai`, `P2`, `custom`, `release` `v0.9.0-beta.2` (`is_prerelease: true`, `2026-12-03T20:00:00Z`), `seen_label: ""` → **Unread**, **Pre-release**.
7. `owner/broken-repo` — `core`, `P2`, `custom`, `release` `v1.4.0` (`2026-11-15T12:00:00Z`), `seen_label: "v1.4.0"` → **Seen**, **`status: "error"`**, `error: "404 Not Found"`.
8. `owner/archived-custom` — `dev`, `P3`, `custom`, `release` `v2.0.1` (`2026-06-01T00:00:00Z`), `seen_label: "v2.0.1"` → **Seen**, **`archived: true`** *(visible in default feed because `origin` is `custom`)*.
9. `owner/fresh-star` — `stars`, `P3`, `starred`, `release` `v1.0.2` (`2026-12-04T10:00:00Z`), `seen_label: ""` → **Unread**.
10. `owner/archived-star` — `stars`, `P3`, `starred`, `release` `v0.4.0` (`2025-05-01T00:00:00Z`), `seen_label: "v0.4.0"` → **Seen**, **`archived: true`** *(hidden in default feed because `origin` is `starred`)*.

### Expected Known Totals (Default View)
- **Visible `Tracked Repos`:** `9` (`archived_hidden: 1`, total stored: `10`)
- **KPI 1 — `P1 Unread`:** `2` (`of 3 P1`) — `Devolutions/UniGetUI`, `jdx/mise`
- **KPI 2 — `Total Unread`:** `5` (`of 9 visible`)
- **KPI 3 — `Stale Releases`:** `1` — `owner/stale-cli`
- **KPI 4 — `Sync Errors`:** `1` — `owner/broken-repo`
- **Sidebar Group Unread Counts:** `All: 5`, `Unread: 5`, `Priority 1: 2`, `core: 1`, `dev: 1`, `ai: 2`, `stars: 1` (sum across groups = `1 + 1 + 2 + 1 = 5`)
- **By Kind (visible):** `release: 7`, `tag: 1`, `commit: 1` (sum = `9`)
- **When `archived=all` filter is enabled:** Visible count becomes `10`, `archived_hidden` becomes `0`, all Unread counts remain `5`.

---

*Dashboard design guided by `dashboard-design` skill (List and detail layout).*
