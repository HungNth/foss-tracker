# 10: Docker Compose packaging, real-binary Playwright E2E, and dashboard-design Visual QA

**Parent specification:** `.scratch/github-foss-tracker/spec.md`

**What to build:** Production-ready self-hosted packaging and end-to-end verification: a multi-stage `Dockerfile` (builds the shared Web UI → builds the static pure-Go binary with `//go:embed` → slim runtime container) and `docker-compose.yml` mounting a persistent `/data` volume for SQLite (documenting `GITHUB_TOKEN`, optional `AUTH_TOKEN`, `CORS_ORIGINS`, `SYNC_INTERVAL`), plus a thin Playwright E2E smoke suite running against the real compiled Go binary wired to a fake GitHub GraphQL server, executing the full `dashboard-design` QA pass across 3 viewport widths, Dark and Light modes, reduced motion, zero-sentence words audit, salience check, and known-totals verification.

**Testing seam:** Real-binary Playwright E2E + `dashboard-design` screenshot QA pass against the compiled Go server + fake GitHub GraphQL server.

**Demo path:** Build the Docker image (or run `docker compose up`), run the Playwright E2E & visual QA suite against the real embedded Go binary, and confirm all E2E assertions and inspected screenshots pass `dashboard-design` QA criteria.

**Blocked by:** 08: Shared UI: Update history detail drawer, inline repo/Group editing, Settings, and Web Auth login

**Status:** done

- [ ] Multi-stage `Dockerfile` builds frontend and static pure-Go binary (CGO disabled) into a minimal runtime image and persists SQLite data under `/data`.
- [ ] `docker-compose.yml` configures the service cleanly with `/data` volume mount and documented environment variables (`GITHUB_TOKEN`, optional `AUTH_TOKEN`, `CORS_ORIGINS`, `SYNC_INTERVAL`, optional seed `config.yaml` mount).
- [ ] Playwright E2E suite boots the real compiled Go binary (with embedded Web UI) against a fake GitHub GraphQL server and verifies login (when `AUTH_TOKEN` set), Sync Run, filtering/search, detail drawer, and Mark as Seen persistence across page reloads.
- [ ] `dashboard-design` QA pass passes on real inspected screenshots across 3 viewport widths (desktop wide, medium, phone), Dark and Light themes, and `prefers-reduced-motion`: every headline and sidebar number matches known totals, sentence count outside tooltips/empty states is zero, and primary attention lands on problem signals (`P1 Unread`, `Error`, `Stale Release Indicator`).
