# 03: Direct GitHub Repository External Link Icon on Tracked Repo Items

**Parent specification:** `.scratch/docs-and-fe-ergonomics/spec.md`

**What to build:** Add an always-visible external link icon immediately beside each Tracked Repo's `owner/name` in both Cards and Compact views of the shared UI so users can open the repository's GitHub homepage directly in a new tab without opening the Detail Drawer first. Keep `owner/name` opening the Detail Drawer and the Latest Update label opening the release/tag/commit URL, enforce `https://`-only URL sanitization, isolate clicks so the Detail Drawer is never triggered, and update the UI design specification.

**Blocked by:** None (can start immediately)

**Status:** done

**Testing seam:** Shared UI integration seam (Vitest + React Testing Library against the full `<App />` component with mock `RuntimeAdapter`).

**Demo path:** View Tracked Repos in both Cards and Compact modes (desktop and narrow phone width), verify the external link icon is always visible beside `owner/name`, click it to confirm it targets the repository's GitHub homepage in a new tab without opening the Detail Drawer, and verify clicking `owner/name` still opens the Detail Drawer.

## Acceptance Criteria

- [ ] In both Cards mode and Compact mode, each Tracked Repo with a valid `https://` repository URL displays an always-visible external link icon immediately beside `owner/name` (calm muted tone highlighting on hover/focus, usable on touch/mobile without hover).
- [ ] The icon link targets the repository's GitHub homepage (`html_url`) with `target="_blank"`, `rel="noopener noreferrer"`, a tooltip, and a descriptive accessible label naming the repository.
- [ ] Clicking the external link icon does not open the Detail Drawer; clicking `owner/name` continues to open the Detail Drawer; clicking the Latest Update label continues to open the update URL in a new tab.
- [ ] If a Tracked Repo's repository URL is missing or not a valid `https://` URL, the external link icon is omitted rather than rendered as an unsafe link.
- [ ] The shared UI design specification (`DESIGN.md`) is updated to reflect the direct repository link action in Cards and Compact layouts, and behavior-level UI tests verify Cards mode, Compact mode, non-drawer click isolation, and unsafe URL omission.
