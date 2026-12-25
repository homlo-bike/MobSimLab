import polygonClipping, { type MultiPolygon } from "polygon-clipping";
import proj4 from "proj4";
import {
  type AreaDetail,
  type AreaPolygon,
  type AreaTile,
  areaTiles,
  MAX_AREA_POLYGONS,
  MAX_POLYGON_POINTS,
} from "./area-polygons";

/**
 * The automatic project area (optional project area, phase 3): when the planner does not draw an area, the area
 * follows what is drawn. Circles round the stations, stops and depots are held at full detail; bands along the
 * lines (railway tracks, street lines, plugin lines) at main detail; when map data is downloaded, a wider band
 * round both covers the demand model's area at main detail too. The shapes of each detail are merged into clean
 * outlines (polygon-clipping), their holes filled, simplified, and kept within the limits of a drawn area
 * (MAX_AREA_POLYGONS polygons of MAX_POLYGON_POINTS corners), so every reader of `projectArea()` reads it as a
 * drawn area. Pure geometry: nothing is stored or fetched here.
 */

type LonLat = [number, number];

/** The distances of the automatic area, m. */
export interface AutoAreaDistances {
  /** Round each station, stop and depot (the circles held at full detail). */
  stationM: number;
  /** Either side of each line (the bands held at main detail). */
  lineM: number;
  /** Round the stations, stops, depots and lines when map data is downloaded (the demand model's area); null: none. */
  demandM?: number | null;
}

/** The distances a new project starts with: 1 km round stations, stops and depots, 500 m along lines. */
export const AUTO_AREA_DEFAULTS: AutoAreaDistances = { stationM: 1000, lineM: 500, demandM: null };

/** What the automatic area is built round: the places (stations, stops, depots) and the lines, in degrees. */
export interface DrawnNetwork {
  places: LonLat[];
  lines: LonLat[][];
}

const M_PER_DEG_LAT = 110_574;
const mPerDegLon = (lat: number) => 111_320 * Math.cos((lat * Math.PI) / 180);

const isLonLat = (p: unknown): p is LonLat =>
  Array.isArray(p) &&
  p.length >= 2 &&
  typeof p[0] === "number" &&
  typeof p[1] === "number" &&
  Number.isFinite(p[0]) &&
  Number.isFinite(p[1]) &&
  Math.abs(p[0]) <= 180 &&
  Math.abs(p[1]) <= 85;
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const obj = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const xyOf = (o: unknown): [number, number] | null => {
  const p = obj(o);
  return typeof p.x === "number" && typeof p.y === "number" && Number.isFinite(p.x) && Number.isFinite(p.y)
    ? [p.x, p.y]
    : null;
};

/**
 * Purpose: the places and lines of a project's drawings, in degrees.
 * Inputs: the drawing documents by kind, as saved. The railway is stored in metres on a transverse Mercator
 * centred on its origin (crates/rail-design/src/proj.rs) and turned back here.
 * Output: the stations, stops and depots (a depot at the middle of its boundary, the cargo bike route's start and
 * destination), and the lines: each railway
 * track, each street line along its last route (else its points), each plugin line through its stops. Malformed
 * parts are skipped.
 */
export function drawnNetwork(docs: Partial<Record<string, unknown>>): DrawnNetwork {
  const places: LonLat[] = [];
  const lines: LonLat[][] = [];
  for (const l of arr(obj(docs["street-lines"]).lines)) {
    const line = obj(l);
    const points = arr(line.points).map(obj);
    for (const p of points)
      if ((p.kind === "stop" || p.kind === "end_stop") && isLonLat(p.lonlat)) places.push(p.lonlat);
    const route = arr(obj(line.view).legs).flatMap((g) => arr(obj(g).coords).filter(isLonLat));
    const path = route.length >= 2 ? route : points.map((p) => p.lonlat).filter(isLonLat);
    if (path.length >= 2) lines.push(path);
    else if (path.length === 1) places.push(path[0]!);
  }
  for (const d of arr(obj(docs.depots).depots)) {
    const ring = arr(obj(d).boundary).filter(isLonLat);
    if (ring.length)
      places.push([
        ring.reduce((a, p) => a + p[0], 0) / ring.length,
        ring.reduce((a, p) => a + p[1], 0) / ring.length,
      ]);
  }
  // The cargo bike route's start and destination (its depot and the place it serves), as stops are.
  const bike = obj(docs["cargo-bike"]);
  for (const p of [bike.start, bike.destination]) if (isLonLat(p)) places.push(p);
  for (const t of Object.values(obj(obj(docs["plugin-lines"]).tools))) {
    const stops = arr(obj(obj(t).line).stops)
      .map((s) => obj(s).lonlat)
      .filter(isLonLat);
    places.push(...stops);
    if (stops.length >= 2) lines.push(stops);
  }
  const rail = obj(docs.railway);
  if (isLonLat(rail.origin)) {
    const [lon0, lat0] = rail.origin;
    const tm = proj4(
      `+proj=tmerc +lat_0=${lat0} +lon_0=${lon0} +k=1 +x_0=0 +y_0=0 +ellps=WGS84 +units=m +no_defs`,
      "EPSG:4326",
    );
    const deg = (xy: [number, number]) => tm.forward(xy) as LonLat;
    for (const s of arr(rail.stations)) {
      const xy = xyOf(s);
      if (xy) places.push(deg(xy));
    }
    for (const path of railPaths(rail)) {
      const ll = path.map(deg).filter(isLonLat);
      if (ll.length >= 2) lines.push(ll);
    }
  }
  return { places, lines };
}

type Xy = [number, number];

/**
 * Purpose: each railway track as a line in the railway's metres, from its start through its intersection points
 * to its end. A track's `points` hold only the corners between its ends (rail-design model.rs `Track.points`), so
 * its ends are added: a station's position, a free end's own x/y, or the place of a switch, `s` m along the track
 * it lies on (that track's line worked out first, at most a few switches deep). An end that cannot be placed is
 * left out.
 */
function railPaths(rail: Record<string, unknown>): Xy[][] {
  const stations = new Map<unknown, Xy>();
  for (const st of arr(rail.stations)) {
    const xy = xyOf(st);
    if (xy) stations.set(obj(st).id, xy);
  }
  const switches = new Map<unknown, Record<string, unknown>>();
  for (const sw of arr(rail.switches)) switches.set(obj(sw).id, obj(sw));
  const tracks = new Map<unknown, Record<string, unknown>>();
  for (const t of arr(rail.tracks)) tracks.set(obj(t).id, obj(t));
  const done = new Map<unknown, Xy[]>();
  const at = (path: readonly Xy[], s: number): Xy | null => {
    let left = s;
    for (let i = 0; i + 1 < path.length; i++) {
      const [ax, ay] = path[i]!;
      const [bx, by] = path[i + 1]!;
      const len = Math.hypot(bx - ax, by - ay);
      if (left <= len || i + 2 === path.length) {
        const f = len ? Math.min(1, Math.max(0, left / len)) : 0;
        return [ax + f * (bx - ax), ay + f * (by - ay)];
      }
      left -= len;
    }
    return path[0] ?? null;
  };
  const end = (a: unknown, depth: number): Xy | null => {
    const e = obj(a);
    if (e.type === "station") return stations.get(e.station) ?? null;
    if (e.type === "free") return xyOf(e);
    if (e.type === "switch" && depth < 8) {
      const sw = switches.get(e.switch);
      const host = sw ? tracks.get(sw.track) : undefined;
      if (!sw || !host || typeof sw.s !== "number") return null;
      return at(pathOf(host, depth + 1), sw.s);
    }
    return null;
  };
  const pathOf = (t: Record<string, unknown>, depth: number): Xy[] => {
    const had = done.get(t.id);
    if (had) return had;
    const mid = arr(t.points)
      .map(xyOf)
      .filter((p): p is Xy => p !== null);
    const a = end(t.start, depth);
    const b = end(t.end, depth);
    const path = [...(a ? [a] : []), ...mid, ...(b ? [b] : [])];
    done.set(t.id, path);
    return path;
  };
  return [...tracks.values()].map((t) => pathOf(t, 0)).filter((p) => p.length >= 2);
}

/** Purpose: a circle of `r` m round a point, `n` corners, closed, in degrees. */
function circle([lon, lat]: LonLat, r: number, n: number): LonLat[] {
  const kx = r / mPerDegLon(lat);
  const ky = r / M_PER_DEG_LAT;
  const ring: LonLat[] = [];
  for (let i = 0; i < n; i++) {
    const a = (2 * Math.PI * i) / n;
    ring.push([lon + kx * Math.cos(a), lat + ky * Math.sin(a)]);
  }
  ring.push(ring[0]!);
  return ring;
}

/** Purpose: a line simplified to corners at most `tol` m off it (Douglas-Peucker, in local metres). */
function simplifyLine(path: readonly LonLat[], tol: number): LonLat[] {
  if (path.length <= 2) return [...path];
  const lat0 = path[0]![1];
  const kx = mPerDegLon(lat0);
  const xy = path.map(([x, y]) => [x * kx, y * M_PER_DEG_LAT] as const);
  const keep = new Uint8Array(path.length);
  keep[0] = keep[path.length - 1] = 1;
  const stack: [number, number][] = [[0, path.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    const [ax, ay] = xy[a]!;
    const [bx, by] = xy[b]!;
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    let worst = -1;
    let at = -1;
    for (let i = a + 1; i < b; i++) {
      const [px, py] = xy[i]!;
      const t = len2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2)) : 0;
      const d = Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
      if (d > worst) {
        worst = d;
        at = i;
      }
    }
    if (worst > tol && at > 0) {
      keep[at] = 1;
      stack.push([a, at], [at, b]);
    }
  }
  return path.filter((_, i) => keep[i]);
}

/**
 * Purpose: the shapes of a band of `r` m either side of a line: a four-cornered piece along each segment and a
 * circle at each corner, so the pieces meet without gaps at the bends.
 */
function bandShapes(path: readonly LonLat[], r: number): LonLat[][] {
  const out: LonLat[][] = [];
  // In order along the line (each piece, then the circle at its far end), so neighbours meet in the same union.
  out.push(circle(path[0]!, r, 16));
  for (let i = 0; i + 1 < path.length; i++) {
    const a = path[i]!;
    const b = path[i + 1]!;
    const lat = (a[1] + b[1]) / 2;
    const kx = mPerDegLon(lat);
    const dx = (b[0] - a[0]) * kx;
    const dy = (b[1] - a[1]) * M_PER_DEG_LAT;
    const len = Math.hypot(dx, dy);
    if (len < 1e-6) continue;
    const ox = ((-dy / len) * r) / kx;
    const oy = ((dx / len) * r) / M_PER_DEG_LAT;
    out.push([
      [a[0] + ox, a[1] + oy],
      [b[0] + ox, b[1] + oy],
      [b[0] - ox, b[1] - oy],
      [a[0] - ox, a[1] - oy],
      [a[0] + ox, a[1] + oy],
    ]);
    out.push(circle(b, r, 16));
  }
  return out;
}

/** Purpose: a ring with its corners on a grid of `step` degrees and no corner twice in a row, closed. */
function snapped(ring: readonly LonLat[], step: number): LonLat[] {
  const out: LonLat[] = [];
  for (const [x, y] of ring) {
    const p: LonLat = [Math.round(x / step) * step, Math.round(y / step) * step];
    const last = out[out.length - 1];
    if (!last || last[0] !== p[0] || last[1] !== p[1]) out.push(p);
  }
  return out;
}

/** Grids the corners are put on, finest first (about 0.1 m, 1 m, 10 m): a union that fails is tried on the next. */
const SNAP_STEPS = [1e-6, 1e-5, 1e-4];

/**
 * Purpose: the union of some multipolygons, never failing: polygon-clipping can lose a segment in its sweep when
 * many shapes overlap closely ("Unable to find segment … in SweepLine tree"). A failed union is tried again with
 * the corners on a coarser grid, then split in two halves joined on their own; two shapes that still cannot be
 * joined are kept side by side, which covers the same ground (overlapping polygons are allowed in an area).
 */
function unionAll(geoms: MultiPolygon[]): MultiPolygon {
  if (!geoms.length) return [];
  if (geoms.length === 1) return geoms[0]!;
  for (const step of SNAP_STEPS) {
    try {
      const g = geoms.map((m) =>
        m
          .map((poly) => poly.map((r) => snapped(r as LonLat[], step)).filter((r) => r.length >= 4))
          .filter((p) => p.length),
      );
      return polygonClipping.union(g[0]!, ...g.slice(1));
    } catch {
      // Tried again on a coarser grid, or in halves.
    }
  }
  if (geoms.length === 2) return [...geoms[0]!, ...geoms[1]!];
  const half = Math.ceil(geoms.length / 2);
  return unionAll([unionAll(geoms.slice(0, half)), unionAll(geoms.slice(half))]);
}

/** Shapes joined in one union at the first level (measured fastest: a city of 60 lines took 0.8 s, 4 s at 256). */
const BATCH = 4;

/**
 * Purpose: the union of some rings, as outer rings only (holes inside the network are filled). The rings are
 * sorted along the network, joined in small batches of neighbours, and the results joined two by two, so each
 * union sees few shapes: one union over thousands of overlapping shapes is many times slower.
 */
function merged(rings: LonLat[][]): LonLat[][] {
  const list = rings.filter((r) => r.length >= 4);
  let level: MultiPolygon[] = [];
  for (let i = 0; i < list.length; i += BATCH)
    level.push(unionAll(list.slice(i, i + BATCH).map((r) => [[r]] as MultiPolygon)));
  while (level.length > 1) {
    const next: MultiPolygon[] = [];
    for (let i = 0; i < level.length; i += 2)
      next.push(i + 1 < level.length ? unionAll([level[i]!, level[i + 1]!]) : level[i]!);
    // Holes are dropped as soon as they appear, so later unions carry fewer rings.
    level = next.map((m) => m.map((poly) => [poly[0]!]));
  }
  return (level[0] ?? []).map((poly) => poly[0] as LonLat[]).filter((r) => r.length >= 4);
}

/** Purpose: the area of a ring, m² (shoelace in local metres). */
function ringAreaM2(ring: readonly LonLat[]): number {
  const kx = mPerDegLon(ring[0]![1]);
  let a = 0;
  for (let i = 0; i + 1 < ring.length; i++)
    a +=
      ring[i]![0] * kx * ring[i + 1]![1] * M_PER_DEG_LAT - ring[i + 1]![0] * kx * ring[i]![1] * M_PER_DEG_LAT;
  return Math.abs(a) / 2;
}

/**
 * Purpose: a ring with at most MAX_POLYGON_POINTS corners and corners at most `tol` m off its outline, closed. The
 * tolerance is doubled while the ring has too many corners, up to `maxTol` (a quarter of the band, so the outline
 * never cuts across it); a ring that still has too many becomes its convex hull, which covers all of it. Null when
 * nothing with an inside is left.
 */
function simplifyRing(ring: readonly LonLat[], tol: number, maxTol: number): LonLat[] | null {
  const s = simplified(ring, tol, maxTol);
  return s === TOO_MANY ? fitHull(ring) : s;
}

/** What `simplified` answers when the ring still has too many corners at its largest tolerance. */
const TOO_MANY = Symbol("too many corners");

/**
 * Purpose: a ring simplified with tolerance `tol`, doubled while it has more than MAX_POLYGON_POINTS corners, up to
 * `maxTol` (tried at least once at `tol`, also when `maxTol` is smaller). Null when nothing with an inside is left;
 * TOO_MANY when it still has too many corners.
 */
function simplified(ring: readonly LonLat[], tol: number, maxTol: number): LonLat[] | null | typeof TOO_MANY {
  for (let t = tol; ; t *= 2) {
    // Simplified as a line from its first corner round to itself, so the closing corner stays.
    const s = simplifyLine(ring, t);
    if (s.length < 4) return null;
    if (s.length <= MAX_POLYGON_POINTS) return ringAreaM2(s) > 1 ? s : null;
    if (t * 2 > maxTol) return TOO_MANY;
  }
}

/** How many times a ring is cut in two at most, so a long narrow band fits in polygons of few enough corners. */
const MAX_CUTS = 8;

/**
 * Purpose: a merged outline as rings of at most MAX_POLYGON_POINTS corners, simplified as `simplifyRing` does. A
 * ring that still has too many corners (a long, narrow band) is cut in two across the longer side of its box, and
 * each half fitted on its own, so the band keeps its shape: its convex hull could cover far more ground. A ring
 * that cannot be cut becomes its convex hull, which covers all of it.
 */
function fittedRings(ring: readonly LonLat[], tol: number, maxTol: number, depth = 0): LonLat[][] {
  const s = simplified(ring, tol, maxTol);
  if (s === null) return [];
  if (s !== TOO_MANY) return [s];
  const h = depth < MAX_CUTS ? halves(ring) : null;
  if (!h) {
    const hull = fitHull(ring);
    return hull ? [hull] : [];
  }
  return h.flatMap((r) => fittedRings(r, tol, maxTol, depth + 1));
}

/** Purpose: a ring cut in two across the longer side of its box, as the outer rings of each half; null on failure. */
function halves(ring: readonly LonLat[]): LonLat[][] | null {
  const [w, s, e, n] = boxOf(ring);
  const wide = (e - w) * mPerDegLon((s + n) / 2) >= (n - s) * M_PER_DEG_LAT;
  const cut = wide ? (w + e) / 2 : (s + n) / 2;
  // A little past the box, so no corner lies on the cut's edge.
  const pad = 1e-3;
  const boxes: LonLat[][] = wide
    ? [
        [
          [w - pad, s - pad],
          [cut, s - pad],
          [cut, n + pad],
          [w - pad, n + pad],
          [w - pad, s - pad],
        ],
        [
          [cut, s - pad],
          [e + pad, s - pad],
          [e + pad, n + pad],
          [cut, n + pad],
          [cut, s - pad],
        ],
      ]
    : [
        [
          [w - pad, s - pad],
          [e + pad, s - pad],
          [e + pad, cut],
          [w - pad, cut],
          [w - pad, s - pad],
        ],
        [
          [w - pad, cut],
          [e + pad, cut],
          [e + pad, n + pad],
          [w - pad, n + pad],
          [w - pad, cut],
        ],
      ];
  try {
    const out = boxes.flatMap((b) =>
      polygonClipping
        .intersection([[ring as LonLat[]]], [[b]])
        .map((poly) => poly[0] as LonLat[])
        .filter((r) => r.length >= 4),
    );
    return out.length ? out : null;
  } catch {
    return null;
  }
}

/** Purpose: the convex hull of a ring with at most MAX_POLYGON_POINTS corners (every k-th corner of a larger one). */
function fitHull(ring: readonly LonLat[]): LonLat[] | null {
  let h = hull(ring);
  if (h.length > MAX_POLYGON_POINTS) {
    const k = Math.ceil((h.length - 1) / (MAX_POLYGON_POINTS - 1));
    const open = h.slice(0, -1).filter((_, i) => i % k === 0);
    h = [...open, open[0]!];
  }
  return h.length >= 4 && ringAreaM2(h) > 1 ? h : null;
}

/** Purpose: the convex hull of some points, closed (monotone chain). */
function hull(points: readonly LonLat[]): LonLat[] {
  const p = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o: LonLat, a: LonLat, b: LonLat) =>
    (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower: LonLat[] = [];
  for (const q of p) {
    while (lower.length >= 2 && cross(lower[lower.length - 2]!, lower[lower.length - 1]!, q) <= 0)
      lower.pop();
    lower.push(q);
  }
  const upper: LonLat[] = [];
  for (let i = p.length - 1; i >= 0; i--) {
    const q = p[i]!;
    while (upper.length >= 2 && cross(upper[upper.length - 2]!, upper[upper.length - 1]!, q) <= 0)
      upper.pop();
    upper.push(q);
  }
  const h = [...lower.slice(0, -1), ...upper.slice(0, -1)];
  h.push(h[0]!);
  return h;
}

interface Piece {
  detail: AreaDetail;
  ring: LonLat[];
  box: [number, number, number, number];
}

const boxOf = (ring: readonly LonLat[]): [number, number, number, number] => {
  let [w, s, e, n] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of ring) {
    if (x < w) w = x;
    if (x > e) e = x;
    if (y < s) s = y;
    if (y > n) n = y;
  }
  return [w, s, e, n];
};
const boxGap = (a: Piece["box"], b: Piece["box"]) =>
  Math.hypot(Math.max(0, a[0] - b[2], b[0] - a[2]), Math.max(0, a[1] - b[3], b[1] - a[3]));

/** Purpose: the middle of a box. */
const mid = (b: Piece["box"]): LonLat => [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2];

/**
 * Most corners a group of pieces may hold (each piece's corners and five for its corridor), so the joined outline
 * fits one polygon (MAX_POLYGON_POINTS) without simplifying it past GROUP_TOL_M.
 */
const GROUP_CORNERS = MAX_POLYGON_POINTS - 100;

/** Width of the corridor that joins two far-apart pieces into one polygon, m. */
const CORRIDOR_M = 20;
/** Largest tolerance a joined group's outline is simplified with, m: under half the corridor, so it stays open. */
const GROUP_TOL_M = CORRIDOR_M / 2 - 1;

/** Neighbours each piece is paired with along each axis when looking for the closest pairs. */
const NEIGHBOURS = 12;

/**
 * Purpose: at most `max` pieces. A network of many far-apart groups (more than 50) is the only case that needs
 * it: the closest pieces of the same detail are grouped first (single linkage over the gaps between their boxes,
 * Kruskal on a union-find), and each group becomes one polygon: its pieces joined by thin corridors. The pairs looked at are each
 * piece's nearest neighbours by longitude and by latitude, so it takes about n log n, not n³; when they do not
 * group enough, every pair of what is left is looked at.
 */
function withinLimit(pieces: Piece[], max: number, maxTol: Record<AreaDetail, number>): Piece[] {
  if (pieces.length <= max) return pieces;
  const n = pieces.length;
  const parent = Array.from({ length: n }, (_, i) => i);
  const root = (i: number): number => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]!]!;
    return i;
  };
  let groups = n;
  // The pairs that joined two groups: each becomes a thin corridor between the two pieces.
  const links: [number, number][] = [];
  // Corners each group holds, so a chain of many pieces does not grow past what one polygon may hold.
  const corners = pieces.map((p) => p.ring.length + 5);
  const join = (pairs: [number, number, number][], capped: boolean) => {
    pairs.sort((x, y) => x[0] - y[0]);
    for (const [, i, j] of pairs) {
      if (groups <= max) return;
      const a = root(i);
      const b = root(j);
      if (a === b || (capped && corners[a]! + corners[b]! > GROUP_CORNERS)) continue;
      parent[b] = a;
      corners[a]! += corners[b]!;
      groups--;
      links.push([i, j]);
    }
  };
  const pairsOf = (ids: number[]): [number, number, number][] => {
    const out: [number, number, number][] = [];
    for (const axis of [0, 1] as const) {
      const order = [...ids].sort((x, y) => mid(pieces[x]!.box)[axis] - mid(pieces[y]!.box)[axis]);
      for (let k = 0; k < order.length; k++)
        for (let m = k + 1; m < Math.min(order.length, k + 1 + NEIGHBOURS); m++) {
          const i = order[k]!;
          const j = order[m]!;
          if (pieces[i]!.detail === pieces[j]!.detail)
            out.push([boxGap(pieces[i]!.box, pieces[j]!.box), i, j]);
        }
    }
    return out;
  };
  join(pairsOf(pieces.map((_, i) => i)), true);
  for (const capped of [true, false]) {
    if (groups <= max) break;
    // Every pair of what is left: one piece per group.
    const reps = [...new Set(pieces.map((_, i) => root(i)))];
    const boxes = new Map<number, Piece["box"]>();
    pieces.forEach((p, i) => {
      const r = root(i);
      const b = boxes.get(r);
      boxes.set(
        r,
        b
          ? [
              Math.min(b[0], p.box[0]),
              Math.min(b[1], p.box[1]),
              Math.max(b[2], p.box[2]),
              Math.max(b[3], p.box[3]),
            ]
          : p.box,
      );
    });
    const all: [number, number, number][] = [];
    for (let x = 0; x < reps.length; x++)
      for (let y = x + 1; y < reps.length; y++) {
        const i = reps[x]!;
        const j = reps[y]!;
        if (pieces[i]!.detail === pieces[j]!.detail) all.push([boxGap(boxes.get(i)!, boxes.get(j)!), i, j]);
      }
    join(all, capped);
  }

  const byGroup = new Map<number, { pieces: Piece[]; links: LonLat[][] }>();
  const groupOf = (r: number) => {
    let g = byGroup.get(r);
    if (!g) byGroup.set(r, (g = { pieces: [], links: [] }));
    return g;
  };
  pieces.forEach((p, i) => groupOf(root(i)).pieces.push(p));
  for (const [i, j] of links) groupOf(root(i)).links.push(corridor(pieces[i]!.ring, pieces[j]!.ring));
  return [...byGroup.values()].map(({ pieces: g, links: c }) => {
    if (g.length === 1) return g[0]!;
    // The pieces joined by thin corridors: one polygon that adds almost no ground. Should the union not give one
    // polygon, the convex hull of the pieces covers them all, so no stop is lost.
    const one = merged([...g.map((p) => p.ring), ...c]);
    const ring =
      (one.length === 1 ? simplifyRing(one[0]!, 5, Math.min(maxTol[g[0]!.detail], GROUP_TOL_M)) : null) ??
      fitHull(g.flatMap((p) => p.ring)) ??
      hull(g.flatMap((p) => p.ring));
    return { detail: g[0]!.detail, ring, box: boxOf(ring) };
  });
}

/**
 * Purpose: a thin strip between the closest corners of two rings, reaching 50 m into each, so their union is one
 * polygon.
 */
function corridor(a: readonly LonLat[], b: readonly LonLat[]): LonLat[] {
  let best: [LonLat, LonLat] = [a[0]!, b[0]!];
  let gap = Infinity;
  // Every corner of the smaller ring against every corner of the other (circles have about 30, bands more).
  for (const p of a)
    for (const q of b) {
      const kx = mPerDegLon(p[1]);
      const g = Math.hypot((q[0] - p[0]) * kx, (q[1] - p[1]) * M_PER_DEG_LAT);
      if (g < gap) {
        gap = g;
        best = [p, q];
      }
    }
  const [p, q] = best;
  const lat = (p[1] + q[1]) / 2;
  const kx = mPerDegLon(lat);
  const dx = (q[0] - p[0]) * kx;
  const dy = (q[1] - p[1]) * M_PER_DEG_LAT;
  const len = Math.hypot(dx, dy) || 1;
  const [ux, uy] = [dx / len, dy / len];
  const ext = 50;
  const half = CORRIDOR_M / 2;
  const pt = (base: LonLat, along: number, side: number): LonLat => [
    base[0] + (ux * along - uy * side) / kx,
    base[1] + (uy * along + ux * side) / M_PER_DEG_LAT,
  ];
  const s = pt(p, -ext, half);
  return [s, pt(q, ext, half), pt(q, ext, -half), pt(p, -ext, -half), s];
}

/**
 * Purpose: the automatic project area of a drawn network.
 * Inputs: the places and lines (`drawnNetwork`), and the distances.
 * Output: the polygons, as a drawn area holds them (closed rings, ids `aauto-…`, full detail round the places,
 * main detail along the lines and over the demand band), at most MAX_AREA_POLYGONS of at most MAX_POLYGON_POINTS
 * corners; empty when nothing is drawn. The same network gives the same polygons.
 */
export function autoArea(network: DrawnNetwork, d: AutoAreaDistances = AUTO_AREA_DEFAULTS): AreaPolygon[] {
  const { places, lines } = network;
  if (!places.length && !lines.length) return [];
  // Corners closer than a tenth of the band to the line are left out: the band hardly moves, the union is faster.
  const simple = lines.map((l) => simplifyLine(l, Math.max(5, d.lineM / 10)));
  // Sorted west to east, so circles that touch meet in the same first unions.
  const fullShapes = [...places]
    .sort((a, b) => a[0] - b[0] || a[1] - b[1])
    .map((p) => circle(p, d.stationM, 32));
  const mainShapes = simple.flatMap((l) => bandShapes(l, d.lineM));
  const demand = d.demandM && d.demandM > 0 ? d.demandM : null;
  if (demand) {
    const wide = simple.map((l) => simplifyLine(l, Math.max(5, demand / 10)));
    mainShapes.push(
      ...places.map((p) => circle(p, demand, 32)),
      ...wide.flatMap((l) => bandShapes(l, demand)),
    );
  }
  // Outlines simplified to a fortieth of their distance: 25 m for 1 km circles, 12.5 m for 500 m bands.
  const tolFull = Math.max(5, d.stationM / 40);
  const tolMain = Math.max(5, d.lineM / 40);
  const pieces: Piece[] = [];
  // At most a quarter of the circle's or band's distance off the outline, so it never cuts across a band.
  for (const [detail, shapes, tol, maxTol] of [
    ["full", fullShapes, tolFull, d.stationM / 4],
    ["main", mainShapes, tolMain, d.lineM / 4],
  ] as const)
    for (const r of merged(shapes))
      for (const ring of fittedRings(r, tol, maxTol)) pieces.push({ detail, ring, box: boxOf(ring) });
  const kept = withinLimit(pieces, MAX_AREA_POLYGONS, { full: d.stationM / 4, main: d.lineM / 4 });
  // A stable order, so the same network gives the same polygons: full first, then west to east.
  kept.sort((a, b) =>
    a.detail !== b.detail ? (a.detail === "full" ? -1 : 1) : a.box[0] - b.box[0] || a.box[1] - b.box[1],
  );
  let nFull = 0;
  let nMain = 0;
  return kept.map((p) => ({
    id: p.detail === "full" ? `aauto-f${++nFull}` : `aauto-m${++nMain}`,
    name: p.detail === "full" ? "Round stations, stops and depots" : "Along lines",
    detail: p.detail,
    // Rounded to about 0.1 m, and kept within the longitudes and latitudes an area may hold.
    ring: p.ring.map(
      ([x, y]) =>
        [
          Math.min(180, Math.max(-180, Math.round(x * 1e6) / 1e6)),
          Math.min(85, Math.max(-85, Math.round(y * 1e6) / 1e6)),
        ] as LonLat,
    ),
  }));
}

/** Purpose: the zoom-14 tiles the automatic area needs, each at the highest detail of the polygons touching it. */
export function autoAreaTiles(polygons: readonly AreaPolygon[]): AreaTile[] {
  return areaTiles(polygons);
}
