import { inArea, type LonLat } from "./api";

/**
 * What lies outside the project area (large-area projects, step 2): drawn lines, stations and depots with a part
 * outside every polygon, where there is no map data. The notifications button lists them as warnings; the planner
 * extends the area to fix them.
 */

/** A drawing with a part outside the project area. */
export interface OutsideDrawing {
  kind: "streetLine" | "pluginLine" | "railway" | "depot" | "cargoBike";
  name: string;
}

interface Docs {
  streetLines?: {
    lines?: { name?: string; points?: { lonlat?: LonLat }[]; view?: { legs?: { coords?: LonLat[] }[] } }[];
  } | null;
  railway?: {
    origin?: LonLat;
    stations?: { id?: number; x: number; y: number }[];
    tracks?: {
      points?: { x: number; y: number }[];
      osm_ways?: number[];
      start?: { type: string; station?: number };
      end?: { type: string; station?: number } | null;
    }[];
  } | null;
  depots?: { depots?: { name?: string; boundary?: LonLat[] }[] } | null;
  cargoBike?: { start?: LonLat | null; destination?: LonLat | null } | null;
  /** The "plugin-lines" drawing: ferry, cable car and people mover lines by key (`ferry`, `ferry-2`, `cable-car`…). */
  pluginLines?: { tools?: Record<string, { doc?: unknown; line?: { name?: string } | null }> } | null;
}

const obj = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" ? (v as Record<string, unknown>) : {};
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const lonLat = (v: unknown): LonLat | undefined =>
  Array.isArray(v) && v.length >= 2 && typeof v[0] === "number" && typeof v[1] === "number"
    ? [v[0], v[1]]
    : undefined;

/** Purpose: the points of a plugin line's drawing: ferry piers, via points and speed zones, ropeway stations. */
function pluginPoints(doc: unknown): (LonLat | undefined)[] {
  const d = obj(doc);
  const pts: (LonLat | undefined)[] = [];
  for (const p of arr(d.piers)) pts.push(lonLat(obj(p).lonlat));
  for (const c of arr(d.calls)) for (const v of arr(obj(c).via)) pts.push(lonLat(v));
  for (const z of arr(d.zones)) for (const v of arr(obj(z).ring)) pts.push(lonLat(v));
  for (const st of arr(d.stations)) pts.push(lonLat(obj(st).lonlat));
  return pts;
}

const RAD = Math.PI / 180;

// Transverse Mercator on the WGS 84 ellipsoid, as crates/rail-design/src/proj.rs (Krüger series to fourth
// order in n, Karney 2011). A sphere put Damascus Qadam's trains 200–300 m east of their tracks, 167 km
// from the Syria test's origin (retest 2026-12-08).
const A = 6_378_137;
const F = 1 / 298.257_223_563;
const N = F / (2 - F);
const N2 = N * N;
const N3 = N2 * N;
const N4 = N3 * N;
const A_HAT = (A / (1 + N)) * (1 + N2 / 4 + (N2 * N2) / 64);
const ALPHA = [
  N / 2 - (2 * N2) / 3 + (5 * N3) / 16 + (41 * N4) / 180,
  (13 * N2) / 48 - (3 * N3) / 5 + (557 * N4) / 1440,
  (61 * N3) / 240 - (103 * N4) / 140,
  (49561 * N4) / 161280,
];
const BETA = [
  N / 2 - (2 * N2) / 3 + (37 * N3) / 96 - N4 / 360,
  N2 / 48 + N3 / 15 - (437 * N4) / 1440,
  (17 * N3) / 480 - (37 * N4) / 840,
  (4397 * N4) / 161280,
];
const DELTA = [
  2 * N - (2 * N2) / 3 - 2 * N3 + (116 * N4) / 45,
  (7 * N2) / 3 - (8 * N3) / 5 - (227 * N4) / 45,
  (56 * N3) / 15 - (136 * N4) / 35,
  (4279 * N4) / 630,
];
const E2N = (2 * Math.sqrt(N)) / (1 + N);

/** Purpose: the northing of a latitude on the central meridian, m (the origin's, for local y). */
function northing(lat: number): number {
  const phi = lat * RAD;
  const t = Math.sinh(Math.atanh(Math.sin(phi)) - E2N * Math.atanh(E2N * Math.sin(phi)));
  const xi = Math.atan2(t, 1);
  let n = xi;
  ALPHA.forEach((a, j) => {
    n += a * Math.sin(2 * (j + 1) * xi);
  });
  return A_HAT * n;
}

/** The origins' northings, worked out once each. */
const northings = new Map<number, number>();

/**
 * Purpose: a point of the railway design (metres east and north on a transverse Mercator round its origin, as
 * crates/rail-design/src/proj.rs) back in degrees, the way the rail engine does it.
 */
export function railLonLat(origin: LonLat, x: number, y: number): LonLat {
  let n0 = northings.get(origin[1]);
  if (n0 === undefined) {
    n0 = northing(origin[1]);
    northings.set(origin[1], n0);
  }
  const xi = (y + n0) / A_HAT;
  const eta = x / A_HAT;
  let xi1 = xi;
  let eta1 = eta;
  BETA.forEach((b, j) => {
    const k = 2 * (j + 1);
    xi1 -= b * Math.sin(k * xi) * Math.cosh(k * eta);
    eta1 -= b * Math.cos(k * xi) * Math.sinh(k * eta);
  });
  const chi = Math.asin(Math.sin(xi1) / Math.cosh(eta1));
  let phi = chi;
  DELTA.forEach((d, j) => {
    phi += d * Math.sin(2 * (j + 1) * chi);
  });
  const lam = Math.atan2(Math.sinh(eta1), Math.cos(xi1));
  return [origin[0] + lam / RAD, phi / RAD];
}

/**
 * Purpose: the drawings with a point outside every polygon of the project area (tracks taken over from OSM left
 * out). Inputs: the drawing documents and the polygons. Output: empty without polygons (no area yet) or when all is
 * inside.
 */
export function outsideDrawings(
  docs: Docs,
  polygons: readonly { ring: readonly LonLat[] }[],
): OutsideDrawing[] {
  if (!polygons.length) return [];
  const out: OutsideDrawing[] = [];
  const outside = (ps: readonly (LonLat | null | undefined)[]) =>
    ps.some((p) => !!p && Number.isFinite(p[0]) && Number.isFinite(p[1]) && !inArea(p, polygons));
  for (const line of docs.streetLines?.lines ?? []) {
    const pts: (LonLat | undefined)[] = (line.points ?? []).map((p) => p.lonlat);
    for (const leg of line.view?.legs ?? []) pts.push(...(leg.coords ?? []));
    if (outside(pts)) out.push({ kind: "streetLine", name: line.name ?? "" });
  }
  for (const [key, t] of Object.entries(docs.pluginLines?.tools ?? {}))
    if (outside(pluginPoints(t.doc))) out.push({ kind: "pluginLine", name: t.line?.name || key });
  const rail = docs.railway;
  if (rail?.origin) {
    // Tracks taken over from OpenStreetMap are kept whole where they leave the area (decided 9 Dec, kept 14 Dec,
    // O27): taking them over is not drawing outside it.
    const taken = (t: { osm_ways?: number[] }) => !!t.osm_ways?.length;
    const drawn = (rail.tracks ?? []).filter((t) => !taken(t));
    // So are the stations on them, taken over with them.
    const at = (id: number | undefined) =>
      (rail.tracks ?? []).filter((t) =>
        [t.start, t.end].some((a) => a?.type === "station" && a.station === id),
      );
    const stations = (rail.stations ?? []).filter((st) => {
      const on = at(st.id);
      return !on.length || !on.every(taken);
    });
    const xy = [...stations, ...drawn.flatMap((t) => t.points ?? [])];
    if (outside(xy.map((p) => railLonLat(rail.origin!, p.x, p.y)))) out.push({ kind: "railway", name: "" });
  }
  for (const d of docs.depots?.depots ?? [])
    if (outside(d.boundary ?? [])) out.push({ kind: "depot", name: d.name ?? "" });
  const bike = docs.cargoBike;
  if (bike && outside([bike.start, bike.destination])) out.push({ kind: "cargoBike", name: "" });
  return out;
}
