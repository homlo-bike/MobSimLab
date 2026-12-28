/**
 * Make a double track into two single tracks side by side: the tangent polygon of its centre line offset to each
 * line, each line's station ends and curve radii, and what lies on the double track moved to the line of its side.
 */
import { builtS, movedAlong } from "../switchPins";
import { nextId } from "../doc";
import type {
  AcceptedFinding,
  Anchor,
  ConnectionView,
  LonLat,
  Network,
  Pi,
  SignalAt,
  Track,
  TrackView,
} from "../types";
import {
  chainageOf,
  measuredCentre,
  normal,
  onTrack,
  pointAt,
  replaceTrack,
  type EditView,
  type TrackEditError,
  type TrackEditResult,
  type XY,
} from "./shared";

/**
 * Purpose: make a double track into two single tracks side by side, each on its own line of the double track, so
 * they can be moved apart. The left line keeps the id. Curves keep their place: each line's radius is the centre
 * line's fitted radius less or more half the track spacing. A station end goes to the station track nearest each
 * line. Output: the changed document, or why not (not double, crossovers or junctions on it, single-track stretches,
 * or an end at a switch).
 */
export function doubleToSingles(
  doc: Network,
  view: EditView,
  id: number,
  toLocal: (ll: LonLat) => XY,
): TrackEditResult {
  const t = doc.tracks.find((x) => x.id === id);
  const v = view.tracks.find((x) => x.id === id);
  if (!t || !v) return { error: "rail.edit.unknownTrack" };
  if (t.tracks !== 2) return { error: "rail.edit.notDouble" };
  const on = doc.switches.filter((w) => w.track === id);
  if (on.some((w) => w.kind !== "turnout")) return { error: "rail.edit.singlesSwitches" };
  if (t.single?.length) return { error: "rail.edit.singlesStretches" };
  if (t.start.type === "switch" || t.end?.type === "switch") return { error: "rail.edit.singlesSwitchEnd" };
  const half = (view.spacing?.(id) ?? 4) / 2;
  const { line: centre, scale } = measuredCentre(v, toLocal);
  // Vertices of the centre line's tangent polygon: the start, the straight lead out of a station, the planner's
  // points, the lead into a station, the end.
  const startP = endXY(centre, t.start, false);
  const endP = endXY(centre, t.end, true);
  const leadS = leadOf(view, t.start, startP, t.lead_start_m);
  const leadE = leadOf(view, t.end, endP, t.lead_end_m);
  const verts: XY[] = [startP, ...leadS, ...t.points.map((p): XY => [p.x, p.y]), ...leadE, endP];
  const first = 1 + leadS.length;
  const left = offset(verts, half);
  const right = offset(verts, -half);
  const n = verts.length - 1;
  const ends = [
    stationEnd(view, toLocal, t.start, left[0]!),
    t.end ? stationEnd(view, toLocal, t.end, left[n]!) : null,
    stationEnd(view, toLocal, t.start, right[0]!),
    t.end ? stationEnd(view, toLocal, t.end, right[n]!) : null,
  ];
  for (const e of ends) if (e && "error" in e) return { error: e.error };
  const [ls, le, rs, re] = ends as (Anchor | null)[];
  const dirs = t.directions ?? [];
  const newId = nextId(doc);
  const base = { ...t, tracks: 1 as const };
  delete base.single;
  const leftTrack: Track = {
    ...base,
    start: ls!,
    end: le ?? null,
    points: linePoints(t, v, first, left, half),
    // Right-hand running: the left track of a double track runs against the drawing direction.
    directions: [dirs[0] ?? "back"],
  };
  const rightTrack: Track = {
    ...base,
    id: newId,
    start: rs!,
    end: re ?? null,
    points: linePoints(t, v, first, right, -half),
    directions: [dirs[1] ?? "forward"],
  };
  const lineOf = (line: number) => (line === 0 ? { id, o: half } : { id: newId, o: -half });
  const moveAt = (at: SignalAt): SignalAt => {
    if (!onTrack(at, id)) return at;
    const l = lineOf(at.line);
    return { ...at, track: l.id, line: 0, s: lineS(v, at.s, l.o) };
  };
  const findingLine = (f: AcceptedFinding) => {
    const s = chainageOf(centre, [f.x, f.y]) * scale;
    const p = pointAt(centre, s / scale);
    const side = (f.x - p.p[0]) * -p.dir[1] + (f.y - p.p[1]) * p.dir[0];
    return side >= 0 ? id : newId;
  };
  const out: Network = {
    ...doc,
    tracks: replaceTrack(doc, id, [leftTrack, rightTrack]),
    // A turnout sits on the line on its side.
    switches: doc.switches.map((w) => {
      if (w.track !== id) return w;
      const l = lineOf(w.side === 1 ? 0 : 1);
      return movedAlong(w, l.id, lineS(v, builtS(w, view), l.o));
    }),
    ...(doc.signals ? { signals: doc.signals.map((g) => ({ ...g, at: moveAt(g.at) })) } : {}),
    ...(doc.signals_removed
      ? { signals_removed: doc.signals_removed.map((k) => ({ ...k, at: moveAt(k.at) })) }
      : {}),
    ...(doc.accepted
      ? { accepted: doc.accepted.map((f) => (f.track === id ? { ...f, track: findingLine(f) } : f)) }
      : {}),
    ...(doc.yards
      ? { yards: doc.yards.map((y) => (y.tracks.includes(id) ? { ...y, tracks: [...y.tracks, newId] } : y)) }
      : {}),
  };
  return { doc: out, ids: [id, newId] };
}

/** Purpose: where a track's start or end lies: a free end's own place, else the first or last point of its centre line. */
function endXY(centre: { p: XY; s: number }[], a: Anchor | null, atEnd: boolean): XY {
  if (a?.type === "free") return [a.x, a.y];
  const q = atEnd ? centre[centre.length - 1] : centre[0];
  return q ? q.p : [0, 0];
}

/** Purpose: the end of the straight lead out of a station a track starts or ends at, as a vertex; none at other ends. */
function leadOf(view: EditView, a: Anchor | null, from: XY, lead: number): XY[] {
  if (!a || a.type !== "station") return [];
  const c = (view.connections ?? []).find(
    (x) =>
      x.anchor.type === "station" &&
      x.anchor.station === a.station &&
      x.anchor.end === a.end &&
      x.anchor.tracks.join() === a.tracks.join(),
  );
  if (!c) return [];
  // A compass bearing, clockwise from north: the way a track leaves the connection.
  const b = (c.bearing_deg * Math.PI) / 180;
  return [[from[0] + Math.sin(b) * Math.max(1, lead), from[1] + Math.cos(b) * Math.max(1, lead)]];
}

/** Purpose: offset each tangent of a polygon by `o` (left positive) and meet the neighbours' offset tangents at the points. */
function offset(verts: XY[], o: number): XY[] {
  return verts.map((p, i) => {
    const prev = verts[i - 1];
    const next = verts[i + 1];
    const nIn = prev ? normal(prev, p) : null;
    const nOut = next ? normal(p, next) : null;
    if (!nIn || !nOut) {
      const n = (nIn ?? nOut)!;
      return [p[0] + n[0] * o, p[1] + n[1] * o];
    }
    // The point on both offset lines: along the bisector, o / cos(half the deflection).
    const bx = nIn[0] + nOut[0];
    const by = nIn[1] + nOut[1];
    const k = nIn[0] * bx + nIn[1] * by || 1;
    return [p[0] + (bx * o) / k, p[1] + (by * o) / k];
  });
}

/**
 * Purpose: a line's planner points: the track's points moved to the offset polygon `pts` (whose point `first` is the
 * track's first), each curve on the centre line's fitted radius less or more the offset `o`.
 */
function linePoints(t: Track, v: TrackView, first: number, pts: XY[], o: number): Pi[] {
  const curveOf = (i: number) => v.curves.find((c) => c.pi === i);
  return t.points.map((p, i) => {
    const c = curveOf(i);
    // A left turn (positive deflection): the left line runs inside, on a smaller radius.
    const r = c ? Math.max(1, c.radius_m - Math.sign(c.deflection_deg) * o) : p.radius_m;
    return { ...p, x: pts[i + first]![0], y: pts[i + first]![1], ...(r ? { radius_m: r } : {}) };
  });
}

/** Purpose: a line's end: at a station, the station track whose connection lies nearest the line's end. */
function stationEnd(
  view: EditView,
  toLocal: (ll: LonLat) => XY,
  a: Anchor,
  at: XY,
): Anchor | { error: TrackEditError } {
  if (a.type !== "station") return a.type === "free" ? { ...a, x: at[0], y: at[1] } : a;
  const options = (view.connections ?? []).filter(
    (c) =>
      c.anchor.type === "station" &&
      c.anchor.station === a.station &&
      c.anchor.end === a.end &&
      c.anchor.tracks.length === 1 &&
      a.tracks.includes(c.anchor.tracks[0]!),
  );
  let best: ConnectionView | null = null;
  let d = Infinity;
  for (const c of options) {
    const p = toLocal(c.lonlat);
    const e = Math.hypot(p[0] - at[0], p[1] - at[1]);
    if (e < d) {
      d = e;
      best = c;
    }
  }
  return best ? best.anchor : { error: "rail.edit.singlesStationEnd" };
}

/** Purpose: a line's chainage at the centre line's `s`: on a curve, shorter inside and longer outside. */
function lineS(v: TrackView, s: number, o: number): number {
  let d = 0;
  for (const c of v.curves) {
    if (c.s0_m === undefined || c.s1_m === undefined || s <= c.s0_m) continue;
    const part = Math.min(1, (s - c.s0_m) / (c.s1_m - c.s0_m || 1));
    d += ((c.deflection_deg * Math.PI) / 180) * part;
  }
  return Math.max(0, s - o * d);
}
