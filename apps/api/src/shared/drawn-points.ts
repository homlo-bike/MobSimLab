/**
 * Every point drawn in a project, read from its saved drawings: the street lines, the road depots, the GIS
 * regions, the cargo bike route, the plugin lines (ferries and other modes) and the railway design. Used by the
 * API (the area of a project saved without one) and the web app (where the map opens), see README.md here.
 */
import type { LonLat } from "./rings";

const isLonLat = (p: unknown): p is LonLat =>
  Array.isArray(p) &&
  p.length >= 2 &&
  typeof p[0] === "number" &&
  typeof p[1] === "number" &&
  Number.isFinite(p[0]) &&
  Number.isFinite(p[1]) &&
  Math.abs(p[0]) <= 180 &&
  Math.abs(p[1]) <= 90;

const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const obj = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};

/**
 * Purpose: every drawn point of a project's drawings, in degrees.
 * Inputs: the drawing documents by kind (as saved), and how to turn the railway's points into degrees: they are
 * stored in metres on a transverse Mercator centred on the railway's origin (crates/rail-design/src/proj.rs).
 * Output: the points; malformed parts are skipped.
 */
export function drawnPoints(
  docs: Partial<Record<string, unknown>>,
  railToDegrees: (origin: LonLat, xy: [number, number][]) => LonLat[],
): LonLat[] {
  const out: LonLat[] = [];
  const add = (p: unknown) => {
    if (isLonLat(p)) out.push([p[0], p[1]]);
  };
  for (const line of arr(obj(docs["street-lines"]).lines))
    for (const pt of arr(obj(line).points)) add(obj(pt).lonlat);
  for (const d of arr(obj(docs.depots).depots)) {
    const depot = obj(d);
    arr(depot.boundary).forEach(add);
    for (const g of arr(depot.gates)) add(obj(g).lonlat);
    for (const z of arr(depot.zones)) arr(obj(z).ring).forEach(add);
  }
  for (const r of arr(obj(docs.regions).regions)) arr(obj(r).ring).forEach(add);
  const bike = obj(docs["cargo-bike"]);
  add(bike.start);
  add(bike.destination);
  for (const t of Object.values(obj(obj(docs["plugin-lines"]).tools)))
    for (const s of arr(obj(obj(t).line).stops)) add(obj(s).lonlat);
  const rail = obj(docs.railway);
  if (isLonLat(rail.origin)) {
    const xy: [number, number][] = [];
    const addXy = (o: unknown) => {
      const p = obj(o);
      if (typeof p.x === "number" && typeof p.y === "number" && Number.isFinite(p.x) && Number.isFinite(p.y))
        xy.push([p.x, p.y]);
    };
    arr(rail.stations).forEach(addXy);
    for (const t of arr(rail.tracks)) {
      const track = obj(t);
      arr(track.points).forEach(addXy);
      for (const a of [track.start, track.end]) if (obj(a).type === "free") addXy(a);
    }
    if (xy.length) railToDegrees([rail.origin[0], rail.origin[1]], xy).forEach(add);
  }
  return out;
}
