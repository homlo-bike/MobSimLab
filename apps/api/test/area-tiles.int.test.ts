import { sql } from "kysely";
import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createDatabase, type Database } from "../src/db/database";
import {
  FREED_GRACE_MS,
  applyTileChange,
  heldTiles,
  removeUnheldRows,
  tileChange,
} from "../src/geodata/area-tiles";
import { importsMissed, importsMoved, type ImportQueueHost } from "../src/geodata/queue";
import { type AreaPolygon, ESTIMATE_ZOOM, tileBox, tileOf } from "../src/projects/area-polygons";
import { testConfig } from "./support/app";
import { startDatabase, type TestDatabase } from "./support/database";

type LonLat = [number, number];
/** Two zoom-14 tiles side by side in Damascus, and the tile east of them. */
const [X, Y] = tileOf([36.29, 33.51], ESTIMATE_ZOOM);
const box = (x: number) => tileBox(x, Y, ESTIMATE_ZOOM);
const middle = (x: number): LonLat => {
  const [w, s, e, n] = box(x);
  return [(w + e) / 2, (s + n) / 2];
};
/** A polygon well inside tile x. */
const inside = (x: number, detail: "full" | "main"): AreaPolygon => {
  const [w, s, e, n] = box(x);
  const dx = (e - w) / 4;
  const dy = (n - s) / 4;
  return {
    id: `a${x}`,
    name: `Tile ${x}`,
    detail,
    ring: [
      [w + dx, s + dy],
      [e - dx, s + dy],
      [e - dx, n - dy],
      [w + dx, n - dy],
      [w + dx, s + dy],
    ],
  };
};

/** Integration: the tiles an OpenStreetMap import holds, and the rows that go when no held tile needs them. */
describe("map data tiles of an import", () => {
  let pg: TestDatabase;
  let db: Database;
  let su: Client;
  let project = "";
  let imp = "";

  async function road(osmId: number, highway: string, wkt: string): Promise<void> {
    await su.query(
      `INSERT INTO geo.osm_way_road (project_id, import_id, osm_type, osm_id, highway, geom)
       VALUES ($1, $2, 'W', $3, $4, ST_GeomFromText($5, 4326))`,
      [project, imp, osmId, highway, wkt],
    );
  }
  async function roads(): Promise<number[]> {
    return (
      await su.query(`SELECT osm_id::int AS id FROM geo.osm_way_road WHERE import_id = $1 ORDER BY osm_id`, [
        imp,
      ])
    ).rows.map((r) => r.id as number);
  }

  beforeAll(async () => {
    pg = await startDatabase();
    const config = testConfig();
    db = createDatabase({
      ...config,
      db: { host: pg.host, port: pg.port, name: "mobsimlab" },
      secrets: { ...config.secrets, db_app_password: pg.appPassword },
    });
    su = await pg.superuser();
    project = (
      await su.query(
        `INSERT INTO project.project (name, description, modes, updated_at) VALUES ('Tiles', '', '{}', now())
         RETURNING id`,
      )
    ).rows[0].id as string;
    imp = (
      await su.query(
        `INSERT INTO geo.import (project_id, kind, method, status, bbox, buffer_km, source, finished_at)
         VALUES ($1, 'osm', 'overpass', 'done', ARRAY[36, 33, 37, 34], 0, '{}', now()) RETURNING id`,
        [project],
      )
    ).rows[0].id as string;
  }, 180_000);

  afterAll(async () => {
    await su?.end();
    await db?.destroy();
    await pg?.container.stop();
  });

  it("records the tiles of an import from before tile bookkeeping from its polygons, once", async () => {
    const polygons = [inside(X, "full"), inside(X + 1, "main")];
    const first = await heldTiles(db, imp, polygons);
    expect(first.map((t) => [t.x - X, t.y - Y, t.detail, t.freedAt])).toEqual([
      [0, 0, "full", null],
      [1, 0, "main", null],
    ]);
    // Asked again with other polygons: what is recorded stands.
    const again = await heldTiles(db, imp, [inside(X + 2, "full")]);
    expect(again.map((t) => t.x - X)).toEqual([0, 1]);
  });

  it("keeps the rows of freed tiles for the grace, then removes the rows no held tile touches", async () => {
    const [w0, s0] = box(X);
    const [, , e1, n1] = box(X + 1);
    // A street in tile X, a footway in tile X+1 (main detail: not kept there), a main road across both tiles,
    // a motorway in tile X+1 (kept at main detail).
    await road(
      1,
      "residential",
      `LINESTRING(${middle(X).join(" ")}, ${middle(X)[0] + 0.0001} ${middle(X)[1]})`,
    );
    await road(
      2,
      "footway",
      `LINESTRING(${middle(X + 1).join(" ")}, ${middle(X + 1)[0] + 0.0001} ${middle(X + 1)[1]})`,
    );
    await road(3, "primary", `LINESTRING(${w0 + 0.001} ${s0 + 0.001}, ${e1 - 0.001} ${n1 - 0.001})`);
    await road(
      4,
      "motorway",
      `LINESTRING(${middle(X + 1).join(" ")}, ${middle(X + 1)[0] + 0.0002} ${middle(X + 1)[1]})`,
    );
    expect(await removeUnheldRows(db, imp)).toEqual({ osm_way_road: 1 });
    // The footway sat in a main-detail tile only.
    expect(await roads()).toEqual([1, 3, 4]);

    // The area now needs tile X+1 only: tile X is freed, its rows stay for the grace.
    const t0 = new Date("2026-12-29T10:00:00Z");
    let change = tileChange(await heldTiles(db, imp, []), [{ x: X + 1, y: Y, detail: "main" }], t0);
    expect(change.free.map((t) => t.x - X)).toEqual([0]);
    expect(await applyTileChange(db, imp, change, t0)).toEqual({});
    expect(await roads()).toEqual([1, 3, 4]);
    const freed = await heldTiles(db, imp, []);
    expect(freed.find((t) => t.x === X)?.freedAt).toEqual(t0);

    // After the grace: tile X goes with the road only it held; the road across both tiles stays.
    const t1 = new Date(t0.getTime() + FREED_GRACE_MS);
    change = tileChange(freed, [{ x: X + 1, y: Y, detail: "main" }], t1);
    expect(change.drop.map((t) => t.x - X)).toEqual([0]);
    expect(await applyTileChange(db, imp, change, t1)).toEqual({ osm_way_road: 1 });
    expect(await roads()).toEqual([3, 4]);
    expect((await heldTiles(db, imp, [])).map((t) => t.x - X)).toEqual([1]);
  });

  it("removes the tiles with their import", async () => {
    await sql`DELETE FROM geo.import WHERE id = ${imp}`.execute(db);
    expect((await su.query(`SELECT count(*)::int AS n FROM geo.osm_tile`)).rows[0].n).toBe(0);
  });

  it("tells the readers when an import followed its area in another process, and not of its progress", async () => {
    const changed: string[] = [];
    const host = {
      db,
      moving: new Map(),
      finished: new Map(),
      changed: (id: string) => changed.push(id),
      log: { warn: (m: string) => expect.unreachable(m) },
    } as unknown as ImportQueueHost;
    // Announced by the database; looked at a second later.
    const announced = async () => {
      importsMoved(host, project);
      await vi.waitFor(() => expect(host.moving.size).toBe(0), 3_000);
      await new Promise((r) => setTimeout(r, 100));
      return changed.length;
    };
    // Finished an hour ago.
    const old = (
      await su.query(
        `INSERT INTO geo.import (project_id, kind, method, status, bbox, buffer_km, source, finished_at)
         VALUES ($1, 'osm', 'overpass', 'done', ARRAY[36, 33, 37, 34], 0, '{}', now() - interval '1 hour')
         RETURNING id`,
        [project],
      )
    ).rows[0].id as string;
    expect(await announced()).toBe(1);
    await sql`UPDATE geo.import SET progress = '{"step":"database"}'::jsonb WHERE id = ${old}`.execute(db);
    expect(await announced()).toBe(1);
    // What `followArea` records (osm-tiles.ts): the import and the time it finished stay.
    await sql`
      UPDATE geo.import SET stats = COALESCE(stats, '{}'::jsonb) || ${JSON.stringify({ followedAt: new Date().toISOString() })}::jsonb
      WHERE id = ${old}`.execute(db);
    expect(await announced()).toBe(2);
    expect(await announced()).toBe(2);
    // Also when the announcement itself was missed.
    await importsMissed(host, new Date());
    expect(changed).toEqual([project, project, project]);
    await importsMissed(host, new Date(Date.now() + 3600_000));
    expect(changed).toHaveLength(3);
  });
});
