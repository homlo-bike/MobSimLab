import { createHash } from "node:crypto";
import proj4 from "proj4";

/**
 * The drawn track of the project an agent scenario is linked to, as a graph a rail line can be laid along.
 *
 * A project's railway is saved as the railway tool's drawing (crates/rail-design `Network`): stations, tracks
 * from one station, switch or free end to another through their corner points, and switches at a chainage of
 * the track they sit on, all in metres on a transverse Mercator centred on the drawing's origin. The API does
 * not run the railway design engine, so the graph follows each track through its corner points: the engine's
 * curves cut those corners, so a line laid here is a little longer than the built centre line (well under 1 %
 * for railway curve radii), and a track ends at the station's centre, not at the end of its platforms.
 */

type LonLat = [number, number];
type Xy = [number, number];

interface Edge {
  to: string;
  /** The points from this node to `to`, both included, m. */
  path: Xy[];
  length: number;
}

/** A project's drawn railway as a graph. */
export interface ProjectTrack {
  /** Changes whenever the drawing's stations, tracks or switches change: part of what a line was routed from. */
  key: string;
  stations: { node: string; name: string; at: Xy }[];
  edges: Map<string, Edge[]>;
  toXy: (p: LonLat) => Xy;
  toLonLat: (p: Xy) => LonLat;
}

const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const obj = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const xyOf = (v: unknown): Xy | null => {
  const o = obj(v);
  const x = num(o.x);
  const y = num(o.y);
  return x === null || y === null ? null : [x, y];
};
const dist = (a: Xy, b: Xy) => Math.hypot(b[0] - a[0], b[1] - a[1]);
const lengthOf = (path: Xy[]) => path.slice(1).reduce((s, p, i) => s + dist(path[i]!, p), 0);

/** Purpose: the point at chainage `s` along a path (held within it), and the index of the point before it. */
function pointAt(path: Xy[], s: number): { at: Xy; after: number } {
  let left = Math.max(0, s);
  for (let i = 0; i + 1 < path.length; i++) {
    const d = dist(path[i]!, path[i + 1]!);
    if (left <= d && d > 0) {
      const f = left / d;
      return {
        at: [
          path[i]![0] + (path[i + 1]![0] - path[i]![0]) * f,
          path[i]![1] + (path[i + 1]![1] - path[i]![1]) * f,
        ],
        after: i,
      };
    }
    left -= d;
  }
  return { at: path[path.length - 1]!, after: Math.max(0, path.length - 2) };
}

/**
 * Purpose: the graph of a project's saved railway drawing, or null when there is none to follow (no drawing, no
 * origin, no track). Malformed parts of the drawing are skipped.
 */
export function projectTrack(railway: unknown): ProjectTrack | null {
  const doc = obj(railway);
  const origin = arr(doc.origin);
  const lon0 = num(origin[0]);
  const lat0 = num(origin[1]);
  if (lon0 === null || lat0 === null || Math.abs(lon0) > 180 || Math.abs(lat0) > 90) return null;
  const stationAt = new Map<number, Xy>();
  const stations: ProjectTrack["stations"] = [];
  for (const s of arr(doc.stations)) {
    const id = num(obj(s).id);
    const at = xyOf(s);
    if (id === null || !at) continue;
    stationAt.set(id, at);
    const name = obj(s).name;
    stations.push({ node: `s${id}`, name: typeof name === "string" ? name : "", at });
  }
  const tracks = new Map<number, Record<string, unknown>>();
  for (const t of arr(doc.tracks)) {
    const id = num(obj(t).id);
    if (id !== null) tracks.set(id, obj(t));
  }
  if (!tracks.size) return null;
  const switches = new Map<number, { track: number; s: number }>();
  for (const w of arr(doc.switches)) {
    const o = obj(w);
    const id = num(o.id);
    const track = num(o.track);
    const s = num(o.s);
    if (id !== null && track !== null && s !== null) switches.set(id, { track, s });
  }
  // Each track's path through its corner points. A track that starts at a switch starts on that switch's track,
  // which is worked out first (a switch on a track that hangs on itself is skipped).
  const paths = new Map<number, Xy[] | null>();
  const busy = new Set<number>();
  const switchAt = (id: number): Xy | null => {
    const w = switches.get(id);
    const host = w ? pathOf(w.track) : null;
    return w && host ? pointAt(host, w.s).at : null;
  };
  const anchorAt = (a: unknown): Xy | null => {
    const o = obj(a);
    if (o.type === "free") return xyOf(o);
    if (o.type === "station") return stationAt.get(num(o.station) ?? NaN) ?? null;
    if (o.type === "switch") return switchAt(num(o.switch) ?? NaN);
    return null;
  };
  function pathOf(id: number): Xy[] | null {
    if (paths.has(id)) return paths.get(id)!;
    const t = tracks.get(id);
    if (!t || busy.has(id)) return null;
    busy.add(id);
    const mid = arr(t.points)
      .map(xyOf)
      .filter((p): p is Xy => p !== null);
    const start = anchorAt(t.start);
    const end = t.end ? anchorAt(t.end) : null;
    busy.delete(id);
    const path = [...(start ? [start] : []), ...mid, ...(end ? [end] : [])];
    const out = path.length >= 2 ? path : null;
    paths.set(id, out);
    return out;
  }
  const edges = new Map<string, Edge[]>();
  const link = (a: string, b: string, path: Xy[]) => {
    const length = lengthOf(path);
    if (a === b || path.length < 2) return;
    edges.set(a, [...(edges.get(a) ?? []), { to: b, path, length }]);
    edges.set(b, [...(edges.get(b) ?? []), { to: a, path: [...path].reverse(), length }]);
  };
  // Free ends drawn onto the same spot are one node.
  const freeNode = (p: Xy) => `f${Math.round(p[0])}/${Math.round(p[1])}`;
  const nodeOf = (a: unknown, at: Xy): string => {
    const o = obj(a);
    if (o.type === "station" && stationAt.has(num(o.station) ?? NaN)) return `s${num(o.station)}`;
    if (o.type === "switch" && switches.has(num(o.switch) ?? NaN)) return `w${num(o.switch)}`;
    return freeNode(at);
  };
  for (const [id, t] of tracks) {
    const path = pathOf(id);
    if (!path) continue;
    // The track is cut at the switches that sit on it, in the order they come.
    const cuts = [...switches]
      .filter(([, w]) => w.track === id)
      .map(([wid, w]) => ({ node: `w${wid}`, s: Math.min(Math.max(0, w.s), lengthOf(path)) }))
      .sort((a, b) => a.s - b.s);
    let from = nodeOf(t.start, path[0]!);
    let rest = path;
    let done = 0;
    for (const c of cuts) {
      const { at, after } = pointAt(rest, c.s - done);
      link(from, c.node, [...rest.slice(0, after + 1), at]);
      rest = [at, ...rest.slice(after + 1)];
      done = c.s;
      from = c.node;
    }
    link(from, t.end ? nodeOf(t.end, path[path.length - 1]!) : freeNode(path[path.length - 1]!), rest);
  }
  if (!edges.size) return null;
  const tm = proj4(
    `+proj=tmerc +lat_0=${lat0} +lon_0=${lon0} +k=1 +x_0=0 +y_0=0 +ellps=WGS84 +units=m +no_defs`,
    "EPSG:4326",
  );
  const key = createHash("sha256")
    .update(JSON.stringify([doc.origin, doc.stations, doc.tracks, doc.switches]))
    .digest("base64url")
    .slice(0, 16);
  return {
    key,
    stations,
    edges,
    toXy: (p) => tm.inverse(p) as Xy,
    toLonLat: (p) => tm.forward(p) as LonLat,
  };
}

/** How far a scenario's station may lie from the drawing's station it stands for, m. */
export const STATION_MATCH_M = 500;

/** A line laid along the project's drawn track. */
export interface TrackRoute {
  /** The line from the first to the last station, in degrees. */
  coords: LonLat[];
  /** The length along the track between each two stations in turn, m. */
  legs_m: number[];
}

/**
 * Purpose: a line through some stations along the project's drawn track: for each two stations in turn, the
 * shortest way along the track between the drawing's stations they stand for.
 * Inputs: the track graph; the stations with their ids. Output: the route, or the reason there is none (a
 * station that is not at a station of the drawing, or two stations no track joins).
 */
export function routeAlongTrack(
  track: ProjectTrack,
  stops: { id: string; lon: number; lat: number }[],
): TrackRoute | { reason: string } {
  const nodes: string[] = [];
  for (const s of stops) {
    const at = track.toXy([s.lon, s.lat]);
    let best: { node: string; d: number } | null = null;
    for (const st of track.stations) {
      const d = dist(at, st.at);
      if (!best || d < best.d) best = { node: st.node, d };
    }
    if (!best || best.d > STATION_MATCH_M)
      return {
        reason:
          `station ${s.id} is not at a station of the project's railway drawing` +
          (best ? ` (the nearest is ${Math.round(best.d)} m away)` : ""),
      };
    nodes.push(best.node);
  }
  const coords: Xy[] = [];
  const legs: number[] = [];
  for (let i = 0; i + 1 < nodes.length; i++) {
    const leg = shortest(track, nodes[i]!, nodes[i + 1]!);
    if (!leg)
      return {
        reason: `no drawn track joins ${stops[i]!.id} and ${stops[i + 1]!.id} in the project's railway drawing`,
      };
    coords.push(...(coords.length ? leg.path.slice(1) : leg.path));
    legs.push(leg.length);
  }
  return { coords: coords.map(track.toLonLat), legs_m: legs };
}

/** Purpose: the shortest way along the track from one node to another (Dijkstra), or null when none joins them. */
function shortest(track: ProjectTrack, from: string, to: string): { path: Xy[]; length: number } | null {
  if (from === to) {
    const at = track.stations.find((s) => s.node === from)?.at;
    return at ? { path: [at, at], length: 0 } : null;
  }
  const best = new Map<string, number>([[from, 0]]);
  const via = new Map<string, { from: string; edge: Edge }>();
  const open = new Set<string>([from]);
  while (open.size) {
    let node = "";
    let d = Infinity;
    for (const n of open)
      if (best.get(n)! < d) {
        node = n;
        d = best.get(n)!;
      }
    open.delete(node);
    if (node === to) break;
    for (const e of track.edges.get(node) ?? []) {
      const nd = d + e.length;
      if (nd < (best.get(e.to) ?? Infinity)) {
        best.set(e.to, nd);
        via.set(e.to, { from: node, edge: e });
        open.add(e.to);
      }
    }
  }
  if (!via.has(to)) return null;
  const parts: Xy[][] = [];
  for (let n = to; n !== from; n = via.get(n)!.from) parts.unshift(via.get(n)!.edge.path);
  const path = parts.flatMap((p, i) => (i ? p.slice(1) : p));
  return { path, length: best.get(to)! };
}
