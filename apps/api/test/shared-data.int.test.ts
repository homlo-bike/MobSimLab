import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { NestExpressApplication } from "@nestjs/platform-express";
import type { Client } from "pg";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { AppConfig } from "../src/config/env";
import { CopernicusDemClient, cellName } from "../src/gateway/copernicus-dem.client";
import { GeodataService } from "../src/geodata/geodata.service";
import { DATABASE, type Database } from "../src/db/database";
import { decodeBody, SharedDataStore } from "../src/geodata/shared-data";
import { tilesFor } from "../src/street-network/street-network.service";
import { createApp, testConfig } from "./support/app";
import { buildCog, W } from "./support/cog";
import { startDatabase, type TestDatabase } from "./support/database";
import { cookieValue, signIn, startIdp, type TestIdp } from "./support/idp";

/**
 * Integration: map data held once for the instance (large-area projects, step 4). Two projects in the same area
 * download each street tile, height and GLO-30 byte range once. Overpass and the GLO-30 bucket are faked and
 * count their requests.
 */
const OSM_XML = readFileSync(join(__dirname, "fixtures", "small.osm"), "utf8");
const COG = buildCog();

describe("shared map data", () => {
  let db: TestDatabase;
  let idp: TestIdp;
  let app: NestExpressApplication;
  let config: AppConfig;
  let dataDir: string;
  let cookie = "";
  let csrf = "";
  let su: Client;
  const overpassQueries: string[] = [];
  const bucketRanges: string[] = [];

  const get = (path: string) => request(app.getHttpServer()).get(path).set("Cookie", cookie);
  const post = (path: string, body: object = {}) =>
    request(app.getHttpServer())
      .post(path)
      .set("Cookie", cookie)
      .set("Origin", config.publicUrl.origin)
      .set("X-CSRF-Token", csrf)
      .send(body);

  // One polygon in the GLO-30 cell the fake bucket serves (N50 E007).
  const ring = [
    [7.0, 50.0],
    [7.4, 50.0],
    [7.4, 50.4],
    [7.0, 50.4],
    [7.0, 50.0],
  ];
  const newProject = async (name: string): Promise<string> => {
    const id = (await post("/api/projects", { name })).body.project.id as string;
    await su.query(`UPDATE project.project SET area_polygons = $2 WHERE id = $1`, [
      id,
      JSON.stringify([{ id: "a1", name: "Area", detail: "full", ring }]),
    ]);
    return id;
  };

  beforeAll(async () => {
    dataDir = mkdtempSync(join(tmpdir(), "msl-shared-"));
    vi.stubEnv("MOBSIMLAB_DATA_DIR", dataDir);
    vi.stubEnv("MOBSIMLAB_OSM_OVERPASS_INTERVAL_S", "0");
    vi.stubEnv("MOBSIMLAB_ELEVATION_FALLBACK", "off");
    const realFetch = globalThis.fetch;
    vi.stubGlobal("fetch", async (url: string | URL | Request, init?: RequestInit) => {
      const u = String(url);
      if (u.startsWith("https://overpass-api.de/")) {
        overpassQueries.push(new URLSearchParams(String(init?.body)).get("data") ?? "");
        return new Response(OSM_XML, { status: 200 });
      }
      if (u.startsWith("https://copernicus-dem-30m.s3.amazonaws.com/")) {
        const range = new Headers(init?.headers).get("Range") ?? "";
        bucketRanges.push(`${u.split("/").at(-2)} ${range}`);
        if (u.split("/").at(-2) !== cellName(7.5, 50.5)) return new Response("", { status: 404 });
        const m = /bytes=(\d+)-(\d+)/.exec(range)!;
        return new Response(COG.slice(Number(m[1]), Number(m[2]) + 1), { status: 206 });
      }
      return realFetch(url, init);
    });
    db = await startDatabase();
    su = await db.superuser();
    idp = await startIdp();
    config = testConfig({
      db: { host: db.host, port: db.port, name: "mobsimlab" },
      secrets: { ...testConfig().secrets, db_app_password: db.appPassword },
      oidc: { issuer: idp.issuer, clientId: "mobsimlab", allowInsecureHttp: true },
    });
    app = await createApp(config);
    const res = await signIn(app, idp, "alice");
    cookie = `msl_session=${cookieValue(res, "msl_session")}`;
    csrf = (await request(app.getHttpServer()).get("/api/auth/me").set("Cookie", cookie)).body.csrfToken;
    await post("/api/setup/finish");
  }, 180_000);

  afterAll(async () => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    await app?.close();
    await su?.end();
    await idp?.server.stop();
    await db?.container.stop();
    rmSync(dataDir, { recursive: true, force: true });
  });

  it("downloads a street tile once for two projects in the same area, each pointing at the one copy", async () => {
    const a = await newProject("North");
    const b = await newProject("South");
    const [x, y] = tilesFor([7.01, 50.01, 7.01, 50.01])[0]!;
    const first = await get(`/api/street-network/tiles/14/${x}/${y}?project=${a}`);
    expect(first.status).toBe(200);
    expect(overpassQueries).toHaveLength(1);
    const second = await get(`/api/street-network/tiles/14/${x}/${y}?project=${b}`);
    expect(second.text).toBe(first.text);
    expect(overpassQueries).toHaveLength(1);
    const copies = await su.query(`SELECT id, body FROM geo.shared_data WHERE kind = 'osm' AND key = $1`, [
      `road/${x}/${y}`,
    ]);
    expect(copies.rows).toHaveLength(1);
    // The tile is kept gzipped, and reads back as the XML Overpass sent.
    expect(copies.rows[0].body.subarray(0, 2).toString("hex")).toBe("1f8b");
    expect(copies.rows[0].body.length).toBeLessThan(Buffer.byteLength(OSM_XML));
    expect(decodeBody(copies.rows[0].body)).toContain("<osm");
    const uses = await su.query(`SELECT project_id FROM project.data_use WHERE shared_id = $1 ORDER BY 1`, [
      copies.rows[0].id,
    ]);
    expect(uses.rows.map((r) => r.project_id).sort()).toEqual([a, b].sort());
    // Each pointer carries the copy's size and date (0047), for the project's saved data list.
    const sized = await su.query(
      `SELECT u.bytes = octet_length(s.body) AS bytes, u.data_date = s.data_date AS date FROM project.data_use u
       JOIN geo.shared_data s ON s.id = u.shared_id WHERE u.shared_id = $1`,
      [copies.rows[0].id],
    );
    expect(sized.rows).toEqual([
      { bytes: true, date: true },
      { bytes: true, date: true },
    ]);

    // A copy older than MOBSIMLAB_OSM_CACHE_DAYS (7) is not taken by a new project, which gets a copy of its own.
    await su.query(`UPDATE geo.shared_data SET data_date = now() - interval '30 days' WHERE kind = 'osm'`);
    const c = await newProject("East");
    await get(`/api/street-network/tiles/14/${x}/${y}?project=${c}`);
    const own = await su.query(
      `SELECT s.id, s.data_date > now() - interval '1 day' AS fresh FROM project.data_use u
       JOIN geo.shared_data s ON s.id = u.shared_id WHERE u.project_id = $1`,
      [c],
    );
    expect(own.rows).toEqual([{ id: expect.not.stringMatching(`^${copies.rows[0].id}$`), fresh: true }]);
    // The projects that used the older copy keep it until they fetch again.
    const kept = await su.query(`SELECT shared_id FROM project.data_use WHERE project_id = $1`, [a]);
    expect(kept.rows).toEqual([{ shared_id: copies.rows[0].id }]);
    expect(overpassQueries).toHaveLength(1);

    // Deleting a project leaves the copies the others use.
    await su.query(`DELETE FROM project.project WHERE id = $1`, [b]);
    expect(
      (await su.query(`SELECT 1 FROM geo.shared_data WHERE id = $1`, [copies.rows[0].id])).rowCount,
    ).toBe(1);
  });

  it("reads heights and GLO-30 ranges once for two projects in the same area", async () => {
    const a = await newProject("Hill");
    const b = await newProject("Valley");
    const points = [[7 + 0.5 / W, 51 - 6.5 / W]];
    const ha = await post("/api/terrain/points", { points, projectId: a });
    expect(ha.status).toBe(200);
    expect(ha.body.liveCount).toBe(1);
    const afterA = bucketRanges.length;
    expect(afterA).toBeGreaterThan(0);
    const hb = await post("/api/terrain/points", { points, projectId: b });
    expect(hb.body.elevationsM).toEqual(ha.body.elevationsM);
    expect(bucketRanges).toHaveLength(afterA);

    // Elevation imports: the second project reads every range from the store, none from the bucket.
    expect((await post(`/api/projects/${a}/geodata/dem`)).status).toBe(201);
    await app.get(GeodataService).idle();
    const afterImportA = bucketRanges.length;
    expect((await post(`/api/projects/${b}/geodata/dem`)).status).toBe(201);
    await app.get(GeodataService).idle();
    expect(bucketRanges).toHaveLength(afterImportA);
    const st = (await get(`/api/projects/${b}/geodata`)).body;
    expect(st.dem.current).toMatchObject({ status: "done", method: "copernicus" });
    expect(st.dem.current.stats.tiles).toBeGreaterThan(0);
    const ranges = await su.query(`SELECT count(*)::int AS n FROM geo.shared_data WHERE kind = 'glo30'`);
    expect(ranges.rows[0].n).toBeGreaterThan(0);
    // A client with nothing in memory (another process, or after a restart) reads the ranges from the store too.
    const fresh = new CopernicusDemClient({ store: app.get(SharedDataStore).glo30() });
    const win = await fresh.window(cellName(7.5, 50.5), [7, 50, 7.4, 50.4]);
    expect(win?.values.some((v) => !Number.isNaN(v))).toBe(true);
    expect(bucketRanges).toHaveLength(afterImportA);
  });
  it("keeps a project's live heights as grids of its own, one copy a tile, never handed to another project", async () => {
    const a = await newProject("Ridge");
    const b = await newProject("Plain");
    const p1 = [7 + 0.5 / W, 51 - 6.5 / W];
    const p2 = [p1[0]! + 0.00002, p1[1]!];
    const rowsOf = async (project: string) =>
      (
        await su.query(
          `SELECT u.key, s.key AS copy, s.body FROM project.data_use u JOIN geo.shared_data s ON s.id = u.shared_id
           WHERE u.project_id = $1 AND u.kind = 'height' ORDER BY u.key`,
          [project],
        )
      ).rows as { key: string; copy: string; body: Buffer }[];
    const grids = async (project: string) => (await rowsOf(project)).filter((r) => r.key.startsWith("g:"));

    // A point kept one by one before grids came, in another 0.01° tile: still read, without going live.
    const old = [p1[0]! + 0.02, p1[1]!];
    const oldKey = `${old[0]!.toFixed(5)},${old[1]!.toFixed(5)}`;
    const legacy = await su.query(
      `INSERT INTO geo.shared_data (kind, key, body) VALUES ('height', $1, convert_to('123', 'UTF8')) RETURNING id`,
      [oldKey],
    );
    await su.query(
      `INSERT INTO project.data_use (project_id, kind, key, shared_id) VALUES ($1, 'height', $2, $3)`,
      [a, oldKey, legacy.rows[0].id],
    );

    const first = await post("/api/terrain/points", { points: [p1], projectId: a });
    expect(first.body.liveCount).toBe(1);
    // Another point of the same tile, and the old point: nothing read live.
    const second = await post("/api/terrain/points", { points: [p1, p2, old], projectId: a });
    expect(second.body.liveCount).toBe(0);
    expect(second.body.elevationsM[0]).toBe(first.body.elevationsM[0]);
    expect(second.body.elevationsM[2]).toBe(123);
    const kept = await grids(a);
    expect(kept).toHaveLength(1);
    expect(kept[0]!.copy).toBe(`project/${a}/${kept[0]!.key}`);
    expect(Object.keys(JSON.parse(kept[0]!.body.toString("utf8")))).toContain("z");

    // Two requests in the same tile at once: both read the one grid, still one copy.
    const p3 = [p1[0]! + 0.00004, p1[1]!];
    const p4 = [p1[0]! + 0.00006, p1[1]!];
    const both = await Promise.all([
      post("/api/terrain/points", { points: [p3], projectId: a }),
      post("/api/terrain/points", { points: [p4], projectId: a }),
    ]);
    expect(both.map((r) => r.body.liveCount)).toEqual([0, 0]);
    expect(await grids(a)).toHaveLength(1);
    const copiesAfter = await su.query(`SELECT count(*)::int AS n FROM geo.shared_data WHERE key LIKE $1`, [
      `project/${a}/%`,
    ]);
    expect(copiesAfter.rows[0].n).toBe(1);

    // Another project in the same area reads its own heights (from the GLO-30 ranges already held) and is never
    // pointed at the first project's tile.
    const ranges = bucketRanges.length;
    const other = await post("/api/terrain/points", { points: [p1], projectId: b });
    expect(other.body.liveCount).toBe(1);
    expect(other.body.elevationsM).toEqual([first.body.elevationsM[0]]);
    expect(bucketRanges).toHaveLength(ranges);
    const theirs = await rowsOf(b);
    expect(theirs.map((r) => r.copy)).toEqual([`project/${b}/${kept[0]!.key}`]);
  });

  it("walks the heights kept a point at a time in key order, after the last key read, leaving tiles out", async () => {
    const p = await newProject("Points");
    const keep = async (key: string, body: string) => {
      const id = (
        await su.query(
          `INSERT INTO geo.shared_data (kind, key, body) VALUES ('height', $1, convert_to($2, 'UTF8')) RETURNING id`,
          [`walk/${p}/${key}`, body],
        )
      ).rows[0].id as string;
      await su.query(
        `INSERT INTO project.data_use (project_id, kind, key, shared_id) VALUES ($1, 'height', $2, $3)`,
        [p, key, id],
      );
    };
    await keep("7.20000,50.20000", "72");
    await keep("7.10000,50.10000", "71");
    await keep("t:710,5010", "{}");
    await keep("-7.30000,50.30000", "");
    const store = new SharedDataStore(app.get<Database>(DATABASE));
    // From before the project's first key: its points in the database's key order, two at a time, and no tile.
    const first = await store.heightPoints({ project: p, key: "" }, 2);
    expect(first?.projectId).toBe(p);
    const points = ["-7.30000,50.30000", "7.10000,50.10000", "7.20000,50.20000"];
    expect(first?.points.map(([k]) => k)).toEqual(
      (
        await su.query(
          `SELECT key FROM project.data_use WHERE project_id = $1 AND key NOT LIKE 't:%' ORDER BY key LIMIT 2`,
          [p],
        )
      ).rows.map((r) => r.key),
    );
    const next = await store.heightPoints({ project: p, key: first!.points[1]![0] }, 2);
    expect(next?.points).toHaveLength(1);
    expect(new Set([...first!.points, ...next!.points].map(([k]) => k))).toEqual(new Set(points));
    const body = new Map([...first!.points, ...next!.points]);
    expect(body.get("7.10000,50.10000")).toBe("71");
    expect(body.get("-7.30000,50.30000")).toBe("");
    // Past the last point: none left in this project.
    expect((await store.heightPoints({ project: p, key: next!.points[0]![0] }, 2))?.points).toEqual([]);
    // The project's height tiles alone, for dropping those an elevation import covers.
    await keep("g:-720,5020", "{}");
    expect(await store.keysMatching(p, "height", "^[gt]:-?[0-9]+,-?[0-9]+$")).toEqual([
      "g:-720,5020",
      "t:710,5010",
    ]);
  });

  it("cleans up only the copies listed as maybe unused, and lists those held before", async () => {
    const p = await newProject("Sweep");
    const copy = async (key: string, days: number): Promise<string> =>
      (
        await su.query(
          `INSERT INTO geo.shared_data (kind, key, data_date, body)
           VALUES ('height', $1, now() - make_interval(days => $2), '\\x01') RETURNING id`,
          [key, days],
        )
      ).rows[0].id as string;
    const use = (id: string, key: string) =>
      su.query(
        `INSERT INTO project.data_use (project_id, kind, key, shared_id) VALUES ($1, 'height', $2, $3)`,
        [p, key, id],
      );
    // Held before 0054: not listed by the trigger, found by the listing of the old IDs.
    const heldUnused = await copy("sweep/held-unused", 30);
    const heldUsed = await copy("sweep/held-used", 30);
    await use(heldUsed, "sweep/held-used");
    await su.query(`DELETE FROM geo.shared_data_check WHERE shared_id = any($1::bigint[])`, [
      [heldUnused, heldUsed],
    ]);
    await su.query(`UPDATE geo.shared_data_sweep SET listed_to = $1::bigint - 1, list_end = $2`, [
      heldUnused,
      heldUsed,
    ]);
    // New since: listed when kept, and again when a project stops pointing at it.
    const fresh = await copy("sweep/fresh", 0);
    const left = await copy("sweep/left", 30);
    await use(left, "sweep/left");
    const kept = await copy("sweep/kept", 30);
    await use(kept, "sweep/kept");
    await su.query(`DELETE FROM project.data_use WHERE shared_id = $1`, [left]);
    const listed = await su.query(
      `SELECT shared_id FROM geo.shared_data_check WHERE shared_id = any($1::bigint[])`,
      [[fresh, left, kept]],
    );
    // The copy kept is listed once (new), the one left twice (new, then left).
    expect(listed.rows.map((r) => String(r.shared_id)).sort()).toEqual([fresh, left, left, kept].sort());

    const store = new SharedDataStore(app.get<Database>(DATABASE));
    await (store as unknown as { sweep(): Promise<void> }).sweep();

    const still = await su.query(`SELECT id FROM geo.shared_data WHERE id = any($1::bigint[]) ORDER BY id`, [
      [heldUnused, heldUsed, fresh, left, kept],
    ]);
    expect(still.rows.map((r) => String(r.id))).toEqual([heldUsed, fresh, kept]);
    // Only the copy too young to look at stays listed; the one in use is listed again when its pointer goes.
    const after = await su.query(
      `SELECT shared_id FROM geo.shared_data_check WHERE shared_id = any($1::bigint[])`,
      [[heldUnused, heldUsed, fresh, left, kept]],
    );
    expect(after.rows.map((r) => String(r.shared_id))).toEqual([fresh]);
    expect((await su.query(`SELECT listed_to = list_end AS done FROM geo.shared_data_sweep`)).rows).toEqual([
      { done: true },
    ]);
  });
});
