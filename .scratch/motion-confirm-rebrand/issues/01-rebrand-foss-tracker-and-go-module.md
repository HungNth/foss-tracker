# 01: Unified FOSS Tracker Branding, foss-tracker Identifiers & github.com/HungNth/foss-tracker Go Module

**What to build:** Standardize every user-facing title and document across Web UI, Browser Extension, documentation, and Agent Skill to `FOSS Tracker`, and unify all technical identifiers (`go.mod` module path `github.com/HungNth/foss-tracker`, Docker image/container `foss-tracker`, MCP server name `foss-tracker`, root package name, server startup log, and outbound GitHub API `User-Agent`) with zero compatibility shims.

**Blocked by:** None (can start immediately)

**Status:** done

- [x] Web HTML title, header, sign-in screen, Browser Extension manifest (`FOSS Tracker New Tab`), `GLOSSARY`, `DESIGN`, `README`, Curator Agent Skill, and MCP instructions consistently display `FOSS Tracker`.
- [x] Go module path is updated to `github.com/HungNth/foss-tracker` across module declaration and all internal Go imports, and builds cleanly.
- [x] Embedded MCP server identity, Settings MCP JSON snippet, Settings Global/Local agent setup prompts, and `README` MCP examples consistently use `foss-tracker`.
- [x] Docker Compose uses `foss-tracker:latest` and container name `foss-tracker` while preserving the `foss_tracker_data` volume and `./config` mount; root package name, startup log, and GraphQL `User-Agent` use `foss-tracker`.
- [x] Go test suite (`go test -race -count=1 ./...`), TypeScript checks, and Shared UI & Extension unit tests pass cleanly.
