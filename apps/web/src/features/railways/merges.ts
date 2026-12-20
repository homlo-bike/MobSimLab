/**
 * Merges: a double track's two tracks flowing into one at its end, on its centre axis, where a single track carries
 * on (Homlo, 18 and 20 Dec 2026). The engine places the merge at the end its direction faces; the single track starts
 * or ends at its one leg.
 */
import { newTrack, nextId, repairAnchors } from "./doc";
import type {
  Anchor,
  Level,
  Network,
  Power,
  RailView,
  Switch,
  Track,
  TrackUse,
  TurnoutOption,
} from "./types";

type End = "start" | "end";

/** Ends this close (m) are the same point (as the snap points: a track drawn to one meets it exactly). */
const SAME_M = 0.01;

const freeAt = (t: Track, e: End) => {
  const a = e === "start" ? t.start : t.end;
  return a && a.type === "free" ? a : null;
};

/**
 * Purpose: whether a track's end is taken by a merge: its single track carries on there, so it is no free end to
 * snap to or join, though its anchor stays a free point.
 */
export function mergedEnd(doc: Network, track: number, end: End | 0 | 1): boolean {
  const e = end === 0 ? "start" : end === 1 ? "end" : end;
  return doc.switches.some(
    (w) => w.kind === "merge" && w.track === track && w.direction >= 0 === (e === "end"),
  );
}

/** Purpose: the merge at one end of a track, if it has one. */
export function mergeAt(doc: Network, track: number, end: End): Switch | undefined {
  return doc.switches.find(
    (w) => w.kind === "merge" && w.track === track && w.direction >= 0 === (end === "end"),
  );
}

/**
 * Purpose: put a merge at one end of a double track. Inputs: the drawing, the track and end, the catalogue turnout,
 * and the lowest id to give it (above a track still being drawn). Output: the drawing and the merge's id.
 */
export function addMerge(
  doc: Network,
  track: number,
  end: End,
  element: string,
  minId = 0,
): [Network, number] {
  const id = Math.max(nextId(doc), minId);
  const w: Switch = {
    id,
    kind: "merge",
    track,
    s: 0,
    element,
    side: 1,
    direction: end === "end" ? 1 : -1,
    flip: false,
  };
  return [{ ...doc, switches: [...doc.switches, w] }, id];
}

/**
 * Purpose: join a double track's free end and a single track's free end by a merge at the double track's end; the
 * single track then starts or ends at the merge's leg.
 * Inputs: the drawing, the double track's end, the single track's end and the catalogue turnout the merge is derived
 * from (the double track's mode's default). Output: the drawing and the merge's id, or null when the ends are not
 * a free double-track end without a merge and a free single-track end.
 */
export function mergeEnds(
  doc: Network,
  double: { track: number; end: End },
  single: { track: number; end: End },
  element: string,
): [Network, number] | null {
  const d = doc.tracks.find((t) => t.id === double.track);
  const s = doc.tracks.find((t) => t.id === single.track);
  if (!d || !s || d.tracks !== 2 || s.tracks !== 1 || !element) return null;
  if (!freeAt(d, double.end) || !freeAt(s, single.end) || mergeAt(doc, d.id, double.end)) return null;
  const [withMerge, id] = addMerge(doc, d.id, double.end, element);
  const leg: Anchor = { type: "switch", switch: id, leg: 0 };
  return [
    {
      ...withMerge,
      tracks: withMerge.tracks.map((t) => (t.id === s.id ? { ...t, [single.end]: leg } : t)),
    },
    id,
  ];
}

/**
 * Purpose: merge where track `id` was snapped to the free end of a drawn track with the other number of tracks: a
 * single track drawn to a double track's middle snap point, or a double track to a single track's end. Ends of the
 * same number of tracks are left to {@link joinAtFreeEnds}.
 * Inputs: the drawing, the track, and the merge's catalogue turnout for a double track. Output: the drawing.
 */
export function mergeAtFreeEnds(doc: Network, id: number, turnoutFor: (t: Track) => string | null): Network {
  let d = doc;
  for (const mine of ["start", "end"] as const) {
    const t = d.tracks.find((x) => x.id === id);
    const a = t && freeAt(t, mine);
    if (!t || !a || mergedEnd(d, t.id, mine)) continue;
    let other: { t: Track; end: End } | null = null;
    for (const o of d.tracks) {
      if (o.id === t.id || o.tracks === t.tracks) continue;
      const end = (["start", "end"] as const).find((e) => {
        const b = !mergedEnd(d, o.id, e) && freeAt(o, e);
        return b && Math.hypot(b.x - a.x, b.y - a.y) < SAME_M;
      });
      if (end) {
        other = { t: o, end };
        break;
      }
    }
    if (!other) continue;
    const [double, single] = t.tracks === 2 ? [{ t, end: mine }, other] : [other, { t, end: mine }];
    const element = turnoutFor(double.t);
    if (!element) continue;
    const r = mergeEnds(
      d,
      { track: double.t.id, end: double.end },
      { track: single.t.id, end: single.end },
      element,
    );
    if (r) d = r[0];
  }
  return d;
}

/**
 * Purpose: a drawing without the merges on a track (made single, so it has nothing to merge), or without the one
 * at an end (joined to a station or switch instead). The single tracks that left their legs end freely where the
 * merge was, at the double track's end.
 * Output: the same object when the track has no merge.
 */
export function withoutMerges(doc: Network, track: number, only?: End): Network {
  const t = doc.tracks.find((x) => x.id === track);
  const gone = doc.switches.filter(
    (w) => w.kind === "merge" && w.track === track && (!only || w.direction >= 0 === (only === "end")),
  );
  if (!t || !gone.length) return doc;
  const at = (w: Switch): Anchor | null => {
    const a = w.direction >= 0 ? t.end : t.start;
    return a && a.type === "free" ? { type: "free", x: a.x, y: a.y, level: a.level ?? t.level } : null;
  };
  const freed = (a: Anchor | null): Anchor | null => {
    if (!a || a.type !== "switch") return a;
    const w = gone.find((x) => x.id === a.switch);
    if (!w) return a;
    // A merge at an end joined elsewhere was an error: its tracks are cut loose as for a deleted switch.
    return at(w) ?? a;
  };
  return repairAnchors({
    ...doc,
    switches: doc.switches.filter((w) => !gone.includes(w)),
    tracks: doc.tracks.map((o) => {
      const start = freed(o.start)!;
      const end = freed(o.end);
      return start === o.start && end === o.end ? o : { ...o, start, end };
    }),
  });
}

/** Purpose: the catalogue turnout a merge on a track is derived from: its mode's default. Null without a view. */
export function mergeTurnout(view: RailView | null, t: Track, doc: Network): string | null {
  if (!view) return null;
  const m = t.mode ?? doc.mode;
  return view.modes[m]?.params.default_turnout || view.params.default_turnout || null;
}

/** Merge length when the catalogue turnout gives no radius or crossing, m (a 1:9 turnout at 4.5 m track centres). */
const MERGE_FALLBACK_M = 62;

/**
 * Purpose: how much double track a merge takes, m, as the engine works it out (`merge_length`): each track turns by
 * half the turnout's crossing angle on twice its radius towards the centre line, runs straight, and turns back.
 * Inputs: the catalogue turnout and the track centre distance, m.
 */
export function mergeLengthM(t: TurnoutOption | undefined, e: number): number {
  const r0 = t?.radius_m;
  const n = t?.crossing_ratio_n;
  if (!r0 || !n || !(e > 0)) return MERGE_FALLBACK_M;
  const r = 2 * r0;
  const half = e / 2;
  let beta = Math.atan(1 / n) / 2;
  if (2 * r * (1 - Math.cos(beta)) > half) beta = Math.acos(Math.min(1, Math.max(-1, 1 - half / (2 * r))));
  const endX = r * Math.sin(beta);
  const endY = half - r * (1 - Math.cos(beta));
  const rise = Math.max(0, endY - e / 4);
  return 2 * (beta > 1e-9 ? endX + rise / Math.tan(beta) : endX);
}

/** Straight double track beyond the merge on a station stub, m, so the merge stays clear of the spread. */
const STUB_MARGIN_M = 10;

/**
 * Purpose: how long a station stub must be: the spread from the station's track centres to the line's (as the
 * engine fits it, on a radius of at least 150 m), the merge, and a margin.
 * Inputs: the station's and the line's track centre distances, the mode's minimum radius (m) and the merge length.
 */
export function stubLengthM(stationE: number, lineE: number, minRadiusM: number, mergeM: number): number {
  const de = Math.abs(stationE - lineE);
  const spread = de > 0.01 ? 2 * Math.sqrt((Math.max(minRadiusM, 150) * de) / 2) : 0;
  return spread + mergeM + STUB_MARGIN_M;
}

/**
 * Purpose: a short double track out of two station tracks that merges into one at its far end, for a single track
 * snapped to the station's two-track connection point (Homlo, 18 Dec 2026: "Auto double stub with merge").
 * Inputs: the drawing, the connection (anchor, local point, the way out), the stub's length, the track settings,
 * the merge's catalogue turnout, and the lowest id to give (above a track still being drawn).
 * Output: the drawing and the merge's leg, where the single track starts or ends.
 */
export function stationStub(
  doc: Network,
  at: { anchor: Anchor; p: [number, number]; dir: [number, number] },
  lengthM: number,
  opts: { level: Level; power: Power; use: TrackUse; mode?: Track["mode"] },
  element: string,
  minId = 0,
): [Network, Anchor] {
  const base = newTrack(doc, at.anchor, { tracks: 2, level: opts.level, power: opts.power, use: opts.use });
  const id = Math.max(base.id, minId);
  const stub: Track = {
    ...base,
    id,
    ...(opts.mode ? { mode: opts.mode } : {}),
    end: {
      type: "free",
      x: at.p[0] + at.dir[0] * lengthM,
      y: at.p[1] + at.dir[1] * lengthM,
      level: opts.level,
    },
  };
  const [d, merge] = addMerge({ ...doc, tracks: [...doc.tracks, stub] }, id, "end", element, id + 1);
  return [d, { type: "switch", switch: merge, leg: 0 }];
}
