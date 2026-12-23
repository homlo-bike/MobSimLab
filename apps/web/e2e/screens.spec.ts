/**
 * Screenshot tests of the main tabs (e2e/README.md): the Damascus example project (examples/projects) opened in
 * the screenshot build of the static viewer, each tab compared with its kept screenshot. A change in how a tab
 * looks fails the test and shows the difference; when the change is meant, the kept screenshots are updated.
 *
 * The basemap is replaced by a plain background (no tiles from the internet), so the screenshots show only the
 * project's own lines, tracks and stations, and change only when MobSimLab draws them differently.
 */
import { expect, type Page, test } from "@playwright/test";

/** The example project's id (examples/projects/damascus-tram-and-bus-network.mslab). */
const DAMASCUS = "f9128804-cdc6-4e35-8852-7b0552117555";

/** A basemap style with nothing but a background, light or dark. */
const plainStyle = (dark: boolean) =>
  JSON.stringify({
    version: 8,
    name: "plain",
    sources: {},
    layers: [
      { id: "background", type: "background", paint: { "background-color": dark ? "#1e293b" : "#f1f5f9" } },
    ],
  });

test.beforeEach(async ({ page }) => {
  // Nothing from the internet: the basemap's style is the plain one, everything else (tiles, fonts) is refused.
  await page.route(/^https?:\/\/(?!localhost[:/])/, (route) => {
    const url = route.request().url();
    if (url.includes("/styles/"))
      return route.fulfill({ contentType: "application/json", body: plainStyle(url.includes("dark")) });
    return route.abort();
  });
  // A fixed day, so nothing on screen depends on when the test runs.
  await page.clock.setFixedTime(new Date("2026-06-01T08:00:00Z"));
});

/** Purpose: open a tab of the example project and wait until the page has settled. */
async function openTab(page: Page, tab: string) {
  await page.goto(`/projects/${DAMASCUS}/${tab}`);
  await expect(page.getByText("Damascus tram and bus network").first()).toBeVisible({ timeout: 30_000 });
  await page.waitForLoadState("networkidle");
}

/**
 * Purpose: wait until the map has moved onto the project. It starts on Europe (a scale bar of hundreds of km)
 * and fits the project's lines (a few km or less). Known bug: when the map changes size while the project
 * loads (the phone layout, a theme change), it sometimes stays on Europe (features/area/useAreaZoom.ts gives
 * up on any map move); the page is then opened again, up to three times.
 */
async function mapOnProject(page: Page) {
  const fitted = /^\s*(\d{1,2}\s+km|\d+\s+m)\s*$/;
  for (let attempt = 1; ; attempt++) {
    try {
      await expect(page.locator(".maplibregl-ctrl-scale")).toHaveText(fitted, { timeout: 15_000 });
      return;
    } catch (e) {
      test.info().annotations.push({ type: "map missed the project", description: `attempt ${attempt}` });
      if (attempt === 3) throw e;
      await page.reload();
      await page.waitForLoadState("networkidle");
    }
  }
}

/** Purpose: tick the project layers the map keeps shown on every tab (Map layers → Always show). */
async function showProjectLayers(page: Page, layers: string[]) {
  await page.getByRole("button", { name: "Map layers" }).click();
  for (const name of layers) await page.getByRole("checkbox", { name, exact: true }).check();
  await page.getByRole("button", { name: "Map layers" }).click();
}

test("projects home", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByText("Damascus tram and bus network").first()).toBeVisible({ timeout: 30_000 });
  await expect(page).toHaveScreenshot("home.png");
});

test("Simulator: service lines, tracks and stations on the map", async ({ page, isMobile }) => {
  await openTab(page, "simulator");
  await mapOnProject(page);
  await showProjectLayers(page, ["Service lines", "Tracks", "Stations"]);
  await expect(page).toHaveScreenshot("simulator.png");
  if (isMobile) return;
  // Closer in on the centre of the tram network, where the tram lines must follow the curves and switches of
  // the track, not cut across them from station to station.
  const map = await page.locator(".maplibregl-canvas").boundingBox();
  if (!map) throw new Error("no map");
  await page.mouse.move(map.x + map.width * 0.33, map.y + map.height * 0.46);
  for (let i = 0; i < 4; i++) {
    await page.mouse.wheel(0, -300);
    await page.waitForTimeout(400);
  }
  await expect(page).toHaveScreenshot("simulator-trams-close.png");
});

test("Create", async ({ page, isMobile }) => {
  await openTab(page, "create");
  // A phone does not open Create: it says Create needs a larger screen (Workspace.tsx, `isPhone`).
  if (isMobile)
    await expect(page.getByRole("heading", { name: "Create needs a larger screen" })).toBeVisible();
  else await mapOnProject(page);
  await expect(page).toHaveScreenshot("create.png");
});

test("Schematic", async ({ page }) => {
  await openTab(page, "schematic");
  await expect(page).toHaveScreenshot("schematic.png");
});

test("GIS", async ({ page }) => {
  await openTab(page, "gis");
  await mapOnProject(page);
  await expect(page).toHaveScreenshot("gis.png");
});

test("Tables", async ({ page }) => {
  await openTab(page, "tables");
  // Tables starts its calculations a moment after it opens, and the travel times for the benefits start after the
  // others: wait until nothing has been calculating for 6 s.
  const calculating = page.getByText(/^Calculating/);
  for (let quiet = 0, waited = 0; quiet < 6; waited++) {
    if (waited > 120) throw new Error("Tables kept calculating for 2 minutes");
    await page.waitForTimeout(1000);
    quiet = (await calculating.count()) === 0 ? quiet + 1 : 0;
  }
  // The railway's results come last: on a phone no "Calculating" shows while they load, so the quiet wait alone
  // can end before them. They are done when their note (the example has none calculated) shows.
  await expect(page.getByText(/^Not calculated yet/)).toBeVisible({ timeout: 60_000 });
  await expect(page).toHaveScreenshot("tables.png", { fullPage: true });
});

test("Preferences", async ({ page }) => {
  await openTab(page, "preferences");
  await expect(page).toHaveScreenshot("preferences.png", { fullPage: true });
});
