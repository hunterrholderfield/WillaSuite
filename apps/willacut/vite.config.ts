import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  resolve: { dedupe: ["react", "react-dom"] },
  server: { port: 1460, strictPort: true, watch: { ignored: ["**/src-tauri/**"] } },
  build: { target: "es2023", chunkSizeWarningLimit: 1500 },
  test: { environment: "jsdom", globals: true, include: ["tests/**/*.test.{ts,tsx}"] },
});
