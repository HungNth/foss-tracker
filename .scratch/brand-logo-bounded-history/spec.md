# Brand Logo, Favicon & Bounded Update History

Status: done

## Problem Statement

Users running FOSS Tracker across the self-hosted Web Dashboard and Manifest V3 New Tab Browser Extension currently experience two product and operational gaps:

- **Missing visual identity across browser chrome and surfaces:** Neither the Web Dashboard nor the Browser Extension ships a favicon or extension icon set, leaving blank default icons in browser tabs, bookmarks, and Chrome's extensions manager. Inside the UI, the header displays a plain `FT` text box and the sign-in screen uses a generic key icon instead of a cohesive brand mark.
- **Unbounded Update History storage and noisy Detail Drawer:** Each Sync Run inserts up to 5–10 Updates per Tracked Repo into SQLite without ever pruning older records, and the history endpoint returns every accumulated record with full Markdown release notes. Over months of syncing, database size grows unnecessarily (even though complete release and commit archives already live on GitHub) and the Detail Drawer becomes excessively long to scroll because every historical Update renders fully expanded.

## Solution

Deliver a cohesive single-source brand identity and a bounded, low-noise Update History across the shared UI, Web Dashboard, Browser Extension, Go server, and MCP server:

- **Canonical SVG brand mark with automated PNG generation:** Design a single minimalist geometric SVG icon representing a FOSS release tracker—a dark rounded squircle housing a crisp brand-blue release/radar node mark paired with an emerald release signal dot—legible from `16×16` favicon size up to `128×128` extension icon size on both Dark and Light browser themes. Generate all required PNG sizes programmatically from the canonical SVG so every platform stays visually identical: Web favicons (SVG, `32×32` PNG fallback, `180×180` Apple touch icon), Browser Extension Manifest V3 icons (`16`, `32`, `48`, `128` PNGs plus new-tab favicon), and a shared `BrandLogo` UI component replacing the `FT` header text badge and the login screen key icon.
- **Bounded Update History (fixed limit of 5 Updates per Tracked Repo):** Enforce a fixed constant retention cap of **5** newest Updates per Tracked Repo (with no new Settings or YAML configuration knobs) across all layers:
  - Keep GitHub GraphQL fetching at `10` releases/tags per repository so filtering out drafts and pre-releases never misses a recent stable release.
  - Persist at most `5` newest Updates per Tracked Repo during both initial bootstrap and subsequent Sync Runs, pruning any older records for that repository in the same transaction.
  - Run a one-time startup prune when opening the SQLite store so existing self-hosted databases immediately shed excess historical records beyond the 5 newest per Tracked Repo.
  - Apply `LIMIT 5` directly in the SQL query backing both the HTTP history endpoint and the MCP `get_repo` tool, updating MCP tool documentation accordingly.
  - Refine the Detail Drawer's Update History section so the newest Update (`#1`) is expanded by default while older entries (`#2`–`#5`) start collapsed with a clean toggle when notes exist, and add a **"View all on GitHub"** link in the Update History header pointing directly to the repository's releases, tags, or commits page.

## User Stories

### Canonical Brand Logo & Favicons

1. As a user with multiple browser tabs open, I want the FOSS Tracker Web Dashboard tab and bookmarks to display a crisp, recognizable favicon (SVG with PNG fallback and Apple touch icon), so that I can locate FOSS Tracker immediately at a glance.
2. As a Browser Extension user, I want the FOSS Tracker New Tab extension to display crisp `16×16`, `32×32`, `48×48`, and `128×128` PNG icons in Chrome's extensions manager, toolbar, permissions dialog, and new-tab favicon, so that the extension looks polished and trustworthy.
3. As a user viewing the dashboard in Dark or Light mode, I want the header brand mark to display the vector FOSS Tracker logo instead of plain `FT` letters, so that the dashboard identity feels cohesive with the browser favicon and extension icon.
4. As a user signing in when server authentication is enabled, I want the Sign In card to display the FOSS Tracker brand logo instead of a generic key icon, so that authentication feels unified with the rest of the application.
5. As a maintainer updating the brand mark in the future, I want a single canonical SVG source file and a repeatable script that regenerates every required Web and Browser Extension PNG icon automatically, so that icons never drift out of sync across targets.
6. As a user inspecting the icon at small sizes (`16×16` and `32×32`), I want simple geometric shapes with high contrast and no tiny text, so that the mark remains sharp and readable without blurring.

### Bounded Update History & Storage Pruning

7. As a self-hoster running FOSS Tracker over many months, I want the server to retain at most the 5 most recent Updates per Tracked Repo in SQLite, so that database storage stays compact and predictable without manual maintenance.
8. As an existing self-hoster upgrading to this release, I want excess Update records beyond the 5 newest per Tracked Repo to be pruned automatically when the server starts, so that my existing database is cleaned up immediately without running a separate migration command.
9. As a user tracking a repository with pre-releases disabled, I want Sync Runs to continue inspecting up to 10 recent GitHub releases/tags before selecting and saving up to 5 matching Updates, so that a burst of drafts or pre-releases does not cause FOSS Tracker to miss a recent stable release.
10. As a user inspecting a Tracked Repo's history via the HTTP API, I want the updates endpoint to return at most the 5 newest Updates ordered newest-first, so that responses remain fast and lightweight.
11. As an AI agent or MCP client calling `get_repo`, I want the tool to return up to 5 cached Updates matching the server's retention cap and accurately document that limit in its tool description, so that agent context stays concise and truthful.
12. As a user who prefers minimal configuration overhead, I want the 5-Update retention cap to be a fixed system rule with no extra Settings toggle or YAML configuration field, so that setup and configuration stay simple.

### Collapsible Detail Drawer History & GitHub Jump Link

13. As a user opening the Detail Drawer for a Tracked Repo, I want the newest Update (`#1`) to show its sanitized Markdown release notes expanded immediately, so that I can read what changed in the latest version without an extra click.
14. As a user scanning older Updates (`#2`–`#5`) in the Detail Drawer, I want them to start collapsed showing their Update kind badge, version label, pre-release chip (when applicable), relative timestamp (with exact local-time tooltip), and title, so that the drawer stays compact and easy to scan.
15. As a user interested in an older Update's release notes, I want to click a clear expand/collapse control on that entry to reveal or hide its sanitized Markdown notes (and see no redundant expand toggle when an older entry has neither body nor summary), so that interaction stays calm and purposeful.
16. As a user switching from one Tracked Repo to another in the Detail Drawer, I want the expanded/collapsed state of older Updates to reset cleanly so the newly selected repository always opens with only its newest Update expanded.
17. As a user who wants to inspect versions older than the 5 cached Updates, I want a **"View all on GitHub"** external link in the Detail Drawer's Update History section header that opens the matching GitHub page (`/releases`, `/tags`, or `/commits`, honoring any configured branch override for commit tracking), so that deeper history is always one click away.
18. As a contributor reading the project's domain documentation, I want **Update History** clearly defined in the domain glossary as a bounded recent window (with complete archives remaining on GitHub) and the brand/history design reflected in the design specification.

## Implementation Decisions

### 1. Canonical SVG Brand Mark & Automated PNG Export

- **Visual design:** Create one canonical square SVG (`viewBox="0 0 128 128"`) matching the project's `dashboard-design` palette: a dark rounded squircle container (`#141417` with a subtle hairline border) containing a clean geometric release-tag / radar-node emblem rendered in brand accent blue (`#3e63dd` → `#7b96ff`) paired with an emerald release-signal dot (`#34c48b`). Avoid fine hairlines or embedded text so downscaling to `16×16` stays crisp on both Dark and Light chrome.
- **Single-source export pipeline:** Provide a deterministic icon generation script (using locally installed ImageMagick `magick` with clean transparent-background supersampled rendering from the canonical SVG) and expose it as a workspace script. Commit the generated PNGs alongside the canonical SVG so builds and Docker images do not require ImageMagick at runtime.
- **Web Dashboard integration:** Place the canonical SVG favicon, `32×32` PNG fallback, and `180×180` Apple touch icon in the Web Dashboard public assets so Vite bundles them into the embedded Go static bundle, and wire `<link rel="icon">` and `<link rel="apple-touch-icon">` in the Web HTML entry.
- **Browser Extension integration:** Place generated `16×16`, `32×32`, `48×48`, and `128×128` PNGs (plus SVG favicon) in the Extension public assets, declare `"icons": { "16", "32", "48", "128" }` in the Manifest V3 manifest, and wire `<link rel="icon">` in the Extension new-tab HTML entry.
- **Shared UI component:** Add a reusable `BrandLogo` component in the shared UI package that renders the canonical vector geometry cleanly at arbitrary sizes (`aria-hidden="true"` when paired with visible `"FOSS Tracker"` headings), replacing the `FT` text badge in the Header and the `KeyRound` icon in `LoginScreen`.

### 2. Bounded Update History Across Domain, Collector, Store, API & MCP

- **Shared domain constant:** Define a single canonical constant `MaxRepoUpdates = 5` in the domain package so syncer, SQLite store, API, and MCP all enforce the exact same retention limit with zero drift.
- **Collector behavior:**
  - Keep GraphQL release and tag fetch batch clauses at `first: 10` so filtering out drafts and pre-releases (when `include_prereleases` is disabled) still finds recent stable updates.
  - Set `historyLimit` in the repo syncer to `MaxRepoUpdates` (`5`) for both initial bootstrap and subsequent syncs, removing the previous `10` vs `5` split.
- **SQLite storage pruning & bounded reads:**
  - Inside `ApplyRepoSnapshot`'s transaction, after upserting incoming Updates, prune any rows for that `repo_id` outside the newest `MaxRepoUpdates` ordered by `published_at DESC, id DESC`.
  - During store initialization / schema setup, execute a single SQL prune pass deleting any pre-existing `repo_updates` rows ranked beyond `MaxRepoUpdates` per `repo_id` (using SQLite window function `ROW_NUMBER() OVER (PARTITION BY repo_id ORDER BY published_at DESC, id DESC)`) so existing databases shrink automatically on upgrade without a manual migration step.
  - Update `GetRepoUpdates` to apply `LIMIT MaxRepoUpdates` directly in SQL (`ORDER BY published_at DESC, id DESC LIMIT ?`).
- **MCP server alignment:** Remove redundant hardcoded `10`-item slicing in `GetRepoEvidence` (relying on the bounded `GetRepoUpdates` query) and update the MCP `get_repo_evidence` tool description from `up to 10 cached Updates` to `up to 5 cached Updates`.

### 3. Collapsible Update History & GitHub Link in Detail Drawer

- **Header with GitHub jump link:** Display the `Update History` heading alongside a subtle external link (`View all on GitHub`) opening safely in a new tab (`rel="noopener noreferrer"` via existing HTTPS URL validation). Determine the target path from the repository's effective update kind (`Latest Update` kind when present, falling back to `Track Mode`):
  - `release` → `<repo_url>/releases`
  - `tag` → `<repo_url>/tags`
  - `commit` → `<repo_url>/commits` (or `<repo_url>/commits/<encoded_branch>` when `branch_override` is configured)
  - Default fallback → `<repo_url>/releases`
- **Progressive disclosure for older entries:**
  - Track expanded older update indices in local drawer state, resetting whenever the open state or active repository changes.
  - Entry index `0` (newest Update) renders its sanitized Markdown body/summary expanded by default.
  - Entries at index `1..4` render their header row (kind badge, version label, pre-release chip, relative timestamp) plus optional title, keeping body/summary collapsed by default. When an older entry has body or summary content, provide an accessible toggle button (`aria-expanded`) with calm `dashboard-design` transitions to expand or collapse its notes; when an older entry has neither body nor summary, omit the toggle button.

### 4. Documentation Alignment

- Add **Update History** to the domain glossary (strictly domain language, no numeric constants or implementation details).
- Update the design specification to document the canonical `BrandLogo`/favicon system and the bounded, collapsible Detail Drawer Update History with the GitHub jump link.

## Testing Decisions

Good tests verify external observable behavior across high-level module boundaries rather than internal implementation details (such as private SQL helper structure or internal React state variable names). All verification reuses the repository's existing three high-level seams:

1. **Backend Integration & MCP Seam (Go HTTP API + SQLite + Fake GraphQL + MCP):**
   - Prior art: existing server integration tests and MCP end-to-end tool tests.
   - Verify that syncing a Tracked Repo with more than 5 releases persists and returns at most `5` newest Updates via `GET /api/repos/{id}/updates` (updating existing 6→7 accumulation test assertions to verify the 5-item cap and newest-first pruning when a newer release arrives).
   - Verify pre-release filtering safety: when a repo has `include_prereleases = false` and publishes multiple pre-releases ahead of a stable release within the latest 10 GraphQL results, the stable release is still detected as `Latest Update`.
   - Verify startup pruning: seeding a SQLite database with >5 `repo_updates` rows across multiple Tracked Repos and reopening the store automatically trims each repository down to its 5 newest records.
   - Verify MCP `get_repo` returns at most 5 Updates and reflects the updated limit in its metadata.
2. **Shared UI Component Seam (Vitest + React Testing Library):**
   - Prior art: existing shared UI application test suite.
   - Verify the vector `BrandLogo` renders in both the main Header (no plain `FT` text fallback) and the Sign In screen.
   - Verify Detail Drawer Update History expands the newest entry (`#1`) by default, keeps older entries (`#2..#5`) collapsed until toggled via their `aria-expanded` button, omits toggles for entries without notes, resets expansion state on repo change, and renders the `"View all on GitHub"` link with the right `/releases`, `/tags`, or `/commits` URL.
3. **Real-Binary E2E & Asset Verification Seam (Playwright + Built Bundles):**
   - Prior art: existing Playwright E2E and `dashboard-design` visual QA suite running against the compiled Go binary with embedded Web UI.
   - Verify favicon assets linked from the Web HTML return HTTP 200 (zero broken icon requests) and that the built Extension bundle contains the Manifest V3 `"icons"` mapping with valid PNG files at exact `16×16`, `32×32`, `48×48`, and `128×128` dimensions.
   - Verify Detail Drawer displays the newest Update expanded, older Updates collapsed/expandable, and the `"View all on GitHub"` link; capture light/dark/drawer screenshots and visually inspect the logo and history layout.

## Out of Scope

- User-configurable Update History retention counts in Settings or `config.yaml`.
- Separate Light/Dark variants of PNG icons (a single dark squircle brand mark works crisply across both Light and Dark browser chrome).
- Fetching paginated release history beyond GitHub's single-query batch (`first: 10`) or live-proxying GitHub's full release archive inside the Detail Drawer.
- Redesigning the dashboard layout, KPI strip, or card anatomy beyond replacing the header/login mark and refining Detail Drawer Update History presentation.

## Further Notes

- Removing excess historical rows from `repo_updates` is non-destructive to user curation (`Group`, `Priority`, `Track Mode`, `Seen Marker`, `update_cmd`, `note` all live on `tracked_repos`), and complete release/tag/commit history remains accessible one click away on GitHub.
