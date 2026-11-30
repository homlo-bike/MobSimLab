/**
 * Where a ride runs on the map: along the street line's routed legs, or along the railway's tracks between
 * its two stations. Rides of imported feeds and of cable cars and ferries stay straight lines between stops.
 */
import type { LineView } from "../street-lines/types";
import type { Leg, LonLat } from "./types";

type Ride = Extract<Leg, { type: "ride" }>;

/** What rides are drawn along. */
export interface RideSources {
  /** Street lines by the route id they have in the planner's timetable. */
  street: ReadonlyMap<string, LineView>;
  /** Centre lines of the railway's tracks. */
  tracks: readonly (readonly LonLat[])[];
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

/** Purpose: the closest point on any track. */
function onTrack(tracks: readonly (readonly LonLat[])[], p: LonLat): OnTrack | null {
  const [kx, ky] = metres(p[1]);
  let best: OnTrack | null = null;
  tracks.forEach((line, track) => {
    for (let seg = 0; seg + 1 < line.length; seg++) {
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
  });
  const found = best as OnTrack | null;
  return found && found.dist <= MAX_TO_TRACK_M ? found : null;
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
 * Purpose: the shortest path along the railway's tracks between two points (two stations of a ride).
 * Tracks join where their ends meet. Output: `null` when either point is off the tracks or they are not joined.
 */
export function trackPath(tracks: readonly (readonly LonLat[])[], from: LonLat, to: LonLat): LonLat[] | null {
  const a = onTrack(tracks, from);
  const b = onTrack(tracks, to);
  if (!a || !b) return null;
  if (a.track === b.track) {
    const line = tracks[a.track]!;
    const forward = a.seg < b.seg || (a.seg === b.seg && a.t <= b.t);
    const mid = forward ? line.slice(a.seg + 1, b.seg + 1) : line.slice(b.seg + 1, a.seg + 1).reverse();
    return [a.point, ...mid, b.point];
  }
  // Nodes: the ends of every track, ends close together being one.
  const [kx, ky] = metres(from[1]);
  const nodes: LonLat[] = [];
  const nodeOf = (p: LonLat): number => {
    const i = nodes.findIndex((n) => Math.hypot((n[0] - p[0]) * kx, (n[1] - p[1]) * ky) <= JOIN_M);
    if (i >= 0) return i;
    nodes.push(p);
    return nodes.length - 1;
  };
  const ends = tracks.map((line) =>
    line.length >= 2 ? ([nodeOf(line[0]!), nodeOf(line[line.length - 1]!)] as const) : null,
  );
  const lengths = tracks.map(lengthM);
  // Dijkstra from the two ends of the first station's track to the two ends of the last one's.
  const cost = new Array<number>(nodes.length).fill(Infinity);
  const via = new Array<{ node: number; track: number } | null>(nodes.length).fill(null);
  const done = new Array<boolean>(nodes.length).fill(false);
  const startEnds = ends[a.track]!;
  const startLegs = [toTrackEnd(tracks[a.track]!, a, false), toTrackEnd(tracks[a.track]!, a, true)];
  startEnds.forEach((n, i) => {
    cost[n] = Math.min(cost[n]!, lengthM(startLegs[i]!));
  });
  for (;;) {
    let u = -1;
    for (let i = 0; i < nodes.length; i++) if (!done[i] && (u < 0 || cost[i]! < cost[u]!)) u = i;
    if (u < 0 || cost[u] === Infinity) break;
    done[u] = true;
    ends.forEach((e, track) => {
      if (!e || (e[0] !== u && e[1] !== u)) return;
      const v = e[0] === u ? e[1] : e[0];
      const c = cost[u]! + lengths[track]!;
      if (c < cost[v]!) {
        cost[v] = c;
        via[v] = { node: u, track };
      }
    });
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

/** Purpose: the path a ride is drawn along, or `null` for a straight line between its stops. */
export function ridePath(leg: Ride, sources: RideSources): LonLat[] | null {
  const view = sources.street.get(leg.route_id);
  if (view) {
    const [from, to] = [pointId(leg.from.stop_id), pointId(leg.to.stop_id)];
    return from === null || to === null ? null : streetRidePath(view, from, to);
  }
  if (leg.route_id.startsWith("lines:") && sources.tracks.length)
    return trackPath(sources.tracks, [leg.from.lon, leg.from.lat], [leg.to.lon, leg.to.lat]);
  return null;
}
