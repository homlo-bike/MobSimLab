/**
 * Transfer walk as a design rule of the Checks panel: where two of the project's lines cross, riders change between
 * them at the nearest pair of their stops. When that pair is further apart than the longest transfer walk
 * (`analysis.transfer_walk_max_m`), riders changing lines walk far, or the lines miss each other.
 */
import type { Network } from "../railways/types";
import type { StreetLinesDoc } from "../street-lines/saved";
import type { LonLat } from "./types";

/** One pair of crossing lines whose nearest stops are further apart than the longest transfer walk. */
export interface TransferFinding {
  a: string;
  b: string;
  /** The nearest stop of line `a` to line `b`, and that stop of `b`. */
  from: string;
  to: string;
  /** Straight distance between the two stops, m. */
  distanceM: number;
  limitM: number;
}

type XY = [number, number];

interface Route {
  name: string;
  /** Stops, local metres, with their names. */
  stops: { at: XY; name: string }[];
  /** The route as polylines, local metres. */
  paths: XY[][];
}

/** Purpose: a projection of lon/lat to local metres around a reference point, good to a few metres in a city. */
function projector(ref: LonLat): (p: LonLat) => XY {
  const kx = 111_320 * Math.cos((ref[1] * Math.PI) / 180);
  return (p) => [(p[0] - ref[0]) * kx, (p[1] - ref[1]) * 110_540];
}

/** Purpose: whether segments p1-p2 and q1-q2 cross or touch. */
function segmentsMeet(p1: XY, p2: XY, q1: XY, q2: XY): boolean {
  const o = (a: XY, b: XY, c: XY) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const d1 = o(q1, q2, p1);
  const d2 = o(q1, q2, p2);
  const d3 = o(p1, p2, q1);
  const d4 = o(p1, p2, q2);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return true;
  const on = (a: XY, b: XY, c: XY) =>
    Math.min(a[0], b[0]) <= c[0] &&
    c[0] <= Math.max(a[0], b[0]) &&
    Math.min(a[1], b[1]) <= c[1] &&
    c[1] <= Math.max(a[1], b[1]);
  return (
    (d1 === 0 && on(q1, q2, p1)) ||
    (d2 === 0 && on(q1, q2, p2)) ||
    (d3 === 0 && on(p1, p2, q1)) ||
    (d4 === 0 && on(p1, p2, q2))
  );
}

const CELL_M = 250;

/**
 * Purpose: the grid cells a segment passes through (those of the bounding boxes of its pieces of at most a cell's
 * length). The bounding box of the whole segment was millions of cells for a railway line drawn straight between
 * stations hundreds of km apart, and the check held the page for every edit of the Syria railway (17 Dec).
 */
function cells(a: XY, b: XY): string[] {
  const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / CELL_M));
  const out = new Set<string>();
  for (let i = 0; i < n; i++) {
    const p: XY = [a[0] + ((b[0] - a[0]) * i) / n, a[1] + ((b[1] - a[1]) * i) / n];
    const q: XY = [a[0] + ((b[0] - a[0]) * (i + 1)) / n, a[1] + ((b[1] - a[1]) * (i + 1)) / n];
    const [x0, x1] = [Math.floor(Math.min(p[0], q[0]) / CELL_M), Math.floor(Math.max(p[0], q[0]) / CELL_M)];
    const [y0, y1] = [Math.floor(Math.min(p[1], q[1]) / CELL_M), Math.floor(Math.max(p[1], q[1]) / CELL_M)];
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) out.add(`${x}:${y}`);
  }
  return [...out];
}

/** Purpose: whether two routes cross anywhere (segments looked up on a grid, so long lines stay quick). */
function routesCross(r: Route, s: Route): boolean {
  const grid = new Map<string, [XY, XY][]>();
  for (const path of r.paths)
    for (let k = 1; k < path.length; k++) {
      const seg: [XY, XY] = [path[k - 1]!, path[k]!];
      for (const c of cells(...seg)) {
        const list = grid.get(c);
        if (list) list.push(seg);
        else grid.set(c, [seg]);
      }
    }
  for (const path of s.paths)
    for (let k = 1; k < path.length; k++) {
      const [q1, q2] = [path[k - 1]!, path[k]!];
      for (const c of cells(q1, q2))
        for (const [p1, p2] of grid.get(c) ?? []) if (segmentsMeet(p1, p2, q1, q2)) return true;
    }
  return false;
}

/**
 * Purpose: the pairs of the project's lines (street lines along their routes, railway service lines straight between
 * their stations) that cross, but whose nearest stops are further apart than `limitM`.
 * Inputs: the saved street lines and railway, the longest transfer walk, m. Output: the findings, in line order.
 */
export function transferFindings(
  streetLines: StreetLinesDoc | null | undefined,
  railway: Network | null | undefined,
  limitM: number,
): TransferFinding[] {
  const street = streetLines?.lines ?? [];
  const ref: LonLat | undefined =
    railway?.origin ?? street.find((l) => l.view.points.length)?.view.points[0]?.lonlat;
  if (!ref || !(limitM > 0)) return [];
  const proj = projector(ref);
  const routes: Route[] = [];
  for (const [i, l] of street.entries()) {
    const v = l.view;
    const stops = v.points
      .filter((p) => p.kind !== "via")
      .map((p) => ({ at: proj(p.lonlat), name: p.name || `${p.seq + 1}` }));
    const paths = v.legs.filter((g) => g.coords?.length > 1).map((g) => g.coords.map(proj));
    if (stops.length && paths.length) routes.push({ name: l.name || `${i + 1}`, stops, paths });
  }
  if (railway) {
    const stations = new Map(railway.stations.map((s) => [s.id, s]));
    // Station x/y are metres east and north of the railway's origin, the projection's reference.
    for (const l of railway.lines ?? []) {
      const st = l.stations.flatMap((id) => (stations.has(id) ? [stations.get(id)!] : []));
      if (st.length < 2) continue;
      routes.push({
        name: l.name || l.id,
        stops: st.map((s) => ({ at: [s.x, s.y], name: s.name || `${s.id}` })),
        paths: [st.map((s) => [s.x, s.y] as XY)],
      });
    }
  }
  const out: TransferFinding[] = [];
  for (let i = 0; i < routes.length; i++)
    for (let j = i + 1; j < routes.length; j++) {
      const [r, s] = [routes[i]!, routes[j]!];
      let best: TransferFinding | null = null;
      for (const p of r.stops)
        for (const q of s.stops) {
          const d = Math.hypot(p.at[0] - q.at[0], p.at[1] - q.at[1]);
          if (!best || d < best.distanceM)
            best = { a: r.name, b: s.name, from: p.name, to: q.name, distanceM: d, limitM };
        }
      if (best && best.distanceM > limitM + 1e-6 && routesCross(r, s)) out.push(best);
    }
  return out;
}
