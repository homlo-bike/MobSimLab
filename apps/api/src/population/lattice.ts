import { sql } from "kysely";
import type { Database } from "../db/database";
import type { Bbox } from "../projects/project-area";
import { MAX_SPREAD_M, ringAreaM2 } from "./uploads";

/**
 * Population layers on a regular longitude and latitude lattice, for the readers that expect a grid (the
 * noise map, the walk analysis, the benefit tables) and for the difference layer. A lattice of cell size `d`
 * degrees is anchored at 180° W, 90° S, so lattices of the same size line up; at 3 arc seconds it is
 * WorldPop's lattice.
 *
 * A feature's people go to the lattice cells whose centre lies inside it, in equal shares; a feature smaller
 * than a cell, or one no centre falls into, gives all its people to the cell that holds a point inside it
 * (PostGIS `ST_PointOnSurface`). People of a feature that reaches outside the lattice are shared over all its
 * cells, inside and out, so a box never counts more than its share.
 */

/** People per cell over an area, rows from the south. */
export interface Lattice {
  /** Longitude of the west edge, latitude of the south edge, degrees. */
  x0: number;
  y0: number;
  /** Cell size, degrees. */
  dx: number;
  dy: number;
  nx: number;
  ny: number;
  /** People per cell, row by row from the south-west (longitude fastest). */
  people: Float64Array;
}

/** Most cells a lattice may have (about 2,000 × 2,000). */
export const MAX_LATTICE_CELLS = 4_000_000;
/** Most lattice cells checked for one feature before its share is estimated from its area instead. */
const MAX_CANDIDATES = 2_000_000;

/** Purpose: the empty lattice of cell size `d` degrees covering a box. Throws RangeError when it is too large. */
export function latticeOver(b: Bbox, d: number): Lattice {
  const c0 = Math.floor((b[0] + 180) / d + 1e-6);
  const c1 = Math.ceil((b[2] + 180) / d - 1e-6);
  const r0 = Math.floor((b[1] + 90) / d + 1e-6);
  const r1 = Math.ceil((b[3] + 90) / d - 1e-6);
  const nx = Math.max(1, c1 - c0);
  const ny = Math.max(1, r1 - r0);
  if (nx * ny > MAX_LATTICE_CELLS)
    throw new RangeError(
      `The area has more than ${MAX_LATTICE_CELLS.toLocaleString("en")} cells; use larger cells`,
    );
  return { x0: -180 + c0 * d, y0: -90 + r0 * d, dx: d, dy: d, nx, ny, people: new Float64Array(nx * ny) };
}

type Ring = [number, number][];
/** A feature's geometry as stored (GeoJSON), or null when only its inside point matters. */
export type StoredGeometry =
  | { type: "Polygon"; coordinates: Ring[] }
  | { type: "MultiPolygon"; coordinates: Ring[][] }
  | { type: "Point"; coordinates: [number, number] }
  | { type: string; coordinates: unknown };

/** Purpose: whether a point lies inside a polygon (rings: outer and holes; even-odd). */
export function inPolygon(x: number, y: number, rings: Ring[]): boolean {
  let inside = false;
  for (const ring of rings)
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i]!;
      const [xj, yj] = ring[j]!;
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
  return inside;
}

/**
 * Purpose: add one feature's people to a lattice.
 * Inputs: the lattice, a point inside the feature, its geometry (null for points and for features no larger
 * than a cell) and its people.
 */
export function addFeature(
  l: Lattice,
  px: number,
  py: number,
  geom: StoredGeometry | null,
  people: number,
): void {
  if (!(people > 0)) return;
  const cellOf = (x: number, y: number): number => {
    const i = Math.floor((x - l.x0) / l.dx);
    const j = Math.floor((y - l.y0) / l.dy);
    return i >= 0 && i < l.nx && j >= 0 && j < l.ny ? j * l.nx + i : -1;
  };
  const polys: Ring[][] =
    geom?.type === "Polygon"
      ? [geom.coordinates as Ring[]]
      : geom?.type === "MultiPolygon"
        ? (geom.coordinates as Ring[][])
        : [];
  if (!polys.length) {
    const k = cellOf(px, py);
    if (k >= 0) l.people[k] = l.people[k]! + people;
    return;
  }
  // Cells of the global lattice whose centres may lie in the feature.
  let [w, s, e, n] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const poly of polys)
    for (const [x, y] of poly[0] ?? []) {
      w = Math.min(w, x);
      s = Math.min(s, y);
      e = Math.max(e, x);
      n = Math.max(n, y);
    }
  const gi0 = Math.floor((w - l.x0) / l.dx - 0.5) + 1;
  const gi1 = Math.ceil((e - l.x0) / l.dx - 0.5) - 1;
  const gj0 = Math.floor((s - l.y0) / l.dy - 0.5) + 1;
  const gj1 = Math.ceil((n - l.y0) / l.dy - 0.5) - 1;
  const candidates = Math.max(0, gi1 - gi0 + 1) * Math.max(0, gj1 - gj0 + 1);
  const inside = (i: number, j: number) => {
    const x = l.x0 + (i + 0.5) * l.dx;
    const y = l.y0 + (j + 0.5) * l.dy;
    return polys.some((p) => inPolygon(x, y, p));
  };
  if (candidates > MAX_CANDIDATES) {
    // A very large feature: its cells inside the lattice share its people by area.
    const m = (s + n) / 2;
    const cellM2 = ringAreaM2([
      [0, m],
      [l.dx, m],
      [l.dx, m + l.dy],
      [0, m + l.dy],
    ]);
    const areaM2 = polys.reduce(
      (a, p) => a + ringAreaM2(p[0]!) - p.slice(1).reduce((h, r) => h + ringAreaM2(r), 0),
      0,
    );
    const total = Math.max(1, areaM2 / cellM2);
    for (let j = Math.max(0, gj0); j <= Math.min(l.ny - 1, gj1); j++)
      for (let i = Math.max(0, gi0); i <= Math.min(l.nx - 1, gi1); i++)
        if (inside(i, j)) l.people[j * l.nx + i] = l.people[j * l.nx + i]! + people / total;
    return;
  }
  const hits: number[] = [];
  let total = 0;
  for (let j = gj0; j <= gj1; j++)
    for (let i = gi0; i <= gi1; i++)
      if (inside(i, j)) {
        total++;
        if (i >= 0 && i < l.nx && j >= 0 && j < l.ny) hits.push(j * l.nx + i);
      }
  if (!total) {
    const k = cellOf(px, py);
    if (k >= 0) l.people[k] = l.people[k]! + people;
    return;
  }
  for (const k of hits) l.people[k] = l.people[k]! + people / total;
}

/** Metres per degree of latitude (and of longitude at the equator). */
const M_PER_DEG = 111_320;

/**
 * Purpose: add a point's people to the lattice cells whose centre lies within `radiusM` of it (bug O89): in
 * proportion to the building area of each cell where any of them has buildings, evenly otherwise. Cells outside
 * the lattice take their share too, so a box never counts more than its share. A radius smaller than a cell gives
 * the cell holding the point.
 * Inputs: the lattice, the point, its radius and people, and building area per cell ("i,j" of the lattice,
 * cells outside it included).
 */
export function spreadPoint(
  l: Lattice,
  px: number,
  py: number,
  radiusM: number,
  people: number,
  buildings: ReadonlyMap<string, number>,
): void {
  if (!(people > 0)) return;
  const mx = M_PER_DEG * Math.max(0.01, Math.cos((py * Math.PI) / 180));
  const ci = Math.floor((px - l.x0) / l.dx);
  const cj = Math.floor((py - l.y0) / l.dy);
  const ri = Math.ceil(radiusM / (mx * l.dx));
  const rj = Math.ceil(radiusM / (M_PER_DEG * l.dy));
  const cells: [number, number, number][] = [];
  let built = 0;
  for (let j = cj - rj; j <= cj + rj; j++)
    for (let i = ci - ri; i <= ci + ri; i++) {
      const dx = (l.x0 + (i + 0.5) * l.dx - px) * mx;
      const dy = (l.y0 + (j + 0.5) * l.dy - py) * M_PER_DEG;
      if (dx * dx + dy * dy > radiusM * radiusM) continue;
      const b = buildings.get(`${i},${j}`) ?? 0;
      built += b;
      cells.push([i, j, b]);
    }
  if (!cells.length) cells.push([ci, cj, 0]);
  const total = built > 0 ? built : cells.length;
  for (const [i, j, b] of cells) {
    if (i < 0 || i >= l.nx || j < 0 || j >= l.ny) continue;
    const share = built > 0 ? b : 1;
    if (share > 0) l.people[j * l.nx + i] = l.people[j * l.nx + i]! + (people * share) / total;
  }
}

/**
 * Purpose: building area per lattice cell ("i,j", cells outside the lattice included) within a box, from the
 * project's current OpenStreetMap import; empty without one. Side effects: reads the buildings.
 */
async function buildingAreas(
  db: Database,
  layerId: string,
  l: Lattice,
  b: Bbox,
): Promise<Map<string, number>> {
  const { rows } = await sql<{ i: number; j: number; a: number }>`
    WITH imp AS (
      SELECT i.id FROM geo.import i
      JOIN geo.population_layer pl ON pl.project_id = i.project_id AND pl.id = ${layerId}
      WHERE i.kind = 'osm' AND i.status = 'done'
      ORDER BY i.finished_at DESC LIMIT 1)
    SELECT floor((ST_X(c) - ${l.x0}) / ${l.dx})::int AS i, floor((ST_Y(c) - ${l.y0}) / ${l.dy})::int AS j,
      sum(ST_Area(bd.geom::geography)) AS a
    FROM geo.osm_building bd
    CROSS JOIN LATERAL (SELECT ST_PointOnSurface(bd.geom) AS c) p
    WHERE bd.import_id = (SELECT id FROM imp)
      AND bd.geom && ST_MakeEnvelope(${b[0]}, ${b[1]}, ${b[2]}, ${b[3]}, 4326)
      AND GeometryType(bd.geom) IN ('POLYGON', 'MULTIPOLYGON')
    GROUP BY 1, 2`.execute(db);
  return new Map(rows.map((r) => [`${r.i},${r.j}`, Number(r.a)]));
}

/**
 * Purpose: a stored population layer on a lattice of cell size `d` degrees over a box. A point with a spread
 * radius spreads its people over the cells round it (`spreadPoint`), also when it lies outside the box but
 * its circle reaches in.
 * Side effects: reads the layer's features that touch the box, and buildings round spread points.
 */
export async function layerLattice(db: Database, layerId: string, b: Bbox, d: number): Promise<Lattice> {
  const l = latticeOver(b, d);
  const [ew, es, ee, en] = [l.x0, l.y0, l.x0 + l.nx * d, l.y0 + l.ny * d];
  const env = sql`ST_MakeEnvelope(${ew}, ${es}, ${ee}, ${en}, 4326)`;
  // Points this far outside may still spread people into the box.
  const cos = Math.max(0.05, Math.cos((Math.min(89, Math.max(Math.abs(es), Math.abs(en))) * Math.PI) / 180));
  const [my, mx] = [MAX_SPREAD_M / M_PER_DEG, MAX_SPREAD_M / (M_PER_DEG * cos)];
  const wide = sql`ST_MakeEnvelope(${ew - mx}, ${es - my}, ${ee + mx}, ${en + my}, 4326)`;
  const tol = d * 1.0001;
  const { rows } = await sql<{ people: number; x: number; y: number; g: string | null; r: number | null }>`
    SELECT f.people, ST_X(p.c) AS x, ST_Y(p.c) AS y, f.spread_m AS r,
      CASE WHEN GeometryType(f.geom) = 'POINT'
             OR (ST_XMax(f.geom) - ST_XMin(f.geom) <= ${tol} AND ST_YMax(f.geom) - ST_YMin(f.geom) <= ${tol})
           THEN NULL ELSE ST_AsGeoJSON(f.geom, 9) END AS g
    FROM geo.population_feature f
    CROSS JOIN LATERAL (SELECT ST_PointOnSurface(f.geom) AS c) p
    WHERE f.layer_id = ${layerId}
      AND (f.geom && ${env} OR (f.spread_m > 0 AND GeometryType(f.geom) = 'POINT' AND f.geom && ${wide}))`.execute(
    db,
  );
  const spread = rows.filter((r) => !r.g && Number(r.r) > 0);
  let buildings = new Map<string, number>();
  if (spread.length) {
    let [w, s, e, n] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const r of spread) {
      const ry = Number(r.r) / M_PER_DEG;
      const rx = Number(r.r) / (M_PER_DEG * Math.max(0.01, Math.cos((Number(r.y) * Math.PI) / 180)));
      w = Math.min(w, Number(r.x) - rx);
      e = Math.max(e, Number(r.x) + rx);
      s = Math.min(s, Number(r.y) - ry);
      n = Math.max(n, Number(r.y) + ry);
    }
    buildings = await buildingAreas(db, layerId, l, [w, s, e, n]);
  }
  for (const r of rows) {
    if (!r.g && Number(r.r) > 0)
      spreadPoint(l, Number(r.x), Number(r.y), Number(r.r), Number(r.people), buildings);
    else
      addFeature(
        l,
        Number(r.x),
        Number(r.y),
        r.g ? (JSON.parse(r.g) as StoredGeometry) : null,
        Number(r.people),
      );
  }
  return l;
}
