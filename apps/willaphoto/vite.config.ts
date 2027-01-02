import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  resolve: { dedupe: ["react", "react-dom"] },
  // Listed in CONTRIBUTING.md and repeated in tauri.conf.json.
  server: { port: 1490, strictPort: true, watch: { ignored: ["**/src-tauri/**"] } },
  build: { target: "es2023", chunkSizeWarningLimit: 900 },
  test: { include: ["tests/**/*.test.ts"] },
});
