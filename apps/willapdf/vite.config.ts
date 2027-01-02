import { cp, readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join, resolve, sep } from "node:path";
import react from "@vitejs/plugin-react";
import type { Plugin } from "vite";
import { defineConfig } from "vitest/config";

/** pdf.js fetches character maps, fonts and picture decoders while it runs. They are served under /pdfjs. */
const pdfjsFiles = (): Plugin => {
  const from = dirname(createRequire(import.meta.url).resolve("pdfjs-dist/package.json"));
  const folders = ["cmaps", "standard_fonts", "wasm", "iccs"];
  let out = "dist";
  return {
    name: "pdfjs-files",
    configResolved(c) {
      out = resolve(c.root, c.build.outDir);
    },
    configureServer(server) {
      server.middlewares.use("/pdfjs", async (req, res, next) => {
        const file = join(from, decodeURIComponent((req.url ?? "").split("?")[0]));
        if (!folders.some((f) => file.startsWith(join(from, f) + sep))) return next();
        try {
          const bytes = await readFile(file);
          if (file.endsWith(".wasm")) res.setHeader("Content-Type", "application/wasm");
          res.end(bytes);
        } catch {
          next();
        }
      });
    },
    async closeBundle() {
      if (this.meta.watchMode) return;
      await Promise.all(
        folders.map((f) => cp(join(from, f), join(out, "pdfjs", f), { recursive: true })),
      );
    },
  };
};

export default defineConfig({
  plugins: [react(), pdfjsFiles()],
  clearScreen: false,
  resolve: { dedupe: ["react", "react-dom"] },
  server: { port: 1500, strictPort: true, watch: { ignored: ["**/src-tauri/**"] } },
  build: { target: "es2023", chunkSizeWarningLimit: 2500 },
  test: { environment: "jsdom", include: ["tests/**/*.test.ts"] },
});
