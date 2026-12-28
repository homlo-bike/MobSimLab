/**
 * A station dropped on a track: where it fits nearest the click, on a straight or the constant part of a curve,
 * the track split there and joined to the station's ends; and a track's heading for a station beside it.
 */
import { platformCounts } from "../doc";
import type { Anchor, CurveView, LonLat, ModeParams, Network, Track, TrackView } from "../types";
import {
  measuredCentre,
  pointAt,
  SPLIT_CLEAR_M,
  SPLIT_LEAD_M,
  type EditView,
  type TrackEditError,
  type TrackEditResult,
  type XY,
} from "./shared";
import { splitTrack } from "./split";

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
  const { best, why } = stationPlace(view, t, v, curves, sClick, half, reach, leastRadius);
  if (!best) return { error: why };
  const s = best.s;
  const on = best.curve;
  const { line, scale } = measuredCentre(v, toLocal);
  const straight = pointAt(line, s / scale);
  // On a curve: its radius, turning the way the track turns there, and the place and direction along it.
  const { centre, dir, k } = on
    ? onCurve(t, line, scale, on, s)
    : { centre: straight.p, dir: straight.dir, k: 0 };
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
              rotation_deg: rotationDeg(dir),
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
 * Purpose: where a station's centre goes on a track: nearest the click, at most the station's own length away,
 * wholly on a straight or wholly on the constant part of one curve wide enough for it.
 * Inputs: the last build's view, the track and its built view, the track's curves with their chainages, the
 * chainage clicked, the half length the station takes (m, with room either side), how far its tracks reach from its
 * centre (m) and the least radius it may follow (m). Output: the chainage and the curve it is on (null on a
 * straight), or why it fits nowhere near.
 */
function stationPlace(
  view: EditView,
  t: Track,
  v: TrackView,
  curves: CurveView[],
  sClick: number,
  half: number,
  reach: number,
  leastRadius: number,
): { best: { s: number; curve: CurveView | null }; why: null } | { best: null; why: TrackEditError } {
  // Why a station centred at `x` does not fit, apart from the curves.
  const blocked = (x: number): TrackEditError | null => {
    if (x - half < 0 || x + half > v.length_m) return "rail.edit.splitNearEnd";
    if (view.switches.some((w) => w.track === t.id && x + half > w.s0 && x - half < w.s1))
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
  return best
    ? { best, why: null }
    : { best: null, why: why ?? blocked(sClick) ?? "rail.edit.stationNoRoom" };
}

/**
 * Purpose: a station's place and direction on a curve, and the curve's curvature (1/m, left positive, looking along
 * the chainage). The place and direction are worked out along the curve as the engine draws it (`alignment.rs`,
 * `template`), from the planner's point: the map's centre line has chords some 20 m long on a curve, and its
 * chainage drifts by a metre or so over a long track.
 * Inputs: the track, its centre line measured and the scale to the engine's chainage, the curve and the chainage.
 */
function onCurve(
  t: Track,
  line: { p: XY; s: number }[],
  scale: number,
  on: CurveView,
  s: number,
): { centre: XY; dir: XY; k: number } {
  const pi = t.points[on.pi!]!;
  const back = pointAt(line, (on.s0_m! - 2) / scale).p;
  const hIn = Math.atan2(pi.y - back[1], pi.x - back[0]);
  const d = (on.deflection_deg * Math.PI) / 180;
  const ls = Math.max(0, on.transition_m);
  const k = (Math.sign(d) || 1) / on.radius_m;
  // How far before the point the curve starts: its tangent length.
  const whole = 2 * ls + on.radius_m * Math.max(0, Math.abs(d) - ls / on.radius_m);
  const end = alongCurve([0, 0], 0, Math.abs(k), ls, whole, whole).p;
  const tangentLength = end[0] - end[1] / Math.tan(Math.abs(d));
  const ts: XY = [pi.x - Math.cos(hIn) * tangentLength, pi.y - Math.sin(hIn) * tangentLength];
  const { p: centre, dir } = alongCurve(ts, hIn, k, ls, s - on.s0_m!);
  return { centre, dir, k };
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
  const { line, scale } = measuredCentre(v, toLocal);
  const { dir } = pointAt(line, s / scale);
  return rotationDeg(dir);
}

/** Purpose: a direction as a station's rotation: degrees counter-clockwise from east, rounded to a hundredth. */
function rotationDeg(dir: XY): number {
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
