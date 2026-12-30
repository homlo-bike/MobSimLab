import type { EngineMsg } from "../../i18n/engine";
import type { CheckFix } from "../../shell/checks";
import type { Selection } from "./editorState";
import { addChangeover, kindOf, updateSignal } from "./doc";
import { TIDY_M, type Tidied, tidyPoints, tidyTrack } from "./tidyPoints";
import type { IssueView, Level, LonLat, Network, Pi, SignalView, StationView, Track } from "./types";

/** How far from a finding's place a track's corner point may be and still be the one it is about, m. */
const AT_POINT_M = 2;

/** Texts of the fixes, in the app language. */
export interface FixTexts {
  setRadius: (radius: string) => string;
  widenAll: string;
  showPoint: string;
  showSteepest: string;
  makeElevated: string;
  makeUnderground: string;
  adviceRampLength: string;
  adviceStationGround: string;
  setStorage: string;
  deleteTrack: string;
  selectTrack: string;
  removeExtraPoints: string;
  /** "Tidy whole track (drop {count} points)" */
  tidyPoints: (count: string) => string;
  addChangeover: string;
  matchLevel: string;
  deleteChangeover: string;
  adviceJoinStorage: string;
  adviceSameGauge: string;
  lengthenPlatform: (length: string) => string;
  selectStation: string;
  selectSwitch: string;
  selectSignal: string;
  makeMainSignal: string;
  deleteSignal: string;
  adviceDiamondFlat: string;
  resetSignals: string;
}

/** What the fixes may do in the railway editor. */
export interface FixActions {
  doc: Network;
  setDoc: (d: Network) => void;
  select: (s: Selection | null) => void;
  showIssue: (at: LonLat | null, ref: number | null) => void;
  /** Degrees to the drawing's local metres. */
  local: (ll: LonLat) => [number, number];
  /** Delete an element of the drawing by id, as the editor's Delete does. */
  remove: (id: number) => void;
  /** The plan's signals, generated ones too, so a finding on one can select it. */
  signals?: SignalView[];
  /** The built stations, so a fix can allow for their shape (tapered tips are not usable platform). */
  stations?: StationView[];
  /** Drop the planner's signal changes, so the plan is the generated one again. */
  resetSignals?: () => void;
  /** A track's centre line as built, local metres; null when the build has no such track. */
  centreOf?: (track: number) => [number, number][] | null;
}

/** Each track's tidied points, kept while the track is unchanged, so a long Checks list tidies each track once. */
const tidiedOf = new WeakMap<Track, Tidied>();

/** What to show under a check: advice and the changes that mend it. */
export interface IssueFix {
  advice?: string;
  fixes?: CheckFix[];
}

/** Purpose: a length argument of an engine message ("300 m") as metres, or null. */
function metresArg(msg: EngineMsg | null | undefined, name: string): number | null {
  const v = msg?.args?.[name];
  if (typeof v !== "string") return null;
  const m = /^([0-9]+(?:\.[0-9]+)?)\s*m$/.exec(v.trim());
  return m ? Number(m[1]) : null;
}

/** Purpose: the corner point of a track at a finding's place, or -1 when none is there. */
function pointAt(t: Track, at: LonLat | null, local: (ll: LonLat) => [number, number]): number {
  if (!at) return -1;
  const [x, y] = local(at);
  let best = -1;
  let bestD = AT_POINT_M;
  t.points.forEach((p, k) => {
    const d = Math.hypot(p.x - x, p.y - y);
    if (d <= bestD) {
      best = k;
      bestD = d;
    }
  });
  return best;
}

/** Purpose: the drawing with one track's corner points changed. */
function withPoints(doc: Network, id: number, f: (points: Pi[]) => Pi[]): Network {
  return { ...doc, tracks: doc.tracks.map((t) => (t.id === id ? { ...t, points: f(t.points) } : t)) };
}

/** Control points closer than this to the one before lie on top of it (the railway check's rule), m. */
const STACKED_POINTS_M = 0.5;

/** Purpose: the level a finding's message names under an argument (a level label message), or null. */
function levelArg(msg: EngineMsg | null | undefined, name: string): Level | null {
  const v = msg?.args?.[name];
  const key = typeof v === "object" ? v.key : "";
  const m = /^rail\.level\.(underground2|underground|cutting|street|elevated2|elevated)$/.exec(key);
  return m ? (m[1] as Level) : null;
}

/**
 * Purpose: the track with one of its ends moved to a level, the rest of it kept where it is: a free end gets the
 * level itself; at the start otherwise the track's own level changes, with every corner point that took it kept at
 * the old one; at the end otherwise the last corner point (or, without one, the track) gets it.
 */
export function withEndLevel(t: Track, atStart: boolean, level: Level): Track {
  if (atStart) {
    if (t.start.type === "free") return { ...t, start: { ...t.start, level } };
    return { ...t, level, points: t.points.map((p) => ({ ...p, level: p.level ?? t.level })) };
  }
  if (t.end?.type === "free") return { ...t, end: { ...t.end, level } };
  if (!t.points.length) return { ...t, level };
  return { ...t, points: t.points.map((p, j) => (j === t.points.length - 1 ? { ...p, level } : p)) };
}

/** Purpose: a length for a button, as "300 m". */
function metres(m: number): string {
  return `${Math.round(m)} m`;
}

/**
 * Purpose: the fix of a railway check (the fixes list, groups R to G): advice where the finding does not say what
 * to do, and buttons that change the drawing or select what is to be changed.
 * Inputs: the finding, the editor's drawing and actions, and the fix texts. Output: nothing for a finding without a
 * fix. Side effects: none until a fix runs; each change goes through `setDoc`, so it can be undone.
 */
export function railIssueFix(i: IssueView, a: FixActions, tx: FixTexts): IssueFix {
  const key = i.msg?.key;
  if (!key) return {};
  const track = i.ref_id !== null ? a.doc.tracks.find((t) => t.id === i.ref_id) : undefined;
  const k = track ? pointAt(track, i.at, a.local) : -1;
  const showPoint: CheckFix[] =
    track && k >= 0
      ? [
          {
            label: tx.showPoint,
            run: () => {
              a.showIssue(i.at, track.id);
              a.select({ id: track.id, pi: k });
            },
          },
        ]
      : [];
  const setRadius = (r: number): CheckFix[] =>
    track && k >= 0
      ? [
          {
            label: tx.setRadius(metres(r)),
            run: () =>
              a.setDoc(
                withPoints(a.doc, track.id, (ps) => ps.map((p, j) => (j === k ? { ...p, radius_m: r } : p))),
              ),
          },
        ]
      : [];
  // A track drawn by hand with many close points: drop those that only add small kinks (at most TIDY_M off), with
  // its bridges, tunnels, single stretches and signals kept where they are. Only for tight-curve findings.
  const tidy = (): CheckFix[] => {
    const centreOf = a.centreOf;
    if (!track || !centreOf) return [];
    let t = tidiedOf.get(track);
    if (!t) tidiedOf.set(track, (t = tidyPoints(track, TIDY_M)));
    if (!t.dropped) return [];
    return [
      {
        label: tx.tidyPoints(String(t.dropped)),
        run: () => {
          const centre = centreOf(track.id);
          const done = centre && tidyTrack(a.doc, track.id, TIDY_M, centre);
          if (done) a.setDoc(done.doc);
        },
      },
    ];
  };
  const selectTrack = (id: number): CheckFix => ({
    label: tx.selectTrack,
    run: () => {
      a.showIssue(i.at, id);
      a.select({ id });
    },
  });
  // A finding with no fix of its own: select what it is about, so its inspector shows.
  const selectRef = (): IssueFix => {
    const id = i.ref_id;
    if (id === null) return {};
    const labels: Record<string, string> = {
      track: tx.selectTrack,
      station: tx.selectStation,
      switch: tx.selectSwitch,
      signal: tx.selectSignal,
    };
    const label = labels[kindOf(a.doc, id, a.signals) ?? ""];
    return label
      ? {
          fixes: [
            {
              label,
              run: () => {
                a.showIssue(i.at, id);
                a.select({ id });
              },
            },
          ],
        }
      : {};
  };
  // From the corner point nearest the finding on; a track without corner points changes as a whole.
  const levelFix = (level: Level): CheckFix[] => {
    if (!track) return [];
    const nearest = nearestPoint(track, i.at, a.local);
    return [
      {
        label: level === "elevated" ? tx.makeElevated : tx.makeUnderground,
        run: () => {
          if (nearest < 0)
            a.setDoc({
              ...a.doc,
              tracks: a.doc.tracks.map((t) => (t.id === track.id ? { ...t, level } : t)),
            });
          else
            a.setDoc(
              withPoints(a.doc, track.id, (ps) => ps.map((p, j) => (j === nearest ? { ...p, level } : p))),
            );
          a.select({ id: track.id, ...(nearest >= 0 ? { pi: nearest } : {}) });
        },
      },
    ];
  };
  switch (key) {
    case "rail.alignment.radius_below_minimum": {
      const min = metresArg(i.msg, "minimum");
      return { fixes: [...(min ? setRadius(Math.ceil(min)) : showPoint), ...tidy()] };
    }
    case "rail.alignment.radius_below_recommended": {
      const rec = metresArg(i.msg, "recommended");
      return { fixes: rec ? setRadius(Math.ceil(rec)) : showPoint };
    }
    case "rail.alignment.radius_below_recommended_many": {
      const rec = metresArg(i.msg, "recommended");
      if (!track || !rec) return {};
      return {
        fixes: [
          {
            label: tx.widenAll,
            run: () =>
              a.setDoc(
                withPoints(a.doc, track.id, (ps) =>
                  ps.map((p) =>
                    p.radius_m != null && p.radius_m < rec ? { ...p, radius_m: Math.ceil(rec) } : p,
                  ),
                ),
              ),
          },
        ],
      };
    }
    case "rail.alignment.radius_below_minimum_squeezed":
    case "rail.alignment.radius_below_minimum_many":
      return { fixes: [...showPoint, ...tidy()] };
    case "rail.alignment.turn_too_sharp":
    case "rail.alignment.ramps_overlap":
    case "rail.alignment.ramp_not_clear":
      return { fixes: showPoint };
    case "rail.alignment.ramp_too_long":
      return { advice: tx.adviceRampLength };
    case "rail.terrain.track_climbs":
    case "rail.terrain.track_falls":
    case "rail.terrain.design_steep":
      return track ? { fixes: [{ label: tx.showSteepest, run: () => a.showIssue(i.at, track.id) }] } : {};
    case "rail.terrain.street_track_above":
      return { fixes: levelFix("elevated") };
    case "rail.terrain.street_track_below":
      return { fixes: levelFix("underground") };
    case "rail.street.mode_no_crossing_street":
    case "rail.street.mode_no_crossing_path":
    case "rail.street.motorway":
    case "rail.street.third_rail":
      return { fixes: [...levelFix("elevated"), ...levelFix("underground")] };
    case "rail.terrain.station_street_falls":
      return { advice: tx.adviceStationGround };
    case "rail.track.open_start":
    case "rail.track.open_end":
      return track && track.use !== "storage"
        ? {
            fixes: [
              {
                label: tx.setStorage,
                run: () =>
                  a.setDoc({
                    ...a.doc,
                    tracks: a.doc.tracks.map((t) => (t.id === track.id ? { ...t, use: "storage" } : t)),
                  }),
              },
            ],
          }
        : {};
    case "rail.track.lost_start":
      return track ? { fixes: [{ label: tx.deleteTrack, run: () => a.remove(track.id) }] } : {};
    case "rail.track.lost_end":
    case "rail.track.single_joins_two":
    case "rail.track.double_joins_one":
    case "rail.track.station_tracks_end":
    case "rail.track.storage_short":
    case "rail.track.storage_short_unnamed":
    case "rail.track.through_station":
    case "rail.track.clearance":
    case "rail.track.join_height_differs_track":
    case "rail.track.join_height_differs_switch":
      return track ? { fixes: [selectTrack(track.id)] } : {};
    case "rail.track.stacked_points":
      return track
        ? {
            fixes: [
              {
                label: tx.removeExtraPoints,
                run: () =>
                  a.setDoc(
                    withPoints(a.doc, track.id, (ps) =>
                      ps.filter(
                        (p, j) =>
                          j === 0 || Math.hypot(p.x - ps[j - 1]!.x, p.y - ps[j - 1]!.y) >= STACKED_POINTS_M,
                      ),
                    ),
                  ),
              },
            ],
          }
        : {};
    case "rail.track.storage_unreached":
      return { advice: tx.adviceJoinStorage };
    case "rail.track.joins_other_gauge":
      return { advice: tx.adviceSameGauge };
    case "rail.existing.other_system":
    case "rail.track.joins_other_system_track":
    case "rail.track.joins_other_system_switch":
    case "rail.track.joins_other_system_station": {
      const at = i.at;
      if (!at) return {};
      return {
        fixes: [
          {
            label: tx.addChangeover,
            run: () => {
              const [x, y] = a.local(at);
              const [d, id] = addChangeover(a.doc, x, y);
              a.setDoc(d);
              a.select({ id });
            },
          },
        ],
      };
    }
    case "rail.track.join_level_differs_track":
    case "rail.track.join_level_differs_switch": {
      const level = levelArg(i.msg, "other_level");
      if (!track || !level || !i.at) return {};
      const [x, y] = a.local(i.at);
      const ends = trackEnds(track);
      // The end the finding is at: the nearer of the two, the start when its place is unknown.
      const atStart =
        !ends.end || (ends.start !== null && dist(ends.start, [x, y]) <= dist(ends.end, [x, y]));
      return {
        fixes: [
          {
            label: tx.matchLevel,
            run: () => {
              a.setDoc({
                ...a.doc,
                tracks: a.doc.tracks.map((t) => (t.id === track.id ? withEndLevel(t, atStart, level) : t)),
              });
              a.select({ id: track.id });
            },
          },
        ],
      };
    }
    case "rail.changeover.no_join": {
      const id = i.ref_id;
      return id !== null && a.doc.changeovers?.some((c) => c.id === id)
        ? { fixes: [{ label: tx.deleteChangeover, run: () => a.remove(id) }] }
        : {};
    }
    case "rail.station.platform_short": {
      const st = a.doc.stations.find((x) => x.id === i.ref_id);
      const train = metresArg(i.msg, "train");
      const tol = metresArg(i.msg, "tolerance");
      if (!st || train === null || tol === null) return selectRef();
      // Tapered tips are too narrow to board from, so the platform grows by what they take.
      const shape = a.stations?.find((x) => x.id === st.id)?.shape;
      const tips = shape ? Math.max(0, shape.platform_length_m - shape.usable_platform_m) : 0;
      const need = Math.ceil(train + tol + tips);
      return {
        fixes: [
          {
            label: tx.lengthenPlatform(metres(need)),
            run: () => {
              a.setDoc({
                ...a.doc,
                stations: a.doc.stations.map((x) => (x.id === st.id ? { ...x, platform_length_m: need } : x)),
              });
              a.select({ id: st.id });
            },
          },
        ],
      };
    }
    case "rail.switch.on_curve": {
      const sw = a.doc.switches.find((x) => x.id === i.ref_id);
      const host = sw ? a.doc.tracks.find((t) => t.id === sw.track) : undefined;
      const limit = metresArg(i.msg, "limit");
      const n = host ? nearestPoint(host, i.at, a.local) : -1;
      if (!host || limit === null || n < 0) return selectRef();
      return {
        fixes: [
          {
            label: tx.setRadius(metres(Math.ceil(limit))),
            run: () =>
              a.setDoc(
                withPoints(a.doc, host.id, (ps) =>
                  ps.map((p, j) => (j === n ? { ...p, radius_m: Math.ceil(limit) } : p)),
                ),
              ),
          },
        ],
      };
    }
    case "rail.plan.storage_no_exit_signal":
    case "rail.signal.removed_storage_exit": {
      const reset = a.resetSignals;
      return reset ? { fixes: [{ label: tx.resetSignals, run: reset }] } : {};
    }
    case "rail.crossing.diamond_too_flat":
      return { advice: tx.adviceDiamondFlat };
    case "rail.signal.not_main": {
      const id = i.ref_id;
      if (id === null || !a.doc.signals?.some((x) => x.id === id)) return selectRef();
      return {
        fixes: [
          {
            label: tx.makeMainSignal,
            run: () => {
              a.setDoc(updateSignal(a.doc, id, (x) => ({ ...x, kind: "main" }), a.signals));
              a.select({ id });
            },
          },
        ],
      };
    }
    case "rail.signal.off_track": {
      const id = i.ref_id;
      return id !== null && kindOf(a.doc, id, a.signals) === "signal"
        ? { fixes: [{ label: tx.deleteSignal, run: () => a.remove(id) }] }
        : {};
    }
    default:
      return i.severity === "error" || i.severity === "warning" ? selectRef() : {};
  }
}

/** Purpose: the distance between two places in local metres. */
function dist(p: [number, number], q: [number, number]): number {
  return Math.hypot(p[0] - q[0], p[1] - q[1]);
}

/**
 * Purpose: where a track's two ends lie, local metres, as far as the drawing says: a free end's own place, else the
 * nearest corner point (a station or switch end lies beyond it); null for an end with neither.
 */
function trackEnds(t: Track): { start: [number, number] | null; end: [number, number] | null } {
  const first = t.points[0];
  const last = t.points[t.points.length - 1];
  const start: [number, number] | null =
    t.start.type === "free" ? [t.start.x, t.start.y] : first ? [first.x, first.y] : null;
  const end: [number, number] | null =
    t.end?.type === "free" ? [t.end.x, t.end.y] : last ? [last.x, last.y] : null;
  return { start, end };
}

/** Purpose: the corner point of a track nearest a place, at any distance; -1 without corner points or place. */
function nearestPoint(t: Track, at: LonLat | null, local: (ll: LonLat) => [number, number]): number {
  if (!at || !t.points.length) return -1;
  const [x, y] = local(at);
  let best = 0;
  t.points.forEach((p, k) => {
    if (Math.hypot(p.x - x, p.y - y) < Math.hypot(t.points[best]!.x - x, t.points[best]!.y - y)) best = k;
  });
  return best;
}
