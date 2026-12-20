/**
 * Merges: a double track's two tracks flowing into one at its end, on its centre axis, where a single track carries
 * on (Homlo, 18 and 20 Dec 2026). The engine places the merge at the end its direction faces; the single track starts
 * or ends at its one leg.
 */
import { nextId, repairAnchors } from "./doc";
import type { Anchor, Network, RailView, Switch, Track } from "./types";

type End = "start" | "end";

/** Ends this close (m) are the same point (as the snap points: a track drawn to one meets it exactly). */
const SAME_M = 0.01;

const freeAt = (t: Track, e: End) => {
  const a = e === "start" ? t.start : t.end;
  return a && a.type === "free" ? a : null;
};

/** Purpose: the merge at one end of a track, if it has one. */
export function mergeAt(doc: Network, track: number, end: End): Switch | undefined {
  return doc.switches.find(
    (w) => w.kind === "merge" && w.track === track && w.direction >= 0 === (end === "end"),
  );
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
  const id = nextId(doc);
  const w: Switch = {
    id,
    kind: "merge",
    track: d.id,
    s: 0,
    element,
    side: 1,
    direction: double.end === "end" ? 1 : -1,
    flip: false,
  };
  const leg: Anchor = { type: "switch", switch: id, leg: 0 };
  return [
    {
      ...doc,
      switches: [...doc.switches, w],
      tracks: doc.tracks.map((t) => (t.id === s.id ? { ...t, [single.end]: leg } : t)),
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
    if (!t || !a) continue;
    let other: { t: Track; end: End } | null = null;
    for (const o of d.tracks) {
      if (o.id === t.id || o.tracks === t.tracks) continue;
      const end = (["start", "end"] as const).find((e) => {
        const b = freeAt(o, e);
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
 * Purpose: a drawing without the merges on a track (made single, so it has nothing to merge). The single tracks that
 * left their legs end freely where the merge was, at the double track's end.
 * Output: the same object when the track has no merge.
 */
export function withoutMerges(doc: Network, track: number): Network {
  const t = doc.tracks.find((x) => x.id === track);
  const gone = doc.switches.filter((w) => w.kind === "merge" && w.track === track);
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
