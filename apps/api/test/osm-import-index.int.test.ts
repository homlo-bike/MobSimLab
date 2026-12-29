import { randomUUID } from "node:crypto";
import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startDatabase, type TestDatabase } from "./support/database";

const OSM_TABLES = [
  "osm_way_road",
  "osm_way_rail",
  "osm_building",
  "osm_landuse",
  "osm_water",
  "osm_pt",
  "osm_poi",
  "osm_barrier",
  "osm_place",
  "osm_structure",
];

/**
 * Integration: a read of one import's OpenStreetMap rows in a box (geodata-reader.ts) uses the index on location and
 * import together, so the rows of other imports of the same area are never read (bug-log API-SQ2, migrations
 * 0068–0070).
 */
describe("OpenStreetMap rows indexed by location and import", () => {
  let tdb: TestDatabase;
  let db: Client;

  beforeAll(async () => {
    tdb = await startDatabase();
    db = await tdb.superuser();
  }, 180_000);

  afterAll(async () => {
    await db?.end();
    await tdb?.container.stop();
  });

  it("has the combined index on every table and not the location-only one", async () => {
    const { rows } = await db.query<{ t: string; i: string }>(
      `SELECT tablename AS t, indexname AS i FROM pg_indexes WHERE schemaname = 'geo' AND tablename = ANY($1)`,
      [OSM_TABLES],
    );
    for (const t of OSM_TABLES) {
      const names = rows.filter((r) => r.t === t).map((r) => r.i);
      expect(names).toContain(`${t}_geom_import_idx`);
      expect(names).not.toContain(`${t}_geom_idx`);
    }
  });

  it("reads one import's buildings in a box from the combined index, leaving the other copies out", async () => {
    // 20 copies of the same 2,000 buildings, as projects copied from one another hold them. Foreign keys are not
    // checked for this setup (replica role), so no projects or imports need to exist.
    const imports = Array.from({ length: 20 }, () => randomUUID());
    await db.query("SET session_replication_role = replica");
    await db.query(
      `INSERT INTO geo.osm_building (project_id, import_id, osm_type, osm_id, geom)
       SELECT i, i, 'w', n, ST_Multi(ST_MakeEnvelope(36.2 + (n % 50) * 0.004, 33.5 + (n / 50) * 0.004,
                                                     36.2 + (n % 50) * 0.004 + 0.0001, 33.5 + (n / 50) * 0.004 + 0.0001, 4326))
       FROM unnest($1::uuid[]) AS i, generate_series(0, 1999) AS n`,
      [imports],
    );
    await db.query("SET session_replication_role = DEFAULT");
    await db.query("ANALYZE geo.osm_building");
    const { rows } = await db.query<{ "QUERY PLAN": string }>(
      `EXPLAIN (ANALYZE, COSTS OFF) SELECT osm_id FROM geo.osm_building
       WHERE import_id = $1 AND geom && ST_MakeEnvelope(36.2, 33.5, 36.22, 33.52, 4326)
         AND ST_Intersects(geom, ST_MakeEnvelope(36.2, 33.5, 36.22, 33.52, 4326))`,
      [imports[0]],
    );
    const plan = rows.map((r) => r["QUERY PLAN"]).join("\n");
    expect(plan).toContain("osm_building_geom_import_idx");
    // The 19 other copies in the box are left out by the index, not read from the table and thrown away.
    expect(plan).not.toMatch(/Rows Removed by (Index Recheck|Filter): [1-9]/);
  });
});
