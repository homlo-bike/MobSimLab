import { defineConfig, devices } from "@playwright/test";
import { APP_PORT } from "./e2e-app/stack";

/**
 * End-to-end test of the one-Run workflow (e2e-app/README.md): the whole app (database, API, worker) started by
 * e2e-app/stack.ts, and one desktop browser that opens a project, Runs it in Sim Lab for each of its scenarios and
 * checks what Tables shows. Separate from the screenshot tests (playwright.config.ts), which need no server.
 */
export default defineConfig({
  testDir: "e2e-app",
  globalSetup: "./e2e-app/stack.ts",
  forbidOnly: !!process.env.CI,
  retries: 0,
  workers: 1,
  // Two full Runs of the Damascus network, each with its calculation and its simulation on the worker.
  timeout: 20 * 60_000,
  expect: { timeout: 30_000 },
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  outputDir: "test-results/app",
  use: {
    baseURL: `http://127.0.0.1:${APP_PORT}`,
    trace: "off",
    screenshot: "only-on-failure",
    timezoneId: "UTC",
    locale: "en-GB",
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } } },
  ],
});
