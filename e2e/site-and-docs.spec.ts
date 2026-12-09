import { expect, test } from "@playwright/test";
import { execSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SCREENSHOTS_DIR = path.join(REPO_ROOT, "docs", "screenshots");
const SITE_DIST_DIR = path.join(REPO_ROOT, "apps", "site", "dist");
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".json": "application/json; charset=utf-8",
};

async function startSubpathServer(rootDir: string, mountPrefix = "/foss-tracker") {
  const server = http.createServer((req, res) => {
    const rawPath = (req.url ?? "/").split("?")[0];
    if (!rawPath.startsWith(mountPrefix)) {
      res.writeHead(404);
      res.end("Not Found");
      return;
    }
    let rel = rawPath.slice(mountPrefix.length) || "/";
    if (rel === "/") rel = "/index.html";
    const safeRel = path.normalize(rel).replace(/^(\.\.[/\\])+/, "");
    const target = path.join(rootDir, safeRel);
    if (!target.startsWith(rootDir) || !fs.existsSync(target) || fs.statSync(target).isDirectory()) {
      res.writeHead(404);
      res.end("Not Found");
      return;
    }
    const ext = path.extname(target);
    res.writeHead(200, { "Content-Type": MIME_TYPES[ext] ?? "application/octet-stream" });
    fs.createReadStream(target).pipe(res);
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as { port: number }).port;
  return {
    baseUrl: `http://127.0.0.1:${port}${mountPrefix}/`,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections?.();
        server.close(() => resolve());
      }),
  };
}

const EXPECTED_SCREENSHOTS = [
  { file: "01-dashboard-cards-dark.png", width: 2880, height: 1800 },
  { file: "02-dashboard-cards-light.png", width: 2880, height: 1800 },
  { file: "03-dashboard-compact-dark.png", width: 2880, height: 1800 },
  { file: "04-detail-drawer.png", width: 2880, height: 1800 },
  { file: "05-tracked-gists.png", width: 2880, height: 1800 },
  { file: "06-notifications-channels.png", width: 2880, height: 1800 },
  { file: "07-settings-mcp.png", width: 2880, height: 1800 },
  { file: "08-add-repo-modal.png", width: 2880, height: 1800 },
  { file: "09-manage-groups-modal.png", width: 2880, height: 1800 },
  { file: "10-excluded-repos.png", width: 2880, height: 1800 },
  { file: "11-mobile-responsive.png", width: 750, height: 1624 },
  { file: "12-login-screen.png", width: 2880, height: 1800 },
] as const;

test.describe("Seam 1: Canonical 12-Shot HiDPI Asset Verification", () => {
  test("all 12 canonical HiDPI PNG screenshots exist with valid signatures and exact dimensions", () => {
    for (const shot of EXPECTED_SCREENSHOTS) {
      const fullPath = path.join(SCREENSHOTS_DIR, shot.file);
      expect(fs.existsSync(fullPath), `Missing screenshot ${shot.file}`).toBe(true);
      const buf = fs.readFileSync(fullPath);
      expect(buf.length, `Empty screenshot ${shot.file}`).toBeGreaterThan(24);
      expect(buf.subarray(0, 8).equals(PNG_SIGNATURE), `Invalid PNG signature for ${shot.file}`).toBe(true);
      expect(buf.readUInt32BE(16), `Width mismatch for ${shot.file}`).toBe(shot.width);
      expect(buf.readUInt32BE(20), `Height mismatch for ${shot.file}`).toBe(shot.height);
    }
  });

  test("main README shows 1x2 representative screenshots and gallery README lists all 12 shots in 6x2 grid", () => {
    const mainReadmePath = path.join(REPO_ROOT, "README.md");
    const galleryReadmePath = path.join(SCREENSHOTS_DIR, "README.md");
    expect(fs.existsSync(galleryReadmePath), "Missing docs/screenshots/README.md").toBe(true);

    const mainMd = fs.readFileSync(mainReadmePath, "utf8");
    const galleryMd = fs.readFileSync(galleryReadmePath, "utf8");

    expect(mainMd).toContain("https://hungnth.github.io/foss-tracker/");
    expect(mainMd).toContain("docs/screenshots/README.md");

    const verifyTwoColTable = (tableHtml: string, expectedRows: number, resolveBase: string): string[] => {
      const rows = tableHtml.match(/<tr>[\s\S]*?<\/tr>/g) ?? [];
      expect(rows).toHaveLength(expectedRows);
      const images: string[] = [];
      for (const row of rows) {
        const cells = row.match(/<td[\s\S]*?<\/td>/g) ?? [];
        expect(cells).toHaveLength(2);
        for (const cell of cells) {
          const imgMatch = cell.match(/<img\s[^>]*src="([^"]+)"/);
          expect(imgMatch, `Missing <img> in Markdown table cell: ${cell}`).not.toBeNull();
          const imgIdx = cell.indexOf("<img");
          const textBeforeImg = cell.slice(0, imgIdx).replace(/<[^>]+>/g, "").trim();
          expect(textBeforeImg.length, `Caption must appear above image in cell: ${cell}`).toBeGreaterThan(5);
          const resolved = path.resolve(resolveBase, imgMatch![1]);
          expect(fs.existsSync(resolved), `Broken image target: ${imgMatch![1]}`).toBe(true);
          images.push(path.basename(resolved));
        }
      }
      return images;
    };

    const mainTableMatch = mainMd.match(/## Screenshots[\s\S]*?<table>([\s\S]*?)<\/table>/);
    expect(mainTableMatch, "Main README must contain a Screenshots <table>").not.toBeNull();
    verifyTwoColTable(mainTableMatch![1], 1, REPO_ROOT);

    for (const adr of ["ADR-0001", "ADR-0002", "ADR-0003", "ADR-0004", "ADR-0005", "ADR-0006"]) {
      expect(mainMd).toContain(adr);
    }

    const galleryTableMatch = galleryMd.match(/<table>([\s\S]*?)<\/table>/);
    expect(galleryTableMatch, "Gallery README must contain a <table>").not.toBeNull();
    const foundImages = verifyTwoColTable(galleryTableMatch![1], 6, SCREENSHOTS_DIR);
    expect(foundImages).toEqual(EXPECTED_SCREENSHOTS.map((s) => s.file));
  });

  test("main README wraps all 4 MCP client setups inside one collapsible <details> toggle", () => {
    const mainMd = fs.readFileSync(path.join(REPO_ROOT, "README.md"), "utf8");
    const mcpSectionMatch = mainMd.match(/## AI Agent Integration \(MCP Server\)([\s\S]*?)(?=\n## )/);
    expect(mcpSectionMatch, "Missing AI Agent Integration (MCP Server) section").not.toBeNull();
    const mcpSection = mcpSectionMatch![1];

    const detailsMatches = mcpSection.match(/<details>[\s\S]*?<\/details>/g) ?? [];
    expect(detailsMatches, "MCP Client Setup must have exactly 1 <details> toggle").toHaveLength(1);
    const detailsBlock = detailsMatches[0];
    expect(detailsBlock).toContain("<summary>");
    expect(detailsBlock).not.toMatch(/<details\s+open/);

    const detailsStart = mcpSection.indexOf("<details>");
    const detailsEnd = mcpSection.indexOf("</details>");
    const toolsIdx = mcpSection.indexOf("### Available MCP Tools");
    expect(mcpSection.slice(0, detailsStart)).toContain("Settings → MCP Server (AI Agents)");
    expect(toolsIdx).toBeGreaterThan(detailsEnd);

    expect(detailsBlock).toContain('"mcpServers"');
    expect(detailsBlock).toContain("Bearer <YOUR_AUTH_TOKEN>");
    expect(detailsBlock).toContain("claude mcp add --transport http foss-tracker http://localhost:8080/mcp");
    expect(detailsBlock).toContain("codex mcp add foss-tracker --url http://localhost:8080/mcp");
    expect(detailsBlock).toContain("--bearer-token-env-var FOSS_TRACKER_AUTH_TOKEN");
    expect(detailsBlock).toContain("agy mcp add foss-tracker http://localhost:8080/mcp");
    expect(detailsBlock).toContain('agy mcp add --header "Authorization: Bearer <YOUR_AUTH_TOKEN>" foss-tracker http://localhost:8080/mcp');
  });

  test("container, compose, release workflow, and README align with GHCR distribution and ./data persistence", () => {
    const dockerfile = fs.readFileSync(path.join(REPO_ROOT, "Dockerfile"), "utf8");
    expect(dockerfile).toContain("COPY apps/site/package.json");
    expect(dockerfile).toContain("ARG VERSION=dev");
    expect(dockerfile).toContain("-X github.com/HungNth/foss-tracker/internal/buildinfo.Version=${VERSION}");
    expect(dockerfile).toContain('org.opencontainers.image.source="https://github.com/HungNth/foss-tracker"');

    const compose = fs.readFileSync(path.join(REPO_ROOT, "docker-compose.yml"), "utf8");
    expect(compose).toContain("ghcr.io/hungnth/foss-tracker:${FOSS_TRACKER_VERSION:-latest}");
    expect(compose).not.toMatch(/^\s*build:/m);
    expect(compose).toContain("./data:/data");
    expect(compose).toContain("./config:/config");
    expect(compose).not.toContain("foss_tracker_data");
    expect(compose).toContain("APP_UPDATE_CHECK");

    const composeDev = fs.readFileSync(path.join(REPO_ROOT, "docker-compose.dev.yml"), "utf8");
    expect(composeDev).toContain("build:");
    expect(composeDev).toContain("VERSION:");

    const envExample = fs.readFileSync(path.join(REPO_ROOT, ".env.example"), "utf8");
    expect(envExample).toContain("FOSS_TRACKER_VERSION=latest");
    expect(envExample).toContain("APP_UPDATE_CHECK=true");

    const gitignore = fs.readFileSync(path.join(REPO_ROOT, ".gitignore"), "utf8");
    expect(gitignore).toMatch(/^\/data\/$/m);

    const releaseWfPath = path.join(REPO_ROOT, ".github", "workflows", "release.yml");
    expect(fs.existsSync(releaseWfPath), "Missing .github/workflows/release.yml").toBe(true);
    const releaseWf = fs.readFileSync(releaseWfPath, "utf8");
    expect(releaseWf).toContain('"v*"');
    expect(releaseWf).toContain("workflow_dispatch:");
    expect(releaseWf).toContain("go test -race ./...");
    expect(releaseWf).toContain("pnpm typecheck");
    expect(releaseWf).toContain("pnpm test");
    expect(releaseWf).toContain("linux/amd64,linux/arm64");
    expect(releaseWf).toContain("ghcr.io/hungnth/foss-tracker");
    expect(releaseWf).toContain("is_prerelease");
    expect(releaseWf).toContain("gh release create");
    expect(releaseWf).toContain("docker-compose.yml");
    expect(releaseWf).toContain(".env.example");
    expect(releaseWf).toContain("foss-tracker-extension-chrome.zip");
    expect(releaseWf).toContain("scripts/package-extension.mjs");
    expect(releaseWf).toContain("foss-tracker-extension-chrome");
    expect(releaseWf).toContain("--generate-notes");

    const readme = fs.readFileSync(path.join(REPO_ROOT, "README.md"), "utf8");
    expect(readme).toContain("ghcr.io/hungnth/foss-tracker");
    expect(readme).toContain("docker compose pull && docker compose up -d");
    expect(readme).toContain("./data/foss-tracker.db");
    expect(readme).toContain("FOSS_TRACKER_VERSION");
    expect(readme).toContain("APP_UPDATE_CHECK");
    expect(readme).toContain("foss_tracker_data");
    expect(readme).toContain("foss-tracker-extension-chrome.zip");
    expect(readme).toContain("chrome.storage.local");
    expect(readme).toContain("30-day `HttpOnly`");

    const adr2 = fs.readFileSync(
      path.join(REPO_ROOT, "docs", "adr", "0002-server-side-seen-state-with-extension-cache.md"),
      "utf8"
    );
    expect(adr2).toContain("chrome.storage.local");
    expect(adr2).not.toContain("`api_token`");
  });

  test("scripts/package-extension.mjs stamps Chrome MV3 manifest versions and writes flat zip root without modifying source", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ext-pkg-test-"));
    const sourceManifestPath = path.join(REPO_ROOT, "apps", "extension", "public", "manifest.json");
    const sourceBefore = fs.readFileSync(sourceManifestPath, "utf8");
    try {
      const stableZip = path.join(tmpDir, "stable.zip");
      const preZip = path.join(tmpDir, "pre.zip");
      execSync(`node scripts/package-extension.mjs --tag v1.2.3 --out "${stableZip}"`, {
        cwd: REPO_ROOT,
        stdio: "pipe",
      });
      execSync(`node scripts/package-extension.mjs --tag v1.2.3-rc.1 --out "${preZip}"`, {
        cwd: REPO_ROOT,
        stdio: "pipe",
      });

      const entries = execSync(`unzip -Z1 "${stableZip}"`, { encoding: "utf8" }).trim().split(/\r?\n/);
      expect(entries).toContain("manifest.json");
      expect(entries).toContain("newtab.html");
      expect(entries).toContain("background.js");

      const stableManifest = JSON.parse(execSync(`unzip -p "${stableZip}" manifest.json`, { encoding: "utf8" }));
      expect(stableManifest.version).toBe("1.2.3");
      expect(stableManifest.version_name).toBeUndefined();

      const preManifest = JSON.parse(execSync(`unzip -p "${preZip}" manifest.json`, { encoding: "utf8" }));
      expect(preManifest.version).toBe("1.2.3");
      expect(preManifest.version_name).toBe("1.2.3-rc.1");
      expect(fs.readFileSync(sourceManifestPath, "utf8")).toBe(sourceBefore);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

async function verifyMcpClientTabs(scope: import("@playwright/test").Locator) {
  const tablist = scope.getByRole("tablist", { name: "MCP client setup format" });
  const tabs = tablist.getByRole("tab");
  await expect(tabs).toHaveCount(4);

  const expected = [
    ["JSON Config", '"mcpServers"'],
    ["Claude Code CLI", "claude mcp add --transport http foss-tracker http://localhost:8080/mcp"],
    ["Codex CLI", "--bearer-token-env-var FOSS_TRACKER_AUTH_TOKEN"],
    ["AGY CLI", 'agy mcp add --header "Authorization: Bearer <YOUR_AUTH_TOKEN>" foss-tracker http://localhost:8080/mcp'],
  ] as const;

  for (const [label, snippet] of expected) {
    const tab = tablist.getByRole("tab", { name: label, exact: true });
    await tab.click();
    await expect(tab).toHaveAttribute("aria-selected", "true");
    await expect(scope).toContainText(snippet);
    await scope.getByRole("button", { name: /^Copy / }).click();
    await expect(scope.getByText("Copied").first()).toBeVisible();
  }
}

test.describe("Seam 2: Showcase Website Build & Browser E2E under /foss-tracker/", () => {
  let siteUrl = "";
  let closeServer: (() => Promise<void>) | undefined;

  test.beforeAll(async () => {
    execSync("pnpm build:site", { cwd: REPO_ROOT, stdio: "inherit" });
    const srv = await startSubpathServer(SITE_DIST_DIR, "/foss-tracker");
    siteUrl = srv.baseUrl;
    closeServer = srv.close;
  });

  test.afterAll(async () => {
    if (closeServer) await closeServer();
  });

  test("landing page loads all 12 screenshots, toggles Dark/Light themes, operates Lightbox, copies MCP config, and holds 375px mobile", async ({
    browser,
  }) => {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 2,
      permissions: ["clipboard-read", "clipboard-write"],
    });
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (msg) => {
      if (msg.type() === "error") errors.push(msg.text());
    });

    await page.goto(siteUrl);
    await expect(page).toHaveTitle(/FOSS Tracker/);

    // Header navigation & GitHub repository icon link
    const header = page.getByRole("banner");
    await expect(header.getByTestId("brand-logo")).toBeVisible();
    for (const label of ["Features", "Screenshots", "MCP & AI", "Docs"]) {
      await expect(header.getByRole("link", { name: label })).toBeVisible();
    }
    await expect(header.getByRole("link", { name: "GitHub repository" })).toHaveAttribute(
      "href",
      "https://github.com/HungNth/foss-tracker"
    );

    // Hero Dark/Light 1:1 preview toggle
    const heroImg = page.getByTestId("hero-preview-image");
    await expect(heroImg).toBeVisible();
    await expect(heroImg).toHaveAttribute("src", /01-dashboard-cards-dark\.png/);
    await page.getByRole("button", { name: "Light preview" }).click();
    await expect(heroImg).toHaveAttribute("src", /02-dashboard-cards-light\.png/);
    await page.getByRole("button", { name: "Dark preview" }).click();
    await expect(heroImg).toHaveAttribute("src", /01-dashboard-cards-dark\.png/);

    // Global theme toggle switches document theme attribute
    await header.getByRole("button", { name: /Switch to Light theme/i }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    await header.getByRole("button", { name: /Switch to Dark theme/i }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");

    // Verify all 12 gallery screenshot <img> elements load cleanly (scroll each into view if lazy)
    const galleryCards = page.locator('[data-testid^="gallery-card-"]');
    await expect(galleryCards).toHaveCount(12);
    for (let i = 0; i < 12; i++) {
      const img = galleryCards.nth(i).locator("img");
      await img.scrollIntoViewIfNeeded();
      await expect
        .poll(() => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0))
        .toBe(true);
    }

    // Lightbox open, step Next/ArrowLeft, and Escape close
    await galleryCards.first().click();
    const lightbox = page.getByRole("dialog", { name: /Screenshot preview/i });
    await expect(lightbox).toBeVisible();
    await expect(lightbox.getByText("1 / 12")).toBeVisible();
    await lightbox.getByRole("button", { name: "Next screenshot" }).click();
    await expect(lightbox.getByText("2 / 12")).toBeVisible();
    await page.keyboard.press("ArrowLeft");
    await expect(lightbox.getByText("1 / 12")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(lightbox).toBeHidden();

    // MCP 4-tab client setup (JSON, Claude Code CLI, Codex CLI, AGY CLI) & 8 tools listed
    const mcpSection = page.locator("#mcp");
    await verifyMcpClientTabs(mcpSection);
    for (const tool of [
      "list_groups",
      "search_repos",
      "get_repo",
      "get_repo_readme",
      "get_repo_evidence",
      "stats",
      "bulk_update_repos",
      "upsert_group",
    ]) {
      await expect(mcpSection.getByText(tool, { exact: true })).toBeVisible();
    }

    // Quick Start highlights no-clone GHCR pull, ./data persistence, and Chrome Extension release zip
    const quickstart = page.locator("#quickstart");
    await expect(quickstart).toContainText("ghcr.io/hungnth/foss-tracker");
    await expect(quickstart).toContainText("docker compose pull && docker compose up -d");
    await expect(quickstart).toContainText("./data/foss-tracker.db");
    await expect(quickstart).toContainText("foss-tracker-extension-chrome.zip");
    await expect(quickstart).toContainText("chrome.storage.local");
    await expect(quickstart).toContainText("scripts/backup.sh");
    await expect(quickstart).toContainText("--install-cron");

    expect(errors).toEqual([]);
    await context.close();

    // Mobile 375x812 responsive check: menu button, all 4 MCP tabs, and zero horizontal overflow
    const mobileCtx = await browser.newContext({
      viewport: { width: 375, height: 812 },
      deviceScaleFactor: 2,
      permissions: ["clipboard-read", "clipboard-write"],
    });
    const mobilePage = await mobileCtx.newPage();
    await mobilePage.goto(siteUrl);
    await expect(mobilePage.getByRole("heading", { level: 1 })).toBeVisible();
    await verifyMcpClientTabs(mobilePage.locator("#mcp"));
    const overflow = await mobilePage.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }));
    expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.innerWidth);
    await mobilePage.getByRole("button", { name: /Open navigation menu/i }).click();
    await expect(mobilePage.getByRole("navigation", { name: "Mobile navigation" })).toBeVisible();
    await mobilePage.keyboard.press("Escape");
    await expect(mobilePage.getByRole("navigation", { name: "Mobile navigation" })).toBeHidden();
    await mobileCtx.close();
  });

  test("integrated Docs view handles all 7 sections, survives reload on #docs/mcp under /foss-tracker/, holds 375px mobile, and has valid Pages workflow", async ({
    browser,
  }) => {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 2,
      permissions: ["clipboard-read", "clipboard-write"],
    });
    const page = await context.newPage();

    // Favicon served cleanly under /foss-tracker/
    const favRes = await page.request.get(`${siteUrl}favicon.svg`);
    expect(favRes.status()).toBe(200);

    await page.goto(siteUrl);
    await page.getByRole("banner").getByRole("link", { name: "Docs" }).click();
    await expect(page).toHaveURL(/#docs/);

    const docsNav = page.getByRole("navigation", { name: "Documentation sections" });
    await expect(docsNav).toBeVisible();

    for (const [id, label, expectedHeading] of [
      ["deployment", "Quick Start & Deployment", "Quick Start & Deployment"],
      ["config", "Live config.yaml", "Live config.yaml"],
      ["notifications", "Notifications", "Telegram Notification Channels"],
      ["backups", "Automated Backups", "Automated Backups with rclone"],
      ["mcp", "MCP Server", "Embedded MCP Server (/mcp)"],
      ["env", "Environment Variables", "Environment Variables"],
      ["architecture", "Architecture & ADRs", "Architecture & ADRs"],
    ] as const) {
      await docsNav.getByRole("button", { name: label }).click();
      await expect(page).toHaveURL(new RegExp(`#docs/${id}$`));
      await expect(page.getByRole("heading", { name: expectedHeading })).toBeVisible();
    }

    // Verify Glossary & all 6 ADRs are linked in Architecture & ADRs section
    const main = page.getByRole("main");
    await expect(main.getByRole("link", { name: /Domain Glossary/i })).toBeVisible();
    for (const adr of ["ADR-0001", "ADR-0002", "ADR-0003", "ADR-0004", "ADR-0005", "ADR-0006"]) {
      await expect(main.getByRole("link", { name: new RegExp(adr) })).toBeVisible();
    }

    // Reloading directly on deep hash route #docs/mcp under /foss-tracker/ works without 404
    await page.goto(`${siteUrl}#docs/mcp`);
    await page.reload();
    await expect(page.getByRole("heading", { name: "Embedded MCP Server (/mcp)" })).toBeVisible();
    await verifyMcpClientTabs(main);

    // Verify Docs deployment & env sections cover GHCR pull, Extension zip, and Web/Extension AUTH_TOKEN storage
    await page.goto(`${siteUrl}#docs/deployment`);
    await expect(main).toContainText("ghcr.io/hungnth/foss-tracker");
    await expect(main).toContainText("docker compose pull && docker compose up -d");
    await expect(main).toContainText("foss-tracker-extension-chrome.zip");
    await page.goto(`${siteUrl}#docs/backups`);
    await expect(main).toContainText("scripts/backup.sh");
    await expect(main).toContainText("rclone crypt");
    await expect(main).toContainText("--install-cron");
    await expect(main).toContainText("tar -xzf backups/");
    await page.goto(`${siteUrl}#docs/env`);
    await expect(main).toContainText("FOSS_TRACKER_VERSION");
    await expect(main).toContainText("APP_UPDATE_CHECK");
    await expect(main).toContainText("./data:/data");
    await expect(main).toContainText("30-day HttpOnly HMAC cookie");
    await expect(main).toContainText("chrome.storage.local");
    await expect(main).toContainText("BACKUP_RCLONE_REMOTE");
    await expect(main).toContainText("BACKUP_TIME");
    await expect(main).toContainText("BACKUP_KEEP_LOCAL");
    await expect(main).toContainText("BACKUP_TELEGRAM_NOTIFY_ON_SUCCESS");

    await context.close();

    // Mobile 375x812 check inside Docs view (env & all 4 mcp tabs)
    const mobileCtx = await browser.newContext({
      viewport: { width: 375, height: 812 },
      deviceScaleFactor: 2,
      permissions: ["clipboard-read", "clipboard-write"],
    });
    const mobilePage = await mobileCtx.newPage();
    for (const mobileDocsRoute of ["#docs/backups", "#docs/env", "#docs/mcp"]) {
      await mobilePage.goto(`${siteUrl}${mobileDocsRoute}`);
      await expect(mobilePage.getByRole("heading", { level: 1 })).toBeVisible();
      if (mobileDocsRoute === "#docs/mcp") {
        await verifyMcpClientTabs(mobilePage.getByRole("main"));
      }
      const overflow = await mobilePage.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      }));
      expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.innerWidth);
    }
    await mobileCtx.close();

    // Verify GitHub Actions Pages workflow file exists and configures deploy-pages
    const workflowPath = path.join(REPO_ROOT, ".github", "workflows", "deploy-pages.yml");
    expect(fs.existsSync(workflowPath), "Missing .github/workflows/deploy-pages.yml").toBe(true);
    const wf = fs.readFileSync(workflowPath, "utf8");
    expect(wf).toContain("pnpm build:site");
    expect(wf).toContain("apps/site/dist");
    expect(wf).toContain("actions/deploy-pages@v4");
  });
});
