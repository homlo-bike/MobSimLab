import { sql } from "kysely";
import type { Database } from "../db/database";
import { type AreaPolygon, areaTiles, tileBox } from "../projects/area-polygons";

/**
 * Parts of a full-detail area where an OSM import holds main roads only (bug O87). An extract made for intercity
 * work keeps the motorways and main roads but no local streets; imported into a full-detail area, the streets
 * there are missing although OpenStreetMap has them, and the street tools would answer as if none existed. Each
 * zoom-14 tile of the full-detail area whose roads are all main roads is listed with the import, so Map data and
 * read_street_layout can say so.
 */

/** Road classes counted as main roads; every other road class is a local street. */
export const MAIN_ROAD_CLASSES = [
  "motorway",
  "motorway_link",
  "trunk",
  "trunk_link",
  "primary",
  "primary_link",
  "secondary",
  "secondary_link",
] as const;

/** Most tiles checked for one import; a larger area is checked in its first tiles only. */
const MAX_TILES = 20_000;
/** Tiles per statement. */
const CHUNK = 500;

/** Purpose: a box as "w,s,e,n", five decimals, as the import lists missing pieces. */
const boxKey = (b: readonly number[]): string => b.map((v) => v.toFixed(5)).join(",");

/**
 * Purpose: the zoom-14 tiles of the polygons' full-detail part whose imported roads are all main roads.
 * Inputs: the import, its area polygons. Output: the tiles as "w,s,e,n", west to east, south to north.
 * Side effects: reads the import's roads.
 */
export async function mainRoadsOnlyTiles(
  db: Database,
  importId: string,
  polygons: readonly AreaPolygon[],
): Promise<string[]> {
  const full = areaTiles(polygons, 14)
    .filter((t) => t.detail === "full")
    .slice(0, MAX_TILES);
  const out: { s: number; w: number; key: string }[] = [];
  for (let i = 0; i < full.length; i += CHUNK) {
    const boxes = full.slice(i, i + CHUNK).map((t) => tileBox(t.x, t.y, 14));
    const values = sql.join(
      boxes.map(
        (b, k) => sql`(${k}::int, ${b[0]}::float8, ${b[1]}::float8, ${b[2]}::float8, ${b[3]}::float8)`,
      ),
    );
    const { rows } = await sql<{ k: number; main: string; local: string }>`
      SELECT t.k,
        count(*) FILTER (WHERE r.highway IN (${sql.join([...MAIN_ROAD_CLASSES])})) AS main,
        count(*) FILTER (WHERE r.highway IS NULL OR r.highway NOT IN (${sql.join([...MAIN_ROAD_CLASSES])})) AS local
      FROM (VALUES ${values}) AS t(k, w, s, e, n)
      JOIN geo.osm_way_road r
        ON r.import_id = ${importId} AND r.geom && ST_MakeEnvelope(t.w, t.s, t.e, t.n, 4326)
      GROUP BY t.k`.execute(db);
    for (const r of rows)
      if (Number(r.main) > 0 && Number(r.local) === 0) {
        const b = boxes[r.k]!;
        out.push({ s: b[1], w: b[0], key: boxKey(b) });
      }
  }
  return out.sort((a, b) => a.s - b.s || a.w - b.w).map((t) => t.key);
}

/**
 * Purpose: the tiles of the project's current OSM import that hold main roads only and meet a box.
 * Output: the tiles as "w,s,e,n"; none without an import. Side effects: reads the import's record.
 */
export async function mainRoadsOnlyIn(
  db: Database,
  projectId: string,
  bbox: readonly [number, number, number, number],
): Promise<string[]> {
  const { rows } = await sql<{ tiles: string[] | null }>`
    SELECT stats->'mainRoadsOnly' AS tiles FROM geo.import
    WHERE project_id = ${projectId} AND kind = 'osm' AND status = 'done'
    ORDER BY finished_at DESC LIMIT 1`.execute(db);
  const tiles = Array.isArray(rows[0]?.tiles) ? rows[0].tiles : [];
  return tiles.filter((t) => {
    const [w, s, e, n] = t.split(",").map(Number) as [number, number, number, number];
    return w < bbox[2] && e > bbox[0] && s < bbox[3] && n > bbox[1];
  });
}
