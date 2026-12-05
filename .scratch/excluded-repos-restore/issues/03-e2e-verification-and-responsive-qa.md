# 03: End-to-End Browser Verification & Responsive QA

**Parent specification:** `.scratch/excluded-repos-restore/spec.md`

**What to build:** Add an end-to-end Playwright browser test running against the compiled Go server binary and a fake GitHub GraphQL backend that exercises the full user lifecycle: excluding a starred Tracked Repo from the Detail Drawer, watching the Sidebar `Excluded` count update, opening the `Excluded` view, searching/filtering, clicking `Restore` to immediately re-track and fetch the repository's Latest Update, opening the restored repository in the Detail Drawer from the confirmation banner, verifying pure `custom` repos omit `Exclude`, and verifying clean responsive layout with zero horizontal overflow at `375px` mobile width.

**Blocked by:** 02 (Sidebar Excluded View, 1-Click Restore UI & Domain Alignment (Web + Extension))

**Status:** done

**Testing seam:** End-to-End Browser Seam (Playwright driving the real compiled Go server binary + fake GitHub GraphQL server).

**Demo path:** Run `pnpm test:e2e` and observe Playwright walk through excluding a starred repo, confirming Sidebar `Excluded` count rises, filtering inside `Excluded`, restoring with 1 click, seeing the repository immediately restored with its fetched release on the dashboard, opening its Detail Drawer, confirming a pure `custom` repo hides `Exclude`, and checking `375px` mobile `Menu` & `Excluded` view overflow equals zero.

## Acceptance criteria

- [x] Playwright E2E test verifies excluding a starred repository from `DetailDrawer` removes it from the active feed and increments the Sidebar `Excluded` count badge.
- [x] Playwright E2E test verifies switching to the `Excluded` view displays the excluded repository and exclusion reason, filters accurately via the search input, and restores the repository via 1-click `Restore`.
- [x] After clicking `Restore`, the E2E test verifies the restored repository immediately returns to the dashboard with its fetched `Latest Update` from the fake GitHub server, `Excluded` count returns to zero, and clicking `Open` on the confirmation banner opens the restored repo's `DetailDrawer`.
- [x] Playwright E2E test verifies a pure `custom` Tracked Repo's `DetailDrawer` does not render an `Exclude` button.
- [x] Playwright E2E test verifies opening the mobile `Menu` popover and `Excluded` view at `375px` viewport width produces zero horizontal overflow (`scrollWidth === innerWidth`).
- [x] Full Playwright E2E suite (`pnpm test:e2e`) passes against the freshly built server binary.
