import fs from "node:fs";
import path from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

function keepGitkeep(outDir: string): Plugin {
  return {
    name: "keep-gitkeep",
    closeBundle() {
      fs.mkdirSync(outDir, { recursive: true });
      fs.writeFileSync(path.join(outDir, ".gitkeep"), "");
    },
  };
}

const outDir = path.resolve(__dirname, "../../web/dist");

export default defineConfig({
  plugins: [react(), tailwindcss(), keepGitkeep(outDir)],
  build: {
    outDir,
    emptyOutDir: true,
  },
});
