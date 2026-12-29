import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { NestExpressApplication } from "@nestjs/platform-express";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { AppConfig } from "../src/config/env";
import { GhslClient, GhslError } from "../src/gateway/ghsl.client";
import { HrslClient } from "../src/gateway/hrsl.client";
import { OverpassClient, OverpassError } from "../src/gateway/overpass.client";
import { factKey, ProjectDataCache } from "../src/projects/data-cache";
import { PopulationService } from "../src/population/population.service";
import { WorldPopClient, WorldPopError } from "../src/gateway/worldpop.client";
import { converterFor } from "../src/population/crs";
import { PopulationLayersService, RETRY_AFTER_MS } from "../src/population/layers.service";
import { createApp, testConfig } from "./support/app";
import { startDatabase, type TestDatabase } from "./support/database";
import { cookieValue, signIn, startIdp, type TestIdp } from "./support/idp";
import { buildTiff, buildZip } from "./support/tiff";

/** While set, the borders shipped with the app place no point in a country, so the countries are asked of Overpass. */
const shipped = vi.hoisted(() => ({ none: false }));
vi.mock("../src/gateway/country-borders", async (load) => {
  const real = await load<typeof import("../src/gateway/country-borders")>();
  return {
    ...real,
    borderCodesAt: async (pts: [number, number][]) =>
      shipped.none ? { codes: [], missed: true } : real.borderCodesAt(pts),
    borderCountryAt: async (lon: number, lat: number) =>
      shipped.none ? null : real.borderCountryAt(lon, lat),
  };
});

/** Integration: population layers of a project (06-gis §3): imports, uploads, primary layer, difference. */
describe("population layers", () => {
  let db: TestDatabase;
  let idp: TestIdp;
  let app: NestExpressApplication;
  let config: AppConfig;
  let ghslDir: string;
  const browsers: Record<string, { cookie: string; csrf: string; id: string }> = {};

  async function login(sub: string): Promise<void> {
    const res = await signIn(app, idp, sub);
    const token = cookieValue(res, "msl_session");
    if (!token) throw new Error(`${sub} could not sign in`);
    const cookie = `msl_session=${token}`;
    const me = (await request(app.getHttpServer()).get("/api/auth/me").set("Cookie", cookie)).body;
    browsers[sub] = { cookie, csrf: me.csrfToken, id: me.user.id };
  }

  const as = (sub: string) => {
    const b = browsers[sub]!;
    const server = app.getHttpServer();
    const write = (r: request.Test) =>
      r.set("Cookie", b.cookie).set("Origin", config.publicUrl.origin).set("X-CSRF-Token", b.csrf);
    return {
      get: (path: string) => request(server).get(path).set("Cookie", b.cookie),
      post: (path: string, body: object = {}) => write(request(server).post(path)).send(body),
      put: (path: string, body: object) => write(request(server).put(path)).send(body),
      patch: (path: string, body: object) => write(request(server).patch(path)).send(body),
      del: (path: string) => write(request(server).delete(path)).send({}),
      upload: (path: string, info: object, bytes: Uint8Array) =>
        write(request(server).post(path))
          .query({ info: JSON.stringify(info) })
          .set("Content-Type", "application/octet-stream")
          .send(Buffer.from(bytes)),
    };
  };

  // GHSL tile R5 C19 (0° to 10° E, 40° to 50° N) at 0.01°: 2 people per cell.
  const tile = buildZip({
    "GHS_POP_R5_C19.tif": buildTiff({
      width: 1000,
      height: 1000,
      value: () => 2,
      origin: [0, 50],
      pixel: [0.01, 0.01],
      compression: "deflate",
      tile: 256,
    }),
  });

  beforeAll(async () => {
    db = await startDatabase();
    idp = await startIdp();
    ghslDir = await mkdtemp(join(tmpdir(), "ghsl-int-"));
    config = testConfig({
      db: { host: db.host, port: db.port, name: "mobsimlab" },
      secrets: { ...testConfig().secrets, db_app_password: db.appPassword },
      oidc: { issuer: idp.issuer, clientId: "mobsimlab", allowInsecureHttp: true },
    });
    const ghsl = new GhslClient({
      base: "https://ghsl.test/G",
      path: "{epoch}/{res}/R{row}_C{col}.zip",
      cacheDir: ghslDir,
      backoffMs: [],
      fetchImpl: (async (url: string) =>
        url.endsWith("2025/3ss/R5_C19.zip")
          ? new Response(tile, { status: 200 })
          : new Response("no", { status: 404 })) as unknown as typeof fetch,
    });
    // GHSL as if its server did not answer, while `ghslDown` is set.
    const read = ghsl.read.bind(ghsl);
    ghsl.read = (...a: Parameters<GhslClient["read"]>) =>
      ghslDown ? Promise.reject(new GhslError("The GHSL download timed out", 504)) : read(...a);
    // WorldPop: one Luxembourg grid, half a person per 100 m cell.
    const worldpop = {
      entry: async (iso3: string, year?: number) => {
        worldpopEntries++;
        await worldpopGate;
        if (worldpopDown) throw new WorldPopError("WorldPop request timed out", 504);
        return {
          iso3,
          year: year === 2020 ? 2020 : 2025,
          url: "https://data.worldpop.org/GIS/x/lux.tif",
          citation: "WorldPop test citation",
          doi: "",
        };
      },
      file: async () => ({ path: "", header: {} }),
      addTo: async (grid: { people: Float64Array }) => {
        grid.people.fill(0.5);
      },
      downloadProgress: () => null,
    };
    const overpass = {
      run: async () => {
        if (overpassDown) throw new OverpassError("Overpass did not answer within 40 s", 504);
        return JSON.stringify({ elements: [{ tags: { "ISO3166-1:alpha3": "LUX" } }] });
      },
    };
    app = await createApp(config, (b) =>
      b
        .overrideProvider(GhslClient)
        .useValue(ghsl)
        .overrideProvider(WorldPopClient)
        .useValue(worldpop)
        .overrideProvider(OverpassClient)
        .useValue(overpass)
        .overrideProvider(HrslClient)
        .useValue(null),
    );
    await login("alice");
    await as("alice").post("/api/setup/finish");
    await as("alice").put("/api/admin/registration", {
      autoRegistration: true,
      defaultRole: "user",
      allowedEmailDomains: [],
      allowedGroups: [],
    });
    await login("bob");
  }, 180_000);

  afterAll(async () => {
    await app?.close();
    await idp?.server.stop();
    await db?.container.stop();
    await rm(ghslDir, { recursive: true, force: true });
  });

  let project = "";
  /** When set, the Overpass country lookup fails as it did for Damascus. */
  let overpassDown = false;
  /** When set, WorldPop times out as it did for the Syria rebuild. */
  let worldpopDown = false;
  /** WorldPop answers once this settles (imports held while it is pending), and how often it was asked. */
  let worldpopGate: Promise<void> = Promise.resolve();
  let worldpopEntries = 0;
  /** When set, GHSL does not answer either. */
  let ghslDown = false;
  const base = () => `/api/projects/${project}/population`;
  const waitReady = async (layerId: string) => {
    for (let i = 0; i < 100; i++) {
      const l = (await as("alice").get(`${base()}/layers/${layerId}`)).body.layer;
      if (l.status !== "importing") return l;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error("import did not finish");
  };

  it("has no area until one is drawn, then the box round its polygons", async () => {
    project = (await as("alice").post("/api/projects", { name: "Population" })).body.project.id;
    const empty = (await as("alice").get(base())).body;
    expect(empty).toMatchObject({ area: null, layers: [] });
    expect((await as("alice").post(`${base()}/imports`, { source: "ghsl" })).status).toBe(400);
    // Without an area yet, an import covers the map view it is given (an area that follows the drawing).
    const bad = await as("alice").post(`${base()}/imports`, { source: "ghsl", view: [6.2, 49.6, 6.1, 49.7] });
    expect(bad.status).toBe(400);
    const huge = await as("alice").post(`${base()}/imports`, { source: "ghsl", view: [0, 40, 10, 50] });
    expect(huge.status).toBe(400);
    expect(huge.body.message).toMatch(/map view .* zoom in/);
    const viewed = await as("alice").post(`${base()}/imports`, {
      source: "ghsl",
      view: [6.09, 49.59, 6.13, 49.62],
    });
    expect(viewed.status).toBe(201);
    const vl = await waitReady(viewed.body.layer.id);
    expect(vl).toMatchObject({ status: "ready" });
    expect(vl.options.bbox).toEqual([6.09, 49.59, 6.13, 49.62]);
    expect(vl.featureCount).toBeGreaterThan(0);
    await as("alice").del(`${base()}/layers/${vl.id}`);
    const [w, s, e, n] = [6.086, 49.591, 6.134, 49.619];
    const ring = [
      [w, s],
      [e, s],
      [e, n],
      [w, n],
      [w, s],
    ];
    const saved = await as("alice").put(`/api/projects/${project}/area`, {
      polygons: [{ id: "a1", name: "Area", detail: "full", ring }],
      import: false,
    });
    expect(saved.status).toBe(200);
    const o = (await as("alice").get(base())).body;
    expect(o.area.bbox).toEqual([w, s, e, n]);
    // Someone without access cannot tell the project exists.
    expect((await as("bob").get(base())).status).toBe(404);
  });

  let ghsl = "";
  let worldpop = "";
  it("imports GHSL and WorldPop for the project area in the background", async () => {
    const g = await as("alice").post(`${base()}/imports`, { source: "ghsl" });
    expect(g.status).toBe(201);
    expect(g.body.layer).toMatchObject({
      source: "ghsl",
      status: "importing",
      referenceYear: 2025,
      resolutionM: 100,
    });
    const gl = await waitReady(g.body.layer.id);
    expect(gl).toMatchObject({ status: "ready", name: "GHSL 2025, 100 m", confidence: "medium" });
    expect(gl.options.tiles).toEqual(["R5_C19"]);
    // 2 people per 0.01° cell whose centre lies in the area.
    expect(gl.peopleTotal / 2).toBe(gl.featureCount);
    expect(gl.featureCount).toBeGreaterThan(10);
    expect(gl.citation).toMatch(/GHS-POP R2023A/);
    ghsl = gl.id;

    const w = await as("alice").post(`${base()}/imports`, { source: "worldpop", year: 2020 });
    const wl = await waitReady(w.body.layer.id);
    expect(wl).toMatchObject({
      status: "ready",
      source: "worldpop",
      referenceYear: 2020,
      citation: "WorldPop test citation",
    });
    expect(wl.options.countries).toEqual(["LUX"]);
    expect(wl.peopleTotal).toBeCloseTo(wl.featureCount * 0.5, 6);
    worldpop = wl.id;
    expect((await as("alice").post(`${base()}/imports`, { source: "ghsl", epoch: 2026 })).status).toBe(400);
  });

  it("counts people past the primary layer's area from WorldPop's live grid, not as nobody", async () => {
    // The WorldPop layer was imported for the area (6.086 to 6.134 E); the box reaches 0.016° past its east edge,
    // as the demand model's 2 km round the lines does.
    await as("alice").put(`${base()}/primary`, { layerId: worldpop });
    const g = await as("alice").post(`${base()}/grid`, { bbox: [6.12, 49.6, 6.15, 49.61] });
    expect(g.body.status).toBe("ready");
    const people = g.body.grid.people as number[];
    // Half a person a cell inside the layer and, from the live grid, outside it: no empty cells.
    expect(people.every((v) => Math.abs(v - 0.5) < 0.01)).toBe(true);
    expect(g.body.source).toMatchObject({ id: `layer:${worldpop}` });
    expect(g.body.source.outside).toMatchObject({ id: "worldpop_r2025a", countries: ["LUX"] });
    expect(g.body.source.outside.people).toBeGreaterThan(100);
    // Inside the area the layer stands alone.
    const inside = await as("alice").post(`${base()}/grid`, { bbox: [6.1, 49.6, 6.12, 49.61] });
    expect(inside.body.source.outside).toBeUndefined();
    await as("alice").put(`${base()}/primary`, { layerId: null });
  });

  let zones = "";
  it("stores the planner's own GeoJSON zones, CSV values per zone, CSV points and a GeoTIFF in UTM", async () => {
    const details = { name: "Census zones", licence: "Own data", confidence: "high", referenceYear: 2022 };
    const fc = {
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          properties: { id: "Z1", pop: 1000 },
          geometry: {
            type: "Polygon",
            coordinates: [
              [
                [6.1, 49.6],
                [6.11, 49.6],
                [6.11, 49.61],
                [6.1, 49.61],
                [6.1, 49.6],
              ],
            ],
          },
        },
        {
          type: "Feature",
          properties: { id: "Z2", pop: 500 },
          geometry: {
            type: "Polygon",
            coordinates: [
              [
                [6.11, 49.6],
                [6.12, 49.6],
                [6.12, 49.61],
                [6.11, 49.61],
                [6.11, 49.6],
              ],
            ],
          },
        },
      ],
    };
    const z = await as("alice").upload(
      `${base()}/uploads`,
      { details, file: { format: "geojson", peopleField: "pop", zoneField: "id" } },
      new TextEncoder().encode(JSON.stringify(fc)),
    );
    expect(z.status).toBe(201);
    expect(z.body.layer).toMatchObject({
      kind: "zones",
      status: "ready",
      peopleTotal: 1500,
      featureCount: 2,
      referenceYear: 2022,
    });
    expect(z.body.layer.coverage).toEqual([6.1, 49.6, 6.12, 49.61]);
    zones = z.body.layer.id;
    // The layer keeps the size of its features, so the project's contents need not measure them again (0066),
    // and the features are analysed for the planner after the import.
    const su = await db.superuser();
    try {
      const kept = await su.query(
        `SELECT l.feature_bytes::bigint AS kept,
                (SELECT sum(pg_column_size(geom) + 16) FROM geo.population_feature WHERE layer_id = l.id)::bigint AS now
         FROM geo.population_layer l WHERE l.id = $1`,
        [zones],
      );
      expect(Number(kept.rows[0].kept)).toBeGreaterThan(0);
      expect(kept.rows[0].kept).toBe(kept.rows[0].now);
      await expect
        .poll(
          async () =>
            (
              await su.query(
                `SELECT coalesce(last_analyze, last_autoanalyze) IS NOT NULL AS done FROM pg_stat_user_tables
                 WHERE schemaname = 'geo' AND relname = 'population_feature'`,
              )
            ).rows[0].done,
          { timeout: 10_000 },
        )
        .toBe(true);
    } finally {
      await su.end();
    }

    const joined = await as("alice").upload(
      `${base()}/uploads`,
      {
        details: { ...details, name: "Census 2024" },
        file: { format: "csv", mode: "zones", zoneField: "zone", peopleField: "people", zonesLayerId: zones },
      },
      new TextEncoder().encode("zone;people\nZ1;1100\nZ9;5\n"),
    );
    expect(joined.status).toBe(201);
    expect(joined.body.layer).toMatchObject({ kind: "zones", peopleTotal: 1100, featureCount: 1 });
    expect(joined.body.layer.options.notes).toEqual([
      "1 zone ids of the CSV match no zone and were left out.",
    ]);

    const pts = await as("alice").upload(
      `${base()}/uploads`,
      {
        details: { ...details, name: "Addresses" },
        file: { format: "csv", mode: "points", lonField: "x", latField: "y", peopleField: "n" },
      },
      new TextEncoder().encode("x,y,n\n6.105,49.605,3\n6.115,49.605,4\n"),
    );
    expect(pts.body.layer).toMatchObject({ kind: "points", peopleTotal: 7 });

    const utm = converterFor(32632);
    const [x0, y0] = utm.fromLonLat([6.1, 49.61]);
    const tif = buildTiff({
      width: 10,
      height: 10,
      value: () => 1,
      origin: [Math.round(x0), Math.round(y0)],
      pixel: [100, 100],
      epsg: 32632,
      geographic: false,
      compression: "deflate",
    });
    const grid = await as("alice").upload(
      `${base()}/uploads`,
      { details: { ...details, name: "Census grid" }, file: { format: "geotiff" } },
      tif,
    );
    expect(grid.status).toBe(201);
    expect(grid.body.layer).toMatchObject({ kind: "grid", peopleTotal: 100, featureCount: 100 });
    expect(grid.body.layer.resolutionM).toBeCloseTo(100, -1);

    const bad = await as("alice").upload(
      `${base()}/uploads`,
      { details, file: { format: "geotiff" } },
      new Uint8Array(10),
    );
    expect(bad.status).toBe(400);
    expect(bad.body.message).toMatch(/not a TIFF/);
    const noField = await as("alice").upload(
      `${base()}/uploads`,
      { details, file: { format: "geojson", peopleField: "nope" } },
      new TextEncoder().encode(JSON.stringify(fc)),
    );
    expect(noField.body.message).toMatch(/No feature has the field "nope"/);
    expect((await as("alice").get(base())).body.layers.length).toBe(6);
  });

  it("feeds the primary layer to the noise map and benefit tables, and WorldPop when there is none", async () => {
    const box = [6.1, 49.6, 6.12, 49.61];
    const set = await as("alice").put(`${base()}/primary`, { layerId: zones });
    expect(
      set.body.layers.filter((l: { isPrimary: boolean }) => l.isPrimary).map((l: { id: string }) => l.id),
    ).toEqual([zones]);
    const g = await as("alice").post(`${base()}/grid`, { bbox: box });
    expect(g.status).toBe(200);
    expect(g.body.status).toBe("ready");
    expect(g.body.source).toMatchObject({ id: `layer:${zones}`, name: "Census zones", year: 2022 });
    const sum = (g.body.grid.people as number[]).reduce((a, v) => a + v, 0);
    // People per cell are rounded to hundredths.
    expect(Math.abs(sum - 1500)).toBeLessThan(2);
    const b = await as("alice").post(`${base()}/catchments`, {
      areas: [
        {
          id: "west",
          ring: [
            [6.1, 49.6],
            [6.11, 49.6],
            [6.11, 49.61],
            [6.1, 49.61],
            [6.1, 49.6],
          ],
        },
      ],
    });
    expect(Math.abs(b.body.populations.west - 1000)).toBeLessThan(2);
    expect(b.body.source.name).toBe("Census zones");
    // A large network: 400 catchments of 200 corners (about 3 MB) is accepted, not refused as too large.
    const circle = (cx: number) =>
      Array.from({ length: 200 }, (_, k) => {
        const a = (2 * Math.PI * Math.min(k, 198)) / 199;
        return [cx + 0.004123456789 * Math.cos(a), 49.605 + 0.003123456789 * Math.sin(a)];
      });
    const many = await as("alice").post(`${base()}/catchments`, {
      areas: Array.from({ length: 400 }, (_, i) => ({ id: `s${i}`, ring: circle(6.104 + (i % 10) * 0.001) })),
    });
    expect(many.status).toBe(200);
    expect(Object.keys(many.body.populations)).toHaveLength(400);
    // No access, no project data.
    expect((await as("bob").post(`${base()}/grid`, { bbox: box })).status).toBe(404);
    // Back to WorldPop's live grid (stubbed: half a person per cell).
    await as("alice").put(`${base()}/primary`, { layerId: null });
    const live = await as("alice").post(`${base()}/grid`, { bbox: box });
    expect(live.body.source.id).toBe("worldpop_r2025a");
  });

  it("spreads a community point's people over its radius, so a catchment counts its share (O89)", async () => {
    // An IOM DTM-style file: households per site, 5 people per household, spread over 500 m.
    const up = await as("alice").upload(
      `${base()}/uploads`,
      {
        details: {
          name: "DTM sites",
          licence: "IOM DTM terms",
          citation: "IOM Displacement Tracking Matrix (DTM)",
          confidence: "medium",
          referenceYear: 2026,
        },
        file: {
          format: "csv",
          mode: "points",
          lonField: "Longitude",
          latField: "Latitude",
          peopleField: "Households",
          householdSize: 5,
          spreadM: 500,
        },
      },
      new TextEncoder().encode("Latitude,Longitude,Households\n49.605,6.105,200\n"),
    );
    expect(up.status).toBe(201);
    expect(up.body.layer).toMatchObject({ kind: "points", peopleTotal: 1000 });
    const id = up.body.layer.id;
    await as("alice").put(`${base()}/primary`, { layerId: id });
    const g = await as("alice").post(`${base()}/grid`, { bbox: [6.09, 49.595, 6.12, 49.615] });
    const people = g.body.grid.people as number[];
    // The total is unchanged, over many cells instead of one.
    expect(Math.abs(people.reduce((a, v) => a + v, 0) - 1000)).toBeLessThan(2);
    expect(people.filter((v) => v > 0).length).toBeGreaterThan(20);
    // A catchment holding the west half of the circle counts about half the people.
    const b = await as("alice").post(`${base()}/catchments`, {
      areas: [
        {
          id: "west",
          ring: [
            [6.09, 49.595],
            [6.105, 49.595],
            [6.105, 49.615],
            [6.09, 49.615],
            [6.09, 49.595],
          ],
        },
      ],
    });
    expect(b.body.populations.west).toBeGreaterThan(350);
    expect(b.body.populations.west).toBeLessThan(650);
    await as("alice").put(`${base()}/primary`, { layerId: zones });
    expect((await as("alice").del(`${base()}/layers/${id}`)).status).toBe(200);
  });

  it("shows a layer and the difference between two layers on a lattice", async () => {
    const one = (await as("alice").post(`${base()}/lattice`, { layerId: zones, cellM: 1000 })).body;
    expect(one.cellM).toBe(1019);
    const total = (one.grid.values as number[]).reduce((a, v) => a + v, 0);
    expect(total).toBeCloseTo(1500, 0);
    const diff = (
      await as("alice").post(`${base()}/lattice`, { layerId: zones, minusId: worldpop, cellM: 1000 })
    ).body;
    const wl = (await as("alice").get(`${base()}/layers/${worldpop}`)).body.layer;
    const dsum = (diff.grid.values as number[]).reduce((a, v) => a + v, 0);
    expect(dsum).toBeCloseTo(1500 - wl.peopleTotal, -1);
    expect((await as("alice").post(`${base()}/lattice`, { layerId: zones, cellM: 10 })).status).toBe(400);
  });

  it("changes details, deletes layers and keeps an audit trail", async () => {
    const p = await as("alice").patch(`${base()}/layers/${ghsl}`, { confidence: "low", name: "GHSL check" });
    expect(p.body.layer).toMatchObject({ confidence: "low", name: "GHSL check" });
    await as("alice").put(`${base()}/primary`, { layerId: ghsl });
    expect((await as("alice").del(`${base()}/layers/${ghsl}`)).status).toBe(200);
    const after = (await as("alice").get(base())).body.layers;
    expect(after.some((l: { id: string }) => l.id === ghsl)).toBe(false);
    expect(after.some((l: { isPrimary: boolean }) => l.isPrimary)).toBe(false);
    const su = await db.superuser();
    const { rows } = await su.query(
      "SELECT action FROM audit.record WHERE object_id = $1 AND action LIKE 'project.population%' ORDER BY seq",
      [project],
    );
    await su.end();
    expect(rows.map((r) => r.action)).toEqual(
      expect.arrayContaining([
        "project.population_imported",
        "project.population_uploaded",
        "project.population_primary_changed",
        "project.population_layer_changed",
        "project.population_layer_deleted",
      ]),
    );
  });

  it("lets the layer downloaded for a smaller area take the place of the earlier one", async () => {
    await as("alice").put(`${base()}/primary`, { layerId: worldpop });
    const me = (await as("alice").get("/api/auth/me")).body.user;
    const actor = { userId: me.id as string, role: me.role as never, ipHash: null, requestId: null };
    // What saving a smaller area does (projects/area.service.ts): an import that follows the area.
    const started = await app
      .get(PopulationLayersService)
      .startImport(
        actor,
        project,
        { source: "worldpop", confidence: "medium", year: 2020 },
        { replaces: worldpop },
      );
    expect(started.options).toMatchObject({ auto: true, year: 2020 });
    expect((started.options.polygons as unknown[]).length).toBe(1);
    await waitReady(started.id);
    let layers: { id: string; status: string; isPrimary: boolean }[] = [];
    for (let i = 0; i < 100; i++) {
      layers = (await as("alice").get(base())).body.layers;
      if (!layers.some((l) => l.id === worldpop)) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    // The earlier layer is gone, and the new one is used by the project as that one was.
    expect(layers.some((l) => l.id === worldpop)).toBe(false);
    expect(layers.find((l) => l.id === started.id)).toMatchObject({ status: "ready", isPrimary: true });
  });

  it("imports WorldPop with the countries the project keeps when Overpass does not answer (O89)", async () => {
    overpassDown = true;
    try {
      // (The countries looked up earlier are held in memory for the box: a server restarted since has none.)
      app.get(PopulationService)["countryCache"].clear();
      // The borders shipped with the app find the countries without Overpass.
      const offline = await as("alice").post(`${base()}/imports`, { source: "worldpop", year: 2025 });
      expect(await waitReady(offline.body.layer.id)).toMatchObject({ status: "ready", source: "worldpop" });
      // Where they find none, and the project keeps no countries for its area (the area facts found them offline
      // too, so they are put out of step with the area), Overpass is asked.
      shipped.none = true;
      app.get(PopulationService)["countryCache"].clear();
      const lu = { iso2: "LU", iso3: "LUX", name: "Luxembourg", share: 1 };
      const area = (await as("alice").get(base())).body.area.bbox as number[];
      await app
        .get(ProjectDataCache, { strict: false })
        .put(
          project,
          "facts",
          factKey.areaCountries,
          JSON.stringify({ bbox: area.map((v) => v + 1), main: lu, countries: [lu] }),
        );
      // Without the countries WorldPop cannot be read; GHSL needs none, so it fills the layer.
      const g = await as("alice").post(`${base()}/imports`, { source: "worldpop", year: 2025 });
      expect(await waitReady(g.body.layer.id)).toMatchObject({ status: "ready", source: "ghsl" });
      ghslDown = true;
      const failed = await as("alice").post(`${base()}/imports`, { source: "worldpop", year: 2020 });
      expect(await waitReady(failed.body.layer.id)).toMatchObject({ status: "failed" });
      ghslDown = false;
      const bbox = (await as("alice").get(base())).body.area.bbox;
      const country = { iso2: "LU", iso3: "LUX", name: "Luxembourg", share: 1 };
      await app
        .get(ProjectDataCache, { strict: false })
        .put(
          project,
          "facts",
          factKey.areaCountries,
          JSON.stringify({ bbox, main: country, countries: [country] }),
        );
      const w = await as("alice").post(`${base()}/imports`, { source: "worldpop", year: 2020 });
      const wl = await waitReady(w.body.layer.id);
      expect(wl).toMatchObject({ status: "ready", source: "worldpop" });
      expect(wl.options.countries).toEqual(["LUX"]);
    } finally {
      shipped.none = false;
      overpassDown = false;
      ghslDown = false;
    }
  });

  it("imports GHSL in place of WorldPop when WorldPop times out, and says so", async () => {
    worldpopDown = true;
    try {
      const w = await as("alice").post(`${base()}/imports`, { source: "worldpop", year: 2025 });
      const l = await waitReady(w.body.layer.id);
      expect(l).toMatchObject({
        status: "ready",
        source: "ghsl",
        name: "GHSL 2025, 100 m",
        referenceYear: 2025,
        resolutionM: 100,
      });
      expect(l.peopleTotal).toBeGreaterThan(0);
      expect(l.options.notes[0]).toMatch(
        /WorldPop could not give the grid \(WorldPop request timed out\); GHSL 2025 was used/,
      );
      // GHSL failing too: the layer fails with both reasons and stays WorldPop's.
      ghslDown = true;
      const f = await as("alice").post(`${base()}/imports`, { source: "worldpop", year: 2020 });
      const fl = await waitReady(f.body.layer.id);
      expect(fl).toMatchObject({ status: "failed", source: "worldpop" });
      expect(fl.error).toMatch(/WorldPop request timed out; GHSL could not give it either/);
    } finally {
      worldpopDown = false;
      ghslDown = false;
    }
  });

  it("runs one WorldPop import at a time, the next one waiting its turn (Webtop, 23 Dec)", async () => {
    let open = () => {};
    worldpopGate = new Promise<void>((r) => (open = r));
    try {
      const before = worldpopEntries;
      const first = await as("alice").post(`${base()}/imports`, { source: "worldpop", year: 2020 });
      // The first has reached WorldPop before the second is asked for.
      for (let i = 0; i < 50 && worldpopEntries === before; i++) await new Promise((r) => setTimeout(r, 100));
      const second = await as("alice").post(`${base()}/imports`, { source: "worldpop", year: 2020 });
      expect(first.status).toBe(201);
      expect(second.status).toBe(201);
      let waiting: { status: string; progress: { step: string } | null } | undefined;
      for (let i = 0; i < 50 && waiting?.progress?.step !== "waiting"; i++) {
        await new Promise((r) => setTimeout(r, 100));
        waiting = (await as("alice").get(`${base()}/layers/${second.body.layer.id}`)).body.layer;
      }
      // The second waits with the step "waiting" while the first is under way: WorldPop was asked once.
      expect(waiting).toMatchObject({ status: "importing", progress: { step: "waiting" } });
      expect(worldpopEntries - before).toBe(1);
      open();
      expect(await waitReady(first.body.layer.id)).toMatchObject({ status: "ready" });
      expect(await waitReady(second.body.layer.id)).toMatchObject({ status: "ready" });
      expect(worldpopEntries - before).toBe(2);
    } finally {
      open();
      worldpopGate = Promise.resolve();
    }
  });

  it("starts an import that failed on a busy Overpass again after a wait, and when asked (Syria test)", async () => {
    const layers = app.get(PopulationLayersService);
    const cache = app.get(PopulationService)["countryCache"];
    const bbox = (await as("alice").get(base())).body.area.bbox as number[];
    // The project keeps no countries for this area: they are asked of Overpass.
    const country = { iso2: "LU", iso3: "LUX", name: "Luxembourg", share: 1 };
    await app
      .get(ProjectDataCache, { strict: false })
      .put(
        project,
        "facts",
        factKey.areaCountries,
        JSON.stringify({ bbox: bbox.map((v) => v + 1), main: country, countries: [country] }),
      );
    const until = async (layerId: string, status: string) => {
      for (let i = 0; i < 100; i++) {
        const l = (await as("alice").get(`${base()}/layers/${layerId}`)).body.layer;
        if (l.status === status) return l;
        await new Promise((r) => setTimeout(r, 100));
      }
      throw new Error(`the layer did not turn ${status}`);
    };
    // Countries the shipped borders cannot place, so they are asked of Overpass.
    shipped.none = true;
    overpassDown = true;
    ghslDown = true;
    try {
      Object.assign(layers, { retryAfterMs: [300] });
      cache.clear();
      const w = await as("alice").post(`${base()}/imports`, { source: "worldpop", year: 2020 });
      // Failed meanwhile, so the page says so; then started again by itself once Overpass answers.
      expect(await until(w.body.layer.id, "failed")).toMatchObject({ error: expect.stringMatching(/40 s/) });
      overpassDown = false;
      cache.clear();
      expect((await until(w.body.layer.id, "ready")).options.countries).toEqual(["LUX"]);

      // Without a wait left, it stays failed until someone starts it again.
      Object.assign(layers, { retryAfterMs: [] });
      overpassDown = true;
      cache.clear();
      const f = await as("alice").post(`${base()}/imports`, { source: "worldpop", year: 2020 });
      const id = f.body.layer.id as string;
      await until(id, "failed");
      overpassDown = false;
      cache.clear();
      expect((await as("bob").post(`${base()}/layers/${id}/retry`)).status).toBe(404);
      const again = await as("alice").post(`${base()}/layers/${id}/retry`);
      expect(again.status).toBe(201);
      expect(again.body.layer).toMatchObject({ id, status: "importing", error: null });
      expect(await waitReady(id)).toMatchObject({ status: "ready", source: "worldpop" });
      // Only a failed import is started again.
      expect((await as("alice").post(`${base()}/layers/${id}/retry`)).status).toBe(400);
    } finally {
      shipped.none = false;
      overpassDown = false;
      ghslDown = false;
      Object.assign(layers, { retryAfterMs: RETRY_AFTER_MS });
    }
  });
});
