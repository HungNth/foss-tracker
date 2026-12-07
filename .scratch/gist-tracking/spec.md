# Gist Tracking

Status: ready-for-agent

## Problem Statement

FOSS Tracker only monitors GitHub repositories. Gists the user has starred on GitHub are silently ignored: star synchronization reads only starred repositories, and there is no way to add a gist by hand the way a repo can be added. The user cannot see when a followed gist gets a new revision, cannot group or prioritize gists, and cannot get Telegram alerts for them.

Gists also differ from repositories: they have no Releases, no Tags, no default branch, and no commit messages. Only revisions exist. Treating a gist as a repo would produce broken signals (empty Latest Update, wrong Track Mode choices, meaningless Stale Release Indicator).

## Solution

Introduce the **Tracked Gist**: a gist monitored through the same pipeline, curation, Seen/Unread, Notification Rules, Excluded flow, Web Dashboard, Browser Extension and `/mcp` surface as a Tracked Repo, but whose only Update signal is the gist revision.

- Starred gists sync automatically with the existing star setting, default Group and default Priority.
- Gists can be added manually from the existing Add dialog by pasting a gist URL, `<user>/<id>` or a bare gist ID, and persist in a dedicated `gists:` section of `config.yaml`.
- A gist appears in the normal feed with a `Gist` badge, plus a **Gists** smart view in the Sidebar.
- Its Latest Update is the newest revision (short SHA label, title with added/removed line counts).
- Exclude and Restore work for starred gists and share the Excluded view.

## User Stories

1. As a user with starred gists, I want them tracked automatically after the next Sync Run, so that I do not have to re-add them by hand.
2. As a user, I want a Sync Run that finds no gist changes to cost no per-gist API calls, so that sync stays fast and within the rate limit.
3. As a user, I want to paste `https://gist.github.com/<user>/<id>` into Add, so that I can follow a gist I have not starred.
4. As a user, I want to also paste `<user>/<id>` or a bare gist ID, so that any form I have on hand works.
5. As a user, I want Add to detect gist input automatically, so that I do not choose a type first.
6. As a user, I want invalid or unreachable gist input to give a clear inline error, so that I know what to fix.
7. As a user, I want manually added gists saved in `config.yaml` under `gists:`, so that they survive restarts and sit beside my repos config.
8. As a user, I want to edit Group, Priority and Note on a gist like on a repo, so that my curation is uniform.
9. As a user, I want a `Gist` badge on every gist row, card and drawer, so that I distinguish it from repos at a glance.
10. As a user, I want a **Gists** smart view with a live count in the Sidebar (desktop and mobile), so that I can see only gists.
11. As a user, I want a new gist revision to mark the gist Unread, so that I notice it.
12. As a user, I want the Latest Update label to be the short revision SHA and the title to show `(+added −removed)`, so that I judge the change size without opening GitHub.
13. As a user, I want Update History to list recent revisions, so that I see context inside FOSS Tracker.
14. As a user, I want the drawer to list the gist's files with language, so that I know what it contains.
15. As a user, I want a link from the drawer to the gist on gist.github.com, so that I can read the code.
16. As a user, I want a gist without a description to show its first filename as its name, so that rows are never blank.
17. As a user, I want Track Mode choices hidden for gists, so that I am not offered Release or Tag, which do not exist.
18. As a user, I want the API to reject a non-`commit` Track Mode for a gist, so that no client can create an inconsistent state.
19. As a user, I want no Stale Release Indicator, Default Branch Activity or branch override on gists, so that the UI shows only meaningful signals.
20. As a user, I want to Exclude a starred gist from the drawer, so that it stops syncing without unstarring on GitHub.
21. As a user, I want excluded gists to appear in the Excluded view with the `Gist` badge, so that I can restore them.
22. As a user, I want Restore on a gist to immediately create it and fetch its latest revision, so that it is current at once.
23. As a user, I want Exclude hidden for purely manual gists, matching repo behavior, so that the rules are consistent.
24. As a user, I want a gist I unstar on GitHub to drop out after sync if it was only starred, and to stay if I also added it manually, so that behavior matches repos.
25. As a user, I want the first sync of many starred gists not to flood Telegram, so that the channel stays useful.
26. As a user, I want revisions of already-bootstrapped gists to trigger Notification Rules by Group, Priority, explicit item or All, so that alerts follow my existing setup.
27. As a user, I want the Telegram message to say it is a gist revision, so that it reads correctly.
28. As a user, I want per-item mute and pin on gists, so that I control noise like for repos.
29. As a user, I want a deleted or inaccessible gist to show an error status with the old data kept, so that nothing disappears silently.
30. As a user, I want to Remove a manually added gist, so that I can stop tracking it.
31. As a user, I want a sync near the rate limit to stop cleanly and resume next run, so that I never get blocked or lose progress.
32. As a Browser Extension user, I want gists, the Gists view, Add and Excluded to behave the same as the Web Dashboard, including cached offline feed counts.
33. As an agent using `/mcp`, I want search and get tools to return gists with a `kind` field, so that I can answer questions across repos and gists.
34. As a maintainer, I want the fake GitHub used in E2E to serve gist endpoints, so that tests never call real GitHub.
35. As a mobile user, I want the Gists view and Add flow to fit 375px without horizontal scroll, so that the dashboard stays usable.

## Implementation Decisions

- **Domain model:** a Tracked Gist is a tracked item with `kind = gist`; existing items default to `repo`. Identity is `owner/<gist_id>` stored in the same full-name slot, so every flow keyed by full name (curation, mute, pin, Excluded, Notification Rules, Seen) works unchanged. Glossary term **Tracked Gist** is already recorded; **Excluded Repo** and **Update** definitions already extended.
- **Schema:** add a `kind` column to the tracked items table and a gist-specific payload for file list (name, language) and the last seen `pushedAt`. Per the project rule, no migration or compatibility layer for old data beyond the `kind` default.
- **Update model:** gist Updates use kind `commit`. Label is the first 7 characters of the revision SHA. Title is `Revision <sha7> (+A −D)` using the revision change status. Body and summary stay empty. The URL points to the revision on gist.github.com. Update History keeps the same bounded window as repos.
- **Track Mode:** a gist is always `commit`. The write APIs reject any other mode with a validation error. Release/Tag/auto options, include-prereleases and branch override are not shown or accepted for gists.
- **Fetching, star sync:** a new paginated starred-gists query returns ID, owner, description, files, `pushedAt` and visibility. It runs inside the same Sync Run as starred repos and is governed by the existing star-sync setting, default Group and default Priority. The `exclude_private` setting does not apply to gists.
- **Fetching, revisions:** revision history comes from the REST gist commits endpoint, one call per gist, sequential with the existing retry and backoff behavior. It is called only when the gist's `pushedAt` differs from the stored value or the gist is not yet bootstrapped. Unchanged gists cost zero REST calls.
- **Rate limit:** when remaining quota is low, the Sync Run stops fetching revisions, records `partial_error`, and the remaining gists are handled by the next Sync Run.
- **Manual add:** the existing Add endpoint accepts gist URL, `<user>/<id>` or bare ID, auto-detects the form, resolves the gist through GitHub, and creates a Tracked Gist with origin `custom`. Manual gists persist in a separate `gists:` list in `config.yaml` (gist ID, group, priority, note), loaded and written by the existing live config sync. Private/secret gists work when the token can read them.
- **Origins:** the existing `starred` / `custom` / `custom+starred` semantics apply to gists unchanged, including unstar drop-out, Exclude rejection for pure `custom` (409) and auto-clearing exclusion when a gist is added manually.
- **Exclude and Restore:** the existing exclusion list and Restore endpoint handle gist full names. Restore creates the item with origin `starred`, `bootstrapped = 0` and fetches it immediately. The excluded API response carries `kind` so the view can show the badge.
- **Notifications:** gist revisions on bootstrapped items go through the existing Update notice, Notification Rule matching, mute and dispatch. Message text identifies a gist revision. First-sync and restore bootstrap emit no notices.
- **Error handling:** a gist returning 404 sets `status = "error"` with "Gist not found or deleted", keeps stored data and is never auto-deleted.
- **Feed and stats:** feed items expose `kind` and the gist file list. Stats gain a gist count for the Sidebar. Gists are included in KPIs, Group counts and unread totals like repos.
- **Web and Extension UI (shared package):** `Gist` badge on rows, cards and drawer; Sidebar **Gists** smart view with live `tabular-nums` count on desktop and mobile; drawer variant for gists (description, files with language, revision history, GitHub link; no README, Release, Tag, branch or Track Mode controls); Add dialog hint text mentioning gist URL; Excluded view shows the badge. The Extension adapter and cached feed helpers mirror all state changes. `DESIGN.md` is updated for the badge and Gists view.
- **MCP:** existing search and get tools return gists with a `kind` field; no new tools.
- **Documentation:** README and config documentation describe `gists:` and gist tracking behavior.

## Testing Decisions

A good test verifies observable behavior through existing boundaries (HTTP endpoints, SQLite state, rendered DOM, live browser) and not internal helper signatures. Three existing seams cover the feature:

1. **Backend Integration Seam (HTTP server + temp SQLite + fake GitHub GraphQL and REST):** star sync creating gists; `pushedAt` gate (no REST call when unchanged, one call when changed); manual add by URL, `<user>/<id>` and ID; invalid input; non-`commit` mode rejection; Exclude/Restore for gists; 409 on pure `custom` exclude; 404 gist error status; bootstrap silence; notification notice emission for a later revision; rate-limit partial stop; `config.yaml` `gists:` round trip; MCP `kind`. Prior art: the existing server integration, notification and excluded-restore tests and collector GraphQL tests.
2. **UI Component and Extension Adapter Seam (Vitest + Testing Library + mock/extension adapter):** badge, Gists view and count, gist drawer variant (no Track Mode, files listed), Add dialog accepting gist input, Excluded view badge, Extension cached feed updates. Prior art: the existing UI app tests and extension adapter tests.
3. **End-to-End Browser Seam (Playwright against the compiled binary + fake GitHub):** a starred gist appears after sync, a manual gist is added, a revision bumps Unread, Exclude and Restore a gist, Gists view at 375×812 without horizontal overflow. Prior art: the existing dashboard Playwright suite. The fake GitHub server gains the starred-gists query and the gist REST endpoints.

## Out of Scope

- Rendering gist file contents or diffs in the app.
- Gist comments, forks or stargazer counts as signals.
- Release or Tag-like semantics for gists, or user-selectable gist Track Mode.
- Auto-removal of deleted gists.
- New MCP tools, new settings, or a separate gist table or sync flow.
- Backward-compatibility layers or migrations beyond the `kind` default.

## Further Notes

- Facts verified in the codebase: current star sync reads only starred repositories; no gist handling exists anywhere.
- GitHub GraphQL exposes starred gists with `pushedAt` but no revision history, which is why the REST commits call is required and why `pushedAt` gates it.
- Ship flow follows `AGENTS.md`: tickets next via `/to-tickets`, then delivery approval.
</Content>
