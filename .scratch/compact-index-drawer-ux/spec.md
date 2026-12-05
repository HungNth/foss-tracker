# Compact Mode Row Index, Scroll-Preserving Detail Drawer Save & Overlay Scroll Lock

Status: done

## Problem Statement

Users triaging and curating dozens or hundreds of Tracked Repos in the shared dashboard UI (Web Dashboard and Manifest V3 New Tab Browser Extension) run into three recurring friction points:

- **Hard to track position in Compact mode:** Dense Compact rows display status, Priority, and repository name without a leading row index, making it difficult to count items at a glance or remember how far down a long filtered list the user has progressed.
- **Saving edits reloads the list and jumps back to the top:** Clicking `Save changes` in the Detail Drawer triggers a full feed reload that dims the entire list and replaces the feed snapshot. When an edit changes Priority or Group—or when closing the drawer returns focus to a reordered item without scroll protection—the viewport jumps back to the top of the page, forcing the user to scroll all the way back down to resume reviewing and editing. In addition, `Save changes` gives no clear confirmation feedback when the drawer stays open.
- **Accidental background scrolling while the Detail Drawer is open:** Scrolling inside or around the open Detail Drawer (especially via mouse wheel or trackpad overscroll at the drawer's top/bottom edges) scrolls the underlying page behind the drawer, causing users to lose their place in the repository list.

## Solution

Refine the shared UI (`@foss-tracker/ui`, serving both the Web Dashboard and Browser Extension) and its design specification following the `dashboard-design` methodology:

- **Tabular row index & active selection cue in Compact mode:** Add a quiet, right-aligned `tabular-nums` (`1..N`) sequence column at the start of every Compact row reflecting the current filtered and sorted display order, with adaptive column width so repository names stay vertically aligned from 10 to 10,000+ Tracked Repos and zero horizontal overflow on phones (`375px`). Highlight the active row or card with a soft accent tint while its Detail Drawer is open.
- **In-place Detail Drawer mutations with strict scroll preservation:** Update the Tracked Repo directly inside client feed state using the authoritative server response and recompute derived KPI and Group counts locally—eliminating the full-list `stale` dim flicker and suppressing the background-sync `"New feed snapshot available"` banner for user-initiated actions. Preserve `window.scrollY` across saves and list reorders, restore focus with `preventScroll` on drawer close, and keep the Detail Drawer open with a calm transient `Saved` checkmark state (~1.5s).
- **Shared background scroll lock for overlays:** Introduce a single reference-counted scroll-lock mechanism with scrollbar-width layout compensation and `overscroll-behavior: contain` applied uniformly to the Detail Drawer and all modals (`AddRepoModal`, `GroupManagerModal`, `SettingsModal`) so scrolling stays confined to the active overlay and the underlying page stays anchored in place.

## User Stories

### Compact Mode Row Index & Selection Orientation

1. As a user browsing Tracked Repos in Compact mode, I want a 1-based sequence number (`1, 2, 3…`) at the start of each row before the Unread dot and Priority badge, so that I can immediately tell how many repositories I have reviewed and remember my position in the list.
2. As a user filtering Tracked Repos by Group, Priority, Update kind, timeframe, Unread state, or search query in Compact mode, I want the row sequence numbers to recalculate cleanly from `1..N` for the currently visible list, so that the index always matches the active view count.
3. As a user switching sort order between `Priority` and `Recent` in Compact mode, I want row numbers to reflect the current display order, so that top-to-bottom scanning remains sequential.
4. As a user managing hundreds or thousands of starred Tracked Repos in Compact mode, I want the sequence number column to use `tabular-nums`, right alignment, and a consistent minimum width based on the visible count's digit length, so that every `owner/name` aligns along a straight vertical column without jitter.
5. As a user viewing Tracked Repos on a narrow phone screen (`375px`) in Compact mode, I want the row number column to stay compact and prevent any horizontal page overflow, so that mobile scanning remains clean.
6. As a user viewing Tracked Repos in Cards mode, I want card layouts to remain free of sequence numbers, so that card density and visual hierarchy stay uncluttered.
7. As a user opening the Detail Drawer for a Tracked Repo in either Compact or Cards mode, I want the currently open row or card to display a subtle tinted selection highlight, so that I can still see which repository I am editing and spot it instantly when closing the drawer.

### Scroll-Preserving Detail Drawer Save & In-Place Updates

8. As a user scrolled deep into a long repository list who opens the Detail Drawer and clicks `Save changes`, I want the edited Tracked Repo to update in place without dimming the whole list or triggering a disruptive full-page reload feel, so that editing stays fast and calm.
9. As a user editing a Tracked Repo's note, update command, branch override, Track Mode, or pre-release setting and clicking `Save changes`, I want the page's vertical scroll position (`window.scrollY`) to stay unchanged both during save and after closing the Detail Drawer, so that I never have to scroll back down to resume work.
10. As a user editing a Tracked Repo's Priority (for example upgrading `P3` to `P1`) while sorted by Priority, I want saving and subsequently closing the Detail Drawer to keep my current scroll position instead of jumping up to the repository's new top-of-list location, so that I can continue triaging remaining items seamlessly.
11. As a user viewing a single Group (such as `GitHub Stars`) who reassigns a Tracked Repo to another Group and clicks `Save changes`, I want the list and sidebar Group counts to update immediately in place while keeping my current scroll position steady, so that the next repository in that Group is right where I left off.
12. As a user who clicks `Save changes` in the Detail Drawer, I want the Detail Drawer to remain open and show a brief `Saved` checkmark confirmation right on the save action (~1.5s), so that I know my edit persisted and can continue reading Update History or make another adjustment without reopening the drawer.
13. As a user whose `Save changes` request fails (for example due to a network or validation error), I want the Detail Drawer to stay open with my unsaved inputs preserved and display an inline error alert without falsely displaying `Saved`, so that I can correct and retry safely.
14. As a user performing other in-drawer mutations (`Mark seen`, `Refresh`, `Switch to commit`, `Exclude`, `Delete`), I want those actions to update the list and KPI/Group counts cleanly without triggering scroll jumps or showing a spurious `"New feed snapshot available"` banner.
15. As a Browser Extension user editing a Tracked Repo in the Detail Drawer, I want the cached local feed snapshot to reflect my edit immediately as well, so that opening a fresh browser tab never flashes stale metadata before the next background refresh.
16. As a keyboard user closing the Detail Drawer with `Escape` or the close button, I want focus to return cleanly without forcing the browser viewport to scroll to a moved element, so that keyboard accessibility and scroll stability work together.

### Overlay Background Scroll Lock

17. As a user reading long Update History or release notes inside the Detail Drawer, I want mouse-wheel, trackpad, and touch scrolling to stay locked inside the Detail Drawer and never scroll the background repository list—even when overscrolling past the top or bottom of the drawer.
18. As a user accidentally scrolling with the mouse pointer resting on the dimmed backdrop behind the Detail Drawer, I want the background page to remain completely stationary, so that my list position is never disturbed.
19. As a user opening and closing the Detail Drawer on desktop browsers with classic (non-overlay) scrollbars, I want the background content behind the dimmed backdrop not to shift horizontally when the scrollbar hides and returns, so that the transition feels stable and polished.
20. As a user opening `AddRepoModal`, `GroupManagerModal`, or `SettingsModal`, I want the same background scroll lock and overscroll containment applied consistently, so that every overlay behaves predictably across the application.
21. As a user switching quickly between overlays or closing an overlay via `Escape`, close button, or backdrop click, I want background scrolling to unlock reliably every time without leaking a stuck locked state.

### Visual Polish & Design System Alignment

22. As a maintainer and user reviewing the dashboard in both Dark and Light themes across desktop (`1440px`), laptop (`1280px`), and phone (`375px`) widths, I want the updated Compact row layout, active selection highlight, and Detail Drawer interaction to satisfy `dashboard-design` standards (tabular numerals, quiet hierarchy, non-colour cues, zero sentence bloat, zero horizontal overflow) and be documented in `DESIGN.md`.

## Implementation Decisions

### 1. Compact Row Sequence Column & Selection Highlight

- **Shared UI list module (`RepoList`):**
  - Add an optional `selectedRepoId?: number | null` prop so the list knows which Tracked Repo currently has an open Detail Drawer.
  - In `Compact` view mode only, prepend a right-aligned sequence cell (`1..N`, computed from `index + 1` of the filtered/sorted `repos` slice) before the `Unread` indicator dot.
  - Style the sequence cell quietly with `tabular-nums`, muted ink, `12px` typography, `shrink-0`, `select-none`, and `aria-hidden="true"` so screen readers announce the repository cleanly without reading transient index prefixes as part of the repo name.
  - Scale the minimum width cleanly to the visible dataset's digit count (at least `2ch` up to 99 items, `3ch` for 100–999, `4ch` for 1,000+) so vertical alignment holds across small and multi-thousand-repo collections while remaining narrow enough on `375px` viewports to guarantee zero horizontal overflow.
  - Apply the `dashboard-design` active selection surface (`bg-accent/[.06] ring-1 ring-inset ring-accent/20`) to the row (in Compact mode) or card (in Cards mode) whose `id === selectedRepoId`, keeping unselected rows/cards calm and ensuring high-attention (`P1` + `Unread`) cards remain visually distinct.

### 2. In-Place Feed Reconciliation, Scroll Preservation & Drawer Feedback

- **Pure feed-stats derivation utility (shared UI utilities):**
  - Extract a deterministic helper that updates or removes a single Tracked Repo inside an existing `FeedResponse` and recomputes derived `stats` (`total_repos`, `visible_repos`, `archived_hidden`, `unread_total`, `p1_total`, `p1_unread`, `stale_releases`, `errors`, `by_kind`) and per-Group `total_count` / `unread_count` consistently with server feed calculation rules (including archived-star visibility).
- **Root dashboard coordinator (`App`):**
  - Replace full `loadFeed()` callbacks on Detail Drawer mutations with targeted in-place handlers:
    - **Repo updated (`Save changes`, `Mark seen`, `Refresh`, `Switch to commit`):** Accept the authoritative updated `TrackedRepo` returned by the adapter, apply it in place to `feed` (bypassing `stale` dimming and bypassing the `hoverListRef` `queuedFeed` deferral), and update `selectedRepo` to match the fresh record.
    - **Repo removed (`Exclude`, `Delete`):** Remove the Tracked Repo by `id` from `feed` in place and close the drawer without triggering a full reload.
  - **Scroll preservation guard:** Before applying an in-place feed mutation, capture `window.scrollY`. After React commits the DOM update (via layout/animation-frame restoration when `scrollY` changed unexpectedly due to row removal, priority re-sorting, or browser scroll anchoring), restore `window.scrollY` clamped to the document's current maximum scroll offset.
  - **Safe focus restoration on drawer close:** When closing the Detail Drawer, call `focus({ preventScroll: true })` on the saved trigger element only if it is still connected to the DOM (`isConnected`) and remains within or near the current viewport—preventing the browser from scrolling up to a reordered Priority row on close.
  - **Keep `hoverListRef` scoped to background refreshes:** Reset or ignore `hoverListRef` during user-initiated actions so saving or marking seen never mounts the `"New feed snapshot available"` banner.
- **Detail Drawer interaction & feedback (`DetailDrawer`):**
  - Update `DetailDrawer`'s update callback contract so `handleSave`, `handleSwitchToCommit`, `handleRefresh`, and `Mark seen` pass the returned `TrackedRepo` directly to the parent coordinator (`onRepoUpdated(updated)`), while `handleExclude` and `handleDelete` notify `onRepoRemoved(repo.id)`.
  - Keep the Detail Drawer open after `Save changes` succeeds and show a transient `Saved` state with a checkmark icon (`~1500ms`, cleaned up properly on unmount, repo switch, or subsequent field edit).
  - Keep `form` dirty/edited inputs untouched if a save fails and clear any stale `Saved` state whenever the user edits any input or triggers another save.
- **Browser Extension local cache consistency (`extensionAdapter`):**
  - Extend `patchRepo`, `deleteRepo`, and `excludeRepo` in the Extension adapter to also update the cached `FeedResponse` snapshot in local extension storage upon success so freshly opened New Tabs reflect recent edits immediately without waiting for the next alarm refresh.

### 3. Shared Reference-Counted Overlay Scroll Lock

- **Shared UI scroll-lock hook (`useBodyScrollLock`):**
  - Maintain a module-level active-lock counter and saved original inline styles (`overflow`, `paddingRight`) for `document.documentElement` / `document.body`.
  - When the counter transitions `0 → 1`:
    - Measure scrollbar width (`Math.max(0, window.innerWidth - document.documentElement.clientWidth)`).
    - Apply `overflow: hidden` on the scrolling root without resetting `window.scrollY`.
    - Add compensating `paddingRight` if scrollbar width `> 0` so layout behind the overlay never jumps horizontally.
  - When the counter transitions `1 → 0` (on overlay close or unmount): restore the exact prior inline `overflow` and `paddingRight` values.
  - Invoke this hook from `DetailDrawer`, `AddRepoModal`, `GroupManagerModal`, and `SettingsModal`.
- **Overscroll containment:**
  - Add `overscroll-contain` on the scrollable body containers of `DetailDrawer` and modals, and `overscroll-none` on the fixed backdrop wrapper, so wheel/touch scrolling past drawer edges never propagates to the underlying page.

### 4. Documentation & Domain Model Alignment

- Update `DESIGN.md` to document Compact mode's sequence column, active row/card selection highlight, Detail Drawer's in-place save with transient `Saved` feedback, scroll preservation, and shared overlay background scroll lock.
- Keep `GLOSSARY.md` and `docs/adr/` unchanged; no new domain entities or architectural trade-offs beyond existing UI design decisions are introduced.

## Testing Decisions

A good test verifies user-observable behavior at the highest realistic seam without coupling to internal React state variables or CSS implementation trivia. We reuse **two existing seams** (zero new test harnesses):

1. **Seam 1 — Shared UI Integration Suite (Vitest + React Testing Library over `App` + `RuntimeAdapter`):**
   - *Prior art:* Existing `App` integration test suite validating Known Totals, filtering, Compact/Cards switching, Detail Drawer inline editing, backdrop dismiss, and Settings MCP flows.
   - *Modules covered:* `App`, `RepoList`, `DetailDrawer`, `Modals`, shared feed-stats helper, and `useBodyScrollLock` hook, plus Extension adapter unit tests for local cache sync on `patchRepo`/`deleteRepo`/`excludeRepo`.
   - *Behaviors verified:*
     - Compact mode displays 1-based sequence numbers (`1..N`) that dynamically renumber under filters and sort changes; Cards mode omits sequence numbers.
     - Opening the Detail Drawer marks the corresponding row/card with an active selection indicator and clears it on close.
     - Clicking `Save changes` updates the Tracked Repo, KPI counts, and Sidebar Group counts in place without calling `fetchFeed`, without dimming the list (`stale`), without mounting `"New feed snapshot available"` even after list hover, keeps the Detail Drawer open, and displays transient `Saved` feedback (or inline error without `Saved` on failure).
     - Closing the Detail Drawer restores focus with `{ preventScroll: true }`.
     - Mounting/unmounting `DetailDrawer` and modals locks and cleanly restores document scroll styles (including overlapping/sequential overlay lifecycles).

2. **Seam 2 — Real-Binary Browser E2E & `dashboard-design` Visual QA Suite (Playwright against compiled Go binary + real Chromium):**
   - *Prior art:* Existing real-binary Playwright suite serving the deterministic fixture and capturing multi-width screenshots.
   - *Behaviors verified in real browser layout & scroll physics:*
     - Scrolling down a multi-repo Compact list, opening a lower row's Detail Drawer, editing Priority/Group/Note, clicking `Save changes`, and closing the drawer keeps `window.scrollY` preserved (never jumping back to `0`).
     - Wheel scrolling over the dimmed backdrop and overscrolling inside the open Detail Drawer does not move background `window.scrollY`, while the Detail Drawer's internal scroll area scrolls smoothly.
     - Multi-width visual QA pass (`1440px`, `1280px`, `375px`, Dark & Light themes) confirms vertical alignment of Compact row numbers, zero horizontal overflow (`scrollWidth === innerWidth`), clear selection highlight, and clean `dashboard-design` compliance on inspected screenshots.

## Out of Scope

- Drag-and-drop manual reordering or persistent user-defined custom ordering of Tracked Repos.
- Adding sequence numbers to Cards view mode.
- Virtual scrolling / windowed list rendering (not needed for the current interaction fix; can be evaluated separately if rendering thousands of DOM rows becomes a bottleneck).
- Broad redesign of Header, KPI Strip, Sidebar, FeedToolbar, or Cards outside the targeted selection cue and `dashboard-design` polish described above.
- New Go backend endpoints or SQLite schema changes (existing `PATCH /api/repos/:id`, `POST /api/repos/:id/seen`, `POST /api/repos/:id/refresh`, `POST /api/repos/:id/exclude`, and `DELETE /api/repos/:id` already return all required data).

## Further Notes

- Both the embedded Web Dashboard and the Manifest V3 Browser Extension consume the shared UI package, so all Compact index, scroll-preservation, and overlay scroll-lock improvements ship identically to both targets.
- When implementing the Extension adapter cache sync, keep optimistic/post-success cache updates lightweight and non-blocking so offline error messaging remains unchanged.
