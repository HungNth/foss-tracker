# 01: Starter YAML Config, Compose Alignment & Project README

**Parent specification:** `.scratch/docs-and-fe-ergonomics/spec.md`

**What to build:** Provide a complete onboarding and self-hosting deployment package: a validated starter YAML configuration example inside the config directory covering schedule interval, GitHub Stars defaults, Excluded Repos, ordered Groups, and custom Tracked Repos (all Track Modes, pre-releases, branch override, update command, notes); aligned Docker Compose mount/seed comments, Git ignore rule for the personal config file, and an expanded starter environment template documenting optional runtime variables; and a concise English README covering overview, architecture, Deployment commands (first run, rebuild & restart, logs/health, YAML seeding, and Manifest V3 Browser Extension build/load), environment variables, local dev/test commands, and links to canonical project documentation.

**Blocked by:** None (can start immediately)

**Status:** done

**Testing seam:** Backend HTTP + SQLite config import integration seam (importing the checked-in starter YAML example through `POST /api/config/import` into a real SQLite database) plus Docker Compose configuration validation.

**Demo path:** Copy the starter environment template and starter YAML example, validate Compose configuration, run the Go integration test confirming clean YAML import into SQLite, and review the README Deployment section for copy-paste first-run and rebuild commands.

## Acceptance Criteria

- [ ] A starter YAML example exists in the config directory using the single `.yaml` convention and demonstrates `schedule_hours`, `stars` (`enabled`, `default_group`, `default_priority`, `exclude_private`, `exclude_repos`), ordered `groups`, and custom `repos` across `auto`, `release`, `tag`, and `commit` Track Modes with optional `include_prereleases`, `branch`, `update_cmd`, and `note` fields.
- [ ] Docker Compose commented seed mount and `CONFIG_SEED_PATH` align to the exact config directory `.yaml` path, the un-exampled personal config path is ignored by Git, and the starter environment template documents both the required GitHub token and optional variables (`AUTH_TOKEN`, `SYNC_INTERVAL`, `CORS_ORIGINS`, `CONFIG_SEED_PATH`).
- [ ] A top-level English `README.md` introduces the project and architecture, provides a dedicated **Deployment** section with copy-paste commands for initial startup, rebuild/restart (`docker compose up -d --build`), logs/health checks, optional YAML seeding, and building/loading the Manifest V3 Browser Extension, includes an environment variable reference, and links to the project glossary, ADRs, and UI design specification.
- [ ] An automated integration test imports the checked-in starter YAML example through `POST /api/config/import` into SQLite and verifies the resulting Groups, Settings, Excluded Repos, and custom Tracked Repos match expectations.
