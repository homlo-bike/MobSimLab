import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { NestExpressApplication } from "@nestjs/platform-express";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { AppConfig } from "../src/config/env";
import { terrarium } from "./support/terrarium";
import { cellName } from "../src/gateway/copernicus-dem.client";
import { OverpassClient } from "../src/gateway/overpass.client";
import { GeodataService } from "../src/geodata/geodata.service";
import { decodeBody } from "../src/geodata/shared-data";
import { mainRoadsOnlyIn, mainRoadsOnlyTiles } from "../src/geodata/main-roads";
import { DATABASE, type Database } from "../src/db/database";
import { tilesFor } from "../src/street-network/street-network.service";
import { readZip } from "../src/tool-runner/zip.mts";
import { createApp, testConfig } from "./support/app";
import proj4 from "proj4";
import { buildCog, height, W } from "./support/cog";
import { buildTiff } from "./support/tiff";
import { startDatabase, type TestDatabase } from "./support/database";
import { cookieValue, signIn, startIdp, type TestIdp } from "./support/idp";

/**
 * Integration: OpenStreetMap and elevation imported per project area (ADR-0046), with the real osmium and
 * osm2pgsql, the real flex style and PostGIS. Overpass and the GLO-30 bucket are faked: Overpass answers the
 * fixture `small.osm` for every tile, the bucket serves the small COG of `support/cog.ts` over N50 E007.
 */
const FIXTURE = join(__dirname, "fixtures", "small.osm");
const OSM_XML = readFileSync(FIXTURE, "utf8");
const COG = buildCog();

/** Geofabrik's region list: one region holding the test area. */
const GEOFABRIK_INDEX = {
  features: [
    {
      properties: {
        id: "rheinland-pfalz",
        name: "Rheinland-Pfalz",
        parent: "germany",
        urls: { pbf: "https://download.geofabrik.de/europe/germany/rheinland-pfalz-latest.osm.pbf" },
      },
      geometry: {
        type: "Polygon",
        coordinates: [
          [
            [6, 49],
            [8.5, 49],
            [8.5, 51],
            [6, 51],
            [6, 49],
          ],
        ],
      },
    },
  ],
};

describe("geodata import", () => {
  let db: TestDatabase;
  let idp: TestIdp;
  let app: NestExpressApplication;
  let config: AppConfig;
  let dataDir: string;
  let project = "";
  const overpassQueries: string[] = [];
  /** When set, the GLO-30 bucket answers 503 and heights come from Terrain Tiles. */
  let copernicusDown = false;
  /** When set, every Overpass server answers 503 to the tiles it holds. */
  let overpassDown: ((south: number, north: number) => boolean) | null = null;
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
      upload: (path: string, data: Buffer) =>
        write(request(server).post(path)).set("Content-Type", "application/octet-stream").send(data),
      del: (path: string) => write(request(server).delete(path)),
      download: (path: string) =>
        request(server)
          .get(path)
          .set("Cookie", b.cookie)
          .buffer(true)
          .parse((res, cb) => {
            const chunks: Buffer[] = [];
            res.on("data", (c: Buffer) => chunks.push(c));
            res.on("end", () => cb(null, Buffer.concat(chunks)));
          }),
    };
  };

  const idle = () => app.get(GeodataService).idle();

  beforeAll(async () => {
    dataDir = mkdtempSync(join(tmpdir(), "msl-geodata-"));
    vi.stubEnv("MOBSIMLAB_DATA_DIR", dataDir);
    vi.stubEnv("MOBSIMLAB_OSM_OVERPASS_INTERVAL_S", "0");
    vi.stubEnv("MOBSIMLAB_ELEVATION_FALLBACK", "off");
    const realFetch = globalThis.fetch;
    vi.stubGlobal("fetch", async (url: string | URL | Request, init?: RequestInit) => {
      const u = String(url);
      if (overpassDown && u.endsWith("/api/interpreter")) {
        const q = new URLSearchParams(String(init?.body)).get("data") ?? "";
        const b = /node\((-?[\d.]+),(-?[\d.]+),(-?[\d.]+),(-?[\d.]+)\)/.exec(q);
        if (b && overpassDown(Number(b[1]), Number(b[3]))) return new Response("busy", { status: 503 });
      }
      if (u.startsWith("https://overpass-api.de/")) {
        overpassQueries.push(new URLSearchParams(String(init?.body)).get("data") ?? "");
        return new Response(OSM_XML, { status: 200 });
      }
      if (u === "https://download.geofabrik.de/index-v1.json")
        return new Response(JSON.stringify(GEOFABRIK_INDEX), { status: 200 });
      // Geofabrik's file server is down and OpenStreetMap France has no such region.
      if (u.startsWith("https://download.geofabrik.de/")) return new Response("down", { status: 503 });
      if (u.startsWith("https://download.openstreetmap.fr/")) return new Response("no", { status: 404 });
      if (u.startsWith("https://elevation-tiles-prod.s3.amazonaws.com/terrarium/"))
        return new Response(
          terrarium(() => 123),
          { status: 200 },
        );
      if (u.startsWith("https://copernicus-dem-30m.s3.amazonaws.com/") && copernicusDown)
        return new Response("down", { status: 503 });
      if (u.startsWith("https://copernicus-dem-30m.s3.amazonaws.com/")) {
        if (u.split("/").at(-2) !== cellName(7.5, 50.5)) return new Response("", { status: 404 });
        const m = /bytes=(\d+)-(\d+)/.exec(new Headers(init?.headers).get("Range") ?? "")!;
        return new Response(COG.slice(Number(m[1]), Number(m[2]) + 1), { status: 206 });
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
    await login("alice");
    await as("alice").post("/api/setup/finish");
    await as("alice").put("/api/admin/registration", {
      autoRegistration: true,
      defaultRole: "user",
      allowedEmailDomains: [],
      allowedGroups: [],
    });
    await login("bob");
    project = (await as("alice").post("/api/projects", { name: "Riverside" })).body.project.id;
  }, 180_000);

  afterAll(async () => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    await app?.close();
    await idp?.server.stop();
    await db?.container.stop();
    rmSync(dataDir, { recursive: true, force: true });
  });

  it("asks for a project area before importing", async () => {
    const st = await as("alice").get(`/api/projects/${project}/geodata`);
    expect(st.status).toBe(200);
    expect(st.body.area).toBeNull();
    expect(st.body.canImport).toBe(true);
    expect(
      (await as("alice").post(`/api/projects/${project}/geodata/osm`, { method: "overpass" })).status,
    ).toBe(400);
    // Someone without access cannot tell the project exists.
    expect((await as("bob").get(`/api/projects/${project}/geodata`)).status).toBe(404);
  });

  it("imports OpenStreetMap through Overpass into the project's tables", async () => {
    const su = await db.superuser();
    // The project area: one polygon, larger than one 3 km Overpass tile.
    const [w, s, e, n] = [6.972, 49.982, 7.038, 50.218];
    await su.query(`UPDATE project.project SET area_polygons = $2 WHERE id = $1`, [
      project,
      JSON.stringify([
        {
          id: "a1",
          name: "Area",
          detail: "full",
          ring: [
            [w, s],
            [e, s],
            [e, n],
            [w, n],
            [w, s],
          ],
        },
      ]),
    ]);
    await su.end();
    const st = (await as("alice").get(`/api/projects/${project}/geodata`)).body;
    expect(st.area.bbox).toEqual([w, s, e, n]);
    expect(st.suggestedMethod).toBe("overpass");

    const start = await as("alice").post(`/api/projects/${project}/geodata/osm`, { method: "overpass" });
    expect(start.status).toBe(201);
    expect(start.body.import).toMatchObject({ kind: "osm", method: "overpass", status: "queued" });
    expect(
      (await as("bob").post(`/api/projects/${project}/geodata/osm`, { method: "overpass" })).status,
    ).toBe(404);
    await idle();

    const done = (await as("alice").get(`/api/projects/${project}/geodata`)).body;
    expect(done.osm.latest.error).toBeNull();
    expect(done.osm.current).toMatchObject({ status: "done", method: "overpass" });
    expect(done.osm.coversDrawing).toBe(true);
    expect(done.osm.current.source).toMatchObject({
      name: "OpenStreetMap",
      licence: "© OpenStreetMap contributors, ODbL 1.0",
      dataTimestamp: "2026-11-15T08:00:00Z",
    });
    // The import names the Overpass server that answered.
    expect(done.osm.current.source.via).toBe("https://overpass-api.de/api/interpreter");
    // The area is larger than one 3 km tile; every tile answers the same fixture, and the merge keeps each
    // object once.
    expect(overpassQueries.length).toBeGreaterThan(1);
    expect(done.osm.current.stats.rows).toMatchObject({
      osm_way_road: 1,
      osm_way_rail: 1,
      osm_building: 1,
      osm_water: 1,
      // The school and the kindergarten; bridges and tunnels are no longer recorded (tag mapping v3).
      osm_poi: 2,
      osm_structure: 0,
    });
    // A construction road is left out unless the import asks for planned roads.
    const su2 = await db.superuser();
    const roads = await su2.query(`SELECT osm_id::int AS id FROM geo.osm_way_road WHERE project_id = $1`, [
      project,
    ]);
    expect(roads.rows).toEqual([{ id: 100 }]);

    // The full-detail area's tiles that hold the one primary road and no local street are listed (O87).
    const only: string[] = done.osm.current.stats.mainRoadsOnly;
    expect(only.length).toBeGreaterThan(0);
    for (const t of only) {
      const [tw, ts, te, tn] = t.split(",").map(Number);
      expect(tw! < 7.01 && te! > 7 && ts! <= 50 && tn! >= 50).toBe(true);
    }
    const kdb = app.get<Database>(DATABASE);
    expect(await mainRoadsOnlyIn(kdb, project, [7.002, 49.999, 7.004, 50.001])).not.toEqual([]);
    expect(await mainRoadsOnlyIn(kdb, project, [7.02, 50.1, 7.03, 50.2])).toEqual([]);
    // With a residential street beside it, the tile is no longer main roads only.
    await su2.query(
      `INSERT INTO geo.osm_way_road (project_id, import_id, osm_type, osm_id, highway, geom)
       VALUES ($1, $2, 'W', 999, 'residential', ST_GeomFromText('LINESTRING(7.001 50.0005, 7.009 50.0005)', 4326))`,
      [project, done.osm.current.id],
    );
    const polygons = (await su2.query(`SELECT area_polygons FROM project.project WHERE id = $1`, [project]))
      .rows[0].area_polygons;
    const after = await mainRoadsOnlyTiles(kdb, done.osm.current.id, polygons);
    expect(after.filter((t) => only.includes(t)).length).toBeLessThan(only.length);
    await su2.query(`DELETE FROM geo.osm_way_road WHERE osm_id = 999 AND project_id = $1`, [project]);
    await su2.end();
  });

  it("serves street tiles, buildings and places from the import", async () => {
    const [x, y] = tilesFor([7.005, 50.003, 7.005, 50.003])[0]!;
    overpassQueries.length = 0;
    const streets = await as("alice").get(`/api/street-network/tiles/14/${x}/${y}?project=${project}`);
    expect(streets.status).toBe(200);
    expect(streets.text).toContain('<way id="100"');
    expect(streets.text).not.toContain('<way id="103"');
    const rail = await as("alice").get(`/api/street-network/rail-tiles/14/${x}/${y}?project=${project}`);
    expect(rail.text).toContain('<way id="103"');
    const buildings = await as("alice").get(
      `/api/street-network/building-tiles/14/${x}/${y}?project=${project}`,
    );
    expect(buildings.body.buildings).toEqual([
      expect.objectContaining({ id: "w102", levels: 3, use: "school", homes: false }),
    ]);
    const places = await as("alice").get(`/api/street-network/place-tiles/14/${x}/${y}?project=${project}`);
    expect(places.body.places.map((p: { id: string; kind: string }) => [p.id, p.kind]).sort()).toEqual([
      ["n8", "school"],
      ["w102", "school"],
    ]);
    const water = await as("alice").get(
      `/api/street-network/water?bbox=6.99,49.99,7.02,50.05&project=${project}`,
    );
    expect(water.status).toBe(200);
    expect(Object.keys(water.body).sort()).toEqual(["areas", "rivers", "sea"]);
    // The overview of existing railways, for a map zoomed out past the railway tiles.
    const overview = await as("alice").get(
      `/api/street-network/rail-overview?bbox=6.5,49.5,7.5,50.5&project=${project}`,
    );
    expect(overview.status).toBe(200);
    expect(overview.body.covered).toBe(true);
    expect(overview.body.features).toEqual([
      expect.objectContaining({
        geometry: expect.objectContaining({ type: "LineString" }),
        properties: expect.objectContaining({ way: 103, kind: "tram", status: "active" }),
      }),
    ]);
    // Every railway of the import, to take existing railways over as project tracks.
    const area = await as("alice").get(`/api/street-network/rail-area?project=${project}`);
    expect(area.status).toBe(200);
    expect(area.text).toContain('<way id="103"');
    // The tiles cut from the import are kept gzipped (shared-data.ts `encodeBody`), and read back as they were cut.
    const su1 = await db.superuser();
    try {
      const cut = await su1.query(
        `SELECT u.key, s.body FROM project.data_use u JOIN geo.shared_data s ON s.id = u.shared_id
         WHERE u.project_id = $1 AND u.kind = 'osm' AND u.key LIKE 'import:%' ORDER BY u.key`,
        [project],
      );
      expect(cut.rows.length).toBeGreaterThan(0);
      for (const r of cut.rows) expect(r.body.subarray(0, 2).toString("hex")).toBe("1f8b");
      const road = cut.rows.find((r) => r.key.includes(":road:"));
      expect(decodeBody(road.body)).toBe(streets.text);
    } finally {
      await su1.end();
    }
    // A duplicate brings the import along: its features, its extract, and drawings that point at the copy.
    const imp = (await as("alice").get(`/api/projects/${project}/geodata`)).body.osm.current.id as string;
    const drawn = { origin: [0, 0], mode: "tram", stations: [], switches: [], tracks: [] };
    const su0 = await db.superuser();
    await su0.query(
      `INSERT INTO project.drawing (project_id, kind, schema_version, doc, version)
       VALUES ($1, 'railway', 1, $2, 1) ON CONFLICT (project_id, kind) DO UPDATE SET doc = EXCLUDED.doc`,
      [project, JSON.stringify({ ...drawn, osm_import_note: imp })],
    );
    const dup = await as("alice").post(`/api/projects/${project}/duplicate`);
    expect(dup.status).toBe(201);
    const copy = dup.body.project.id as string;
    const copied = (await as("alice").get(`/api/projects/${copy}/geodata`)).body.osm.current;
    expect(copied).toMatchObject({ status: "done", method: "overpass" });
    expect(copied.id).not.toBe(imp);
    const rails = await su0.query(
      `SELECT project_id::text AS p, count(*)::int AS n FROM geo.osm_way_rail WHERE project_id IN ($1, $2)
       GROUP BY project_id ORDER BY 1`,
      [project, copy],
    );
    expect(new Set(rails.rows.map((r) => r.n)).size).toBe(1);
    expect(rails.rows).toHaveLength(2);
    const doc = await su0.query(
      `SELECT doc FROM project.drawing WHERE project_id = $1 AND kind = 'railway'`,
      [copy],
    );
    expect(doc.rows[0].doc.osm_import_note).toBe(copied.id);
    await su0.end();
    const copyArea = await as("alice").get(`/api/street-network/rail-area?project=${copy}`);
    expect(copyArea.status).toBe(200);
    expect(copyArea.text).toContain('<way id="103"');
    // Nothing of that came from Overpass.
    expect(overpassQueries).toEqual([]);
    // A project the caller cannot read is a 404, and a malformed one a 400.
    expect((await as("bob").get(`/api/street-network/tiles/14/${x}/${y}?project=${project}`)).status).toBe(
      404,
    );
    expect((await as("alice").get(`/api/street-network/tiles/14/${x}/${y}?project=nope`)).status).toBe(400);
  });

  it("imports GLO-30 heights and answers terrain requests from them", async () => {
    const start = await as("alice").post(`/api/projects/${project}/geodata/dem`);
    expect(start.status).toBe(201);
    await idle();
    const st = (await as("alice").get(`/api/projects/${project}/geodata`)).body;
    expect(st.dem.current).toMatchObject({ status: "done", method: "copernicus" });
    expect(st.dem.current.stats.tiles).toBeGreaterThan(0);
    expect(st.dem.current.source).toMatchObject({ id: "copernicus_glo30", verticalAccuracyM: 4 });

    // Pixel centres of the fake COG: column c, row r at 7 + c/W, 51 - r/W. Halfway between columns 0 and 1 and
    // rows 6 and 7 the bilinear height is the mean of the four.
    const res = await as("alice").post("/api/terrain/points", {
      points: [[7 + 0.5 / W, 51 - 6.5 / W]],
      projectId: project,
    });
    expect(res.status).toBe(200);
    expect(res.body.elevationsM[0]).toBeCloseTo(
      (height(0, 6) + height(1, 6) + height(0, 7) + height(1, 7)) / 4,
      2,
    );
    expect(res.body.sources).toHaveLength(1);
    expect(res.body.sources[0].retrievedAt).toBeTruthy();
  });

  it("imports the planner's own elevation GeoTIFF, which wins over GLO-30 where it has heights", async () => {
    // A 40 × 40 grid of 10 m pixels in WGS 84 / UTM 32N around a point, heights rising east and south.
    const utm = proj4("EPSG:4326", "+proj=utm +zone=32 +datum=WGS84 +units=m +no_defs");
    const [e0, n0] = utm.forward([7.005, 50.1]) as [number, number];
    const origin: [number, number] = [Math.round(e0) - 200, Math.round(n0) + 200];
    const value = (c: number, r: number) => 100 + c * 0.5 + r * 0.2;
    const tif = buildTiff({
      width: 40,
      height: 40,
      value,
      origin,
      pixel: [10, 10],
      epsg: 32632,
      geographic: false,
      compression: "deflate",
    });
    const q = new URLSearchParams({
      name: "lidar.tif",
      source: "City LiDAR 2025",
      licence: "CC BY 4.0",
      accuracy: "0.15",
    });
    const up = await as("alice").upload(`/api/projects/${project}/geodata/dem/upload?${q}`, Buffer.from(tif));
    expect(up.status).toBe(201);
    expect(up.body.import).toMatchObject({ kind: "dem_upload", method: "geotiff" });
    await idle();
    const st = (await as("alice").get(`/api/projects/${project}/geodata`)).body;
    expect(st.demUpload.latest.error).toBeNull();
    expect(st.demUpload.current.source).toMatchObject({
      id: "own_geotiff",
      name: "City LiDAR 2025",
      licence: "CC BY 4.0",
      verticalAccuracyM: 0.15,
      crs: "EPSG:32632",
    });
    expect(st.demUpload.current.source.resolutionM).toBeCloseTo(10, 0);
    // GLO-30 stays the current import of its own kind.
    expect(st.dem.current).toMatchObject({ method: "copernicus" });

    // Inside the grid the height is the file's (linear, so resampling keeps it); outside, GLO-30's.
    const inside: [number, number] = [7.0051, 50.1003];
    const [ex, ny] = utm.forward(inside) as [number, number];
    const expected = value((ex - origin[0]) / 10 - 0.5, (origin[1] - ny) / 10 - 0.5);
    const outside: [number, number] = [7 + 0.5 / W, 51 - 6.5 / W];
    const res = await as("alice").post("/api/terrain/points", {
      points: [inside, outside],
      projectId: project,
    });
    expect(res.status).toBe(200);
    expect(res.body.elevationsM[0]).toBeCloseTo(expected, 1);
    expect(res.body.elevationsM[1]).toBeCloseTo(
      (height(0, 6) + height(1, 6) + height(0, 7) + height(1, 7)) / 4,
      2,
    );
    expect(res.body.sources.map((x: { id: string }) => x.id).sort()).toEqual([
      "copernicus_glo30",
      "own_geotiff",
    ]);

    // A file that is not a GeoTIFF fails and keeps the grid in use; a file elsewhere on Earth says so.
    await as("alice").upload(`/api/projects/${project}/geodata/dem/upload?name=bad.tif`, Buffer.from("nope"));
    await idle();
    let after = (await as("alice").get(`/api/projects/${project}/geodata`)).body;
    expect(after.demUpload.latest).toMatchObject({ status: "failed", error: "The file is not a TIFF file" });
    expect(after.demUpload.current.id).toBe(up.body.import.id);
    const far = buildTiff({ width: 4, height: 4, value: () => 5, origin: [100, 10], pixel: [0.01, 0.01] });
    await as("alice").upload(`/api/projects/${project}/geodata/dem/upload?name=far.tif`, Buffer.from(far));
    await idle();
    after = (await as("alice").get(`/api/projects/${project}/geodata`)).body;
    expect(after.demUpload.latest.error).toBe("The grid does not overlap the project area");

    // Removing it brings GLO-30 back at that point.
    expect(
      (await as("alice").del(`/api/projects/${project}/geodata/imports/${up.body.import.id}`)).status,
    ).toBe(204);
    const back = await as("alice").post("/api/terrain/points", { points: [inside], projectId: project });
    expect(back.body.sources.map((x: { id: string }) => x.id)).toEqual(["copernicus_glo30"]);
  });

  it("replaces the import with an uploaded .osm.pbf, keeping planned roads when asked", async () => {
    const pbf = join(dataDir, "fixture.osm.pbf");
    execFileSync("osmium", ["cat", "--overwrite", FIXTURE, "-o", pbf]);
    const before = (await as("alice").get(`/api/projects/${project}/geodata`)).body.osm.current.id;
    const up = await as("alice").upload(
      `/api/projects/${project}/geodata/osm/upload?name=small.osm.pbf&planned=true`,
      readFileSync(pbf),
    );
    expect(up.status).toBe(201);
    expect(up.body.import).toMatchObject({ method: "upload", options: { planned: true } });
    await idle();
    const st = (await as("alice").get(`/api/projects/${project}/geodata`)).body;
    expect(st.osm.latest.error).toBeNull();
    expect(st.osm.current.id).toBe(up.body.import.id);
    expect(st.osm.current.source.via).toBe("Uploaded file small.osm.pbf");
    const su = await db.superuser();
    const imports = await su.query(`SELECT id FROM geo.import WHERE project_id = $1 AND kind = 'osm'`, [
      project,
    ]);
    expect(imports.rows.map((r) => r.id)).toEqual([up.body.import.id]);
    const roads = await su.query(
      `SELECT osm_id::int AS id FROM geo.osm_way_road WHERE project_id = $1 ORDER BY osm_id`,
      [project],
    );
    expect(roads.rows).toEqual([{ id: 100 }, { id: 101 }]);
    const old = await su.query(`SELECT count(*)::int AS n FROM geo.osm_building WHERE import_id = $1`, [
      before,
    ]);
    expect(old.rows[0].n).toBe(0);
    await su.end();
    // Something that is not an .osm.pbf fails the import, and the earlier one stays current.
    const bad = await as("alice").upload(
      `/api/projects/${project}/geodata/osm/upload`,
      Buffer.from("not a pbf"),
    );
    expect(bad.status).toBe(201);
    await idle();
    const after = (await as("alice").get(`/api/projects/${project}/geodata`)).body;
    expect(after.osm.latest.status).toBe("failed");
    expect(after.osm.latest.error).toMatch(/osmium/);
    expect(after.osm.current.id).toBe(up.body.import.id);
  });

  const LIMITS = { zipBytes: 1e9, entries: 1000, fileBytes: 1e9, totalBytes: 1e9, maxRatio: 1e6 };

  it("saves the map extract in the project file and imports it when the file is opened", async () => {
    const saved = await as("alice").download(`/api/projects/${project}/mslab`);
    expect(saved.status).toBe(200);
    const names = [...readZip(saved.body as Buffer, LIMITS).keys()];
    expect(names).toContain("fetched/osm.json");
    expect(names).toContain("fetched/osm-1.osm.pbf");
    // Without the extract when it is switched off.
    const without = await as("alice").download(`/api/projects/${project}/mslab?osm=false`);
    expect([...readZip(without.body as Buffer, LIMITS).keys()]).not.toContain("fetched/osm.json");

    const opened = await as("bob").upload("/api/projects/import", saved.body as Buffer);
    expect(opened.status).toBe(201);
    expect(opened.body.skipped).toEqual([]);
    const id = opened.body.project.id as string;
    await idle();
    const st = (await as("bob").get(`/api/projects/${id}/geodata`)).body;
    expect(st.osm.latest.error).toBeNull();
    // The run keeps how the saved import got the data, and says it came from a file.
    expect(st.osm.current).toMatchObject({
      method: "upload",
      options: { planned: true, fromFile: true },
      source: { via: "Uploaded file small.osm.pbf", fromProjectFile: true },
    });
    const su = await db.superuser();
    const roads = await su.query(
      `SELECT osm_id::int AS id FROM geo.osm_way_road WHERE project_id = $1 ORDER BY osm_id`,
      [id],
    );
    expect(roads.rows).toEqual([{ id: 100 }, { id: 101 }]);
    // The source project keeps its own import.
    const mine = await su.query(`SELECT count(*)::int AS n FROM geo.osm_way_road WHERE project_id = $1`, [
      project,
    ]);
    expect(mine.rows[0].n).toBe(2);
    await su.end();
  });

  it("removes an import and its data", async () => {
    const st = (await as("alice").get(`/api/projects/${project}/geodata`)).body;
    expect(
      (await as("alice").del(`/api/projects/${project}/geodata/imports/${st.dem.current.id}`)).status,
    ).toBe(204);
    const su = await db.superuser();
    const tiles = await su.query(`SELECT count(*)::int AS n FROM geo.dem_tile WHERE project_id = $1`, [
      project,
    ]);
    expect(tiles.rows[0].n).toBe(0);
    await su.end();
  });
  it("imports only the project area's polygons, not the box round them", async () => {
    const square = (id: string, w: number, s: number, side: number) => ({
      id,
      name: id,
      detail: "full",
      ring: [
        [w, s],
        [w + side, s],
        [w + side, s + side],
        [w, s + side],
        [w, s],
      ],
    });
    const setArea = async (polygons: unknown[]) => {
      const su = await db.superuser();
      await su.query(`UPDATE project.project SET area_polygons = $2 WHERE id = $1`, [
        project,
        JSON.stringify(polygons),
      ]);
      await su.end();
    };
    // Two small polygons 35 km apart: the box round them holds about a hundred 3 km Overpass tiles.
    await setArea([square("a1", 6.995, 49.995, 0.02), square("a2", 7.3, 50.3, 0.01)]);
    overpassQueries.length = 0;
    expect(
      (await as("alice").post(`/api/projects/${project}/geodata/osm`, { method: "overpass" })).status,
    ).toBe(201);
    await idle();
    const st = (await as("alice").get(`/api/projects/${project}/geodata`)).body;
    expect(st.osm.latest.error).toBeNull();
    expect(st.area.areaKm2).toBeLessThan(5);
    expect(overpassQueries.length).toBeGreaterThan(0);
    expect(overpassQueries.length).toBeLessThanOrEqual(4);
    expect(st.osm.current.options.area.map((p: { id: string }) => p.id)).toEqual(["a1", "a2"]);
    expect(st.osm.coversDrawing).toBe(true);
    expect(st.osm.matchesDrawing).toBe(true);
    // A smaller area: the import still covers it but holds more, so saving the area downloads it again.
    await setArea([square("a1", 6.995, 49.995, 0.02)]);
    const smaller = (await as("alice").get(`/api/projects/${project}/geodata`)).body;
    expect(smaller.osm.coversDrawing).toBe(true);
    expect(smaller.osm.matchesDrawing).toBe(false);

    // Data outside every polygon is cut away: an area far from the file's roads keeps none of them.
    await setArea([square("a2", 7.3, 50.3, 0.01)]);
    const pbf = join(dataDir, "fixture.osm.pbf");
    execFileSync("osmium", ["cat", "--overwrite", FIXTURE, "-o", pbf]);
    const up = await as("alice").upload(
      `/api/projects/${project}/geodata/osm/upload?name=small.osm.pbf`,
      readFileSync(pbf),
    );
    expect(up.status).toBe(201);
    await idle();
    const after = (await as("alice").get(`/api/projects/${project}/geodata`)).body;
    expect(after.osm.latest.error).toBeNull();
    expect(after.osm.current.stats.rows.osm_way_road).toBe(0);
    // The area changed since the Overpass import, which no longer covers it; the upload does.
    expect(after.osm.coversDrawing).toBe(true);
    await setArea([square("a1", 6.995, 49.995, 0.02)]);
    expect((await as("alice").get(`/api/projects/${project}/geodata`)).body.osm.coversDrawing).toBe(false);

    // A "Main roads and railways only" polygon keeps the primary road and the tram line, not the building.
    // Saved through the area API, which also tells the street tiles the area changed.
    const saved = await as("alice").put(`/api/projects/${project}/area`, {
      polygons: [{ ...square("a3", 6.99, 49.99, 0.04), detail: "main" }],
      import: false,
    });
    expect(saved.status).toBe(200);
    const main = await as("alice").upload(
      `/api/projects/${project}/geodata/osm/upload?name=small.osm.pbf`,
      readFileSync(pbf),
    );
    expect(main.status).toBe(201);
    await idle();
    const light = (await as("alice").get(`/api/projects/${project}/geodata`)).body;
    expect(light.osm.latest.error).toBeNull();
    expect(light.osm.current.stats.rows).toMatchObject({ osm_way_road: 1, osm_way_rail: 1, osm_building: 0 });
    // The API serves the main-only tiles light: main roads, no walkways, buildings or places.
    const [x, y] = tilesFor([7.005, 50.003, 7.005, 50.003])[0]!;
    const keys = (await as("alice").get(`/api/street-network/main-tiles?project=${project}`)).body.tiles;
    expect(keys).toContain(`${x}/${y}`);
    overpassQueries.length = 0;
    const tile = await as("alice").get(`/api/street-network/tiles/14/${x}/${y}?project=${project}`);
    expect(tile.text).toContain('<way id="100"');
    const walk = await as("alice").get(`/api/street-network/walk-tiles/14/${x}/${y}?project=${project}`);
    expect(walk.text).not.toContain("<way");
    const houses = await as("alice").get(
      `/api/street-network/building-tiles/14/${x}/${y}?project=${project}`,
    );
    expect(houses.body.buildings).toEqual([]);
    // No tile went to Overpass (saving the area looks up its country in the background, which may land here).
    expect(overpassQueries.filter((q) => !q.includes("is_in("))).toEqual([]);
    // With a Full polygon as well, its tiles are listed apart, for the editor to load their main roads.
    const both = await as("alice").put(`/api/projects/${project}/area`, {
      polygons: [{ ...square("a3", 6.99, 49.99, 0.04), detail: "main" }, square("a4", 7.2, 50.2, 0.01)],
      import: false,
    });
    expect(both.status).toBe(200);
    const listed = (await as("alice").get(`/api/street-network/main-tiles?project=${project}`)).body;
    const [fx, fy] = tilesFor([7.205, 50.205, 7.205, 50.205])[0]!;
    expect(listed.full).toContain(`${fx}/${fy}`);
    expect(listed.tiles).not.toContain(`${fx}/${fy}`);
    expect(listed.tiles).toContain(`${x}/${y}`);
  });

  it("reads the area from Overpass when no server gives the region's file", async () => {
    const regions = (await as("alice").get(`/api/projects/${project}/geodata/geofabrik-regions`)).body;
    expect(JSON.stringify(regions)).toContain("rheinland-pfalz");
    const start = await as("alice").post(`/api/projects/${project}/geodata/osm`, {
      method: "geofabrik",
      planned: false,
    });
    expect(start.status).toBe(201);
    await idle();
    const done = (await as("alice").get(`/api/projects/${project}/geodata`)).body;
    expect(done.osm.latest.error).toBeNull();
    expect(done.osm.current).toMatchObject({ status: "done", method: "geofabrik" });
    expect(done.osm.current.source.via).toBe("https://overpass-api.de/api/interpreter");
  });

  it("imports heights from Terrain Tiles when the GLO-30 bucket cannot be read", async () => {
    const other = (await as("alice").post("/api/projects", { name: "Alpine" })).body.project.id;
    const area = await as("alice").put(`/api/projects/${other}/area`, {
      polygons: [
        {
          id: "a1",
          name: "Valley",
          detail: "full",
          ring: [
            [10.01, 45.01],
            [10.02, 45.01],
            [10.02, 45.02],
            [10.01, 45.02],
            [10.01, 45.01],
          ],
        },
      ],
      import: false,
    });
    expect(area.status).toBe(200);
    copernicusDown = true;
    try {
      expect((await as("alice").post(`/api/projects/${other}/geodata/dem`)).status).toBe(201);
      await idle();
    } finally {
      copernicusDown = false;
    }
    const st = (await as("alice").get(`/api/projects/${other}/geodata`)).body;
    expect(st.dem.latest.error).toBeNull();
    expect(st.dem.current).toMatchObject({ status: "done", method: "copernicus" });
    expect(st.dem.current.stats).toMatchObject({ cellsFromFallback: 1 });
    expect(st.dem.current.source).toMatchObject({ id: "terrain_tiles", verticalAccuracyM: 16 });
    const res = await as("alice").post("/api/terrain/points", {
      points: [[10.015, 45.015]],
      projectId: other,
    });
    expect(res.body.elevationsM[0]).toBeCloseTo(123, 5);
    expect(res.body.source.id).toBe("terrain_tiles");
  });

  it("imports the tiles Overpass gives and lists the ones it does not", async () => {
    const other = (await as("alice").post("/api/projects", { name: "Twin towns" })).body.project.id;
    const square = (id: string, w: number, s: number) => ({
      id,
      name: id,
      detail: "full",
      ring: [
        [w, s],
        [w + 0.01, s],
        [w + 0.01, s + 0.01],
        [w, s + 0.01],
        [w, s],
      ],
    });
    const area = await as("alice").put(`/api/projects/${other}/area`, {
      polygons: [square("a1", 8.005, 49.005), square("a2", 8.305, 49.305)],
      import: false,
    });
    expect(area.status).toBe(200);
    // The north town's tile cannot be had from any server; the servers are asked without waiting between tries.
    overpassDown = (south, north) => south <= 49.31 && north >= 49.305;
    const service = app.get(GeodataService) as unknown as { overpass: OverpassClient };
    const patient = service.overpass;
    service.overpass = new OverpassClient({ backoffMs: [], minIntervalMs: 0, retryTimeouts: false });
    try {
      expect(
        (await as("alice").post(`/api/projects/${other}/geodata/osm`, { method: "overpass" })).status,
      ).toBe(201);
      await idle();
    } finally {
      overpassDown = null;
      service.overpass = patient;
    }
    const st = (await as("alice").get(`/api/projects/${other}/geodata`)).body;
    expect(st.osm.latest.error).toBeNull();
    expect(st.osm.current).toMatchObject({ status: "done", method: "overpass" });
    expect(st.osm.current.stats.pieces).toBeGreaterThan(1);
    expect(st.osm.current.stats.missing).toHaveLength(1);
    expect(st.osm.current.stats.missing[0]).toEqual({
      piece: "overpass_tile",
      name: expect.stringMatching(/^8\.\d+,49\.\d+,/),
    });

    // The check lists the missing tile; fetching the missing pieces asks Overpass for that tile only.
    const check = (await as("alice").get(`/api/projects/${other}/geodata/check`)).body;
    expect(check.complete).toBe(false);
    expect(check.imports).toEqual([
      {
        kind: "osm",
        importId: st.osm.current.id,
        pieces: st.osm.current.stats.pieces,
        problems: [{ problem: "missing", ...st.osm.current.stats.missing[0] }],
      },
    ]);
    expect(
      (await as("alice").post(`/api/projects/${other}/geodata/fetch-missing`, { kind: "dem" })).status,
    ).toBe(404);
    // Someone outside the project learns nothing: not that it exists, nor how its data was imported (code review
    // 2026-12-21, M13).
    for (const kind of ["osm", "dem"])
      expect((await as("bob").post(`/api/projects/${other}/geodata/fetch-missing`, { kind })).status).toBe(
        404,
      );
    overpassQueries.length = 0;
    const again = await as("alice").post(`/api/projects/${other}/geodata/fetch-missing`, { kind: "osm" });
    expect(again.status).toBe(201);
    expect(again.body.import).toMatchObject({ kind: "osm", method: "overpass", status: "queued" });
    await idle();
    // (A lookup of the area's countries, is_in, may run meanwhile.)
    expect(overpassQueries.filter((q) => !q.includes("is_in("))).toHaveLength(1);
    const after = (await as("alice").get(`/api/projects/${other}/geodata/check`)).body;
    expect(after).toMatchObject({ complete: true, imports: [{ kind: "osm", problems: [] }] });
    expect(after.imports[0].importId).not.toBe(st.osm.current.id);
    // A kept file lost from the data volume, or rows lost from the database, show as damaged.
    rmSync(app.get(GeodataService).extractPath(other, after.imports[0].importId));
    const su = await db.superuser();
    // (This area holds no roads: the record is made to say it had five, as when rows go missing.)
    await su.query(
      `UPDATE geo.import SET stats = jsonb_set(stats, '{rows,osm_way_road}', '5') WHERE id = $1`,
      [after.imports[0].importId],
    );
    await su.end();
    const lost = (await as("alice").get(`/api/projects/${other}/geodata/check`)).body;
    expect(lost.complete).toBe(false);
    expect(lost.imports[0].problems).toEqual(
      expect.arrayContaining([
        { problem: "file_missing" },
        { problem: "rows", table: "osm_way_road", found: 0, expected: 5 },
      ]),
    );
  });
});
