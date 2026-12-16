/**
 * What a track needs room for, drawn on the map beside it while it is drawn or selected: the straight out of a
 * station or turnout before its first curve, the turnouts it leaves or carries, and its ramps between levels, each
 * with its length. Planners asked why turnouts and station exits need such long straights (Homlo, Hijaz lines).
 */
import type { FeatureCollection, LonLat, Network, RailView, TrackView } from "./types";

/** What a stretch is: a straight lead, a turnout or a ramp. */
export type NeedKind = "straight" | "turnout" | "ramp";

/** Metres per degree of latitude. */
const M_PER_DEG = 111_320;

/** Purpose: the chainage of each point of a centre line, m (as the engine measures it, to centimetres). */
function chainages(line: readonly LonLat[]): number[] {
  const out = [0];
  for (let i = 1; i < line.length; i++) {
    const [a, b] = [line[i - 1]!, line[i]!];
    const kx = Math.cos((((a[1] + b[1]) / 2) * Math.PI) / 180);
    out.push(out[i - 1]! + Math.hypot((b[0] - a[0]) * kx, b[1] - a[1]) * M_PER_DEG);
  }
  return out;
}

/** Purpose: the part of a centre line between two chainages, m. Output: at least two points, or none. */
function slice(line: readonly LonLat[], s: readonly number[], from: number, to: number): LonLat[] {
  const at = (x: number): LonLat => {
    let i = 1;
    while (i < s.length - 1 && s[i]! < x) i++;
    const [a, b, s0, s1] = [line[i - 1]!, line[i]!, s[i - 1]!, s[i]!];
    const f = s1 > s0 ? Math.min(1, Math.max(0, (x - s0) / (s1 - s0))) : 0;
    return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
  };
  const [lo, hi] = [Math.max(0, from), Math.min(s[s.length - 1] ?? 0, to)];
  if (line.length < 2 || hi - lo < 0.5) return [];
  return [at(lo), ...line.filter((_, i) => s[i]! > lo && s[i]! < hi), at(hi)];
}

/**
 * Purpose: the stretches the given tracks need room for, as map lines with their kind and length: the straight
 * from an end at a station or turnout up to the first curve, every turnout on the track or that it leaves from,
 * and every ramp. Inputs: the drawing, its view, the tracks, and the label of a stretch. Output: GeoJSON lines with
 * `kind`, `length_m` and `label`.
 */
export function straightNeeds(
  doc: Network,
  view: RailView,
  ids: readonly number[],
  label: (kind: NeedKind, m: number) => string,
): FeatureCollection {
  const features: FeatureCollection["features"] = [];
  const add = (kind: NeedKind, line: LonLat[], m: number) => {
    if (line.length < 2) return;
    features.push({
      type: "Feature",
      geometry: { type: "LineString", coordinates: line },
      properties: { kind, length_m: m, label: label(kind, Math.round(m)) },
    });
  };
  const byId = new Map<number, TrackView>(view.tracks.map((t) => [t.id, t]));
  const turnouts = new Set<number>();
  for (const id of ids) {
    const t = doc.tracks.find((x) => x.id === id);
    const tv = byId.get(id);
    if (!t) continue;
    // The turnouts on the track and those it leaves from or runs into.
    for (const sw of view.switches) if (sw.track === id) turnouts.add(sw.id);
    for (const a of [t.start, t.end]) if (a?.type === "switch") turnouts.add(a.switch);
    if (!tv || tv.centre.length < 2) continue;
    const s = chainages(tv.centre);
    const length = s[s.length - 1]!;
    // The straights out of an end at a station or turnout: up to the first curve, from the last.
    const curves = tv.curves.flatMap((c) =>
      c.s0_m !== undefined && c.s1_m !== undefined && c.s1_m > c.s0_m ? [{ s0: c.s0_m, s1: c.s1_m }] : [],
    );
    const fromStart = t.start.type !== "free";
    const fromEnd = !!t.end && t.end.type !== "free";
    if (!curves.length) {
      if (fromStart || fromEnd) add("straight", slice(tv.centre, s, 0, length), length);
    } else {
      const firstCurve = Math.min(...curves.map((c) => c.s0));
      const lastCurve = Math.max(...curves.map((c) => c.s1));
      if (fromStart) add("straight", slice(tv.centre, s, 0, firstCurve), firstCurve);
      if (fromEnd) add("straight", slice(tv.centre, s, lastCurve, length), length - lastCurve);
    }
    for (const r of tv.levels.filter((z) => z.level === "ramp"))
      add("ramp", slice(tv.centre, s, r.from_m, r.to_m), r.to_m - r.from_m);
  }
  for (const id of turnouts) {
    const sw = view.switches.find((x) => x.id === id);
    const tv = sw && byId.get(sw.track);
    if (!sw || !tv || tv.centre.length < 2) continue;
    add("turnout", slice(tv.centre, chainages(tv.centre), sw.s0, sw.s1), sw.s1 - sw.s0);
  }
  return { type: "FeatureCollection", features };
}
