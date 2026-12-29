import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  resolve: { dedupe: ["react", "react-dom"] },
  // Tauri waits for the hub on this port. Other apps use the ones listed in CONTRIBUTING.md.
  server: { port: 1420, strictPort: true, watch: { ignored: ["**/src-tauri/**"] } },
  build: { target: "es2023" },
  test: { environment: "jsdom", globals: true },
});
