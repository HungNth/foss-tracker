import { chromium } from "@playwright/test";
import { execSync, spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT_DIR = path.join(REPO_ROOT, "docs", "screenshots");
const TEMP_BIN = path.join(os.tmpdir(), `foss-tracker-shots-${process.pid}`);
const AUTH_SECRET = "demo-showcase-token";

const MANUAL_GIST_ID = "a1b2c3d4e5f60718293a4b5c6d7e8f90";
const STARRED_GIST_ID = "0f1e2d3c4b5a69788796a5b4c3d2e1f0";

function hoursAgo(h) {
  return new Date(Date.now() - h * 3600 * 1000).toISOString();
}

function daysAgo(d) {
  return new Date(Date.now() - d * 24 * 3600 * 1000).toISOString();
}

function buildStarredReposData() {
  const entries = [
    ["cli/cli", "GitHub official command line tool", "Go", 39800, "v2.69.0", 9],
    ["neovim/neovim", "Vim-fork focused on extensibility and usability", "Vim Script", 88400, "v0.11.0", 10],
    ["sharkdp/bat", "A cat(1) clone with wings", "Rust", 52100, "v0.25.0", 11],
    ["BurntSushi/ripgrep", "Recursively search directories for a regex pattern", "Rust", 51800, "14.1.1", 12],
    ["eza-community/eza", "A modern replacement for ls", "Rust", 15200, "v0.21.0", 12],
    ["ajeetdsouza/zoxide", "A smarter cd command", "Rust", 25600, "v0.9.7", 13],
    ["starship/starship", "The minimal, blazing-fast, customizable prompt", "Rust", 48200, "v1.22.1", 14],
    ["AtuinShell/atuin", "Magical shell history", "Rust", 24300, "v18.4.0", 14],
    ["yazi-rs/yazi", "Blazing fast terminal file manager written in Rust", "Rust", 23100, "v25.4.8", 15],
    ["nushell/nushell", "A new type of shell", "Rust", 34900, "0.103.0", 15],
    ["derailed/k9s", "Kubernetes CLI to manage clusters in style", "Go", 29100, "v0.40.10", 16],
    ["jesseduffield/lazygit", "Simple terminal UI for git commands", "Go", 58700, "v0.48.0", 17],
    ["traefik/traefik", "The cloud native application proxy", "Go", 53900, "v3.3.5", 17],
    ["go-gitea/gitea", "Git with a cup of tea — painless self-hosted Git service", "Go", 47800, "v1.23.6", 18],
    ["usememos/memos", "An open-source, lightweight note-taking solution", "Go", 38900, "v0.24.2", 18],
    ["louislam/uptime-kuma", "A fancy self-hosted monitoring tool", "JavaScript", 67400, "1.23.16", 19],
    ["ntfy-sh/ntfy", "Send push notifications to your phone or desktop via PUT/POST", "Go", 22900, "v2.12.0", 20],
    ["dani-garcia/vaultwarden", "Unofficial Bitwarden compatible server written in Rust", "Rust", 43500, "1.33.2", 20],
    ["paperless-ngx/paperless-ngx", "Community-supported document management system", "Python", 26800, "v2.15.2", 21],
    ["ActualBudget/actual", "A local-first personal finance app", "TypeScript", 18400, "v25.4.0", 22],
    ["glanceapp/glance", "A self-hosted dashboard that puts all your feeds in one place", "Go", 22700, "v0.7.10", 22],
    ["beszel-sh/beszel", "Lightweight server monitoring hub with historical data", "Go", 10400, "v0.10.2", 23],
    ["pocketbase/pocketbase", "Open source realtime backend in 1 file", "Go", 45900, "v0.26.4", 24],
    ["meilisearch/meilisearch", "A lightning-fast search engine API", "Rust", 50200, "v1.13.3", 24],
    ["valkey-io/valkey", "Flexible distributed key-value database", "C", 20900, "8.1.0", 25],
    ["tailscale/tailscale", "The easiest, most secure way to use WireGuard and 2FA", "Go", 22100, "v1.82.0", 26],
    ["syncthing/syncthing", "Open source continuous file synchronization", "Go", 68900, "v1.29.4", 26],
    ["restic/restic", "Fast, secure, efficient backup program", "Go", 28100, "v0.18.0", 27],
    ["kopia/kopia", "Cross-platform backup tool for Windows, macOS & Linux", "Go", 8900, "v0.19.0", 28],
    ["FiloSottile/mkcert", "A simple zero-config tool to make locally trusted certificates", "Go", 52800, "v1.4.4", 28],
    ["FiloSottile/age", "A simple, modern and secure encryption tool", "Go", 18600, "v1.2.1", 29],
    ["charmbracelet/gum", "A tool for glamorous shell scripts", "Go", 20200, "v0.16.0", 29],
    ["charmbracelet/glow", "Render markdown on the CLI, with pizzazz", "Go", 17400, "v2.1.0", 30],
    ["typst/typst", "A new markup-based typesetting system", "Rust", 39400, "v0.13.1", 31],
    ["vitejs/vite", "Next generation frontend tooling", "TypeScript", 72300, "v6.2.4", 31],
    ["microsoft/playwright", "Web testing and automation framework", "TypeScript", 71500, "v1.51.1", 32],
    ["tailwindlabs/tailwindcss", "A utility-first CSS framework for rapid UI development", "TypeScript", 86900, "v4.1.3", 33],
    ["drizzle-team/drizzle-orm", "Headless TypeScript ORM with maximum type safety", "TypeScript", 27500, "0.41.0", 34],
    ["TanStack/query", "Powerful asynchronous state management for TS/JS", "TypeScript", 44600, "v5.71.1", 35],
    ["pydantic/pydantic", "Data validation using Python type hints", "Python", 23200, "v2.11.2", 36],
    ["fastapi/fastapi", "High performance Python web framework", "Python", 83400, "0.115.12", 37],
    ["astral-sh/ruff", "An extremely fast Python linter and code formatter", "Rust", 37800, "0.11.4", 38],
    ["yt-dlp/yt-dlp", "A feature-rich command-line audio/video downloader", "Python", 107200, "2025.03.31", 39],
    ["helix-editor/helix", "A post-modern modal text editor", "Rust", 36500, "25.01.1", 40],
    ["zed-industries/zed", "Code at the speed of thought — high-performance editor", "Rust", 57400, "v0.180.4", 41],
  ];

  return entries.map(([nameWithOwner, description, language, stargazerCount, tagName, ageDays]) => ({
    nameWithOwner,
    description,
    url: `https://github.com/${nameWithOwner}`,
    stargazerCount,
    isArchived: false,
    isPrivate: false,
    primaryLanguage: { name: language },
    releases: {
      nodes: [
        {
          tagName,
          name: `${nameWithOwner.split("/")[1]} ${tagName}`,
          description: `Maintenance release ${tagName} with bug fixes and stability improvements.`,
          url: `https://github.com/${nameWithOwner}/releases/tag/${tagName}`,
          isDraft: false,
          isPrerelease: false,
          publishedAt: daysAgo(ageDays),
          createdAt: daysAgo(ageDays),
        },
      ],
    },
  }));
}

async function pickFreePort() {
  return await new Promise((resolve) => {
    const s = http.createServer();
    s.listen(0, "127.0.0.1", () => {
      const p = s.address().port;
      s.close(() => resolve(p));
    });
  });
}

async function run() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "foss-tracker-shots-data-"));

  console.log("Building web bundle and server binary...");
  execSync("pnpm build:web", { cwd: REPO_ROOT, stdio: "inherit" });
  execSync(`go build -o ${TEMP_BIN} ./cmd/server`, {
    cwd: REPO_ROOT,
    env: { ...process.env, CGO_ENABLED: "0" },
    stdio: "inherit",
  });

  let breakDeprecatedCli = false;
  let failTelegram401 = false;

  const repoNodes = {
    "Devolutions/UniGetUI": {
      nameWithOwner: "Devolutions/UniGetUI",
      description: "Graphical interface for Windows CLI package managers",
      url: "https://github.com/Devolutions/UniGetUI",
      stargazerCount: 16800,
      isArchived: false,
      isPrivate: false,
      primaryLanguage: { name: "C#" },
      repositoryTopics: {
        nodes: [{ topic: { name: "winget" } }, { topic: { name: "package-manager" } }, { topic: { name: "windows" } }],
      },
      releases: {
        nodes: [
          {
            tagName: "v3.3.5",
            name: "UniGetUI 3.3.5",
            description: "Previous minor patch release.",
            url: "https://github.com/Devolutions/UniGetUI/releases/tag/v3.3.5",
            isDraft: false,
            isPrerelease: false,
            publishedAt: daysAgo(9),
            createdAt: daysAgo(9),
          },
          {
            tagName: "v3.3.4",
            name: "UniGetUI 3.3.4",
            description: "Improved Scoop bucket refresh speed and tray notifications.",
            url: "https://github.com/Devolutions/UniGetUI/releases/tag/v3.3.4",
            isDraft: false,
            isPrerelease: false,
            publishedAt: daysAgo(21),
            createdAt: daysAgo(21),
          },
        ],
      },
    },
    "jdx/mise": {
      nameWithOwner: "jdx/mise",
      description: "Dev tools, env vars, task runner across languages",
      url: "https://github.com/jdx/mise",
      stargazerCount: 16200,
      isArchived: false,
      isPrivate: false,
      primaryLanguage: { name: "Rust" },
      repositoryTopics: {
        nodes: [{ topic: { name: "cli" } }, { topic: { name: "task-runner" } }, { topic: { name: "version-manager" } }],
      },
      releases: {
        nodes: [
          {
            tagName: "v2026.11.4",
            name: "mise 2026.11.4",
            description:
              "Added parallel tool backend resolution, faster shims refresh, and improved Monorepo task wildcards.",
            url: "https://github.com/jdx/mise/releases/tag/v2026.11.4",
            isDraft: false,
            isPrerelease: false,
            publishedAt: hoursAgo(5),
            createdAt: hoursAgo(5),
          },
        ],
      },
    },
    "oven-sh/bun": {
      nameWithOwner: "oven-sh/bun",
      description: "Incredibly fast JavaScript runtime, bundler, test runner, and package manager",
      url: "https://github.com/oven-sh/bun",
      stargazerCount: 78500,
      isArchived: false,
      isPrivate: false,
      primaryLanguage: { name: "Zig" },
      repositoryTopics: {
        nodes: [{ topic: { name: "runtime" } }, { topic: { name: "javascript" } }, { topic: { name: "bundler" } }],
      },
      releases: {
        nodes: [
          {
            tagName: "bun-v1.3.4",
            name: "Bun v1.3.4",
            description:
              "Faster Node compatibility layer, SQLite WAL improvements, and zero-copy WebSocket frame parsing.",
            url: "https://github.com/oven-sh/bun/releases/tag/bun-v1.3.4",
            isDraft: false,
            isPrerelease: false,
            publishedAt: hoursAgo(7),
            createdAt: hoursAgo(7),
          },
        ],
      },
    },
    "astral-sh/uv": {
      nameWithOwner: "astral-sh/uv",
      description: "An extremely fast Python package and project manager, written in Rust",
      url: "https://github.com/astral-sh/uv",
      stargazerCount: 52400,
      isArchived: false,
      isPrivate: false,
      primaryLanguage: { name: "Rust" },
      releases: {
        nodes: [
          {
            tagName: "0.8.2",
            name: "uv 0.8.2",
            description: "Workspace lockfile refinements and improved PEP 723 inline script metadata handling.",
            url: "https://github.com/astral-sh/uv/releases/tag/0.8.2",
            isDraft: false,
            isPrerelease: false,
            publishedAt: daysAgo(9),
            createdAt: daysAgo(9),
          },
        ],
      },
    },
    "caddyserver/caddy": {
      nameWithOwner: "caddyserver/caddy",
      description: "Fast and extensible multi-platform HTTP/1-2-3 web server with automatic HTTPS",
      url: "https://github.com/caddyserver/caddy",
      stargazerCount: 64200,
      isArchived: false,
      isPrivate: false,
      primaryLanguage: { name: "Go" },
      releases: {
        nodes: [
          {
            tagName: "v2.10.1",
            name: "Caddy v2.10.1",
            description: "Automated ACME renewal backoff tuning and HTTP/3 ALPN strictness improvements.",
            url: "https://github.com/caddyserver/caddy/releases/tag/v2.10.1",
            isDraft: false,
            isPrerelease: false,
            publishedAt: daysAgo(11),
            createdAt: daysAgo(11),
          },
        ],
      },
    },
    "immich-app/immich": {
      nameWithOwner: "immich-app/immich",
      description: "High performance self-hosted photo and video management solution",
      url: "https://github.com/immich-app/immich",
      stargazerCount: 65100,
      isArchived: false,
      isPrivate: false,
      primaryLanguage: { name: "TypeScript" },
      releases: {
        nodes: [
          {
            tagName: "v1.132.0",
            name: "v1.132.0",
            description: "Streaming album exports, hardware transcoding presets, and faster timeline scrubbing.",
            url: "https://github.com/immich-app/immich/releases/tag/v1.132.0",
            isDraft: false,
            isPrerelease: false,
            publishedAt: hoursAgo(6),
            createdAt: hoursAgo(6),
          },
        ],
      },
    },
    "ollama/ollama": {
      nameWithOwner: "ollama/ollama",
      description: "Get up and running with open-weight language models locally",
      url: "https://github.com/ollama/ollama",
      stargazerCount: 141200,
      isArchived: false,
      isPrivate: false,
      primaryLanguage: { name: "Go" },
      releases: {
        nodes: [
          {
            tagName: "v0.9.0-rc2",
            name: "Ollama v0.9.0-rc2",
            description: "Pre-release candidate with structured tool-calling stream support and lower VRAM overhead.",
            url: "https://github.com/ollama/ollama/releases/tag/v0.9.0-rc2",
            isDraft: false,
            isPrerelease: true,
            publishedAt: hoursAgo(9),
            createdAt: hoursAgo(9),
          },
        ],
      },
    },
    "modelcontextprotocol/servers": {
      nameWithOwner: "modelcontextprotocol/servers",
      description: "Model Context Protocol reference server implementations",
      url: "https://github.com/modelcontextprotocol/servers",
      stargazerCount: 44900,
      isArchived: false,
      isPrivate: false,
      primaryLanguage: { name: "TypeScript" },
      defaultBranchRef: {
        name: "main",
        target: {
          abbreviatedOid: "8e4c2a1",
          messageHeadline: "feat(filesystem): support bounded UTF-8 slice reads",
          committedDate: hoursAgo(2),
          commitUrl: "https://github.com/modelcontextprotocol/servers/commit/8e4c2a1",
        },
      },
    },
    "junegunn/fzf": {
      nameWithOwner: "junegunn/fzf",
      description: "A command-line fuzzy finder",
      url: "https://github.com/junegunn/fzf",
      stargazerCount: 70200,
      isArchived: false,
      isPrivate: false,
      primaryLanguage: { name: "Go" },
      refs: {
        nodes: [
          {
            name: "v0.60.0",
            target: {
              abbreviatedOid: "3f2a9c1",
              messageHeadline: "Tag v0.60.0",
              committedDate: daysAgo(58),
              commitUrl: "https://github.com/junegunn/fzf/commit/3f2a9c1",
            },
          },
        ],
      },
      defaultBranchRef: {
        name: "master",
        target: {
          abbreviatedOid: "d4a91b2",
          messageHeadline: "feat: add multi-line preview wrap indicator",
          committedDate: daysAgo(2),
          commitUrl: "https://github.com/junegunn/fzf/commit/d4a91b2",
        },
      },
    },
    "archive-org/deprecated-cli": {
      nameWithOwner: "archive-org/deprecated-cli",
      description: "Legacy metadata CLI preserved cleanly on last snapshot",
      url: "https://github.com/archive-org/deprecated-cli",
      stargazerCount: 410,
      isArchived: false,
      isPrivate: false,
      primaryLanguage: { name: "Go" },
      releases: {
        nodes: [
          {
            tagName: "v1.8.0",
            name: "v1.8.0",
            description: "Last reachable release snapshot before repository relocation.",
            url: "https://github.com/archive-org/deprecated-cli/releases/tag/v1.8.0",
            isDraft: false,
            isPrerelease: false,
            publishedAt: daysAgo(19),
            createdAt: daysAgo(19),
          },
        ],
      },
    },
    "legacy-tools/dotfile-sync": {
      nameWithOwner: "legacy-tools/dotfile-sync",
      description: "Archived dotfile symlink utility kept visible for custom tracking",
      url: "https://github.com/legacy-tools/dotfile-sync",
      stargazerCount: 1290,
      isArchived: true,
      isPrivate: false,
      primaryLanguage: { name: "Rust" },
      releases: {
        nodes: [
          {
            tagName: "v2.1.0",
            name: "Final v2.1.0",
            description: "Final maintenance release before archiving.",
            url: "https://github.com/legacy-tools/dotfile-sync/releases/tag/v2.1.0",
            isDraft: false,
            isPrerelease: false,
            publishedAt: daysAgo(180),
            createdAt: daysAgo(180),
          },
        ],
      },
    },
    // Three starred repos that will be excluded after Sync 1 for Excluded Repos showcase
    "nightly-builds/ci-mirror": {
      nameWithOwner: "nightly-builds/ci-mirror",
      description: "Automated nightly mirror generated from CI",
      url: "https://github.com/nightly-builds/ci-mirror",
      stargazerCount: 84,
      isArchived: false,
      isPrivate: false,
      primaryLanguage: { name: "Shell" },
      releases: {
        nodes: [
          {
            tagName: "nightly-20261206",
            name: "Nightly 2026-12-06",
            description: "Automated nightly snapshot.",
            url: "https://github.com/nightly-builds/ci-mirror/releases/tag/nightly-20261206",
            isDraft: false,
            isPrerelease: false,
            publishedAt: daysAgo(12),
            createdAt: daysAgo(12),
          },
        ],
      },
    },
    "demo-sandbox/benchmark-fork": {
      nameWithOwner: "demo-sandbox/benchmark-fork",
      description: "Temporary benchmark fork kept starred for reference",
      url: "https://github.com/demo-sandbox/benchmark-fork",
      stargazerCount: 41,
      isArchived: false,
      isPrivate: false,
      primaryLanguage: { name: "Go" },
      releases: { nodes: [] },
    },
    "automation-bots/sync-status": {
      nameWithOwner: "automation-bots/sync-status",
      description: "Automated health check commit ledger",
      url: "https://github.com/automation-bots/sync-status",
      stargazerCount: 19,
      isArchived: false,
      isPrivate: false,
      primaryLanguage: { name: "Python" },
      releases: { nodes: [] },
    },
  };

  const extraStarNodes = buildStarredReposData();
  for (const node of extraStarNodes) {
    repoNodes[node.nameWithOwner] = node;
  }

  const fakeGists = {
    [MANUAL_GIST_ID]: {
      owner: "octocat",
      id: MANUAL_GIST_ID,
      description: "Nginx reverse-proxy hardening snippet",
      pushedAt: hoursAgo(3),
      files: [
        { name: "nginx-proxy.conf", language: "Nginx" },
        { name: "security-headers.conf", language: "Nginx" },
      ],
      commits: [
        { version: "e91a4b2111111111111111111111111111111111", committedAt: hoursAgo(3), additions: 14, deletions: 3 },
        { version: "b42c190222222222222222222222222222222222", committedAt: daysAgo(12), additions: 28, deletions: 6 },
      ],
    },
    [STARRED_GIST_ID]: {
      owner: "devops-kit",
      id: STARRED_GIST_ID,
      description: "Docker Compose healthcheck templates",
      pushedAt: daysAgo(12),
      files: [
        { name: "healthcheck.yml", language: "YAML" },
        { name: "README.md", language: "Markdown" },
      ],
      commits: [
        { version: "7f82a10333333333333333333333333333333333", committedAt: daysAgo(12), additions: 19, deletions: 2 },
      ],
    },
  };

  const starredRepoNames = [
    "Devolutions/UniGetUI",
    "jdx/mise",
    "oven-sh/bun",
    "astral-sh/uv",
    "immich-app/immich",
    "ollama/ollama",
    "nightly-builds/ci-mirror",
    "demo-sandbox/benchmark-fork",
    "automation-bots/sync-status",
    ...extraStarNodes.map((n) => n.nameWithOwner),
  ];

  const fakeGhServer = http.createServer((req, res) => {
    const reqUrl = req.url ?? "";
    if (req.method === "GET" && reqUrl.startsWith("/gists/starred")) {
      res.writeHead(200, { "Content-Type": "application/json" });
      const g = fakeGists[STARRED_GIST_ID];
      res.end(JSON.stringify([{ id: g.id, public: true, owner: { login: g.owner } }]));
      return;
    }

    const restMatch = req.method === "GET" ? /^\/gists\/([^/?]+)(\/commits)?/.exec(reqUrl) : null;
    if (restMatch) {
      const gist = fakeGists[restMatch[1]];
      res.writeHead(gist ? 200 : 404, { "Content-Type": "application/json" });
      if (!gist) {
        res.end(JSON.stringify({ message: "Not Found" }));
      } else if (restMatch[2]) {
        res.end(
          JSON.stringify(
            gist.commits.map((c) => ({
              version: c.version,
              committed_at: c.committedAt,
              change_status: { additions: c.additions, deletions: c.deletions, total: c.additions + c.deletions },
            }))
          )
        );
      } else {
        res.end(JSON.stringify({ id: gist.id, owner: { login: gist.owner } }));
      }
      return;
    }

    let raw = "";
    req.on("data", (chunk) => {
      raw += chunk;
    });
    req.on("end", () => {
      const parsed = JSON.parse(raw || "{}");
      const q = parsed.query ?? "";
      const data = {};
      const errors = [];

      if (q.includes("StarredRepos")) {
        data.viewer = {
          starredRepositories: {
            pageInfo: { hasNextPage: false, endCursor: "" },
            nodes: starredRepoNames.map((nameWithOwner) => ({ nameWithOwner, isPrivate: false })),
          },
        };
      } else if (q.includes("BatchGists")) {
        const re = /(g\d+):\s*user\(login:\s*"([^"]+)"\)\s*\{\s*gist\(name:\s*"([^"]+)"\)/g;
        let m;
        while ((m = re.exec(q)) !== null) {
          const [, alias, , id] = m;
          const g = fakeGists[id];
          data[alias] = {
            gist: g
              ? {
                  name: g.id,
                  description: g.description,
                  pushedAt: g.pushedAt,
                  isPublic: true,
                  owner: { login: g.owner },
                  files: g.files.map((f) => ({ name: f.name, language: f.language ? { name: f.language } : null })),
                }
              : null,
          };
        }
      } else if (q.includes("BatchRepos")) {
        const re = /(r\d+):\s*repository\(owner:\s*"([^"]+)",\s*name:\s*"([^"]+)"\)/g;
        let m;
        while ((m = re.exec(q)) !== null) {
          const [, alias, owner, name] = m;
          const full = `${owner}/${name}`;
          if (breakDeprecatedCli && full === "archive-org/deprecated-cli") {
            data[alias] = null;
            errors.push({ message: "404 Not Found", path: [alias] });
          } else {
            data[alias] = repoNodes[full] ?? null;
          }
        }
      }

      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ data, errors }));
    });
  });

  await new Promise((resolve) => fakeGhServer.listen(0, "127.0.0.1", resolve));
  const ghPort = fakeGhServer.address().port;

  let tgMsgCount = 0;
  const fakeTgServer = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => {
      raw += c;
    });
    req.on("end", () => {
      tgMsgCount++;
      if (failTelegram401) {
        res.writeHead(401, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: false, error_code: 401, description: "Unauthorized" }));
      } else {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: true, result: { message_id: tgMsgCount } }));
      }
    });
  });
  await new Promise((resolve) => fakeTgServer.listen(0, "127.0.0.1", resolve));
  const tgPort = fakeTgServer.address().port;

  const seedPath = path.join(tempDir, "config.yaml");
  fs.writeFileSync(
    seedPath,
    `schedule_hours: 3
stars:
  enabled: true
  default_group: stars
  default_priority: 3
  exclude_private: true
groups:
  - id: core
    name: Core Apps
    order: 1
    color: "#ef4444"
  - id: dev
    name: Dev & CLI
    order: 2
    color: "#3b82f6"
  - id: ai
    name: AI & Agents
    order: 3
    color: "#8b5cf6"
  - id: infra
    name: Self-Hosted
    order: 4
    color: "#10b981"
  - id: stars
    name: GitHub Stars
    order: 99
    color: "#6b7280"
repos:
  - repo: Devolutions/UniGetUI
    group: core
    priority: 1
    update_cmd: "winget upgrade MartiCliment.UniGetUI"
  - repo: jdx/mise
    group: dev
    priority: 1
    update_cmd: "mise self-update"
  - repo: oven-sh/bun
    group: dev
    priority: 1
    update_cmd: "bun upgrade"
  - repo: astral-sh/uv
    group: dev
    priority: 1
    update_cmd: "uv self update"
  - repo: caddyserver/caddy
    group: infra
    priority: 1
    update_cmd: "docker compose pull caddy"
  - repo: immich-app/immich
    group: infra
    priority: 2
    update_cmd: "docker compose pull && docker compose up -d"
  - repo: ollama/ollama
    group: ai
    priority: 2
    include_prereleases: true
  - repo: modelcontextprotocol/servers
    group: ai
    priority: 2
    track_mode: commit
    note: "Tracks reference MCP servers on main"
  - repo: junegunn/fzf
    group: dev
    priority: 2
  - repo: archive-org/deprecated-cli
    group: core
    priority: 2
  - repo: legacy-tools/dotfile-sync
    group: dev
    priority: 3
gists:
  - gist: octocat/${MANUAL_GIST_ID}
    group: infra
    priority: 2
    note: "Production reverse-proxy baseline headers"
`
  );

  const apiPort = await pickFreePort();
  const baseUrl = `http://127.0.0.1:${apiPort}`;
  const apiProc = spawn(TEMP_BIN, [], {
    env: {
      ...process.env,
      DB_PATH: path.join(tempDir, "showcase.db"),
      LISTEN_ADDR: `127.0.0.1:${apiPort}`,
      AUTH_TOKEN: AUTH_SECRET,
      GITHUB_TOKEN: "demo-gh-token",
      GITHUB_GRAPHQL_URL: `http://127.0.0.1:${ghPort}`,
      TELEGRAM_API_BASE_URL: `http://127.0.0.1:${tgPort}`,
      NOTIFY_PACE_MS: "10",
      CONFIG_PATH: seedPath,
    },
    stdio: "inherit",
  });

  const apiHeaders = {
    Authorization: `Bearer ${AUTH_SECRET}`,
    "Content-Type": "application/json",
  };

  async function api(method, pathname, body) {
    const resp = await fetch(`${baseUrl}${pathname}`, {
      method,
      headers: apiHeaders,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!resp.ok) {
      throw new Error(`${method} ${pathname} failed: ${resp.status} ${await resp.text()}`);
    }
    const ct = resp.headers.get("content-type") ?? "";
    return ct.includes("application/json") ? await resp.json() : await resp.text();
  }

  let browser;
  try {
    // Wait until Go server health endpoint responds
    for (let i = 0; i < 50; i++) {
      try {
        const res = await fetch(`${baseUrl}/api/health`);
        if (res.ok) break;
      } catch {
        // retry
      }
      await new Promise((r) => setTimeout(r, 120));
    }

    // 1. Initial sync to populate repos, gists, and star list
    await api("POST", "/api/sync");

    // 2. Create primary Telegram notification channel before Sync 2 so UniGetUI release records a real sent delivery
    const ch1Config = {
      bot_token: "7123456:SHOWCASE_DEMO_BOT_TOKEN_1",
      chat_id: "-100238914021",
      message_thread_id: 42,
      silent: false,
      disable_link_preview: false,
    };
    const ch1 = await api("POST", "/api/notifications/channels", {
      name: "P1 Ops Alerts",
      provider: "telegram",
      enabled: true,
      delivery_mode: "instant",
      scope_mode: "filtered",
      rule_groups: ["core", "infra"],
      rule_priorities: [1],
      rule_repo_ids: [],
      config: ch1Config,
    });
    await api("POST", "/api/notifications/test", {
      channel_id: ch1.id,
      name: "P1 Ops Alerts",
      provider: "telegram",
      config: ch1Config,
    });

    // Create paused digest channel
    await api("POST", "/api/notifications/channels", {
      name: "Daily AI Digest",
      provider: "telegram",
      enabled: false,
      delivery_mode: "digest",
      scope_mode: "filtered",
      rule_groups: ["ai"],
      rule_priorities: [1, 2],
      rule_repo_ids: [],
      config: {
        bot_token: "7987654:SHOWCASE_DEMO_BOT_TOKEN_2",
        chat_id: "@foss_ai_digest",
        message_thread_id: null,
        silent: true,
        disable_link_preview: true,
      },
    });

    // 3. Push UniGetUI v3.3.6 release + mark archive-org/deprecated-cli broken, then Sync 2
    repoNodes["Devolutions/UniGetUI"].releases.nodes.unshift({
      tagName: "v3.3.6",
      name: "UniGetUI 3.3.6",
      description:
        "## Highlights\n\n- Faster **WinGet** source indexing and lower idle memory usage.\n- Added per-package checksum verification indicator in update queue.\n- Refined tray notification batching on Windows 11.\n\nSee [Release Notes](https://github.com/Devolutions/UniGetUI/releases/tag/v3.3.6) for full checksums.",
      url: "https://github.com/Devolutions/UniGetUI/releases/tag/v3.3.6",
      isDraft: false,
      isPrerelease: false,
      publishedAt: hoursAgo(3),
      createdAt: hoursAgo(3),
    });
    breakDeprecatedCli = true;
    await api("POST", "/api/sync");

    // 4. Add a third channel that records a real 401 failure so Failed pill + Header dot render cleanly
    const ch3Config = {
      bot_token: "7444333:SHOWCASE_EXPIRED_TOKEN_3",
      chat_id: "-100998877665",
      message_thread_id: null,
      silent: false,
      disable_link_preview: false,
    };
    const ch3 = await api("POST", "/api/notifications/channels", {
      name: "Backup Alerts Bot",
      provider: "telegram",
      enabled: true,
      delivery_mode: "instant",
      scope_mode: "filtered",
      rule_groups: ["infra"],
      rule_priorities: [1],
      rule_repo_ids: [],
      config: ch3Config,
    });
    failTelegram401 = true;
    await api("POST", "/api/notifications/test", {
      channel_id: ch3.id,
      name: "Backup Alerts Bot",
      provider: "telegram",
      config: ch3Config,
    }).catch(() => undefined);

    // 5. Exclude 3 noisy starred repos with meaningful reasons
    const excludeReasons = new Map([
      ["nightly-builds/ci-mirror", "Hourly CI build artifacts — tracking upstream release repo instead"],
      ["demo-sandbox/benchmark-fork", "Temporary fork kept starred only for benchmark reference"],
      ["automation-bots/sync-status", "Automated status commit bot with high update frequency"],
    ]);
    const feedAll = await api("GET", "/api/feed?page_size=300&archived=all");
    for (const r of feedAll.repos) {
      const reason = excludeReasons.get(r.full_name);
      if (reason) {
        await api("POST", `/api/repos/${r.id}/exclude`, { reason });
      }
    }

    // Also ensure curated Gist revision is Unread and make sure initial P1 unread count is crisp (3 unread P1 + 2 unread P2)
    console.log("Launching Playwright Chromium at 2x HiDPI...");
    browser = await chromium.launch();

    // --- Shot 12: Login Screen (unauthenticated 1440x900 @ 2x) ---
    {
      const loginCtx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
      const loginPage = await loginCtx.newPage();
      await loginPage.goto(baseUrl);
      await loginPage.getByText("FOSS Tracker Sign In").waitFor();
      await loginPage.evaluate(() => document.fonts.ready);
      await loginPage.waitForTimeout(250);
      await loginPage.screenshot({ path: path.join(OUT_DIR, "12-login-screen.png") });
      await loginCtx.close();
    }

    // --- Desktop Authenticated Session (1440x900 @ 2x) ---
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
    const page = await ctx.newPage();
    await page.goto(baseUrl);
    await page.getByPlaceholder("Enter AUTH_TOKEN").fill(AUTH_SECRET);
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.getByRole("region", { name: "Key metrics" }).waitFor();
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(350);

    // Shot 01: Dashboard Cards Dark
    await page.screenshot({ path: path.join(OUT_DIR, "01-dashboard-cards-dark.png") });

    // Shot 02: Dashboard Cards Light (exact same state)
    await page.getByRole("button", { name: "Light theme" }).click();
    await page.waitForTimeout(280);
    await page.screenshot({ path: path.join(OUT_DIR, "02-dashboard-cards-light.png") });

    // Switch back to Dark for #03-#10
    await page.getByRole("button", { name: "Dark theme" }).click();
    await page.waitForTimeout(250);

    // Shot 03: Dashboard Compact Dark (Per page: 50, Page 2 so rows AND PaginationBar fit together cleanly)
    await page.getByRole("button", { name: "Compact" }).click();
    await page.getByTestId("pagination-summary").waitFor();
    await page.getByLabel("Items per page").selectOption("50");
    await page.getByRole("button", { name: "Page 2" }).click();
    await page.getByTestId("pagination-summary").waitFor();
    await page.waitForTimeout(300);
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(150);
    await page.screenshot({ path: path.join(OUT_DIR, "03-dashboard-compact-dark.png") });

    // Restore Page 1 + Cards mode before Detail Drawer & other shots
    await page.getByRole("button", { name: "Page 1" }).click();
    await page.getByRole("button", { name: "Cards" }).click();
    await page.waitForTimeout(300);

    // Shot 04: Detail Drawer (Devolutions/UniGetUI)
    const uniCard = page.locator('[data-testid^="repo-card-"]').filter({ hasText: "Devolutions/UniGetUI" });
    await uniCard.getByRole("button", { name: "Details" }).click();
    const uniDrawer = page.getByRole("dialog", { name: "Devolutions/UniGetUI details" });
    await uniDrawer.waitFor();
    await page.waitForTimeout(380);
    await page.screenshot({ path: path.join(OUT_DIR, "04-detail-drawer.png") });
    await uniDrawer.getByRole("button", { name: "Close drawer" }).click();
    await uniDrawer.waitFor({ state: "hidden" });

    // Shot 05: Tracked Gists view + Gist Detail Drawer open
    const sidebar = page.getByRole("complementary", { name: "Feed navigation" });
    await sidebar.getByRole("button", { name: /Gists/i }).click();
    const gistCard = page.locator('[data-testid^="repo-card-"]').filter({ hasText: "Nginx reverse-proxy hardening snippet" });
    await gistCard.waitFor();
    await gistCard.getByRole("button", { name: "Details" }).click();
    const gistDrawer = page.getByRole("dialog", { name: /details$/i });
    await gistDrawer.waitFor();
    await page.waitForTimeout(380);
    await page.screenshot({ path: path.join(OUT_DIR, "05-tracked-gists.png") });
    await gistDrawer.getByRole("button", { name: "Close drawer" }).click();
    await gistDrawer.waitFor({ state: "hidden" });
    await sidebar.getByRole("button", { name: /^All/i }).click();
    await page.waitForTimeout(250);

    // Shot 06: Notifications Modal (multi-channel Telegram + rule builder + deliveries)
    await page.getByRole("button", { name: "Notifications" }).click();
    const notifDialog = page.getByRole("dialog", { name: "Notifications" });
    await notifDialog.waitFor();
    await notifDialog.getByRole("button", { name: /P1 Ops Alerts/i }).click();
    await page.waitForTimeout(350);
    await page.screenshot({ path: path.join(OUT_DIR, "06-notifications-channels.png") });
    await notifDialog.getByRole("button", { name: "Close" }).click();
    await notifDialog.waitFor({ state: "hidden" });

    // Shot 07: Settings Modal centered on MCP Server (AI Agents)
    await page.getByRole("button", { name: "Settings" }).click();
    const settingsDialog = page.getByRole("dialog", { name: "Settings" });
    await settingsDialog.waitFor();
    await page.waitForTimeout(320);
    await settingsDialog.getByLabel("MCP client configuration JSON").scrollIntoViewIfNeeded();
    await page.waitForTimeout(220);
    await page.screenshot({ path: path.join(OUT_DIR, "07-settings-mcp.png") });
    await settingsDialog.getByRole("button", { name: "Close" }).click();
    await settingsDialog.waitFor({ state: "hidden" });

    // Shot 08: Add Repo / Gist Modal pre-filled realistically
    await page.getByRole("button", { name: "Add repo" }).click();
    const addDialog = page.getByRole("dialog", { name: "Add Tracked Repo" });
    await addDialog.waitFor();
    await addDialog.getByLabel(/Repository/i).fill("https://github.com/neovim/neovim");
    await addDialog.getByLabel("Group").selectOption("dev");
    await addDialog.getByLabel("Priority").selectOption("1");
    await addDialog.getByLabel("Update command").fill("brew upgrade neovim");
    await addDialog.getByLabel("Note").fill("Track stable terminal editor releases");
    await page.waitForTimeout(320);
    await page.screenshot({ path: path.join(OUT_DIR, "08-add-repo-modal.png") });
    await addDialog.getByRole("button", { name: "Cancel" }).click();
    await addDialog.waitFor({ state: "hidden" });

    // Shot 09: Manage Groups Modal
    await sidebar.getByRole("button", { name: "Edit", exact: true }).click();
    const groupsDialog = page.getByRole("dialog", { name: "Manage Groups" });
    await groupsDialog.waitFor();
    await page.waitForTimeout(320);
    await page.screenshot({ path: path.join(OUT_DIR, "09-manage-groups-modal.png") });
    await groupsDialog.getByRole("button", { name: "Close" }).click();
    await groupsDialog.waitFor({ state: "hidden" });

    // Shot 10: Excluded Repos View
    await sidebar.getByRole("button", { name: /Excluded/i }).click();
    await page.getByRole("region", { name: "Excluded Repos" }).waitFor();
    await page.waitForTimeout(320);
    await page.screenshot({ path: path.join(OUT_DIR, "10-excluded-repos.png") });

    await ctx.close();

    // --- Shot 11: Mobile Responsive View (375x812 @ 2x) with Menu Popover ---
    const mobileCtx = await browser.newContext({ viewport: { width: 375, height: 812 }, deviceScaleFactor: 2 });
    const mobilePage = await mobileCtx.newPage();
    await mobilePage.goto(baseUrl);
    await mobilePage.getByPlaceholder("Enter AUTH_TOKEN").fill(AUTH_SECRET);
    await mobilePage.getByRole("button", { name: "Sign in" }).click();
    await mobilePage.getByRole("region", { name: "Key metrics" }).waitFor();
    await mobilePage.evaluate(() => document.fonts.ready);
    await mobilePage.getByRole("button", { name: "Menu" }).click();
    await mobilePage.getByRole("dialog", { name: "Navigation menu" }).waitFor();
    await mobilePage.waitForTimeout(300);

    const overflow = await mobilePage.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }));
    if (overflow.scrollWidth > overflow.innerWidth) {
      throw new Error(`Mobile horizontal overflow detected: ${overflow.scrollWidth} > ${overflow.innerWidth}`);
    }
    await mobilePage.screenshot({ path: path.join(OUT_DIR, "11-mobile-responsive.png") });
    await mobileCtx.close();

    console.log(`Captured all 12 HiDPI screenshots in ${OUT_DIR}`);
  } finally {
    if (browser) await browser.close();
    apiProc.kill("SIGTERM");
    await new Promise((resolve) => fakeGhServer.close(resolve));
    await new Promise((resolve) => fakeTgServer.close(resolve));
    if (fs.existsSync(TEMP_BIN)) fs.unlinkSync(TEMP_BIN);
    if (fs.existsSync(tempDir)) fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
