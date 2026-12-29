/**
 * Joining track ends that meet into one network: two free ends on one spot become one track, and a free end that
 * lies on another track (or a third end where two meet) leaves it by a turnout there. Taking existing railways
 * over from OSM left every track end free, also where two lines met at one OSM node (Syria rebuild, tracks 52 and
 * 31, 53 and 32), and no tool could join existing track ends. The OSM nodes at the ends say which tracks meet where
 * they are taken-over tracks; otherwise their position does.
 */
import { nextId } from "./doc";
import { sameAnchor } from "./editorState";
import { fitTurnouts } from "./takeover";
import { joinTwo } from "./trackEnds";
import { mergedEnd, mergeEnds } from "./merges";
import type {
  Anchor,
  LonLat,
  Network,
  OsmSource,
  RailMode,
  RailView,
  Switch,
  SwitchKind,
  Track,
  TurnoutOption,
} from "./types";

/** Free ends this close (m) are on one spot (as the engine's `ENDS_MEET_M`). */
const SAME_SPOT_M = 0.5;
/** A free end this close (m) to a track lies on it. */
const ON_TRACK_M = 1.0;
/** A turnout may move this far (m) along its track to fit between the track's ends. */
const FIT_SLACK_M = 5.0;
/** Turnout length when the catalogue does not give one, m. */
const TURNOUT_M = 40;

/**
 * What the join needs of the engine: a build of the drawing, and chainages and local metres on it. The editor's
 * engine answers later (`RailEditorEngine`), the server's at once (`RailEngine`).
 */
export interface JoinEngine {
  build(doc: Network, draft: number | null, must?: boolean): RailView | null | Promise<RailView | null>;
  chainage(track: number, at: LonLat): number | Promise<number>;
  toLocal(origin: LonLat, at: LonLat): [number, number];
}

/** What a join made. */
export interface JoinMade {
  /** Pairs of tracks joined into one track. */
  joined: number;
  /** Turnouts, double junctions and merges (where a double and a single track end met) added. */
  switches: number;
}

type End = "start" | "end";
type P = [number, number];

/** A free end of a track, in local metres. */
interface FreeEnd {
  track: number;
  end: End;
  p: P;
  /** The OSM node there, for a taken-over track. */
  node: number | null;
}

const freeAnchor = (t: Track, e: End) => {
  const a = e === "start" ? t.start : t.end;
  return a && a.type === "free" ? a : null;
};
const dist = (a: P, b: P) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const unit = (v: P): P => {
  const l = Math.hypot(v[0], v[1]);
  return l > 1e-9 ? [v[0] / l, v[1] / l] : [1, 0];
};
const dot = (a: P, b: P) => a[0] * b[0] + a[1] * b[1];
const cross = (a: P, b: P) => a[0] * b[1] - a[1] * b[0];

/** Purpose: the OSM node at a track's end (first or last of its nodes), null when it has none. */
function endNode(t: Track, e: End): number | null {
  const n = t.osm_source?.nodes;
  if (!n?.length) return null;
  return (e === "start" ? n[0] : n[n.length - 1]) ?? null;
}

/** Purpose: the free ends of the drawing's tracks. */
function freeEnds(doc: Network): FreeEnd[] {
  const out: FreeEnd[] = [];
  for (const t of doc.tracks)
    for (const e of ["start", "end"] as const) {
      const a = freeAnchor(t, e);
      // An end a merge takes is no free end (its single track carries on there).
      if (a && !mergedEnd(doc, t.id, e))
        out.push({ track: t.id, end: e, p: [a.x, a.y], node: endNode(t, e) });
    }
  return out;
}

/**
 * Purpose: the direction a track leaves one of its ends by, local metres: towards its first (or last) corner point,
 * else its other end. Inputs: the track, the end, and where a station or switch end lies. Output: a unit vector.
 */
function away(t: Track, e: End, at: (a: Anchor) => P | null): P {
  const from = e === "start" ? t.start : t.end;
  const p0 = from?.type === "free" ? ([from.x, from.y] as P) : from ? at(from) : null;
  const pt = e === "start" ? t.points[0] : t.points[t.points.length - 1];
  const other = e === "start" ? t.end : t.start;
  const p1: P | null = pt
    ? [pt.x, pt.y]
    : other?.type === "free"
      ? [other.x, other.y]
      : other
        ? at(other)
        : null;
  if (!p0 || !p1) return [1, 0];
  return unit([p1[0] - p0[0], p1[1] - p0[1]]);
}

/**
 * Purpose: which free end of a track lies at a spot (an earlier join may have turned the track round).
 * Output: the end, or null when neither free end is there.
 */
function endAt(t: Track, p: P): End | null {
  for (const e of ["start", "end"] as const) {
    const a = freeAnchor(t, e);
    if (a && dist([a.x, a.y], p) <= SAME_SPOT_M) return e;
  }
  return null;
}

/** Purpose: whether a track has stretches by chainage that a join would lose or misplace. */
const hasStretches = (t: Track) => !!(t.structures?.length || t.single?.length || t.design_profile);

/**
 * Purpose: whether two tracks can become one: the same number of tracks, mode and use, power, construction and,
 * for taken-over tracks, the same OSM status, speed and gauge. Different ones stay two tracks that meet.
 */
function sameKind(doc: Network, a: Track, b: Track): boolean {
  if (a.tracks !== b.tracks) return false;
  if ((a.mode ?? doc.mode) !== (b.mode ?? doc.mode)) return false;
  if (a.power !== b.power || a.use !== b.use || a.bed !== b.bed) return false;
  if ((a.existing_track ?? null) !== (b.existing_track ?? null) || !!a.existing !== !!b.existing)
    return false;
  if (hasStretches(a) || hasStretches(b)) return false;
  const [x, y] = [a.osm_source, b.osm_source];
  if (!x !== !y) return false;
  if (x && y)
    return (
      x.status === y.status &&
      (x.maxspeed_kmh ?? null) === (y.maxspeed_kmh ?? null) &&
      (x.gauge_mm ?? null) === (y.gauge_mm ?? null)
    );
  return true;
}

/**
 * Purpose: the OSM record of two taken-over tracks joined into one: their nodes in order through the joint, their
 * ways with their marks, and what either did not know. Output: the joined record and ways (undefined for none).
 */
function mergedOsm(a: Track, b: Track): { osm_source?: OsmSource; osm_ways?: number[] } {
  const [x, y] = [a.osm_source, b.osm_source];
  if (!x || !y) return {};
  const [na, nb] = [x.nodes, y.nodes];
  const rev = (n: number[]) => [...n].reverse();
  let nodes: number[] = [...na, ...nb];
  for (const [p, q] of [
    [na, nb],
    [na, rev(nb)],
    [rev(na), nb],
    [rev(na), rev(nb)],
  ] as const)
    if (p.length && q.length && p[p.length - 1] === q[0]) {
      nodes = [...p, ...q.slice(1)];
      break;
    }
  const ways: number[] = [];
  const marks: [number, number][] = [];
  const withMarks = (t: Track) => t.osm_source?.marks?.length === t.osm_ways?.length;
  for (const t of [a, b])
    (t.osm_ways ?? []).forEach((w, i) => {
      if (ways.includes(w)) return;
      ways.push(w);
      if (withMarks(t)) marks.push(t.osm_source!.marks![i]!);
    });
  const neighbours = [...new Set([...(x.neighbours ?? []), ...(y.neighbours ?? [])])].filter(
    (w) => !ways.includes(w),
  );
  const src: OsmSource = {
    ...x,
    nodes,
    guessed: [...new Set([...x.guessed, ...y.guessed])],
    max_offset_m: Math.max(x.max_offset_m, y.max_offset_m),
  };
  if (withMarks(a) && withMarks(b)) src.marks = marks;
  else delete src.marks;
  if (x.neighbours || y.neighbours) src.neighbours = neighbours;
  return { osm_source: src, osm_ways: ways };
}

/** A track end to leave another track by a switch, found in the first step. */
interface Branch {
  track: number;
  end: End;
  p: P;
  /** The track it leaves, when known (the joined track or one of two that meet there). */
  host: number | null;
  /** On a host that ends at `p`: the host's end there (when found; found again by position before use). */
  hostEnd: End | null;
}

/**
 * Purpose: join the track ends that meet into one network. Two free ends on one spot (the same OSM node, or
 * within 0.5 m) of tracks of the same kind become one track; where three or more meet, the straightest two
 * become one track and the others leave it by a turnout (a double junction for double track off double
 * track); a free end on another track, at one of its OSM nodes or within 1 m of it, leaves that track by a
 * turnout there. Turnouts are the mode's default, shortened where they would overlap ({@link fitTurnouts}),
 * as are the switches made in the same change; the planner's switches already drawn keep their turnout
 * (SYR-B9). Two at one place are marked for the planner to check, as an OSM three-way switch is. Ends of
 * different kinds that meet stay as they are (the engine runs trains through ends that meet in line).
 * Inputs: the drawing, the engine (builds the drawing; its turnouts are the design's), the tracks whose ends
 * to join (null: all), the engine's last full build of this drawing when the caller has it (null: it is
 * built), and the ids of the switches made in the same change (a take-over's OSM switches), which may be
 * shortened too. Output, once built: the new drawing, the ids that replaced the tracks given (a joined track
 * keeps one id), and what was made.
 */
export async function joinEnds(
  doc: Network,
  e: JoinEngine,
  tracks: readonly number[] | null = null,
  known: RailView | null = null,
  fresh: readonly number[] = [],
): Promise<{ doc: Network; made: JoinMade; ids: number[] }> {
  const wanted = tracks ? new Set(tracks) : null;
  let d = doc;
  let joined = 0;
  let merged = 0;
  const gone = new Map<number, number>();
  const idOf = (id: number) => {
    let x = id;
    while (gone.has(x)) x = gone.get(x)!;
    return x;
  };
  const built = async (x: Network) => {
    const v = await e.build(x, null, true);
    if (!v) throw new Error("the railway could not be built to join its track ends");
    return v;
  };
  // The editor's last full build of this very drawing, when it has one, is not built again (the button waited
  // for two builds of the whole network one after the other: Damascus, Hijaz).
  const view0 = known ?? (await built(d));
  // The design's turnout for a mode, and its catalogue.
  const turnoutFor = (m: RailMode) => view0.modes[m]?.params.default_turnout || view0.params.default_turnout;
  const turnoutsFor = (m: RailMode): readonly TurnoutOption[] => view0.modes[m]?.turnouts ?? view0.turnouts;
  const local = (ll: LonLat): P => e.toLocal(d.origin, ll);
  const anchorAt =
    (v: RailView) =>
    (a: Anchor): P | null => {
      const c = v.connections.find((x) => sameAnchor(x.anchor, a));
      return c ? local(c.lonlat) : null;
    };
  const at0 = anchorAt(view0);
  const radiusM = view0.params.recommended_radius_m;
  const byId = (id: number) => d.tracks.find((t) => t.id === id);

  // Step 1: ends on one spot.
  const ends = freeEnds(d);
  const groups: FreeEnd[][] = [];
  const seen = new Set<FreeEnd>();
  for (const a of ends) {
    if (seen.has(a)) continue;
    const g = ends.filter(
      (b) =>
        b === a ||
        (!seen.has(b) && (dist(a.p, b.p) <= SAME_SPOT_M || (a.node !== null && a.node === b.node))),
    );
    g.forEach((b) => seen.add(b));
    if (g.length < 2 || (wanted && !g.some((b) => wanted.has(b.track)))) continue;
    // Two ends of one track (a loop) are not joined to each other.
    if (new Set(g.map((b) => b.track)).size !== g.length) continue;
    groups.push(g);
  }
  const branches: Branch[] = [];
  for (const g of groups) {
    // An earlier join may have made a track part of another, or turned it round.
    const ts = g.flatMap((b) => {
      const t = byId(idOf(b.track));
      const end = t && endAt(t, b.p);
      return t && end ? [{ ...b, track: t.id, end, t }] : [];
    });
    if (ts.length < 2 || new Set(ts.map((b) => b.t.id)).size !== ts.length) continue;
    const dirs = ts.map((b) => away(b.t, b.end, at0));
    // The straightest pair of the same number of tracks: their ways out are most nearly opposite.
    let best: [number, number] | null = null;
    let bestDot = -Math.cos((30 * Math.PI) / 180);
    for (let i = 0; i < ts.length; i++)
      for (let j = i + 1; j < ts.length; j++) {
        if (ts[i]!.t.tracks !== ts[j]!.t.tracks) continue;
        const c = dot(dirs[i]!, dirs[j]!);
        if (c < bestDot || (g.length === 2 && best === null)) {
          bestDot = c;
          best = [i, j];
        }
      }
    // A double track's end and a single track's end alone on one spot meet in a merge on the double track's
    // centre axis (Homlo, 20 Dec 2026).
    if (!best && ts.length === 2) {
      const [dbl, sgl] = ts[0]!.t.tracks === 2 ? [ts[0]!, ts[1]!] : [ts[1]!, ts[0]!];
      const r = mergeEnds(
        d,
        { track: dbl.t.id, end: dbl.end },
        { track: sgl.t.id, end: sgl.end },
        turnoutFor(dbl.t.mode ?? d.mode),
      );
      if (r) {
        d = r[0];
        merged++;
      }
      continue;
    }
    if (!best) continue;
    const [i, j] = best;
    const [a, b] = [ts[i]!, ts[j]!];
    let host: number | null = null;
    if (sameKind(d, a.t, b.t)) {
      const osm = mergedOsm(a.t, b.t);
      const r = joinTwo(d, a.t, a.end, b.t, b.end, { anchorAt: at0, radiusM });
      if (r) {
        const [nd, id] = r;
        d = {
          ...nd,
          tracks: nd.tracks.map((t) => (t.id === id && osm.osm_source ? { ...t, ...osm } : t)),
        };
        const lost = id === a.t.id ? b.t.id : a.t.id;
        gone.set(lost, id);
        joined++;
        host = id;
      }
    }
    // The others leave by turnouts: off the joined track, or off the one of the two that runs on their way.
    for (let k = 0; k < ts.length; k++) {
      if (k === i || k === j) continue;
      const o = ts[k]!;
      let h = host;
      let he: End | null = null;
      if (h === null) {
        // Into a track from its end at the spot: away from the spot along it.
        const fits = [
          { x: a, dir: dirs[i]! },
          { x: b, dir: dirs[j]! },
        ].sort((p, q) => dot(q.dir, dirs[k]!) - dot(p.dir, dirs[k]!))[0]!;
        if (dot(fits.dir, dirs[k]!) <= 0) continue;
        h = fits.x.t.id;
        he = fits.x.end;
      }
      branches.push({ track: o.track, end: o.end, p: o.p, host: h, hostEnd: he });
    }
  }

  // Step 2: ends on other tracks, and the branches of step 1, leave their track by a switch.
  // Nothing joined in step 1: the drawing is the one built.
  const view = d === doc ? view0 : await built(d);
  const at = anchorAt(view);
  const centres = new Map<number, { pts: P[]; box: [number, number, number, number] }>();
  const centre = (id: number) => {
    let c = centres.get(id);
    if (!c) {
      const pts = (view.tracks.find((t) => t.id === id)?.centre ?? []).map(local);
      const xs = pts.map((p) => p[0]);
      const ys = pts.map((p) => p[1]);
      c = { pts, box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] };
      centres.set(id, c);
    }
    return c;
  };
  /** Distance of `p` from a track's centre line and the line's heading there. */
  const onTrack = (id: number, p: P): { d: number; h: P } | null => {
    const { pts } = centre(id);
    let out: { d: number; h: P } | null = null;
    for (let k = 0; k + 1 < pts.length; k++) {
      const [q0, q1] = [pts[k]!, pts[k + 1]!];
      const v: P = [q1[0] - q0[0], q1[1] - q0[1]];
      const l2 = dot(v, v);
      if (l2 < 1e-12) continue;
      const u = Math.max(0, Math.min(1, dot([p[0] - q0[0], p[1] - q0[1]], v) / l2));
      const dd = dist(p, [q0[0] + u * v[0], q0[1] + u * v[1]]);
      if (!out || dd < out.d) out = { d: dd, h: unit(v) };
    }
    return out;
  };
  const wantedNow = wanted && new Set([...wanted].map(idOf));
  // Spots where ends met in step 1: their ends are dealt with.
  const spots = groups.map((g) => g[0]!.p);
  const inGroup = (p: P) => spots.some((q) => dist(p, q) <= SAME_SPOT_M);
  for (const f of freeEnds(d)) {
    if (wantedNow && !wantedNow.has(f.track)) continue;
    if (inGroup(f.p)) continue;
    // A taken-over track ending at a node of another one leaves it there; others by position.
    let host: number | null = null;
    if (f.node !== null)
      host =
        d.tracks.find(
          (t) =>
            t.id !== f.track &&
            t.osm_source?.nodes.includes(f.node!) &&
            endNode(t, "start") !== f.node &&
            endNode(t, "end") !== f.node,
        )?.id ?? null;
    if (host === null)
      for (const t of d.tracks) {
        if (t.id === f.track) continue;
        const { box } = centre(t.id);
        if (
          f.p[0] < box[0] - ON_TRACK_M ||
          f.p[0] > box[2] + ON_TRACK_M ||
          f.p[1] < box[1] - ON_TRACK_M ||
          f.p[1] > box[3] + ON_TRACK_M
        )
          continue;
        const hit = onTrack(t.id, f.p);
        if (hit && hit.d <= ON_TRACK_M) {
          host = t.id;
          break;
        }
      }
    if (host !== null) branches.push({ track: f.track, end: f.end, p: f.p, host, hostEnd: null });
  }

  const added: Switch[] = [];
  let next = nextId(d) - 1;
  const anchored = new Map<string, Anchor>();
  for (const b of branches) {
    const t = byId(idOf(b.track));
    const h = b.host !== null ? byId(idOf(b.host)) : undefined;
    const hv = h && view.tracks.find((x) => x.id === h.id);
    if (!t || !h || !hv || h.id === t.id) continue;
    const kind: SwitchKind | null = t.tracks === 2 ? (h.tracks === 2 ? "double_junction" : null) : "turnout";
    if (!kind) continue;
    const m = h.mode ?? d.mode;
    const element = turnoutFor(m);
    const len = turnoutsFor(m).find((o) => o.id === element)?.total_length_m ?? TURNOUT_M;
    // Joins in step 1 may have turned tracks round: their ends are found by where they are.
    const end = endAt(t, b.p);
    const hostEnd = b.hostEnd ? endAt(h, b.p) : null;
    if (!end || (b.hostEnd && !hostEnd)) continue;
    const dir = away(t, end, at);
    const length = hv.length_m;
    let s: number;
    let hdg: P;
    if (hostEnd) {
      s = hostEnd === "start" ? 0 : length;
      hdg = hostEnd === "start" ? away(h, "start", at) : (away(h, "end", at).map((v) => -v) as P);
    } else {
      const hit = onTrack(h.id, b.p);
      if (!hit) continue;
      const ll = view.handles.find((x) => "track" in x && x.track === t.id && x.kind === end)?.lonlat;
      if (!ll) continue;
      s = await e.chainage(h.id, ll);
      if (!Number.isFinite(s)) continue;
      hdg = hit.h;
    }
    const direction: 1 | -1 = dot(hdg, dir) >= 0 ? 1 : -1;
    const side: 1 | -1 = cross(hdg, dir) >= 0 ? 1 : -1;
    // Two switches at one place: the second follows the first.
    const before = added.find((w) => w.track === h.id && Math.abs(w.s - s) < FIT_SLACK_M);
    if (before) {
      s += before.direction * (len / 2);
      before.osm_three_way = true;
    }
    const lo = direction > 0 ? 0 : len;
    const hi = direction > 0 ? length - len : length;
    if (hi < lo || s < lo - FIT_SLACK_M || s > hi + FIT_SLACK_M) continue;
    s = Math.max(lo, Math.min(hi, s));
    const w: Switch = {
      id: ++next,
      kind,
      track: h.id,
      s: Math.round(s * 10) / 10,
      element,
      side,
      direction,
      flip: false,
      ...(before ? { osm_three_way: true } : {}),
    };
    added.push(w);
    anchored.set(`${t.id}:${end}`, { type: "switch", switch: w.id, leg: 0 });
  }
  const modeOf = (w: Switch) => byId(w.track)?.mode ?? d.mode;
  // Only the turnouts placed here or in the same change are fitted: the planner's switches keep theirs (SYR-B9).
  const fitted = fitTurnouts(
    [...d.switches, ...added],
    (w) => turnoutsFor(modeOf(w)),
    new Set([...fresh, ...added.map((w) => w.id)]),
  );
  d = {
    ...d,
    switches: fitted,
    tracks: d.tracks.map((t) => {
      const s = anchored.get(`${t.id}:start`);
      const en = anchored.get(`${t.id}:end`);
      return s || en ? { ...t, ...(s ? { start: s } : {}), ...(en ? { end: en } : {}) } : t;
    }),
  };
  const ids = tracks ? [...new Set(tracks.map(idOf))].filter((id) => d.tracks.some((t) => t.id === id)) : [];
  return { doc: d, made: { joined, switches: added.length + merged }, ids };
}
