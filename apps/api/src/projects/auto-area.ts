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
 * Output: the stations, stops and depots (a depot at the middle of its boundary), and the lines: each railway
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
    for (const d of arr(rail.depots)) {
      const xy = xyOf(d);
      if (xy) places.push(deg(xy));
    }
    for (const t of arr(rail.tracks)) {
      const track = obj(t);
      const xy = arr(track.points)
        .map(xyOf)
        .filter((p): p is [number, number] => p !== null);
      const path = xy.map(deg).filter(isLonLat);
      if (path.length >= 2) lines.push(path);
    }
  }
  return { places, lines };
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
  }
  for (const p of path) out.push(circle(p, r, 16));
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

/** Shapes joined in one union: small enough that a failed one is cheap to split, large enough to be fast. */
const BATCH = 256;

/**
 * Purpose: the union of some rings, as outer rings only (holes inside the network are filled). The rings are
 * joined in batches of neighbours (sorted west to east), then the batches' results together.
 */
function merged(rings: LonLat[][]): LonLat[][] {
  const sorted = rings
    .filter((r) => r.length >= 4)
    .sort((a, b) => a[0]![0] - b[0]![0] || a[0]![1] - b[0]![1]);
  const batches: MultiPolygon[] = [];
  for (let i = 0; i < sorted.length; i += BATCH)
    batches.push(unionAll(sorted.slice(i, i + BATCH).map((r) => [[r]] as MultiPolygon)));
  const out = unionAll(batches);
  return out.map((poly) => poly[0] as LonLat[]).filter((r) => r.length >= 4);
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
 * Purpose: a ring with at most MAX_POLYGON_POINTS corners and corners at most `tol` m off its outline (doubled
 * until it fits), closed; null when nothing with an inside is left.
 */
function simplifyRing(ring: readonly LonLat[], tol: number): LonLat[] | null {
  let t = tol;
  for (let i = 0; i < 20; i++, t *= 2) {
    // Simplified as a line from its first corner round to itself, so the closing corner stays.
    const s = simplifyLine(ring, t);
    if (s.length < 4) return null;
    if (s.length <= MAX_POLYGON_POINTS) return ringAreaM2(s) > 1 ? s : null;
  }
  return null;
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

/**
 * Purpose: at most `max` pieces: while there are more, the two closest pieces of the detail that has more are
 * joined into their convex hull, which adds the least ground. A network of many far-apart places (more than 50
 * groups) is the only case that needs it.
 */
function withinLimit(pieces: Piece[], max: number, tol: number): Piece[] {
  const out = [...pieces];
  while (out.length > max) {
    const full = out.filter((p) => p.detail === "full").length;
    const detail: AreaDetail = full * 2 > out.length ? "full" : "main";
    let best: [number, number] | null = null;
    let gap = Infinity;
    for (let i = 0; i < out.length; i++) {
      if (out[i]!.detail !== detail) continue;
      for (let j = i + 1; j < out.length; j++) {
        if (out[j]!.detail !== detail) continue;
        const g = boxGap(out[i]!.box, out[j]!.box);
        if (g < gap) {
          gap = g;
          best = [i, j];
        }
      }
    }
    if (!best) break;
    const [i, j] = best;
    const ring = simplifyRing(hull([...out[i]!.ring, ...out[j]!.ring]), tol) ?? out[i]!.ring;
    out.splice(j, 1);
    out[i] = { detail, ring, box: boxOf(ring) };
  }
  return out;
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
  const fullShapes = places.map((p) => circle(p, d.stationM, 32));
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
  for (const [detail, shapes, tol] of [
    ["full", fullShapes, tolFull],
    ["main", mainShapes, tolMain],
  ] as const)
    for (const r of merged(shapes)) {
      const ring = simplifyRing(r, tol);
      if (ring) pieces.push({ detail, ring, box: boxOf(ring) });
    }
  const kept = withinLimit(pieces, MAX_AREA_POLYGONS, Math.max(tolFull, tolMain));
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
    ring: p.ring.map(([x, y]) => [Math.round(x * 1e6) / 1e6, Math.round(y * 1e6) / 1e6] as LonLat),
  }));
}

/** Purpose: the zoom-14 tiles the automatic area needs, each at the highest detail of the polygons touching it. */
export function autoAreaTiles(polygons: readonly AreaPolygon[]): AreaTile[] {
  return areaTiles(polygons);
}
