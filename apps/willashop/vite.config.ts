import { readFileSync } from "node:fs";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

// The one version of the whole suite.
const cargo = readFileSync(new URL("../../Cargo.toml", import.meta.url), "utf8");
const version = /^version = "(.+)"$/m.exec(cargo)?.[1];

export default defineConfig({
  define: { __APP_VERSION__: JSON.stringify(version) },
  plugins: [react()],
  clearScreen: false,
  resolve: { dedupe: ["react", "react-dom"] },
  // Listed in CONTRIBUTING.md and repeated in tauri.conf.json.
  server: { port: 1430, strictPort: true, watch: { ignored: ["**/src-tauri/**"] } },
  worker: { format: "es" },
  build: { target: "es2023", chunkSizeWarningLimit: 900 },
  test: { include: ["tests/**/*.test.ts"] },
});
