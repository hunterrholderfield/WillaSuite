import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "e2e",
  fullyParallel: true,
  use: { baseURL: "http://localhost:1430", viewport: { width: 1360, height: 860 } },
  webServer: { command: "pnpm dev", url: "http://localhost:1430", reuseExistingServer: true },
});
