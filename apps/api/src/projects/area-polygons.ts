import { createHash } from "node:crypto";
import { BadRequestException } from "@nestjs/common";
import { z } from "zod";
import { DATA_LIMITS, dataLimits } from "../config/data-limits";
import { bandRing, inBandedRing, pointInRing, ringAreaKm2, ringsAreaKm2 } from "../shared/rings";

// The ring geometry the web app uses too.
export { pointInRing, ringAreaKm2 };

const RAD = Math.PI / 180;

/**
 * The project area as polygons the planner draws (large-area projects, step 1): one or more polygons round the
 * expected edges of the project, each with a detail setting. Map data is downloaded only inside them, at each
 * polygon's detail. Kept on the project (`project.project.area_polygons`, migration 0027).
 */

export type LonLat = [number, number];

/** How much map data a polygon holds: everything, or only what an intercity corridor needs. */
export type AreaDetail = "full" | "main";
export const AREA_DETAILS = ["full", "main"] as const;

export interface AreaPolygon {
  /** Stable id, `a` and letters or digits. */
  id: string;
  name: string;
  detail: AreaDetail;
  /** Outer ring `[lon, lat]`, closed (first point repeated at the end). */
  ring: LonLat[];
}

/** Most polygons a project area holds (also checked by the database). */
export const MAX_AREA_POLYGONS = 50;
/** Most corners of one polygon. */
export const MAX_POLYGON_POINTS = 2000;
/** Largest map data a project area may hold by default, MB (`MOBSIMLAB_AREA_MAX_MB`, or Administration → Data limits). */
export const DEFAULT_AREA_MAX_MB: number = DATA_LIMITS.areaMaxMb.default;

/** Zoom of the map tiles the estimate counts (the street network's tiles, street-network.service `TILE_ZOOM`). */
export const ESTIMATE_ZOOM = 14;

const lonLat = z.tuple([z.number().min(-180).max(180), z.number().min(-85).max(85)]);

/** A polygon as a planner sends it. The ring is closed here when its last point is not its first. */
export const areaPolygon = z
  .strictObject({
    id: z.string().regex(/^a[A-Za-z0-9_-]{1,40}$/, "A polygon id is a and up to 40 letters or digits"),
    name: z.string().trim().min(1).max(200),
    detail: z.enum(AREA_DETAILS),
    ring: z.array(lonLat).min(3).max(MAX_POLYGON_POINTS),
  })
  .transform((p) => ({ ...p, ring: closeRing(p.ring) }))
  .refine((p) => p.ring.length >= 4, "A polygon needs at least three corners")
  .refine((p) => Math.abs(shoelace(p.ring)) > 1e-10, "A polygon must enclose an area");

/** Purpose: twice the signed area of a ring in square degrees (zero for a ring with no inside). */
function shoelace(ring: readonly LonLat[]): number {
  let a = 0;
  for (let i = 0; i + 1 < ring.length; i++)
    a += ring[i]![0] * ring[i + 1]![1] - ring[i + 1]![0] * ring[i]![1];
  return a;
}

export const areaPolygons = z
  .array(areaPolygon)
  .max(MAX_AREA_POLYGONS)
  .refine((ps) => new Set(ps.map((p) => p.id)).size === ps.length, "A polygon is listed twice");

/** Purpose: a ring with its first point repeated at the end. */
export function closeRing(ring: readonly LonLat[]): LonLat[] {
  const out = ring.map((p) => [p[0], p[1]] as LonLat);
  const a = out[0];
  const b = out[out.length - 1];
  if (a && b && (a[0] !== b[0] || a[1] !== b[1])) out.push([a[0], a[1]]);
  return out;
}

/** Purpose: the box `[west, south, east, north]` round some polygons, or null when there are none. */
export function polygonsBox(
  polygons: readonly { ring: readonly LonLat[] }[],
): [number, number, number, number] | null {
  let [w, s, e, n] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const p of polygons)
    for (const [x, y] of p.ring) {
      w = Math.min(w, x);
      s = Math.min(s, y);
      e = Math.max(e, x);
      n = Math.max(n, y);
    }
  return Number.isFinite(w) ? [w, s, e, n] : null;
}

/** Purpose: whether two segments cross or touch. */
function segmentsMeet(a: LonLat, b: LonLat, c: LonLat, d: LonLat): boolean {
  const cross = (o: LonLat, p: LonLat, q: LonLat) =>
    (p[0] - o[0]) * (q[1] - o[1]) - (p[1] - o[1]) * (q[0] - o[0]);
  const d1 = cross(c, d, a);
  const d2 = cross(c, d, b);
  const d3 = cross(a, b, c);
  const d4 = cross(a, b, d);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return true;
  const on = (o: LonLat, p: LonLat, q: LonLat) =>
    Math.min(o[0], p[0]) <= q[0] &&
    q[0] <= Math.max(o[0], p[0]) &&
    Math.min(o[1], p[1]) <= q[1] &&
    q[1] <= Math.max(o[1], p[1]);
  return (
    (d1 === 0 && on(c, d, a)) ||
    (d2 === 0 && on(c, d, b)) ||
    (d3 === 0 && on(a, b, c)) ||
    (d4 === 0 && on(a, b, d))
  );
}

/** Purpose: whether a ring and a box `[west, south, east, north]` overlap at all. */
export function ringMeetsBox(ring: readonly LonLat[], [w, s, e, n]: readonly number[]): boolean {
  // A corner of the ring in the box, or a corner of the box in the ring, or an edge crossing.
  if (ring.some(([x, y]) => x >= w! && x <= e! && y >= s! && y <= n!)) return true;
  const corners: LonLat[] = [
    [w!, s!],
    [e!, s!],
    [e!, n!],
    [w!, n!],
  ];
  if (corners.some((c) => pointInRing(c, ring))) return true;
  for (let i = 0; i + 1 < ring.length; i++)
    for (let k = 0; k < 4; k++)
      if (segmentsMeet(ring[i]!, ring[i + 1]!, corners[k]!, corners[(k + 1) % 4]!)) return true;
  return false;
}

/** Purpose: web-mercator tile column and row of a point at zoom z. */
export function tileOf([lon, lat]: LonLat, z: number): [number, number] {
  const n = 2 ** z;
  const r = Math.max(-85.0511, Math.min(85.0511, lat)) * RAD;
  const x = Math.min(n - 1, Math.max(0, Math.floor(((lon + 180) / 360) * n)));
  const y = Math.min(n - 1, Math.max(0, Math.floor(((1 - Math.asinh(Math.tan(r)) / Math.PI) / 2) * n)));
  return [x, y];
}

/** Purpose: a tile's box `[west, south, east, north]`. */
export function tileBox(x: number, y: number, z: number): [number, number, number, number] {
  const n = 2 ** z;
  const lon = (i: number) => (i / n) * 360 - 180;
  const lat = (j: number) => Math.atan(Math.sinh(Math.PI * (1 - (2 * j) / n))) / RAD;
  return [lon(x), lat(y + 1), lon(x + 1), lat(y)];
}

/** A map tile of the area and the detail it is held at (the highest detail of the polygons touching it). */
export interface AreaTile {
  x: number;
  y: number;
  detail: AreaDetail;
}

/**
 * Most tiles listed for one area. The largest area an import accepts (1,000,000 km², Administration → Data limits)
 * has about 670,000 at 60° north. An estimate counts tiles without listing them, so it answers for any area.
 */
export const MAX_AREA_TILES = 1_000_000;
/**
 * Most tile rows the sides of an area's polygons may cross, each side counted on its own: the work of finding its
 * tiles. The Syria railways' corridors (3,000 corners) come to a few thousand; polygons of 2,000 sides that each
 * run from pole to pole would come to 32 million each.
 */
export const MAX_SIDE_ROWS = 2_000_000;

/** An area whose tiles would take too long to find or to list; the message is for the planner. */
export class AreaTooLargeError extends BadRequestException {}

/** Tile columns on one row as inclusive ranges `[from, to, from, to, …]`; `mergeRanges` puts them in order. */
type Ranges = number[];

/** Purpose: ranges put in order, with those that meet or overlap made one. */
function mergeRanges(ranges: Ranges): Ranges {
  const pairs: [number, number][] = [];
  for (let k = 0; k + 1 < ranges.length; k += 2)
    if (ranges[k]! <= ranges[k + 1]!) pairs.push([ranges[k]!, ranges[k + 1]!]);
  pairs.sort((a, b) => a[0] - b[0]);
  const out: Ranges = [];
  for (const [from, to] of pairs) {
    if (out.length && from <= out[out.length - 1]! + 1)
      out[out.length - 1] = Math.max(out[out.length - 1]!, to);
    else out.push(from, to);
  }
  return out;
}

/** Purpose: how many columns merged ranges hold. */
function countRanges(ranges: Ranges): number {
  let n = 0;
  for (let k = 0; k + 1 < ranges.length; k += 2) n += ranges[k + 1]! - ranges[k]! + 1;
  return n;
}

/** Purpose: the first and last tile row of a side of a ring at zoom z. */
function sideRows(a: LonLat, b: LonLat, z: number): [number, number] {
  return [tileOf([a[0], Math.max(a[1], b[1])], z)[1], tileOf([a[0], Math.min(a[1], b[1])], z)[1]];
}

/** Purpose: refuse polygons whose sides cross more than MAX_SIDE_ROWS tile rows, before any work on them. */
function checkSides(polygons: readonly { ring: readonly LonLat[] }[], z: number): void {
  let rows = 0;
  for (const { ring } of polygons)
    for (let i = 0; i + 1 < ring.length; i++) {
      const [from, to] = sideRows(ring[i]!, ring[i + 1]!, z);
      rows += to - from + 1;
    }
  if (rows > MAX_SIDE_ROWS)
    throw new AreaTooLargeError(
      "The area is too large and detailed to work out. Make it smaller or simpler.",
    );
}

const tooManyTiles = () =>
  new AreaTooLargeError(
    `The area is too large: it covers more than ${MAX_AREA_TILES.toLocaleString("en")} map tiles. Make it smaller.`,
  );

/**
 * Purpose: refuse an area whose tiles `areaTiles` could not list, before it is saved. Throws AreaTooLargeError
 * (400, with a message for the planner).
 */
export function checkAreaTiles(polygons: readonly AreaPolygon[]): void {
  if (countArea(areaRows(polygons, ESTIMATE_ZOOM)).all > MAX_AREA_TILES) throw tooManyTiles();
}

/** Purpose: the tiles at zoom z touching any polygon, each at the highest detail of the polygons it touches. */
export function areaTiles(polygons: readonly AreaPolygon[], z = ESTIMATE_ZOOM): AreaTile[] {
  const rows = areaRows(polygons, z);
  if (countArea(rows).all > MAX_AREA_TILES) throw tooManyTiles();
  const out: AreaTile[] = [];
  for (const y of [...rows.keys()].sort((a, b) => a - b)) {
    const { all, full } = rows.get(y)!;
    let f = 0;
    for (let k = 0; k + 1 < all.length; k += 2)
      for (let x = all[k]!; x <= all[k + 1]!; x++) {
        while (f < full.length && full[f + 1]! < x) f += 2;
        out.push({ x, y, detail: f < full.length && full[f]! <= x ? "full" : "main" });
      }
  }
  return out;
}

/** The columns an area touches, by tile row: of all its polygons, and of those at full detail. */
type AreaRows = Map<number, { all: Ranges; full: Ranges }>;

/** Purpose: the tile rows and columns some polygons touch at zoom z, as merged ranges. */
function areaRows(polygons: readonly AreaPolygon[], z: number): AreaRows {
  checkSides(polygons, z);
  const rows: AreaRows = new Map();
  for (const p of polygons)
    for (const [y, ranges] of ringRows(p.ring, z)) {
      let row = rows.get(y);
      if (!row) rows.set(y, (row = { all: [], full: [] }));
      for (const v of ranges) {
        row.all.push(v);
        if (p.detail === "full") row.full.push(v);
      }
    }
  for (const row of rows.values()) {
    row.all = mergeRanges(row.all);
    row.full = mergeRanges(row.full);
  }
  return rows;
}

/** Purpose: how many tiles an area's rows hold, all and at full detail. */
function countArea(rows: AreaRows): { all: number; full: number } {
  let all = 0;
  let full = 0;
  for (const r of rows.values()) {
    all += countRanges(r.all);
    full += countRanges(r.full);
  }
  return { all, full };
}

/**
 * Purpose: the tiles `now` adds to `had`, counted by detail: those `had` does not hold, or holds at main detail
 * only where `now` needs full.
 */
function countAdded(now: AreaRows, had: AreaRows): { full: number; main: number } {
  let full = 0;
  let main = 0;
  const union = (a: Ranges, b: Ranges) => countRanges(mergeRanges([...a, ...b]));
  for (const [y, n] of now) {
    const h = had.get(y) ?? { all: [], full: [] };
    // At full detail and not held so; and at main detail and not held at all (what `now` holds in all, less full).
    full += union(n.full, h.full) - countRanges(h.full);
    main += union(n.all, h.all) - union(n.full, h.all);
  }
  return { full, main };
}

/**
 * Purpose: the tiles at zoom z a ring touches (what `ringMeetsBox` says of each tile of the box round it), row by
 * row: testing every tile of the box took seconds for a national area (Syria, 15 Dec: corridors round the
 * railways, 1,300 corners), and blocked every other request meanwhile. Method: within a row's band of latitude,
 * the ring covers the longitudes of its edges there (clipped to the band) and those inside it along the band's
 * edges; the tiles whose columns meet them are touched. Each row looks only at the edges near it.
 * Output: each row and its tile columns, as merged ranges; nothing is listed tile by tile, so a ring round the
 * world costs its 16,384 rows and not its 268 million tiles.
 */
function* ringRows(ring: readonly LonLat[], z: number): Generator<[number, Ranges]> {
  const box = polygonsBox([{ ring }]);
  if (!box) return;
  const n = 2 ** z;
  const [x0, y1] = tileOf([box[0], box[1]], z);
  const [x1, y0] = tileOf([box[2], box[3]], z);
  const column = (lon: number) => ((lon + 180) / 360) * n;
  // The edges by row (from corner i to i + 1), one row to spare each way for edges on a tile's border.
  const edges: number[][] = Array.from({ length: y1 - y0 + 1 }, () => []);
  for (let i = 0; i + 1 < ring.length; i++) {
    const [from, to] = sideRows(ring[i]!, ring[i + 1]!, z);
    for (let y = Math.max(y0, from - 1); y <= Math.min(y1, to + 1); y++) edges[y - y0]!.push(i);
  }
  for (let y = y0; y <= y1; y++) {
    const [, s, , north] = tileBox(x0, y, z);
    // The stretches of longitude the ring covers in the band, as [from, to].
    const spans: number[] = [];
    const near = edges[y - y0]!;
    for (const i of near) {
      const [ax, ay] = ring[i]!;
      const [bx, by] = ring[i + 1]!;
      if (Math.max(ay, by) < s || Math.min(ay, by) > north) continue;
      if (ay === by) {
        spans.push(Math.min(ax, bx), Math.max(ax, bx));
        continue;
      }
      const at = (lat: number) => ax + (bx - ax) * Math.min(1, Math.max(0, (lat - ay) / (by - ay)));
      const [p, q] = [at(s), at(north)];
      spans.push(Math.min(p, q), Math.max(p, q));
    }
    for (const lat of [s, north]) {
      const xs: number[] = [];
      for (const i of near) {
        const [xj, yj] = ring[i]!;
        const [xi, yi] = ring[i + 1]!;
        if (yi > lat !== yj > lat) xs.push(((xj - xi) * (lat - yi)) / (yj - yi) + xi);
      }
      xs.sort((a, b) => a - b);
      for (let k = 0; k + 1 < xs.length; k += 2) spans.push(xs[k]!, xs[k + 1]!);
    }
    // A tile's west and east edges count as touched, as in ringMeetsBox.
    const cols: Ranges = [];
    for (let k = 0; k + 1 < spans.length; k += 2)
      cols.push(
        Math.max(x0, Math.ceil(column(spans[k]!)) - 1),
        Math.min(x1, Math.floor(column(spans[k + 1]!))),
      );
    const merged = mergeRanges(cols);
    if (merged.length) yield [y, merged];
  }
}

/**
 * Typical map data per zoom-14 tile, bytes, by detail: what the tools load and the .mslab map data holds (street,
 * walk, building, place and rail tiles, terrain heights, population). Averages over towns and their outskirts;
 * a dense centre holds more and open country much less, so the estimate is a guide, not a promise.
 */
export const BYTES_PER_TILE: Record<AreaDetail, number> = {
  full: 600_000,
  main: 40_000,
};

/** What an area holds, for the area window and the limit. */
export interface AreaEstimate {
  areaKm2: number;
  tiles: { full: number; main: number };
  /** Estimated map data, bytes. */
  bytes: number;
  /** Per polygon: its own area and estimated data (the totals count ground under several polygons once). */
  polygons: { id: string; areaKm2: number; bytes: number }[];
  /** The limit, bytes, and whether the area is over it. */
  limitBytes: number;
  overLimit: boolean;
  /**
   * With a previous area (editing a saved one): what the new area adds to it, the tiles it does not hold yet or
   * holds only at main detail where the new area needs full. Nothing is downloaded for the rest.
   */
  added?: { tiles: number; bytes: number };
}

/** Purpose: the estimate for some polygons and a limit in MB. */
export function estimateArea(
  polygons: readonly AreaPolygon[],
  limitMb = DEFAULT_AREA_MAX_MB,
  previous?: readonly AreaPolygon[],
  o: { preview?: boolean } = {},
): AreaEstimate {
  const key = `estimate|${limitMb}|${digest(JSON.stringify(polygons))}|${previous ? digest(JSON.stringify(previous)) : ""}`;
  const kept = o.preview ? previews : answers;
  return structuredClone(remembered(kept, key, () => estimateAreaNow(polygons, limitMb, previous)));
}

function estimateAreaNow(
  polygons: readonly AreaPolygon[],
  limitMb: number,
  previous?: readonly AreaPolygon[],
): AreaEstimate {
  // Counted row by row, never listed: a planner may draw any size before the limit is checked.
  const rows = areaRows(polygons, ESTIMATE_ZOOM);
  const { all, full } = countArea(rows);
  const main = all - full;
  const bytes = full * BYTES_PER_TILE.full + main * BYTES_PER_TILE.main;
  const limitBytes = limitMb * 1024 * 1024;
  const round = (v: number) => Math.round(v * 10) / 10;
  let added: AreaEstimate["added"];
  if (previous) {
    const fresh = countAdded(rows, areaRows(previous, ESTIMATE_ZOOM));
    added = {
      tiles: fresh.full + fresh.main,
      bytes: fresh.full * BYTES_PER_TILE.full + fresh.main * BYTES_PER_TILE.main,
    };
  }
  return {
    // Not `polygonsKm2`: a preview's size is not kept with the saved areas' (`previews`).
    areaKm2: round(ringsAreaKm2(polygons.map((p) => p.ring))),
    tiles: { full, main },
    bytes,
    polygons: polygons.map((p) => ({
      id: p.id,
      areaKm2: round(ringAreaKm2(p.ring)),
      bytes: countArea(areaRows([p], ESTIMATE_ZOOM)).all * BYTES_PER_TILE[p.detail],
    })),
    limitBytes,
    overLimit: bytes > limitBytes,
    ...(added ? { added } : {}),
  };
}

/** Purpose: the polygons of a stored `area_polygons` value; malformed entries are skipped. */
export function storedPolygons(v: unknown): AreaPolygon[] {
  if (!Array.isArray(v)) return [];
  const out: AreaPolygon[] = [];
  for (const x of v) {
    const r = areaPolygon.safeParse(x);
    if (r.success) out.push(r.data);
  }
  return out;
}

/** Purpose: the area limit in MB: an Admin's value, else `MOBSIMLAB_AREA_MAX_MB` (1 to 1,000,000), else the default. */
export function areaLimitMb(env: NodeJS.ProcessEnv = process.env): number {
  return dataLimits(env).areaMaxMb;
}

/** Purpose: the area some polygons cover together, km²: ground under several polygons counts once. */
export function polygonsKm2(polygons: readonly { ring: readonly LonLat[] }[]): number {
  if (polygons.length < 2) return ringsAreaKm2(polygons.map((p) => p.ring));
  const rings = polygons.map((p) => p.ring);
  return remembered(answers, `km2|${digest(JSON.stringify(rings))}`, () => ringsAreaKm2(rings));
}

/**
 * Answers of `estimateArea` and `polygonsKm2` for the areas asked about lately, by their polygons. A national area
 * (Syria, 48 polygons, 3,000 corners) took 0.7 to 1 s to estimate and 0.16 s to measure on the Webtop, and every
 * read of the project's area, map data and population pages did it again on the API's thread (load test,
 * 24 Dec 2026). An area changes rarely and is read all the time.
 */
const answers = new Map<string, unknown>();
/**
 * The estimates of areas being drawn (the area window's preview, `estimate(..., { preview: true })`), kept apart:
 * each change of a drawing is a new area, and would otherwise push the saved areas' answers out.
 */
const previews = new Map<string, unknown>();
/** Answers kept in each: a few per project people have open. Keys are digests, so each costs a few hundred bytes. */
const ANSWERS_KEPT = 64;

/** Purpose: a short key for some polygons' JSON (a national area's is megabytes). */
function digest(json: string): string {
  return createHash("sha256").update(json).digest("base64url");
}

/** Purpose: the answer kept for `key`, or `make()`'s, kept (the oldest is dropped beyond `ANSWERS_KEPT`). */
function remembered<T>(answers: Map<string, unknown>, key: string, make: () => T): T {
  if (answers.has(key)) {
    const v = answers.get(key) as T;
    // Most recently used last.
    answers.delete(key);
    answers.set(key, v);
    return v;
  }
  const v = make();
  answers.set(key, v);
  if (answers.size > ANSWERS_KEPT) answers.delete(answers.keys().next().value!);
  return v;
}

/**
 * Purpose: the largest of the project area's polygons, with its area in km² (Overpass is used for each polygon of up
 * to its limit, however many there are). Output: null when there are none.
 */
export function largestPolygon(
  polygons: readonly { name: string; ring: readonly LonLat[] }[],
): { name: string; km2: number } | null {
  let best: { name: string; km2: number } | null = null;
  for (const p of polygons) {
    const km2 = polygonsKm2([p]);
    if (!best || km2 > best.km2) best = { name: p.name, km2 };
  }
  return best;
}

/** Purpose: whether a box `[west, south, east, north]` overlaps any of the polygons. */
export function boxMeetsPolygons(
  box: readonly number[],
  polygons: readonly { ring: readonly LonLat[] }[],
): boolean {
  return polygons.some((p) => ringMeetsBox(p.ring, box));
}

/**
 * Purpose: fast point-in-area tests for points on rows, such as the cells of a population grid: the stretches
 * of each row inside the polygons are worked out once per latitude (scanline) and then looked up.
 */
export class AreaIndex {
  private readonly rows = new Map<number, number[]>();
  private readonly box: [number, number, number, number] | null;

  constructor(private readonly polygons: readonly { ring: readonly LonLat[] }[]) {
    this.box = polygonsBox(polygons);
  }

  /** Purpose: whether a point lies inside any polygon (even-odd per polygon). */
  contains(x: number, y: number): boolean {
    const b = this.box;
    if (!b || x < b[0] || x > b[2] || y < b[1] || y > b[3]) return false;
    let spans = this.rows.get(y);
    if (!spans) {
      spans = this.spans(y);
      if (this.rows.size > 20_000) this.rows.clear();
      this.rows.set(y, spans);
    }
    for (let i = 0; i + 1 < spans.length; i += 2) if (x >= spans[i]! && x < spans[i + 1]!) return true;
    return false;
  }

  /** The stretches `[x0, x1, x2, x3, ...]` of the row at latitude y inside each polygon. */
  private spans(y: number): number[] {
    const out: number[] = [];
    for (const p of this.polygons) {
      const xs: number[] = [];
      const r = p.ring;
      for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
        const [xi, yi] = r[i]!;
        const [xj, yj] = r[j]!;
        if (yi > y !== yj > y) xs.push(((xj - xi) * (y - yi)) / (yj - yi) + xi);
      }
      xs.sort((a, b) => a - b);
      out.push(...xs);
    }
    // Pairs from different polygons may overlap; each pair is tested on its own, so no merging is needed.
    return out;
  }
}

/**
 * Purpose: the polygons as a GeoJSON MultiPolygon feature, the file `osmium extract --polygon` reads.
 */
export function polygonsGeoJson(polygons: readonly { ring: readonly LonLat[] }[]): string {
  return JSON.stringify({
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        properties: {},
        geometry: {
          type: "MultiPolygon",
          coordinates: polygons.map((p) => [p.ring.map(([x, y]) => [x, y])]),
        },
      },
    ],
  });
}

/**
 * Purpose: whether the polygons of an earlier import cover the area now: each polygon is one of the earlier
 * ones, or every corner of it lies in one of them.
 * Method: the earlier rings are banded once (`bandRing`), so a corner is tested against the few edges near it:
 * testing every corner against every edge took 67 s for 50 polygons of 2,000 corners edited after the import.
 */
export function polygonsCover(
  earlier: readonly { ring: readonly LonLat[] }[],
  now: readonly { ring: readonly LonLat[] }[],
): boolean {
  if (!earlier.length) return false;
  const same = (a: readonly LonLat[], b: readonly LonLat[]) =>
    a.length === b.length && a.every((p, i) => p[0] === b[i]![0] && p[1] === b[i]![1]);
  let banded: ReturnType<typeof bandRing>[] | null = null;
  return now.every((p) => {
    if (earlier.some((e) => same(e.ring, p.ring))) return true;
    banded ??= earlier.map((e) => bandRing(e.ring));
    const rings = banded;
    return p.ring.every(([x, y]) => rings.some((r) => inBandedRing(r, x, y)));
  });
}
