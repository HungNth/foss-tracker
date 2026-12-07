# 03: Gist Exclude, Restore and notifications

**What to build:** Starred gists can be excluded and restored like repos, and new gist revisions trigger Notification Rules. `/mcp` search and get tools return gists with a `kind` field.

**Parent:** [spec](../spec.md)

**Blocked by:** 01

**Status:** ready-for-agent

- [ ] Exclude on a starred or `custom+starred` gist removes it from tracking; Exclude on a pure `custom` gist returns 409 and is hidden in the drawer
- [ ] The Excluded view lists gists with the `Gist` badge; Restore creates the gist with origin `starred`, `bootstrapped = 0` and fetches it immediately, without a spam notice
- [ ] A gist that is unstarred on GitHub drops out after sync when it is only starred and stays when also added manually
- [ ] A new revision of a bootstrapped gist emits an Update notice that matches Notification Rules by Group, Priority, explicit item or All, honors mute and pin, and the Telegram text says it is a gist revision
- [ ] `/mcp` search and get responses include `kind` for gists; no new tools
- [ ] Backend, UI and Extension tests cover Exclude, Restore, drop-out, notification emission and MCP output
