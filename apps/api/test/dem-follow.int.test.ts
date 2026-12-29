import type { NestExpressApplication } from "@nestjs/platform-express";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { AppConfig } from "../src/config/env";
import type { DemWindow } from "../src/gateway/copernicus-dem.client";
import { projectsToFollow } from "../src/geodata/area-follow";
import { FREED_GRACE_MS } from "../src/geodata/area-tiles";
import { GeodataService } from "../src/geodata/geodata.service";
import { createApp, testConfig } from "./support/app";
import { startDatabase, type TestDatabase } from "./support/database";
import { cookieValue, signIn, startIdp, type TestIdp } from "./support/idp";

type LonLat = [number, number];
type Box = [number, number, number, number];

/** A square polygon round a point, about 1.5 km wide unless `d` says otherwise, at full detail. */
const square = (id: string, [lon, lat]: LonLat, d = 0.007) => {
  return {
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
  };
};
const A: LonLat = [36.29, 33.51];
const B: LonLat = [36.45, 33.51];

/** GLO-30, faked: one arc-second pixels whose height is the box's west edge in thousandths of a degree. */
function heights(box: Box): DemWindow {
  const step = 1 / 3600;
  // Snapped to whole pixels, covering the box, as the real windows.
  const w = Math.floor(box[0] / step) * step;
  const n = Math.ceil(box[3] / step) * step;
  const width = Math.max(1, Math.ceil((box[2] - w) / step));
  const height = Math.max(1, Math.ceil((n - box[1]) / step));
  return {
    width,
    height,
    originLon: w + step / 2,
    originLat: n - step / 2,
    stepLon: step,
    stepLat: step,
    values: new Float32Array(width * height).fill(Math.round(box[0] * 1000)),
  };
}

/**
 * Integration: heights that follow the project area (optional project area, phase 4.3): a grown area fetches heights
 * only for the part no tile covers, a shrunk one keeps the freed tiles for 24 hours and then removes them.
 */
describe("Heights following the project area", () => {
  let db: TestDatabase;
  let idp: TestIdp;
  let app: NestExpressApplication;
  let config: AppConfig;
  let project = "";
  const asked: Box[] = [];

  const server = () => app.getHttpServer();
  const geodata = () => app.get(GeodataService);
  async function setArea(...polygons: object[]): Promise<void> {
    const su = await db.superuser();
    await su.query(`UPDATE project.project SET area_polygons = $2 WHERE id = $1`, [
      project,
      JSON.stringify(polygons),
    ]);
    await su.end();
  }
  /** The import's tiles: their boxes and whether they are freed. */
  async function tiles(): Promise<{ west: number; box: Box; freed: boolean }[]> {
    const su = await db.superuser();
    const r = await su.query(
      `SELECT ST_XMin(envelope) AS w, ST_YMin(envelope) AS s, ST_XMax(envelope) AS e, ST_YMax(envelope) AS n,
         freed_at IS NOT NULL AS freed FROM geo.dem_tile WHERE project_id = $1`,
      [project],
    );
    await su.end();
    return r.rows.map((x) => ({
      west: Number(x.w),
      box: [Number(x.w), Number(x.s), Number(x.e), Number(x.n)] as Box,
      freed: x.freed as boolean,
    }));
  }
  const near = <T extends { west: number }>(ts: T[], [lon]: LonLat): T[] =>
    ts.filter((t) => Math.abs(t.west - lon) < 0.02);

  beforeAll(async () => {
    db = await startDatabase();
    idp = await startIdp();
    config = testConfig({
      db: { host: db.host, port: db.port, name: "mobsimlab" },
      secrets: { ...testConfig().secrets, db_app_password: db.appPassword },
      oidc: { issuer: idp.issuer, clientId: "mobsimlab", allowInsecureHttp: true },
    });
    app = await createApp(config);
    vi.spyOn(geodata().dem, "window").mockImplementation(async (_name: string, box: Box) => {
      asked.push(box);
      return heights(box);
    });
    const res = await signIn(app, idp, "alice");
    const cookie = `msl_session=${cookieValue(res, "msl_session")}`;
    const csrf = (await request(server()).get("/api/auth/me").set("Cookie", cookie)).body.csrfToken;
    const write = (r: request.Test) =>
      r.set("Cookie", cookie).set("Origin", config.publicUrl.origin).set("X-CSRF-Token", csrf);
    await write(request(server()).post("/api/setup/finish")).send({});
    project = (await write(request(server()).post("/api/projects")).send({ name: "Homs" })).body.project.id;
    await setArea(square("a1", A));
    const start = await write(request(server()).post(`/api/projects/${project}/geodata/dem`)).send({});
    expect(start.status).toBe(201);
    await geodata().idle();
  }, 240_000);

  afterAll(async () => {
    vi.restoreAllMocks();
    await app?.close();
    await idp?.server.stop();
    await db?.container.stop();
  });

  it("does nothing while the area keeps its tiles", async () => {
    expect((await geodata().current(project, "dem"))?.status).toBe("done");
    expect(near(await tiles(), A).length).toBeGreaterThan(0);
    asked.length = 0;
    expect(await geodata().followHeights(project)).toMatchObject({ added: 0, freed: 0, removed: 0 });
    expect(asked).toEqual([]);
  });

  it("fetches heights only for the part a grown area adds", async () => {
    const before = await tiles();

    await setArea(square("a1", A), square("a2", B));
    expect(await projectsToFollow(geodata())).toContain(project);
    asked.length = 0;
    const out = (await geodata().followHeights(project))!;
    expect(out.added).toBeGreaterThan(0);
    // Only round B was asked for: A's tiles already cover A.
    expect(asked.length).toBeGreaterThan(0);
    expect(asked.every((b) => b[0] > 36.4)).toBe(true);
    const after = await tiles();
    expect(near(after, A).length).toBe(near(before, A).length);
    expect(near(after, B).length).toBe(out.added);
    expect(await projectsToFollow(geodata())).not.toContain(project);
    // The import's tile count follows, so checking the data finds nothing missing.
    expect((await geodata().current(project, "dem"))!.stats?.tiles).toBe(after.length);
  });

  it("keeps freed tiles for 24 hours, takes them back within it, then removes them", async () => {
    const now = new Date();
    await setArea(square("a1", A));
    const freed = (await geodata().followHeights(project, now))!;
    expect(freed.freed).toBe(near(await tiles(), B).length);
    expect(freed.nextDropAt?.getTime()).toBe(now.getTime() + FREED_GRACE_MS);
    expect(near(await tiles(), B).every((t) => t.freed)).toBe(true);

    // Back within the grace: nothing is fetched again.
    await setArea(square("a1", A), square("a2", B));
    asked.length = 0;
    const back = (await geodata().followHeights(project, new Date(now.getTime() + 60_000)))!;
    expect(back).toMatchObject({ added: 0, kept: freed.freed });
    expect(asked).toEqual([]);

    await setArea(square("a1", A));
    const t1 = new Date(now.getTime() + 120_000);
    await geodata().followHeights(project, t1);
    const gone = (await geodata().followHeights(project, new Date(t1.getTime() + FREED_GRACE_MS)))!;
    expect(gone.removed).toBe(freed.freed);
    expect(near(await tiles(), B)).toEqual([]);
    expect(near(await tiles(), A).length).toBeGreaterThan(0);
  });

  it("fetches nothing again inside an area grown on all sides", async () => {
    // About 0.2° wide round A, a few tiles across; then about 0.4°: the held tiles become a hole in the part no tile
    // covers, and no tile is fetched inside it.
    await setArea(square("a1", A, 0.1));
    await geodata().followHeights(project);
    const before = await tiles();
    const held: Box = [
      Math.min(...before.map((t) => t.box[0])),
      Math.min(...before.map((t) => t.box[1])),
      Math.max(...before.map((t) => t.box[2])),
      Math.max(...before.map((t) => t.box[3])),
    ];
    expect(held[2] - held[0]).toBeGreaterThan(0.15);
    await setArea(square("a1", A, 0.2));
    const out = (await geodata().followHeights(project))!;
    expect(out.added).toBeGreaterThan(0);
    const added = (await tiles()).filter((t) => !before.some((o) => o.box.every((v, i) => v === t.box[i])));
    expect(added.length).toBe(out.added);
    const inside = (b: Box) => b[0] >= held[0] && b[1] >= held[1] && b[2] <= held[2] && b[3] <= held[3];
    expect(added.filter((t) => inside(t.box))).toEqual([]);
  });
});
