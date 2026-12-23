/**
 * Where a ride runs on the map: along the street line's routed legs, along the railway's tracks between its
 * two stations, or along a ferry's way over the water. Rides of imported feeds and of cable cars stay straight
 * lines between stops.
 */
import type { LineView } from "../street-lines/types";
import type { PluginLineInput } from "./network";
import type { Leg, LonLat } from "./types";

type Ride = Extract<Leg, { type: "ride" }>;

/** What rides are drawn along. */
export interface RideSources {
  /** Street lines by the route id they have in the planner's timetable. */
  street: ReadonlyMap<string, LineView>;
  /** Centre lines of the railway's tracks. */
  tracks: readonly (readonly LonLat[])[];
  /** Plugin tools' lines that know their way between stops (ferries), by route id (`plugin:<line id>`). */
  plugin?: ReadonlyMap<string, PluginLineInput>;
}

export const NO_RIDE_SOURCES: RideSources = { street: new Map(), tracks: [] };

/** Rail stations further than this from any track are not put on one, m. */
const MAX_TO_TRACK_M = 150;
/** Track ends closer than this are one point, m. */
const JOIN_M = 3;

const metres = (lat: number): [number, number] => [111_320 * Math.cos((lat * Math.PI) / 180), 111_320];

/**
 * Purpose: the path of a street line between two of its points, along its routed legs in driving order.
 * Output: `null` when no direction of the line runs from the one to the other.
 */
export function streetRidePath(view: LineView, from: number, to: number): LonLat[] | null {
  const dirs = view.directions.length ? view.directions.map((d) => d.legs) : [view.legs.map((l) => l.index)];
  let best: LonLat[] | null = null;
  for (const legs of dirs) {
    for (let start = 0; start < legs.length; start++) {
      if (view.legs[legs[start]!]?.from !== from) continue;
      const path: LonLat[] = [];
      for (let i = start; i < legs.length; i++) {
        const leg = view.legs[legs[i]!];
        if (!leg) break;
        path.push(...(path.length ? leg.coords.slice(1) : leg.coords));
        if (leg.to === to) {
          if (path.length >= 2 && (!best || path.length < best.length)) best = path;
          break;
        }
      }
    }
  }
  return best;
}

interface OnTrack {
  track: number;
  /** Index of the segment the point is on, and how far along it (0 to 1). */
  seg: number;
  t: number;
  point: LonLat;
  dist: number;
}

/** Size of the cells the track segments are filed in, m: a point looks only at the cells within reach. */
const SEG_CELL_M = 500;

/**
 * What the ride paths of one railway share, built once for its tracks rather than for every ride: the track
 * ends joined into nodes, the tracks touching each node, the tracks' lengths, and the segments filed in cells.
 * A national network has thousands of tracks, and the crowding map asks for a path for every pair of stations.
 */
interface TrackGraph {
  /** Metres a degree east (at the network's latitude furthest from the equator) and north, for the cells. */
  cx: number;
  ky: number;
  ends: (readonly [number, number] | null)[];
  touching: number[][];
  lengths: number[];
  nodeCount: number;
  /** Segments by cell (`x,y` of `SEG_CELL_M` cells), as track × 2^20 + segment, in track and segment order. */
  cells: Map<string, number[]>;
}

const graphs = new WeakMap<readonly (readonly LonLat[])[], TrackGraph>();

/** Purpose: the shared graph of a railway's tracks, measured at the latitude of `near` (made once per tracks). */
function trackGraph(tracks: readonly (readonly LonLat[])[], near: LonLat): TrackGraph {
  const kept = graphs.get(tracks);
  if (kept) return kept;
  const [kx, ky] = metres(near[1]);
  // Nodes: the ends of every track, ends close together being one.
  const nodes: LonLat[] = [];
  // Ends in a grid of `JOIN_M` cells, so finding a near one looks at the 3×3 cells around it only.
  const grid = new Map<string, number[]>();
  const cell = (p: LonLat): [number, number] => [
    Math.floor((p[0] * kx) / JOIN_M),
    Math.floor((p[1] * ky) / JOIN_M),
  ];
  const nodeOf = (p: LonLat): number => {
    const [cx, cy] = cell(p);
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        for (const i of grid.get(`${cx + dx},${cy + dy}`) ?? [])
          if (Math.hypot((nodes[i]![0] - p[0]) * kx, (nodes[i]![1] - p[1]) * ky) <= JOIN_M) return i;
    nodes.push(p);
    const key = `${cx},${cy}`;
    const at = grid.get(key);
    if (at) at.push(nodes.length - 1);
    else grid.set(key, [nodes.length - 1]);
    return nodes.length - 1;
  };
  const ends = tracks.map((line) =>
    line.length >= 2 ? ([nodeOf(line[0]!), nodeOf(line[line.length - 1]!)] as const) : null,
  );
  const touching: number[][] = nodes.map(() => []);
  ends.forEach((e, track) => {
    if (!e) return;
    touching[e[0]]!.push(track);
    if (e[1] !== e[0]) touching[e[1]]!.push(track);
  });
  // Each segment in every cell a point within reach of it can fall in: points along it every half cell, each
  // with a box of the reach and the quarter cell to the next point, so a long straight across open country is
  // not filed in every cell of its whole box. East–west the cells are measured at the network's latitude
  // furthest from the equator, where a degree is shortest: no distance there is more than it is on the ground,
  // so a track within reach of a station is filed in the station's cell wherever on the network it lies.
  let cosMin = 1;
  for (const line of tracks)
    for (const p of line) cosMin = Math.min(cosMin, Math.cos((p[1] * Math.PI) / 180));
  const cx = 111_320 * Math.max(0.01, cosMin);
  const cells = new Map<string, number[]>();
  const step = SEG_CELL_M / 2;
  const pad = MAX_TO_TRACK_M + step / 2;
  tracks.forEach((line, track) => {
    for (let seg = 0; seg + 1 < line.length; seg++) {
      const [a, b] = [line[seg]!, line[seg + 1]!];
      const [ax, ay, bx, by] = [a[0] * cx, a[1] * ky, b[0] * cx, b[1] * ky];
      const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / step));
      const filed = new Set<string>();
      for (let k = 0; k <= n; k++) {
        const [x, y] = [ax + ((bx - ax) * k) / n, ay + ((by - ay) * k) / n];
        for (let i = Math.floor((x - pad) / SEG_CELL_M); i <= Math.floor((x + pad) / SEG_CELL_M); i++)
          for (let j = Math.floor((y - pad) / SEG_CELL_M); j <= Math.floor((y + pad) / SEG_CELL_M); j++)
            filed.add(`${i},${j}`);
      }
      for (const key of filed) {
        const at = cells.get(key);
        if (at) at.push(track * 2 ** 20 + seg);
        else cells.set(key, [track * 2 ** 20 + seg]);
      }
    }
  });
  const g = { cx, ky, ends, touching, lengths: tracks.map(lengthM), nodeCount: nodes.length, cells };
  graphs.set(tracks, g);
  return g;
}

/**
 * Purpose: the closest point on any track within `MAX_TO_TRACK_M` of `p`. Only the segments filed in the cell
 * of `p` are measured (every segment within reach is filed there), in track and segment order, so the first of
 * two equally close ones is kept as when every track was measured.
 */
function onTrack(tracks: readonly (readonly LonLat[])[], g: TrackGraph, p: LonLat): OnTrack | null {
  const near = g.cells.get(
    `${Math.floor((p[0] * g.cx) / SEG_CELL_M)},${Math.floor((p[1] * g.ky) / SEG_CELL_M)}`,
  );
  if (!near) return null;
  // Distances at the point's own latitude, as before.
  const [kx, ky] = metres(p[1]);
  let best: OnTrack | null = null;
  for (const id of near) {
    const track = Math.floor(id / 2 ** 20);
    const seg = id - track * 2 ** 20;
    const line = tracks[track]!;
    const [ax, ay] = [(line[seg]![0] - p[0]) * kx, (line[seg]![1] - p[1]) * ky];
    const [bx, by] = [(line[seg + 1]![0] - p[0]) * kx, (line[seg + 1]![1] - p[1]) * ky];
    const [dx, dy] = [bx - ax, by - ay];
    const len2 = dx * dx + dy * dy;
    const t = len2 > 0 ? Math.min(1, Math.max(0, -(ax * dx + ay * dy) / len2)) : 0;
    const dist = Math.hypot(ax + dx * t, ay + dy * t);
    if (!best || dist < best.dist)
      best = {
        track,
        seg,
        t,
        dist,
        point: [
          line[seg]![0] + (line[seg + 1]![0] - line[seg]![0]) * t,
          line[seg]![1] + (line[seg + 1]![1] - line[seg]![1]) * t,
        ],
      };
  }
  return best && best.dist <= MAX_TO_TRACK_M ? best : null;
}

const lengthM = (line: readonly LonLat[]): number => {
  let m = 0;
  for (let i = 0; i + 1 < line.length; i++) {
    const [kx, ky] = metres(line[i]![1]);
    m += Math.hypot((line[i + 1]![0] - line[i]![0]) * kx, (line[i + 1]![1] - line[i]![1]) * ky);
  }
  return m;
};

/** The part of a track from one point on it to its start (`toEnd` false) or its end, from the point on. */
function toTrackEnd(line: readonly LonLat[], p: OnTrack, toEnd: boolean): LonLat[] {
  return toEnd ? [p.point, ...line.slice(p.seg + 1)] : [p.point, ...line.slice(0, p.seg + 1).reverse()];
}

/**
 * A binary heap of nodes by cost, ties by the lower node: it hands out nodes in the order a scan for the
 * cheapest would, so the paths are the same, without looking at every node each step.
 */
class NodeHeap {
  private readonly items: [number, number][] = [];
  get size() {
    return this.items.length;
  }
  private less(a: [number, number], b: [number, number]) {
    return a[0] < b[0] || (a[0] === b[0] && a[1] < b[1]);
  }
  push(cost: number, node: number) {
    const h = this.items;
    h.push([cost, node]);
    let i = h.length - 1;
    while (i > 0) {
      const up = (i - 1) >> 1;
      if (!this.less(h[i]!, h[up]!)) break;
      [h[i], h[up]] = [h[up]!, h[i]!];
      i = up;
    }
  }
  pop(): [number, number] {
    const h = this.items;
    const top = h[0]!;
    const last = h.pop()!;
    if (h.length) {
      h[0] = last;
      let i = 0;
      for (;;) {
        const [l, r] = [2 * i + 1, 2 * i + 2];
        let m = i;
        if (l < h.length && this.less(h[l]!, h[m]!)) m = l;
        if (r < h.length && this.less(h[r]!, h[m]!)) m = r;
        if (m === i) break;
        [h[i], h[m]] = [h[m]!, h[i]!];
        i = m;
      }
    }
    return top;
  }
}

/**
 * Purpose: the shortest path along the railway's tracks between two points (two stations of a ride).
 * Tracks join where their ends meet. Output: `null` when either point is off the tracks or they are not joined.
 */
export function trackPath(tracks: readonly (readonly LonLat[])[], from: LonLat, to: LonLat): LonLat[] | null {
  if (!tracks.length) return null;
  const g = trackGraph(tracks, from);
  const a = onTrack(tracks, g, from);
  const b = onTrack(tracks, g, to);
  if (!a || !b) return null;
  if (a.track === b.track) {
    const line = tracks[a.track]!;
    const forward = a.seg < b.seg || (a.seg === b.seg && a.t <= b.t);
    const mid = forward ? line.slice(a.seg + 1, b.seg + 1) : line.slice(b.seg + 1, a.seg + 1).reverse();
    return [a.point, ...mid, b.point];
  }
  const { ends, touching, lengths } = g;
  // Dijkstra from the two ends of the first station's track to the two ends of the last one's.
  const cost = new Array<number>(g.nodeCount).fill(Infinity);
  const via = new Array<{ node: number; track: number } | null>(g.nodeCount).fill(null);
  const done = new Array<boolean>(g.nodeCount).fill(false);
  const startEnds = ends[a.track]!;
  const startLegs = [toTrackEnd(tracks[a.track]!, a, false), toTrackEnd(tracks[a.track]!, a, true)];
  startEnds.forEach((n, i) => {
    cost[n] = Math.min(cost[n]!, lengthM(startLegs[i]!));
  });
  const heap = new NodeHeap();
  for (const n of new Set(startEnds)) heap.push(cost[n]!, n);
  while (heap.size) {
    const [c0, u] = heap.pop();
    if (done[u] || c0 !== cost[u]) continue;
    done[u] = true;
    for (const track of touching[u]!) {
      const e = ends[track]!;
      const v = e[0] === u ? e[1] : e[0];
      const c = cost[u]! + lengths[track]!;
      if (c < cost[v]!) {
        cost[v] = c;
        via[v] = { node: u, track };
        heap.push(c, v);
      }
    }
  }
  const endEnds = ends[b.track]!;
  const endLegs = [toTrackEnd(tracks[b.track]!, b, false), toTrackEnd(tracks[b.track]!, b, true)];
  const totals = endEnds.map((n, i) => cost[n]! + lengthM(endLegs[i]!));
  const pick = totals[0]! <= totals[1]! ? 0 : 1;
  if (totals[pick] === Infinity) return null;
  // From the last station back to the first.
  const back: LonLat[] = [...endLegs[pick]!];
  let node = endEnds[pick]!;
  while (via[node]) {
    const { node: prev, track } = via[node]!;
    const line = tracks[track]!;
    const fromStart = ends[track]![0] === node;
    back.push(...(fromStart ? line.slice(1) : [...line].reverse().slice(1)));
    node = prev;
  }
  const first =
    startEnds[0] === node && cost[node] === lengthM(startLegs[0]!) ? startLegs[0]! : startLegs[1]!;
  back.push(...[...first].reverse().slice(1));
  return back.reverse();
}

/** The point of a street line a stop id of the planner's timetable stands for (`…:<point id>`). */
const pointId = (stopId: string | undefined): number | null => {
  const n = Number(stopId?.slice(stopId.lastIndexOf(":") + 1));
  return stopId && Number.isInteger(n) ? n : null;
};

/**
 * Purpose: the way a plugin line runs between two of its stops (indices into its `stops`), along its legs in
 * the first direction's order, or back along them for the other direction. A line that calls at a pier twice (a
 * loop or a return visit) takes the fewest legs from the one call to the other.
 * Output: `null` when the line does not know its legs or does not run from the one stop to the other.
 */
export function pluginRidePath(line: PluginLineInput, from: number, to: number): LonLat[] | null {
  const order = line.directions[0]?.map((s) => s.stop) ?? [];
  const legs = line.legPaths;
  if (!legs || legs.length !== order.length - 1 || from === to) return null;
  // The fewest legs from a call at `a` on to the next call at `b`, in the first direction's order.
  const span = (a: number, b: number): [number, number] | null => {
    let best: [number, number] | null = null;
    for (let i = 0; i < order.length; i++) {
      if (order[i] !== a) continue;
      const j = order.indexOf(b, i + 1);
      if (j > i && (!best || j - i < best[1] - best[0])) best = [i, j];
    }
    return best;
  };
  const ahead = span(from, to);
  const back = span(to, from);
  const forward = ahead !== null && (back === null || ahead[1] - ahead[0] <= back[1] - back[0]);
  const at = forward ? ahead : back;
  if (!at) return null;
  const path: LonLat[] = [];
  for (let k = at[0]; k < at[1]; k++) {
    const leg = legs[k]!;
    if (leg.length < 2) return null;
    path.push(...(path.length ? leg.slice(1) : leg));
  }
  return forward ? path : path.reverse();
}

/** Purpose: the path a ride is drawn along, or `null` for a straight line between its stops. */
export function ridePath(leg: Pick<Ride, "route_id" | "from" | "to">, sources: RideSources): LonLat[] | null {
  const view = sources.street.get(leg.route_id);
  if (view) {
    const [from, to] = [pointId(leg.from.stop_id), pointId(leg.to.stop_id)];
    return from === null || to === null ? null : streetRidePath(view, from, to);
  }
  const plugin = sources.plugin?.get(leg.route_id);
  if (plugin) {
    const [from, to] = [pointId(leg.from.stop_id), pointId(leg.to.stop_id)];
    return from === null || to === null ? null : pluginRidePath(plugin, from, to);
  }
  if (leg.route_id.startsWith("lines:") && sources.tracks.length)
    return trackPath(sources.tracks, [leg.from.lon, leg.from.lat], [leg.to.lon, leg.to.lat]);
  return null;
}

/** How near a track end must be to another track to join it part way along, m. */
const JOIN_ALONG_M = 3;

/** Purpose: a polyline cut where any of `points` lies on it part way along (within `JOIN_ALONG_M`). */
function splitAt(line: LonLat[], points: readonly LonLat[]): LonLat[][] {
  const y0 = line[0]![1];
  const kx = 111_320 * Math.cos((y0 * Math.PI) / 180);
  const ky = 110_574;
  const pad = JOIN_ALONG_M / ky;
  let [w, so, e, n] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of line)
    [w, so, e, n] = [Math.min(w, x), Math.min(so, y), Math.max(e, x), Math.max(n, y)];
  const cuts: { seg: number; t: number; p: LonLat }[] = [];
  for (const p of points) {
    if (p[0] < w - 2 * pad || p[0] > e + 2 * pad || p[1] < so - pad || p[1] > n + pad) continue;
    for (let i = 0; i + 1 < line.length; i++) {
      const [ax, ay] = [(line[i]![0] - p[0]) * kx, (line[i]![1] - p[1]) * ky];
      const [bx, by] = [(line[i + 1]![0] - p[0]) * kx, (line[i + 1]![1] - p[1]) * ky];
      const [dx, dy] = [bx - ax, by - ay];
      const len2 = dx * dx + dy * dy;
      if (len2 === 0) continue;
      const t = Math.min(1, Math.max(0, -(ax * dx + ay * dy) / len2));
      if (Math.hypot(ax + dx * t, ay + dy * t) > JOIN_ALONG_M) continue;
      // Not at the line's own ends: those join already.
      if (
        (i === 0 && t * Math.sqrt(len2) < JOIN_ALONG_M) ||
        (i === line.length - 2 && (1 - t) * Math.sqrt(len2) < JOIN_ALONG_M)
      )
        continue;
      cuts.push({ seg: i, t, p });
      break;
    }
  }
  if (!cuts.length) return [line];
  cuts.sort((a, b) => a.seg - b.seg || a.t - b.t);
  const out: LonLat[][] = [];
  let cur: LonLat[] = [line[0]!];
  let k = 0;
  for (let i = 0; i + 1 < line.length; i++) {
    for (; k < cuts.length && cuts[k]!.seg === i; k++) {
      cur.push(cuts[k]!.p);
      out.push(cur);
      cur = [cuts[k]!.p];
    }
    cur.push(line[i + 1]!);
  }
  out.push(cur);
  return out.filter((c) => c.length >= 2);
}

/** Purpose: every line of the rail engine's `tracks` layer (track centre lines, station tracks, switches). */
export function trackLayerLines(view: {
  layers: { tracks: { features: readonly { geometry: unknown }[] } };
}): LonLat[][] {
  const out: LonLat[][] = [];
  for (const f of view.layers.tracks.features) {
    const g = f.geometry as { type?: string; coordinates?: LonLat[] | LonLat[][] } | null;
    if (g?.type === "LineString") out.push(g.coordinates as LonLat[]);
    else if (g?.type === "MultiLineString") out.push(...(g.coordinates as LonLat[][]));
  }
  return out;
}

/** How far beyond half its box a track end may stop and still lead into a station, m. */
const STATION_REACH_M = 40;

/**
 * Purpose: the lines a link along the railway may follow. Input: every drawn line of track as the rail engine
 * builds it (the `tracks` layer: track centre lines, station tracks and switches) and the stations. Each line is
 * cut where another starts part way along it (at a switch), and through each station a short line runs from
 * each track end at its box to its middle, so the way between two stations joins up. With the track centre
 * lines alone it did not (they stop at station ends and switches), and the band was drawn straight (Webtop
 * retest 2026-12-10).
 */
export function railLinkLines(
  lines: readonly (readonly LonLat[])[],
  stations: readonly { lonlat: LonLat; box_length_m: number }[],
): LonLat[][] {
  const centres = lines.map((c) => [...c]).filter((c) => c.length >= 2);
  const ends = centres.flatMap((c) => [c[0]!, c[c.length - 1]!]);
  // A branch starts at a switch part way along another track: cut that track there, so the two join.
  const out = centres.flatMap((c) => splitAt(c, ends));
  for (const st of stations) {
    const [x, y] = st.lonlat;
    const kx = 111_320 * Math.cos((y * Math.PI) / 180);
    const reach = st.box_length_m / 2 + STATION_REACH_M;
    for (const e of ends)
      if (Math.hypot((e[0] - x) * kx, (e[1] - y) * 110_574) <= reach) out.push([e, [x, y]]);
  }
  return out;
}
