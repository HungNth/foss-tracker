# 03: Collapsible Detail Drawer Update History & GitHub Jump Link

**Parent spec:** `.scratch/brand-logo-bounded-history/spec.md`

**What to build:** Refine the Update History section inside the Detail Drawer so users immediately see the newest Update's sanitized Markdown release notes expanded while older entries (`#2`–`#5`) stay collapsed by default for fast scanning, with accessible expand/collapse controls whenever an older entry has notes. Add a **"View all on GitHub"** external link in the Update History header pointing to the repository's matching GitHub history view (`/releases`, `/tags`, or `/commits`, respecting any configured branch override for commit tracking).

**Blocked by:** None (can start immediately)

**Status:** done

## Acceptance Criteria

- [x] Inside the Detail Drawer's Update History section, the newest entry (`#1`) renders its sanitized Markdown body or summary expanded by default.
- [x] Older entries (`#2`–`#5`) render collapsed by default showing kind badge, version link/label, pre-release chip (when applicable), relative timestamp with exact local-time tooltip, and optional title.
- [x] Older entries with body or summary content provide an accessible toggle button (`aria-expanded`) to expand and collapse their notes cleanly with calm transitions; older entries without body or summary omit the toggle button.
- [x] Expanded older-entry state resets cleanly whenever the Detail Drawer closes or switches to a different Tracked Repo.
- [x] The Update History section header displays a `"View all on GitHub"` external link (validated HTTPS, opening in a new tab with `rel="noopener noreferrer"`) resolving `/releases`, `/tags`, or `/commits` (with URL-encoded branch override when set) based on the repository's effective update kind / Track Mode.
- [x] Shared UI unit tests verify default expansion of entry `#1`, interactive expand/collapse of older entries, omitted toggles for note-less entries, state reset across repo switches, and correct GitHub URL resolution across release, tag, and commit modes.

## Testing Seam

- Shared UI Component Seam (Vitest + React Testing Library).

## Demo Path

1. Open the Detail Drawer for a Tracked Repo with multiple historical Updates and observe entry `#1` expanded and `#2`–`#5` collapsed.
2. Click an older entry's toggle to expand and collapse its Markdown release notes, then switch to another Tracked Repo and confirm expansion state resets.
3. Click `"View all on GitHub"` in the Update History header and confirm it opens the corresponding GitHub releases, tags, or commits page.
