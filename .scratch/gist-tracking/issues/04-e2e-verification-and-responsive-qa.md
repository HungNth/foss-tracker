# 04: E2E verification, docs and responsive QA

**What to build:** Prove the full gist flow in a real browser against the compiled binary and a fake GitHub, and document it.

**Parent:** [spec](../spec.md)

**Blocked by:** 01, 02, 03

**Status:** ready-for-agent

- [ ] Fake GitHub serves the starred-gists query and the gist and gist commits REST endpoints
- [ ] Playwright covers star sync, manual add, a revision turning Unread, Exclude and Restore, and the Gists view
- [ ] At 375×812 the Gists view, drawer and Add flow show zero horizontal overflow
- [ ] `DESIGN.md`, README and config docs describe the `Gist` badge, Gists view and `gists:` section
- [ ] `go vet ./... && go test -race -count=1 ./...`, `pnpm typecheck`, `pnpm test`, `pnpm build:web && pnpm build:extension` and `pnpm test:e2e` pass
