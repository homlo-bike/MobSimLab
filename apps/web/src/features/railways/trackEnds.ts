import { mergedEnd } from "./merges";
import type { Anchor, ConnectionView, Level, LonLat, Network, Pi, RailView, Track } from "./types";

/** A free end of a drawn track: a snap point a new track can start or end at, like a station's connections. */
export interface TrackEnd {
  track: number;
  end: "start" | "end";
  /** Local metres, exactly the end's own position, so a track drawn to it meets it. */
  x: number;
  y: number;
  level: Level;
  tracks: 1 | 2;
  lonlat: LonLat;
  /** On a double track's end, the line (0 left, 1 right) a single track can carry on alone; absent for the whole end. */
  line?: 0 | 1;
}

/** Metres per degree of latitude. */
const M_PER_DEG = 111_320;

/** Ends this close (m) are the same point. */
const SAME_M = 0.01;

/** The drawn tracks' free ends by the grid cell (SAME_M) they lie in, to find the tracks that meet at a point. */
type FreeEndIndex = Map<string, { track: number; x: number; y: number }[]>;

const cellOf = (x: number, y: number) => `${Math.floor(x / SAME_M)},${Math.floor(y / SAME_M)}`;

/** Purpose: the free ends of every track but `exclude`, by grid cell, built once for many look-ups. */
function freeEndIndex(doc: Network, exclude: number | null): FreeEndIndex {
  const out: FreeEndIndex = new Map();
  for (const t of doc.tracks) {
    if (t.id === exclude) continue;
    for (const e of ["start", "end"] as const) {
      const a = freeAt(t, e);
      if (!a) continue;
      const k = cellOf(a.x, a.y);
      out.set(k, [...(out.get(k) ?? []), { track: t.id, x: a.x, y: a.y }]);
    }
  }
  return out;
}

/** Purpose: the tracks other than `track` with a free end within SAME_M of (x, y), from the index. */
function meetingIn(index: FreeEndIndex, track: number, x: number, y: number): number[] {
  const found = new Set<number>();
  const cx = Math.floor(x / SAME_M);
  const cy = Math.floor(y / SAME_M);
  for (let dx = -1; dx <= 1; dx++)
    for (let dy = -1; dy <= 1; dy++)
      for (const q of index.get(`${cx + dx},${cy + dy}`) ?? [])
        if (q.track !== track && Math.hypot(q.x - x, q.y - y) < SAME_M) found.add(q.track);
  return [...found];
}

/**
 * Purpose: the other tracks whose free end lies at a track's end: where two tracks meet end to end without being
 * one track (their settings differ). Such an end is a joint, not a free end: a third track drawn from it met
 * both, and was joined to whichever had its settings (Syria, 23 Dec 2026, SYR-B2: a new track from t677's start,
 * where t1320 already began, made t677 run on over t1320).
 * Inputs: the drawing, the track and its end, and a track to leave out (the one being drawn).
 * Output: the ids of the tracks that meet it there.
 */
export function tracksMeetingAt(
  doc: Network,
  track: number,
  end: "start" | "end",
  exclude: number | null = null,
): number[] {
  const t = doc.tracks.find((x) => x.id === track);
  const a = t && freeAt(t, end);
  return a ? meetingIn(freeEndIndex(doc, exclude), track, a.x, a.y) : [];
}

/**
 * Purpose: the free ends of the drawn tracks, with their map position from the view's edit handles. An end another
 * track already meets ({@link tracksMeetingAt}) is not free.
 * Inputs: the drawing, its view, and a track to leave out (the one being drawn).
 */
export function freeTrackEnds(
  doc: Network,
  view: RailView | null,
  exclude: number | null = null,
): TrackEnd[] {
  if (!view) return [];
  const out: TrackEnd[] = [];
  // Built once: a look-up per end over every track made the editor's snap points slow on a large railway.
  const index = freeEndIndex(doc, exclude);
  for (const t of doc.tracks) {
    if (t.id === exclude) continue;
    for (const end of ["start", "end"] as const) {
      const a = end === "start" ? t.start : t.end;
      if (!a || a.type !== "free" || mergedEnd(doc, t.id, end)) continue;
      if (meetingIn(index, t.id, a.x, a.y).length) continue;
      const h = view.handles.find((x) => "track" in x && x.track === t.id && x.kind === end);
      if (!h) continue;
      const level = a.level ?? t.level;
      out.push({ track: t.id, end, x: a.x, y: a.y, level, tracks: t.tracks, lonlat: h.lonlat });
      // Each line of a double track's end too: a single track snapped there carries on that line alone, and the
      // other line ends at a buffer stop (Homlo: a single track snapped to one side of a double track).
      if (t.tracks !== 2) continue;
      const lines = (view.tracks ?? []).find((v) => v.id === t.id)?.lines ?? [];
      lines.slice(0, 2).forEach((l, line) => {
        const q = end === "start" ? l[0] : l[l.length - 1];
        if (!q) return;
        const kx = Math.cos((h.lonlat[1] * Math.PI) / 180);
        out.push({
          track: t.id,
          end,
          x: a.x + (q[0] - h.lonlat[0]) * kx * M_PER_DEG,
          y: a.y + (q[1] - h.lonlat[1]) * M_PER_DEG,
          level,
          tracks: 1,
          lonlat: [q[0], q[1]],
          line: line as 0 | 1,
        });
      });
    }
  }
  return out;
}

/** Purpose: whether other elements refer to positions along a track (so it must keep its start and direction). */
function pinned(doc: Network, t: Track): boolean {
  return (
    doc.switches.some((s) => s.track === t.id) ||
    !!doc.signals?.some((s) => s.at.type === "track" && s.at.track === t.id) ||
    !!t.directions?.length
  );
}

/** Purpose: the same track drawn the other way round. */
export function reverseTrack(t: Track): Track {
  const { end } = t;
  if (!end) return t;
  return {
    ...t,
    start: end,
    end: t.start,
    points: [...t.points].reverse(),
    lead_start_m: t.lead_end_m,
    lead_end_m: t.lead_start_m,
    radius_start_m: t.radius_end_m ?? null,
    radius_end_m: t.radius_start_m ?? null,
  };
}

const freeAt = (t: Track, end: "start" | "end") => {
  const a = end === "start" ? t.start : t.end;
  return a && a.type === "free" ? a : null;
};

/**
 * Purpose: one track out of `first` then `second`, where `first` ends at a free point and `second` starts
 * there. The meeting point becomes a point of the track; `first` keeps its id, settings and chainages.
 */
function chain(first: Track, second: Track): Track {
  const meet = freeAt(first, "end")!;
  const lastLevel = first.points[first.points.length - 1]?.level ?? first.level;
  const joint: Pi = { x: meet.x, y: meet.y, level: meet.level ?? lastLevel };
  return {
    ...first,
    points: [...first.points, joint, ...second.points.map((p) => ({ ...p, level: p.level ?? second.level }))],
    end: second.end,
    lead_end_m: second.lead_end_m,
    radius_end_m: second.radius_end_m ?? null,
  };
}

/**
 * Purpose: one track out of `first` then `kept`, where `first` ends at the free point `kept` starts at. `kept`
 * keeps its id, settings and direction; the meeting point becomes a point of the track.
 */
function prepend(first: Track, kept: Track): Track {
  const meet = freeAt(kept, "start")!;
  const joint: Pi = { x: meet.x, y: meet.y, level: meet.level ?? kept.level };
  return {
    ...kept,
    start: first.start,
    points: [...first.points.map((p) => ({ ...p, level: p.level ?? first.level })), joint, ...kept.points],
    lead_start_m: first.lead_start_m,
    radius_start_m: first.radius_start_m ?? null,
  };
}

/** What the join needs to know of the drawing as it is built: where an end at a station or switch is. */
export interface JoinGeometry {
  /** Local position of an anchor; null when unknown. */
  anchorAt: (a: Anchor) => [number, number] | null;
  /** Radius of a corner point without one of its own, m. */
  radiusM: number;
}

/**
 * Purpose: how long the track `first` is up to where `kept` starts, once the two are one track: the distance
 * the chainages on `kept` move by. Straights between the points, less what each curve cuts off its corner
 * (the engine fits the same curves; transitions change this by centimetres).
 * Output: metres, or null when the start of `first` cannot be placed.
 */
function lengthBefore(first: Track, kept: Track, g: JoinGeometry): number | null {
  const from =
    first.start.type === "free" ? ([first.start.x, first.start.y] as const) : g.anchorAt(first.start);
  const meet = freeAt(kept, "start")!;
  if (!from) return null;
  const next = kept.points[0] ?? (kept.end ? (kept.end.type === "free" ? kept.end : null) : null);
  const after = next ? ([next.x, next.y] as const) : kept.end ? g.anchorAt(kept.end) : null;
  const pts: { p: readonly [number, number]; r: number }[] = [
    { p: from, r: 0 },
    ...first.points.map((q) => ({ p: [q.x, q.y] as const, r: q.radius_m ?? g.radiusM })),
    { p: [meet.x, meet.y] as const, r: g.radiusM },
  ];
  const dist = (a: readonly [number, number], b: readonly [number, number]) =>
    Math.hypot(b[0] - a[0], b[1] - a[1]);
  let total = 0;
  for (let i = 1; i < pts.length; i++) total += dist(pts[i - 1]!.p, pts[i]!.p);
  // What the curve at a corner saves against going through the corner: 2·T − arc, T = R·tan(θ/2).
  const cut = (
    a: readonly [number, number],
    b: readonly [number, number],
    c: readonly [number, number],
    r: number,
  ) => {
    const [l1, l2] = [dist(a, b), dist(b, c)];
    if (l1 < 1e-6 || l2 < 1e-6) return 0;
    const cos = ((b[0] - a[0]) * (c[0] - b[0]) + (b[1] - a[1]) * (c[1] - b[1])) / (l1 * l2);
    const theta = Math.acos(Math.min(1, Math.max(-1, cos)));
    // A curve never takes more than half of the shorter side.
    const tangent = Math.min(r * Math.tan(theta / 2), Math.min(l1, l2) / 2);
    const radius = theta > 1e-9 ? tangent / Math.tan(theta / 2) : 0;
    return 2 * tangent - radius * theta;
  };
  for (let i = 1; i < pts.length - 1; i++) total -= cut(pts[i - 1]!.p, pts[i]!.p, pts[i + 1]!.p, pts[i]!.r);
  // The curve at the meeting point lies half before it.
  if (after) total -= cut(pts[pts.length - 2]!.p, pts[pts.length - 1]!.p, after, g.radiusM) / 2;
  return Math.max(0, total);
}

/**
 * Purpose: whether two tracks that meet end to end can become one track without losing a setting: the same
 * number of tracks, level, railway system, power, use, bed, construction (new or existing, tunnel method,
 * elevated structure, land) and storage role, and neither with stretches by chainage (bridges, tunnels,
 * single-track stretches, an imported profile) that a join would drop or misplace. Sections drawn one after
 * another with different settings stayed one track with the first one's settings (Damascus, Qadam–Hijaz: existing
 * tunnel, cutting and new tunnel became one); they now stay tracks of their own that meet, which trains run through.
 * Inputs: the drawing (its mode is a track's mode when it has none) and the two tracks. Output: true when they can.
 */
export function sameSettings(doc: Network, a: Track, b: Track): boolean {
  const stretches = (t: Track) => !!(t.structures?.length || t.single?.length || t.design_profile);
  return (
    a.tracks === b.tracks &&
    a.level === b.level &&
    (a.mode ?? doc.mode) === (b.mode ?? doc.mode) &&
    a.power === b.power &&
    a.use === b.use &&
    a.bed === b.bed &&
    (a.tunnel ?? "auto") === (b.tunnel ?? "auto") &&
    (a.structure ?? "auto") === (b.structure ?? "auto") &&
    !!a.existing === !!b.existing &&
    !!a.land === !!b.land &&
    !!a.renews_existing === !!b.renews_existing &&
    (a.existing_track ?? null) === (b.existing_track ?? null) &&
    (a.storage_role ?? null) === (b.storage_role ?? null) &&
    !stretches(a) &&
    !stretches(b)
  );
}

/**
 * Purpose: join a track to the drawn tracks whose free ends it was snapped to, so they become one
 * connected track, when they have the same settings ({@link sameSettings}); otherwise they only meet. A track
 * that switches or signals refer to keeps its id, start and direction. When the other track meets it at its start, the other goes before it and the switches and signals on it move along by the
 * added length (given `geometry`; a track with a switch could not be extended at its start, and the app drew a
 * second track without a word: Syria test run, B035). Two tracks that both carry switches or signals only meet,
 * unless the one runs on into the other.
 * Output: the drawing, and the id the track has afterwards.
 */
export function joinAtFreeEnds(doc: Network, id: number, geometry?: JoinGeometry): [Network, number] {
  let d = doc;
  let cur = id;
  const own = d.tracks.find((x) => x.id === id);
  // The track's own free ends; after a join one of them may be at the other end of the joined track.
  const points = own
    ? (["start", "end"] as const).flatMap((e) => {
        const a = freeAt(own, e);
        return a ? [a] : [];
      })
    : [];
  for (const at of points) {
    const t = d.tracks.find((x) => x.id === cur);
    if (!t) break;
    const mine = (["start", "end"] as const).find((e) => {
      const b = freeAt(t, e);
      return b && Math.hypot(b.x - at.x, b.y - at.y) < SAME_M;
    });
    const a = mine && freeAt(t, mine);
    if (!mine || !a || mergedEnd(d, t.id, mine)) continue;
    // Where two other tracks meet already, the track only meets them: joined to one, it would run on over the
    // other (SYR-B2).
    if (tracksMeetingAt(d, t.id, mine).length > 1) continue;
    const other = d.tracks.find(
      (o) =>
        o.id !== cur &&
        sameSettings(d, o, t) &&
        (["start", "end"] as const).some((oe) => {
          const b = !mergedEnd(d, o.id, oe) && freeAt(o, oe);
          return b && Math.hypot(b.x - a.x, b.y - a.y) < SAME_M;
        }),
    );
    if (!other) continue;
    const otherEnd = (() => {
      const b = freeAt(other, "start");
      return b && Math.hypot(b.x - a.x, b.y - a.y) < SAME_M ? "start" : "end";
    })();
    const r = joinTwo(d, t, mine, other, otherEnd, geometry);
    if (!r) continue;
    [d, cur] = r;
  }
  return [d, cur];
}

/**
 * Purpose: a track with its number of tracks changed and each station end moved to as many station tracks: the
 * ones it joined, with the one beside them that no other track joins there (Syria test, B073: a siding made double
 * kept its one station track, so neither of its tracks was joined to the station and no train could come out).
 * Inputs: the track, the new number of tracks and the view's connection points. Output: the changed track; an end
 * with no such station tracks stays as it is, and the design check says so.
 */
export function withTrackCount(t: Track, n: 1 | 2, connections: readonly ConnectionView[]): Track {
  const refit = (a: Anchor): Anchor => {
    if (a.type !== "station" || a.tracks.length === n) return a;
    const fits: { tracks: number[]; anchor: Anchor; used: boolean }[] = [];
    for (const c of connections) {
      const o = c.anchor;
      if (o.type !== "station" || o.station !== a.station || o.end !== a.end || o.tracks.length !== n)
        continue;
      const near = n === 1 ? a.tracks.includes(o.tracks[0]!) : a.tracks.every((k) => o.tracks.includes(k));
      if (near) fits.push({ tracks: o.tracks, anchor: o, used: c.used });
    }
    fits.sort((p, q) => Number(p.used) - Number(q.used) || Math.min(...p.tracks) - Math.min(...q.tracks));
    return fits[0]?.anchor ?? a;
  };
  // A single track has no single-track stretches (B091).
  const out: Track = { ...t, tracks: n, start: refit(t.start), end: t.end && refit(t.end) };
  if (n === 1) delete out.single;
  return out;
}

/**
 * Purpose: every track joined end to end with track `id`, `id` first: through free ends at the same point,
 * through a station from one end to the other on a shared station track, and through a switch to the track it
 * sits on and the tracks leaving its legs. Used to pick a whole line at once (for example to change its mode).
 */
export function connectedTracks(doc: Network, id: number): number[] {
  if (!doc.tracks.some((t) => t.id === id)) return [];
  const ends = (t: Track) => [t.start, t.end].filter((a): a is Anchor => !!a);
  // Free ends by the grid cell they fall in, station ends by station, switch legs by the track the switch is on.
  const cell = (x: number, y: number) => `${Math.floor(x / SAME_M)},${Math.floor(y / SAME_M)}`;
  const free = new Map<string, { track: number; x: number; y: number }[]>();
  const atStation = new Map<number, { track: number; end: number; tracks: number[] }[]>();
  const hostOf = new Map(doc.switches.map((s) => [s.id, s.track]));
  const links = new Map<number, Set<number>>(doc.tracks.map((t) => [t.id, new Set<number>()]));
  const link = (a: number, b: number) => {
    if (a === b || !links.has(a) || !links.has(b)) return;
    links.get(a)!.add(b);
    links.get(b)!.add(a);
  };
  for (const t of doc.tracks)
    for (const a of ends(t)) {
      if (a.type === "free") {
        const k = cell(a.x, a.y);
        free.set(k, [...(free.get(k) ?? []), { track: t.id, x: a.x, y: a.y }]);
      } else if (a.type === "station") {
        atStation.set(a.station, [...(atStation.get(a.station) ?? []), { track: t.id, ...a }]);
      } else {
        const host = hostOf.get(a.switch);
        if (host !== undefined) link(t.id, host);
      }
    }
  for (const list of free.values())
    for (const p of list) {
      const cx = Math.floor(p.x / SAME_M);
      const cy = Math.floor(p.y / SAME_M);
      for (let dx = -1; dx <= 1; dx++)
        for (let dy = -1; dy <= 1; dy++)
          for (const q of free.get(`${cx + dx},${cy + dy}`) ?? [])
            if (Math.hypot(p.x - q.x, p.y - q.y) < SAME_M) link(p.track, q.track);
    }
  // Through a station: in at one end and out at the other on a station track both use.
  for (const list of atStation.values())
    for (const p of list)
      for (const q of list)
        if (p.end !== q.end && p.tracks.some((k) => q.tracks.includes(k))) link(p.track, q.track);
  const out = [id];
  const seen = new Set(out);
  for (let i = 0; i < out.length; i++)
    for (const n of links.get(out[i]!)!)
      if (!seen.has(n)) {
        seen.add(n);
        out.push(n);
      }
  return out;
}

/**
 * Purpose: join two tracks whose free ends meet into one track. A track that switches or signals refer to keeps its
 * id, start and direction; when the other meets it at its start, the other goes before it and the switches and
 * signals on it move along by the added length (given `geometry`). Two tracks that both carry switches or signals
 * are not joined, unless the one runs on into the other.
 * Inputs: the drawing, the one track and its meeting end, the other track and its meeting end, and the geometry.
 * Output: the drawing and the id of the joined track, or null when they cannot be joined.
 */
export function joinTwo(
  d: Network,
  t: Track,
  mine: "start" | "end",
  other: Track,
  otherEnd: "start" | "end",
  geometry?: JoinGeometry,
): [Network, number] | null {
  // The track that runs first keeps its id and chainages; the second is turned round if needed and
  // its chainages move, so it must be one nothing refers to.
  const tPinned = pinned(d, t);
  const oPinned = pinned(d, other);
  const otherFirst = !tPinned && (otherEnd === "end" || !oPinned);
  const mineFirst = !oPinned && (mine === "end" || !tPinned);
  const pick =
    otherFirst && otherEnd === "end"
      ? "other"
      : mineFirst && mine === "end"
        ? "mine"
        : otherFirst
          ? "other"
          : mineFirst
            ? "mine"
            : null;
  if (!pick) {
    // A pinned track met at its start by a track nothing refers to: that one goes before it.
    const [kept, add, addEnd] =
      tPinned && !oPinned && mine === "start"
        ? [t, other, otherEnd]
        : oPinned && !tPinned && otherEnd === "start"
          ? [other, t, mine]
          : [null, null, null];
    if (!kept || !geometry) return null;
    const first = addEnd === "end" ? add : reverseTrack(add);
    const moved = lengthBefore(first, kept, geometry);
    if (moved === null) return null;
    const joined = prepend(first, kept);
    const next: Network = {
      ...d,
      tracks: d.tracks.filter((x) => x.id !== add.id).map((x) => (x.id === kept.id ? joined : x)),
      switches: d.switches.map((w) => (w.track === kept.id ? { ...w, s: w.s + moved } : w)),
    };
    if (d.signals)
      next.signals = d.signals.map((g) =>
        g.at.type === "track" && g.at.track === kept.id ? { ...g, at: { ...g.at, s: g.at.s + moved } } : g,
      );
    if (d.signals_removed)
      next.signals_removed = d.signals_removed.map((g) =>
        g.at.type === "track" && g.at.track === kept.id ? { ...g, at: { ...g.at, s: g.at.s + moved } } : g,
      );
    return [next, kept.id];
  }
  const ending = (x: Track, e: "start" | "end") => (e === "end" ? x : reverseTrack(x));
  const starting = (x: Track, e: "start" | "end") => (e === "start" ? x : reverseTrack(x));
  const [first, second] =
    pick === "other"
      ? [ending(other, otherEnd), starting(t, mine)]
      : [ending(t, mine), starting(other, otherEnd)];
  const joined = chain(first, second);
  const gone = joined.id === t.id ? other.id : t.id;
  return [
    { ...d, tracks: d.tracks.filter((x) => x.id !== gone).map((x) => (x.id === joined.id ? joined : x)) },
    joined.id,
  ];
}
