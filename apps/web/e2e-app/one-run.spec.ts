/**
 * End-to-end test of the one-Run workflow (e2e-app/README.md): open a project file, Run each of its two scenarios
 * in Sim Lab, and check that Tables shows the results of the scenario shown.
 */
import { expect, type Page, test } from "@playwright/test";
import { BASE, DROPPED_LINE, WITHOUT_T5 } from "./fixture";
import { appendFileSync } from "node:fs";
import { join } from "node:path";
import { LOCAL_KEY_HEADER, LOG_DIR } from "./stack";

test.use({ actionTimeout: 30_000 });

/** How long one Run may take: the calculation on the server, then the simulation on the worker. */
const RUN_MS = 12 * 60_000;

test.beforeEach(async ({ page }) => {
  // Signed in as the local Owner, as the desktop app does: only requests with the launch key are.
  await page.setExtraHTTPHeaders({ [LOCAL_KEY_HEADER]: process.env.E2E_LAUNCH_KEY! });
  // Nothing from the internet: the basemap and any other outside request are refused.
  await page.route(/^https?:\/\/(?!127\.0\.0\.1[:/])/, (route) => route.abort());
  // The browser's console and uncaught errors go with the other logs (README: Run it).
  const log = (line: string) =>
    appendFileSync(join(LOG_DIR, "browser.log"), `${new Date().toISOString()} ${line}\n`);
  page.on("console", (m) => log(`${m.type()} ${m.text()}`));
  page.on("pageerror", (e) => log(`pageerror ${e.stack ?? e.message}`));
});

/** Purpose: open a tab of the project by its name in the tab bar. */
async function openTab(page: Page, name: string) {
  await page.getByRole("link", { name, exact: true }).click();
}

/** Purpose: show another scenario, chosen at the top of Map layers. */
async function showScenario(page: Page, name: string) {
  await page.getByRole("button", { name: "Map layers" }).click();
  await page.getByRole("combobox", { name: "Scenario" }).selectOption({ label: name });
  await page.getByRole("button", { name: "Map layers" }).click();
}

/**
 * Purpose: Run a full simulation of the scenario shown, from Sim Lab, and wait until it is complete. Only the
 * steps that need nothing from the internet are ticked (README: What it does not cover).
 * Output: the number of trips the Run's timetable saved, as the console says it.
 */
async function runShown(page: Page, scenario: string): Promise<number> {
  await openTab(page, "Sim Lab");
  await page.getByRole("radio", { name: "Full simulation" }).check();
  for (const [check, on] of [
    ["Find maximum capacity", false],
    ["Ridership estimates", false],
    ["Simulate street peaks", false],
    ["Count vehicle conflicts", false],
  ] as const)
    await page.getByRole("checkbox", { name: check }).setChecked(on);
  const saved = page.getByText(/^Timetable saved: \d+ trips/);
  const before = await saved.count();
  await page.getByRole("button", { name: "Run simulation" }).click();
  await expect(saved).toHaveCount(before + 1, { timeout: RUN_MS });
  const trips = Number(/(\d+) trips/.exec(await saved.last().innerText())![1]);
  // The run is listed under Saved simulations with the scenario it ran, and finishes.
  const runs = page.getByRole("region", { name: "Saved simulations" }).getByRole("listitem");
  await expect(runs.filter({ hasText: `Scenario: ${scenario}` })).toHaveCount(1, { timeout: RUN_MS });
  await expect(page.getByText("Simulation complete.").last()).toBeVisible({ timeout: RUN_MS });
  return trips;
}

/** How long Tables may take to show a scenario's tables, once its calculations are ready. */
const TABLES_MS = 5 * 60_000;

/** Purpose: open the Tables tab at its service table. */
async function openServiceTable(page: Page) {
  await openTab(page, "Tables");
  await page.getByRole("button", { name: "Service and fleet", exact: true }).click();
  await expect(page.getByRole("region", { name: "Service and fleet per line" })).toBeVisible({
    timeout: TABLES_MS,
  });
}

/** Purpose: the service table on screen, by line: line name → trips a day, as shown. */
async function serviceLines(page: Page): Promise<Record<string, string>> {
  const rows: Record<string, string> = {};
  const table = page.getByRole("region", { name: "Service and fleet per line" });
  // The columns are found by their headings, so a column added or moved does not shift what is read.
  const heads = (await table.locator("thead th").allInnerTexts()).map((h) => h.trim());
  const line = heads.findIndex((h) => /^Line\b/.test(h));
  const trips = heads.findIndex((h) => /^Trips\b/.test(h));
  expect(line, `columns: ${heads.join(" | ")}`).toBeGreaterThanOrEqual(0);
  expect(trips, `columns: ${heads.join(" | ")}`).toBeGreaterThanOrEqual(0);
  for (const row of await table.locator("tbody tr").all()) {
    const cells = await row.locator("td").allInnerTexts();
    if (cells.length > Math.max(line, trips))
      rows[cells[line]!.split("\n")[0]!.trim()] = cells[trips]!.split("\n")[0]!.trim();
  }
  return rows;
}

/**
 * Purpose: the lines of the service table, once it has lines and shows DROPPED_LINE (`withDropped`) or not: the
 * table follows a newly shown scenario when that scenario's calculations are ready.
 */
async function linesWhenShown(page: Page, withDropped: boolean): Promise<Record<string, string>> {
  await expect
    .poll(
      async () => {
        const lines = await serviceLines(page);
        return Object.keys(lines).length > 1 && DROPPED_LINE in lines === withDropped;
      },
      { timeout: TABLES_MS },
    )
    .toBe(true);
  return serviceLines(page);
}

test("Run each scenario in Sim Lab; Tables follow the scenario shown", async ({ page }) => {
  test.setTimeout(3 * RUN_MS);
  const notice = page.locator("[data-run-source]");

  // 1. Open the project file from the projects home; the data it did not bring is not downloaded.
  await page.goto("/");
  await page.locator('input[type=file][accept=".mslab"]').setInputFiles(process.env.E2E_FIXTURE!);
  await page.getByRole("button", { name: "Not now" }).click();
  await page
    .getByRole("region", { name: "My projects" })
    .getByRole("button", { name: new RegExp(`^${process.env.E2E_PROJECT_NAME!}`) })
    .click();
  await expect(page.getByRole("button", { name: "Run simulation" })).toBeVisible();

  // 2. Run the base scenario; Tables shows its timetable, T5 included, and names the scenario.
  const baseTrips = await runShown(page, BASE.name);
  expect(baseTrips).toBeGreaterThan(0);
  await openServiceTable(page);
  const base = await linesWhenShown(page, true);
  expect(Number(base[DROPPED_LINE]!.replace(/\D/g, ""))).toBeGreaterThan(0);
  await expect(notice).toContainText(BASE.name);

  // 3. Show the second scenario: nothing was worked out for it yet, so Tables shows none of the first scenario's
  //    figures, and says it has not been Run.
  await openTab(page, "Sim Lab");
  await showScenario(page, WITHOUT_T5.name);
  await openTab(page, "Tables");
  await expect(notice).toContainText(`No full simulation of ${WITHOUT_T5.name} yet`);
  await expect(page.getByRole("region", { name: "Service and fleet per line" })).toBeHidden();

  // 4. Run it: fewer trips, listed under its own name; Tables shows the base scenario's lines but T5.
  const otherTrips = await runShown(page, WITHOUT_T5.name);
  expect(otherTrips).toBeLessThan(baseTrips);
  await openServiceTable(page);
  const other = await linesWhenShown(page, false);
  expect(Object.keys(other).sort()).toEqual(
    Object.keys(base)
      .filter((l) => l !== DROPPED_LINE)
      .sort(),
  );

  // 5. Back to the base scenario, without a new Run: Tables shows its values again.
  await openTab(page, "Sim Lab");
  await showScenario(page, BASE.name);
  await openServiceTable(page);
  await expect(notice).toContainText(BASE.name);
  expect(await linesWhenShown(page, true)).toEqual(base);
});
