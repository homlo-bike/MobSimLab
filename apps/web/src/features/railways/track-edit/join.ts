/**
 * Join tracks that meet end to end: their free ends, the pair meeting at a place, joining two into one with
 * everything on the second moved onto it, the Join tool over the selected tracks, and the slips that follow
 * their crossing after an edit.
 */
import { builtS, movedAlong } from "../switchPins";
import { mergedEnd, mergeEnds } from "../merges";
import type { CrossingView, LonLat, Network, Pi, SignalAt, Track } from "../types";
import {
  ENDS_MEET_M,
  onTrack,
  replaceTrack,
  type EditView,
  type TrackEditError,
  type TrackEditResult,
  type XY,
} from "./shared";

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
  return meetingPairs(ends)[0] ?? null;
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
  return meetingPairs(freeEnds(doc));
}

/** Every pair of the given free ends meeting end to end: the end of the first track on the start of the second. */
function meetingPairs(ends: FreeEnd[]): [number, number][] {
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
