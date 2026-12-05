# 02: Sidebar Excluded View, 1-Click Restore UI & Domain Alignment (Web + Extension)

**Parent specification:** `.scratch/excluded-repos-restore/spec.md`

**What to build:** Promote Excluded Repos to a top-level `Excluded` navigation item (with a live `tabular-nums` count) in the Sidebar for both desktop and mobile screens across the Web Dashboard and Browser Extension. Selecting `Excluded` displays the Excluded Repos workspace in the main feed column with search filtering, GitHub links, exclusion metadata, honest empty states, and a 1-click `Restore` button that triggers immediate backend restore+fetch, updates dashboard state and counts in place, and offers a quick banner link to open the restored repository's Detail Drawer. Remove the duplicate Excluded Repos section from Settings, hide `Exclude` in the Detail Drawer for pure `custom` repositories, keep Web/Extension `RuntimeAdapter` contracts (including Extension `cached_feed` updates) in sync, and update `DESIGN.md`.

**Blocked by:** 01 (Instant Restore API, Feed Count & Exclusion Domain Guards)

**Status:** done

**Testing seam:** UI Component & Extension Adapter Seam (Vitest + React Testing Library against mock `RuntimeAdapter`, plus `ExtensionRuntimeAdapter` unit tests against fake storage/fetch).

**Demo path:** Open the Web Dashboard or Extension New Tab, observe the `Excluded` count badge in the Sidebar (`Menu` grid on mobile), click `Excluded` to view muted repositories, filter by name or reason, click `Restore` (`Restoring…`), watch the row disappear, `excluded_count` decrement, and a confirmation banner appear with a working `Open` button that launches the restored repo's Detail Drawer; open a pure `custom` repo's Detail Drawer to confirm `Exclude` is absent while `Delete` remains, and open Settings to confirm no duplicate Excluded Repos section remains.

## Acceptance criteria

- [x] `Sidebar` includes an `Excluded` smart view displaying `stats.excluded_count` in `tabular-nums` across desktop navigation and the mobile `Menu` popover grid without horizontal overflow.
- [x] Selecting `Excluded` renders a dedicated workspace in the main column listing each Excluded Repo's `owner/name` (with safe `https://` GitHub link), relative/tooltip `excluded_at` timestamp, optional `reason`, honest empty states (empty exclusion list vs empty search filter), and a single `Restore` action button per row (`Restoring…` busy indicator preventing duplicate clicks).
- [x] Client-side search filters Excluded Repos by both `full_name` and `reason` and supports clearing via `Esc` or a clear button.
- [x] Clicking `Restore` replaces the obsolete `removeExcluded` flow via `RuntimeAdapter.restoreExcluded(fullName)`, decrements `stats.excluded_count`, reconciles the returned `TrackedRepo` into active feed state (including Group counts and Extension `cached_feed` storage), displays an error inline on failure without falsely removing the row, and shows a dismissible confirmation banner with a one-click `Open` button that opens the restored repository's Detail Drawer.
- [x] In-place `Exclude` and `Add repo` mutations keep `stats.excluded_count` accurate in UI state, and `DetailDrawer` renders the `Exclude` button only when `origin !== "custom"`.
- [x] The duplicate Excluded Repos block is removed from `SettingsModal`, and `DESIGN.md` is updated to document the Sidebar `Excluded` view, `ExcludedReposView`, `DetailDrawer` `Exclude` visibility, and streamlined `SettingsModal`.
- [x] `pnpm typecheck`, `pnpm test`, `pnpm build:web`, and `pnpm build:extension` all pass cleanly.
