import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  resolve: { dedupe: ["react", "react-dom"] },
  server: { port: 1470, strictPort: true, watch: { ignored: ["**/src-tauri/**"] } },
  build: { target: "es2023", chunkSizeWarningLimit: 900, assetsInlineLimit: 0 },
  worker: { format: "es" },
  test: { environment: "jsdom", include: ["tests/**/*.test.{ts,tsx}"] },
});
