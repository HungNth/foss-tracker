import { expect, test } from "@playwright/test";
import { execSync, spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const QA_DIR = "/home/nth/.gemini/antigravity-cli/brain/56dc7463-a84c-436d-95bc-b0d1ddb2c333/scratch/qa";
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BIN_PATH = "/tmp/foss-tracker-e2e";

function hoursAgo(h: number): string {
  return new Date(Date.now() - h * 3600 * 1000).toISOString();
}
function daysAgo(d: number): string {
  return new Date(Date.now() - d * 24 * 3600 * 1000).toISOString();
}

interface TelegramPayload {
  path: string;
  chat_id: string;
  message_thread_id?: number;
  text: string;
  disable_notification?: boolean;
  link_preview_options?: { is_disabled?: boolean };
}

let fakeGhServer: http.Server;
let fakeTgServer: http.Server;
let apiProc: ChildProcess;
let tempDir: string;
let baseUrl: string;
let breakBrokenRepo = false;
let failTelegram401 = false;
let repoNodes: Record<string, unknown> = {};

interface FakeGist {
  owner: string;
  id: string;
  description: string;
  pushedAt: string;
  files: Array<{ name: string; language?: string }>;
  commits: Array<{ version: string; committedAt: string; additions: number; deletions: number }>;
}

const MANUAL_GIST_ID = "a1b2c3d4e5f60718293a4b5c6d7e8f90";
const STARRED_GIST_ID = "0f1e2d3c4b5a69788796a5b4c3d2e1f0";
const fakeGists: Record<string, FakeGist> = {};
let starredGistNames: string[] = [];
const tgCalls: TelegramPayload[] = [];

test.describe.serial("Real-Binary E2E & dashboard-design Visual QA", () => {
  test.beforeAll(async () => {
    fs.mkdirSync(QA_DIR, { recursive: true });
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "foss-tracker-e2e-"));

    // 1. Build Web UI, Browser Extension (for Manifest V3 icon verification), and real static Go binary
    execSync("pnpm build:web", { cwd: REPO_ROOT, stdio: "inherit" });
    execSync("pnpm build:extension", { cwd: REPO_ROOT, stdio: "inherit" });
    execSync(`go build -o ${BIN_PATH} ./cmd/server`, {
      cwd: REPO_ROOT,
      env: { ...process.env, CGO_ENABLED: "0" },
      stdio: "inherit",
    });

    // 2. Start fake GitHub GraphQL server serving the DESIGN.md 10-repo fixture
    repoNodes = {
      "Devolutions/UniGetUI": {
        nameWithOwner: "Devolutions/UniGetUI",
        description: "Graphical interface for Windows package managers",
        url: "https://github.com/Devolutions/UniGetUI",
        stargazerCount: 27500,
        isArchived: false,
        isPrivate: false,
        primaryLanguage: { name: "C#" },
        releases: {
          nodes: [
            {
              tagName: "v2026.3.6",
              name: "UniGetUI 2026.3.6",
              description:
                "## Highlights\n\n- Faster winget caching and updated WinUI tray controls.\n- [Release docs](https://github.com/Devolutions/UniGetUI/releases/tag/v2026.3.6)\n- [Unsafe http](http://insecure.example.com) and [Bad script](javascript:alert(1))\n<script>alert('xss')</script><img src=x onerror=\"alert(1)\">",
              url: "https://github.com/Devolutions/UniGetUI/releases/tag/v2026.3.6",
              isDraft: false,
              isPrerelease: false,
              publishedAt: hoursAgo(4),
              createdAt: hoursAgo(4),
            },
            {
              tagName: "v2026.3.5",
              name: "UniGetUI 2026.3.5",
              description: "Bug fixes for scoop source refresh.",
              url: "https://github.com/Devolutions/UniGetUI/releases/tag/v2026.3.5",
              isDraft: false,
              isPrerelease: false,
              publishedAt: daysAgo(10),
              createdAt: daysAgo(10),
            },
            {
              tagName: "v2026.3.4",
              name: "UniGetUI 2026.3.4",
              description: "Windows 11 compatibility pass.",
              url: "https://github.com/Devolutions/UniGetUI/releases/tag/v2026.3.4",
              isDraft: false,
              isPrerelease: false,
              publishedAt: daysAgo(20),
              createdAt: daysAgo(20),
            },
          ],
        },
        defaultBranchRef: {
          name: "main",
          target: {
            abbreviatedOid: "a1b2c3d",
            messageHeadline: "chore: bump dependencies",
            committedDate: hoursAgo(3),
            commitUrl: "https://github.com/Devolutions/UniGetUI/commit/a1b2c3d",
          },
        },
      },
      "jdx/mise": {
        nameWithOwner: "jdx/mise",
        description: "Polyglot runtime and task manager",
        url: "https://github.com/jdx/mise",
        stargazerCount: 14200,
        isArchived: false,
        isPrivate: false,
        primaryLanguage: { name: "Rust" },
        releases: {
          nodes: [
            {
              tagName: "v2026.12.0",
              name: "mise 2026.12.0",
              description: "Faster tool shim resolution and parallel backend installs.",
              url: "https://github.com/jdx/mise/releases/tag/v2026.12.0",
              isDraft: false,
              isPrerelease: false,
              publishedAt: hoursAgo(6),
              createdAt: hoursAgo(6),
            },
          ],
        },
      },
      "astral-sh/uv": {
        nameWithOwner: "astral-sh/uv",
        description: "Extremely fast Python package and project manager",
        url: "https://github.com/astral-sh/uv",
        stargazerCount: 41000,
        isArchived: false,
        isPrivate: false,
        primaryLanguage: { name: "Rust" },
        releases: {
          nodes: [
            {
              tagName: "0.5.8",
              name: "uv 0.5.8",
              description: "Improved workspace lockfile diagnostics.",
              url: "https://github.com/astral-sh/uv/releases/tag/0.5.8",
              isDraft: false,
              isPrerelease: false,
              publishedAt: daysAgo(10),
              createdAt: daysAgo(10),
            },
          ],
        },
      },
      "owner/stale-cli": {
        nameWithOwner: "owner/stale-cli",
        description: "CLI with active commits but old tag",
        url: "https://github.com/owner/stale-cli",
        stargazerCount: 820,
        isArchived: false,
        isPrivate: false,
        primaryLanguage: { name: "Go" },
        refs: {
          nodes: [
            {
              name: "v1.2.0",
              target: {
                abbreviatedOid: "4455667",
                messageHeadline: "Tag v1.2.0",
                committedDate: daysAgo(64),
                commitUrl: "https://github.com/owner/stale-cli/commit/4455667",
              },
            },
          ],
        },
        defaultBranchRef: {
          name: "main",
          target: {
            abbreviatedOid: "7c8d9e0",
            messageHeadline: "feat: support streaming output",
            committedDate: daysAgo(14),
            commitUrl: "https://github.com/owner/stale-cli/commit/7c8d9e0",
          },
        },
      },
      "owner/commit-agent": {
        nameWithOwner: "owner/commit-agent",
        description: "Commit-only AI agent workflow",
        url: "https://github.com/owner/commit-agent",
        stargazerCount: 420,
        isArchived: false,
        isPrivate: false,
        primaryLanguage: { name: "TypeScript" },
        defaultBranchRef: {
          name: "main",
          target: {
            abbreviatedOid: "9f8e7d6",
            messageHeadline: "feat: add streaming parser",
            committedDate: hoursAgo(2),
            commitUrl: "https://github.com/owner/commit-agent/commit/9f8e7d6",
          },
        },
      },
      "owner/beta-tool": {
        nameWithOwner: "owner/beta-tool",
        description: "Pre-release opt-in agent runner",
        url: "https://github.com/owner/beta-tool",
        stargazerCount: 310,
        isArchived: false,
        isPrivate: false,
        primaryLanguage: { name: "Python" },
        releases: {
          nodes: [
            {
              tagName: "v0.9.0-beta.2",
              name: "Beta 2",
              description: "Experimental MCP bridge.",
              url: "https://github.com/owner/beta-tool/releases/tag/v0.9.0-beta.2",
              isDraft: false,
              isPrerelease: true,
              publishedAt: hoursAgo(16),
              createdAt: hoursAgo(16),
            },
          ],
        },
      },
      "owner/broken-repo": {
        nameWithOwner: "owner/broken-repo",
        description: "Repo returning 404 while preserving snapshot",
        url: "https://github.com/owner/broken-repo",
        stargazerCount: 190,
        isArchived: false,
        isPrivate: false,
        primaryLanguage: { name: "Go" },
        releases: {
          nodes: [
            {
              tagName: "v1.4.0",
              name: "v1.4.0",
              description: "Last stable release before 404.",
              url: "https://github.com/owner/broken-repo/releases/tag/v1.4.0",
              isDraft: false,
              isPrerelease: false,
              publishedAt: daysAgo(19),
              createdAt: daysAgo(19),
            },
          ],
        },
      },
      "owner/archived-custom": {
        nameWithOwner: "owner/archived-custom",
        description: "Archived custom tool kept visible",
        url: "https://github.com/owner/archived-custom",
        stargazerCount: 950,
        isArchived: true,
        isPrivate: false,
        primaryLanguage: { name: "Rust" },
        releases: {
          nodes: [
            {
              tagName: "v2.0.1",
              name: "Final 2.0.1",
              description: "Final maintenance release.",
              url: "https://github.com/owner/archived-custom/releases/tag/v2.0.1",
              isDraft: false,
              isPrerelease: false,
              publishedAt: daysAgo(180),
              createdAt: daysAgo(180),
            },
          ],
        },
      },
      "owner/fresh-star": {
        nameWithOwner: "owner/fresh-star",
        description: "Recently starred FOSS library",
        url: "https://github.com/owner/fresh-star",
        stargazerCount: 5400,
        isArchived: false,
        isPrivate: false,
        primaryLanguage: { name: "TypeScript" },
        releases: {
          nodes: [
            {
              tagName: "v1.0.2",
              name: "v1.0.2",
              description: "Minor type refinements.",
              url: "https://github.com/owner/fresh-star/releases/tag/v1.0.2",
              isDraft: false,
              isPrerelease: false,
              publishedAt: hoursAgo(2),
              createdAt: hoursAgo(2),
            },
          ],
        },
      },
      "owner/archived-star": {
        nameWithOwner: "owner/archived-star",
        description: "Old archived starred repository",
        url: "https://github.com/owner/archived-star",
        stargazerCount: 120,
        isArchived: true,
        isPrivate: false,
        primaryLanguage: { name: "JavaScript" },
        releases: {
          nodes: [
            {
              tagName: "v0.4.0",
              name: "v0.4.0",
              url: "https://github.com/owner/archived-star/releases/tag/v0.4.0",
              isDraft: false,
              isPrerelease: false,
              publishedAt: daysAgo(300),
              createdAt: daysAgo(300),
            },
          ],
        },
      },
    };

    fakeGists[MANUAL_GIST_ID] = {
      owner: "octocat",
      id: MANUAL_GIST_ID,
      description: "Manual gist notes",
      pushedAt: daysAgo(40),
      files: [{ name: "notes.md", language: "Markdown" }],
      commits: [{ version: "1111111aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", committedAt: daysAgo(40), additions: 4, deletions: 0 }],
    };
    fakeGists[STARRED_GIST_ID] = {
      owner: "hubot",
      id: STARRED_GIST_ID,
      description: "Starred shell helpers",
      pushedAt: daysAgo(30),
      files: [
        { name: "helpers.sh", language: "Shell" },
        { name: "LICENSE" },
      ],
      commits: [{ version: "2222222bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", committedAt: daysAgo(30), additions: 12, deletions: 2 }],
    };

    fakeGhServer = http.createServer((req, res) => {
      if (req.method === "GET" && (req.url ?? "").startsWith("/repos/HungNth/foss-tracker/")) {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end("[]");
        return;
      }
      if (req.method === "GET" && (req.url ?? "").startsWith("/gists/starred")) {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify(
            starredGistNames.map((name) => {
              const g = fakeGists[name];
              return { id: g.id, public: true, owner: { login: g.owner } };
            })
          )
        );
        return;
      }
      const restMatch = req.method === "GET" ? /^\/gists\/([^/?]+)(\/commits)?/.exec(req.url ?? "") : null;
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
      req.on("data", (c) => (raw += c));
      req.on("end", () => {
        const parsed = JSON.parse(raw || "{}") as { query?: string };
        const q = parsed.query ?? "";
        const data: Record<string, unknown> = {};
        const errors: Array<{ message: string; path: string[] }> = [];

        if (q.includes("StarredRepos")) {
          data.viewer = {
            starredRepositories: {
              pageInfo: { hasNextPage: false, endCursor: "" },
              nodes: [
                { nameWithOwner: "Devolutions/UniGetUI", isPrivate: false },
                { nameWithOwner: "astral-sh/uv", isPrivate: false },
                { nameWithOwner: "owner/fresh-star", isPrivate: false },
                { nameWithOwner: "owner/archived-star", isPrivate: false },
              ],
            },
          };
        } else if (q.includes("BatchGists")) {
          const re = /(g\d+):\s*user\(login:\s*"([^"]+)"\)\s*\{\s*gist\(name:\s*"([^"]+)"\)/g;
          let m: RegExpExecArray | null;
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
          let m: RegExpExecArray | null;
          while ((m = re.exec(q)) !== null) {
            const [, alias, owner, name] = m;
            const full = `${owner}/${name}`;
            if (breakBrokenRepo && full === "owner/broken-repo") {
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

    await new Promise<void>((resolve) => fakeGhServer.listen(0, "127.0.0.1", resolve));
    const ghPort = (fakeGhServer.address() as { port: number }).port;

    // 2b. Start local fake Telegram Bot API server
    fakeTgServer = http.createServer((req, res) => {
      let raw = "";
      req.on("data", (c) => (raw += c));
      req.on("end", () => {
        const parsed = JSON.parse(raw || "{}") as Omit<TelegramPayload, "path">;
        tgCalls.push({ path: req.url ?? "", ...parsed });
        res.writeHead(failTelegram401 ? 401 : 200, { "Content-Type": "application/json" });
        if (failTelegram401) {
          res.end(JSON.stringify({ ok: false, error_code: 401, description: "Unauthorized" }));
        } else {
          res.end(JSON.stringify({ ok: true, result: { message_id: tgCalls.length } }));
        }
      });
    });
    await new Promise<void>((resolve) => fakeTgServer.listen(0, "127.0.0.1", resolve));
    const tgPort = (fakeTgServer.address() as { port: number }).port;

    // 3. Write seed config.yaml
    const seedPath = path.join(tempDir, "seed.yaml");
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
  - repo: astral-sh/uv
    group: dev
    priority: 1
    update_cmd: "uv self update"
  - repo: owner/stale-cli
    group: dev
    priority: 2
  - repo: owner/commit-agent
    group: ai
    priority: 2
    note: "No releases, follows main"
  - repo: owner/beta-tool
    group: ai
    priority: 2
    include_prereleases: true
  - repo: owner/broken-repo
    group: core
    priority: 2
  - repo: owner/archived-custom
    group: dev
    priority: 3
`
    );

    // 4. Pick free port and launch real Go binary
    const apiPort = await new Promise<number>((resolve) => {
      const s = http.createServer();
      s.listen(0, "127.0.0.1", () => {
        const p = (s.address() as { port: number }).port;
        s.close(() => resolve(p));
      });
    });
    baseUrl = `http://127.0.0.1:${apiPort}`;

    apiProc = spawn(BIN_PATH, [], {
      env: {
        ...process.env,
        DB_PATH: path.join(tempDir, "e2e.db"),
        LISTEN_ADDR: `127.0.0.1:${apiPort}`,
        AUTH_TOKEN: "e2e-secret",
        GITHUB_TOKEN: "e2e-gh-token",
        GITHUB_GRAPHQL_URL: `http://127.0.0.1:${ghPort}`,
        TELEGRAM_API_BASE_URL: `http://127.0.0.1:${tgPort}`,
        NOTIFY_PACE_MS: "10",
        CONFIG_PATH: seedPath,
      },
      stdio: "inherit",
    });

    // Wait for health endpoint
    for (let i = 0; i < 40; i++) {
      try {
        const r = await fetch(`${baseUrl}/api/health`);
        if (r.ok) break;
      } catch {
        // retry
      }
      await new Promise((r) => setTimeout(r, 150));
    }

    // Sync 1 (healthy) + Sync 2 (owner/broken-repo returns 404 while preserving v1.4.0)
    await fetch(`${baseUrl}/api/sync`, {
      method: "POST",
      headers: { Authorization: "Bearer e2e-secret" },
    });
    breakBrokenRepo = true;
    await fetch(`${baseUrl}/api/sync`, {
      method: "POST",
      headers: { Authorization: "Bearer e2e-secret" },
    });
  });

  test.afterAll(async () => {
    apiProc?.kill("SIGTERM");
    await new Promise<void>((resolve) => fakeGhServer?.close(() => resolve()));
    await new Promise<void>((resolve) => fakeTgServer?.close(() => resolve()));
    if (fs.existsSync(BIN_PATH)) fs.unlinkSync(BIN_PATH);
    if (tempDir && fs.existsSync(tempDir)) fs.rmSync(tempDir, { recursive: true, force: true });
  });

  test("verifies auth, known totals, words audit, XSS-safe drawer, reload persistence, and captures QA screenshots", async ({
    browser,
  }) => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
    const page = await context.newPage();

    // 1. Login gate, BrandLogo & Favicon / Extension PNG icon verification
    await page.goto(baseUrl);
    await expect(page).toHaveTitle("FOSS Tracker");
    await expect(page.getByText("FOSS Tracker Sign In")).toBeVisible();
    await expect(page.getByTestId("brand-logo")).toBeVisible();
    await page.screenshot({ path: path.join(QA_DIR, "login-1440-dark.png") });

    // Verify every favicon/icon <link> declared in Web HTML returns HTTP 200 with the expected content type
    const iconLinks = await page
      .locator('head link[rel*="icon"]')
      .evaluateAll((els) => els.map((el) => ({ href: el.getAttribute("href") ?? "", type: el.getAttribute("type") ?? "" })));
    expect(iconLinks.length).toBeGreaterThanOrEqual(3);
    for (const link of iconLinks) {
      const assetRes = await page.request.get(new URL(link.href, baseUrl).toString());
      expect(assetRes.status()).toBe(200);
      const expectedMime = link.href.endsWith(".svg") ? "image/svg+xml" : "image/png";
      expect(assetRes.headers()["content-type"]).toContain(expectedMime);
    }

    // Verify Extension Manifest V3 icons declare 16/32/48/128 PNGs with valid headers and dimensions
    const extDistDir = path.join(REPO_ROOT, "apps/extension/dist");
    const extManifest = JSON.parse(fs.readFileSync(path.join(extDistDir, "manifest.json"), "utf8")) as {
      icons?: Record<string, string>;
    };
    const pngSignature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    for (const dim of ["16", "32", "48", "128"] as const) {
      const rel = extManifest.icons?.[dim];
      expect(rel).toBeTruthy();
      const buf = fs.readFileSync(path.join(extDistDir, rel!));
      expect(buf.subarray(0, 8).equals(pngSignature)).toBe(true);
      expect(buf.readUInt32BE(16)).toBe(Number(dim));
      expect(buf.readUInt32BE(20)).toBe(Number(dim));
    }

    await page.getByLabel(/Access token/i).fill("e2e-secret");
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByRole("banner").getByTestId("brand-logo")).toBeVisible();

    // 2. Known totals & zero-sentence check on KPI strip
    const kpiSection = page.getByRole("region", { name: "Key metrics" });
    await expect(kpiSection.getByRole("button", { name: /P1 Unread/i })).toContainText("2");
    await expect(kpiSection.getByRole("button", { name: /Total Unread/i })).toContainText("5");
    await expect(kpiSection.getByRole("button", { name: /Stale Releases/i })).toContainText("1");
    await expect(kpiSection.getByRole("button", { name: /Sync Errors/i })).toContainText("1");

    const kpiText = (await kpiSection.innerText()).trim();
    expect(kpiText).not.toMatch(/[.!?]\s/);

    const sidebar = page.getByRole("complementary", { name: "Feed navigation" });
    const sidebarBox = await sidebar.boundingBox();
    expect(sidebarBox).not.toBeNull();
    expect(Math.round(sidebarBox!.width)).toBe(300);
    await expect(sidebar.getByTestId("sidebar-group-total-core")).toHaveText("2");
    await expect(sidebar.getByTestId("sidebar-group-unread-core")).toHaveText("1");
    await expect(sidebar.getByTestId("sidebar-group-total-dev")).toHaveText("4");
    await expect(sidebar.getByTestId("sidebar-group-unread-dev")).toHaveText("1");
    await expect(sidebar.getByTestId("sidebar-group-total-ai")).toHaveText("2");
    await expect(sidebar.getByTestId("sidebar-group-unread-ai")).toHaveText("2");
    await expect(sidebar.getByTestId("sidebar-group-total-stars")).toHaveText("1");
    await expect(sidebar.getByTestId("sidebar-group-unread-stars")).toHaveText("1");
    await expect(page.getByTestId("filtered-count")).toContainText("9 shown");

    // Screenshot: Desktop 1440 Dark
    await page.screenshot({ path: path.join(QA_DIR, "desktop-1440-dark.png") });

    // Screenshot: Desktop 1440 Light
    await page.getByRole("button", { name: "Light theme" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    await page.screenshot({ path: path.join(QA_DIR, "desktop-1440-light.png") });
    await page.getByRole("button", { name: "Dark theme" }).click();

    // 3. Detail Drawer, collapsible Update History, View all on GitHub, & XSS check + Screenshot
    await page.getByTestId("repo-card-1").getByRole("button", { name: "Details" }).click();
    const drawer = page.getByRole("dialog", { name: "Devolutions/UniGetUI details" });
    await expect(drawer.getByText("UniGetUI 2026.3.6")).toBeVisible();
    await expect(drawer.getByText("UniGetUI 2026.3.4")).toBeVisible();
    await expect(drawer.getByRole("link", { name: /View all on GitHub/i })).toHaveAttribute(
      "href",
      "https://github.com/Devolutions/UniGetUI/releases"
    );
    await expect(drawer.getByText("Faster winget caching and updated WinUI tray controls.")).toBeVisible();
    await expect(drawer.getByText("Bug fixes for scoop source refresh.")).toBeHidden();
    const drawerHtml = await drawer.innerHTML();
    expect(drawerHtml).not.toContain("<script");
    expect(drawerHtml).not.toContain("onerror");
    expect(drawerHtml).not.toContain("javascript:");
    await expect(drawer.getByRole("link", { name: "Release docs" })).toHaveAttribute(
      "href",
      "https://github.com/Devolutions/UniGetUI/releases/tag/v2026.3.6"
    );
    await expect(drawer.locator("..")).toHaveAttribute("data-state", "open");
    await page.waitForTimeout(280);
    await page.screenshot({ path: path.join(QA_DIR, "desktop-1440-drawer.png") });

    // Toggle older Update notes open and closed cleanly
    await drawer.getByRole("button", { name: /Show notes/i }).first().click();
    await expect(drawer.getByText("Bug fixes for scoop source refresh.")).toBeVisible();
    await drawer.getByRole("button", { name: /Hide notes/i }).click();
    await expect(drawer.getByText("Bug fixes for scoop source refresh.")).toBeHidden();
    await page.getByRole("button", { name: "Close drawer" }).click();

    // 4. Ultrawide 1920 check: verify 4-column grid via getComputedStyle
    await page.setViewportSize({ width: 1920, height: 1080 });
    const gridCols = await page.locator("main > div").nth(1).evaluate((el) => getComputedStyle(el).gridTemplateColumns);
    expect(gridCols.split(" ").length).toBe(4);
    await page.screenshot({ path: path.join(QA_DIR, "ultrawide-1920-dark.png") });

    // 5. Phone 375px check: no horizontal overflow + Menu grid popover
    await page.setViewportSize({ width: 375, height: 812 });
    const overflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }));
    expect(overflow.scrollWidth).toBe(overflow.innerWidth);
    await page.screenshot({ path: path.join(QA_DIR, "phone-375-dark.png"), fullPage: true });

    await page.getByRole("button", { name: "Menu" }).click();
    await expect(page.getByRole("dialog", { name: "Navigation menu" })).toBeVisible();
    await page.screenshot({ path: path.join(QA_DIR, "phone-375-menu.png") });
    await page.keyboard.press("Escape");

    // 6. Reduced motion screenshot
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.screenshot({ path: path.join(QA_DIR, "reduced-motion-dark.png") });

    // 7. Mark Devolutions/UniGetUI seen & verify persistence across full reload
    await page.getByTestId("repo-card-1").getByRole("button", { name: "Seen" }).click();
    await expect(kpiSection.getByRole("button", { name: /Total Unread/i })).toContainText("4");
    await page.reload();
    await expect(kpiSection.getByRole("button", { name: /Total Unread/i })).toContainText("4");
    await expect(kpiSection.getByRole("button", { name: /P1 Unread/i })).toContainText("1");

    await context.close();
  });

  test("verifies Compact row indices, scroll-preserving Detail Drawer save, overlay scroll lock, and multi-width QA", async ({
    browser,
  }) => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
    const page = await context.newPage();

    await page.goto(baseUrl);
    await expect(page).toHaveTitle("FOSS Tracker");
    await expect(page.getByText("FOSS Tracker Sign In")).toBeVisible();
    await page.getByLabel(/Access token/i).fill("e2e-secret");
    await page.getByRole("button", { name: "Sign in" }).click();

    await expect(page.getByTestId("filtered-count")).toContainText("9 shown");

    // 1. Switch to Compact mode and verify sequential 1..9 indices & vertical alignment
    await page.getByRole("button", { name: "Compact" }).click();
    const indexTexts = await page.locator('[data-testid^="repo-row-index-"]').allInnerTexts();
    expect(indexTexts.map((t) => Number(t.trim()))).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);

    const rightEdges = await page
      .locator('[data-testid^="repo-row-index-"]')
      .evaluateAll((els) => els.map((el) => el.getBoundingClientRect().right));
    for (const right of rightEdges) {
      expect(Math.abs(right - rightEdges[0])).toBeLessThanOrEqual(1);
    }

    // 2. Capture Compact multi-width & theme screenshots (1440 Dark/Light, 1280 Dark + Drawer, 375 Phone Dark)
    await page.screenshot({ path: path.join(QA_DIR, "compact-1440-dark.png") });

    await page.getByRole("button", { name: "Light theme" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    await page.waitForTimeout(200);
    await page.screenshot({ path: path.join(QA_DIR, "compact-1440-light.png") });
    await page.getByRole("button", { name: "Dark theme" }).click();

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.screenshot({ path: path.join(QA_DIR, "compact-1280-dark.png") });
    const headerWidthBeforeOverlay = await page.locator("header").evaluate((el) => el.getBoundingClientRect().width);

    await page.getByTestId("repo-row-4").getByRole("button", { name: "owner/stale-cli" }).click();
    await expect(page.getByTestId("repo-row-4")).toHaveAttribute("data-selected", "true");
    const staleDrawer = page.getByRole("dialog", { name: "owner/stale-cli details" });
    await expect(staleDrawer).toBeVisible();
    await expect(staleDrawer.locator("..")).toHaveAttribute("data-state", "open");
    await page.waitForTimeout(280);
    // Opening DetailDrawer causes zero horizontal layout shift on desktop
    expect(await page.locator("header").evaluate((el) => el.getBoundingClientRect().width)).toBe(headerWidthBeforeOverlay);
    await page.screenshot({ path: path.join(QA_DIR, "compact-1280-drawer-dark.png") });
    await page.getByRole("button", { name: "Close drawer" }).click();
    await expect(staleDrawer).toBeHidden();
    await expect(page.getByTestId("repo-row-4")).not.toHaveAttribute("data-selected", "true");

    // 2b. Verify Settings modal open/close smooth transition, zero horizontal shift, and reduced-motion behavior
    await page.getByRole("button", { name: "Settings" }).click();
    const settingsDialog = page.getByRole("dialog", { name: "Settings" });
    await expect(settingsDialog.locator("..")).toHaveAttribute("data-state", "open");
    await page.waitForTimeout(220);
    expect(await page.locator("header").evaluate((el) => el.getBoundingClientRect().width)).toBe(headerWidthBeforeOverlay);
    await page.screenshot({ path: path.join(QA_DIR, "settings-1280-dark.png") });
    await settingsDialog.getByRole("button", { name: "Close" }).click();
    await expect(settingsDialog).toBeHidden();

    // Verify reduced motion opens/closes both DetailDrawer and Settings immediately
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.getByTestId("repo-row-4").getByRole("button", { name: "owner/stale-cli" }).click();
    await expect(staleDrawer).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(staleDrawer).toBeHidden();

    await page.getByRole("button", { name: "Settings" }).click();
    await expect(settingsDialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(settingsDialog).toBeHidden();
    await page.emulateMedia({ reducedMotion: "no-preference" });

    await page.setViewportSize({ width: 375, height: 812 });
    const phoneOverflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }));
    expect(phoneOverflow.scrollWidth).toBe(phoneOverflow.innerWidth);
    await page.screenshot({ path: path.join(QA_DIR, "compact-375-dark.png"), fullPage: true });

    // 3. Real browser scroll lock + scroll-preserving Save changes on compact list scrolled deep down
    await page.setViewportSize({ width: 1280, height: 420 });
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    const scrollYBefore = await page.evaluate(() => window.scrollY);
    expect(scrollYBefore).toBeGreaterThan(100);

    await page.getByRole("button", { name: "owner/fresh-star", exact: true }).click();
    const drawer = page.getByRole("dialog", { name: "owner/fresh-star details" });
    await expect(drawer).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.style.overflow)).toBe("hidden");

    // Wheel over dimmed backdrop must NOT scroll the underlying page
    await page.mouse.move(100, 200);
    await page.mouse.wheel(0, -400);
    await page.mouse.wheel(0, 400);
    await page.waitForTimeout(80);
    expect(await page.evaluate(() => window.scrollY)).toBe(scrollYBefore);

    // Wheel inside DetailDrawer scrolls drawer body without scrolling background page (even past edges)
    const drawerBody = page.getByTestId("drawer-scroll-body");
    const bodyBox = await drawerBody.boundingBox();
    expect(bodyBox).not.toBeNull();
    await page.mouse.move(bodyBox!.x + bodyBox!.width / 2, bodyBox!.y + bodyBox!.height / 2);
    await page.mouse.wheel(0, 500);
    await page.waitForTimeout(100);
    const drawerScrollTop = await drawerBody.evaluate((el) => el.scrollTop);
    expect(drawerScrollTop).toBeGreaterThan(0);
    await page.mouse.wheel(0, 1200);
    await page.mouse.wheel(0, -1600);
    await page.waitForTimeout(80);
    expect(await page.evaluate(() => window.scrollY)).toBe(scrollYBefore);

    // Save Priority + Note edits inside drawer -> drawer stays open, shows Saved, and preserves window.scrollY
    await drawer.getByLabel("Priority").selectOption("1");
    await drawer.getByLabel("Note").fill("Promoted without scroll jump");
    await drawer.getByRole("button", { name: "Save changes" }).click();
    await expect(drawer.getByRole("button", { name: "Saved" })).toBeVisible();
    expect(await page.evaluate(() => window.scrollY)).toBe(scrollYBefore);

    // Closing drawer unlocks root scroll and still preserves window.scrollY (no jump to top)
    await drawer.getByRole("button", { name: "Close drawer" }).click();
    await expect(drawer).toBeHidden();
    await page.waitForTimeout(100);
    expect(await page.evaluate(() => document.documentElement.style.overflow)).toBe("");
    const scrollYAfterClose = await page.evaluate(() => window.scrollY);
    expect(Math.abs(scrollYAfterClose - scrollYBefore)).toBeLessThanOrEqual(2);

    // 4. End-to-end Delete Repo confirmation popup (Cancel/Escape preserves repo; Confirm deletes & persists across reload)
    await page.setViewportSize({ width: 1440, height: 900 });
    const archivedRepoBtn = page.getByRole("button", { name: "owner/archived-custom", exact: true });
    await archivedRepoBtn.click();
    const deleteDrawer = page.getByRole("dialog", { name: "owner/archived-custom details" });
    await expect(deleteDrawer.locator("..")).toHaveAttribute("data-state", "open");
    await page.waitForTimeout(280);

    await deleteDrawer.getByRole("button", { name: "Delete" }).click();
    const confirmDialog = page.getByRole("dialog", { name: "Confirm delete repository" });
    await expect(confirmDialog).toBeVisible();
    await expect(confirmDialog).toContainText("owner/archived-custom");
    await expect(confirmDialog.locator("..")).toHaveAttribute("data-state", "open");
    await page.waitForTimeout(220);
    await page.screenshot({ path: path.join(QA_DIR, "delete-confirm-1440-dark.png") });

    // Escape closes ONLY confirmation modal while keeping DetailDrawer & repo intact
    await page.keyboard.press("Escape");
    await expect(confirmDialog).toBeHidden();
    await expect(deleteDrawer).toBeVisible();
    await expect(archivedRepoBtn).toBeVisible();

    // Cancel closes ONLY confirmation modal
    await deleteDrawer.getByRole("button", { name: "Delete" }).click();
    await expect(confirmDialog).toBeVisible();
    await confirmDialog.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(confirmDialog).toBeHidden();
    await expect(deleteDrawer).toBeVisible();

    // Confirm Delete repo deletes in place and persists across full page reload
    await deleteDrawer.getByRole("button", { name: "Delete" }).click();
    await confirmDialog.getByRole("button", { name: "Delete repo" }).click();
    await expect(confirmDialog).toBeHidden();
    await expect(deleteDrawer).toBeHidden();
    await expect(page.getByTestId("filtered-count")).toContainText("8 shown");
    await expect(archivedRepoBtn).toBeHidden();

    await page.reload();
    await expect(page.getByTestId("filtered-count")).toContainText("8 shown");
    await expect(archivedRepoBtn).toBeHidden();

    // 5. Verify 300px sidebar displays real-world 27-char group names without ellipsis truncation
    const longGroups = [
      { id: "ai-skills-content", name: "AI Skills: Content & Growth", order: 10, color: "#f59e0b" },
      { id: "browser-bots", name: "Browsers, Extensions & Bots", order: 11, color: "#f97316" },
    ];
    for (const grp of longGroups) {
      const resp = await fetch(`${baseUrl}/api/groups`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer e2e-secret",
        },
        body: JSON.stringify(grp),
      });
      expect(resp.ok).toBe(true);
    }

    await page.reload();
    const wideSidebar = page.getByRole("complementary", { name: "Feed navigation" });
    for (const grp of longGroups) {
      const labelSpan = wideSidebar.locator("span.truncate", { hasText: grp.name });
      await expect(labelSpan).toBeVisible();
      await expect(labelSpan).toHaveAttribute("title", grp.name);
      const isTruncated = await labelSpan.evaluate((el) => el.scrollWidth > el.clientWidth);
      expect(isTruncated).toBe(false);
    }
    await page.screenshot({ path: path.join(QA_DIR, "sidebar-wide-1440-dark.png") });

    await context.close();
  });

  test("verifies Telegram notifications lifecycle: pre-save Send test, sync delivery, DetailDrawer mute, failure dot, and Dark/Light/375px QA", async ({
    browser,
  }) => {
    tgCalls.length = 0;
    failTelegram401 = false;

    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
    const page = await context.newPage();

    await page.goto(baseUrl);
    await page.getByPlaceholder("Enter AUTH_TOKEN").fill("e2e-secret");
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByRole("region", { name: "Key metrics" })).toBeVisible();

    // 1. Open Notifications workspace, create Telegram channel targeting Supergroup Forum Topic, and Send test BEFORE saving
    await page.getByRole("button", { name: "Notifications" }).click();
    const notifDialog = page.getByRole("dialog", { name: "Notifications" });
    await expect(notifDialog).toBeVisible();

    await notifDialog.getByLabel("Channel Name").fill("P1 Team Topic");
    await notifDialog.getByLabel(/Bot Token/i).fill("55556666:E2E_TELEGRAM_SECRET");
    await notifDialog.getByLabel(/Chat ID/i).fill("-1001234567890");
    await notifDialog.getByLabel(/Topic \/ Thread ID/i).fill("42");
    await notifDialog.getByRole("button", { name: "P1", exact: true }).click();

    await notifDialog.getByRole("button", { name: "Send test" }).click();
    await expect(notifDialog.getByText("Test notification sent")).toBeVisible();
    expect(tgCalls).toHaveLength(1);
    expect(tgCalls[0].chat_id).toBe("-1001234567890");
    expect(tgCalls[0].message_thread_id).toBe(42);
    expect(tgCalls[0].path).toContain("/bot55556666:E2E_TELEGRAM_SECRET/sendMessage");

    // Save channel -> capture Dark, Light, and Phone 375px screenshots
    await notifDialog.getByRole("button", { name: "Create channel" }).click();
    await expect(notifDialog.getByText("Channel created")).toBeVisible();
    await expect(notifDialog.getByRole("button", { name: "Save channel" })).toBeVisible();
    await page.waitForTimeout(220);
    await page.screenshot({ path: path.join(QA_DIR, "notifications-1440-dark.png") });

    // Switch to Light theme before re-opening modal (overlay blocks underlying header clicks while open)
    await notifDialog.getByRole("button", { name: "Close" }).click();
    await expect(notifDialog).toBeHidden();
    await page.getByRole("button", { name: "Light theme" }).click();
    await page.getByRole("button", { name: "Notifications" }).click();
    await expect(notifDialog).toBeVisible();
    await page.waitForTimeout(220);
    await page.screenshot({ path: path.join(QA_DIR, "notifications-1440-light.png") });

    await notifDialog.getByRole("button", { name: "Close" }).click();
    await expect(notifDialog).toBeHidden();
    await page.getByRole("button", { name: "Dark theme" }).click();
    await page.setViewportSize({ width: 375, height: 812 });
    await page.getByRole("button", { name: "Notifications" }).click();
    await expect(notifDialog).toBeVisible();
    await page.waitForTimeout(220);
    const phoneOverflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }));
    expect(phoneOverflow.scrollWidth).toBe(phoneOverflow.innerWidth);
    await page.screenshot({ path: path.join(QA_DIR, "notifications-375-dark.png") });

    await page.setViewportSize({ width: 1440, height: 900 });
    await notifDialog.getByRole("button", { name: "Close" }).click();
    await expect(notifDialog).toBeHidden();

    // 2. Publish new release v2026.3.7 on Devolutions/UniGetUI -> trigger Sync now -> verify async Telegram delivery & log
    const prevCalls = tgCalls.length;
    repoNodes["Devolutions/UniGetUI"] = {
      nameWithOwner: "Devolutions/UniGetUI",
      description: "Graphical interface for Windows package managers",
      url: "https://github.com/Devolutions/UniGetUI",
      stargazerCount: 27501,
      isArchived: false,
      isPrivate: false,
      primaryLanguage: { name: "C#" },
      releases: {
        nodes: [
          {
            tagName: "v2026.3.7",
            name: "UniGetUI 2026.3.7",
            description: "Telegram notification milestone release.",
            url: "https://github.com/Devolutions/UniGetUI/releases/tag/v2026.3.7",
            isDraft: false,
            isPrerelease: false,
            publishedAt: hoursAgo(0.1),
            createdAt: hoursAgo(0.1),
          },
        ],
      },
    };

    await page.getByRole("button", { name: /Sync now/i }).click();
    await expect.poll(() => tgCalls.length, { timeout: 10000 }).toBeGreaterThan(prevCalls);
    const releaseMsg = tgCalls[tgCalls.length - 1];
    expect(releaseMsg.chat_id).toBe("-1001234567890");
    expect(releaseMsg.message_thread_id).toBe(42);
    expect(releaseMsg.text).toContain("Devolutions/UniGetUI");
    expect(releaseMsg.text).toContain("v2026.3.7");
    expect(releaseMsg.text).toContain("winget upgrade MartiCliment.UniGetUI");

    // Re-open Notifications modal -> verify delivery appears as Sent in Recent Deliveries
    await page.getByRole("button", { name: "Notifications" }).click();
    await expect(notifDialog).toBeVisible();
    await expect(notifDialog.getByText("Devolutions/UniGetUI").first()).toBeVisible();
    await expect(notifDialog.getByText("Sent").first()).toBeVisible();
    await notifDialog.getByRole("button", { name: "Close" }).click();
    await expect(notifDialog).toBeHidden();

    // 3. Open Devolutions/UniGetUI DetailDrawer -> inspect matched channel chip, capture screenshot, Mute notifications -> confirm v2026.3.8 stays silent
    await page.getByTestId("repo-card-1").getByRole("button", { name: "Details" }).click();
    const drawer = page.getByRole("dialog", { name: "Devolutions/UniGetUI details" });
    await expect(drawer).toBeVisible();
    await expect(drawer.getByLabel("Matched notification channels").getByText("P1 Team Topic")).toBeVisible();
    await page.waitForTimeout(280);
    await page.screenshot({ path: path.join(QA_DIR, "drawer-notifications-1440-dark.png") });

    await drawer.getByLabel("Mute notifications").click();
    await drawer.getByRole("button", { name: "Save changes" }).click();
    await expect(drawer.getByRole("button", { name: "Saved" })).toBeVisible();
    await expect(drawer.getByLabel("Matched notification channels").getByText("Muted")).toBeVisible();
    await drawer.getByRole("button", { name: "Close drawer" }).click();
    await expect(drawer).toBeHidden();

    const callsBeforeMutedSync = tgCalls.length;
    repoNodes["Devolutions/UniGetUI"] = {
      nameWithOwner: "Devolutions/UniGetUI",
      description: "Graphical interface for Windows package managers",
      url: "https://github.com/Devolutions/UniGetUI",
      stargazerCount: 27502,
      isArchived: false,
      isPrivate: false,
      primaryLanguage: { name: "C#" },
      releases: {
        nodes: [
          {
            tagName: "v2026.3.8",
            name: "UniGetUI 2026.3.8",
            description: "Should not trigger notification because muted.",
            url: "https://github.com/Devolutions/UniGetUI/releases/tag/v2026.3.8",
            isDraft: false,
            isPrerelease: false,
            publishedAt: hoursAgo(0.05),
            createdAt: hoursAgo(0.05),
          },
        ],
      },
    };
    await page.getByRole("button", { name: /Sync now/i }).click();
    await page.waitForTimeout(400);
    expect(tgCalls.length).toBe(callsBeforeMutedSync);

    // 4. Inject Telegram 401 failure -> run Send test on saved channel -> verify UI surfaces error and Header red dot appears
    failTelegram401 = true;
    await page.getByRole("button", { name: "Notifications" }).click();
    await expect(notifDialog).toBeVisible();
    await notifDialog.getByRole("button", { name: "Send test" }).click();
    await expect(notifDialog.getByText(/Telegram API 401/i).first()).toBeVisible();
    await notifDialog.getByRole("button", { name: "Close" }).click();
    await expect(notifDialog).toBeHidden();
    await expect(page.getByTestId("notifications-failure-dot")).toBeVisible();

    await context.close();
  });

  test("4. Excluded Repos view, instant 1-click Restore, domain guards & mobile responsiveness", async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    await page.goto(baseUrl);
    await page.getByPlaceholder("Enter AUTH_TOKEN").fill("e2e-secret");
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByRole("region", { name: "Key metrics" })).toBeVisible();

    const sidebar = page.getByRole("complementary", { name: "Feed navigation" });
    await expect(sidebar.getByRole("button", { name: /Excluded/i })).toBeVisible();

    // 1. Pure custom repo (jdx/mise) must NOT display Exclude button in DetailDrawer
    await page.getByTestId("repo-card-2").getByRole("button", { name: "Details" }).click();
    const customDrawer = page.getByRole("dialog", { name: "jdx/mise details" });
    await expect(customDrawer).toBeVisible();
    await expect(customDrawer.getByText("custom", { exact: true })).toBeVisible();
    await expect(customDrawer.getByRole("button", { name: "Exclude" })).toHaveCount(0);
    await expect(customDrawer.getByRole("button", { name: "Delete" })).toBeVisible();
    await customDrawer.getByRole("button", { name: "Close drawer" }).click();
    await expect(customDrawer).toBeHidden();

    // 2. Exclude starred repo (owner/fresh-star) -> removed from feed & Sidebar Excluded count increments to 1
    const freshStarCard = page.locator('[data-testid^="repo-card-"]').filter({ hasText: "owner/fresh-star" });
    await freshStarCard.getByRole("button", { name: "Details" }).click();
    const starDrawer = page.getByRole("dialog", { name: "owner/fresh-star details" });
    await expect(starDrawer).toBeVisible();
    await starDrawer.getByRole("button", { name: "Exclude" }).click();
    await expect(starDrawer).toBeHidden();
    await expect(freshStarCard).toHaveCount(0);
    await expect(sidebar.getByRole("button", { name: /Excluded/i })).toContainText("1");

    // 3. Switch to Excluded view, verify row & reason, filter search, and clear search
    await sidebar.getByRole("button", { name: /Excluded/i }).click();
    const excludedView = page.getByRole("region", { name: "Excluded Repos" });
    await expect(excludedView).toBeVisible();
    await expect(excludedView.getByText("owner/fresh-star")).toBeVisible();
    await expect(excludedView.getByText("Muted from detail drawer")).toBeVisible();

    const searchInput = excludedView.getByLabel("Search excluded repositories");
    await searchInput.fill("does-not-match");
    await expect(excludedView.getByText("No excluded repositories match filters")).toBeVisible();
    await excludedView.getByRole("button", { name: "Clear search" }).click();
    await expect(excludedView.getByText("owner/fresh-star")).toBeVisible();

    // 4. 1-click Restore immediately fetches v1.0.2 from fake GitHub, returns count to 0, and opens DetailDrawer via Open
    await excludedView.getByRole("button", { name: "Restore owner/fresh-star" }).click();
    const statusBanner = excludedView.getByRole("status");
    await expect(statusBanner).toContainText("Restored owner/fresh-star");
    await expect(statusBanner).toContainText("v1.0.2");
    await expect(sidebar.getByRole("button", { name: /Excluded/i })).toContainText("0");

    await statusBanner.getByRole("button", { name: "Open" }).click();
    const restoredDrawer = page.getByRole("dialog", { name: "owner/fresh-star details" });
    await expect(restoredDrawer).toBeVisible();
    await expect(restoredDrawer.getByText("starred", { exact: true })).toBeVisible();
    await expect(restoredDrawer.getByText("v1.0.2").first()).toBeVisible();
    await restoredDrawer.getByRole("button", { name: "Close drawer" }).click();
    await expect(restoredDrawer).toBeHidden();

    // Return to All view and confirm owner/fresh-star is back in active feed
    await sidebar.getByRole("button", { name: /^All/i }).click();
    await expect(page.getByText("owner/fresh-star").first()).toBeVisible();

    // 5. Responsive check at 375x812 phone viewport: mobile Menu + Excluded view have zero horizontal overflow
    await page.setViewportSize({ width: 375, height: 812 });
    await page.getByRole("button", { name: "Menu" }).click();
    const mobileMenu = page.getByRole("dialog", { name: "Navigation menu" });
    await expect(mobileMenu.getByRole("button", { name: /Excluded/i })).toBeVisible();
    await mobileMenu.getByRole("button", { name: /Excluded/i }).click();
    await expect(excludedView).toBeVisible();

    const phoneOverflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }));
    expect(phoneOverflow.scrollWidth).toBe(phoneOverflow.innerWidth);

    await context.close();
  });

  test("5. Gists: manual add, starred sync, new revision turns Unread, Exclude/Restore, and mobile responsiveness", async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    await page.goto(baseUrl);
    await page.getByPlaceholder("Enter AUTH_TOKEN").fill("e2e-secret");
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByRole("region", { name: "Key metrics" })).toBeVisible();

    const sidebar = page.getByRole("complementary", { name: "Feed navigation" });
    const gistsEntry = sidebar.getByRole("button", { name: /Gists/i });
    await expect(gistsEntry).toContainText("0");

    // 1. Manual add: unknown gist shows an inline error, gist form hides repo-only fields
    await page.getByRole("button", { name: "Add repo" }).click();
    const addDialog = page.getByRole("dialog", { name: "Add Tracked Repo" });
    const repoInput = addDialog.getByLabel(/Repository/i);
    await repoInput.fill(`https://gist.github.com/octocat/${"e".repeat(32)}`);
    await expect(addDialog.getByLabel("Track Mode")).toHaveCount(0);
    await expect(addDialog.getByText("Gist: tracked by revisions only.")).toBeVisible();
    await addDialog.getByRole("button", { name: "Add repository" }).click();
    await expect(addDialog.getByText(/gist not found or deleted/i)).toBeVisible();

    // 2. Manual add: valid gist URL is tracked and shows in the Gists view
    await repoInput.fill(`https://gist.github.com/octocat/${MANUAL_GIST_ID}`);
    await addDialog.getByRole("button", { name: "Add repository" }).click();
    await expect(addDialog).toBeHidden();
    await expect(gistsEntry).toContainText("1");
    await gistsEntry.click();
    const gistCard = (text: string) => page.locator('[data-testid^="repo-card-"]').filter({ hasText: text });
    await expect(gistCard("Manual gist notes")).toBeVisible();
    await expect(gistCard("Manual gist notes").getByText("Gist", { exact: true })).toBeVisible();
    await expect(gistCard("Manual gist notes").getByRole("link", { name: "1111111" })).toBeVisible();

    // 3. Starred gist appears after Sync now, silently bootstrapped as Seen
    starredGistNames = [STARRED_GIST_ID];
    await page.getByRole("button", { name: /Sync now/i }).click();
    await expect(gistsEntry).toContainText("2", { timeout: 15000 });
    await expect(gistCard("Starred shell helpers")).toBeVisible();
    await expect(gistCard("Starred shell helpers").getByLabel("Seen")).toBeVisible();

    // 4. A new revision turns the gist Unread with the new revision label
    fakeGists[STARRED_GIST_ID].pushedAt = hoursAgo(1);
    fakeGists[STARRED_GIST_ID].commits.unshift({
      version: "3333333cccccccccccccccccccccccccccccccc",
      committedAt: hoursAgo(1),
      additions: 5,
      deletions: 1,
    });
    await page.getByRole("button", { name: /Sync now/i }).click();
    await expect(gistCard("Starred shell helpers").getByLabel("Unread")).toBeVisible({ timeout: 15000 });
    await expect(gistCard("Starred shell helpers").getByRole("link", { name: "3333333" })).toBeVisible();
    await expect(gistCard("Starred shell helpers").getByText("Revision", { exact: true })).toBeVisible();

    // 5. Drawer: files, no Track Mode controls; Exclude then Restore from the Excluded view
    await gistCard("Starred shell helpers").getByRole("button", { name: "Details" }).click();
    const drawer = page.getByRole("dialog", { name: `hubot/${STARRED_GIST_ID} details` });
    await expect(drawer).toBeVisible();
    await expect(drawer.getByText("helpers.sh")).toBeVisible();
    await expect(drawer.getByLabel("Track Mode")).toHaveCount(0);
    await expect(drawer.getByLabel("Branch override")).toHaveCount(0);
    await drawer.getByRole("button", { name: "Exclude" }).click();
    await expect(drawer).toBeHidden();
    await expect(gistsEntry).toContainText("1");
    const excludedEntry = sidebar.getByRole("button", { name: /Excluded/i });
    await expect(excludedEntry).toContainText("1");
    await excludedEntry.click();
    const excludedView = page.getByRole("region", { name: "Excluded Repos" });
    await expect(excludedView.getByText(`hubot/${STARRED_GIST_ID}`)).toBeVisible();
    await expect(excludedView.getByText("Gist", { exact: true })).toBeVisible();
    await excludedView.getByRole("button", { name: `Restore hubot/${STARRED_GIST_ID}` }).click();
    await expect(excludedView.getByRole("status")).toContainText("3333333");
    await expect(gistsEntry).toContainText("2");

    // 6. Phone viewport: Gists view and Add dialog have zero horizontal overflow
    await page.setViewportSize({ width: 375, height: 812 });
    await page.getByRole("button", { name: "Menu" }).click();
    const mobileMenu = page.getByRole("dialog", { name: "Navigation menu" });
    await expect(mobileMenu.getByRole("button", { name: /Gists/i })).toBeVisible();
    await mobileMenu.getByRole("button", { name: /Gists/i }).click();
    await expect(gistCard("Manual gist notes")).toBeVisible();
    const gistsOverflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }));
    expect(gistsOverflow.scrollWidth).toBe(gistsOverflow.innerWidth);

    await gistCard("Manual gist notes").getByRole("button", { name: "Details" }).click();
    const phoneDrawer = page.getByRole("dialog", { name: `octocat/${MANUAL_GIST_ID} details` });
    await expect(phoneDrawer.getByText("notes.md")).toBeVisible();
    const drawerOverflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }));
    expect(drawerOverflow.scrollWidth).toBe(drawerOverflow.innerWidth);
    await phoneDrawer.getByRole("button", { name: "Close drawer" }).click();
    await expect(phoneDrawer).toBeHidden();

    await page.getByRole("button", { name: "Add repo" }).click();
    const phoneAdd = page.getByRole("dialog", { name: "Add Tracked Repo" });
    await phoneAdd.getByLabel(/Repository/i).fill(`https://gist.github.com/octocat/${MANUAL_GIST_ID}`);
    const addOverflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }));
    expect(addOverflow.scrollWidth).toBe(addOverflow.innerWidth);

    await context.close();
  });

  test("6. Server-side pagination: 300 default, 50/page navigation, ?page=2 reload, Compact continuity, cross-page bulk seen, lazy Notifications projection & mobile overflow", async ({
    browser,
  }) => {
    // Seed 45 extra repos in fake GitHub so total visible items exceed 50 (spans 2 pages at 50/page)
    for (let i = 1; i <= 45; i++) {
      const slug = `acme/paged-${String(i).padStart(3, "0")}`;
      repoNodes[slug] = {
        nameWithOwner: slug,
        description: `Paginated test repo ${i}`,
        url: `https://github.com/${slug}`,
        stargazerCount: 50 + i,
        isArchived: false,
        isPrivate: false,
        primaryLanguage: { name: "Go" },
        releases: {
          nodes: [
            {
              tagName: `v1.0.${i}`,
              name: `Paged ${i}`,
              description: "## Notes\n\n- Detailed release markdown that /api/feed must strip",
              url: `https://github.com/${slug}/releases/tag/v1.0.${i}`,
              isDraft: false,
              isPrerelease: false,
              publishedAt: hoursAgo(2),
              createdAt: hoursAgo(2),
            },
          ],
        },
        defaultBranchRef: {
          name: "main",
          target: {
            abbreviatedOid: "def5678",
            messageHeadline: "chore: init",
            committedDate: hoursAgo(2),
            commitUrl: `https://github.com/${slug}/commit/def5678`,
          },
        },
      };
    }

    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();

    // Create the 45 extra P3 repos via authenticated API
    for (let i = 1; i <= 45; i++) {
      const slug = `acme/paged-${String(i).padStart(3, "0")}`;
      const res = await context.request.post(`${baseUrl}/api/repos`, {
        headers: { Authorization: "Bearer e2e-secret", "Content-Type": "application/json" },
        data: {
          repo: slug,
          group: "dev",
          priority: i === 1 ? 1 : 3,
          track_mode: "auto",
          include_prereleases: false,
        },
      });
      expect(res.ok()).toBe(true);
    }

    const syncRes = await context.request.post(`${baseUrl}/api/sync`, {
      headers: { Authorization: "Bearer e2e-secret" },
    });
    expect(syncRes.ok()).toBe(true);

    // Verify /api/feed defaults to page_size=300 and omits latest.body
    const rawFeedRes = await context.request.get(`${baseUrl}/api/feed`, {
      headers: { Authorization: "Bearer e2e-secret" },
    });
    expect(rawFeedRes.ok()).toBe(true);
    const rawFeed = (await rawFeedRes.json()) as {
      pagination: { page: number; page_size: number; total_items: number; total_pages: number };
      repos: Array<{ full_name: string; latest?: { body?: string } }>;
    };
    expect(rawFeed.pagination.page).toBe(1);
    expect(rawFeed.pagination.page_size).toBe(300);
    expect(rawFeed.pagination.total_items).toBeGreaterThan(50);
    for (const r of rawFeed.repos) {
      expect(r.latest?.body ?? "").toBe("");
    }
    const totalVisible = rawFeed.pagination.total_items;

    await page.goto(baseUrl);
    await page.getByPlaceholder("Enter AUTH_TOKEN").fill("e2e-secret");
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByRole("region", { name: "Key metrics" })).toBeVisible();

    const perPageSelect = page.getByLabel("Items per page");
    await expect(perPageSelect).toHaveValue("300");
    await expect(page.getByTestId("pagination-summary")).toContainText(`Showing 1–${totalVisible} of ${totalVisible}`);

    // Switch to 50 per page -> Showing 1–50 of N, go to Page 2 (?page=2)
    await perPageSelect.selectOption("50");
    await expect(page.getByTestId("pagination-summary")).toContainText(`Showing 1–50 of ${totalVisible}`);
    await page.getByRole("button", { name: "Page 2" }).click();
    await expect(page).toHaveURL(/\?page=2/);
    await expect(page.getByTestId("pagination-summary")).toContainText(`Showing 51–${totalVisible} of ${totalVisible}`);

    // Switch to Compact mode and verify continuous global index starts at 51
    await page.getByRole("button", { name: "Compact" }).click();
    const firstPage2Index = page.locator('[data-testid^="repo-row-index-"]').first();
    await expect(firstPage2Index).toHaveText("51");

    // Reload browser -> persists ?page=2 and page_size=50
    await page.reload();
    await expect(page).toHaveURL(/\?page=2/);
    await expect(page.getByLabel("Items per page")).toHaveValue("50");
    await expect(page.getByTestId("pagination-summary")).toContainText(`Showing 51–${totalVisible} of ${totalVisible}`);

    // Applying a filter resets back to page 1 and removes ?page=2
    await page.getByRole("button", { name: "P1", exact: true }).click();
    await expect(page).not.toHaveURL(/\?page=/);
    await page.getByRole("button", { name: "Reset" }).click();
    await expect(page.getByTestId("pagination-summary")).toContainText(`Showing 1–50 of ${totalVisible}`);

    // DetailDrawer still renders full Markdown body from /api/repos/:id/updates
    await page.getByRole("button", { name: "acme/paged-001", exact: true }).click();
    const drawer = page.getByRole("dialog", { name: "acme/paged-001 details" });
    await expect(drawer.getByText(/Detailed release markdown that \/api\/feed must strip/i)).toBeVisible();
    await drawer.getByRole("button", { name: "Close drawer" }).click();
    await expect(drawer).toBeHidden();

    // Open NotificationsModal while on page 1 -> can find and pin acme/paged-045 from page 2
    await page.getByRole("button", { name: "Notifications" }).click();
    const notifDialog = page.getByRole("dialog", { name: "Notifications" });
    await notifDialog.getByRole("button", { name: "Add channel" }).click();
    await notifDialog.getByRole("button", { name: "Filtered" }).click();
    await notifDialog.getByLabel("Filter specific repos").fill("paged-045");
    const page2Pin = notifDialog.getByRole("checkbox", { name: /acme\/paged-045/i });
    await expect(page2Pin).toBeVisible();
    await page2Pin.check();
    await expect(notifDialog.getByText(/Matches 1 repo\b/i)).toBeVisible();
    await notifDialog.getByRole("button", { name: "Close" }).click();
    await expect(notifDialog).toBeHidden();

    // Cross-page Mark filtered seen marks all unread across both pages
    const markAllBtn = page.getByRole("button", { name: /Mark seen \(\d+\)/i });
    await markAllBtn.click();
    await expect(page.getByRole("button", { name: "Mark seen (0)" })).toBeDisabled();
    const kpiSection = page.getByRole("region", { name: "Key metrics" });
    await expect(kpiSection.getByRole("button", { name: /Total Unread/i })).toContainText("0");

    // Phone 375x812 viewport with PaginationBar visible has zero horizontal overflow
    await page.setViewportSize({ width: 375, height: 812 });
    await expect(page.getByTestId("pagination-summary")).toBeVisible();
    const phoneOverflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }));
    expect(phoneOverflow.scrollWidth).toBe(phoneOverflow.innerWidth);

    await context.close();
  });

  test("7. Star Count display across Compact/Cards/Detail Drawer, Stars ↓/↑ sorting with Tracked Gists last, and 375px mobile overflow", async ({
    browser,
  }) => {
    repoNodes["owner/zero-star-e2e"] = {
      nameWithOwner: "owner/zero-star-e2e",
      description: "Zero-star repository for ascending sort E2E",
      url: "https://github.com/owner/zero-star-e2e",
      stargazerCount: 0,
      isArchived: false,
      isPrivate: false,
      primaryLanguage: { name: "Go" },
      releases: {
        nodes: [
          {
            tagName: "v0.1.0",
            name: "v0.1.0",
            description: "Initial zero-star release",
            url: "https://github.com/owner/zero-star-e2e/releases/tag/v0.1.0",
            isDraft: false,
            isPrerelease: false,
            publishedAt: hoursAgo(5),
            createdAt: hoursAgo(5),
          },
        ],
      },
    };

    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();

    const addZeroRes = await context.request.post(`${baseUrl}/api/repos`, {
      headers: { Authorization: "Bearer e2e-secret", "Content-Type": "application/json" },
      data: {
        repo: "owner/zero-star-e2e",
        group: "dev",
        priority: 3,
        track_mode: "auto",
        include_prereleases: false,
      },
    });
    expect(addZeroRes.ok()).toBe(true);
    const syncRes = await context.request.post(`${baseUrl}/api/sync`, {
      headers: { Authorization: "Bearer e2e-secret" },
    });
    expect(syncRes.ok()).toBe(true);

    await page.goto(baseUrl);
    await page.getByPlaceholder("Enter AUTH_TOKEN").fill("e2e-secret");
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByRole("region", { name: "Key metrics" })).toBeVisible();

    // Cards mode shows Star Count with exact tooltip and explicit ★ 0, omitted on Tracked Gists
    const uvCard = page.locator('[data-testid^="repo-card-"]').filter({ hasText: "astral-sh/uv" });
    await expect(uvCard.locator('[data-testid^="repo-stars-"]')).toHaveText("★ 41k");
    await expect(uvCard.locator('[data-testid^="repo-stars-"]')).toHaveAttribute("title", "41,000 stars");

    const zeroCard = page.locator('[data-testid^="repo-card-"]').filter({ hasText: "owner/zero-star-e2e" });
    await expect(zeroCard.locator('[data-testid^="repo-stars-"]')).toHaveText("★ 0");
    await expect(zeroCard.locator('[data-testid^="repo-stars-"]')).toHaveAttribute("title", "0 stars");

    const manualGistCard = page.locator('[data-testid^="repo-card-"]').filter({ hasText: "Manual gist notes" });
    await expect(manualGistCard.locator('[data-testid^="repo-stars-"]')).toHaveCount(0);

    // Switch to Compact mode and sort by Stars ↓ then Stars ↑
    await page.getByRole("button", { name: "Compact" }).click();
    const sortGroup = page.getByRole("group", { name: "Sort order" });
    await sortGroup.getByRole("button", { name: /^Stars/i }).click();

    const rows = page.locator('[data-testid^="repo-row-"]:not([data-testid^="repo-row-index-"])');
    await expect(rows.first()).toContainText("astral-sh/uv");
    await expect(rows.first().locator('[data-testid^="repo-stars-"]')).toHaveText("★ 41k");
    const countDesc = await rows.count();
    await expect(rows.nth(countDesc - 2)).toContainText("Gist");
    await expect(rows.last()).toContainText("Gist");

    // Click Stars again -> ascending puts ★ 0 repo first while Tracked Gists remain last
    await sortGroup.getByRole("button", { name: /Stars descending/i }).click();
    await expect(sortGroup.getByRole("button", { name: /Stars ascending/i })).toHaveAttribute("aria-pressed", "true");
    await expect(rows.first()).toContainText("owner/zero-star-e2e");
    await expect(rows.first().locator('[data-testid^="repo-stars-"]')).toHaveText("★ 0");
    const countAsc = await rows.count();
    await expect(rows.nth(countAsc - 2)).toContainText("Gist");
    await expect(rows.last()).toContainText("Gist");

    // Detail Drawer shows exact comma-formatted Star Count on repo and omits it on Tracked Gist
    await page.getByRole("button", { name: "astral-sh/uv", exact: true }).click();
    const uvDrawer = page.getByRole("dialog", { name: "astral-sh/uv details" });
    await expect(uvDrawer.getByTestId("drawer-repo-stars")).toHaveText("★ 41,000");
    await uvDrawer.getByRole("button", { name: "Close drawer" }).click();
    await expect(uvDrawer).toBeHidden();

    await rows.last().getByRole("button").first().click();
    const gistDrawer = page.getByRole("dialog", { name: /details$/i });
    await expect(gistDrawer).toBeVisible();
    await expect(gistDrawer.getByTestId("drawer-repo-stars")).toHaveCount(0);
    await gistDrawer.getByRole("button", { name: "Close drawer" }).click();
    await expect(gistDrawer).toBeHidden();

    // Phone 375x812 viewport in Compact mode sorted by Stars ↑ has zero horizontal overflow
    await page.setViewportSize({ width: 375, height: 812 });
    await expect(rows.first()).toBeVisible();
    const phoneOverflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }));
    expect(phoneOverflow.scrollWidth).toBe(phoneOverflow.innerWidth);

    await context.close();
  });
});

test.describe("Real-Binary App Release Notification E2E", () => {
  test("versioned Go binary surfaces App Release banner, copies upgrade command, displays version in Settings, and persists Dismiss at 1440x900 & 375x812", async ({
    browser,
  }) => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "foss-tracker-release-e2e-"));
    const versionedBin = path.join(tmpRoot, "foss-tracker-v010");
    let mockGhSrv: http.Server | undefined;
    let proc: ChildProcess | undefined;

    try {
      execSync("pnpm build:web", { cwd: REPO_ROOT, stdio: "inherit" });
      execSync(
        `go build -ldflags="-X github.com/HungNth/foss-tracker/internal/buildinfo.Version=v0.1.0" -o ${versionedBin} ./cmd/server`,
        {
          cwd: REPO_ROOT,
          env: { ...process.env, CGO_ENABLED: "0" },
          stdio: "inherit",
        }
      );

      mockGhSrv = http.createServer((req, res) => {
        if (req.method === "GET" && (req.url ?? "").startsWith("/repos/HungNth/foss-tracker/releases")) {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify([
              {
                tag_name: "v0.2.0",
                html_url: "https://github.com/HungNth/foss-tracker/releases/tag/v0.2.0",
                draft: false,
                prerelease: false,
                published_at: "2026-12-08T09:00:00Z",
              },
            ])
          );
          return;
        }
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ data: { viewer: { starredRepositories: { pageInfo: { hasNextPage: false, endCursor: "" }, nodes: [] } } }, errors: [] }));
      });
      await new Promise<void>((resolve) => mockGhSrv!.listen(0, "127.0.0.1", resolve));
      const ghPort = (mockGhSrv.address() as { port: number }).port;

      const apiPort = await new Promise<number>((resolve) => {
        const s = http.createServer();
        s.listen(0, "127.0.0.1", () => {
          const p = (s.address() as { port: number }).port;
          s.close(() => resolve(p));
        });
      });
      const url = `http://127.0.0.1:${apiPort}`;
      const seedYaml = path.join(tmpRoot, "config.yaml");
      fs.writeFileSync(
        seedYaml,
        `schedule_hours: 3
stars:
  enabled: false
  default_group: core
  default_priority: 2
  exclude_private: true
groups:
  - id: core
    name: Core Apps
    order: 1
repos: []
`
      );

      proc = spawn(versionedBin, [], {
        env: {
          ...process.env,
          DB_PATH: path.join(tmpRoot, "release-e2e.db"),
          CONFIG_PATH: seedYaml,
          LISTEN_ADDR: `127.0.0.1:${apiPort}`,
          GITHUB_TOKEN: "e2e-gh-token",
          GITHUB_GRAPHQL_URL: `http://127.0.0.1:${ghPort}`,
          APP_UPDATE_CHECK: "true",
        },
        stdio: "inherit",
      });

      for (let i = 0; i < 40; i++) {
        try {
          const r = await fetch(`${url}/api/health`);
          if (r.ok) {
            const health = (await r.json()) as { status: string; version: string };
            expect(health).toEqual({ status: "ok", version: "v0.1.0" });
            break;
          }
        } catch {
          // retry
        }
        await new Promise((r) => setTimeout(r, 150));
      }

      // Wait until initial async App Release check populates cached v0.2.0
      for (let i = 0; i < 40; i++) {
        const f = (await (await fetch(`${url}/api/feed`)).json()) as {
          app_release?: { latest_version?: string; update_available?: boolean };
        };
        if (f.app_release?.update_available && f.app_release.latest_version === "v0.2.0") break;
        await new Promise((r) => setTimeout(r, 100));
      }

      const context = await browser.newContext({
        viewport: { width: 1440, height: 900 },
        permissions: ["clipboard-read", "clipboard-write"],
      });
      const page = await context.newPage();
      await page.goto(url);

      const banner = page.getByTestId("app-release-banner");
      await expect(banner).toBeVisible();
      await expect(banner).toContainText("v0.1.0 → v0.2.0");
      await expect(banner.getByRole("link", { name: /View release/i })).toHaveAttribute(
        "href",
        "https://github.com/HungNth/foss-tracker/releases/tag/v0.2.0"
      );

      await banner.getByRole("button", { name: /Copy upgrade cmd/i }).click();
      await expect(banner.getByText("Copied")).toBeVisible();
      const copied = await page.evaluate(() => navigator.clipboard.readText());
      expect(copied).toBe("docker compose pull && docker compose up -d");

      // Settings shows running server version + latest link
      await page.getByRole("button", { name: "Settings", exact: true }).click();
      const settingsDialog = page.getByRole("dialog", { name: "Settings" });
      await expect(settingsDialog.getByText("Server version")).toBeVisible();
      await expect(settingsDialog.getByText("v0.1.0")).toBeVisible();
      await expect(settingsDialog.getByRole("link", { name: /Latest:\s*v0\.2\.0/i })).toBeVisible();
      await settingsDialog.getByRole("button", { name: "Close" }).click();
      await expect(settingsDialog).toBeHidden();

      // Mobile 375x812 viewport holds cleanly with zero horizontal overflow while banner is visible
      await page.setViewportSize({ width: 375, height: 812 });
      await expect(banner).toBeVisible();
      const overflow = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      }));
      expect(overflow.scrollWidth).toBe(overflow.innerWidth);

      // Dismiss hides banner across reload
      await banner.getByRole("button", { name: /Dismiss/i }).click();
      await expect(banner).toBeHidden();
      await page.reload();
      await expect(page.getByRole("region", { name: "Key metrics" })).toBeVisible();
      await expect(page.getByTestId("app-release-banner")).toBeHidden();

      await context.close();
    } finally {
      proc?.kill("SIGTERM");
      mockGhSrv?.closeAllConnections?.();
      mockGhSrv?.close();
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });
});

test.describe("Real-Binary 404 Starred Repo Retention & Sync Error Windows E2E", () => {
  test("retains a vanished 404 starred repo with Update History, shows failure windows across views, and deletes cleanly", async ({
    browser,
  }) => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "foss-tracker-404-e2e-"));
    const binPath = path.join(tmpRoot, "foss-tracker-404");
    let mockGhSrv: http.Server | undefined;
    let proc: ChildProcess | undefined;
    let vanishRepo = false;

    try {
      execSync("pnpm build:web", { cwd: REPO_ROOT, stdio: "inherit" });
      execSync(`go build -o ${binPath} ./cmd/server`, {
        cwd: REPO_ROOT,
        env: { ...process.env, CGO_ENABLED: "0" },
        stdio: "inherit",
      });

      mockGhSrv = http.createServer(async (req, res) => {
        const urlPath = req.url ?? "";
        if (req.method === "GET" && urlPath.startsWith("/gists/starred")) {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify([]));
          return;
        }
        const chunks: Buffer[] = [];
        for await (const chunk of req) chunks.push(chunk as Buffer);
        const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}") as { query?: string };
        const q = body.query ?? "";
        const data: Record<string, unknown> = {};

        if (q.includes("StarredRepos")) {
          data.viewer = {
            starredRepositories: {
              pageInfo: { hasNextPage: false, endCursor: "" },
              nodes: vanishRepo ? [] : [{ nameWithOwner: "alice/vanish-star", isPrivate: false }],
            },
          };
        } else if (q.includes("BatchRepos")) {
          const matches = [...q.matchAll(/(r\d+):\s*repository\(owner:\s*"([^"]+)",\s*name:\s*"([^"]+)"\)/g)];
          for (const [, alias, owner, name] of matches) {
            if (owner === "alice" && name === "vanish-star" && !vanishRepo) {
              data[alias] = {
                nameWithOwner: "alice/vanish-star",
                description: "Vanishing starred repository",
                url: "https://github.com/alice/vanish-star",
                stargazerCount: 320,
                isArchived: false,
                isPrivate: false,
                primaryLanguage: { name: "Go" },
                releases: {
                  nodes: [
                    {
                      tagName: "v1.2.3",
                      name: "Release v1.2.3",
                      description: "Cached release notes preserved after 404.",
                      url: "https://github.com/alice/vanish-star/releases/tag/v1.2.3",
                      isDraft: false,
                      isPrerelease: false,
                      publishedAt: "2026-12-09T09:00:00Z",
                    },
                  ],
                },
              };
            } else {
              data[alias] = null;
            }
          }
        }
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ data, errors: [] }));
      });
      await new Promise<void>((resolve) => mockGhSrv!.listen(0, "127.0.0.1", resolve));
      const ghPort = (mockGhSrv.address() as { port: number }).port;

      const apiPort = await new Promise<number>((resolve) => {
        const s = http.createServer();
        s.listen(0, "127.0.0.1", () => {
          const p = (s.address() as { port: number }).port;
          s.close(() => resolve(p));
        });
      });
      const url = `http://127.0.0.1:${apiPort}`;
      const seedYaml = path.join(tmpRoot, "config.yaml");
      fs.writeFileSync(
        seedYaml,
        `schedule_hours: 3
stars:
  enabled: true
  default_group: stars
  default_priority: 3
  exclude_private: true
groups:
  - id: stars
    name: GitHub Stars
    order: 99
repos: []
`
      );

      proc = spawn(binPath, [], {
        env: {
          ...process.env,
          DB_PATH: path.join(tmpRoot, "404-e2e.db"),
          CONFIG_PATH: seedYaml,
          LISTEN_ADDR: `127.0.0.1:${apiPort}`,
          GITHUB_TOKEN: "e2e-gh-token",
          GITHUB_GRAPHQL_URL: `http://127.0.0.1:${ghPort}`,
        },
        stdio: "inherit",
      });

      for (let i = 0; i < 40; i++) {
        try {
          const r = await fetch(`${url}/api/health`);
          if (r.ok) break;
        } catch {
          // retry
        }
        await new Promise((r) => setTimeout(r, 150));
      }

      // Sync 1 (healthy) -> Sync 2 (alice/vanish-star dropped from Stars & 404)
      const sync1 = await fetch(`${url}/api/sync`, { method: "POST" });
      expect(sync1.ok).toBe(true);
      vanishRepo = true;
      const sync2 = await fetch(`${url}/api/sync`, { method: "POST" });
      expect(sync2.ok).toBe(true);

      const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const page = await context.newPage();
      await page.goto(url);

      const kpiSection = page.getByRole("region", { name: "Key metrics" });
      await expect(kpiSection.getByRole("button", { name: /Sync Errors/i })).toContainText("1");
      await kpiSection.getByRole("button", { name: /Sync Errors/i }).click();

      // Cards mode: retained 404 starred repo with badge + failure window
      const card = page.getByTestId("repo-card-1");
      await expect(card).toContainText("alice/vanish-star");
      await expect(page.getByTestId("repo-error-badge-1")).toHaveText("Not found (404)");
      const windowLine = page.getByTestId("repo-error-window-1");
      await expect(windowLine).toContainText("Missing since");
      await expect(windowLine).toContainText("Last OK");

      // Compact mode: Not found badge + exact tooltip
      await page.getByRole("button", { name: "Compact" }).click();
      const compactBadge = page.getByTestId("repo-error-badge-1");
      await expect(compactBadge).toContainText("Not found");
      const tip = await compactBadge.getAttribute("title");
      expect(tip).toContain("Detected:");
      expect(tip).toContain("Last OK:");

      // Detail Drawer: 3 timestamps + preserved Update History -> Delete cleans up
      await page.getByTestId("repo-row-1").getByRole("button", { name: "alice/vanish-star" }).click();
      const drawer = page.getByRole("dialog", { name: "alice/vanish-star details" });
      const callout = drawer.getByTestId("drawer-error-callout");
      await expect(callout).toContainText("Repository unavailable (404)");
      await expect(callout).toContainText("Last accessible");
      await expect(callout).not.toContainText("Never");
      await expect(callout).toContainText("First detected");
      await expect(callout).toContainText("Last checked");
      await expect(drawer).toContainText("Release v1.2.3");

      await drawer.getByRole("button", { name: "Delete" }).click();
      const confirmDialog = page.getByRole("dialog", { name: "Confirm delete repository" });
      await confirmDialog.getByRole("button", { name: "Delete repo" }).click();
      await expect(kpiSection.getByRole("button", { name: /Sync Errors/i })).toContainText("0");

      await context.close();
    } finally {
      proc?.kill("SIGTERM");
      mockGhSrv?.closeAllConnections?.();
      mockGhSrv?.close();
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });
});

test.describe("Real-Binary Homepage URL Sync/Override & Sidebar Group Counts E2E", () => {
  test("displays total + unread Sidebar Group counts (Desktop & 375px Mobile) and syncs/edits/resets homepage URL only in Detail Drawer", async ({
    browser,
  }) => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "foss-tracker-hp-e2e-"));
    const binPath = path.join(tmpRoot, "foss-tracker-hp");
    let mockGhSrv: http.Server | undefined;
    let proc: ChildProcess | undefined;
    let upstreamHomepage = "https://site-one.example.dev/";

    try {
      execSync("pnpm build:web", { cwd: REPO_ROOT, stdio: "inherit" });
      execSync(`go build -o ${binPath} ./cmd/server`, {
        cwd: REPO_ROOT,
        env: { ...process.env, CGO_ENABLED: "0" },
        stdio: "inherit",
      });

      mockGhSrv = http.createServer(async (req, res) => {
        const urlPath = req.url ?? "";
        if (req.method === "GET" && urlPath.startsWith("/gists/starred")) {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify([]));
          return;
        }
        const chunks: Buffer[] = [];
        for await (const chunk of req) chunks.push(chunk as Buffer);
        const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}") as { query?: string };
        const q = body.query ?? "";
        const data: Record<string, unknown> = {};

        if (q.includes("StarredRepos")) {
          data.viewer = {
            starredRepositories: { pageInfo: { hasNextPage: false, endCursor: "" }, nodes: [] },
          };
        } else if (q.includes("BatchRepos")) {
          const matches = [...q.matchAll(/(r\d+):\s*repository\(owner:\s*"([^"]+)",\s*name:\s*"([^"]+)"\)/g)];
          for (const [, alias, owner, name] of matches) {
            const full = `${owner}/${name}`;
            if (full === "org/alpha") {
              data[alias] = {
                nameWithOwner: "org/alpha",
                description: "Alpha with homepage",
                url: "https://github.com/org/alpha",
                homepageUrl: upstreamHomepage,
                stargazerCount: 800,
                releases: {
                  nodes: [
                    {
                      tagName: "v1.0.0",
                      name: "v1.0.0",
                      url: "https://github.com/org/alpha/releases/tag/v1.0.0",
                      isDraft: false,
                      isPrerelease: false,
                      publishedAt: new Date(Date.now() - 2 * 3600 * 1000).toISOString(),
                    },
                  ],
                },
              };
            } else if (full === "org/beta") {
              data[alias] = {
                nameWithOwner: "org/beta",
                description: "Beta read tool",
                url: "https://github.com/org/beta",
                homepageUrl: "",
                stargazerCount: 150,
                releases: {
                  nodes: [
                    {
                      tagName: "v0.4.0",
                      name: "v0.4.0",
                      url: "https://github.com/org/beta/releases/tag/v0.4.0",
                      isDraft: false,
                      isPrerelease: false,
                      publishedAt: new Date(Date.now() - 30 * 24 * 3600 * 1000).toISOString(),
                    },
                  ],
                },
              };
            } else {
              data[alias] = null;
            }
          }
        }
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ data, errors: [] }));
      });
      await new Promise<void>((resolve) => mockGhSrv!.listen(0, "127.0.0.1", resolve));
      const ghPort = (mockGhSrv.address() as { port: number }).port;

      const apiPort = await new Promise<number>((resolve) => {
        const s = http.createServer();
        s.listen(0, "127.0.0.1", () => {
          const p = (s.address() as { port: number }).port;
          s.close(() => resolve(p));
        });
      });
      const url = `http://127.0.0.1:${apiPort}`;
      const seedYaml = path.join(tmpRoot, "config.yaml");
      fs.writeFileSync(
        seedYaml,
        `schedule_hours: 3
stars:
  enabled: false
  default_group: stars
  default_priority: 3
  exclude_private: true
groups:
  - id: tools
    name: Tools
    order: 1
  - id: stars
    name: GitHub Stars
    order: 99
repos:
  - repo: org/alpha
    group: tools
    priority: 1
  - repo: org/beta
    group: tools
    priority: 2
`
      );

      proc = spawn(binPath, [], {
        env: {
          ...process.env,
          DB_PATH: path.join(tmpRoot, "hp-e2e.db"),
          CONFIG_PATH: seedYaml,
          LISTEN_ADDR: `127.0.0.1:${apiPort}`,
          GITHUB_TOKEN: "e2e-gh-token",
          GITHUB_GRAPHQL_URL: `http://127.0.0.1:${ghPort}`,
        },
        stdio: "inherit",
      });

      for (let i = 0; i < 40; i++) {
        try {
          const r = await fetch(`${url}/api/health`);
          if (r.ok) break;
        } catch {
          // retry
        }
        await new Promise((r) => setTimeout(r, 150));
      }

      const sync1 = await fetch(`${url}/api/sync`, { method: "POST" });
      expect(sync1.ok).toBe(true);

      const context = await browser.newContext({
        viewport: { width: 1440, height: 900 },
        permissions: ["clipboard-read", "clipboard-write"],
      });
      const page = await context.newPage();
      await page.goto(url);

      // 1. Sidebar Group shows total=2 and ↑ unread=1; GitHub Stars shows total=0 without unread badge (Desktop & 375px Mobile)
      const sidebar = page.getByRole("complementary", { name: "Feed navigation" });
      await expect(sidebar.getByTestId("sidebar-group-total-tools")).toHaveText("2");
      await expect(sidebar.getByTestId("sidebar-group-unread-tools")).toHaveText("1");
      await expect(sidebar.getByTestId("sidebar-group-total-stars")).toHaveText("0");
      await expect(sidebar.getByTestId("sidebar-group-unread-stars")).toHaveCount(0);

      await page.setViewportSize({ width: 375, height: 812 });
      await page.getByRole("button", { name: "Menu" }).click();
      const mobileBeforeSeen = page.getByRole("dialog", { name: "Navigation menu" });
      await expect(mobileBeforeSeen.getByTestId("mobile-group-total-tools")).toHaveText("2");
      await expect(mobileBeforeSeen.getByTestId("mobile-group-unread-tools")).toHaveText("1");
      await expect(mobileBeforeSeen.getByTestId("mobile-group-total-stars")).toHaveText("0");
      await expect(mobileBeforeSeen.getByTestId("mobile-group-unread-stars")).toHaveCount(0);
      const overflowUnread = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      }));
      expect(overflowUnread.scrollWidth).toBe(overflowUnread.innerWidth);
      await page.keyboard.press("Escape");
      await page.setViewportSize({ width: 1440, height: 900 });

      // 2. Homepage URL omitted on Cards & Compact
      await expect(page.getByTestId("repo-card-1")).not.toContainText("site-one.example.dev");
      await page.getByRole("button", { name: "Compact" }).click();
      await expect(page.getByTestId("repo-row-1")).not.toContainText("site-one.example.dev");

      // 3. Detail Drawer displays read-first clickable Website URL, copies URL, toggles inline Edit, survives Sync Run + reload, and resets cleanly
      await page.getByTestId("repo-row-1").getByRole("button", { name: "org/alpha" }).click();
      const drawer = page.getByRole("dialog", { name: "org/alpha details" });
      await expect(drawer.getByTestId("drawer-repo-homepage")).toHaveAttribute("href", "https://site-one.example.dev/");
      await expect(drawer.getByTestId("drawer-repo-homepage")).toHaveText("site-one.example.dev");
      await expect(drawer.getByTestId("drawer-website-link")).toHaveAttribute("href", "https://site-one.example.dev/");
      await expect(drawer.getByTestId("drawer-website-link")).toHaveAttribute("target", "_blank");
      await expect(drawer.getByTestId("drawer-website-source")).toHaveText("GitHub");

      await drawer.getByRole("button", { name: "Copy website URL" }).click();
      await expect(drawer.getByRole("button", { name: "Copied website URL" })).toBeVisible();
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("https://site-one.example.dev/");

      // 375px mobile inside Detail Drawer: read mode and inline edit mode have zero horizontal overflow
      await page.setViewportSize({ width: 375, height: 812 });
      const drawerReadOverflow = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      }));
      expect(drawerReadOverflow.scrollWidth).toBe(drawerReadOverflow.innerWidth);

      await drawer.getByRole("button", { name: "Edit website URL" }).click();
      const drawerEditOverflow = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      }));
      expect(drawerEditOverflow.scrollWidth).toBe(drawerEditOverflow.innerWidth);

      await page.setViewportSize({ width: 1440, height: 900 });
      await drawer.getByRole("textbox", { name: "Website URL" }).fill("custom-alpha.example.org/docs");
      await drawer.getByRole("button", { name: "Save website URL" }).click();
      await expect(drawer.getByTestId("drawer-website-link")).toHaveAttribute("href", "https://custom-alpha.example.org/docs");
      await expect(drawer.getByTestId("drawer-repo-homepage")).toHaveAttribute("href", "https://custom-alpha.example.org/docs");
      await expect(drawer.getByTestId("drawer-website-source")).toHaveText("Custom");

      // Run a second Sync Run changing upstream homepageUrl -> manual override persists across sync & reload
      upstreamHomepage = "https://upstream-v2.example.dev/";
      const sync2 = await fetch(`${url}/api/sync`, { method: "POST" });
      expect(sync2.ok).toBe(true);

      await page.reload();
      await page.getByTestId("repo-row-1").getByRole("button", { name: "org/alpha" }).click();
      const reloadedDrawer = page.getByRole("dialog", { name: "org/alpha details" });
      await expect(reloadedDrawer.getByTestId("drawer-website-link")).toHaveAttribute("href", "https://custom-alpha.example.org/docs");
      await expect(reloadedDrawer.getByTestId("drawer-website-source")).toHaveText("Custom");

      // Reset to GitHub inside Edit mode reverts back to updated upstream URL
      await reloadedDrawer.getByRole("button", { name: "Edit website URL" }).click();
      await reloadedDrawer.getByRole("button", { name: "Reset to GitHub" }).click();
      await expect(reloadedDrawer.getByTestId("drawer-website-link")).toHaveAttribute("href", "https://upstream-v2.example.dev/");
      await expect(reloadedDrawer.getByTestId("drawer-website-source")).toHaveText("GitHub");
      await expect(reloadedDrawer.getByTestId("drawer-repo-homepage")).toHaveAttribute("href", "https://upstream-v2.example.dev/");
      await reloadedDrawer.getByRole("button", { name: "Close drawer" }).click();

      // 4. Mark org/alpha seen -> Tools stays total=2 and drops ↑ unread badge across Desktop & 375px Mobile Menu with zero overflow
      await page.getByTestId("repo-row-1").getByRole("button", { name: "Seen" }).click();
      await expect(sidebar.getByTestId("sidebar-group-total-tools")).toHaveText("2");
      await expect(sidebar.getByTestId("sidebar-group-unread-tools")).toHaveCount(0);

      await page.setViewportSize({ width: 375, height: 812 });
      await page.getByRole("button", { name: "Menu" }).click();
      const menu = page.getByRole("dialog", { name: "Navigation menu" });
      await expect(menu.getByTestId("mobile-group-total-tools")).toHaveText("2");
      await expect(menu.getByTestId("mobile-group-unread-tools")).toHaveCount(0);
      const overflow = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      }));
      expect(overflow.scrollWidth).toBe(overflow.innerWidth);

      await context.close();
    } finally {
      proc?.kill("SIGTERM");
      mockGhSrv?.closeAllConnections?.();
      mockGhSrv?.close();
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });
});

test.describe("Real-Binary Star Growth in Detail Drawer E2E", () => {
  test("displays 24h/7d/30d Star Growth and sparkline in Detail Drawer (Desktop & 375px Mobile, Dark & Light), refreshes in place, handles 404 fallback, and omits for Gists", async ({
    browser,
  }) => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "foss-tracker-sg-e2e-"));
    const binPath = path.join(tmpRoot, "foss-tracker-sg");
    let mockGhSrv: http.Server | undefined;
    let proc: ChildProcess | undefined;
    let alphaDailyStars = 10;
    let breakBroken = false;
    const gistId = "fedcba9876543210fedcba9876543210";

    const buildHistoryWeeks = (dailyVal: number) => {
      const now = new Date();
      const todayUTC = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
      const dow = new Date(todayUTC).getUTCDay();
      const sunThisWeekSec = Math.floor((todayUTC - dow * 86400_000) / 1000);
      const weeks = [];
      for (let w = 0; w < 6; w++) {
        const days = [0, 0, 0, 0, 0, 0, 0];
        const limit = w === 0 ? dow + 1 : 7;
        for (let i = 0; i < limit; i++) {
          days[i] = dailyVal;
        }
        weeks.push({
          week: sunThisWeekSec - w * 7 * 86400,
          total: days.reduce((a, b) => a + b, 0),
          days,
        });
      }
      return weeks;
    };

    try {
      execSync("pnpm build:web", { cwd: REPO_ROOT, stdio: "inherit" });
      execSync(`go build -o ${binPath} ./cmd/server`, {
        cwd: REPO_ROOT,
        env: { ...process.env, CGO_ENABLED: "0" },
        stdio: "inherit",
      });

      mockGhSrv = http.createServer(async (req, res) => {
        const urlPath = (req.url ?? "").split("?")[0];
        if (req.method === "GET" && urlPath === "/repos/org/alpha/stargazers/history") {
          res.writeHead(200, { "Content-Type": "application/json", "X-RateLimit-Remaining": "4900" });
          res.end(JSON.stringify(buildHistoryWeeks(alphaDailyStars)));
          return;
        }
        if (req.method === "GET" && urlPath.startsWith("/gists/starred")) {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify([]));
          return;
        }
        if (req.method === "GET" && urlPath === `/gists/${gistId}`) {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ id: gistId, owner: { login: "octocat" } }));
          return;
        }
        if (req.method === "GET" && urlPath === `/gists/${gistId}/commits`) {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify([
              {
                version: "abcdef1234567890abcdef1234567890abcdef12",
                committed_at: new Date(Date.now() - 2 * 3600 * 1000).toISOString(),
                change_status: { additions: 3, deletions: 1, total: 4 },
              },
            ])
          );
          return;
        }

        const chunks: Buffer[] = [];
        for await (const chunk of req) chunks.push(chunk as Buffer);
        const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}") as { query?: string };
        const q = body.query ?? "";
        const data: Record<string, unknown> = {};
        const errors: Array<{ type?: string; message: string; path: string[] }> = [];

        if (q.includes("StarredRepos")) {
          data.viewer = {
            starredRepositories: { pageInfo: { hasNextPage: false, endCursor: "" }, nodes: [] },
          };
        } else if (q.includes("BatchGists")) {
          const gMatches = [...q.matchAll(/(g\d+):\s*user\(login:\s*"([^"]+)"\)\s*\{\s*gist\(name:\s*"([^"]+)"\)/g)];
          for (const [, alias, owner, id] of gMatches) {
            data[alias] = {
              gist: {
                name: id,
                description: "E2E Gist item",
                pushedAt: new Date(Date.now() - 2 * 3600 * 1000).toISOString(),
                isPublic: true,
                owner: { login: owner },
                files: [{ name: "snippet.sh", language: { name: "Shell" } }],
              },
            };
          }
        } else if (q.includes("BatchRepos")) {
          const matches = [...q.matchAll(/(r\d+):\s*repository\(owner:\s*"([^"]+)",\s*name:\s*"([^"]+)"\)/g)];
          for (const [, alias, owner, name] of matches) {
            const full = `${owner}/${name}`;
            if (full === "org/alpha") {
              data[alias] = {
                nameWithOwner: "org/alpha",
                description: "Alpha momentum repo",
                url: "https://github.com/org/alpha",
                stargazerCount: 2500,
                releases: {
                  nodes: [
                    {
                      tagName: "v1.0.0",
                      name: "Release v1.0.0",
                      url: "https://github.com/org/alpha/releases/tag/v1.0.0",
                      publishedAt: new Date(Date.now() - 3600 * 1000).toISOString(),
                    },
                  ],
                },
              };
            } else if (full === "org/broken") {
              if (breakBroken) {
                data[alias] = null;
                errors.push({ type: "NOT_FOUND", message: "Could not resolve to a Repository", path: [alias] });
              } else {
                data[alias] = {
                  nameWithOwner: "org/broken",
                  description: "Repo soon 404",
                  url: "https://github.com/org/broken",
                  stargazerCount: 400,
                  releases: {
                    nodes: [
                      {
                        tagName: "v0.9.0",
                        name: "Release v0.9.0",
                        url: "https://github.com/org/broken/releases/tag/v0.9.0",
                        publishedAt: new Date(Date.now() - 5 * 24 * 3600 * 1000).toISOString(),
                      },
                    ],
                  },
                };
              }
            } else {
              data[alias] = null;
            }
          }
        }
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ data, errors }));
      });
      await new Promise<void>((resolve) => mockGhSrv!.listen(0, "127.0.0.1", resolve));
      const ghPort = (mockGhSrv.address() as { port: number }).port;

      const apiPort = await new Promise<number>((resolve) => {
        const s = http.createServer();
        s.listen(0, "127.0.0.1", () => {
          const p = (s.address() as { port: number }).port;
          s.close(() => resolve(p));
        });
      });
      const url = `http://127.0.0.1:${apiPort}`;
      const seedYaml = path.join(tmpRoot, "config.yaml");
      fs.writeFileSync(
        seedYaml,
        `schedule_hours: 3
stars:
  enabled: false
  default_group: stars
  default_priority: 3
  exclude_private: true
groups:
  - id: tools
    name: Tools
    order: 1
  - id: stars
    name: GitHub Stars
    order: 99
repos:
  - repo: org/alpha
    group: tools
    priority: 1
  - repo: org/broken
    group: tools
    priority: 2
`
      );

      proc = spawn(binPath, [], {
        env: {
          ...process.env,
          DB_PATH: path.join(tmpRoot, "sg-e2e.db"),
          CONFIG_PATH: seedYaml,
          LISTEN_ADDR: `127.0.0.1:${apiPort}`,
          GITHUB_TOKEN: "e2e-gh-token",
          GITHUB_GRAPHQL_URL: `http://127.0.0.1:${ghPort}`,
        },
        stdio: "inherit",
      });

      for (let i = 0; i < 40; i++) {
        try {
          const r = await fetch(`${url}/api/health`);
          if (r.ok) break;
        } catch {
          // retry
        }
        await new Promise((r) => setTimeout(r, 150));
      }

      // Add Tracked Gist via API, then Sync 1 (healthy) + Sync 2 (org/broken enters 404 Sync Error state)
      const gistCreate = await fetch(`${url}/api/repos`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          repo: `https://gist.github.com/octocat/${gistId}`,
          group: "tools",
          priority: 3,
          track_mode: "commit",
        }),
      });
      expect(gistCreate.ok).toBe(true);
      await fetch(`${url}/api/sync`, { method: "POST" });
      breakBroken = true;
      await fetch(`${url}/api/sync`, { method: "POST" });

      const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const page = await context.newPage();
      await page.goto(url);

      // 1. Desktop Dark: open org/alpha Detail Drawer -> verify Star Growth placement, values, sparkline, and Refresh force reload
      await page.getByTestId("repo-card-1").getByRole("button", { name: "org/alpha" }).click();
      const drawer = page.getByRole("dialog", { name: "org/alpha details" });
      const growthCard = drawer.getByTestId("drawer-star-growth");
      await expect(growthCard).toBeVisible();
      await expect(growthCard.getByTestId("star-growth-source")).toHaveText("GitHub history");
      await expect(growthCard.getByTestId("star-growth-24h")).toContainText("+10");
      await expect(growthCard.getByTestId("star-growth-7d")).toContainText("+70");
      await expect(growthCard.getByTestId("star-growth-30d")).toContainText("+300");
      await expect(growthCard.getByTestId("star-growth-sparkline")).toBeVisible();

      // Verify Light theme renders cleanly too, and Refresh updates Star Growth in place
      await drawer.getByRole("button", { name: "Close drawer" }).click();
      await page.getByRole("button", { name: "Light theme" }).click();
      await page.getByTestId("repo-card-1").getByRole("button", { name: "org/alpha" }).click();
      alphaDailyStars = 25;
      await drawer.getByRole("button", { name: "Refresh" }).click();
      await expect(growthCard.getByTestId("star-growth-24h")).toContainText("+25");
      await expect(growthCard.getByTestId("star-growth-7d")).toContainText("+175");
      await expect(growthCard.getByTestId("star-growth-30d")).toContainText("+750");

      // 2. Phone (375x812): zero horizontal overflow with Star Growth visible
      await page.setViewportSize({ width: 375, height: 812 });
      const overflow = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      }));
      expect(overflow.scrollWidth).toBe(overflow.innerWidth);
      await drawer.getByRole("button", { name: "Close drawer" }).click();
      await page.setViewportSize({ width: 1440, height: 900 });

      // 3. 404 Sync Error repo shows honest Unavailable / — without breaking drawer
      await page.getByTestId("repo-card-2").getByRole("button", { name: "org/broken" }).click();
      const brokenDrawer = page.getByRole("dialog", { name: "org/broken details" });
      const brokenGrowth = brokenDrawer.getByTestId("drawer-star-growth");
      await expect(brokenGrowth.getByTestId("star-growth-source")).toHaveText("Unavailable");
      await expect(brokenGrowth.getByTestId("star-growth-24h")).toContainText("—");
      await expect(brokenGrowth.getByTestId("star-growth-7d")).toContainText("—");
      await expect(brokenGrowth.getByTestId("star-growth-30d")).toContainText("—");
      await brokenDrawer.getByRole("button", { name: "Close drawer" }).click();

      // 4. Tracked Gist Detail Drawer completely omits Star Growth
      await page.getByTestId("repo-card-3").getByRole("button", { name: /E2E Gist item/i }).click();
      const gistDrawer = page.getByRole("dialog", { name: `octocat/${gistId} details` });
      await expect(gistDrawer).toBeVisible();
      await expect(gistDrawer.getByTestId("drawer-star-growth")).toHaveCount(0);

      await context.close();
    } finally {
      proc?.kill("SIGTERM");
      mockGhSrv?.closeAllConnections?.();
      mockGhSrv?.close();
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });
});
