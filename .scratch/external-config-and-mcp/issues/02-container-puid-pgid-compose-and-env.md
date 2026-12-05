# 02: Container PUID/PGID Packaging, Complete .env.example & Compose Alignment

**Parent specification:** `.scratch/external-config-and-mcp/spec.md`

**What to build:** Update the Docker packaging, Compose manifest, starter environment template, and starter YAML example comments so `config/config.yaml` is mounted cleanly by default for direct host editing without container access or permission errors. Mount the `./config` directory read-write at `/config` with `CONFIG_PATH` enabled, drop root privileges cleanly via `su-exec` to configurable `PUID`/`PGID` (default `1000:1000`) after harmonizing `/data` and `/config` ownership on startup so existing persistent `/data` volumes upgrade smoothly, and document every Docker Compose runtime variable (`HOST_PORT`, `PUID`, `PGID`, `GITHUB_TOKEN`, `AUTH_TOKEN`, `CORS_ORIGINS`, `CONFIG_PATH`, `DB_PATH`, `LISTEN_ADDR`) in the starter environment template while removing `SYNC_INTERVAL` and `CONFIG_SEED_PATH`.

**Blocked by:** 01: Live 2-Way External config.yaml & Full Reconciliation

**Status:** done

**Testing seam:** Docker Compose manifest validation, automated environment-variable parity test between Compose and `.env.example`, and container build + non-root `PUID`/`PGID` boot smoke test.

**Demo path:** Validate Compose config (`docker compose config --quiet`), verify `.env.example` covers every environment variable used in Compose, build the image, and run a container with `PUID`/`PGID` and a temp `/config` bind mount confirming `/api/health` responds and created `config.yaml` is owned by `PUID:PGID`.

## Acceptance Criteria

- [ ] Docker Compose mounts `./config:/config` read-write (replacing the old commented single-file `:ro` mount), exposes configurable `HOST_PORT`, `PUID`, `PGID`, `GITHUB_TOKEN`, `AUTH_TOKEN`, `CORS_ORIGINS`, `CONFIG_PATH` (default `/config/config.yaml`), `DB_PATH` (default `/data/foss-tracker.db`), and `LISTEN_ADDR` (default `:8080`), and removes `SYNC_INTERVAL` and `CONFIG_SEED_PATH`.
- [ ] `.env.example` documents every runtime environment variable referenced by Docker Compose with defaults and clear descriptions matching the Compose template.
- [ ] Starter YAML example header comments are updated to describe default live `./config:/config` 2-way mounting instead of one-shot `CONFIG_SEED_PATH` seeding.
- [ ] The runtime container includes `su-exec` and a startup entrypoint that ensures `/data` and `/config` ownership matches `PUID:PGID` (default `1000:1000`)—allowing seamless upgrades of existing volumes and host-editable `config/config.yaml` creation without `sudo`—and executes the server binary as that non-root user.
- [ ] `docker compose config --quiet`, an automated test checking Compose/`.env.example` variable parity, and a container build/startup test with `PUID`/`PGID` all pass.
