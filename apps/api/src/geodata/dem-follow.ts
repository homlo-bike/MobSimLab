import { sql } from "kysely";
import polygonClipping, { type MultiPolygon, type Polygon } from "polygon-clipping";
import { cellName } from "../gateway/copernicus-dem.client";
import { type AreaPolygon, boxMeetsPolygons, polygonsBox } from "../projects/area-polygons";
import { FREED_GRACE_MS } from "./area-tiles";
import { cutTiles, tileBounds } from "./dem-tiles";
import type { DemImportHost } from "./dem-import";
import { writeTiles } from "./dem-import";
import type { ImportRun } from "./geodata.service";

/**
 * Heights that follow the project area (optional project area, phase 4.3): when the area of a project with a
 * Copernicus GLO-30 import changes, only the parts of the area no elevation tile covers yet are fetched, and a tile
 * the area no longer touches keeps its heights for 24 hours (`geo.dem_tile.freed_at`), then goes. The planner's own
 * elevation grid is not followed: it holds what the file held. Called with the service itself.
 */

/** What following the area did to the heights. */
export interface DemFollowOutcome {
  /** Tiles added, freed, kept again within their grace, and removed. */
  added: number;
  freed: number;
  kept: number;
  removed: number;
  /** When the next freed tile's grace ends, or null. */
  nextDropAt: Date | null;
}

type Box = [number, number, number, number];

/** Purpose: a box as a polygon-clipping polygon. */
function boxPolygon([w, s, e, n]: Box): Polygon {
  return [
    [
      [w, s],
      [e, s],
      [e, n],
      [w, n],
      [w, s],
    ],
  ];
}

/** Purpose: the box `[west, south, east, north]` round some rings. */
function ringsBox(rings: readonly (readonly (readonly number[])[])[]): Box {
  const b: Box = [Infinity, Infinity, -Infinity, -Infinity];
  for (const r of rings)
    for (const [x, y] of r) {
      b[0] = Math.min(b[0], x!);
      b[1] = Math.min(b[1], y!);
      b[2] = Math.max(b[2], x!);
      b[3] = Math.max(b[3], y!);
    }
  return b;
}

/** Purpose: record the import's elevation tile count, which `checkData` compares with the table. */
async function recordTileCount(host: DemImportHost, importId: string): Promise<void> {
  await sql`
    UPDATE geo.import SET stats = jsonb_set(coalesce(stats, '{}'::jsonb), '{tiles}',
      to_jsonb((SELECT count(*)::int FROM geo.dem_tile WHERE import_id = ${importId})))
    WHERE id = ${importId}`.execute(host.db);
}

/** Purpose: the parts of the area's polygons outside some boxes: what no tile covers yet. */
export function uncovered(polygons: readonly AreaPolygon[], boxes: readonly Box[]): MultiPolygon {
  if (!polygons.length) return [];
  const area = polygonClipping.union(...(polygons.map((p) => [p.ring]) as [Polygon, ...Polygon[]]));
  if (!boxes.length) return area;
  const held = polygonClipping.union(...(boxes.map(boxPolygon) as [Polygon, ...Polygon[]]));
  return polygonClipping.difference(area, held);
}

/**
 * Purpose: bring a project's current GLO-30 elevation import to the area's polygons: fetch heights for the parts no
 * tile covers, start the grace of tiles the area no longer touches, keep the ones it touches again, and remove the
 * ones past their grace. Inputs: the import, the project, the area's polygons, the time (tests). Output: what was
 * done. Side effects: downloads, writes and removes the import's tiles, records the area and the tile count on the
 * import. Throws when a cell cannot be read: the cells read before it keep their tiles, the area is not recorded,
 * and the next try fetches only what is still uncovered.
 */
export async function followHeights(
  host: DemImportHost,
  run: ImportRun,
  projectId: string,
  polygons: readonly AreaPolygon[],
  now = new Date(),
): Promise<DemFollowOutcome> {
  const { rows } = await sql<{
    id: string;
    w: number;
    s: number;
    e: number;
    n: number;
    freed_at: Date | null;
  }>`
    SELECT id::text AS id, ST_XMin(envelope) AS w, ST_YMin(envelope) AS s, ST_XMax(envelope) AS e,
      ST_YMax(envelope) AS n, freed_at
    FROM geo.dem_tile WHERE import_id = ${run.id}`.execute(host.db);
  const box = (r: (typeof rows)[number]): Box => [Number(r.w), Number(r.s), Number(r.e), Number(r.n)];
  const out: DemFollowOutcome = { added: 0, freed: 0, kept: 0, removed: 0, nextDropAt: null };
  const touching = rows.filter((r) => boxMeetsPolygons(box(r), polygons));
  const free = rows.filter((r) => !r.freed_at && !touching.includes(r));
  const keep = touching.filter((r) => r.freed_at);
  const expired = rows.filter(
    (r) => r.freed_at && !touching.includes(r) && now.getTime() - r.freed_at.getTime() >= FREED_GRACE_MS,
  );
  for (const r of rows)
    if (r.freed_at && !touching.includes(r) && !expired.includes(r)) {
      const end = new Date(r.freed_at.getTime() + FREED_GRACE_MS);
      if (!out.nextDropAt || end < out.nextDropAt) out.nextDropAt = end;
    }
  if (free.length) {
    const end = new Date(now.getTime() + FREED_GRACE_MS);
    if (!out.nextDropAt || end < out.nextDropAt) out.nextDropAt = end;
  }

  // The parts of the area no tile covers (freed tiles within their grace still cover theirs). Only tiles that meet
  // the area's box can cover any of it, so only those are joined.
  const areaBox = polygonsBox(polygons);
  const near = (b: Box) =>
    !!areaBox && b[0] <= areaBox[2] && b[2] >= areaBox[0] && b[1] <= areaBox[3] && b[3] >= areaBox[1];
  const missing = uncovered(
    polygons,
    rows
      .filter((r) => !expired.includes(r))
      .map(box)
      .filter(near),
  );
  // Slivers thinner than two pixels along tile edges are rounding, not area without heights. A part keeps its
  // holes: the area grown on all sides leaves the tiles already held as a hole, and those are not fetched again.
  const sliver = 2 / 3600;
  const wide = (rings: Polygon | MultiPolygon[number]) => {
    const b = ringsBox(rings);
    return b[2] - b[0] > sliver && b[3] - b[1] > sliver;
  };
  const parts = missing.filter(wide);
  try {
    if (parts.length) {
      const [w, s, e, n] = ringsBox(parts.flat());
      for (let lat = Math.floor(s); lat <= Math.floor(n - 1e-12); lat++)
        for (let lon = Math.floor(w); lon <= Math.floor(e - 1e-12); lon++) {
          // The parts within this 1° cell, and the window round them alone.
          const inCell = polygonClipping
            .intersection(parts, boxPolygon([lon, lat, lon + 1, lat + 1]))
            .filter(wide);
          if (!inCell.length) continue;
          // GLO-30 only, no fallback: the import keeps one source. A cell GLO-30 cannot read now fails the
          // follow; the next one tries again. A cell it has no file for (open sea) has no heights.
          const win = await host.dem.window(cellName(lon + 0.5, lat + 0.5), ringsBox(inCell.flat()));
          if (!win) continue;
          // A tile is kept when it covers some of the parts, holes included: one wholly inside a hole is held.
          const cut = cutTiles(win).filter(
            (t) => polygonClipping.intersection(inCell, boxPolygon(tileBounds(t))).filter(wide).length > 0,
          );
          await writeTiles(host, run.id, projectId, 0, cut);
          out.added += cut.length;
        }
    }
  } finally {
    // The tile count `checkData` compares with the table follows what was written, also when a later cell failed.
    if (out.added) await recordTileCount(host, run.id);
  }
  const ids = (rs: typeof rows) => rs.map((r) => r.id);
  if (free.length)
    await sql`UPDATE geo.dem_tile SET freed_at = ${now} WHERE id = ANY(${ids(free)}::bigint[])`.execute(
      host.db,
    );
  if (keep.length)
    await sql`UPDATE geo.dem_tile SET freed_at = NULL WHERE id = ANY(${ids(keep)}::bigint[])`.execute(
      host.db,
    );
  if (expired.length)
    await sql`DELETE FROM geo.dem_tile WHERE id = ANY(${ids(expired)}::bigint[])`.execute(host.db);
  Object.assign(out, { freed: free.length, kept: keep.length, removed: expired.length });
  // The polygons the import now holds, their box, and the tile count.
  await sql`
    UPDATE geo.import SET options = jsonb_set(options, '{area}', ${JSON.stringify(polygons)}::jsonb)
      ${areaBox ? sql`, bbox = ${sql.raw(`ARRAY[${areaBox.map(Number).join(",")}]::double precision[]`)}` : sql``}
    WHERE id = ${run.id}`.execute(host.db);
  await recordTileCount(host, run.id);
  if (out.added || out.removed) host.changed(projectId);
  return out;
}
