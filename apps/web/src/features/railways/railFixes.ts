import type { EngineMsg } from "../../i18n/engine";
import type { CheckFix } from "../../shell/checks";
import type { Selection } from "./editorState";
import type { IssueView, Level, LonLat, Network, Pi, Track } from "./types";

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
}

/** What the fixes may do in the railway editor. */
export interface FixActions {
  doc: Network;
  setDoc: (d: Network) => void;
  select: (s: Selection | null) => void;
  showIssue: (at: LonLat | null, ref: number | null) => void;
  /** Degrees to the drawing's local metres. */
  local: (ll: LonLat) => [number, number];
}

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
  switch (key) {
    case "rail.alignment.radius_below_minimum": {
      const min = metresArg(i.msg, "minimum");
      return { fixes: min ? setRadius(Math.ceil(min)) : showPoint };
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
    case "rail.terrain.street_track_below": {
      if (!track) return {};
      const level: Level = key.endsWith("above") ? "elevated" : "underground";
      const nearest = nearestPoint(track, i.at, a.local);
      return {
        fixes: [
          {
            label: level === "elevated" ? tx.makeElevated : tx.makeUnderground,
            run: () => {
              // From the corner point nearest the stretch on; a track without corner points changes as a whole.
              if (nearest < 0)
                a.setDoc({
                  ...a.doc,
                  tracks: a.doc.tracks.map((t) => (t.id === track.id ? { ...t, level } : t)),
                });
              else
                a.setDoc(
                  withPoints(a.doc, track.id, (ps) =>
                    ps.map((p, j) => (j === nearest ? { ...p, level } : p)),
                  ),
                );
              a.select({ id: track.id, ...(nearest >= 0 ? { pi: nearest } : {}) });
            },
          },
        ],
      };
    }
    case "rail.terrain.station_street_falls":
      return { advice: tx.adviceStationGround };
    default:
      return {};
  }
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
