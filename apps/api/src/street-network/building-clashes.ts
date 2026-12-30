import { z } from "zod";
import type { BuildingFootprint } from "./street-network.service";

/**
 * Buildings that the project's infrastructure comes close to, touches or runs through, for the map's
 * "Buildings near infrastructure" helper layer. The web app sends what it draws (track centre lines with their
 * level, station and stop points, routed street lines); the API reads the OpenStreetMap buildings under them and
 * says, building by building, how close the nearest piece comes.
 */

type LonLat = [number, number];

/** How a building meets the infrastructure, the strongest first. */
export const CLASHES = ["through", "touching", "under", "near"] as const;
export type Clash = (typeof CLASHES)[number];

/** A building closer than this to a stop, station or street-level or elevated track touches it, m. */
export const TOUCH_M = 1;
/** Default distance up to which a building counts as near, m. */
export const NEAR_M = 5;
/** At most this many buildings tiles (zoom 14) are read for one request. */
export const MAX_TILES = 400;

const lonLat = z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]);

/**
 * One piece of infrastructure: a line (track centre line or street line leg) or a point (stop, station), and its
 * level: `below` street level (tunnel or cutting), at `street` level, or `above` it (elevated). Street lines
 * (`route`) only count when they run through a building, since buses run along every facade.
 */
export const clashItem = z.strictObject({
  kind: z.enum(["line", "point", "route"]),
  level: z.enum(["below", "street", "above"]),
  coords: z.array(lonLat).min(1).max(20_000),
});
export type ClashItem = z.infer<typeof clashItem>;

export const clashBody = z.strictObject({
  items: z.array(clashItem).max(5_000),
  near_m: z.number().min(0).max(50).optional(),
});

/**
 * Most pieces the items of one check are cut into (stretches of up to 200 m, or CELL * 4 degrees where that is
 * shorter): about 80,000 km of lines. The pieces are what a check costs in time and memory, so it is refused above.
 */
export const MAX_PIECES = 400_000;

/** Metres per degree of latitude (WGS 84 mean). */
const M_PER_DEG = 111_320;

/** A segment of an item, in degrees, with its item's kind and level. */
interface Seg {
  a: LonLat;
  b: LonLat;
  kind: ClashItem["kind"];
  level: ClashItem["level"];
}

/** Grid cell for the segment index, degrees (about 100 m). */
const CELL = 0.001;

/** Metres between the points a segment is sampled at for the tiles it lies in. */
const SAMPLE_M = 200;

/** Purpose: how many parts a segment is cut into for the grid (`indexSegments`). */
const partsOf = (a: LonLat, b: LonLat) =>
  Math.max(1, Math.ceil(Math.max(Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1])) / (CELL * 4)));

/**
 * Purpose: whether the items come to more than MAX_PIECES pieces, worked out from their segments' lengths without
 * cutting them up: a segment round the world is 200,000 pieces on its own.
 */
export function tooManyPieces(items: readonly ClashItem[]): boolean {
  let n = 0;
  for (const { coords: c } of items) {
    n++;
    for (let i = 1; i < c.length; i++)
      n += Math.max(Math.ceil(distM(c[i - 1]!, c[i]!) / SAMPLE_M), partsOf(c[i - 1]!, c[i]!));
    if (n > MAX_PIECES) return true;
  }
  return false;
}

/** Purpose: the zoom-14 tile holding a point. */
export function tileOf([lon, lat]: LonLat, zoom = 14): [number, number] {
  const n = 2 ** zoom;
  const x = Math.floor(((lon + 180) / 360) * n);
  const r = (lat * Math.PI) / 180;
  const y = Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n);
  return [Math.min(n - 1, Math.max(0, x)), Math.min(n - 1, Math.max(0, y))];
}

/**
 * Purpose: the zoom-14 tiles the items lie in, with a margin of `margin_m` around each point and along each
 * segment (sampled every SAMPLE_M), so a building near a tile edge is read too.
 * Output: tile keys `x/y`, sorted.
 */
export function tilesFor(items: readonly ClashItem[], margin_m: number, zoom = 14): string[] {
  const out = new Set<string>();
  const add = (p: LonLat) => {
    const dLat = margin_m / M_PER_DEG;
    const dLon = dLat / Math.max(0.01, Math.cos((p[1] * Math.PI) / 180));
    for (const q of [
      [p[0] - dLon, p[1] - dLat],
      [p[0] + dLon, p[1] - dLat],
      [p[0] - dLon, p[1] + dLat],
      [p[0] + dLon, p[1] + dLat],
    ] as LonLat[])
      out.add(tileOf(q, zoom).join("/"));
  };
  for (const it of items) {
    const c = it.coords;
    add(c[0]!);
    for (let i = 1; i < c.length; i++) {
      const [a, b] = [c[i - 1]!, c[i]!];
      const len = distM(a, b);
      const steps = Math.ceil(len / SAMPLE_M);
      for (let k = 1; k <= steps; k++) add(lerp(a, b, k / steps));
    }
  }
  return [...out].sort();
}

const lerp = (a: LonLat, b: LonLat, f: number): LonLat => [
  a[0] + (b[0] - a[0]) * f,
  a[1] + (b[1] - a[1]) * f,
];

function distM(a: LonLat, b: LonLat): number {
  const k = Math.cos((((a[1] + b[1]) / 2) * Math.PI) / 180);
  return Math.hypot((b[0] - a[0]) * k, b[1] - a[1]) * M_PER_DEG;
}

/** Purpose: the items' segments (a point is a segment of length 0), in a grid by cell. */
function indexSegments(items: readonly ClashItem[]): Map<string, Seg[]> {
  const grid = new Map<string, Seg[]>();
  const put = (s: Seg) => {
    const [x0, x1] = [Math.min(s.a[0], s.b[0]), Math.max(s.a[0], s.b[0])];
    const [y0, y1] = [Math.min(s.a[1], s.b[1]), Math.max(s.a[1], s.b[1])];
    for (let x = Math.floor(x0 / CELL); x <= Math.floor(x1 / CELL); x++)
      for (let y = Math.floor(y0 / CELL); y <= Math.floor(y1 / CELL); y++) {
        const k = `${x}/${y}`;
        const list = grid.get(k);
        if (list) list.push(s);
        else grid.set(k, [s]);
      }
  };
  for (const it of items) {
    const c = it.coords;
    if (c.length === 1 || it.kind === "point") {
      for (const p of c) put({ a: p, b: p, kind: it.kind, level: it.level });
      continue;
    }
    for (let i = 1; i < c.length; i++) {
      // Long segments are split so the grid stays small around them.
      const [a, b] = [c[i - 1]!, c[i]!];
      const parts = partsOf(a, b);
      for (let k = 0; k < parts; k++)
        put({ a: lerp(a, b, k / parts), b: lerp(a, b, (k + 1) / parts), kind: it.kind, level: it.level });
    }
  }
  return grid;
}

type Xy = [number, number];

/** Purpose: whether point p lies inside the ring (even-odd rule). */
function inside(p: Xy, ring: readonly Xy[]): boolean {
  let hit = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [a, b] = [ring[i]!, ring[j]!];
    if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0])
      hit = !hit;
  }
  return hit;
}

const cross = (o: Xy, a: Xy, b: Xy) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);

/** Purpose: whether segments ab and cd cross or touch. */
function segmentsMeet(a: Xy, b: Xy, c: Xy, d: Xy): boolean {
  const d1 = cross(c, d, a);
  const d2 = cross(c, d, b);
  const d3 = cross(a, b, c);
  const d4 = cross(a, b, d);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return true;
  const on = (p: Xy, q: Xy, r: Xy) =>
    Math.min(p[0], q[0]) <= r[0] &&
    r[0] <= Math.max(p[0], q[0]) &&
    Math.min(p[1], q[1]) <= r[1] &&
    r[1] <= Math.max(p[1], q[1]);
  return (
    (d1 === 0 && on(c, d, a)) ||
    (d2 === 0 && on(c, d, b)) ||
    (d3 === 0 && on(a, b, c)) ||
    (d4 === 0 && on(a, b, d))
  );
}

/** Purpose: distance from point p to segment ab. */
function pointSegment(p: Xy, a: Xy, b: Xy): number {
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
  const l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2)) : 0;
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}

/** Purpose: shortest distance between segments ab and cd (0 when they meet). */
function segmentSegment(a: Xy, b: Xy, c: Xy, d: Xy): number {
  if (segmentsMeet(a, b, c, d)) return 0;
  return Math.min(pointSegment(a, c, d), pointSegment(b, c, d), pointSegment(c, a, b), pointSegment(d, a, b));
}

const RANK: Record<Clash, number> = { through: 4, touching: 3, under: 2, near: 1 };

/**
 * Purpose: how one building meets the segments around it: a line or route that crosses it or lies in it runs
 * `through` it (a stop or station inside it too); below street level that is `under` it instead; a stop,
 * station or track within TOUCH_M is `touching`, within `near_m` is `near`. Street lines only count when they run
 * through. Output: the strongest, or null.
 */
export function clashOf(ring: readonly LonLat[], segs: readonly Seg[], near_m: number): Clash | null {
  if (ring.length < 4 || !segs.length) return null;
  // Local metres around the building's first corner.
  const o = ring[0]!;
  const k = Math.cos((o[1] * Math.PI) / 180) * M_PER_DEG;
  const xy = (p: LonLat): Xy => [(p[0] - o[0]) * k, (p[1] - o[1]) * M_PER_DEG];
  const poly = ring.map(xy);
  let best: Clash | null = null;
  const take = (c: Clash) => {
    if (!best || RANK[c] > RANK[best]) best = c;
  };
  for (const s of segs) {
    const [a, b] = [xy(s.a), xy(s.b)];
    let d = Infinity;
    if (inside(a, poly) || inside(b, poly)) d = 0;
    else
      for (let i = 1; i < poly.length && d > 0; i++)
        d = Math.min(d, segmentSegment(a, b, poly[i - 1]!, poly[i]!));
    if (d === 0) take(s.level === "below" ? "under" : "through");
    else if (s.kind === "route" || s.level === "below") continue;
    else if (d <= TOUCH_M) take("touching");
    else if (d <= near_m) take("near");
    if (best === "through") break;
  }
  return best;
}

/** A building and how it meets the infrastructure, as a GeoJSON feature. */
export interface ClashFeature {
  type: "Feature";
  properties: { id: string; clash: Clash };
  geometry: { type: "Polygon"; coordinates: LonLat[][] };
}

/** The building tiles a check reads (`x/y`), and whether there were more than it reads. */
export interface ClashTiles {
  keys: string[];
  truncated: boolean;
}

/** Buildings checked one batch at a time (each tile's as it is read), and the answer once all are in. */
export interface ClashCollector {
  /** The tiles whose buildings to read, at most MAX_TILES, and whether the items lie in more. */
  tiles(): ClashTiles;
  add(buildings: Iterable<BuildingFootprint>): void;
  result(): { type: "FeatureCollection"; features: ClashFeature[] };
}

/**
 * Purpose: check buildings against the items batch by batch, so a thread can work through each tile as it comes
 * in instead of holding every building of a long railway at once.
 * Inputs: the items and the near distance in metres. Output: the collector; a building seen in an earlier batch
 * (read from two tiles) is counted once.
 */
export function clashCollector(items: readonly ClashItem[], near_m = NEAR_M): ClashCollector {
  const grid = indexSegments(items);
  const seen = new Set<string>();
  const features: ClashFeature[] = [];
  return {
    tiles() {
      const all = tilesFor(items, near_m + TOUCH_M);
      return { keys: all.slice(0, MAX_TILES), truncated: all.length > MAX_TILES };
    },
    add(buildings) {
      for (const bld of buildings) {
        if (seen.has(bld.id) || bld.ring.length < 4) continue;
        seen.add(bld.id);
        const ring = bld.ring as LonLat[];
        let [w, s, e, n] = [Infinity, Infinity, -Infinity, -Infinity];
        for (const [x, y] of ring) {
          w = Math.min(w, x);
          e = Math.max(e, x);
          s = Math.min(s, y);
          n = Math.max(n, y);
        }
        const dLat = near_m / M_PER_DEG;
        const dLon = dLat / Math.max(0.01, Math.cos((s * Math.PI) / 180));
        const near = new Set<Seg>();
        for (let x = Math.floor((w - dLon) / CELL); x <= Math.floor((e + dLon) / CELL); x++)
          for (let y = Math.floor((s - dLat) / CELL); y <= Math.floor((n + dLat) / CELL); y++)
            for (const sg of grid.get(`${x}/${y}`) ?? []) near.add(sg);
        const clash = clashOf(ring, [...near], near_m);
        if (clash)
          features.push({
            type: "Feature",
            properties: { id: bld.id, clash },
            geometry: { type: "Polygon", coordinates: [ring] },
          });
      }
    },
    result: () => ({ type: "FeatureCollection", features }),
  };
}

/**
 * Purpose: the buildings that meet the items, as a GeoJSON FeatureCollection with `clash` on each.
 * Inputs: the items, the buildings read for their tiles (duplicates across tiles are counted once), and the near
 * distance in metres.
 */
export function buildingClashes(
  items: readonly ClashItem[],
  buildings: Iterable<BuildingFootprint>,
  near_m = NEAR_M,
): { type: "FeatureCollection"; features: ClashFeature[] } {
  const c = clashCollector(items, near_m);
  c.add(buildings);
  return c.result();
}
