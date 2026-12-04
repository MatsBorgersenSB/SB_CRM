import { existsSync } from "node:fs";
import { defineConfig, devices } from "@playwright/test";

/**
 * FS-016 — Playwright E2E configuration (local + CI).
 * Signed-in workspace tests run only when `playwright/.auth/user.json` exists.
 * That file is gitignored. Refresh it by signing in once in the Playwright browser.
 * @see https://playwright.dev/docs/test-configuration
 */
const signedInStorage = "playwright/.auth/user.json";
const hasSignedInSession = existsSync(signedInStorage);

export default defineConfig({
  testDir: "tests/e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 1 : undefined,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  timeout: 60_000,
  expect: { timeout: 15_000 },
  use: {
    baseURL: "http://localhost:3000",
    trace: "on-first-retry",
    screenshot: "only-on-failure",
  },
  projects: [
    {
      name: "public",
      testMatch: /health-and-auth\.spec\.ts/,
      use: { ...devices["Desktop Chrome"] },
    },
    ...(hasSignedInSession
      ? [
          {
            name: "signed-in",
            testMatch: /(workspaces|opportunities)\.spec\.ts/,
            use: {
              ...devices["Desktop Chrome"],
              storageState: signedInStorage,
            },
          },
        ]
      : []),
  ],
  webServer: {
    command: "npm run dev",
    url: "http://localhost:3000",
    reuseExistingServer: !process.env.CI,
    timeout: 180_000,
    env: {
      ...process.env,
      // Soft health probe for smoke runs when Postgres is unavailable.
      E2E: "1",
      NEXT_TELEMETRY_DISABLED: "1",
    },
  },
});
