/**
 * Pure edits of the railway design document. Positions are local metres around `doc.origin`;
 * every function returns a new document and leaves its input unchanged.
 */
import type { NamedPlace } from "../naming/names";
import type {
  AcceptAt,
  AcceptedFinding,
  AcceptKind,
  Anchor,
  Changeover,
  Level,
  Network,
  Pi,
  Power,
  RailView,
  Signal,
  SignalAt,
  SignalView,
  Station,
  Switch,
  SwitchKind,
  Track,
  TrackUse,
} from "./types";

/** Fictional names, used only when the map has nothing named near a new station. */
const STATION_NAMES = [
  "Riverside",
  "Northgate",
  "Market Hall",
  "Old Town",
  "University",
  "Harbour",
  "Airport",
  "Exhibition Centre",
  "Parkway",
  "Westfield",
];

/** Purpose: the highest id in use in the drawing (0 when nothing is drawn). */
export function highestId(doc: Network): number {
  let top = 0;
  for (const list of [
    doc.stations,
    doc.tracks,
    doc.switches,
    doc.signals ?? [],
    doc.yards ?? [],
    doc.changeovers ?? [],
  ])
    for (const o of list) if (o.id > top) top = o.id;
  return top;
}

/**
 * Purpose: the next free id (ids are unique across stations, tracks, switches and signals). An id is never given
 * twice: after the newest object is deleted, the next one does not take its id (`last_id` remembers it).
 */
export function nextId(doc: Network): number {
  return Math.max(highestId(doc), doc.last_id ?? 0) + 1;
}

/**
 * Purpose: the changed drawing, remembering the highest id the drawing ever gave, so the id of a deleted object
 * is not given to the next new one: comments, accepted findings and results named by id would land on a
 * different object (Syria test run, B038). `last_id` is only written while it is above every id in use.
 * Output: `after` itself when nothing has to be remembered.
 */
export function rememberIds(before: Network | null, after: Network): Network {
  const top = highestId(after);
  const seen = Math.max(after.last_id ?? 0, before ? Math.max(highestId(before), before.last_id ?? 0) : 0);
  if (seen > top) return after.last_id === seen ? after : { ...after, last_id: seen };
  if (after.last_id === undefined) return after;
  const rest = { ...after };
  delete rest.last_id;
  return rest;
}

/**
 * Purpose: what kind of element an id belongs to. Generated signals are not in the document;
 * pass the view's signals to find them too.
 */
export function kindOf(
  doc: Network,
  id: number,
  signals: SignalView[] = [],
): "station" | "track" | "switch" | "signal" | "changeover" | null {
  if (doc.stations.some((s) => s.id === id)) return "station";
  if (doc.tracks.some((s) => s.id === id)) return "track";
  if (doc.switches.some((s) => s.id === id)) return "switch";
  if (doc.signals?.some((s) => s.id === id)) return "signal";
  if (signals.some((s) => s.id === id)) return "signal";
  if (doc.changeovers?.some((c) => c.id === id)) return "changeover";
  return null;
}

/**
 * Purpose: the element a click picks among the features under it: a signal or a switch before the
 * station or track it sits on, so a crossover lying over its two tracks can be selected.
 */
export function pickElement(doc: Network, refs: number[], signals: SignalView[] = []): number | null {
  const order = ["signal", "changeover", "switch", "station", "track"] as const;
  let best: { id: number; rank: number } | null = null;
  for (const r of refs) {
    const k = kindOf(doc, r, signals);
    if (!k) continue;
    const rank = order.indexOf(k);
    if (!best || rank < best.rank) best = { id: r, rank };
  }
  return best?.id ?? null;
}

/**
 * Purpose: a signal of the plan by id: the planner's from the document, or a generated one from
 * the view (as a document signal). Output: the signal, or undefined.
 */
export function signalById(doc: Network, id: number, signals: SignalView[]): Signal | undefined {
  const own = doc.signals?.find((s) => s.id === id);
  if (own) return own;
  const g = signals.find((s) => s.id === id && s.auto);
  return (
    g && { id: g.id, at: g.at, facing: g.facing, kind: g.kind, name: g.name, speed_kmh: g.speed_kmh ?? null }
  );
}

/**
 * Purpose: add a signal of the planner's on top of the generated ones.
 * Output: the document and the new signal's id.
 */
export function addSignal(
  doc: Network,
  at: SignalAt,
  facing: 1 | -1,
  kind: Signal["kind"],
): [Network, number] {
  const id = nextId(doc);
  return [{ ...doc, signals: [...(doc.signals ?? []), { id, at, facing, kind, name: "" }] }, id];
}

/**
 * Purpose: add a system changeover point (where tracks of two railway systems join on purpose) at a place, local
 * metres. Output: the drawing and the new point's id.
 */
export function addChangeover(doc: Network, x: number, y: number): [Network, number] {
  const id = nextId(doc);
  return [{ ...doc, changeovers: [...(doc.changeovers ?? []), { id, name: "", x, y }] }, id];
}

/** Purpose: replace one system changeover point by id with an updated copy. */
export function updateChangeover(doc: Network, id: number, f: (c: Changeover) => Changeover): Network {
  return { ...doc, changeovers: (doc.changeovers ?? []).map((c) => (c.id === id ? f(c) : c)) };
}

/**
 * Purpose: replace one signal by id with an updated copy. Editing a generated signal (found in
 * `signals`, the view's) makes it the planner's: the copy keeps its id, and its generated
 * position is recorded as removed so the generator does not put it back.
 */
export function updateSignal(
  doc: Network,
  id: number,
  f: (s: Signal) => Signal,
  signals: SignalView[] = [],
): Network {
  if (doc.signals?.some((s) => s.id === id)) {
    return { ...doc, signals: doc.signals.map((s) => (s.id === id ? f(s) : s)) };
  }
  const g = signalById(doc, id, signals);
  if (!g) return doc;
  return {
    ...doc,
    signals: [...(doc.signals ?? []), f(g)],
    signals_removed: [...(doc.signals_removed ?? []), { at: g.at, facing: g.facing }],
  };
}

/** Purpose: drop the planner's signal changes, so the plan is the generated one again. */
export function resetSignals(doc: Network): Network {
  const rest = { ...doc };
  delete rest.signals;
  delete rest.signals_removed;
  return rest;
}

/** Purpose: an empty document for a mode. */
export function emptyNetwork(mode: Network["mode"], origin: [number, number]): Network {
  return { origin, mode, stations: [], tracks: [], switches: [] };
}

/**
 * Purpose: whether nothing is drawn yet (no station, track, switch, own signal or line), so the drawing's origin
 * can still move without moving anything.
 */
export function isEmptyDrawing(doc: Network): boolean {
  return (
    doc.stations.length === 0 &&
    doc.tracks.length === 0 &&
    doc.switches.length === 0 &&
    (doc.signals?.length ?? 0) === 0 &&
    (doc.lines?.length ?? 0) === 0
  );
}

/** The most side platforms a station can have: one along each outer edge. */
export const MAX_SIDE_PLATFORMS = 2;
/** The most island platforms a station can have (the engine lays out no more). */
export const MAX_ISLAND_PLATFORMS = 10;

/**
 * Purpose: a station's platform counts kept to what can be built: whole numbers within the limits, and never no
 * platform at all (without an island, at least one side platform).
 * Inputs: the side and island platforms asked for. Output: the counts to keep.
 */
export function platformCounts(sides: number, islands: number): { sides: number; islands: number } {
  const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, Math.round(v) || 0));
  const isl = clamp(islands, 0, MAX_ISLAND_PLATFORMS);
  return { islands: isl, sides: clamp(sides, isl > 0 ? 0 : 1, MAX_SIDE_PLATFORMS) };
}

/** Purpose: add a station at a local position. Output: the document and the new station's id. */
export function addStation(
  doc: Network,
  at: [number, number],
  opts: { level: Level; sides: number; islands: number; platformLength: number; name?: string },
): [Network, number] {
  const id = nextId(doc);
  const name = opts.name ?? fallbackStationName(doc);
  const { sides, islands } = platformCounts(opts.sides, opts.islands);
  const st: Station = {
    id,
    name,
    x: at[0],
    y: at[1],
    rotation_deg: 0,
    level: opts.level,
    side_platforms: sides,
    island_platforms: islands,
    platform_length_m: opts.platformLength,
  };
  return [{ ...doc, stations: [...doc.stations, st] }, id];
}

/** Purpose: a name for a station when nothing better is known: the first fictional name not in use. */
export function fallbackStationName(doc: Network, alsoTaken: readonly string[] = []): string {
  const taken = new Set([...doc.stations.map((s) => s.name), ...alsoTaken]);
  return STATION_NAMES.find((n) => !taken.has(n)) ?? `Station ${doc.stations.length + 1}`;
}

/** Purpose: the stations as named places (platform centre line) for station naming and groups. */
export function stationPlaces(doc: Network, view: RailView | null): NamedPlace[] {
  return doc.stations.flatMap((s) => {
    const sv = view?.stations.find((v) => v.id === s.id);
    return sv
      ? [
          {
            id: `rail:${s.id}`,
            name: s.name,
            lonlat: sv.lonlat,
            halfLengthM: s.platform_length_m / 2,
            rotationDeg: s.rotation_deg,
            separate: s.separate,
          },
        ]
      : [];
  });
}

/** Purpose: a new track starting at an anchor (not yet in the document). */
export function newTrack(
  doc: Network,
  start: Anchor,
  opts: { tracks: 1 | 2; level: Level; power: Power; use: TrackUse },
): Track {
  return {
    id: nextId(doc),
    name: "",
    start: start.type === "free" ? { ...start, level: start.level ?? opts.level } : start,
    end: null,
    points: [],
    tracks: opts.tracks,
    level: opts.level,
    power: opts.power,
    use: opts.use,
    bed: "auto",
    lead_start_m: 30,
    lead_end_m: 30,
  };
}

/** A connection point in local metres with the direction a track must leave in. */
export interface LocalConnection {
  p: [number, number];
  dir: [number, number];
}

/**
 * The shortest straight lead out of a connection: the design's (for the line's recommended radius), and, where
 * known, the one out of a turnout for a storage track, which trains run at the turnout's speed.
 */
export interface LeadRule {
  min: number;
  /** The lead out of a turnout's leg for its radius; null when the turnout is not known. */
  atTurnout?: (a: Anchor) => number | null;
}

/**
 * Purpose: straight lead lengths out of anchored ends while drawing (as in the mockup): about a
 * third of the way to the next point, at least enough for the transition and a short straight.
 * A storage track out of a turnout gets only the turnout's short straight: the design's lead for the line's radius
 * (120 m on regional rail) ran a siding drawn along a yard lead through the station area (Syria test, B088).
 */
export function autoLeads(
  t: Track,
  start: LocalConnection | null,
  end: LocalConnection | null,
  cursor: [number, number] | null,
  rule: number | LeadRule,
): Track {
  let minLead = typeof rule === "number" ? rule : rule.min;
  const atTurnout = (a: Anchor | null): number | null =>
    typeof rule !== "number" && t.use === "storage" && a?.type === "switch"
      ? (rule.atTurnout?.(a) ?? null)
      : null;
  const along = (c: LocalConnection, q: [number, number]) =>
    (q[0] - c.p[0]) * c.dir[0] + (q[1] - c.p[1]) * c.dir[1];
  const out = { ...t };
  // Between two connections close together, the leads leave the middle of the track room for its curves: the
  // shortest lead the design asks for (8 % of the recommended radius, 80 m on a main line) on both ends of a
  // 169 m connecting track left a 7 m curve between them (Syria test, B088).
  if (start && end) {
    const gap = Math.hypot(end.p[0] - start.p[0], end.p[1] - start.p[1]);
    minLead = Math.min(minLead, 0.3 * gap);
  }
  const first: [number, number] | null = t.points[0] ? [t.points[0].x, t.points[0].y] : end ? end.p : cursor;
  // Never past the next point: the design's shortest lead (80 m on a main line) reached past a point drawn closer,
  // and the track ran out beyond it and back, drawn stretched (Homlo, 22 Dec 2026). It stops a metre short, as
  // the engine stops it (`straight_leads` in alignment.rs).
  const upTo = (lead: number, room: number) => (room > 2 ? Math.min(lead, room - 1) : lead);
  if (start && first) {
    const room = along(start, first);
    out.lead_start_m =
      atTurnout(t.start) ?? upTo(Math.max(minLead, (t.points.length ? 0.5 : 0.3) * room), room);
  }
  const last: [number, number] | null = t.points.length
    ? [t.points[t.points.length - 1]!.x, t.points[t.points.length - 1]!.y]
    : start
      ? start.p
      : null;
  if (end && last) {
    const room = along(end, last);
    out.lead_end_m = atTurnout(t.end) ?? upTo(Math.max(minLead, (t.points.length ? 0.5 : 0.3) * room), room);
  }
  return out;
}

/**
 * Purpose: the longest straight lead a lead grip may set, m along the lead from where its straight starts: a metre
 * short of the next point (the first or last of the track's points, else the other end), less the other end's lead
 * when the two face each other with no point between. A lead past the point sent the track out beyond it and back,
 * and the grip jumped out with it (Homlo, 22 Dec 2026). The engine stops a longer lead there too
 * (`straight_leads` in alignment.rs).
 * Inputs: the track; which lead; where its straight starts and its direction (local m); where an anchor is.
 * Output: the longest lead, or null when the next point is not ahead of the lead.
 */
export function leadRoom(
  t: Track,
  which: "start" | "end",
  from: LocalConnection,
  anchorAt: (a: Anchor) => [number, number] | null,
): number | null {
  const pt = t.points.length ? t.points[which === "start" ? 0 : t.points.length - 1]! : null;
  const other = which === "start" ? (t.end ?? null) : t.start;
  const next: [number, number] | null = pt
    ? [pt.x, pt.y]
    : other?.type === "free"
      ? [other.x, other.y]
      : other
        ? anchorAt(other)
        : null;
  if (!next) return null;
  const room = (next[0] - from.p[0]) * from.dir[0] + (next[1] - from.p[1]) * from.dir[1];
  if (room <= 2) return null;
  // Two leads facing each other share the room: this one ends a metre before the other's.
  const facing = !pt && other !== null && other.type !== "free";
  // A saved other lead that already reaches past this end (the engine shortens both) counts as at most half the
  // room, so this grip still follows the pointer instead of settling at its shortest.
  const otherLead = facing ? Math.min(which === "start" ? t.lead_end_m : t.lead_start_m, (room - 1) / 2) : 0;
  return Math.max(1, room - 1 - otherLead);
}

/**
 * Purpose: a new turnout's branch drawn the way the turnout faces. A branch from a turnout's diverging leg that
 * heads back past the turnout cannot be built (a turn of more than 150°: Syria test, B054, at a station end):
 * when no other track uses the turnout yet, it is reversed so that it faces where the branch goes.
 * Inputs: the drawing; the finished branch; where its start leg is and points (`start`); where a branch with
 * no points ends, when it ends at a connection (`endAt`).
 * Output: the drawing with the turnout reversed, and the leg as it then points; unchanged otherwise.
 */
export function turnoutFacingBranch(
  doc: Network,
  t: Track,
  start: LocalConnection | null,
  endAt: [number, number] | null = null,
): [Network, LocalConnection | null] {
  const a = t.start;
  if (a.type !== "switch" || a.leg !== 0 || !start) return [doc, start];
  const sw = doc.switches.find((x) => x.id === a.switch);
  if (!sw || sw.kind !== "turnout") return [doc, start];
  const used = doc.tracks.some(
    (o) => o.id !== t.id && [o.start, o.end].some((e) => e?.type === "switch" && e.switch === sw.id),
  );
  const first = t.points[0] ?? (t.end && t.end.type === "free" ? t.end : null) ?? endAt;
  if (used || !first) return [doc, start];
  const [fx, fy] = "x" in first ? [first.x, first.y] : first;
  const along = (fx - start.p[0]) * start.dir[0] + (fy - start.p[1]) * start.dir[1];
  if (along >= 0) return [doc, start];
  return [
    update(doc, "switches", sw.id, (x) => ({ ...x, direction: x.direction === 1 ? -1 : 1 })),
    { p: start.p, dir: [-start.dir[0], -start.dir[1]] },
  ];
}

/** Purpose: place a catalogue switch on a track. Output: the document and the switch id. */
export function addSwitch(
  doc: Network,
  sw: { kind: SwitchKind; track: number; s: number; element: string; side: number },
): [Network, number] {
  const id = nextId(doc);
  const s: Switch = {
    id,
    kind: sw.kind,
    track: sw.track,
    s: Math.max(0, sw.s),
    element: sw.element,
    side: sw.side < 0 ? -1 : 1,
    direction: 1,
    flip: false,
  };
  return [{ ...doc, switches: [...doc.switches, s] }, id];
}

const refersTo = (a: Anchor | null, kind: "station" | "switch", ids: number[]) =>
  !!a &&
  ((kind === "station" && a.type === "station" && ids.includes(a.station)) ||
    (kind === "switch" && a.type === "switch" && ids.includes(a.switch)));

/**
 * Purpose: delete a station, track, switch, signal or system changeover point. Tracks attached to a deleted station or switch
 * keep their shape: their end becomes a free point where the connection was.
 * Inputs: `anchorAt` gives the local position of an anchor from the current view.
 */
export function deleteElement(
  doc: Network,
  id: number,
  anchorAt: (a: Anchor) => [number, number] | null,
  signals: SignalView[] = [],
): Network {
  const kind = kindOf(doc, id, signals);
  let stations = doc.stations;
  let tracks = doc.tracks;
  let switches = doc.switches;
  let goneSwitches: number[] = [];
  if (kind === "changeover") return { ...doc, changeovers: doc.changeovers!.filter((c) => c.id !== id) };
  if (kind === "signal") {
    if (doc.signals?.some((s) => s.id === id)) {
      return { ...doc, signals: doc.signals.filter((s) => s.id !== id) };
    }
    // A generated signal: keep it out of the plan.
    const g = signals.find((s) => s.id === id)!;
    return { ...doc, signals_removed: [...(doc.signals_removed ?? []), { at: g.at, facing: g.facing }] };
  }
  if (kind === "station") stations = stations.filter((s) => s.id !== id);
  if (kind === "switch") goneSwitches = [id];
  if (kind === "track") {
    tracks = tracks.filter((t) => t.id !== id);
    goneSwitches = switches.filter((s) => s.track === id).map((s) => s.id);
  }
  switches = switches.filter((s) => !goneSwitches.includes(s.id));
  const gone = kind === "station" ? doc.stations.find((s) => s.id === id) : undefined;
  const free = (a: Anchor, level: Level): Anchor => {
    // Where the connection was; when the view does not know it (the drawing was still being worked out, or the
    // track joined station tracks that no longer exist), the middle of the deleted station.
    const p = anchorAt(a) ?? (gone && a.type === "station" ? [gone.x, gone.y] : null);
    return p ? { type: "free", x: p[0], y: p[1], level } : a;
  };
  const fix = (a: Anchor, t: Track): Anchor => {
    if (kind === "station" && refersTo(a, "station", [id])) return free(a, t.level);
    if (refersTo(a, "switch", goneSwitches)) return free(a, t.level);
    return a;
  };
  tracks = tracks.map((t) => ({ ...t, start: fix(t.start, t), end: t.end ? fix(t.end, t) : null }));
  // Whatever still points at something deleted is cut loose, never left behind as a track nobody can see.
  return repairAnchors({ ...doc, stations, tracks, switches });
}

/**
 * Purpose: a drawing in which no track starts or ends at a station or switch that is gone, and no switch or
 * stabling yard holds a track that is gone. Such a track cannot be worked out, so it was neither drawn nor selectable (a ghost).
 * Its loose end becomes a free end at its nearest corner point; a track with no corner point left to end at is
 * removed, with the switches on it.
 * Output: the same object when nothing was wrong.
 */
export function repairAnchors(doc: Network): Network {
  let { tracks, switches } = doc;
  let changed = false;
  // Removing a track can orphan a switch, and that the tracks leaving from it: repeat until nothing changes.
  for (let again = true; again;) {
    again = false;
    const stationIds = new Set(doc.stations.map((s) => s.id));
    const trackIds = new Set(tracks.map((t) => t.id));
    const kept = switches.filter((w) => trackIds.has(w.track));
    if (kept.length !== switches.length) {
      switches = kept;
      again = true;
    }
    const switchIds = new Set(switches.map((w) => w.id));
    const lost = (a: Anchor | null | undefined) =>
      !!a &&
      ((a.type === "station" && !stationIds.has(a.station)) ||
        (a.type === "switch" && !switchIds.has(a.switch)));
    const next: Track[] = [];
    for (const t of tracks) {
      let fixed: Track | null = t;
      if (lost(fixed.start)) fixed = looseEnd(fixed, "start");
      if (fixed && lost(fixed.end)) fixed = looseEnd(fixed, "end");
      if (fixed !== t) again = true;
      if (fixed) next.push(fixed);
    }
    tracks = next;
    changed ||= again;
  }
  // A stabling yard keeps only tracks that are still there, and goes with its last one (Syria test: a yard
  // listed a deleted track 114).
  const trackIds = new Set(tracks.map((t) => t.id));
  const yards = doc.yards
    ?.map((y) =>
      y.tracks.every((id) => trackIds.has(id))
        ? y
        : { ...y, tracks: y.tracks.filter((id) => trackIds.has(id)) },
    )
    .filter((y) => y.tracks.length > 0);
  const yardsChanged =
    !!doc.yards && (yards!.length !== doc.yards.length || yards!.some((y, i) => y !== doc.yards![i]));
  if (!changed && !yardsChanged) return doc;
  return { ...doc, tracks, switches, ...(yardsChanged ? { yards } : {}) };
}

/** Purpose: a track whose start or end lost its station or switch, ending at its nearest corner point; null without one. */
function looseEnd(t: Track, which: "start" | "end"): Track | null {
  const p = which === "start" ? t.points[0] : t.points[t.points.length - 1];
  if (!p) return null;
  const points = which === "start" ? t.points.slice(1) : t.points.slice(0, -1);
  const free: Anchor = { type: "free", x: p.x, y: p.y, level: p.level ?? t.level };
  return { ...t, points, [which]: free };
}

/** Purpose: replace one element by id with an updated copy. */
export function update<K extends "stations" | "tracks" | "switches">(
  doc: Network,
  key: K,
  id: number,
  f: (o: Network[K][number]) => Network[K][number],
): Network {
  const list = doc[key] as Network[K][number][];
  return { ...doc, [key]: list.map((o) => (o.id === id ? f(o) : o)) };
}

/**
 * How far apart two places of the same kind on a track are still one finding, m (as the engine's limits). A switch
 * finding is its switch's wherever the switch is.
 */
const SAME_FINDING_M: Record<AcceptKind, number> = {
  curve: 5,
  gradient: 100,
  station_tracks: 1,
  switch: Infinity,
};

/** Purpose: whether the track, or for a switch finding the switch, an acceptance names is still drawn. */
export function findingTarget(doc: Network): (a: AcceptAt) => boolean {
  const tracks = new Set(doc.tracks.map((t) => t.id));
  const switches = new Set(doc.switches.map((s) => s.id));
  return (a) => (a.kind === "switch" ? switches : tracks).has(a.track);
}

const sameFinding = (a: AcceptAt, b: AcceptAt) =>
  a.kind === b.kind && a.track === b.track && Math.hypot(a.x - b.x, a.y - b.y) <= SAME_FINDING_M[a.kind];

/**
 * Purpose: accept a finding with the planner's reason, in place of an earlier acceptance of the same one.
 * Acceptances of tracks or switches that are gone are dropped on the way.
 */
export function acceptFinding(doc: Network, at: AcceptAt, reason: string): Network {
  const drawn = findingTarget(doc);
  const kept = (doc.accepted ?? []).filter((a) => drawn(a) && !sameFinding(a, at));
  return { ...doc, accepted: [...kept, { kind: at.kind, track: at.track, x: at.x, y: at.y, reason }] };
}

/**
 * Purpose: accept many findings at once, each with its reason, as acceptFinding does one by one: a finding already
 * accepted takes the new reason, and acceptances of tracks or switches no longer drawn are dropped. Of two that
 * name the same finding, the later one counts.
 */
export function acceptFindings(doc: Network, found: readonly AcceptedFinding[]): Network {
  const drawn = findingTarget(doc);
  const key = (a: AcceptAt) => `${a.kind}|${a.track}`;
  const fresh = new Map<string, AcceptedFinding[]>();
  for (const f of found) {
    const k = key(f);
    const same = (fresh.get(k) ?? []).filter((o) => !sameFinding(o, f));
    fresh.set(k, [...same, { kind: f.kind, track: f.track, x: f.x, y: f.y, reason: f.reason }]);
  }
  // An earlier acceptance goes when any of the new ones names it, as accepting them one by one drops it (a new one
  // replaced later in the list still took it out when it came).
  const asked = new Map<string, AcceptAt[]>();
  for (const f of found) asked.set(key(f), [...(asked.get(key(f)) ?? []), f]);
  const kept = (doc.accepted ?? []).filter(
    (a) => drawn(a) && !(asked.get(key(a)) ?? []).some((f) => sameFinding(a, f)),
  );
  return { ...doc, accepted: [...kept, ...[...fresh.values()].flat()] };
}

/** Purpose: take an acceptance back, so the finding counts as an error or warning again. */
export function withdrawFinding(doc: Network, at: AcceptAt): Network {
  const kept = (doc.accepted ?? []).filter((a) => !sameFinding(a, at));
  const next: Network = { ...doc, accepted: kept };
  if (!kept.length) delete next.accepted;
  return next;
}

/**
 * Purpose: a new corner point on a track where it was taken hold of, between the two corner points (or ends)
 * nearest that place, so dragging a selected track's line bends it there (Syria test, B071).
 * Inputs: the track, the place (local m), and the position of an end (null when it is not known).
 * Output: the track with the point and the point's index; the point takes the level of the one before it.
 */
export function insertPoint(
  t: Track,
  at: [number, number],
  endAt: (a: Anchor) => [number, number] | null,
): [Track, number] {
  const ends = (a: Anchor | null): [number, number] | null =>
    !a ? null : a.type === "free" ? [a.x, a.y] : endAt(a);
  const first = ends(t.start);
  const last = ends(t.end);
  // The line runs start, corner points, end; leg k ends at corner point k (or at the end).
  const verts: ([number, number] | null)[] = [
    first,
    ...t.points.map((p): [number, number] => [p.x, p.y]),
    last,
  ];
  let best = { d: Infinity, k: t.points.length };
  for (let k = 0; k + 1 < verts.length; k++) {
    const a = verts[k];
    const b = verts[k + 1];
    if (!a || !b) continue;
    const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
    const len2 = dx * dx + dy * dy;
    const u = len2 > 0 ? Math.max(0, Math.min(1, ((at[0] - a[0]) * dx + (at[1] - a[1]) * dy) / len2)) : 0;
    const d = Math.hypot(a[0] + u * dx - at[0], a[1] + u * dy - at[1]);
    if (d < best.d) best = { d, k };
  }
  const before = t.points[best.k - 1];
  const pi: Pi = { x: at[0], y: at[1], ...(before?.level != null ? { level: before.level } : {}) };
  const points = [...t.points.slice(0, best.k), pi, ...t.points.slice(best.k)];
  return [{ ...t, points }, best.k];
}
