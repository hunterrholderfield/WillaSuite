import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "e2e",
  fullyParallel: true,
  use: {
    baseURL: "http://localhost:1490",
    viewport: { width: 1360, height: 860 },
    actionTimeout: 8000,
    // Machines without a graphics card draw WebGL in software.
    launchOptions: { args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] },
  },
  webServer: { command: "pnpm dev", url: "http://localhost:1490", reuseExistingServer: true },
});
