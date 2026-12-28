import { sql } from "kysely";
import type { Database } from "../db/database";
import {
  type AreaDetail,
  type AreaPolygon,
  type AreaTile,
  ESTIMATE_ZOOM,
  areaTiles,
  tileBox,
} from "../projects/area-polygons";
import { OSM_TABLES } from "./import-rows";

/**
 * Map data that follows the project area tile by tile (optional project area, phase 4): which zoom-14 tiles an
 * OpenStreetMap import holds and at which detail (`geo.osm_tile`, db/migrations/0064), what an area change adds and
 * frees, and the rows that go once no tile holds them. A freed tile keeps its data for `FREED_GRACE_MS`, so deleting
 * a line and pressing undo, or switching scenarios, fetches nothing again.
 */

/** How long a tile the area no longer needs keeps its data: 24 hours (Homlo, 24 Dec 2026). */
export const FREED_GRACE_MS = 24 * 60 * 60 * 1000;

/** A tile an import holds: its detail and, when the area no longer needs it at that detail, since when. */
export interface HeldTile extends AreaTile {
  freedAt: Date | null;
}

/** What an area change does to the tiles an import holds. */
export interface TileChange {
  /** Tiles to fetch: new ones, and ones held at main detail that the area now needs at full detail. */
  fetch: AreaTile[];
  /** Held tiles the area no longer needs (or needs only at main detail): their grace starts now. */
  free: AreaTile[];
  /** Freed tiles the area needs again within their grace: kept, nothing fetched. */
  keep: AreaTile[];
  /** Freed tiles past their grace that the area does not need: removed with their rows. */
  drop: AreaTile[];
  /** Full-detail tiles past their grace that the area needs at main detail: their other rows are removed. */
  demote: AreaTile[];
  /** When the next freed tile's grace ends, or null when no tile is freed. */
  nextDropAt: Date | null;
}

/** Purpose: a tile's key, `x/y`. */
export function tileKey(t: { x: number; y: number }): string {
  return `${t.x}/${t.y}`;
}

/**
 * Purpose: compare the tiles an import holds with the tiles the area needs now.
 * Inputs: the held tiles, the tiles needed (`areaTiles` of the area), the time, and the grace for freed tiles.
 * Output: what to fetch, free, keep, drop and demote (`TileChange`). Pure.
 */
export function tileChange(
  held: readonly HeldTile[],
  wanted: readonly AreaTile[],
  now: Date,
  graceMs = FREED_GRACE_MS,
): TileChange {
  const out: TileChange = { fetch: [], free: [], keep: [], drop: [], demote: [], nextDropAt: null };
  const expired = (t: HeldTile) => t.freedAt !== null && now.getTime() - t.freedAt.getTime() >= graceMs;
  const freedUntil = (t: Date) => {
    const end = new Date(t.getTime() + graceMs);
    if (!out.nextDropAt || end < out.nextDropAt) out.nextDropAt = end;
  };
  const byKey = new Map(held.map((t) => [tileKey(t), t]));
  const wantedKeys = new Set<string>();
  for (const w of wanted) {
    const key = tileKey(w);
    wantedKeys.add(key);
    const h = byKey.get(key);
    const tile = { x: w.x, y: w.y, detail: w.detail };
    if (!h || (h.detail === "main" && w.detail === "full")) out.fetch.push(tile);
    else if (h.detail === "full" && w.detail === "main") {
      // The full data stays for the grace, then only the main roads and railways are kept.
      if (!h.freedAt) {
        out.free.push({ x: h.x, y: h.y, detail: h.detail });
        freedUntil(now);
      } else if (expired(h)) out.demote.push(tile);
      else freedUntil(h.freedAt);
    } else if (h.freedAt) out.keep.push({ x: h.x, y: h.y, detail: h.detail });
  }
  for (const h of held) {
    if (wantedKeys.has(tileKey(h))) continue;
    const tile = { x: h.x, y: h.y, detail: h.detail };
    if (!h.freedAt) {
      out.free.push(tile);
      freedUntil(now);
    } else if (expired(h)) out.drop.push(tile);
    else freedUntil(h.freedAt);
  }
  return out;
}

/** Purpose: whether an area change touches the tiles at all (anything to fetch, free, keep, drop or demote). */
export function tilesChange(c: TileChange): boolean {
  return !!(c.fetch.length || c.free.length || c.keep.length || c.drop.length || c.demote.length);
}

/** A tile's square as WKT, for `geo.osm_tile.envelope`. */
function envelopeWkt(t: { x: number; y: number }): string {
  const [w, s, e, n] = tileBox(t.x, t.y, ESTIMATE_ZOOM);
  return `POLYGON((${w} ${s},${e} ${s},${e} ${n},${w} ${n},${w} ${s}))`;
}

/**
 * Purpose: the tiles an OpenStreetMap import holds. An import from before tile bookkeeping holds the tiles of the
 * polygons it was cut to (an import from before polygons, those of its box): they are recorded the first time they
 * are asked for.
 * Inputs: the database, the import id, and the polygons the import covers (`importPolygons`). Output: the tiles.
 * Side effects: records the tiles of an import that has none yet.
 */
export async function heldTiles(
  db: Database,
  importId: string,
  polygons: readonly AreaPolygon[],
): Promise<HeldTile[]> {
  const read = async () =>
    (
      await sql<{ x: number; y: number; detail: AreaDetail; freed_at: Date | null }>`
        SELECT x, y, detail, freed_at FROM geo.osm_tile WHERE import_id = ${importId} ORDER BY y, x`.execute(
        db,
      )
    ).rows.map((r) => ({ x: r.x, y: r.y, detail: r.detail, freedAt: r.freed_at }));
  const rows = await read();
  if (rows.length) return rows;
  let from = polygons;
  if (!from.length) {
    // An import from before polygons holds its box, at full detail.
    const { rows: r } = await sql<{ bbox: number[] }>`
      SELECT bbox FROM geo.import WHERE id = ${importId}`.execute(db);
    const b = r[0]?.bbox.map(Number);
    if (!b) return [];
    from = [
      {
        id: "abox",
        name: "Import box",
        detail: "full",
        ring: [
          [b[0]!, b[1]!],
          [b[2]!, b[1]!],
          [b[2]!, b[3]!],
          [b[0]!, b[3]!],
          [b[0]!, b[1]!],
        ],
      },
    ];
  }
  await recordTiles(db, importId, areaTiles(from));
  return read();
}

/**
 * Purpose: record tiles as held at their detail, with no grace running (fetched or needed again).
 * Inputs: the database or a transaction, the import id, the tiles. Side effects: inserts or updates `geo.osm_tile`.
 */
export async function recordTiles(db: Database, importId: string, tiles: readonly AreaTile[]): Promise<void> {
  // A few thousand tiles at most (the area's data limit); written in slices to keep each statement small.
  for (let i = 0; i < tiles.length; i += 1000) {
    const slice = tiles.slice(i, i + 1000);
    await sql`
      INSERT INTO geo.osm_tile (import_id, x, y, detail, freed_at, envelope)
      VALUES ${sql.join(
        slice.map(
          (t) =>
            sql`(${importId}::uuid, ${t.x}, ${t.y}, ${t.detail}, NULL, ST_GeomFromText(${envelopeWkt(t)}, 4326))`,
        ),
      )}
      ON CONFLICT (import_id, x, y) DO UPDATE SET detail = EXCLUDED.detail, freed_at = NULL`.execute(db);
  }
}

/**
 * Purpose: apply what an area change does to the tiles an import holds, once the fetched tiles' rows are in:
 * fetched and kept tiles are held without grace, freed ones start theirs, dropped ones go, demoted ones are held at
 * main detail. Then the rows no held tile needs any more are removed (`removeUnheldRows`).
 * Inputs: the database, the import id, the change, the time. Output: the rows removed per table.
 */
export async function applyTileChange(
  db: Database,
  importId: string,
  change: TileChange,
  now: Date,
): Promise<Record<string, number>> {
  return db.transaction().execute(async (tx) => {
    await recordTiles(tx, importId, [...change.fetch, ...change.keep]);
    await recordTiles(
      tx,
      importId,
      change.demote.map((t) => ({ ...t, detail: "main" as const })),
    );
    const keys = (ts: readonly AreaTile[]) => ts.map((t) => tileKey(t));
    if (change.free.length)
      await sql`
        UPDATE geo.osm_tile SET freed_at = ${now}
        WHERE import_id = ${importId} AND freed_at IS NULL
          AND (x::text || '/' || y::text) = ANY(${keys(change.free)}::text[])`.execute(tx);
    if (change.drop.length)
      await sql`
        DELETE FROM geo.osm_tile
        WHERE import_id = ${importId} AND (x::text || '/' || y::text) = ANY(${keys(change.drop)}::text[])`.execute(
        tx,
      );
    return change.drop.length || change.demote.length ? removeUnheldRows(tx, importId) : {};
  });
}

/**
 * The rows a "Main roads and railways only" tile keeps, per table (as `MAIN_FILTERS` in osm-import.ts cuts them):
 * main roads, every railway, and the coastline. A table missing here keeps nothing at main detail.
 */
const MAIN_ROWS: Record<string, ReturnType<typeof sql>> = {
  osm_way_road: sql`r.highway IN ('motorway', 'motorway_link', 'trunk', 'trunk_link', 'primary', 'primary_link')`,
  osm_way_rail: sql`true`,
  osm_water: sql`r.class = 'coastline'`,
  osm_structure: sql`r.carries = 'rail'`,
};

/**
 * Purpose: remove an import's rows that no tile it holds needs: rows that touch no held tile, and rows beyond main
 * roads and railways that touch no tile held at full detail. A road or railway across tile edges stays while any
 * held tile touches it. An import with no tiles recorded is left as it is.
 * Inputs: the database or a transaction, the import id. Output: the rows removed per table (none listed: none).
 */
export async function removeUnheldRows(db: Database, importId: string): Promise<Record<string, number>> {
  const removed: Record<string, number> = {};
  // An import with no tiles recorded has not been asked for them yet (`heldTiles`): it keeps its rows.
  const { rows } = await sql<{ any: boolean }>`
    SELECT EXISTS (SELECT 1 FROM geo.osm_tile WHERE import_id = ${importId}) AS any`.execute(db);
  if (!rows[0]?.any) return removed;
  for (const table of Object.keys(OSM_TABLES)) {
    const main = MAIN_ROWS[table] ?? sql`false`;
    const res = await sql`
      DELETE FROM ${sql.table(`geo.${table}`)} r
      WHERE r.import_id = ${importId}
        AND NOT EXISTS (
          SELECT 1 FROM geo.osm_tile t
          WHERE t.import_id = ${importId} AND t.envelope && r.geom AND ST_Intersects(t.envelope, r.geom)
            AND (t.detail = 'full' OR (${main})))`.execute(db);
    const n = Number(res.numAffectedRows ?? 0);
    if (n) removed[table] = n;
  }
  return removed;
}
