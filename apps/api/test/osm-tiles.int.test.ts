import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { NestExpressApplication } from "@nestjs/platform-express";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { AppConfig } from "../src/config/env";
import { projectsToFollow } from "../src/geodata/area-follow";
import { FREED_GRACE_MS } from "../src/geodata/area-tiles";
import { OverpassClient } from "../src/gateway/overpass.client";
import { GeodataService } from "../src/geodata/geodata.service";
import { OsmTools } from "../src/geodata/osm-tools";
import { createApp, testConfig } from "./support/app";
import { startDatabase, type TestDatabase } from "./support/database";
import { cookieValue, signIn, startIdp, type TestIdp } from "./support/idp";

type LonLat = [number, number];

/**
 * Overpass, faked: each box answers one primary road of its own across its middle, so the roads say which boxes
 * were asked for. Its id comes from the box's middle.
 */
function overpassAnswer(query: string): string {
  const m = /node\((-?[\d.]+),(-?[\d.]+),(-?[\d.]+),(-?[\d.]+)\)/.exec(query)!;
  const [s, w, n, e] = m.slice(1).map(Number) as [number, number, number, number];
  const lat = (s + n) / 2;
  const id = Math.round(((w + e) / 2) * 1000) * 100_000 + Math.round(lat * 1000);
  return `<?xml version="1.0" encoding="UTF-8"?>
<osm version="0.6"><meta osm_base="2026-12-28T08:00:00Z"/>
<node id="${id * 2}" lat="${lat}" lon="${w + (e - w) * 0.3}"/>
<node id="${id * 2 + 1}" lat="${lat}" lon="${w + (e - w) * 0.7}"/>
<way id="${id}"><nd ref="${id * 2}"/><nd ref="${id * 2 + 1}"/><tag k="highway" v="primary"/></way>
</osm>`;
}

/** A square polygon of about 1.5 km round a point, at full detail. */
const square = (id: string, [lon, lat]: LonLat) => {
  const d = 0.007;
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

/**
 * Integration: OpenStreetMap that follows the project area tile by tile (optional project area, phase 4.2), with the
 * real osmium and osm2pgsql and PostGIS: a grown area fetches only the tiles it adds, a shrunk one keeps the freed
 * tiles' data for 24 hours and then removes it, rows and extract alike.
 */
describe("OpenStreetMap following the project area", () => {
  let db: TestDatabase;
  let idp: TestIdp;
  let app: NestExpressApplication;
  let config: AppConfig;
  let dataDir: string;
  let project = "";
  let cookie = "";
  let csrf = "";
  const queries: string[] = [];
  /** When set, Overpass answers 503 for boxes whose middle is east of this longitude. */
  let downEastOf: number | null = null;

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
  async function roads(): Promise<number[]> {
    const su = await db.superuser();
    const r = await su.query(
      `SELECT osm_id::bigint AS id FROM geo.osm_way_road WHERE project_id = $1 ORDER BY osm_id`,
      [project],
    );
    await su.end();
    return r.rows.map((x) => Number(x.id));
  }
  /** The ways in the import's extract. */
  async function extractWays(): Promise<number> {
    const run = (await geodata().current(project, "osm"))!;
    const xml = await new OsmTools(60_000).filteredXml(
      geodata().extractPath(project, run.id),
      [-180, -85, 180, 85],
      ["w/highway"],
      10_000_000,
    );
    return (xml?.match(/<way /g) ?? []).length;
  }
  /** Whether a road lies near a point. */
  const near = (ids: number[], [lon]: LonLat) =>
    ids.filter((id) => Math.abs(Math.floor(id / 100_000) / 1000 - lon) < 0.02);

  beforeAll(async () => {
    dataDir = mkdtempSync(join(tmpdir(), "msl-osm-tiles-"));
    vi.stubEnv("MOBSIMLAB_DATA_DIR", dataDir);
    vi.stubEnv("MOBSIMLAB_OSM_OVERPASS_INTERVAL_S", "0");
    const realFetch = globalThis.fetch;
    vi.stubGlobal("fetch", async (url: string | URL | Request, init?: RequestInit) => {
      const u = String(url);
      // Every Overpass server (the main one and its mirrors) is the fake.
      if (u.endsWith("/api/interpreter")) {
        const q = new URLSearchParams(String(init?.body)).get("data") ?? "";
        queries.push(q);
        const m = /node\((-?[\d.]+),(-?[\d.]+),(-?[\d.]+),(-?[\d.]+)\)/.exec(q);
        if (downEastOf !== null && m && (Number(m[2]) + Number(m[4])) / 2 > downEastOf)
          return new Response("busy", { status: 503 });
        return new Response(overpassAnswer(q), { status: 200 });
      }
      return realFetch(url, init);
    });
    db = await startDatabase();
    idp = await startIdp();
    config = testConfig({
      db: { host: db.host, port: db.port, name: "mobsimlab" },
      secrets: { ...testConfig().secrets, db_app_password: db.appPassword },
      oidc: { issuer: idp.issuer, clientId: "mobsimlab", allowInsecureHttp: true },
    });
    app = await createApp(config);
    const res = await signIn(app, idp, "alice");
    cookie = `msl_session=${cookieValue(res, "msl_session")}`;
    csrf = (await request(server()).get("/api/auth/me").set("Cookie", cookie)).body.csrfToken;
    const write = (r: request.Test) =>
      r.set("Cookie", cookie).set("Origin", config.publicUrl.origin).set("X-CSRF-Token", csrf);
    await write(request(server()).post("/api/setup/finish")).send({});
    project = (await write(request(server()).post("/api/projects")).send({ name: "Homs" })).body.project.id;
    await setArea(square("a1", A));
    const start = await write(request(server()).post(`/api/projects/${project}/geodata/osm`)).send({
      method: "overpass",
    });
    expect(start.status).toBe(201);
    await geodata().idle();
  }, 240_000);

  afterAll(async () => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    await app?.close();
    await idp?.server.stop();
    await db?.container.stop();
    rmSync(dataDir, { recursive: true, force: true });
  });

  it("does nothing while the area keeps its tiles", async () => {
    expect((await geodata().current(project, "osm"))?.status).toBe("done");
    expect(near(await roads(), A).length).toBeGreaterThan(0);
    queries.length = 0;
    const out = await geodata().followArea(project);
    expect(out).toMatchObject({ fetched: 0, freed: 0, dropped: 0 });
    expect(queries).toEqual([]);
  });

  it("keeps nothing of an added part Overpass does not give, and asks for it again next time", async () => {
    const before = await roads();
    await setArea(square("a1", A), square("a2", B));
    downEastOf = 36.4;
    // Overpass is asked once per box, without waiting to ask again.
    const service = geodata() as unknown as { overpass: OverpassClient };
    const patient = service.overpass;
    service.overpass = new OverpassClient({ backoffMs: [], minIntervalMs: 0, retryTimeouts: false });
    try {
      await expect(geodata().followArea(project)).rejects.toThrow(/Overpass/);
    } finally {
      downEastOf = null;
      service.overpass = patient;
    }
    expect(await roads()).toEqual(before);
    const run = (await geodata().current(project, "osm"))!;
    expect(run.progress).toEqual({});
    await setArea(square("a1", A));
    expect(await geodata().followArea(project)).toMatchObject({ fetched: 0, freed: 0 });
  });

  it("fetches only the tiles a grown area adds", async () => {
    const before = await roads();
    const waysBefore = await extractWays();
    await setArea(square("a1", A), square("a2", B));
    queries.length = 0;
    const out = (await geodata().followArea(project))!;
    expect(out.fetched).toBeGreaterThan(0);
    // Every box asked for lies round the new polygon.
    expect(queries.length).toBeGreaterThan(0);
    for (const q of queries) {
      const m = /node\((-?[\d.]+),(-?[\d.]+),(-?[\d.]+),(-?[\d.]+)\)/.exec(q)!;
      expect(Math.abs((Number(m[2]) + Number(m[4])) / 2 - B[0])).toBeLessThan(0.02);
    }
    const after = await roads();
    expect(after.filter((id) => before.includes(id))).toEqual(before);
    expect(near(after, B).length).toBeGreaterThan(0);
    expect(await extractWays()).toBe(waysBefore + near(after, B).length);
    const run = (await geodata().current(project, "osm"))!;
    expect(run.stats.rows).toMatchObject({ osm_way_road: after.length });
    // Check data finds the import whole.
    const check = await request(server()).get(`/api/projects/${project}/geodata/check`).set("Cookie", cookie);
    expect(check.status).toBe(200);
    expect(check.body.complete).toBe(true);
  });

  it("finds the projects whose map data should follow their area, and plans their follow", async () => {
    const svc = geodata();
    // The import was cut to the area as it is: nothing to follow.
    expect(await projectsToFollow(svc)).toEqual([]);
    await setArea(square("a1", A), square("a2", B), square("a3", [36.6, 33.51]));
    expect(await projectsToFollow(svc)).toEqual([project]);
    // The area's announcement plans a follow in this process, once.
    await svc.planFollow(project, 60_000);
    await svc.planFollow(project, 60_000);
    expect([...svc.followTimers.keys()]).toEqual([project]);
    clearTimeout(svc.followTimers.get(project));
    svc.followTimers.clear();
    // A follow planned for the end of a grace is planned sooner when the area changes meanwhile.
    await svc.planFollow(project, FREED_GRACE_MS);
    const later = svc.followTimers.get(project);
    await svc.planFollow(project);
    const sooner = svc.followTimers.get(project);
    expect(sooner).toBeDefined();
    expect(sooner).not.toBe(later);
    await svc.planFollow(project, FREED_GRACE_MS);
    expect(svc.followTimers.get(project)).toBe(sooner);
    clearTimeout(sooner);
    svc.followTimers.clear();
    await setArea(square("a1", A), square("a2", B));
    expect(await projectsToFollow(svc)).toEqual([]);
    // An edit inside the tiles held: nothing is fetched, and the import records the area it now follows.
    await setArea(square("a1", [A[0] + 0.0002, A[1]]), square("a2", B));
    expect(await projectsToFollow(svc)).toEqual([project]);
    expect(await svc.followArea(project)).toMatchObject({ fetched: 0, freed: 0 });
    expect(await projectsToFollow(svc)).toEqual([]);
    await setArea(square("a1", A), square("a2", B));
    await svc.followArea(project);
  });

  it("keeps a shrunk area's freed tiles for 24 hours, then removes their rows and extract", async () => {
    const all = await roads();
    await setArea(square("a1", A));
    queries.length = 0;
    const now = new Date();
    const freed = (await geodata().followArea(project, now))!;
    expect(freed).toMatchObject({ fetched: 0, dropped: 0 });
    expect(freed.freed).toBeGreaterThan(0);
    expect(freed.nextDropAt).toEqual(new Date(now.getTime() + FREED_GRACE_MS));
    expect(await roads()).toEqual(all);

    // The area grows back within the grace (an undo): nothing is fetched.
    await setArea(square("a1", A), square("a2", B));
    const back = (await geodata().followArea(project, new Date(now.getTime() + 60_000)))!;
    expect(back).toMatchObject({ fetched: 0 });
    expect(back.kept).toBe(freed.freed);
    expect(queries).toEqual([]);

    // Shrunk again, and past the grace: the tiles only B needed go with their rows.
    await setArea(square("a1", A));
    await geodata().followArea(project, new Date(now.getTime() + 120_000));
    const gone = (await geodata().followArea(project, new Date(now.getTime() + 120_000 + FREED_GRACE_MS)))!;
    expect(gone.dropped).toBe(freed.freed);
    const left = await roads();
    expect(near(left, B)).toEqual([]);
    expect(left).toEqual(near(all, A));
    expect(await extractWays()).toBe(left.length);
    expect(queries).toEqual([]);
  });
});
