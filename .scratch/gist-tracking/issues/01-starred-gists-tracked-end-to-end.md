# 01: Starred gists tracked end to end

**What to build:** Starred gists appear as Tracked Gists after a Sync Run. The Latest Update is the newest revision, the feed shows a `Gist` badge, and the Sidebar has a **Gists** smart view with a live count (desktop and mobile). The drawer shows the description, files with language, revision history and a gist.github.com link, with no Track Mode, Stale indicator, branch or README controls. Web and Extension behave the same.

**Parent:** [spec](../spec.md)

**Blocked by:** None (can start immediately)

**Status:** done

- [x] Sync creates a Tracked Gist for each starred gist under the default Group and Priority; `stars_enabled` governs it and `exclude_private` does not
- [x] Revision history is fetched through REST only when `pushedAt` changed or the gist is not bootstrapped; unchanged gists cost zero REST calls
- [x] Latest Update label is the 7-character revision SHA and the title is `Revision <sha7> (+A −D)`; a new revision marks the gist Unread
- [x] First sync and newly discovered gists are bootstrapped silently (no notices)
- [x] A 404 gist gets `status = error` with the old data kept; low rate limit ends the run as `partial_error` and resumes next run
- [x] A gist with no description is named by its first filename
- [x] Write APIs reject any Track Mode other than `commit` for gists; UI hides Track Mode, prerelease, branch and Stale controls
- [x] Feed, stats and Group/KPI counts include gists with `kind`; Sidebar **Gists** view and count work on desktop and mobile, in Web and Extension (including cached feed)
- [x] Backend integration, UI component and Extension adapter tests cover the above; `go vet`, `go test -race`, `pnpm typecheck` and `pnpm test` pass
