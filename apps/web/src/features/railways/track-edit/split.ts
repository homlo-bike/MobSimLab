/**
 * Split a track in two: where a split may go, the nearest place it may move to, and what each part keeps (the
 * planner's points, single-track stretches, bridges and tunnels, the design profile) and what moves to the second.
 */
import { builtS, movedAlong } from "../switchPins";
import { nextId } from "../doc";
import type {
  AcceptedFinding,
  Anchor,
  LonLat,
  Network,
  Signal,
  SignalAt,
  SignalKey,
  Track,
  TrackView,
} from "../types";
import {
  chainageOf,
  levelAt,
  measuredCentre,
  onTrack,
  pointAt,
  replaceTrack,
  SPLIT_CLEAR_M,
  SPLIT_LEAD_M,
  type EditView,
  type TrackEditError,
  type TrackEditResult,
  type XY,
} from "./shared";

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

  // The centre line's samples measure the chainage the engine gives; scale for the small difference.
  const { line, scale } = measuredCentre(v, toLocal);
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
