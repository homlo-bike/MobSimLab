/**
 * Accessibility to opportunities by public transport (#287): for every demand zone, how many jobs, schools,
 * universities, hospitals, clinics and uploaded destinations can be reached by public transport and walking
 * within 30, 45 and 60 minutes (the cumulative opportunities measure, Geurs and van Wee 2004), before the
 * scenario (the existing network imported from GTFS, or walking only) and after it (the project's lines and
 * the existing network). Times are door to door from the zone's centre to the centre of each other zone,
 * averaged over departures every 10 minutes from 07:00 to 09:00.
 */
import type { BundleZone } from "../demand/bundle";
import { metres } from "../demand/zones";
import type { LonLat, Settings, Timetable } from "../journey-planner/types";

/** Departures the counts are averaged over: every 10 minutes from 07:00 to 09:00. */
export const ACCESS_DEPARTURES_S: readonly number[] = Array.from(
  { length: 13 },
  (_, i) => 7 * 3600 + i * 600,
);

/** Travel time limits, minutes. */
export const LIMITS_MIN = [30, 45, 60] as const;
export type LimitIndex = 0 | 1 | 2;

/**
 * Kinds of opportunity from the demand zones (OpenStreetMap buildings and places): shopping is the zones' retail
 * jobs.
 */
export const ZONE_KINDS = ["jobs", "shopping", "schools", "universities", "hospitals", "clinics"] as const;
export type ZoneKind = (typeof ZONE_KINDS)[number];

/** Categories of the destination points planners add on the map. */
export const POINT_CATEGORIES = ["health", "education", "work", "shopping", "leisure", "other"] as const;
export type PointCategory = (typeof POINT_CATEGORIES)[number];

/** A destination point added on the map, saved in the `demand` drawing. */
export interface AccessPoint {
  id: string;
  at: LonLat;
  category: PointCategory;
  description: string;
}

/**
 * Purpose: the destinations the measure counts besides the zones' own: the points added on the map (one
 * category each, in the order of `POINT_CATEGORIES`) and any destinations uploaded before (by agents too).
 * Inputs: the points, the uploaded layer, and the name a category is shown by.
 * Output: one destinations layer, or null when there are none.
 */
export function mergedDestinations(
  points: readonly AccessPoint[] | undefined,
  uploaded: DestinationsDoc | null | undefined,
  categoryName: (c: PointCategory) => string,
): DestinationsDoc | null {
  const used = POINT_CATEGORIES.filter((c) => points?.some((p) => p.category === c));
  if (!used.length) return uploaded ?? null;
  const kinds = [...used.map(categoryName), ...(uploaded?.kinds ?? [])];
  const out: DestinationsDoc["points"] = (points ?? []).map((p) => [
    p.at[0],
    p.at[1],
    used.indexOf(p.category),
    1,
  ]);
  for (const [lon, lat, k, n] of uploaded?.points ?? []) out.push([lon, lat, k + used.length, n]);
  return { name: uploaded?.name ?? "", kinds, points: out };
}

/** An opportunity kind: one of the zones' own, or `up:<n>`, the n-th category of the uploaded layer. */
export type Kind = ZoneKind | `up:${number}`;

/** The uploaded destinations, saved in the `demand` drawing. */
export interface DestinationsDoc {
  /** The file name it came from. */
  name: string;
  /** Category names; a point's third number is its index here. */
  kinds: string[];
  /** `[lon, lat, category index, count]`. */
  points: [number, number, number, number][];
}

/** Most points and categories kept from an upload. */
export const MAX_DESTINATIONS = 10_000;
export const MAX_DESTINATION_KINDS = 12;

/** A zone as the measure needs it. */
export interface AccessZone {
  id: string;
  name: string;
  at: LonLat;
  ring: LonLat[];
  population: number;
  /** Average walk within the zone to its centre, s. */
  innerS: number;
  /** Opportunities by kind. */
  opp: Record<string, number>;
}

/** Walking for the measure: the journey planner's settings. */
export interface AccessWalk {
  kmh: number;
  detour: number;
  /** Longest walk from a stop to a zone's centre, straight-line metres. */
  maxEgressM: number;
}

/** Purpose: the walking the measure uses, from the planner settings the project set (else the library's). */
export function accessWalk(s: Partial<Settings>): AccessWalk {
  return {
    kmh: s.walk_speed_kmh && s.walk_speed_kmh > 0 ? s.walk_speed_kmh : 4.5,
    detour: s.walk_detour_factor && s.walk_detour_factor > 0 ? s.walk_detour_factor : 1.3,
    maxEgressM: s.max_access_m && s.max_access_m > 0 ? s.max_access_m : 1000,
  };
}

/** Purpose: seconds on foot for a straight-line distance. */
export function walkS(m: number, w: AccessWalk): number {
  return (m * w.detour) / (w.kmh / 3.6);
}

/**
 * Purpose: the kinds of opportunity counted: the zone kinds chosen (all by default), then each category of the
 * other destinations.
 */
export function kindsOf(
  dest: DestinationsDoc | null | undefined,
  chosen: readonly ZoneKind[] = ZONE_KINDS,
): Kind[] {
  return [
    ...ZONE_KINDS.filter((k) => chosen.includes(k)),
    ...(dest?.kinds ?? []).map((_, i) => `up:${i}` as const),
  ];
}

/** Purpose: which zone holds a point (the ring test), or -1. */
function inRing(p: LonLat, ring: readonly LonLat[]): boolean {
  let hit = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]!;
    const [xj, yj] = ring[j]!;
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi || 1e-12) + xi) hit = !hit;
  }
  return hit;
}

/** Cells the zones' boxes are filed in, degrees. */
const RING_CELL_DEG = 0.01;
/** A zone over more cells than this is not filed in them. */
const MAX_RING_CELLS = 2_500;

/**
 * Purpose: a finder of the first zone (in their order) whose ring holds a point, as a search through every zone
 * would find it, but testing only the zones whose box takes in the point's cell: tens of thousands of uploaded
 * destinations against thousands of zones took seconds.
 */
function ringFinder(zones: readonly AccessZone[]): (p: LonLat) => AccessZone | undefined {
  const cells = new Map<string, number[]>();
  const boxes: [number, number, number, number][] = [];
  const big: number[] = [];
  zones.forEach((z, i) => {
    let [w, s, e, n] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const [x, y] of z.ring)
      [w, s, e, n] = [Math.min(w, x), Math.min(s, y), Math.max(e, x), Math.max(n, y)];
    boxes.push([w, s, e, n]);
    if (z.ring.length < 4) return;
    const [x0, x1] = [Math.floor(w / RING_CELL_DEG), Math.floor(e / RING_CELL_DEG)];
    const [y0, y1] = [Math.floor(s / RING_CELL_DEG), Math.floor(n / RING_CELL_DEG)];
    // A zone of many cells (a whole region) is tested for every point instead of filed in each.
    if ((x1 - x0 + 1) * (y1 - y0 + 1) > MAX_RING_CELLS) {
      big.push(i);
      return;
    }
    for (let cx = x0; cx <= x1; cx++)
      for (let cy = y0; cy <= y1; cy++) {
        const key = `${cx},${cy}`;
        const at = cells.get(key);
        if (at) at.push(i);
        else cells.set(key, [i]);
      }
  });
  return (p) => {
    const filed = cells.get(`${Math.floor(p[0] / RING_CELL_DEG)},${Math.floor(p[1] / RING_CELL_DEG)}`) ?? [];
    // In the zones' order, so the first that holds the point is the one a search through them all finds.
    const near = big.length ? [...filed, ...big].sort((a, b) => a - b) : filed;
    for (const i of near) {
      const [w, s, e, n] = boxes[i]!;
      if (p[0] < w || p[0] > e || p[1] < s || p[1] > n) continue;
      if (inRing(p, zones[i]!.ring)) return zones[i];
    }
    return undefined;
  };
}

/**
 * Purpose: the zones as the measure needs them: the demand model's estimated values (jobs are retail and
 * other jobs), plus the uploaded destinations in the zone that holds each point. Points outside every zone
 * are counted in `outside`.
 */
export function accessZones(
  zones: readonly BundleZone[],
  rings: ReadonlyMap<string, LonLat[]>,
  dest: DestinationsDoc | null | undefined,
  walk: AccessWalk,
): { zones: AccessZone[]; outside: number } {
  const out = zones.map((z): AccessZone => {
    // The average distance to the centre of a disc of the zone's area is two thirds of its radius.
    const r = Math.sqrt((Math.max(0, z.area_km2) * 1e6) / Math.PI);
    const opp: Record<string, number> = {
      jobs: z.retail_jobs + z.other_jobs,
      shopping: z.retail_jobs,
      schools: z.schools,
      universities: z.universities,
      hospitals: z.hospitals,
      clinics: z.clinics,
    };
    dest?.kinds.forEach((_, i) => (opp[`up:${i}`] = 0));
    return {
      id: z.id,
      name: z.name,
      at: z.centroid,
      ring: rings.get(z.id) ?? [],
      population: z.population,
      innerS: walkS((2 / 3) * r, walk),
      opp,
    };
  });
  let outside = 0;
  if (dest) {
    const holding = ringFinder(out);
    for (const [lon, lat, k, n] of dest.points) {
      const z = holding([lon, lat]);
      if (!z) {
        outside++;
        continue;
      }
      const key = `up:${k}`;
      if (key in z.opp) z.opp[key] = (z.opp[key] ?? 0) + n;
    }
  }
  return { zones: out, outside };
}

/**
 * Purpose: read uploaded destinations from GeoJSON: points (and the middle of lines and areas), each in the
 * category named by its `category`, `kind`, `type` or `amenity` property, counted by its `count`, `jobs`,
 * `capacity`, `weight` or `value` (1 when none). Output: the destinations, or an error key.
 */
export function destinationsFromGeoJson(
  text: string,
  name: string,
): { doc: DestinationsDoc; skipped: number } | { error: "acc.upload.notGeoJson" | "acc.upload.noPoints" } {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { error: "acc.upload.notGeoJson" };
  }
  const features: unknown[] =
    data && typeof data === "object" && Array.isArray((data as { features?: unknown }).features)
      ? (data as { features: unknown[] }).features
      : data && typeof data === "object" && (data as { type?: unknown }).type === "Feature"
        ? [data]
        : [];
  if (!features.length) return { error: "acc.upload.notGeoJson" };
  const kinds: string[] = [];
  const points: DestinationsDoc["points"] = [];
  let skipped = 0;
  for (const f of features) {
    const g = (f as { geometry?: { type?: string; coordinates?: unknown } }).geometry;
    const props = ((f as { properties?: Record<string, unknown> }).properties ?? {}) as Record<
      string,
      unknown
    >;
    const at = pointOf(g);
    if (!at || points.length >= MAX_DESTINATIONS) {
      skipped++;
      continue;
    }
    const label = ["category", "kind", "type", "amenity"]
      .map((k) => props[k])
      .find((v) => typeof v === "string" && v.trim());
    const kind = typeof label === "string" ? label.trim().slice(0, 60) : name.replace(/\.[^.]*$/, "");
    let k = kinds.indexOf(kind);
    if (k < 0) {
      if (kinds.length >= MAX_DESTINATION_KINDS) {
        skipped++;
        continue;
      }
      k = kinds.push(kind) - 1;
    }
    const w = ["count", "jobs", "capacity", "weight", "value"]
      .map((x) => props[x])
      .map((v) => (typeof v === "string" ? Number(v) : v))
      .find((v) => typeof v === "number" && Number.isFinite(v) && v >= 0);
    points.push([round6(at[0]), round6(at[1]), k, typeof w === "number" ? w : 1]);
  }
  if (!points.length) return { error: "acc.upload.noPoints" };
  return { doc: { name: name.slice(0, 200), kinds, points }, skipped };
}

const round6 = (v: number) => Math.round(v * 1e6) / 1e6;

/** Purpose: a point for a geometry: itself, or the average of its first ring or line. */
function pointOf(g: { type?: string; coordinates?: unknown } | undefined): LonLat | null {
  if (!g) return null;
  const ok = (p: unknown): p is LonLat =>
    Array.isArray(p) &&
    typeof p[0] === "number" &&
    typeof p[1] === "number" &&
    Math.abs(p[0]) <= 180 &&
    Math.abs(p[1]) <= 90;
  const mean = (ps: unknown): LonLat | null => {
    if (!Array.isArray(ps)) return null;
    const good = ps.filter(ok);
    if (!good.length) return null;
    return [
      good.reduce((s, p) => s + p[0], 0) / good.length,
      good.reduce((s, p) => s + p[1], 0) / good.length,
    ];
  };
  const c = g.coordinates;
  switch (g.type) {
    case "Point":
      return ok(c) ? c : null;
    case "MultiPoint":
    case "LineString":
      return mean(c);
    case "Polygon":
    case "MultiLineString":
      return Array.isArray(c) ? mean(c[0]) : null;
    case "MultiPolygon":
      return Array.isArray(c) && Array.isArray(c[0]) ? mean(c[0][0]) : null;
    default:
      return null;
  }
}

/** For each zone, the stops within the longest walk of its centre and the walk from each, s. */
export type Egress = { stop: number; s: number }[][];

/** Purpose: the stops (by index in `stops`) a zone's centre can be reached from on foot, with the walk. */
export function egressOf(
  zones: readonly AccessZone[],
  stops: readonly (LonLat | null)[],
  w: AccessWalk,
): Egress {
  // The stops in cells as wide as the longest walk (east–west at the latitude furthest from the equator, where
  // a degree is shortest), so each zone measures only the stops of the 3×3 cells round it, not every stop.
  let cosMin = 1;
  for (const p of stops) if (p) cosMin = Math.min(cosMin, Math.cos((p[1] * Math.PI) / 180));
  for (const z of zones) cosMin = Math.min(cosMin, Math.cos((z.at[1] * Math.PI) / 180));
  const reach = Math.max(1, w.maxEgressM) * 1.01;
  const [dx, dy] = [reach / (111_320 * Math.max(0.01, cosMin)), reach / 110_574];
  const cells = new Map<string, number[]>();
  stops.forEach((p, k) => {
    if (!p) return;
    const key = `${Math.floor(p[0] / dx)},${Math.floor(p[1] / dy)}`;
    const at = cells.get(key);
    if (at) at.push(k);
    else cells.set(key, [k]);
  });
  return zones.map((z) => {
    const [cx, cy] = [Math.floor(z.at[0] / dx), Math.floor(z.at[1] / dy)];
    const near: number[] = [];
    for (let i = -1; i <= 1; i++)
      for (let j = -1; j <= 1; j++) near.push(...(cells.get(`${cx + i},${cy + j}`) ?? []));
    // In the stops' order, as when every stop was measured.
    near.sort((a, b) => a - b);
    const out: { stop: number; s: number }[] = [];
    for (const k of near) {
      const m = metres(stops[k]!, z.at);
      if (m <= w.maxEgressM) out.push({ stop: k, s: walkS(m, w) });
    }
    return out;
  });
}

/** The walks from stops to each zone in flat arrays: zone j's are `from[j]` to `from[j + 1]`. */
interface FlatEgress {
  from: Int32Array;
  stop: Int32Array;
  s: Float64Array;
}

const flatKept = new WeakMap<Egress, FlatEgress>();

/** Purpose: `egress` in flat arrays, made once per egress (it is read for every zone at every departure). */
function flatEgress(egress: Egress, n: number): FlatEgress {
  const kept = flatKept.get(egress);
  if (kept && kept.from.length === n + 1) return kept;
  const from = new Int32Array(n + 1);
  for (let j = 0; j < n; j++) from[j + 1] = from[j]! + (egress[j]?.length ?? 0);
  const stop = new Int32Array(from[n]!);
  const s = new Float64Array(from[n]!);
  for (let j = 0; j < n; j++)
    (egress[j] ?? []).forEach((e, x) => {
      stop[from[j]! + x] = e.stop;
      s[from[j]! + x] = e.s;
    });
  const flat = { from, stop, s };
  flatKept.set(egress, flat);
  return flat;
}

/** What a zone reaches: by kind, the average count within each limit (30, 45, 60 minutes). */
export type Reached = Record<string, [number, number, number]>;

/**
 * Purpose: what zone `i` reaches, averaged over the departures. The time to another zone is the faster of
 * walking all the way and the earliest arrival at a stop near it (`arrivals`, seconds after midnight per stop,
 * -1 or below where not reached) plus the walk from that stop; the own zone is the walk within it.
 * Inputs: `arrivals` one list per departure in `t0s`, or empty for walking only.
 */
export function reachedFrom(
  i: number,
  zones: readonly AccessZone[],
  kinds: readonly Kind[],
  egress: Egress,
  t0s: readonly number[],
  arrivals: readonly ArrayLike<number>[],
  w: AccessWalk,
): Reached {
  const n = zones.length;
  const sums: Reached = Object.fromEntries(kinds.map((k) => [k, [0, 0, 0]]));
  const limits = LIMITS_MIN.map((m) => m * 60);
  const [l0, l1, l2] = [limits[0]!, limits[1]!, limits[2]!];
  const walkTo = zones.map((z, j) => (j === i ? z.innerS : walkS(metres(zones[i]!.at, z.at), w)));
  // The counts by zone and kind, and the sums by kind, in flat arrays: read for every zone at every departure,
  // a lookup by name each time cost more than the rest (the sums are added in the same order, so they are the
  // same to the last digit).
  const nk = kinds.length;
  const opp = new Float64Array(n * nk);
  for (let j = 0; j < n; j++) for (let k = 0; k < nk; k++) opp[j * nk + k] = zones[j]!.opp[kinds[k]!] ?? 0;
  const acc = kinds.map((): [number, number, number] => [0, 0, 0]);
  const flat = flatEgress(egress, n);
  const rounds = arrivals.length ? arrivals.length : 1;
  for (let d = 0; d < rounds; d++) {
    const arr = arrivals[d];
    const t0 = t0s[d] ?? 0;
    for (let j = 0; j < n; j++) {
      let t = walkTo[j]!;
      if (arr && j !== i)
        for (let e = flat.from[j]!; e < flat.from[j + 1]!; e++) {
          const a = arr[flat.stop[e]!]!;
          if (a >= 0) {
            const via = a - t0 + flat.s[e]!;
            if (via < t) t = via;
          }
        }
      if (t > l2) continue;
      for (let k = 0; k < nk; k++) {
        const v = opp[j * nk + k]!;
        if (!v) continue;
        const s = acc[k]!;
        if (t <= l0) s[0] += v;
        if (t <= l1) s[1] += v;
        s[2] += v;
      }
    }
  }
  kinds.forEach((k, x) => (sums[k] = acc[x]!));
  for (const k of kinds) {
    const s = sums[k]!;
    sums[k] = [s[0] / rounds, s[1] / rounds, s[2] / rounds];
  }
  return sums;
}

/** Totals over all zones for one kind and limit. */
export interface AccessTotal {
  /** Average reachable per resident, before and after. */
  before: number;
  after: number;
  /** Residents of zones that reach more after than before. */
  gaining: number;
  /** Residents of zones that reached none before and some after. */
  newly: number;
  population: number;
}

/** An improvement smaller than this (half an opportunity on average) is not counted as a gain. */
const GAIN_MIN = 0.5;

/** Purpose: whether a zone reaches more after than before. */
export function gains(before: number, after: number): boolean {
  return after - before >= GAIN_MIN;
}

/** Purpose: residents' average reach before and after, and the residents who gain, for a kind and limit. */
export function totals(
  zones: readonly AccessZone[],
  before: readonly Reached[],
  after: readonly Reached[],
  kind: Kind,
  limit: LimitIndex,
): AccessTotal {
  let pop = 0;
  let b = 0;
  let a = 0;
  let gaining = 0;
  let newly = 0;
  zones.forEach((z, i) => {
    const p = Math.max(0, z.population);
    const x = before[i]?.[kind]?.[limit] ?? 0;
    const y = after[i]?.[kind]?.[limit] ?? 0;
    pop += p;
    b += p * x;
    a += p * y;
    if (gains(x, y)) gaining += p;
    if (x < GAIN_MIN && y >= GAIN_MIN) newly += p;
  });
  return { before: pop ? b / pop : 0, after: pop ? a / pop : 0, gaining, newly, population: pop };
}

/** Purpose: the stops of a timetable by id, as points. */
export function stopPoints(tt: Timetable | null): Map<string, LonLat> {
  return new Map((tt?.stops ?? []).map((s) => [s.stop_id, [s.stop_lon, s.stop_lat] as LonLat]));
}
