/**
 * Track editing beyond points and settings: split a track in two, join two tracks that meet end to end, and make a
 * double track into two single tracks. Each works on the document and the last build's view, and moves what sits on
 * the track (switches, the planner's signals, single-track stretches, accepted findings, yards, vertical profile)
 * with it. A split leaves two free ends on one point; the engine treats such ends as running through.
 */
import { builtS, movedAlong } from "./switchPins";
import { mergedEnd, mergeEnds } from "./merges";
import { nextId, platformCounts } from "./doc";
import type {
  AcceptedFinding,
  Anchor,
  ConnectionView,
  CrossingView,
  CurveView,
  Level,
  LonLat,
  ModeParams,
  Network,
  Pi,
  RailMode,
  RailView,
  SwitchPin,
  Signal,
  SignalAt,
  SignalKey,
  Track,
  TrackView,
} from "./types";

/** Nearest a split may come to a curve, a switch or a track end, m: room for the ends to be told apart. */
export const SPLIT_CLEAR_M = 5;
/** The straight a split leaves at each new end, m. */
const SPLIT_LEAD_M = 30;
/** Two free ends this close meet and can be joined, m (the engine's `ENDS_MEET_M`). */
export const ENDS_MEET_M = 0.5;

/** Why an edit could not be made, as a message key. */
export type TrackEditError =
  | "rail.edit.unknownTrack"
  | "rail.edit.splitOnCurve"
  | "rail.edit.splitNearEnd"
  | "rail.edit.splitOnRamp"
  | "rail.edit.splitInSwitch"
  | "rail.edit.splitInSingle"
  | "rail.edit.joinNoEnds"
  | "rail.edit.joinTrackCount"
  | "rail.edit.joinModes"
  | "rail.edit.notDouble"
  | "rail.edit.singlesSwitches"
  | "rail.edit.singlesStretches"
  | "rail.edit.singlesSwitchEnd"
  | "rail.edit.singlesStationEnd"
  | "rail.edit.stationTooFewTracks"
  | "rail.edit.stationNoRoom";

/** A changed document and the ids of the tracks it made or kept, or why it could not be changed. */
export type TrackEditResult = { doc: Network; ids: number[]; movedM?: number } | { error: TrackEditError };

type XY = [number, number];

/** What of the last build an edit needs. */
export interface EditView {
  tracks: TrackView[];
  switches: { id: number; track: number; s0: number; s1: number; pin?: SwitchPin }[];
  connections?: ConnectionView[];
  /** Line track centre distance of the track's mode, m (double to two single tracks). */
  spacing?: (track: number) => number;
  /** The catalogue turnout a merge on the track is derived from: its mode's default (Join of a double and a single track). */
  turnout?: (track: number) => string | null;
  /** The design values of a station's mode (a station dropped on a track). */
  stationParams?: (mode: RailMode | null | undefined) => ModeParams;
}

/** Purpose: what of a build's view the edits need; the track spacing is that of each track's mode. */
export function editViewOf(v: RailView): EditView {
  return {
    tracks: v.tracks,
    switches: v.switches,
    connections: v.connections,
    spacing: (id) => {
      const mode = v.tracks.find((t) => t.id === id)?.mode;
      return (mode ? v.modes[mode]?.params.track_centre_m : undefined) ?? v.params.track_centre_m;
    },
    turnout: (id) => {
      const mode = v.tracks.find((t) => t.id === id)?.mode;
      return (mode ? v.modes[mode]?.params.default_turnout : undefined) || v.params.default_turnout || null;
    },
    stationParams: (mode) => (mode ? v.modes[mode]?.params : undefined) ?? v.params,
  };
}

/** Purpose: a polyline's points with their chainage from its start. */
function measured(pts: XY[]): { p: XY; s: number }[] {
  let s = 0;
  return pts.map((p, i) => {
    if (i > 0) s += Math.hypot(p[0] - pts[i - 1]![0], p[1] - pts[i - 1]![1]);
    return { p, s };
  });
}

/** Purpose: the point at chainage `s` on a measured polyline and the unit direction there. */
function pointAt(line: { p: XY; s: number }[], s: number): { p: XY; dir: XY } {
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1]!;
    const b = line[i]!;
    if (s <= b.s || i === line.length - 1) {
      const len = b.s - a.s || 1;
      const u = Math.min(1, Math.max(0, (s - a.s) / len));
      const dir: XY = [(b.p[0] - a.p[0]) / len, (b.p[1] - a.p[1]) / len];
      return { p: [a.p[0] + (b.p[0] - a.p[0]) * u, a.p[1] + (b.p[1] - a.p[1]) * u], dir };
    }
  }
  const only = line[0]?.p ?? [0, 0];
  return { p: only, dir: [1, 0] };
}

/** Purpose: the chainage of the point of a measured polyline nearest to `q`. */
function chainageOf(line: { p: XY; s: number }[], q: XY): number {
  let best = Infinity;
  let at = 0;
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1]!;
    const b = line[i]!;
    const dx = b.p[0] - a.p[0];
    const dy = b.p[1] - a.p[1];
    const l2 = dx * dx + dy * dy;
    const u = l2 > 0 ? Math.min(1, Math.max(0, ((q[0] - a.p[0]) * dx + (q[1] - a.p[1]) * dy) / l2)) : 0;
    const d = Math.hypot(a.p[0] + dx * u - q[0], a.p[1] + dy * u - q[1]);
    if (d < best) {
      best = d;
      at = a.s + (b.s - a.s) * u;
    }
  }
  return at;
}

/** Purpose: the level at a chainage of a built track, or null on a ramp. */
function levelAt(v: TrackView, s: number): Level | null {
  const z = v.levels.find((l) => s >= l.from_m && s <= l.to_m);
  return !z || z.level === "ramp" ? null : z.level;
}

/** Purpose: whether a signal place is on a track, and its chainage there. */
function onTrack(at: SignalAt, id: number): at is Extract<SignalAt, { type: "track" }> {
  return at.type === "track" && at.track === id;
}

/** Purpose: the document with one track replaced by others (in its place in the list). */
function replaceTrack(doc: Network, id: number, by: Track[]): Track[] {
  return doc.tracks.flatMap((t) => (t.id === id ? by : [t]));
}

/** Purpose: why a track cannot be split at chainage `s`, or null when it can. */
function splitBlock(
  t: Track,
  v: TrackView,
  view: EditView,
  s: number,
  onCurve = false,
): TrackEditError | null {
  const leadIn = t.start.type === "free" ? 0 : t.lead_start_m;
  const leadOut = t.end && t.end.type !== "free" ? t.lead_end_m : 0;
  if (s < leadIn + SPLIT_CLEAR_M || s > v.length_m - leadOut - SPLIT_CLEAR_M) return "rail.edit.splitNearEnd";
  if (
    !onCurve &&
    v.curves.some((c) => c.s0_m !== undefined && s > c.s0_m - SPLIT_CLEAR_M && s < c.s1_m! + SPLIT_CLEAR_M)
  )
    return "rail.edit.splitOnCurve";
  if (!levelAt(v, s)) return "rail.edit.splitOnRamp";
  if (view.switches.some((w) => w.track === t.id && s > w.s0 - SPLIT_CLEAR_M && s < w.s1 + SPLIT_CLEAR_M))
    return "rail.edit.splitInSwitch";
  if ((t.single ?? []).some(([a, b]) => s > a - SPLIT_CLEAR_M && s < b + SPLIT_CLEAR_M))
    return "rail.edit.splitInSingle";
  return null;
}

/**
 * Purpose: the chainage nearest to `s` where a track can be split, searched in steps of 1 m up to `within` m either
 * way; null when there is none.
 */
function nearestSplit(t: Track, v: TrackView, view: EditView, s: number, within: number): number | null {
  for (let d = 1; d <= within; d++)
    for (const at of [s - d, s + d]) if (at > 0 && at < v.length_m && !splitBlock(t, v, view, at)) return at;
  return null;
}

/** Purpose: the bridges, viaducts and tunnels of a track between two chainages, measured from the first. */
function cutStructures(spans: Track["structures"], from: number, to: number): Track["structures"] {
  const out = (spans ?? []).flatMap((x) => {
    const [a, b] = [Math.max(x.from_m, from), Math.min(x.to_m, to)];
    return b - a > 0.01 ? [{ ...x, from_m: a - from, to_m: b - from }] : [];
  });
  return out.length ? out : undefined;
}

/**
 * Purpose: split a track in two at a chainage, on a straight and level stretch. A click on a curve, a ramp or near a
 * switch splits at the nearest place where it can, within `nearestM` (a winding alignment has few straights, and
 * every click was refused: Damascus, Qadam–Hijaz).
 * Inputs: the document, the last build's view, the track's id, the chainage on its centre line (m), the conversion
 * from degrees to local metres, how far the split may move (m, 0: not at all), and whether it may be on a curve (a
 * station placed there, which re-fits the curve's points itself), and how far either side of the split the two parts
 * are to end and begin (m, 0: both at the split; a station placed there takes its half length either side).
 * Output: the document with the track ending at the split and a new track (next id) carrying on from there with the
 * same settings, the rest of the points and the bridges and tunnels after the split, with how far the split moved
 * (m); or why not: on or near a curve, a ramp, a switch, a single-track stretch or the track's ends, with no place to
 * split nearby. What lies on the new track (switches, signals, single-track stretches, bridges and tunnels, the
 * design profile) is measured from where it begins, so it stays where it was.
 */
export function splitTrack(
  doc: Network,
  view: EditView,
  id: number,
  sAsked: number,
  toLocal: (ll: LonLat) => XY,
  nearestM = 0,
  onCurve = false,
  gapM = 0,
): TrackEditResult {
  const t = doc.tracks.find((x) => x.id === id);
  const v = view.tracks.find((x) => x.id === id);
  if (!t || !v) return { error: "rail.edit.unknownTrack" };
  let s = sAsked;
  const blocked = splitBlock(t, v, view, s, onCurve);
  if (blocked) {
    const near = nearestM > 0 ? nearestSplit(t, v, view, s, nearestM) : null;
    if (near === null) return { error: blocked };
    s = near;
  }
  const level = levelAt(v, s)!;
  // Where the first part ends and the second begins, by the chainage of the whole track: a station placed on the
  // track sits between them, and the second part's chainage counts from the station's far end, not from its centre
  // (its switches moved half a station too far along, Syria test, 23 Dec 2026).
  const [endA, startB] = [Math.max(0, s - gapM), Math.min(v.length_m, s + gapM)];

  const line = measured(v.centre.map(toLocal));
  // The centre line's samples measure the chainage the engine gives; scale for the small difference.
  const scale = line.length ? v.length_m / (line[line.length - 1]!.s || 1) : 1;
  const at = pointAt(line, s / scale).p;
  const newId = nextId(doc);
  // The planner's points before the split stay; those after it go to the new track.
  const piS = v.pi_s ?? [];
  let cut = 0;
  let last = -Infinity;
  t.points.forEach((_, i) => {
    const ps = piS[i] ?? last;
    last = ps;
    if (ps < s) cut = i + 1;
  });
  const end: Anchor = { type: "free", x: at[0], y: at[1], level };
  const first: Track = {
    ...t,
    points: t.points.slice(0, cut),
    end,
    lead_end_m: SPLIT_LEAD_M,
    radius_end_m: null,
    single: (t.single ?? []).filter(([, b]) => b < endA),
    design_profile: t.design_profile ? cutProfile(t.design_profile, 0, endA) : t.design_profile,
    structures: cutStructures(t.structures, 0, endA),
  };
  const second: Track = {
    ...t,
    id: newId,
    start: { type: "free", x: at[0], y: at[1], level },
    points: t.points.slice(cut),
    lead_start_m: SPLIT_LEAD_M,
    radius_start_m: null,
    single: (t.single ?? [])
      .filter(([a]) => a > startB)
      .map(([a, b]) => [a - startB, b - startB] as [number, number]),
    design_profile: t.design_profile ? cutProfile(t.design_profile, startB, v.length_m) : t.design_profile,
    structures: cutStructures(t.structures, startB, v.length_m),
  };
  if (!first.single?.length) delete first.single;
  if (!second.single?.length) delete second.single;
  if (!first.structures) delete first.structures;
  if (!second.structures) delete second.structures;
  const after = (at2: SignalAt): SignalAt =>
    onTrack(at2, id) && at2.s > s ? { ...at2, track: newId, s: Math.max(0, at2.s - startB) } : at2;
  const findingS = (f: AcceptedFinding) => chainageOf(line, [f.x, f.y]) * scale;
  const out: Network = {
    ...doc,
    tracks: replaceTrack(doc, id, [first, second]),
    // A merge sits at an end, not at a chainage: one at the track's end goes with the part that keeps it.
    switches: doc.switches.map((w) =>
      w.kind === "merge"
        ? w.track === id && w.direction >= 0
          ? { ...w, track: newId }
          : w
        : w.track === id && builtS(w, view) > s
          ? movedAlong(w, newId, builtS(w, view) - startB)
          : w,
    ),
    ...(doc.signals ? { signals: doc.signals.map((g): Signal => ({ ...g, at: after(g.at) })) } : {}),
    ...(doc.signals_removed
      ? { signals_removed: doc.signals_removed.map((k): SignalKey => ({ ...k, at: after(k.at) })) }
      : {}),
    ...(doc.accepted
      ? {
          accepted: doc.accepted.map((f) => (f.track === id && findingS(f) > s ? { ...f, track: newId } : f)),
        }
      : {}),
    ...(doc.yards
      ? { yards: doc.yards.map((y) => (y.tracks.includes(id) ? { ...y, tracks: [...y.tracks, newId] } : y)) }
      : {}),
  };
  return { doc: out, ids: [id, newId], ...(s !== sAsked ? { movedM: Math.abs(s - sAsked) } : {}) };
}

/** Purpose: the part of a design profile between two chainages, measured from the first. */
function cutProfile(
  p: NonNullable<Track["design_profile"]>,
  from: number,
  to: number,
): NonNullable<Track["design_profile"]> {
  // The profile's chainages are stretched onto the track as fitted: take them as the track's.
  const k = p.length_m > 0 ? 1 : 0;
  const z = (s: number) => {
    const v = p.pvis;
    if (!v.length) return 0;
    if (s <= v[0]!.s_m) return v[0]!.z_m;
    for (let i = 1; i < v.length; i++)
      if (s <= v[i]!.s_m) {
        const a = v[i - 1]!;
        const b = v[i]!;
        return a.z_m + ((b.z_m - a.z_m) * (s - a.s_m)) / (b.s_m - a.s_m || 1);
      }
    return v[v.length - 1]!.z_m;
  };
  const inner = p.pvis
    .filter((q) => q.s_m > from && q.s_m < to)
    .map((q) => ({ ...q, s_m: (q.s_m - from) * k }));
  return {
    length_m: to - from,
    pvis: [{ s_m: 0, z_m: z(from), curve_m: 0 }, ...inner, { s_m: to - from, z_m: z(to), curve_m: 0 }],
  };
}

/** A free end of a track: which track, which end (0 start, 1 end), where. */
export interface FreeEnd {
  track: number;
  end: 0 | 1;
  at: XY;
}

/** Purpose: the free ends of the document's tracks. */
export function freeEnds(doc: Network): FreeEnd[] {
  // An end a merge takes is no free end (its single track carries on there).
  return doc.tracks.flatMap((t): FreeEnd[] => [
    ...(t.start.type === "free" && !mergedEnd(doc, t.id, 0)
      ? [{ track: t.id, end: 0 as const, at: [t.start.x, t.start.y] as XY }]
      : []),
    ...(t.end?.type === "free" && !mergedEnd(doc, t.id, 1)
      ? [{ track: t.id, end: 1 as const, at: [t.end.x, t.end.y] as XY }]
      : []),
  ]);
}

/**
 * Purpose: the pair of tracks meeting end to end nearest to a point (within `maxM`): the end of the first and the
 * start of the second at one place. Output: their ids in running order, or null.
 */
export function meetingAt(doc: Network, at: XY, maxM: number): [number, number] | null {
  const ends = freeEnds(doc).filter((e) => Math.hypot(e.at[0] - at[0], e.at[1] - at[1]) <= maxM);
  for (const a of ends)
    for (const b of ends)
      if (
        a.end === 1 &&
        b.end === 0 &&
        a.track !== b.track &&
        Math.hypot(a.at[0] - b.at[0], a.at[1] - b.at[1]) <= ENDS_MEET_M
      )
        return [a.track, b.track];
  return null;
}

/**
 * Purpose: join two tracks that meet end to end (the end of `a` on the start of `b`) into one: `a` keeps its id and
 * settings, takes `b`'s points (each with its level) and end, and everything on `b` moves onto it.
 * Output: the changed document, or why not (the ends do not meet, or the numbers of tracks differ).
 */
export function joinTracks(
  doc: Network,
  view: EditView,
  a: number,
  b: number,
  toLocal: (ll: LonLat) => XY,
): TrackEditResult {
  const ta = doc.tracks.find((x) => x.id === a);
  const tb = doc.tracks.find((x) => x.id === b);
  const va = view.tracks.find((x) => x.id === a);
  const vb = view.tracks.find((x) => x.id === b);
  if (!ta || !tb || !va || !vb) return { error: "rail.edit.unknownTrack" };
  if (
    ta.end?.type !== "free" ||
    tb.start.type !== "free" ||
    Math.hypot(ta.end.x - tb.start.x, ta.end.y - tb.start.y) > ENDS_MEET_M
  )
    return { error: "rail.edit.joinNoEnds" };
  if (ta.tracks !== tb.tracks) return { error: "rail.edit.joinTrackCount" };
  // One track has one railway system.
  if (va.mode !== vb.mode) return { error: "rail.edit.joinModes" };
  const shift = va.length_m;
  // The directions into and out of the joint: from a's last point (or its start), to b's first (or its end).
  const ca = va.centre.map(toLocal);
  const cb = vb.centre.map(toLocal);
  const lastA: XY = ta.points.length
    ? [ta.points.at(-1)!.x, ta.points.at(-1)!.y]
    : (ca[0] ?? [ta.end.x, ta.end.y]);
  const firstB: XY = tb.points.length
    ? [tb.points[0]!.x, tb.points[0]!.y]
    : (cb.at(-1) ?? [tb.start.x, tb.start.y]);
  const joint: XY = [ta.end.x, ta.end.y];
  const da = Math.atan2(joint[1] - lastA[1], joint[0] - lastA[0]);
  const db = Math.atan2(firstB[1] - joint[1], firstB[0] - joint[0]);
  const bend = Math.abs(Math.atan2(Math.sin(db - da), Math.cos(db - da)));
  const levelA = ta.end.level ?? ta.level;
  const levelB = tb.start.level ?? tb.level;
  // b's points keep their own level: where b's track level differs from a's, it is written on them.
  const pointsB: Pi[] = tb.points.map((p) =>
    p.level || tb.level === ta.level ? p : { ...p, level: tb.level },
  );
  const keepJoint = bend > (0.1 * Math.PI) / 180 || levelA !== levelB;
  const points: Pi[] = [
    ...ta.points,
    ...(keepJoint ? [{ x: joint[0], y: joint[1], ...(levelB !== ta.level ? { level: levelB } : {}) }] : []),
    ...pointsB,
  ];
  const joined: Track = {
    ...ta,
    points,
    end: tb.end,
    lead_end_m: tb.lead_end_m,
    radius_end_m: tb.radius_end_m ?? null,
    single: [
      ...(ta.single ?? []),
      ...(tb.single ?? []).map(([x, y]) => [x + shift, y + shift] as [number, number]),
    ],
    design_profile:
      ta.design_profile && tb.design_profile
        ? {
            length_m: shift + vb.length_m,
            pvis: [
              ...ta.design_profile.pvis,
              ...tb.design_profile.pvis.map((q) => ({ ...q, s_m: q.s_m + shift })),
            ],
          }
        : null,
  };
  if (!joined.single?.length) delete joined.single;
  if (!joined.design_profile) delete joined.design_profile;
  const onto = (at: SignalAt): SignalAt => (onTrack(at, b) ? { ...at, track: a, s: at.s + shift } : at);
  const out: Network = {
    ...doc,
    tracks: replaceTrack(doc, a, [joined]).filter((t) => t.id !== b),
    switches: doc.switches.map((w) => (w.track === b ? movedAlong(w, a, builtS(w, view) + shift) : w)),
    ...(doc.signals ? { signals: doc.signals.map((g) => ({ ...g, at: onto(g.at) })) } : {}),
    ...(doc.signals_removed
      ? { signals_removed: doc.signals_removed.map((k) => ({ ...k, at: onto(k.at) })) }
      : {}),
    ...(doc.accepted ? { accepted: doc.accepted.map((f) => (f.track === b ? { ...f, track: a } : f)) } : {}),
    ...(doc.yards
      ? {
          yards: doc.yards.map((y) =>
            y.tracks.includes(b) ? { ...y, tracks: [...new Set(y.tracks.map((x) => (x === b ? a : x)))] } : y,
          ),
        }
      : {}),
  };
  return { doc: out, ids: [a] };
}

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
  const centre = measured(v.centre.map(toLocal));
  const scale = centre.length ? v.length_m / (centre[centre.length - 1]!.s || 1) : 1;
  // Vertices of the centre line's tangent polygon: the start, the straight lead out of a station, the planner's
  // points, the lead into a station, the end.
  const endXY = (a: Anchor | null, atEnd: boolean): XY => {
    if (a?.type === "free") return [a.x, a.y];
    const q = atEnd ? centre[centre.length - 1] : centre[0];
    return q ? q.p : [0, 0];
  };
  const leadOf = (a: Anchor | null, from: XY, lead: number): XY[] => {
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
  };
  const startP = endXY(t.start, false);
  const endP = endXY(t.end, true);
  const leadS = leadOf(t.start, startP, t.lead_start_m);
  const leadE = leadOf(t.end, endP, t.lead_end_m);
  const verts: XY[] = [startP, ...leadS, ...t.points.map((p): XY => [p.x, p.y]), ...leadE, endP];
  const first = 1 + leadS.length;
  // Offset each tangent by `o` (left positive) and meet the neighbours' offset tangents at the points.
  const offset = (o: number): XY[] =>
    verts.map((p, i) => {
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
  const left = offset(half);
  const right = offset(-half);
  const curveOf = (i: number) => v.curves.find((c) => c.pi === i);
  const linePoints = (pts: XY[], o: number): Pi[] =>
    t.points.map((p, i) => {
      const c = curveOf(i);
      // A left turn (positive deflection): the left line runs inside, on a smaller radius.
      const r = c ? Math.max(1, c.radius_m - Math.sign(c.deflection_deg) * o) : p.radius_m;
      return { ...p, x: pts[i + first]![0], y: pts[i + first]![1], ...(r ? { radius_m: r } : {}) };
    });
  // A station end: the station track whose connection lies nearest the line's end.
  const stationEnd = (a: Anchor, at: XY): Anchor | { error: TrackEditError } => {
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
  };
  const n = verts.length - 1;
  const ends = [
    stationEnd(t.start, left[0]!),
    t.end ? stationEnd(t.end, left[n]!) : null,
    stationEnd(t.start, right[0]!),
    t.end ? stationEnd(t.end, right[n]!) : null,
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
    points: linePoints(left, half),
    // Right-hand running: the left track of a double track runs against the drawing direction.
    directions: [dirs[0] ?? "back"],
  };
  const rightTrack: Track = {
    ...base,
    id: newId,
    start: rs!,
    end: re ?? null,
    points: linePoints(right, -half),
    directions: [dirs[1] ?? "forward"],
  };
  // On a curve, a line's chainage differs from the centre line's: shorter inside, longer outside.
  const lineS = (s: number, o: number) => {
    let d = 0;
    for (const c of v.curves) {
      if (c.s0_m === undefined || c.s1_m === undefined || s <= c.s0_m) continue;
      const part = Math.min(1, (s - c.s0_m) / (c.s1_m - c.s0_m || 1));
      d += ((c.deflection_deg * Math.PI) / 180) * part;
    }
    return Math.max(0, s - o * d);
  };
  const lineOf = (line: number) => (line === 0 ? { id, o: half } : { id: newId, o: -half });
  const moveAt = (at: SignalAt): SignalAt => {
    if (!onTrack(at, id)) return at;
    const l = lineOf(at.line);
    return { ...at, track: l.id, line: 0, s: lineS(at.s, l.o) };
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
      return movedAlong(w, l.id, lineS(builtS(w, view), l.o));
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

/** Purpose: the unit normal to the left of the line from `a` to `b`. */
function normal(a: XY, b: XY): XY {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const l = Math.hypot(dx, dy) || 1;
  return [-dy / l, dx / l];
}

/**
 * Purpose: the planner's slips after an edit changed the crossings' ids (they name their tracks): each slip goes to
 * the crossing now at its place (within 2 m). Inputs: the document after the edit, the crossings before and after.
 */
export function remapSlips(
  doc: Network,
  before: CrossingView[],
  after: CrossingView[],
  toLocal: (ll: LonLat) => XY,
): Network {
  if (!doc.slips?.length) return doc;
  const slips = doc.slips.map((sl) => {
    const was = before.find((c) => c.id === sl.crossing);
    if (!was || after.some((c) => c.id === sl.crossing)) return sl;
    const p = toLocal(was.lonlat);
    const now = after.find((c) => {
      const q = toLocal(c.lonlat);
      return Math.hypot(q[0] - p[0], q[1] - p[1]) < 2;
    });
    return now ? { ...sl, crossing: now.id } : sl;
  });
  return slips.every((sl, i) => sl === doc.slips![i]) ? doc : { ...doc, slips };
}

/** Every pair of tracks meeting end to end: the end of the first on the start of the second. */
function meetings(doc: Network): [number, number][] {
  const ends = freeEnds(doc);
  const out: [number, number][] = [];
  for (const a of ends)
    for (const b of ends)
      if (
        a.end === 1 &&
        b.end === 0 &&
        a.track !== b.track &&
        Math.hypot(a.at[0] - b.at[0], a.at[1] - b.at[1]) <= ENDS_MEET_M
      )
        out.push([a.track, b.track]);
  return out;
}

/**
 * Purpose: the Join tool: merge the selected tracks that are connected end to end into one track each. With one
 * track selected, it is merged with the tracks that meet its ends.
 * Inputs: the document, the last build's view, the selected track ids, degrees to local metres.
 * Output: the changed document with the ids of the merged tracks, or why nothing could be joined.
 */
export function joinSelected(
  doc: Network,
  view: EditView,
  ids: readonly number[],
  toLocal: (ll: LonLat) => XY,
): TrackEditResult {
  const set = new Set(ids.filter((id) => doc.tracks.some((t) => t.id === id)));
  if (set.size === 1) {
    const [only] = set;
    for (const [a, b] of meetings(doc)) {
      if (a === only) set.add(b);
      if (b === only) set.add(a);
    }
  }
  let d = doc;
  let v = view;
  let error: TrackEditError = "rail.edit.joinNoEnds";
  // The one track selected, as the joins below renumber it.
  let alone = ids.length === 1 ? ids[0]! : null;
  const merged = new Set<number>();
  // Join pair by pair until no two of the tracks meet end to end any more.
  for (let more = true; more;) {
    more = false;
    for (const [a, b] of meetings(d)) {
      if (!set.has(a) || !set.has(b)) continue;
      const r = joinTracks(d, v, a, b, toLocal);
      if ("error" in r) {
        error = r.error;
        continue;
      }
      // The merged track as the next join reads it, until the engine builds it again.
      const va = v.tracks.find((x) => x.id === a)!;
      const vb = v.tracks.find((x) => x.id === b)!;
      v = {
        ...v,
        tracks: v.tracks
          .filter((x) => x.id !== b)
          .map((x) =>
            x.id === a
              ? { ...va, length_m: va.length_m + vb.length_m, centre: [...va.centre, ...vb.centre] }
              : x,
          ),
      };
      d = r.doc;
      if (alone === b) alone = a;
      set.delete(b);
      merged.delete(b);
      merged.add(a);
      more = true;
      break;
    }
  }
  // A double and a single track whose ends meet: the two tracks flow into one in a merge on the double track's
  // centre axis (Homlo, 20 Dec 2026). With one track selected, with the tracks that meet its ends.
  const ends = freeEnds(d);
  for (const a of ends)
    for (const b of ends) {
      const ta = d.tracks.find((x) => x.id === a.track);
      const tb = d.tracks.find((x) => x.id === b.track);
      if (!ta || !tb || ta.tracks !== 2 || tb.tracks !== 1) continue;
      if (Math.hypot(a.at[0] - b.at[0], a.at[1] - b.at[1]) > ENDS_MEET_M) continue;
      if (alone !== null ? a.track !== alone && b.track !== alone : !set.has(a.track) || !set.has(b.track))
        continue;
      const element = v.turnout?.(ta.id);
      if (!element) continue;
      const end = (e: 0 | 1) => (e === 0 ? ("start" as const) : ("end" as const));
      const r = mergeEnds(d, { track: ta.id, end: end(a.end) }, { track: tb.id, end: end(b.end) }, element);
      if (!r) continue;
      d = r[0];
      merged.add(ta.id);
    }
  return merged.size ? { doc: d, ids: [...merged] } : { error };
}

/**
 * Purpose: a station placed on a track, with the track running through it (B059 / O53). A station dropped on a
 * track stayed a separate object at 0°, and service lines could not use it. On a curve the station follows it
 * (Homlo, 22 Dec 2026): it takes the curve's radius, and past each end the track keeps the curve as far as it went
 * before and eases out of it on the curve's own transition, so the rest of the curve stays where it was.
 * The station goes where it fits nearest the click, at most its own length away: wholly on a straight, or wholly on
 * the constant part of one curve (a station cannot follow a curve's transition).
 * Inputs: the document with the new station (as placed), the last build's view, the station's id, the track and
 * chainage under the click (m), and the conversion from degrees to local metres. Output: the document with the
 * station on the track's centre line, turned along it, and the track split there with each part joined to a
 * station end (the middle station tracks, as many as the track has), with how far the station moved (m); or why
 * not (as for a split; also when the station has fewer tracks than the track, or nothing near fits it).
 */
export function stationOnTrack(
  doc: Network,
  view: EditView,
  station: number,
  track: number,
  sClick: number,
  toLocal: (ll: LonLat) => XY,
): TrackEditResult {
  const st = doc.stations.find((x) => x.id === station);
  const t = doc.tracks.find((x) => x.id === track);
  const v = view.tracks.find((x) => x.id === track);
  if (!st || !t || !v) return { error: "rail.edit.unknownTrack" };
  const { sides, islands } = platformCounts(st.side_platforms, st.island_platforms);
  const count = sides + 2 * islands;
  if (count < t.tracks) return { error: "rail.edit.stationTooFewTracks" };
  // The station's tracks run past the platform ends to its ends (parallel ends: a new station's).
  const params = view.stationParams?.(st.mode ?? null);
  const reach = st.platform_length_m / 2 + (params?.track_beyond_platform_m ?? 0);
  // The engine draws a station no tighter than the mode's minimum radius for its innermost track (`station.rs`):
  // on a tighter curve it would not lie on the track.
  const leastRadius = params ? params.min_radius_m + innerOffset(sides, islands, params) : 0;
  const half = Math.max(st.platform_length_m / 2, reach) + SPLIT_CLEAR_M;
  const curves = v.curves.filter((c) => c.s0_m !== undefined && c.s1_m !== undefined);
  // Why a station centred at `x` does not fit, apart from the curves.
  const blocked = (x: number): TrackEditError | null => {
    if (x - half < 0 || x + half > v.length_m) return "rail.edit.splitNearEnd";
    if (view.switches.some((w) => w.track === track && x + half > w.s0 && x - half < w.s1))
      return "rail.edit.splitInSwitch";
    return null;
  };
  const onStraight = (x: number) =>
    !curves.some((c) => x + half > c.s0_m! && x - half < c.s1_m!) &&
    !(v.pi_s ?? []).some((p) => p !== null && Math.abs(p - x) < half);
  // The constant part of each of the planner's curves long enough for the station, and where its centre may go.
  const fits = curves.flatMap((c) => {
    const ls = Math.max(0, c.transition_m);
    const [lo, hi] = [c.s0_m! + ls + reach, c.s1_m! - ls - reach];
    const usable =
      c.pi !== null &&
      t.points[c.pi] &&
      c.radius_m >= leastRadius - 0.01 &&
      c.radius_m > 0 &&
      c.radius_m < STRAIGHT_STATION_M;
    return usable && hi >= lo ? [{ c, lo, hi }] : [];
  });
  // At most the station's own length away.
  const most = 2 * reach;
  let best: { s: number; curve: CurveView | null } | null = null;
  let why: TrackEditError | null = null;
  for (const f of fits) {
    const x = Math.min(f.hi, Math.max(f.lo, sClick));
    if (Math.abs(x - sClick) > most) continue;
    why = blocked(x);
    if (!why && (!best || Math.abs(x - sClick) < Math.abs(best.s - sClick))) best = { s: x, curve: f.c };
  }
  for (let d = 0; d <= most && (!best || d < Math.abs(best.s - sClick)); d++)
    for (const x of d ? [sClick - d, sClick + d] : [sClick]) {
      if (best && Math.abs(x - sClick) >= Math.abs(best.s - sClick)) continue;
      if (!onStraight(x)) continue;
      why = blocked(x);
      if (!why) {
        best = { s: x, curve: null };
        break;
      }
    }
  if (!best) return { error: why ?? blocked(sClick) ?? "rail.edit.stationNoRoom" };
  const s = best.s;
  const on = best.curve;
  const line = measured(v.centre.map(toLocal));
  const scale = line.length ? v.length_m / (line[line.length - 1]!.s || 1) : 1;
  let { p: centre, dir } = pointAt(line, s / scale);
  // On a curve: its radius, turning the way the track turns there (left positive, looking along the chainage), and
  // the place and direction worked out along the curve as the engine draws it (`alignment.rs`, `template`), from
  // the planner's point: the map's centre line has chords some 20 m long on a curve, and its chainage drifts by a
  // metre or so over a long track.
  let k = 0;
  if (on) {
    const pi = t.points[on.pi!]!;
    const back = pointAt(line, (on.s0_m! - 2) / scale).p;
    const hIn = Math.atan2(pi.y - back[1], pi.x - back[0]);
    const d = (on.deflection_deg * Math.PI) / 180;
    const ls = Math.max(0, on.transition_m);
    k = (Math.sign(d) || 1) / on.radius_m;
    // How far before the point the curve starts: its tangent length.
    const whole = 2 * ls + on.radius_m * Math.max(0, Math.abs(d) - ls / on.radius_m);
    const end = alongCurve([0, 0], 0, Math.abs(k), ls, whole, whole).p;
    const tangentLength = end[0] - end[1] / Math.tan(Math.abs(d));
    const ts: XY = [pi.x - Math.cos(hIn) * tangentLength, pi.y - Math.sin(hIn) * tangentLength];
    ({ p: centre, dir } = alongCurve(ts, hIn, k, ls, s - on.s0_m!));
  }
  const split = splitTrack(doc, view, track, s, toLocal, 0, on !== null, reach);
  if ("error" in split) return split;
  const [a, b] = split.ids as [number, number];
  const first = split.doc.tracks.find((x) => x.id === a)!;
  const end = first.end as Extract<Anchor, { type: "free" }>;
  const from = Math.floor((count - t.tracks) / 2);
  const tracks = Array.from({ length: t.tracks }, (_, i) => from + i);
  // On a straight, a lead as long as a split's, but not into the curves before and after (they stay where they are).
  const gapA = Math.min(...curves.filter((c) => c.s1_m! <= s).map((c) => s - reach - c.s1_m!), SPLIT_LEAD_M);
  const gapB = Math.min(...curves.filter((c) => c.s0_m! >= s).map((c) => c.s0_m! - s - reach), SPLIT_LEAD_M);
  let partA: Partial<Track> = { lead_end_m: round2(Math.max(1, gapA)) };
  let partB: Partial<Track> = { lead_start_m: round2(Math.max(1, gapB)) };
  if (on && k) {
    // Past each end the track keeps the station's curve as far as the curve's constant part went, then eases onto
    // a straight on the curve's own transition (the engine's `easing` takes the rest of the lead but a metre, so
    // the planner's own transition length too), and a metre of straight. That ends on the track's straight before
    // and after the curve, so the curve's point goes: the station and the ends are the curve.
    const ls = Math.max(0, on.transition_m);
    const arcs = [s - reach - (on.s0_m! + ls), on.s1_m! - ls - (s + reach)].map((x) =>
      round2(Math.max(0, x)),
    );
    const lead = (arc: number) => round2(arc + ls + 1);
    partA = {
      points: t.points.slice(0, on.pi!),
      lead_end_m: lead(arcs[0]!),
      radius_end_m: null,
      station_curve_end_m: arcs[0],
    };
    partB = {
      points: t.points.slice(on.pi! + 1),
      lead_start_m: lead(arcs[1]!),
      radius_start_m: null,
      station_curve_start_m: arcs[1],
    };
  }
  const radius = k ? Math.round(1 / k) : null;
  const movedM = Math.round(Math.abs(s - sClick));
  return {
    doc: {
      ...split.doc,
      stations: split.doc.stations.map((x) =>
        x.id === station
          ? {
              ...x,
              x: round2(centre[0]),
              y: round2(centre[1]),
              rotation_deg: Math.round(((Math.atan2(dir[1], dir[0]) * 180) / Math.PI) * 100) / 100,
              level: end.level ?? x.level,
              ...(radius ? { curve_radius_m: radius } : {}),
            }
          : x,
      ),
      tracks: split.doc.tracks.map((x) =>
        x.id === a
          ? { ...x, ...partA, end: { type: "station", station, end: 0, tracks } }
          : x.id === b
            ? { ...x, ...partB, start: { type: "station", station, end: 1, tracks } }
            : x,
      ),
    },
    ids: [a, b],
    ...(movedM >= 1 ? { movedM } : {}),
  };
}

/**
 * Purpose: the direction of a track at a chainage, as a station's rotation: degrees counter-clockwise from east,
 * looking along the track's chainage, rounded to a hundredth. For a station that goes beside a track rather than on
 * it (near a track's end, in a switch), so it is at least turned along the line.
 * Inputs: the last build's view, the track, the chainage (m) and the conversion from degrees to local metres.
 * Output: the rotation, or null when the view has no such track.
 */
export function trackHeadingDeg(
  view: EditView,
  track: number,
  s: number,
  toLocal: (ll: LonLat) => XY,
): number | null {
  const v = view.tracks.find((x) => x.id === track);
  if (!v || v.centre.length < 2) return null;
  const line = measured(v.centre.map(toLocal));
  const scale = line.length ? v.length_m / (line[line.length - 1]!.s || 1) : 1;
  const { dir } = pointAt(line, s / scale);
  return Math.round(((Math.atan2(dir[1], dir[0]) * 180) / Math.PI) * 100) / 100;
}

/** A curve this wide or wider leaves a station on it straight, m (the engine draws a station straight past 20 km). */
const STRAIGHT_STATION_M = 20_000;

const round2 = (x: number) => Math.round(x * 100) / 100;

/**
 * Purpose: the point and direction `x` m into a curve that starts at `p` heading `h` (radians): a transition of `ls`
 * m from straight to the curvature `k` (1/m, left positive), the constant curve, and from `whole − ls` on the
 * transition back to straight (the engine's curves are symmetric). Inputs: as above, with `whole` the curve's length.
 */
function alongCurve(
  p: XY,
  h: number,
  k: number,
  ls: number,
  x: number,
  whole = Infinity,
): { p: XY; dir: XY } {
  const heading = (u: number) => {
    if (u < ls) return h + (k * u * u) / (2 * ls);
    if (u <= whole - ls) return h + k * (ls / 2 + (u - ls));
    const w = whole - u;
    return h + k * (whole - ls) - (k * w * w) / (2 * ls);
  };
  const steps = Math.max(1, Math.ceil(x / 0.25));
  const ds = x / steps;
  let at: XY = p;
  for (let i = 1; i <= steps; i++) {
    const hm = heading((i - 0.5) * ds);
    at = [at[0] + Math.cos(hm) * ds, at[1] + Math.sin(hm) * ds];
  }
  const he = heading(x);
  return { p: at, dir: [Math.cos(he), Math.sin(he)] };
}

/**
 * Purpose: how far the innermost station track lies from the station's centre line, m, as the engine lays the
 * station out (`station.rs`, `layout`): side platforms on the outer edges, islands between their two tracks.
 * Inputs: the side and island platform counts (as `platformCounts` gives them) and the mode's design values.
 */
function innerOffset(sides: number, islands: number, p: ModeParams): number {
  type El = { w: number } | null;
  const els: El[] = [];
  if (sides >= 1) els.push({ w: p.side_platform_width_m }, null);
  for (let i = 0; i < islands; i++) els.push(null, { w: p.island_platform_width_m }, null);
  if (sides >= 2) els.push(null, { w: p.side_platform_width_m });
  const edge = p.platform_edge_offset_m;
  const sleeperHalf = p.gauge_mm / 2000 + 0.6;
  const pos: [number, number][] = [];
  let [lo, hi] = [Infinity, -Infinity];
  els.forEach((el, i) => {
    const prev = i > 0 ? { el: els[i - 1], at: pos[i - 1]! } : null;
    if (el) {
      const start = !prev ? 0 : prev.el ? prev.at[1] : prev.at[0] + edge;
      pos.push([start, start + el.w]);
      [lo, hi] = [Math.min(lo, start), Math.max(hi, start + el.w)];
    } else {
      const n = !prev ? 0 : prev.el ? prev.at[1] + edge : prev.at[0] + p.track_centre_m;
      pos.push([n, n]);
      [lo, hi] = [Math.min(lo, n - sleeperHalf), Math.max(hi, n + sleeperHalf)];
    }
  });
  const mid = (lo + hi) / 2;
  return Math.max(0, ...els.flatMap((el, i) => (el ? [] : [Math.abs(pos[i]![0] - mid)])));
}
