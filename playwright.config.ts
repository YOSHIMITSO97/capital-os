import { defineConfig, devices } from "@playwright/test";
export default defineConfig({
  workers: process.env.CI ? 2 : undefined,
  testDir: "e2e",
  projects: [
    {
      name: "chromium",
      use: {
        browserName: "chromium",
        launchOptions: { executablePath: process.env.CHROMIUM_PATH },
      },
    },
    {
      name: "mobile-webkit",
      testMatch: [
        "**/personal.spec.ts",
        "**/capture-file.spec.ts",
        "**/signature.spec.ts",
        "**/owner-*.spec.ts",
        "**/update.spec.ts",
        "**/storage.spec.ts",
        "**/lifecycle.spec.ts",
      ],
      use: { ...devices["iPhone 13"], browserName: "webkit" },
    },
  ],
  use: {
    baseURL: "http://127.0.0.1:4173",
  },
  webServer: {
    command: "npx vite preview --host 127.0.0.1 --port 4173 --strictPort",
    url: "http://127.0.0.1:4173",
  },
});
