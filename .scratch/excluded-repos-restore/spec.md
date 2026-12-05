# Excluded Repos View & Instant Restore

Status: done

## Problem Statement

Once a user excludes a starred Tracked Repo from the Detail Drawer, bringing it back into active tracking is slow, confusing, and incomplete:

- The Excluded Repos list is buried mid-way inside Settings with no Sidebar entry point or count indicator, so users frequently cannot tell how to undo an exclusion.
- Clicking Restore currently only deletes the record from the exclusion list without creating a Tracked Repo or fetching its Latest Update—leaving the repository invisible on the dashboard until the next scheduled Sync Run (up to 3 hours later) or lost altogether if it is no longer returned by Stars sync.
- Adding an excluded repository manually via Add repo leaves it stranded in both tracked and excluded tables simultaneously.
- Meanwhile, the Detail Drawer exposes the Exclude action on pure `custom` Tracked Repos even though the domain glossary defines an Excluded Repo strictly as a muted starred GitHub repository.

## Solution

Make Excluded Repos first-class, transparent, and instantly restorable across both the Web Dashboard and Browser Extension:

- **Dedicated Sidebar navigation:** Add an `Excluded` view to the Sidebar (both desktop navigation and mobile Menu popover) displaying a live `tabular-nums` count of Excluded Repos, and remove the duplicate Excluded Repos section from Settings so one clear place owns the workflow.
- **Direct workspace view with 1-click Restore:** Selecting `Excluded` displays the Excluded Repos list in the main feed area with a search box (matching repository name or exclusion reason), direct GitHub link, exclusion timestamp, reason text, an honest empty state, and a single `Restore` button per row (`Restoring…` state while active).
- **Atomic instant Restore:** Clicking `Restore` removes the exclusion (updating `config.yaml`), immediately inserts a `starred` Tracked Repo using the configured default Group and Priority from Settings, and fetches that single repository from GitHub right away—without waiting for a full Sync Run or triggering false notification alerts. If GitHub is temporarily unreachable, the repository remains tracked with error status so the user can retry via Refresh. A concise confirmation banner offers a one-click jump to open the restored repository's Detail Drawer.
- **Strict domain consistency:** Limit Exclude to `starred` and `custom+starred` repositories (pure `custom` repositories use `Delete`), and automatically clear any matching exclusion when a user re-adds a repository manually through Add repo.

## User Stories

### Discovery & Navigation

1. As a user on the Web Dashboard or Browser Extension, I want an `Excluded` view directly in the Sidebar with a live count of muted repositories, so that I always know how many repositories are excluded and where to manage them.
2. As a mobile user on a narrow screen (`375px`), I want the `Excluded` view and its count accessible inside the navigation Menu popover without horizontal overflow, so that I can restore repositories from my phone.
3. As a user opening Settings, I want the old duplicate Excluded Repos block removed, so that Settings stays focused on global sync preferences, Extension connection, MCP setup, and `config.yaml` portability.

### Browsing & Searching Excluded Repos

4. As a user switching to the `Excluded` view, I want to see each Excluded Repo's `owner/name` (with a safe external link to GitHub), exclusion timestamp, and exclusion reason (when provided), so that I remember why I muted it before deciding to restore it.
5. As a user with many Excluded Repos, I want to search/filter the list by repository name or exclusion reason (including `Esc` to clear), so that I can locate a specific repository quickly.
6. As a user with no Excluded Repos (or whose search matches none), I want an honest empty state, so that I clearly understand whether the exclusion list is empty or my filter matched nothing.

### Instant 1-Click Restore & Triage Flow

7. As a user clicking `Restore` on an Excluded Repo, I want the row to show an in-progress `Restoring…` state while preventing duplicate clicks, so that I get clear feedback while GitHub metadata is fetched.
8. As a user restoring an Excluded Repo, I want the repository removed from the exclusion list, re-inserted as a `starred` Tracked Repo under my configured default Group and Priority, and immediately refreshed from GitHub, so that its Latest Update appears on the dashboard within seconds instead of waiting up to 3 hours for the next Sync Run.
9. As a user restoring an Excluded Repo while GitHub is temporarily rate-limited or unreachable, I want the restore itself to succeed and leave the Tracked Repo visible with its sync error state, so that I do not lose the un-exclusion and can retry with a single Refresh click later.
10. As a user restoring an Excluded Repo, I want it to start un-bootstrapped (`bootstrapped = 0`), so that restoring a repository never triggers a spurious Telegram notification storm on first fetch.
11. As a user who just clicked `Restore`, I want the Excluded count to decrement immediately, the dashboard feed/counts to reflect the restored Tracked Repo in place, and a concise confirmation banner with an `Open` action, so that I can jump straight into its Detail Drawer to reassign its Group or Priority if desired.
12. As a user restoring an Excluded Repo whose exclusion list was previously saved to `config.yaml`, I want `config.yaml` updated automatically to omit that repository while keeping `origin = "starred"` out of the manual `repos:` section, so that host-file sync stays accurate and clean.

### Domain Consistency & Edge Cases

13. As a user viewing a pure `custom` Tracked Repo in the Detail Drawer, I want the `Exclude` button hidden (leaving `Delete`), because excluding exists solely to prevent GitHub Stars sync from re-importing starred repositories.
14. As a user inspecting a `starred` or `custom+starred` Tracked Repo in the Detail Drawer, I want the `Exclude` button available so that I can mute noisy starred repositories (and clicking Exclude updates the Sidebar `Excluded` count immediately).
15. As an API caller attempting to exclude a pure `custom` Tracked Repo by ID, I want a `409 Conflict` rejection explaining that only starred repositories can be excluded, so that backend state respects domain boundaries.
16. As a user manually adding a previously excluded repository via `Add repo`, I want any matching `Excluded Repo` record removed automatically in the same operation, so that the repository never exists in both tracked and excluded states simultaneously.
17. As a Browser Extension user, I want the `Excluded` view, count badge, search, `Restore`, and `Exclude` button visibility rules to behave identically to the Web Dashboard (including updating cached feed state cleanly), so that both runtimes remain consistent.

## Implementation Decisions

- **Feed stats & count propagation:** Extend `FeedStats` with an `excluded_count` integer populated by the SQLite store's feed query so Sidebar smart views always show an accurate count without an extra round-trip on dashboard load, and update the count cleanly on in-place Exclude and Restore mutations.
- **Store exclusion lifecycle (`RestoreExcludedRepo` & domain guards):**
  - Replace reliance on manual multi-step un-exclude + full sync with an atomic `RestoreExcludedRepo` store transaction that validates `full_name`, checks existence in `excluded_repos` (returning not-found when absent), deletes the row (`COLLATE NOCASE`), looks up current `stars_default_group` (falling back to `"stars"` if missing) and `stars_default_priority`, and creates (or preserves if already present) the `Tracked Repo` row with `origin = "starred"`, `track_mode = "auto"`, and `bootstrapped = 0`.
  - Update `ExcludeRepoByID` to read the target repository's `Repo Origin` and return a conflict error when `origin == "custom"`, limiting ID-based exclusions strictly to `starred` and `custom+starred` repositories.
  - Update `UpsertCustomRepo` to wrap upsert + exclusion cleanup in a single transaction so manually adding a repository via `Add repo` (or custom import paths using the same store method) deletes any matching row from `excluded_repos`.
- **HTTP API & runtime adapter contract:**
  - Add `POST /api/excluded/restore` accepting `full_name` (and removing any obsolete UI-facing `removeExcluded` un-exclude-only path from `RuntimeAdapter` per the no-backward-compatibility rule, while `DELETE /api/excluded` may remain for direct YAML/CLI reconciliation or clean API symmetry). The restore endpoint invokes `RestoreExcludedRepo`, triggers config file synchronization, immediately runs single-repo `RefreshRepo` so Latest Update and metadata populate right away (preserving the restored Tracked Repo even if the GitHub fetch returns a repo-level error), and returns the resulting `TrackedRepo` JSON (`200 OK`, or `404`/`400` on invalid input).
  - Update `RuntimeAdapter` (both Web and Extension implementations plus test doubles) to replace `removeExcluded` with `restoreExcluded(fullName): Promise<TrackedRepo>`. In the Extension adapter, update `cached_feed` in `chrome.storage.local` cleanly when restoring or adding repos.
- **Shared UI (`Sidebar`, `ExcludedReposView`, `App`, `DetailDrawer`, `Modals`):**
  - Add an `excluded` view ID to Sidebar smart views (`Excluded` with `Ban`/`ArchiveRestore` icon and `stats.excluded_count` badge) across desktop and mobile `Menu` grids, ensuring clicking `Excluded` switches the main workspace cleanly without triggering repository feed search/filter noise.
  - Introduce a dedicated `ExcludedReposView` rendered in the main column when `sidebarView === "excluded"`, fetching `fetchExcluded()` on view entry (and refreshing when triggered), featuring a header count, client-side search input filtering `full_name` and `reason`, clean card/row layout matching `DESIGN.md` semantic tokens (`tabular-nums`, accessible `ExternalLink` to GitHub, timestamp tooltip, `Restore` button with busy indicator), an honest empty state, and a dismissible confirmation banner upon restore with a one-click `Open` button that switches back or opens the restored repository's `DetailDrawer`.
  - Update `App` state reconciliation so excluding a repo increments `stats.excluded_count`, restoring a repo inserts/updates the restored `TrackedRepo` in feed state and decrements `stats.excluded_count`, and creating a custom repo reconciles any prior exclusion state.
  - Update `DetailDrawer` to render the `Exclude` action button only when `repo.origin !== "custom"`.
  - Remove the Excluded Repos panel from `SettingsModal` and strip any unused imports/state in Settings.
  - Update `DESIGN.md` to reflect the Sidebar `Excluded` smart view, main-column `ExcludedReposView`, updated `DetailDrawer` `Exclude` visibility, and streamlined `SettingsModal`.

## Testing Decisions

A good test verifies observable behavior through existing boundaries (HTTP endpoints, SQLite state, rendered DOM, and live browser interactions) rather than internal helper signatures. Three existing seams cover the entire feature:

1. **Backend Integration Seam (HTTP Server + Real Temp SQLite + Fake GitHub GraphQL Server):**
   - Covers `GET /api/feed` (`stats.excluded_count`), `POST /api/excluded/restore` (happy path restoring `starred` repo with immediate GitHub metadata fetch, `404` for unknown `full_name`, persistence with repo-level error status when GitHub fails, `bootstrapped == 0` anti-spam safety, and `config.yaml` exclusion removal), `POST /api/repos/{id}/exclude` (`409` on pure `custom` repo; succeeds on `starred` and `custom+starred`), and `POST /api/repos` (auto-clearing matching `excluded_repos` entry).
   - Follows the pattern of existing backend integration and notification tests.
2. **UI Component & Extension Adapter Seam (Vitest + React Testing Library + Mock/Extension `RuntimeAdapter`):**
   - Covers Sidebar `Excluded` entry and live count (`stats.excluded_count`) on desktop and mobile views, rendering and filtering `ExcludedReposView`, 1-click `Restore` updating feed/count and opening the restored repo's `DetailDrawer` from the confirmation banner, `Exclude` button hidden on pure `custom` repos and shown on `starred`/`custom+starred` repos in `DetailDrawer`, removal of Excluded Repos from `SettingsModal`, and `ExtensionRuntimeAdapter.restoreExcluded` updating cached feed state.
   - Follows the existing UI component test suite and Extension adapter unit tests.
3. **End-to-End Browser Seam (Playwright against Compiled Go Binary + Fake GitHub GraphQL):**
   - Covers excluding a starred repo in the real browser, verifying the Sidebar `Excluded` count increments, switching to the `Excluded` view, filtering, clicking `Restore`, confirming the repository immediately reappears on the dashboard with its fetched `Latest Update` and opens in `DetailDrawer`, plus verifying no horizontal overflow at `375px` mobile width.
   - Follows the existing Playwright dashboard suite.

## Out of Scope

- MCP (`/mcp`) tools for listing or restoring Excluded Repos.
- Saving and restoring previous per-repo curation snapshots (`Group`, `Priority`, `Note`, `Update command`, `Track Mode`) when excluding a repository.
- Per-restore modal prompting the user to pick a custom Group or Priority before restoring.
- Bulk `Restore all` action across the entire exclusion list.
- A secondary UI button to un-exclude a repository without immediately adding it back to active tracking.

## Further Notes

- `GLOSSARY.md` already defines **Excluded Repo** accurately as a muted starred GitHub repository; fixing `DetailDrawer` and `ExcludeRepoByID` brings code into alignment with the existing glossary without requiring glossary edits.
- Any records already present in `excluded_repos` (such as previously muted stars) will immediately appear in the new `Excluded` Sidebar view and support 1-click instant Restore without data migration.
