import fs from "node:fs";
import path from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

const CANONICAL_SCREENSHOTS_DIR = path.resolve(__dirname, "../../docs/screenshots");
const WEB_PUBLIC_DIR = path.resolve(__dirname, "../web/public");
const FAVICON_FILES = ["favicon.svg", "favicon-32x32.png", "apple-touch-icon.png"];

/** Serves canonical screenshots/favicons in dev and bundles them at build without duplicating binaries in git. */
function syncCanonicalAssets(outDir: string): Plugin {
  return {
    name: "sync-canonical-assets",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const pathname = (req.url ?? "/").split("?")[0];
        if (pathname.startsWith("/screenshots/") && pathname.endsWith(".png")) {
          const fileName = path.basename(pathname);
          const candidate = path.join(CANONICAL_SCREENSHOTS_DIR, fileName);
          if (fs.existsSync(candidate)) {
            res.setHeader("Content-Type", "image/png");
            fs.createReadStream(candidate).pipe(res);
            return;
          }
        }
        const trimmed = pathname.replace(/^\//, "");
        if (FAVICON_FILES.includes(trimmed)) {
          const candidate = path.join(WEB_PUBLIC_DIR, trimmed);
          if (fs.existsSync(candidate)) {
            res.setHeader("Content-Type", trimmed.endsWith(".svg") ? "image/svg+xml" : "image/png");
            fs.createReadStream(candidate).pipe(res);
            return;
          }
        }
        next();
      });
    },
    closeBundle() {
      const destScreenshots = path.join(outDir, "screenshots");
      fs.mkdirSync(destScreenshots, { recursive: true });
      for (const file of fs.readdirSync(CANONICAL_SCREENSHOTS_DIR)) {
        if (file.endsWith(".png")) {
          fs.copyFileSync(path.join(CANONICAL_SCREENSHOTS_DIR, file), path.join(destScreenshots, file));
        }
      }
      for (const fav of FAVICON_FILES) {
        const src = path.join(WEB_PUBLIC_DIR, fav);
        if (fs.existsSync(src)) {
          fs.copyFileSync(src, path.join(outDir, fav));
        }
      }
    },
  };
}

const outDir = path.resolve(__dirname, "dist");

export default defineConfig({
  base: "./",
  plugins: [react(), tailwindcss(), syncCanonicalAssets(outDir)],
  build: {
    outDir,
    emptyOutDir: true,
  },
});
