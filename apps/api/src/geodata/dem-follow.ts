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
 * done. Side effects: downloads, writes and removes the import's tiles, records the area on the import. Throws when
 * a cell cannot be read: nothing is added then, and the next try fetches it again.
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

  // The parts of the area no tile covers (freed tiles within their grace still cover theirs).
  const missing = uncovered(polygons, rows.filter((r) => !expired.includes(r)).map(box));
  // Slivers thinner than two pixels along tile edges are rounding, not area without heights.
  const sliver = 2 / 3600;
  const parts: AreaPolygon[] = missing
    .filter((p) => {
      const xs = p[0]!.map((c) => c[0]);
      const ys = p[0]!.map((c) => c[1]);
      return Math.max(...xs) - Math.min(...xs) > sliver && Math.max(...ys) - Math.min(...ys) > sliver;
    })
    .map((p, i) => ({
      id: `u${i}`,
      name: "Uncovered",
      detail: "full",
      ring: p[0]!.map(([x, y]) => [x, y] as [number, number]),
    }));
  if (parts.length) {
    const [w, s, e, n] = polygonsBox(parts)!;
    for (let lat = Math.floor(s); lat <= Math.floor(n - 1e-12); lat++)
      for (let lon = Math.floor(w); lon <= Math.floor(e - 1e-12); lon++) {
        const cell: Box = [lon, lat, lon + 1, lat + 1];
        if (!boxMeetsPolygons(cell, parts)) continue;
        const inCell: Box = [Math.max(w, lon), Math.max(s, lat), Math.min(e, lon + 1), Math.min(n, lat + 1)];
        // GLO-30 only, no fallback: the import keeps one source. A cell GLO-30 cannot read now fails the follow;
        // the next one tries again. A cell it has no file for (open sea) has no heights.
        const win = await host.dem.window(cellName(lon + 0.5, lat + 0.5), inCell);
        if (!win) continue;
        const cut = cutTiles(win).filter((t) => boxMeetsPolygons(tileBounds(t), parts));
        await writeTiles(host, run.id, projectId, 0, cut);
        out.added += cut.length;
      }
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
  const area = polygonsBox(polygons);
  // The tile count `checkData` compares with the table, the polygons the import now holds, and their box.
  await sql`
    UPDATE geo.import SET
      options = jsonb_set(options, '{area}', ${JSON.stringify(polygons)}::jsonb),
      stats = jsonb_set(coalesce(stats, '{}'::jsonb), '{tiles}',
        to_jsonb((SELECT count(*)::int FROM geo.dem_tile WHERE import_id = ${run.id})))
      ${area ? sql`, bbox = ${sql.raw(`ARRAY[${area.map(Number).join(",")}]::double precision[]`)}` : sql``}
    WHERE id = ${run.id}`.execute(host.db);
  if (out.added || out.removed) host.changed(projectId);
  return out;
}
