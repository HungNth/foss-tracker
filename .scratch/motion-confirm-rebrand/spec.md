# Smooth Overlay Animations, Micro-Interactions, Delete Repo Confirmation & FOSS Tracker Brand Unification

Status: done

## Problem Statement

Users managing Tracked Repos in the dashboard and deploying the self-hosted stack encounter three UX and consistency gaps:

- **Abrupt, stuttery overlay transitions and static controls:** Clicking a Tracked Repo to open the Detail Drawer feels abrupt and stuttery because the drawer mounts instantaneously with no slide/fade transition while simultaneously re-rendering the entire repository list and mutating body padding for scroll lock on the same frame. Popups (`Settings`, `Add repo`, `Manage Groups`) also pop in and out without motion, and buttons/cards/rows lack cohesive micro-interaction feedback.
- **Unprotected destructive repository deletion:** Clicking `Delete` inside the Detail Drawer immediately deletes the Tracked Repo without confirmation, making accidental removal too easy when triaging next to `Exclude` and `Refresh`.
- **Inconsistent project naming:** The project mixes `GitHub FOSS Tracker`, `FOSS Tracker`, `github-foss-tracker`, and `foss-tracker` across browser titles, Browser Extension manifest, documentation, MCP server configuration, Docker manifests, package metadata, and Go module imports.

## Solution

Deliver a cohesive polish and brand unification across the shared UI, Go server, Docker setup, and documentation following the `dashboard-design` methodology:

- **60fps GPU-composited drawer & popup animations with anti-jank rendering:** Memoize the repository list and stabilize the root scrollbar gutter so opening or closing overlays triggers neither a full-list re-render nor a horizontal layout reflow. Animate `DetailDrawer` (horizontal slide-over + backdrop fade) and all modal popups (`Settings`, `Add repo`, `Manage Groups`, and the Delete Repo confirmation dialog) smoothly on both enter and exit using GPU-composited `transform` and `opacity` properties, respecting `prefers-reduced-motion: reduce`.
- **Calm, unified micro-interactions:** Add crisp `120–150ms ease-out` hover, active press (`scale`), focus, and state-change transitions across buttons, filter pills, segmented controls, KPI tiles, and repository rows/cards while keeping settled screens completely calm.
- **Custom Delete Repo confirmation popup:** Replace immediate one-click deletion inside the Detail Drawer with a design-system confirmation modal displaying the repository's `owner/name`, a clear consequence note (including re-import behavior if still starred on GitHub versus `Exclude`), layered `Escape`/backdrop dismissal that keeps the Detail Drawer open, and a destructive `Delete repo` action with busy state.
- **Unified `FOSS Tracker` / `foss-tracker` branding and `github.com/HungNth/foss-tracker` Go module:** Standardize every user-facing title and document to **`FOSS Tracker`** and every technical identifier (`go.mod` module path `github.com/HungNth/foss-tracker`, Docker image/container `foss-tracker`, MCP server name `foss-tracker`, package name, server log, and HTTP `User-Agent`) without leaving backward-compatibility shims.

## User Stories

### Smooth Detail Drawer & Popup Animations

1. As a user clicking a Tracked Repo in Compact or Cards mode, I want the Detail Drawer to slide smoothly in from the right edge over a fading backdrop without visual stutter, so that inspecting repositories feels responsive and fluid even with hundreds or thousands of Tracked Repos loaded.
2. As a user closing the Detail Drawer via `Escape`, the close button, or clicking the backdrop, I want the Detail Drawer to slide smoothly back out while keeping its content intact during the exit transition (never flashing empty), so that dismissal feels natural.
3. As a user opening `Settings`, `Add repo`, or `Manage Groups`, I want the popup dialog to fade and subtly scale/rise into place over a fading backdrop (and fade/scale out smoothly on close) without bouncy overshoot, so that every overlay matches the calm dashboard aesthetic.
4. As a user opening an overlay on a desktop browser with classic scrollbars, I want the page behind the backdrop not to shift horizontally or stutter from a full-page reflow, so that background content stays visually anchored.
5. As a user with `prefers-reduced-motion: reduce` enabled in my OS or browser, I want all drawer, popup, and button animations to switch to instant transitions so motion sensitivity preferences are strictly respected.
6. As a user rapidly clicking to open and close overlays or switching between repositories, I want in-flight enter/exit transitions and scroll locks to reconcile cleanly without getting stuck open, stuck closed, or leaving background scroll locked.

### Calm Micro-Interactions

7. As a user hovering or pressing buttons, filter pills, segmented controls (`Cards | Compact`, `Priority | Recent`, theme toggles), or KPI tiles, I want subtle, consistent hover and press feedback (`120–150ms`), so that interactive affordances feel tactile and predictable.
8. As a user hovering over Tracked Repo cards or Compact rows, I want smooth border/surface elevation transitions without jittering text or numbers, so that scanning stays quiet and legible.
9. As a user clicking stateful buttons (`Copy cmd`, `Copy URL`/`Config`/`Prompt`, `Save changes` → `Saved`, `Sync now`), I want clean visual state transitions while settled screens remain completely still (no idle pulsing or looping animations).

### Delete Repo Confirmation Popup

10. As a user clicking `Delete` inside the Detail Drawer, I want a confirmation popup to appear instead of deleting immediately, so that an accidental click never removes a Tracked Repo or its personal curation.
11. As a user reviewing the Delete Repo confirmation popup, I want to see the exact `owner/name` of the Tracked Repo being deleted and a concise note explaining that it will be removed from FOSS Tracker (and re-imported on the next Sync Run if still starred on GitHub unless muted via `Exclude`), so that I can make an informed choice.
12. As a user who decides not to delete, I want clicking `Cancel`, clicking the confirmation backdrop, or pressing `Escape` to close only the confirmation popup while keeping the Detail Drawer open behind it, so that I do not lose my place or unsaved form edits.
13. As a user confirming deletion, I want to click the destructive `Delete repo` button, see a clear busy state while the request runs, and upon success have the Tracked Repo removed in place from the feed (preserving scroll position) with both the confirmation popup and Detail Drawer closing smoothly.
14. As a user whose delete request fails due to a network or server error, I want an inline error alert displayed inside the confirmation popup while keeping it open so I can retry or cancel safely.
15. As a user clicking `Exclude` on a starred Tracked Repo, I want `Exclude` to remain a fast one-click action without an extra confirmation step since Excluded Repos can be restored anytime in Settings.

### Unified `FOSS Tracker` Naming & Technical Identifiers

16. As a user opening the Web Dashboard or New Tab Browser Extension, I want the browser tab title, header, sign-in screen, and Chrome extension manifest to consistently display **`FOSS Tracker`** (and `FOSS Tracker New Tab`), so that branding is unified everywhere.
17. As a self-hoster reading documentation (`README`, `DESIGN`, `GLOSSARY`, and the Curator Agent Skill), I want every active product reference to use **`FOSS Tracker`** consistently.
18. As a self-hoster deploying via Docker Compose, I want the image and container names standardized to `foss-tracker` (`foss-tracker:latest` / `foss-tracker`) while continuing to preserve the existing `foss_tracker_data` SQLite volume and `./config/config.yaml` mount without data loss.
19. As an AI agent user configuring MCP from Settings or documentation, I want the embedded MCP server identity, JSON config snippet, and Global/Local agent setup prompts to consistently use **`foss-tracker`** as the server name.
20. As a Go developer building or importing the repository, I want the Go module path standardized to **`github.com/HungNth/foss-tracker`** across `go.mod` and all internal imports, alongside `foss-tracker` in root package metadata, server startup logs, and outbound GitHub API `User-Agent` headers.

## Implementation Decisions

### 1. Smooth 60fps Overlay Presence & Anti-Jank Rendering

- **Shared overlay presence controller (`useOverlayPresence`):**
  - Manage mounted lifecycle and visual phase (`entering`, `open`, `closing`) for drawers and modals so overlays animate smoothly both in and out while freezing the last non-null payload (such as the closing `Tracked Repo`) during exit so contents never vanish mid-slide.
  - When `prefers-reduced-motion: reduce` is active, bypass animation delays and mount/unmount cleanly without lag.
  - Disable pointer interaction on a closing backdrop (`pointer-events-none`) so rapid clicks during exit cannot fire duplicate close callbacks.
  - Coordinate with `useBodyScrollLock(active)` (updated to accept an explicit boolean active flag) so scroll lock activates on open and releases cleanly when closing without leaking locked state across rapid open/close transitions or stacked dialogs (e.g., Delete confirmation modal stacked over Detail Drawer).
- **Eliminating open-drawer stutter:**
  - Apply `scrollbar-gutter: stable` on the root scrolling element in shared base styles so locking root scroll produces zero horizontal layout shift and avoids full-page reflow when an overlay opens (retaining `useBodyScrollLock`'s scrollbar compensation only when a real `innerWidth - clientWidth` gutter still exists).
  - Memoize the repository list component (`RepoList`) and stabilize callback references in `App` so toggling `selectedRepo` or modal visibility does not force unnecessary full-tree re-renders across hundreds or thousands of rows on the opening frame.
- **GPU-composited animation tokens & timing (`dashboard-design` `motion.md`):**
  - **Detail Drawer:** Slide panel along `translateX(100%)` ↔ `translateX(0)` paired with backdrop opacity fade (`260ms` enter, `200ms` exit, easing `cubic-bezier(.2,.8,.2,1)`), promoted cleanly with compositor-only properties (`transform`, `opacity`).
  - **Modals (`SettingsModal`, `AddRepoModal`, `GroupManagerModal`, `ConfirmDeleteRepoModal`):** Backdrop opacity fade paired with panel `opacity` + subtle `translateY(8px) scale(0.985)` ↔ `translateY(0) scale(1)` (`200ms` enter `ease-out`, `150ms` exit `ease-in`), zero bounce/overshoot.

### 2. Cohesive Micro-Interactions

- Define calm, reusable interaction polish across shared UI controls (`Header`, `KpiStrip`, `Sidebar`, `FeedToolbar`, `RepoList`, `DetailDrawer`, `Modals`) adhering strictly to `dashboard-design`:
  - `120–150ms ease-out` color, border, shadow, and transform transitions on interactive buttons, pills, segmented controls, and KPI tiles.
  - Tactile active press feedback (`active:scale-[0.98]`) on clickable action buttons (disabled when `disabled` or under `prefers-reduced-motion: reduce`).
  - Smooth hover surface/border elevation on Tracked Repo cards and Compact rows.
  - Smooth state transitions on `Copy` → `Copied`, `Save changes` → `Saved`, and `Sync now` without adding any idle loops on settled screens.

### 3. Custom Delete Repo Confirmation Modal

- Introduce a dedicated confirmation modal inside the Detail Drawer flow (rendered above the drawer at a higher z-index layer, e.g. `z-[60]`):
  - Triggered by clicking `Delete` in `DetailDrawer` instead of calling `adapter.deleteRepo` immediately.
  - Reuses the shared overlay presence animation, backdrop dismiss hook, and reference-counted `useBodyScrollLock`.
  - Displays the Tracked Repo's `owner/name`, a brief factual consequence explanation (removed from FOSS Tracker; if still starred on GitHub, the next Sync Run will re-import it unless excluded via `Exclude`), a `Cancel` button, and a destructive `Delete repo` button showing busy state while deleting.
  - **Layered `Escape` handling:** While the confirmation dialog is open, pressing `Escape` dismisses only the confirmation modal and stops propagation so the underlying `DetailDrawer` remains open with any unsaved form state intact.
  - On confirm success: removes the Tracked Repo in place via `onRepoRemoved`, closes the confirmation dialog, and closes the Detail Drawer while preserving `window.scrollY`.
  - On confirm error: keeps the confirmation dialog open and renders an inline error alert inside it for retry or cancel.

### 4. Unified `FOSS Tracker` / `foss-tracker` Naming & Go Module Rename

- **Display brand (`FOSS Tracker`):**
  - Update Web HTML title, Browser Extension manifest (`FOSS Tracker New Tab`), `GLOSSARY.md` heading, `DESIGN.md` heading and descriptions, `README.md`, Curator Agent Skill, and MCP server instructions string to consistently say **`FOSS Tracker`**.
- **Technical identifiers (`foss-tracker` & `github.com/HungNth/foss-tracker`):**
  - Update `go.mod` module directive to `github.com/HungNth/foss-tracker` and update all internal Go import paths across `cmd/` and `internal/`.
  - Update MCP server implementation name to `foss-tracker`, along with the Settings MCP JSON config snippet, Global/Local agent setup prompts, and `README.md` MCP examples.
  - Update Docker Compose `image` (`foss-tracker:latest`) and `container_name` (`foss-tracker`) while preserving `foss_tracker_data` volume and `./config:/config` mount.
  - Update root `package.json` `"name"` to `"foss-tracker"`, server startup log message to `foss-tracker listening on ...`, and GitHub GraphQL client `User-Agent` to `foss-tracker/1.0`.
  - Keep historical ADR filenames and historical references intact where they describe past architecture decisions.

## Testing Decisions

A good test verifies user-observable behavior at the highest realistic seam without coupling to internal CSS keyframe or timer trivia. We reuse **three existing seams** (zero new test harnesses):

1. **Seam 1 — Go Server & Collector Integration Suite (`go test -race -count=1 ./...`):**
   - *Prior art:* Existing Go server, config sync, MCP client/server, and collector GraphQL test suites.
   - *Behaviors verified:* Clean compilation and passing tests under module `github.com/HungNth/foss-tracker`, embedded MCP server reporting name `"foss-tracker"` over real Streamable HTTP transport, and collector sending `User-Agent: foss-tracker/1.0`.

2. **Seam 2 — Shared UI Integration Suite (Vitest + RTL over `App` + `RuntimeAdapter` & Extension adapter tests):**
   - *Prior art:* Existing `App` integration suite and Extension adapter suite.
   - *Behaviors verified:*
     - Clicking `Delete` inside `DetailDrawer` opens the confirmation dialog showing `owner/name` without calling `adapter.deleteRepo` yet; clicking `Cancel`, clicking its backdrop, or pressing `Escape` closes only the confirmation dialog while keeping `DetailDrawer` open and repo intact.
     - Confirming `Delete repo` calls `adapter.deleteRepo`, removes the repo in place (updating KPI/Group counts without calling `fetchFeed`), and closes both dialogs; a failed delete surfaces an inline error inside the confirmation dialog.
     - Opening and closing `DetailDrawer`, `AddRepoModal`, `GroupManagerModal`, and `SettingsModal` transitions cleanly through overlay presence states, releases scroll lock reliably (including stacked confirm dialog over drawer), and renders `"FOSS Tracker"` / `"foss-tracker"` branding in Login and Settings MCP snippets/prompts.

3. **Seam 3 — Real-Binary Browser E2E & `dashboard-design` Visual QA Suite (Playwright against compiled Go binary + real Chromium):**
   - *Prior art:* Existing real-binary Playwright suite and multi-width QA screenshot pass.
   - *Behaviors verified:*
     - Document title is `FOSS Tracker`, sign-in heading is `FOSS Tracker Sign In`.
     - Opening and closing `DetailDrawer` and `Settings` executes smooth transitions without horizontal layout shift or scroll jumps (and completes cleanly under `prefers-reduced-motion: reduce`).
     - End-to-end Delete Repo confirmation flow cancels cleanly without deleting, then confirms deletion and persists removal across a full page reload.
     - Inspected multi-width QA screenshots (`1440px`, `1280px`, `375px`, Dark & Light, including Delete Repo confirmation modal over open Detail Drawer) verify `dashboard-design` compliance and zero phone overflow.

## Out of Scope

- Renaming the local filesystem git checkout folder (`/home/nth/self-host/github-foss-tracker`) or changing git remotes.
- Adding confirmation popups to `Exclude` (already reversible in Settings) or `Delete group` in `Manage Groups`.
- Adding decorative idle/looping animations, count-up numbers on load, or spring-bounce physics (explicitly disallowed by `dashboard-design`).
- Adding external animation libraries (such as Framer Motion) when native CSS GPU transforms + a tiny presence hook meet all requirements with zero bundle bloat.

## Further Notes

- When shipping the Docker container rename (`github-foss-tracker` → `foss-tracker`), stop/remove the old `github-foss-tracker` container cleanly before starting `foss-tracker` so host port `8080` binds without conflict while preserving `foss_tracker_data` volume and `./config/config.yaml`.
- After the MCP server name changes to `foss-tracker`, users who already added `"github-foss-tracker"` in their personal AI client MCP config can update the server key using the refreshed Settings → MCP Server copy snippet/prompt.
