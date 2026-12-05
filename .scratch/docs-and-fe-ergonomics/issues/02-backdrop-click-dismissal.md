# 02: Backdrop-Click Dismissal for Detail Drawer and Modals

**Parent specification:** `.scratch/docs-and-fe-ergonomics/spec.md`

**What to build:** Allow dashboard users (in both the embedded Web Dashboard and the Manifest V3 Browser Extension) to dismiss the Detail Drawer and all three modals (Add Tracked Repo, Add Group, Settings) by clicking directly on the dimmed backdrop outside the panel, while preventing accidental dismissal when dragging a text selection from inside the panel outward onto the backdrop or dragging from the backdrop inward. Preserve focus restoration, list scroll position, `Esc`, and `X` close button behavior, and document the interaction in the UI design specification.

**Blocked by:** None (can start immediately)

**Status:** done

**Testing seam:** Shared UI integration seam (Vitest + React Testing Library against the full `<App />` component with mock `RuntimeAdapter`).

**Demo path:** Open any Tracked Repo's Detail Drawer, drag-select text inside release notes and release outside (drawer stays open), then click directly on the dimmed backdrop (drawer closes and restores focus); repeat backdrop click dismissal on Add Tracked Repo, New Group, and Settings modals.

## Acceptance Criteria

- [ ] Clicking directly on the dimmed backdrop outside the Detail Drawer closes the drawer and restores focus cleanly.
- [ ] Clicking directly on the dimmed backdrop outside the Add Tracked Repo, Add Group, and Settings modals closes the active modal.
- [ ] Clicking inside any overlay panel does not close it.
- [ ] Starting a pointer press inside the Detail Drawer or a modal and releasing on the dimmed backdrop (e.g., text selection drag) does NOT close the overlay; starting a pointer press on the backdrop and releasing inside the panel also does NOT close the overlay.
- [ ] Existing `Esc` key and `X` button dismissal continue to work unchanged.
- [ ] The shared UI design specification (`DESIGN.md`) is updated to document backdrop dismissal behavior, and behavior-level UI tests cover Detail Drawer and modal backdrop dismissal plus drag-selection safety.
