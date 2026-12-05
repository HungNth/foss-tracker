import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SOURCE_SVG = path.join(REPO_ROOT, "assets/brand/logo.svg");

const PNG_TARGETS = [
  { out: "apps/web/public/favicon-32x32.png", size: 32 },
  { out: "apps/web/public/apple-touch-icon.png", size: 180 },
  { out: "apps/extension/public/icons/icon-16.png", size: 16 },
  { out: "apps/extension/public/icons/icon-32.png", size: 32 },
  { out: "apps/extension/public/icons/icon-48.png", size: 48 },
  { out: "apps/extension/public/icons/icon-128.png", size: 128 },
];

const SVG_TARGETS = [
  "apps/web/public/favicon.svg",
  "apps/extension/public/favicon.svg",
];

if (!fs.existsSync(SOURCE_SVG)) {
  console.error(`Missing canonical SVG at ${SOURCE_SVG}`);
  process.exit(1);
}

for (const rel of SVG_TARGETS) {
  const dest = path.join(REPO_ROOT, rel);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(SOURCE_SVG, dest);
}

for (const { out, size } of PNG_TARGETS) {
  const dest = path.join(REPO_ROOT, out);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  execFileSync(
    "magick",
    [
      "-background",
      "none",
      "-density",
      "512",
      SOURCE_SVG,
      "-resize",
      `${size}x${size}`,
      "-strip",
      `PNG32:${dest}`,
    ],
    { stdio: "inherit" }
  );
}

console.log(`Generated ${SVG_TARGETS.length} SVG copies and ${PNG_TARGETS.length} PNG icons from assets/brand/logo.svg`);
