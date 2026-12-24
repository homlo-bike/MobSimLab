import { inPolygon } from "./lattice";

/**
 * People outside a project's primary population layer. A layer covers only part of the world: an import holds
 * the polygons of the project area it was made for, an uploaded file the box round its features. The readers
 * (demand zones, benefit tables, noise map, walk analysis) ask for boxes that can reach past it, such as the
 * demand model's 2 km round the lines; there the layer has nobody, so those people come from the live grid
 * instead of counting as none.
 */

type LonLat = [number, number];
type Bbox = [number, number, number, number];

/** People per cell on a regular grid, rows from the south (a layer's lattice or a live grid). */
export interface CellGrid {
  x0: number;
  y0: number;
  dx: number;
  dy: number;
  nx: number;
  ny: number;
  people: ArrayLike<number>;
}

/** Whether a point lies in what a layer covers. */
export type Holds = (lon: number, lat: number) => boolean;

/**
 * Purpose: what a layer covers. Inputs: the polygons its import recorded (`options.polygons`, rings of
 * `[lon, lat]`) and its coverage box. Output: the polygons when there are any, else the box; null when the layer
 * records neither (a layer of points or lines), which then stands for every place, as before.
 */
export function layerCoverage(polygons: unknown, box: Bbox | null): Holds | null {
  const rings = (Array.isArray(polygons) ? polygons : [])
    .map((p) => (p as { ring?: unknown }).ring)
    .filter((r): r is LonLat[] => Array.isArray(r) && r.length >= 4)
    .map((ring) => {
      const xs = ring.map((p) => p[0]);
      const ys = ring.map((p) => p[1]);
      return { ring, box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] as Bbox };
    });
  if (rings.length)
    return (x, y) =>
      rings.some(
        (r) => x >= r.box[0] && x <= r.box[2] && y >= r.box[1] && y <= r.box[3] && inPolygon(x, y, [r.ring]),
      );
  if (box) return (x, y) => x >= box[0] && x <= box[2] && y >= box[1] && y <= box[3];
  return null;
}

/**
 * Purpose: the cells of a layer's grid that the layer does not cover: the centre lies outside its coverage and
 * the layer put nobody there (people a layer spreads past its edge are its own and stay).
 * Output: the cells' indices, row by row from the south-west.
 */
export function cellsOutside(grid: CellGrid, holds: Holds): number[] {
  const out: number[] = [];
  for (let j = 0; j < grid.ny; j++)
    for (let i = 0; i < grid.nx; i++) {
      const k = j * grid.nx + i;
      if ((grid.people[k] ?? 0) > 0) continue;
      if (!holds(grid.x0 + (i + 0.5) * grid.dx, grid.y0 + (j + 0.5) * grid.dy)) out.push(k);
    }
  return out;
}

/**
 * Purpose: put the live grid's people into the given cells of a layer's grid. Each cell takes the live cell
 * that holds its centre, scaled by the two cells' sizes (the same lattice gives the value as it is).
 * Inputs: the layer's grid (changed in place), the cells to fill, the live grid.
 * Output: the people added.
 */
export function fillCells(
  grid: CellGrid & { people: number[] | Float64Array },
  cells: number[],
  live: CellGrid,
): number {
  const scale = (grid.dx * grid.dy) / (live.dx * live.dy);
  let added = 0;
  for (const k of cells) {
    const i = k % grid.nx;
    const j = Math.floor(k / grid.nx);
    const li = Math.floor((grid.x0 + (i + 0.5) * grid.dx - live.x0) / live.dx);
    const lj = Math.floor((grid.y0 + (j + 0.5) * grid.dy - live.y0) / live.dy);
    if (li < 0 || lj < 0 || li >= live.nx || lj >= live.ny) continue;
    const v = (live.people[lj * live.nx + li] ?? 0) * scale;
    if (!(v > 0)) continue;
    grid.people[k] = v;
    added += v;
  }
  return added;
}
