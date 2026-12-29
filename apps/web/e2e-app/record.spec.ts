/**
 * Not a test: fetches again the map data the end-to-end test's project brings (fixture.ts, FETCHED), when the
 * example's network changes so that its tools read other street tiles. Runs only with E2E_RECORD=1, which lets the
 * API read OpenStreetMap from the public Overpass server (stack.ts):
 *
 *   E2E_RECORD=1 pnpm --filter @mobsimlab/web test:app record
 *
 * It opens the project without the kept data, Runs it once and opens Tables (which read every street tile,
 * place, height and country fact the tools need), exports the project file and keeps its `fetched/*.json` files,
 * gzipped, in FETCHED.
 */
import { join } from "node:path";
import { writeFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { expect, test } from "@playwright/test";
import { readZip } from "../src/features/gtfs/zip";
import { FETCHED } from "./fixture";
import { LOCAL_KEY_HEADER } from "./stack";

test.skip(!process.env.E2E_RECORD, "only with E2E_RECORD=1");

test("fetch the map data the test project brings", async ({ page }) => {
  test.setTimeout(30 * 60_000);
  await page.setExtraHTTPHeaders({ [LOCAL_KEY_HEADER]: process.env.E2E_LAUNCH_KEY! });
  await page.route(/^https?:\/\/(?!127\.0\.0\.1[:/])/, (route) => route.abort());
  await page.goto("/");
  await page.locator('input[type=file][accept=".mslab"]').setInputFiles(process.env.E2E_FIXTURE!);
  await page.getByRole("button", { name: "Not now" }).click();
  await page
    .getByRole("region", { name: "My projects" })
    .getByRole("button", { name: new RegExp(`^${process.env.E2E_PROJECT_NAME!}`) })
    .click();
  for (const check of [
    "Find maximum capacity",
    "Ridership estimates",
    "Simulate street peaks",
    "Count vehicle conflicts",
  ])
    await page.getByRole("checkbox", { name: check }).uncheck();
  await page.getByRole("button", { name: "Run simulation" }).click();
  await expect(page.getByText("Simulation complete.").last()).toBeVisible({ timeout: 25 * 60_000 });
  // Tables reads the places around the stations too; wait until it has stopped fetching for half a minute.
  await page.getByRole("link", { name: "Tables", exact: true }).click();
  let quiet = 0;
  page.on("request", (r) => {
    if (r.url().includes("/api/street-network/")) quiet = 0;
  });
  while (quiet < 30) {
    await page.waitForTimeout(1000);
    quiet++;
  }

  const project = /\/projects\/([^/]+)/.exec(page.url())![1];
  const res = await page.request.get(`/api/projects/${project}/mslab`);
  expect(res.ok()).toBe(true);
  const files = await readZip(new Uint8Array(await res.body()), (n) => /^fetched\/[^/]+\.json$/.test(n));
  expect(Object.keys(files).length).toBeGreaterThan(0);
  for (const [name, text] of Object.entries(files))
    writeFileSync(join(FETCHED, `${name.slice("fetched/".length)}.gz`), gzipSync(text, { level: 9 }));
});
