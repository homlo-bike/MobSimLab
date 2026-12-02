import { defineConfig, devices } from "@playwright/test";

/**
 * Screenshot tests (e2e/README.md): every main tab of the example project, light and dark, on a desktop and a
 * phone, compared with the screenshots kept in e2e/__screenshots__. Run in the Playwright container image of
 * the same version as @playwright/test (CI does), so fonts and drawing match the kept screenshots.
 */
const PORT = 4180;

export default defineConfig({
  testDir: "e2e",
  snapshotPathTemplate: "{testDir}/__screenshots__/{projectName}/{arg}{ext}",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  // One page at a time on CI: a busy machine makes the map miss the project more often (see mapOnProject).
  workers: process.env.CI ? 1 : undefined,
  timeout: 90_000,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  expect: {
    // Small differences in anti-aliasing are not bugs; a moved line, a missing label or a new colour is.
    toHaveScreenshot: { maxDiffPixelRatio: 0.002, threshold: 0.2, animations: "disabled", caret: "hide" },
  },
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: "off",
    timezoneId: "UTC",
    locale: "en-GB",
  },
  projects: [
    { name: "desktop-light", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } } },
    {
      name: "desktop-dark",
      use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 }, colorScheme: "dark" },
    },
    { name: "phone-light", use: { ...devices["Pixel 7"] } },
    { name: "phone-dark", use: { ...devices["Pixel 7"], colorScheme: "dark" } },
  ],
  webServer: {
    command: `npx vite preview --outDir dist-visual --port ${PORT} --strictPort`,
    port: PORT,
    reuseExistingServer: !process.env.CI,
  },
});
