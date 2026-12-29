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
 * Integration: a read of one import's OpenStreetMap rows in a box (geodata-reader.ts) uses the index on import and
 * location together, so other imports of the same area are never visited (bug-log API-SQ2, migration 0068).
 */
describe("OpenStreetMap rows indexed by import and location", () => {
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
      expect(names).toContain(`${t}_import_geom_idx`);
      expect(names).not.toContain(`${t}_geom_idx`);
    }
  });

  it("answers a read of one import in a box from the combined index", async () => {
    await db.query("SET enable_seqscan = off");
    for (const t of OSM_TABLES) {
      const { rows } = await db.query<{ "QUERY PLAN": string }>(
        `EXPLAIN SELECT osm_id FROM geo.${t}
         WHERE import_id = '00000000-0000-0000-0000-000000000001'::uuid
           AND geom && ST_MakeEnvelope(36.30, 33.50, 36.31, 33.51, 4326)`,
      );
      expect(rows.map((r) => r["QUERY PLAN"]).join("\n")).toContain(`${t}_import_geom_idx`);
    }
  });
});
