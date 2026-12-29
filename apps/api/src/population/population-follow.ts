import { sql } from "kysely";
import polygonClipping, { type MultiPolygon, type Polygon } from "polygon-clipping";
import type { Database } from "../db/database";
import { CELL_DEG, type emptyGrid } from "../gateway/worldpop.client";
import { FREED_GRACE_MS } from "../geodata/area-tiles";
import { giveWay } from "../give-way";
import { AreaIndex, type AreaPolygon, polygonsBox } from "../projects/area-polygons";
import { CellCollector } from "./coarsen";

/**
 * Population that follows the project area (optional project area, phase 4.3): when the area of a project with a
 * WorldPop layer downloaded for its area changes, only the cells of the part the layer does not hold yet are read
 * and added; the cells of a part the area frees are kept for 24 hours, so an undo reads nothing again, and then
 * removed. Layers the planner imported or uploaded stay as they are.
 */

/** A polygon a layer holds, as `options.polygons` keeps it. */
export interface HeldPolygon {
  ring: [number, number][];
  detail: AreaPolygon["detail"];
  /** When the area stopped holding this polygon (ISO time); absent while the area holds it. */
  freedAt?: string;
}

/** What following the area did to the layer. */
export interface PopulationFollowOutcome {
  /** Cells added and removed. */
  added: number;
  removed: number;
  /** When the freed part's 24 hours end, or null. */
  nextDropAt: Date | null;
}

/** What the follow needs of the layers service. */
export interface PopulationFollowHost {
  db: Database;
  /** The WorldPop grid of a box for the layer's year, or null when WorldPop has none there. */
  grid(
    projectId: string,
    bbox: [number, number, number, number],
    year: number,
  ): Promise<ReturnType<typeof emptyGrid> | null>;
  maxFeatures: number;
  tooMany(): Error;
}

/** The layer as the follow reads it. */
export interface FollowedLayer {
  id: string;
  projectId: string;
  year: number;
  held: HeldPolygon[];
}

/** Purpose: polygons as one polygon-clipping shape; empty without any. */
function joined(rings: readonly { ring: readonly (readonly number[])[] }[]): MultiPolygon {
  if (!rings.length) return [];
  return polygonClipping.union(...(rings.map((p) => [p.ring]) as [Polygon, ...Polygon[]]));
}

/** Purpose: the box `[west, south, east, north]` round a shape. */
function ringsBox(shape: MultiPolygon): [number, number, number, number] {
  const b: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const p of shape)
    for (const [x, y] of p[0]!) {
      b[0] = Math.min(b[0], x);
      b[1] = Math.min(b[1], y);
      b[2] = Math.max(b[2], x);
      b[3] = Math.max(b[3], y);
    }
  return b;
}

/** Purpose: the polygons of a shape, holes included, as the area index takes them (a hole is left out of its part). */
function shapeIndex(shape: MultiPolygon): { contains(x: number, y: number): boolean } {
  const outer = new AreaIndex(
    shape.map((p, i) => ({ id: `a${i}`, name: "part", detail: "full", ring: p[0]! as [number, number][] })),
  );
  const holes = shape.flatMap((p, i) =>
    p.slice(1).map((h, k) => ({
      id: `a${i}h${k}`,
      name: "hole",
      detail: "full" as const,
      ring: h as [number, number][],
    })),
  );
  const inHole = holes.length ? new AreaIndex(holes) : null;
  return { contains: (x, y) => outer.contains(x, y) && !inHole?.contains(x, y) };
}

/**
 * Purpose: bring an area WorldPop layer to the area's polygons. Reads WorldPop only for the part the layer does not
 * hold, adds its cells (summed to about 1 km in "Main roads and railways only" polygons, as an import does), starts
 * the 24 hours of each polygon the area no longer has and, once they are over, removes the cells outside every
 * polygon still held. Output: what was done.
 * Side effects: writes and removes the layer's cells, updates its totals, coverage and held polygons, all in one
 * transaction under the layer's row lock; a follow that finds the layer changed since it read it writes nothing.
 * Throws when WorldPop cannot give the grid: nothing is changed then, and the next follow tries again.
 */
export async function followPopulation(
  host: PopulationFollowHost,
  layer: FollowedLayer,
  polygons: readonly AreaPolygon[],
  now = new Date(),
): Promise<PopulationFollowOutcome> {
  const out: PopulationFollowOutcome = { added: 0, removed: 0, nextDropAt: null };
  const area = joined(polygons);
  const held = joined(layer.held);
  // Every part, however thin: a cell whose centre lies in it is read; a strip holding no centre reads nothing.
  const added = area.length && held.length ? polygonClipping.difference(area, held) : area;

  // Read before writing anything: WorldPop can take minutes, and nothing is held open meanwhile.
  let kept: ReturnType<CellCollector["cells"]> | null = null;
  if (added.length) {
    const box = ringsBox(added);
    const grid = await host.grid(layer.projectId, box, layer.year);
    // A part WorldPop gives nothing for is not recorded as held, so the next follow asks again.
    if (!grid) throw new Error("WorldPop gave no population grid for the part the project area added");
    const inAdded = shapeIndex(added);
    const cells = new CellCollector(polygons, host.maxFeatures, () => host.tooMany());
    const pause = giveWay();
    for (let j = 0; j < grid.ny; j++) {
      for (let i = 0; i < grid.nx; i++) {
        const v = grid.people[j * grid.nx + i]!;
        if (!(v > 0)) continue;
        if (!inAdded.contains(grid.x0 + (i + 0.5) * CELL_DEG, grid.y0 + (j + 0.5) * CELL_DEG)) continue;
        const x = grid.x0 + i * CELL_DEG;
        const y = grid.y0 + j * CELL_DEG;
        cells.add(x, y, x + CELL_DEG, y + CELL_DEG, v);
      }
      await pause();
    }
    kept = cells.cells();
  }

  // A polygon the layer holds that the area no longer has keeps its cells for 24 hours from when it was freed.
  const current: HeldPolygon[] = polygons.map((p) => ({
    ring: p.ring.map(([x, y]) => [x, y] as [number, number]),
    detail: p.detail,
  }));
  const same = (a: HeldPolygon, b: HeldPolygon) => JSON.stringify(a.ring) === JSON.stringify(b.ring);
  const others = layer.held
    .filter((h) => !current.some((c) => same(c, h)))
    .map((h) => ({ ...h, freedAt: h.freedAt ?? now.toISOString() }));
  const ends = (h: HeldPolygon) => new Date(h.freedAt!).getTime() + FREED_GRACE_MS;
  const expired = others.filter((h) => ends(h) <= now.getTime());
  const still = others.filter((h) => ends(h) > now.getTime());
  const nowHeld = [...current, ...still];
  const box = polygonsBox(
    nowHeld.map((p, i) => ({ id: `a${i}`, name: "held", detail: p.detail, ring: p.ring })),
  );

  // The cells, the totals and the polygons held change together, under the layer's row lock: a follow that read
  // the layer before another one changed it writes nothing (the cells would be added twice), and a failure part way
  // leaves the layer as it was.
  const applied = await host.db.transaction().execute(async (tx) => {
    const { rows } = await sql<{ polygons: unknown; status: string }>`
      SELECT options -> 'polygons' AS polygons, status FROM geo.population_layer WHERE id = ${layer.id}
      FOR UPDATE`.execute(tx);
    if (rows[0]?.status !== "ready" || JSON.stringify(rows[0].polygons ?? []) !== JSON.stringify(layer.held))
      return false;
    if (kept?.p.length) {
      const { rows: n } = await sql<{ next: number }>`
        SELECT coalesce(max(n) + 1, 0)::int AS next FROM geo.population_feature WHERE layer_id = ${layer.id}`.execute(
        tx,
      );
      const first = n[0]?.next ?? 0;
      for (let k = 0; k < kept.p.length; k += 5000) {
        const sl = <T>(a: T[]) => a.slice(k, k + 5000);
        await sql`
          INSERT INTO geo.population_feature (layer_id, n, people, geom)
          SELECT ${layer.id}, ${first + k} + t.i, t.p, ST_MakeEnvelope(t.w, t.s, t.e, t.n, 4326)
          FROM unnest(${sl(kept.w)}::float8[], ${sl(kept.s)}::float8[], ${sl(kept.e)}::float8[],
            ${sl(kept.n)}::float8[], ${sl(kept.p)}::float8[]) WITH ORDINALITY AS t(w, s, e, n, p, i)`.execute(
          tx,
        );
      }
      out.added = kept.p.length;
    }
    if (expired.length) {
      // The cells outside every polygon still held go.
      const r = await sql`
        DELETE FROM geo.population_feature f WHERE f.layer_id = ${layer.id}
          AND NOT ST_Intersects(ST_PointOnSurface(f.geom), ST_SetSRID(ST_GeomFromGeoJSON(${JSON.stringify({
            type: "MultiPolygon",
            coordinates: joined(nowHeld),
          })}), 4326))`.execute(tx);
      out.removed = Number(r.numAffectedRows ?? 0);
    }
    await sql`
      UPDATE geo.population_layer l SET
        updated_at = now(),
        people_total = coalesce(t.total, 0), feature_count = coalesce(t.count, 0),
        coverage = ${box ? sql`ST_MakeEnvelope(${box[0]}, ${box[1]}, ${box[2]}, ${box[3]}, 4326)` : sql`l.coverage`},
        options = l.options || ${JSON.stringify({ polygons: nowHeld, ...(box ? { bbox: box } : {}), area: polygons })}::jsonb
      FROM (SELECT sum(people) AS total, count(*)::int AS count
            FROM geo.population_feature WHERE layer_id = ${layer.id}) t
      WHERE l.id = ${layer.id}`.execute(tx);
    return true;
  });
  if (!applied) return { added: 0, removed: 0, nextDropAt: null };
  for (const h of still) {
    const end = new Date(ends(h));
    if (!out.nextDropAt || end < out.nextDropAt) out.nextDropAt = end;
  }
  return out;
}
