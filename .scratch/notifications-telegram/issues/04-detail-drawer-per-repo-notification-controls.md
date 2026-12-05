# 04: DetailDrawer Per-Repo Notification Controls (Matched Channels, Mute & Pin)

**Parent spec:** `.scratch/notifications-telegram/spec.md`

**What to build:** Integrate a compact, calm **Notifications** section into the repository Detail Drawer (shared by Web Dashboard and Browser Extension) right below `Note`, allowing users during triage to see which Notification Channels currently match the selected Tracked Repo, mute notifications for that repo, or pin/unpin additional specific channels in the same single `Save changes` flow without losing scroll position or triggering a full-feed reload.

**Blocked by:** 02 (Sync-Driven Routing, Async Instant/Digest Dispatch & Per-Repo Mute/Pin API), 03 (Dashboard Notifications Workspace (List and Detail) & Header Health Indicator)

**Status:** done

## Acceptance Criteria

- [x] When no Notification Channels are configured, the Detail Drawer displays a concise muted line with a `Configure notifications` action that opens the `Notifications` workspace directly.
- [x] When Notification Channels exist, the Detail Drawer displays read-only chips for all enabled channels currently matching the Tracked Repo (dynamically reflecting rule matches and pins, or clearly showing `Muted` / `No channels match`).
- [x] Users can toggle `Mute notifications` for the selected Tracked Repo and pin or unpin explicit Notification Channels within the Detail Drawer edit form; saving submits `notifications_muted` and `notification_channel_ids` via `PATCH /api/repos/{id}` alongside other edits and reconciles state in place without scroll jump or full-feed dim.
- [x] Switching repositories or closing/reopening the Detail Drawer cleanly resets local notification form state to match the active repository.
- [x] Shared UI tests (Vitest + React Testing Library) cover the empty-channel CTA, matched-channel display, `Mute notifications` toggle, explicit channel pinning/unpinning via `patchRepo`, and typechecks/builds pass cleanly.

## Testing Seam

- Shared UI Component Seam (Vitest + React Testing Library + `RuntimeAdapter` test double).

## Demo Path

1. Open a Tracked Repo's Detail Drawer before creating any channels and click `Configure notifications` to jump straight to channel setup.
2. Reopen the Detail Drawer after creating channels to see matched channel chips, toggle `Mute notifications` or pin a dedicated Telegram channel, click `Save changes`, and confirm the chips and saved state update cleanly in place.
