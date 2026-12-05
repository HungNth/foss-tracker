# 01: Compact Mode Row Index & Active Selection Highlight

**What to build:** Add a quiet, right-aligned `tabular-nums` (`1..N`) sequence column at the start of every row in Compact view mode so users can count and keep their place while triaging long lists, along with a soft active selection highlight on the row or card whose Detail Drawer is open.

**Blocked by:** None (can start immediately)

**Status:** done

- [x] Compact mode renders a 1-based (`1..N`), right-aligned, `tabular-nums` sequence number at the start of each row before the Unread dot.
- [x] Sequence numbers dynamically renumber (`1..N`) whenever filters or sort order change, and are omitted in Cards view mode.
- [x] Sequence column uses adaptive minimum width (`2ch`, `3ch`, `4ch` for 10 to 10,000+ Tracked Repos) so `owner/name` aligns vertically with zero horizontal overflow on `375px` phones.
- [x] Opening the Detail Drawer applies a soft `dashboard-design` selection highlight (`bg-accent/[.06] ring-1 ring-inset ring-accent/20`) on the active row (Compact) or card (Cards), clearing cleanly when closed.
- [x] Shared UI integration tests verify sequence numbering, renumbering, Cards omission, and selection highlight lifecycle.
