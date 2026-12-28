/** What every track edit shares: the result and error types, the view of the last build it reads, and small geometry. */
import type {
  ConnectionView,
  Level,
  LonLat,
  ModeParams,
  Network,
  RailMode,
  RailView,
  SignalAt,
  SwitchPin,
  Track,
  TrackView,
} from "../types";

/** Nearest a split may come to a curve, a switch or a track end, m: room for the ends to be told apart. */
export const SPLIT_CLEAR_M = 5;
/** The straight a split leaves at each new end, m. */
export const SPLIT_LEAD_M = 30;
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

export type XY = [number, number];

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
export function measured(pts: XY[]): { p: XY; s: number }[] {
  let s = 0;
  return pts.map((p, i) => {
    if (i > 0) s += Math.hypot(p[0] - pts[i - 1]![0], p[1] - pts[i - 1]![1]);
    return { p, s };
  });
}

/** Purpose: the point at chainage `s` on a measured polyline and the unit direction there. */
export function pointAt(line: { p: XY; s: number }[], s: number): { p: XY; dir: XY } {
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
export function chainageOf(line: { p: XY; s: number }[], q: XY): number {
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
export function levelAt(v: TrackView, s: number): Level | null {
  const z = v.levels.find((l) => s >= l.from_m && s <= l.to_m);
  return !z || z.level === "ramp" ? null : z.level;
}

/** Purpose: whether a signal place is on a track, and its chainage there. */
export function onTrack(at: SignalAt, id: number): at is Extract<SignalAt, { type: "track" }> {
  return at.type === "track" && at.track === id;
}

/** Purpose: the document with one track replaced by others (in its place in the list). */
export function replaceTrack(doc: Network, id: number, by: Track[]): Track[] {
  return doc.tracks.flatMap((t) => (t.id === id ? by : [t]));
}

/**
 * Purpose: a built track's centre line in local metres, measured along, with the scale from that measure to the
 * chainage the engine gives (the centre line's samples are a little shorter or longer).
 */
export function measuredCentre(
  v: TrackView,
  toLocal: (ll: LonLat) => XY,
): { line: { p: XY; s: number }[]; scale: number } {
  const line = measured(v.centre.map(toLocal));
  const scale = line.length ? v.length_m / (line[line.length - 1]!.s || 1) : 1;
  return { line, scale };
}

/** Purpose: the unit normal to the left of the line from `a` to `b`. */
export function normal(a: XY, b: XY): XY {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const l = Math.hypot(dx, dy) || 1;
  return [-dy / l, dx / l];
}
