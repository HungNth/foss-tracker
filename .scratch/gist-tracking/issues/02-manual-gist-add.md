# 02: Manual gist add

**What to build:** The existing Add dialog accepts a gist URL, `<user>/<id>` or a bare gist ID, detects it automatically and creates a Tracked Gist with origin `custom`. Manual gists persist in a `gists:` section of `config.yaml` and the user can edit Group, Priority and Note, and Remove them.

**Parent:** [spec](../spec.md)

**Blocked by:** 01

**Status:** ready-for-agent

- [ ] Add accepts `https://gist.github.com/<user>/<id>`, `<user>/<id>` and bare IDs; invalid or unreachable input shows a clear inline error
- [ ] The new gist is fetched immediately and shows its Latest Update; secret gists work when the token can read them
- [ ] Manual gists are written to and loaded from `gists:` in `config.yaml` through the live config sync, separate from `repos:`
- [ ] Group, Priority and Note edit and Remove work for gists; a manual add of an excluded starred gist clears its exclusion
- [ ] Behavior is identical in the Web Dashboard and Browser Extension, including cached feed updates
- [ ] Backend, UI and Extension tests cover input forms, errors, persistence and removal
