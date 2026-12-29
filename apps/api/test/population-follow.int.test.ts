import type { NestExpressApplication } from "@nestjs/platform-express";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { AppConfig } from "../src/config/env";
import { emptyGrid } from "../src/gateway/worldpop.client";
import { projectsToFollow } from "../src/geodata/area-follow";
import { FREED_GRACE_MS } from "../src/geodata/area-tiles";
import { GeodataService } from "../src/geodata/geodata.service";
import { PopulationLayersService } from "../src/population/layers.service";
import { createApp, testConfig } from "./support/app";
import { startDatabase, type TestDatabase } from "./support/database";
import { cookieValue, signIn, startIdp, type TestIdp } from "./support/idp";

type LonLat = [number, number];
type Box = [number, number, number, number];

/** A square polygon round a point, about 1.5 km wide unless `d` says otherwise, at full detail. */
const square = (id: string, [lon, lat]: LonLat, d = 0.007) => ({
  id,
  name: id,
  detail: "full",
  ring: [
    [lon - d, lat - d],
    [lon + d, lat - d],
    [lon + d, lat + d],
    [lon - d, lat + d],
    [lon - d, lat - d],
  ],
});
const A: LonLat = [36.29, 33.51];
const B: LonLat = [36.45, 33.51];

/**
 * Integration: population that follows the project area cell by cell (optional project area, phase 4.3), WorldPop
 * faked as one person a cell: a grown area reads only the part the layer does not hold, a shrunk one keeps the freed
 * polygon's cells for 24 hours and then removes them; layers the planner imported are left alone.
 */
describe("Population following the project area", () => {
  let db: TestDatabase;
  let idp: TestIdp;
  let app: NestExpressApplication;
  let config: AppConfig;
  let project = "";
  let layer = "";
  const asked: Box[] = [];

  const server = () => app.getHttpServer();
  const layers = () => app.get(PopulationLayersService);
  async function query(q: string, args: unknown[] = []) {
    const su = await db.superuser();
    try {
      return (await su.query(q, args)).rows;
    } finally {
      await su.end();
    }
  }
  const setArea = (...polygons: object[]) =>
    query(`UPDATE project.project SET area_polygons = $2 WHERE id = $1`, [project, JSON.stringify(polygons)]);
  /** The layer's cells near a point, and its totals. */
  async function cells(at: LonLat, id = layer): Promise<number> {
    const r = await query(
      `SELECT count(*)::int AS n FROM geo.population_feature
       WHERE layer_id = $1 AND abs(ST_X(ST_Centroid(geom)) - $2) < 0.02`,
      [id, at[0]],
    );
    return r[0].n as number;
  }
  async function totals(id = layer): Promise<{ people: number; count: number; real: number }> {
    const r = await query(
      `SELECT people_total AS people, feature_count AS count,
         (SELECT count(*)::int FROM geo.population_feature WHERE layer_id = $1) AS real
       FROM geo.population_layer WHERE id = $1`,
      [id],
    );
    return { people: Number(r[0].people), count: r[0].count as number, real: r[0].real as number };
  }
  async function addLayer(auto: boolean, polygons: unknown[] | null = []): Promise<string> {
    const r = await query(
      `INSERT INTO geo.population_layer (project_id, name, source, kind, status, confidence, reference_year,
         resolution_m, options)
       VALUES ($1, 'WorldPop 2025', 'worldpop', 'grid', 'ready', 'medium', 2025, 100, $2) RETURNING id`,
      [project, JSON.stringify({ year: 2025, auto, ...(polygons ? { polygons } : {}) })],
    );
    return r[0].id as string;
  }

  beforeAll(async () => {
    db = await startDatabase();
    idp = await startIdp();
    config = testConfig({
      db: { host: db.host, port: db.port, name: "mobsimlab" },
      secrets: { ...testConfig().secrets, db_app_password: db.appPassword },
      oidc: { issuer: idp.issuer, clientId: "mobsimlab", allowInsecureHttp: true },
    });
    app = await createApp(config);
    vi.spyOn(
      layers() as unknown as { worldPopGrid(p: string, a: Box, b: Box, y: number): unknown },
      "worldPopGrid",
    ).mockImplementation(async (_p: string, _a: Box, box: Box) => {
      asked.push(box);
      const g = emptyGrid(box);
      g.people.fill(1);
      return g;
    });
    const res = await signIn(app, idp, "alice");
    const cookie = `msl_session=${cookieValue(res, "msl_session")}`;
    const csrf = (await request(server()).get("/api/auth/me").set("Cookie", cookie)).body.csrfToken;
    const write = (r: request.Test) =>
      r.set("Cookie", cookie).set("Origin", config.publicUrl.origin).set("X-CSRF-Token", csrf);
    await write(request(server()).post("/api/setup/finish")).send({});
    project = (await write(request(server()).post("/api/projects")).send({ name: "Homs" })).body.project.id;
    await setArea(square("a1", A));
    layer = await addLayer(true);
  }, 240_000);

  afterAll(async () => {
    vi.restoreAllMocks();
    await app?.close();
    await idp?.server.stop();
    await db?.container.stop();
  });

  it("fills a layer that holds nothing yet, then reads nothing while the area stays", async () => {
    expect(await projectsToFollow(app.get(GeodataService))).toContain(project);
    await layers().followArea(project);
    expect(await cells(A)).toBeGreaterThan(0);
    const t = await totals();
    expect(t.count).toBe(t.real);
    expect(t.people).toBe(t.real);
    expect(await projectsToFollow(app.get(GeodataService))).not.toContain(project);
    asked.length = 0;
    await layers().followArea(project);
    expect(asked).toEqual([]);
    expect((await totals()).real).toBe(t.real);
  });

  it("reads only the part a grown area adds", async () => {
    const atA = await cells(A);
    await setArea(square("a1", A), square("a2", B));
    asked.length = 0;
    await layers().followArea(project);
    expect(asked.length).toBe(1);
    expect(asked[0]![0]).toBeGreaterThan(36.4);
    expect(await cells(A)).toBe(atA);
    expect(await cells(B)).toBeGreaterThan(0);
    const t = await totals();
    expect(t.count).toBe(t.real);
  });

  it("adds the cells once when two follows run at once", async () => {
    await setArea(square("a1", A), square("a2", B), square("a3", [36.6, 33.51]));
    await Promise.all([layers().followArea(project), layers().followArea(project)]);
    const r = await query(
      `SELECT count(*)::int AS n FROM (SELECT geom FROM geo.population_feature WHERE layer_id = $1
         GROUP BY geom HAVING count(*) > 1) d`,
      [layer],
    );
    expect(r[0].n).toBe(0);
    expect(await cells([36.6, 33.51])).toBeGreaterThan(0);
    await setArea(square("a1", A), square("a2", B));
  });

  it("changes nothing when WorldPop gives no grid, and asks again next time", async () => {
    const before = await totals();
    const grid = vi.spyOn(layers() as unknown as { worldPopGrid(): Promise<unknown> }, "worldPopGrid");
    grid.mockResolvedValueOnce(null);
    await setArea(square("a1", A), square("a2", B), square("a4", [36.7, 33.51]));
    await expect(layers().followArea(project)).rejects.toThrow(/WorldPop/);
    expect((await totals()).real).toBe(before.real);
    await layers().followArea(project);
    expect(await cells([36.7, 33.51])).toBeGreaterThan(0);
  });

  it("adds no cell twice inside an area grown on all sides", async () => {
    const atA = await cells(A);
    await setArea(square("a1", A, 0.01), square("a2", B));
    await layers().followArea(project);
    // Cells are about 0.00083° wide: the ring round A adds cells, and A's own are not read again.
    const r = await query(
      `SELECT count(*)::int AS n FROM (SELECT geom FROM geo.population_feature WHERE layer_id = $1
         GROUP BY geom HAVING count(*) > 1) d`,
      [layer],
    );
    expect(r[0].n).toBe(0);
    expect(await cells(A)).toBeGreaterThan(atA);
  });

  it("keeps a freed polygon's cells for 24 hours, takes them back within it, then removes them", async () => {
    const now = new Date();
    const atB = await cells(B);
    await setArea(square("a1", A, 0.01));
    const freed = (await layers().followArea(project, now))!;
    // The small square A had before the last test is freed too, a moment earlier.
    expect(freed.nextDropAt!.getTime()).toBeLessThanOrEqual(now.getTime() + FREED_GRACE_MS);
    expect(freed.nextDropAt!.getTime()).toBeGreaterThan(now.getTime() + FREED_GRACE_MS - 60_000);
    expect(await cells(B)).toBe(atB);

    await setArea(square("a1", A, 0.01), square("a2", B));
    asked.length = 0;
    await layers().followArea(project, new Date(now.getTime() + 60_000));
    expect(asked).toEqual([]);

    await setArea(square("a1", A, 0.01));
    const t1 = new Date(now.getTime() + 120_000);
    await layers().followArea(project, t1);
    expect(await cells(B)).toBe(atB);
    await layers().followArea(project, new Date(t1.getTime() + FREED_GRACE_MS));
    expect(await cells(B)).toBe(0);
    expect(await cells(A)).toBeGreaterThan(0);
    const t = await totals();
    expect(t.count).toBe(t.real);
  });

  it("leaves a layer the planner imported, and an area download without held polygons, alone", async () => {
    const own = await addLayer(false);
    const old = await addLayer(true, null);
    await layers().followArea(project);
    expect((await totals(own)).real).toBe(0);
    expect((await totals(old)).real).toBe(0);
  });
});
