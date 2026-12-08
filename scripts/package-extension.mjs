import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const EXT_DIST_DIR = path.join(REPO_ROOT, "apps/extension/dist");
const DEFAULT_OUT = path.join(REPO_ROOT, "foss-tracker-extension-chrome.zip");
const TAG_RE = /^v(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/;

function parseCliArgs(argv) {
  const { values } = parseArgs({
    args: argv,
    options: {
      tag: { type: "string" },
      out: { type: "string" },
    },
    strict: true,
    allowPositionals: false,
  });
  const tag = values.tag ?? "";
  const out = values.out ?? DEFAULT_OUT;
  if (!tag) {
    throw new Error("Missing required flag: --tag <vMAJOR.MINOR.PATCH[-prerelease]>");
  }
  if (!out) {
    throw new Error("Flag --out requires a non-empty file path");
  }
  return {
    tag,
    outPath: path.resolve(process.cwd(), out),
  };
}

function parseChromeVersion(tag) {
  const match = TAG_RE.exec(tag);
  if (!match) {
    throw new Error(`Tag '${tag}' must match vMAJOR.MINOR.PATCH[-prerelease]`);
  }
  const [, majorStr, minorStr, patchStr, prerelease] = match;
  for (const part of [majorStr, minorStr, patchStr]) {
    const num = Number(part);
    if (!Number.isInteger(num) || num < 0 || num > 65535) {
      throw new Error(`Version component '${part}' in '${tag}' must be an integer between 0 and 65535`);
    }
  }
  const numericVersion = `${Number(majorStr)}.${Number(minorStr)}.${Number(patchStr)}`;
  return {
    version: numericVersion,
    versionName: prerelease ? `${numericVersion}-${prerelease}` : undefined,
  };
}

function main() {
  const { tag, outPath } = parseCliArgs(process.argv.slice(2));
  const { version, versionName } = parseChromeVersion(tag);

  execFileSync("pnpm", ["build:extension"], { cwd: REPO_ROOT, stdio: "inherit" });
  if (!fs.existsSync(EXT_DIST_DIR)) {
    throw new Error(`Missing built extension directory: ${EXT_DIST_DIR}`);
  }

  const stageDir = fs.mkdtempSync(path.join(os.tmpdir(), "foss-tracker-ext-"));
  try {
    fs.cpSync(EXT_DIST_DIR, stageDir, { recursive: true });
    const manifestPath = path.join(stageDir, "manifest.json");
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    manifest.version = version;
    if (versionName) {
      manifest.version_name = versionName;
    } else {
      delete manifest.version_name;
    }
    fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");

    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    if (fs.existsSync(outPath)) {
      fs.unlinkSync(outPath);
    }
    execFileSync("zip", ["-r", "-q", outPath, "."], { cwd: stageDir, stdio: "inherit" });
  } finally {
    fs.rmSync(stageDir, { recursive: true, force: true });
  }

  if (!fs.existsSync(outPath)) {
    throw new Error(`Expected extension archive was not created: ${outPath}`);
  }
  const size = fs.statSync(outPath).size;
  console.log(`Packaged Chrome extension ${tag} (manifest version ${versionName ?? version}) -> ${outPath} (${size} bytes)`);
}

main();
