/**
 * Where the railway's service lines run on a map that shows them all (the pinned "Service lines" layer, the GIS
 * export): along the drawn tracks from station to station, through the switches, as the design joins them.
 *
 * The drawing says how tracks join: a track starts and ends at a station, at a switch on another track, or at a
 * free end; a switch sits at a chainage of the track it is on. The built view gives each track's centre line.
 * A published line is drawn along the exact route its trains take in the timetable: the stretches of track the
 * planner picked, the side of a double track, the crossovers and the platforms included (linePaths.ts), as long as
 * the tracks have not changed since. Otherwise, between two stations a line takes the shortest way along the
 * tracks; where no track joins them, a straight line.
 */
import { cutPolyline } from "../noise/timetabled";
import { stretchLines, trackLayoutKey, type LinePaths } from "./linePaths";
import type { PinsView } from "./pinsView";
import type { LonLat, Network } from "./types";

interface Edge {
  to: string;
  path: LonLat[];
  length: number;
}

/** Purpose: the track graph of a drawing over its build: nodes are stations, switches and free ends. */
function graph(doc: Network, view: Pick<PinsView, "tracks">): Map<string, Edge[]> {
  const edges = new Map<string, Edge[]>();
  const link = (a: string, b: string, path: LonLat[], length: number) => {
    if (path.length < 2) return;
    edges.set(a, [...(edges.get(a) ?? []), { to: b, path, length }]);
    edges.set(b, [...(edges.get(b) ?? []), { to: a, path: [...path].reverse(), length }]);
  };
  const built = new Map((view.tracks ?? []).map((t) => [t.id, t]));
  const nodeOf = (a: Network["tracks"][number]["start"] | null, track: number, end: string): string => {
    if (a?.type === "station") return `s${a.station}`;
    if (a?.type === "switch") return `w${a.switch}`;
    return `f${track}${end}`;
  };
  for (const t of doc.tracks ?? []) {
    const b = built.get(t.id);
    if (!b || b.centre.length < 2) continue;
    const cuts = (doc.switches ?? [])
      .filter((w) => w.track === t.id && w.s > 0 && w.s < b.length_m)
      .sort((x, y) => x.s - y.s);
    let from = nodeOf(t.start, t.id, "a");
    let at = 0;
    for (const w of cuts) {
      link(from, `w${w.id}`, cutPolyline(b.centre, at, w.s, b.length_m), w.s - at);
      from = `w${w.id}`;
      at = w.s;
    }
    link(from, nodeOf(t.end, t.id, "b"), cutPolyline(b.centre, at, b.length_m, b.length_m), b.length_m - at);
  }
  return edges;
}

/** Purpose: the shortest way along the tracks from one node to another (Dijkstra), or null when none joins them. */
function shortest(edges: Map<string, Edge[]>, from: string, to: string): LonLat[] | null {
  const best = new Map<string, number>([[from, 0]]);
  const via = new Map<string, { from: string; edge: Edge }>();
  const open = new Set([from]);
  const done = new Set<string>();
  while (open.size) {
    let node = "";
    let d = Infinity;
    for (const n of open)
      if (best.get(n)! < d) {
        node = n;
        d = best.get(n)!;
      }
    open.delete(node);
    done.add(node);
    if (node === to) break;
    for (const e of edges.get(node) ?? []) {
      if (done.has(e.to)) continue;
      const nd = d + e.length;
      if (nd < (best.get(e.to) ?? Infinity)) {
        best.set(e.to, nd);
        via.set(e.to, { from: node, edge: e });
        open.add(e.to);
      }
    }
  }
  if (!via.has(to)) return null;
  const parts: LonLat[][] = [];
  for (let n = to; n !== from;) {
    const v = via.get(n)!;
    parts.push(v.edge.path);
    n = v.from;
  }
  const out: LonLat[] = [];
  for (const p of parts.reverse()) out.push(...p);
  return out;
}

/**
 * Purpose: each service line's way along the tracks, by line id, as one or more map lines: the published route
 * (`published`, when it was made on the drawing's current tracks), else through every stop in turn along the
 * shortest way, a straight line between two stops no track joins. Lines with fewer than two stops at built
 * stations have none.
 */
export function lineRoutes(
  doc: Network | null | undefined,
  view: PinsView | null | undefined,
  published?: LinePaths | null,
): Map<string, LonLat[][]> {
  const out = new Map<string, LonLat[][]>();
  if (!doc || !view) return out;
  const at = new Map(view.stations.map((s) => [s.id, s.lonlat]));
  const current = published && published.key === trackLayoutKey(doc) ? published.lines : null;
  let edges: Map<string, Edge[]> | null = null;
  const legs = new Map<string, LonLat[] | null>();
  for (const l of doc.lines ?? []) {
    const stops = l.stations.filter((id) => at.has(id));
    if (stops.length < 2) continue;
    const own = current?.[l.id] ? stretchLines(current[l.id]!, view) : [];
    if (own.length) {
      out.set(l.id, own);
      continue;
    }
    edges ??= graph(doc, view);
    const path: LonLat[] = [];
    for (let i = 0; i + 1 < stops.length; i++) {
      const [a, b] = [stops[i]!, stops[i + 1]!];
      const key = `${a}|${b}`;
      if (!legs.has(key)) legs.set(key, a === b ? null : shortest(edges, `s${a}`, `s${b}`));
      const leg = legs.get(key) ?? [at.get(a)!, at.get(b)!];
      path.push(...leg);
    }
    out.set(l.id, [path]);
  }
  return out;
}
