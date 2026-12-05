# Project Documentation, Config Example & Frontend Ergonomics

Status: done

## Problem Statement

New users and returning maintainers opening the repository face three friction points:

- **Missing onboarding and deployment documentation:** There is no top-level project overview or copy-paste deployment guide documenting how to configure environment variables, start the Docker Compose stack, rebuild after updates, inspect logs, seed initial Tracked Repos from YAML, or install the Manifest V3 New Tab Browser Extension.
- **Incomplete and inconsistent starter configuration:** There is no starter YAML configuration example demonstrating the full schema for Groups, Star synchronization settings, Excluded Repos, and custom Tracked Repos, while the Compose template comments reference a root-level config mount path that is not aligned with a dedicated config directory or gitignore rules, and the starter environment template omits optional runtime variables.
- **Frontend navigation friction:**
  - Opening the Detail Drawer (or any modal dialog) forces the user to press `Esc` or move the pointer to the top-right `X` button to close it; clicking the dimmed backdrop outside the panel does nothing.
  - Opening a Tracked Repo's GitHub repository homepage from the main list requires a two-step flow (click the repository name to open the Detail Drawer, then click the external link inside the drawer), because the list only provides a direct link on the Latest Update label.

## Solution

Deliver a cohesive onboarding and frontend-ergonomics improvement across documentation, starter configuration, and the shared TypeScript UI (automatically benefiting both the embedded Web Dashboard and the Manifest V3 Browser Extension):

- Publish a concise, complete English project README covering overview, key features, architecture, Deployment commands (first run, rebuild, logs, YAML seeding, and extension build/load), environment variables, and pointers to design and domain documentation.
- Add a validated starter YAML configuration example in a dedicated config directory, align the Docker Compose mount comments and gitignore rules to that single `.yaml` convention, and document optional runtime variables in the starter environment template.
- Enable backdrop-click dismissal on the Detail Drawer and all modal overlays while guarding against accidental dismissal when the user drags a text selection from inside an overlay onto the backdrop.
- Add an always-visible external repository link icon next to each Tracked Repo's `owner/name` in both Cards and Compact views that opens the repository's GitHub homepage in a new tab without triggering the Detail Drawer.

## User Stories

### Project Documentation & Starter Configuration

1. As a self-hoster discovering the repository, I want a clear English README introducing what GitHub FOSS Tracker does and how its single-binary Go + SQLite + Web + Extension architecture fits together, so that I understand the project in under two minutes.
2. As a self-hoster deploying the app for the first time, I want copy-paste Deployment commands showing how to create an environment file from the example template and start the service with Docker Compose, so that I can get a running instance without reading source code.
3. As a self-hoster updating to a newer commit, I want an explicit rebuild and restart command in the Deployment section, so that I can apply backend or frontend updates without losing my persisted SQLite volume.
4. As a self-hoster operating the container, I want quick operational commands for checking container status, viewing logs, verifying health, and understanding how SQLite data is persisted, so that routine maintenance is straightforward.
5. As a self-hoster configuring optional server features, I want a complete environment variable reference in both the README and the starter environment template (covering GitHub token, optional auth token, sync interval, CORS origins, and optional config seed path), so that I know every supported knob without inspecting server code.
6. As a self-hoster who wants to track non-starred repositories or pre-configure Groups before first boot, I want a well-commented starter YAML configuration example inside the config directory covering schedule interval, GitHub Stars defaults, Excluded Repos, ordered Groups, and custom Tracked Repos with Track Mode, pre-release, branch override, update command, and note fields, so that I can copy and customize it reliably.
7. As a self-hoster using the starter YAML configuration with Docker Compose, I want the Compose file's commented volume mount and seed path to match the exact config directory and `.yaml` convention, so that uncommenting two lines works on the first try.
8. As a self-hoster copying the example YAML into a real personal config file, I want the real personal config path ignored by Git, so that I never accidentally commit personal repository notes or private repo names.
9. As a Chrome or Chromium user, I want clear instructions in the README for building the Manifest V3 Browser Extension bundle and loading it as an unpacked extension pointed at my self-hosted server, so that I can use the New Tab dashboard right away.
10. As a contributor reading the repository, I want the README to link directly to the project glossary, architecture decision records, and UI design specification, so that I can locate canonical documentation immediately.

### Overlay Backdrop Dismissal (Detail Drawer & Modals)

11. As a dashboard user inspecting a Tracked Repo in the Detail Drawer, I want clicking the dimmed backdrop area outside the drawer to close it, so that I can dismiss the drawer quickly with one pointer click from anywhere outside the panel.
12. As a dashboard user dismissing the Detail Drawer via backdrop click, I want keyboard focus to return cleanly and my list scroll position to stay preserved just like when pressing `Esc` or clicking `X`, so that navigation feels consistent.
13. As a dashboard user using the Add Tracked Repo modal, I want clicking the dimmed backdrop outside the dialog to close it, so that cancelling a modal matches standard desktop and web expectations.
14. As a dashboard user using the Add Group modal, I want clicking the dimmed backdrop outside the dialog to close it, so that all dialogs share the same dismissal affordance.
15. As a dashboard user using the Settings modal, I want clicking the dimmed backdrop outside the dialog to close it, so that I do not have to hunt for the close icon after reviewing settings.
16. As a dashboard user highlighting release notes inside the Detail Drawer or selecting text inside a form input in a modal, I want releasing the mouse button outside the panel after dragging from inside NOT to close the overlay, so that I never lose my place or unsaved input accidentally.
17. As a dashboard user pressing the mouse down on the backdrop and dragging back inside the panel before releasing, I want the overlay to remain open, so that accidental edge clicks can be cancelled naturally.
18. As a dashboard user who prefers keyboard navigation or explicit buttons, I want `Esc` and the `X` close button to continue closing the Detail Drawer and modals unchanged, so that existing workflows remain intact.

### Direct GitHub Repository Link on Tracked Repo Items

19. As a dashboard user browsing in Cards view, I want an always-visible external link icon right next to each Tracked Repo's `owner/name`, so that I can jump straight to the repository's GitHub page without opening the Detail Drawer first.
20. As a dashboard user browsing in Compact view, I want the same always-visible external link icon right next to each Tracked Repo's `owner/name`, so that dense list scanning has the same one-click GitHub access as Cards view.
21. As a mobile or touch-screen user at narrow viewport widths, I want the external link icon to stay visible without requiring pointer hover, so that I can see and tap it reliably on touch devices.
22. As a dashboard user clicking the external repository link icon, I want the repository homepage to open in a new browser tab with safe external link attributes, so that my dashboard tab and active filters stay untouched.
23. As a dashboard user clicking the external repository link icon, I want it NOT to open the Detail Drawer underneath, so that opening GitHub does not leave an unwanted drawer open when I return to the tab.
24. As a dashboard user clicking the repository's `owner/name` text itself, I want it to continue opening the Detail Drawer, and clicking the Latest Update version label to continue opening the specific Release, Tag, or Commit URL in a new tab, so that each target has a clear, distinct purpose.
25. As a security-conscious user, I want the direct repository link icon to render only when the repository URL is a valid `https://` URL, so that unsafe URL schemes are never rendered as clickable links.
26. As a keyboard or screen-reader user, I want the external repository link icon to have a descriptive accessible label (identifying the repository) and tooltip while maintaining a calm visual weight that highlights on hover/focus, so that it is accessible without adding visual clutter.

## Implementation Decisions

### Configuration & Documentation Alignment
- **Single `.yaml` convention:** Standardize starter configuration on a single `.yaml` filename inside a dedicated config directory rather than supporting parallel `.yml` and `.yaml` conventions. Align the Docker Compose commented volume mount and seed-path environment variable to that exact path, and add the un-exampled personal config path to Git ignore rules.
- **Starter environment template:** Expand the existing starter environment file to keep the required GitHub token uncommented as the primary entry while documenting optional runtime variables (`AUTH_TOKEN`, `SYNC_INTERVAL`, `CORS_ORIGINS`, `CONFIG_SEED_PATH`) with safe defaults and concise comments.
- **Starter YAML example:** Populate the example YAML config using the exact existing configuration schema (`schedule_hours`, `stars`, `groups`, `repos`) with realistic commented examples covering all Track Modes (`auto`, `release`, `tag`, `commit`), pre-releases, branch overrides, update commands, notes, and Excluded Repos.
- **Top-level README:** Author the project README in English matching existing repository documentation. Organize it cleanly around: Overview & Core Capabilities, Architecture Snapshot, Deployment (Docker Compose first run, rebuild & upgrade, logs/health, optional YAML seeding, and MV3 Browser Extension build/load), Environment Variables reference, Local Development & Testing commands, and links to the project glossary, ADRs, and design specification.

### Shared UI Overlay Backdrop Dismissal
- **Unified backdrop dismiss behavior:** Update the Detail Drawer overlay and all three modal overlays (Add Tracked Repo, Add Group, Settings) in the shared UI package so that both the Web Dashboard and Browser Extension inherit the change automatically (per ADR-0003).
- **Drag-selection-safe dismissal:** Gate backdrop dismissal so an overlay closes only when both pointer press (`mousedown`) and click (`click`) originate directly on the backdrop element (`event.target === event.currentTarget`), preventing accidental dismissal when dragging text selection from inside the panel outward or dragging from the backdrop inward.
- **Focus & state preservation:** Backdrop dismissal invokes the same `onClose` callback used by the `X` button and `Esc` handler, preserving focus restoration and list scroll position without duplicating close logic.

### Direct Repository External Link Icon
- **Placement & visual treatment:** In the Tracked Repo list module, place a compact external-link icon anchor immediately next to the `owner/name` button in both Cards mode and Compact mode. Keep it always visible in muted ink and transition to the accent color on hover/focus, matching the existing external link treatment inside the Detail Drawer and the calm intensity rules of the design specification.
- **Safety & event isolation:** Validate the repository homepage URL through the existing `https://`-only sanitizer before rendering the anchor; omit the icon if invalid. Render with `target="_blank"` and `rel="noopener noreferrer"`, stop click propagation so parent or sibling drawer triggers are never fired, and provide an explicit accessible name (`aria-label`) and tooltip.
- **Visual design spec update:** Update the UI design specification document to record both deliberate shared-UI interaction decisions (backdrop dismissal for Detail Drawer and modals, and the direct external repository link beside `owner/name` in Cards and Compact layouts) alongside the code changes.

## Testing Decisions

- **Behavior-focused testing philosophy:** Tests must assert user-observable behavior (DOM interactions, accessible names/attributes, link navigation targets, overlay open/close state, and real YAML import/export acceptance) rather than internal component state, CSS class names, or ref implementation details.
- **Reuse existing high-level seams (2 existing seams, 0 new harnesses):**
  1. **Shared UI Integration Seam (existing Vitest + React Testing Library suite against `<App />` with mock `RuntimeAdapter`):**
     - Verify clicking directly on the backdrop closes the Detail Drawer and each modal (Add Tracked Repo, Add Group, Settings).
     - Verify clicking inside the overlay content—and dragging from inside the content to release on the backdrop—does NOT close the overlay.
     - Verify both Cards and Compact views render the direct repository external-link anchor beside `owner/name` with the sanitized `https://` repository URL, `target="_blank"`, and `rel="noopener noreferrer"`, that clicking it does not open the Detail Drawer, and that non-`https://` URLs omit the link.
  2. **Backend HTTP + SQLite Config Import Seam (existing Go integration test suite):**
     - Verify the checked-in starter YAML example file imports cleanly through the live `POST /api/config/import` endpoint into a real SQLite database and yields the expected Groups, Settings, Excluded Repos, and custom Tracked Repos—guaranteeing the example config never drifts from the real parser.
- **Prior art:** Follows the exact patterns already established in the shared UI `<App />` test suite (using `KNOWN_TOTALS_FEED` and `userEvent`) and the Go server integration suite (using `setupTestEnv` and `POST /api/config/import`).

## Out of Scope

- Changing backend API endpoints, database schema, or YAML configuration field names.
- Adding new Tracked Repo actions beyond the direct GitHub repository link icon (e.g., inline edit buttons on cards or context menus).
- Supporting a separate `.yml` alias alongside `.yaml` for configuration files.
- Rewriting or translating existing English documentation (`DESIGN.md`, `GLOSSARY.md`, ADRs) into another language.
- Adding new E2E test suites beyond ensuring existing Playwright E2E checks remain green.

## Further Notes

- No new domain terms or changes to `GLOSSARY.md` are required; all user-facing and specification terms align with existing canonical definitions (`Tracked Repo`, `Group`, `Priority`, `Track Mode`, `Latest Update`, `Excluded Repo`, `Sync Run`).
- No new ADR is warranted because these documentation, starter-config, and standard UI ergonomics refinements are easily reversible and do not alter the architectural boundaries established in ADRs 0001–0003.
