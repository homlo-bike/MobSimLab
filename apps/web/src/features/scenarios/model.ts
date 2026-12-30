/**
 * Project scenarios (project stages): every object of the network (railway stations, tracks, switches and
 * crossings, signals, yards, service lines and changeovers; street lines with their stops; cable car and ferry
 * lines; road depots; street and junction setups) belongs to one scenario or more, in its `scenarios` field. An
 * object without the field belongs to the project's base scenario, which every project has from the start. The
 * map, the tools and the tables show the objects of the scenario chosen under Map layers; Project preferences →
 * Scenarios creates, renames, sorts, archives and deletes them.
 *
 * The scenarios themselves are kept in the `scenarios` drawing (`list`, `base`), next to the copies of the design
 * saved there before scenarios (`scenarios`).
 */
import type { DrawingKind } from "../../projects/drawings";
import { highestId } from "../railways/doc";
import type { Network } from "../railways/types";
import { newToolLineKey } from "../../kits/saved";
import { newLineId } from "../street-lines/saved";

/** One scenario of the project. */
export interface ScenarioDef {
  id: string;
  name: string;
  /** Hidden from the map's choice of scenarios; its objects are kept. */
  archived?: boolean;
  /**
   * The full simulation of this scenario the tabs read, chosen in Sim Lab under Saved simulations; absent: the
   * newest.
   */
  source?: string;
}

/** What the `scenarios` drawing holds of the project's scenarios. */
export interface ScenarioListDoc {
  /** The scenarios in the order the planner sorted them; absent until the planner changes one. */
  list?: ScenarioDef[];
  /** The scenario objects without a `scenarios` field belong to; absent: `DEFAULT_ID`. */
  base?: string;
}

/** The scenario every project has from the start. */
export const DEFAULT_ID = "default";
/** Most scenarios a project keeps. */
export const MAX_SCENARIO_COUNT = 50;

/** Purpose: the project's scenarios, in order; one default scenario (named `defaultName`) when none was made. */
export function scenarioList(doc: ScenarioListDoc | null | undefined, defaultName: string): ScenarioDef[] {
  return doc?.list?.length ? doc.list : [{ id: DEFAULT_ID, name: defaultName }];
}

/** Purpose: the scenario objects without their own list belong to. */
export function baseOf(doc: ScenarioListDoc | null | undefined): string {
  return doc?.base ?? DEFAULT_ID;
}

/**
 * Purpose: the scenario shown: the one chosen when it is still there and not archived, else the first one not
 * archived, else the first one.
 */
export function shownScenario(list: readonly ScenarioDef[], chosen: string | null): string {
  const open = list.filter((s) => !s.archived);
  return (open.find((s) => s.id === chosen) ?? open[0] ?? list[0])?.id ?? DEFAULT_ID;
}

/** An object that can belong to scenarios. */
interface Member {
  scenarios?: string[] | null;
}

/** Purpose: the scenarios an object belongs to (the base scenario when it has no list of its own). */
export function membersOf(item: unknown, base: string): string[] {
  const own = (item as Member | null)?.scenarios;
  return Array.isArray(own) && own.length ? own : [base];
}

const inScenario = (item: unknown, scenario: string, base: string) =>
  membersOf(item, base).includes(scenario);

/** A list of objects inside a drawing, with the key that tells its objects apart. */
interface Collection {
  /** The objects of the drawing, as [key, object] pairs, in order. */
  get(doc: unknown): [string, unknown][];
  /** The drawing with these objects instead. */
  put(doc: unknown, items: [string, unknown][]): unknown;
  /**
   * For lists whose keys are not ids of their own objects (a street's OSM way, a tool's line number, a name): two
   * scenarios can each have an object of the same key. Gives the [key, object] a new object is kept under beside
   * another scenario's, or null when the object does carry an id of its own, so the same key is the same object.
   */
  apart?(key: string, item: unknown, taken: ReadonlySet<string>): [string, unknown] | null;
  /** What an object takes up on the map (an OSM way, a junction's nodes), of which a scenario shows one setup. */
  places?(item: unknown): readonly string[];
}

const obj = (doc: unknown): Record<string, unknown> =>
  doc && typeof doc === "object" && !Array.isArray(doc) ? (doc as Record<string, unknown>) : {};

/** Purpose: an array field of an object document, keyed by `key`. */
function field(name: string, key: (item: Record<string, unknown>, i: number) => string): Collection {
  return {
    get: (doc) => {
      const list = obj(doc)[name];
      return Array.isArray(list) ? list.map((x, i) => [key(obj(x), i), x] as [string, unknown]) : [];
    },
    put: (doc, items) => {
      const had = obj(doc)[name];
      if (had === undefined && items.length === 0) return doc;
      return { ...obj(doc), [name]: items.map(([, x]) => x) };
    },
  };
}

/** Purpose: a document that is an array itself, keyed by `key`. */
function root(key: (item: Record<string, unknown>, i: number) => string): Collection {
  return {
    get: (doc) => (Array.isArray(doc) ? doc.map((x, i) => [key(obj(x), i), x] as [string, unknown]) : []),
    put: (_doc, items) => items.map(([, x]) => x),
  };
}

/** Purpose: a record field of an object document, keyed by the record's keys. */
function record(name: string): Collection {
  return {
    get: (doc) => Object.entries(obj(obj(doc)[name])),
    put: (doc, items) => ({ ...obj(doc), [name]: Object.fromEntries(items) }),
  };
}

/** Purpose: a list of setups by what they are on, which each scenario can set up its own way. */
function setups(key: (item: Record<string, unknown>, i: number) => string, places: Collection["places"]) {
  return { ...root(key), apart: (k: string, x: unknown): [string, unknown] => [k, x], places };
}

/** Purpose: a plugin tool's line under a key no other line has (`ferry` to `ferry-2`), also in the line itself. */
function lineApart(key: string, item: unknown, taken: ReadonlySet<string>): [string, unknown] {
  const next = newToolLineKey(
    Object.fromEntries([...taken].map((k) => [k, true])),
    key.replace(/-[0-9]+$/, ""),
  );
  const line = obj(item).line;
  return [next, line ? { ...obj(item), line: { ...obj(line), id: next } } : item];
}

/** Purpose: the OSM nodes of a junction setup. */
const nodesOf = (x: unknown): string[] => {
  const nodes = obj(x).nodes;
  return Array.isArray(nodes) ? nodes.map(String) : [];
};

const byId = (x: Record<string, unknown>, i: number) => String(x.id ?? `#${i}`);

/** The railway's lists of objects, in the order they are checked. */
const RAIL_FIELDS = ["stations", "tracks", "switches", "signals", "yards", "lines", "changeovers"] as const;

/** The drawings whose objects belong to scenarios, and their lists of objects. */
const SCOPED: Partial<Record<DrawingKind, Record<string, Collection>>> = {
  railway: Object.fromEntries(RAIL_FIELDS.map((f) => [f, field(f, byId)])),
  "street-lines": {
    lines: {
      ...field("lines", (x, i) => String(x.id ?? x.name ?? `#${i}`)),
      // Lines saved before they had ids are known by their name.
      apart: (k, x) => {
        if (obj(x).id != null) return null;
        const id = newLineId();
        return [id, { ...obj(x), id }];
      },
    },
  },
  depots: { depots: field("depots", byId) },
  "plugin-lines": { tools: { ...record("tools"), apart: lineApart } },
  "street-setups": {
    setups: setups(
      (x, i) => String(x.way ?? `#${i}`),
      (x) => (obj(x).way == null ? [] : [String(obj(x).way)]),
    ),
  },
  "junction-setups": {
    setups: setups((x, i) => (Array.isArray(x.nodes) ? (x.nodes as unknown[]).join(",") : `#${i}`), nodesOf),
  },
};

/** The drawings whose objects belong to scenarios. */
export const SCENARIO_KINDS: readonly DrawingKind[] = Object.keys(SCOPED) as DrawingKind[];

/** Purpose: whether a drawing's objects belong to scenarios. */
export function isScoped(kind: DrawingKind): boolean {
  return kind in SCOPED;
}

/** The objects of a scoped drawing a scenario shows: the keys of each list. */
type Shown = Record<string, Set<string>>;

/** Railway anchors and signal places, read loosely. */
type Loose = Record<string, unknown>;

/**
 * Purpose: which railway objects a scenario shows: those that belong to it, less those that hang on an object it
 * does not show (a switch on a track of another scenario, a track ending at such a switch or station, a signal
 * at one), until nothing changes.
 */
function railShown(doc: unknown, scenario: string, base: string): Shown {
  const d = obj(doc);
  const list = (f: string): Loose[] => (Array.isArray(d[f]) ? (d[f] as Loose[]) : []);
  const own = (f: string) => list(f).filter((x) => inScenario(x, scenario, base));
  const stations = new Set(own("stations").map((s) => String(s.id)));
  let tracks = own("tracks");
  let switches = own("switches");
  for (;;) {
    const trackIds = new Set(tracks.map((t) => String(t.id)));
    const nextSwitches = switches.filter((w) => trackIds.has(String(w.track)));
    const switchIds = new Set(nextSwitches.map((w) => String(w.id)));
    const anchorOk = (a: unknown) => {
      const x = obj(a);
      if (a === null || a === undefined || x.type === "free") return true;
      if (x.type === "station") return stations.has(String(x.station));
      if (x.type === "switch") return switchIds.has(String(x.switch));
      return true;
    };
    const nextTracks = tracks.filter((t) => anchorOk(t.start) && anchorOk(t.end));
    if (nextTracks.length === tracks.length && nextSwitches.length === switches.length) break;
    tracks = nextTracks;
    switches = nextSwitches;
  }
  const trackIds = new Set(tracks.map((t) => String(t.id)));
  const switchIds = new Set(switches.map((w) => String(w.id)));
  const signalOk = (s: Loose) => {
    const at = obj(s.at);
    if (at.type === "track") return trackIds.has(String(at.track));
    if (at.type === "station") return stations.has(String(at.station));
    if (at.type === "leg") return switchIds.has(String(at.switch));
    return true;
  };
  return {
    stations,
    tracks: trackIds,
    switches: switchIds,
    signals: new Set(
      own("signals")
        .filter(signalOk)
        .map((s) => String(s.id)),
    ),
    yards: new Set(own("yards").map((y) => String(y.id))),
    lines: new Set(own("lines").map((l) => String(l.id))),
    changeovers: new Set(own("changeovers").map((c) => String(c.id))),
  };
}

/**
 * Purpose: tells which objects of a scoped drawing a scenario shows. By the object, not by its key alone: another
 * scenario can have an object of the same key.
 */
function showsIn(kind: DrawingKind, doc: unknown, scenario: string, base: string) {
  const rail = kind === "railway" ? railShown(doc, scenario, base) : null;
  return (list: string, key: string, item: unknown): boolean =>
    rail ? rail[list]!.has(key) : inScenario(item, scenario, base);
}

/** Purpose: the highest railway id given so far, so a tool never gives a hidden object's id again. */
function lastRailId(doc: unknown): number {
  const d = obj(doc);
  let max = typeof d.last_id === "number" ? d.last_id : 0;
  for (const f of RAIL_FIELDS) {
    const list = d[f];
    if (!Array.isArray(list)) continue;
    for (const x of list) {
      const id = obj(x).id;
      if (typeof id === "number" && id > max) max = id;
    }
  }
  return max;
}

/** A yard's tracks, read loosely. */
const yardTracks = (y: unknown): unknown[] => {
  const t = obj(y).tracks;
  return Array.isArray(t) ? t : [];
};

/**
 * Purpose: a drawing as one scenario shows it: only the objects that belong to it. The same document comes back
 * when the scenario shows everything, so tools are not drawn again for nothing.
 * Inputs: the kind, the whole document, the scenario shown and the base scenario.
 */
export function scenarioView(kind: DrawingKind, doc: unknown, scenario: string, base: string): unknown {
  const lists = SCOPED[kind];
  if (!lists || doc === null || doc === undefined) return doc;
  const shows = showsIn(kind, doc, scenario, base);
  let out: unknown = doc;
  let changed = false;
  for (const [name, c] of Object.entries(lists)) {
    const items = c.get(out);
    const keep = items.filter(([k, x]) => shows(name, k, x));
    if (keep.length === items.length) continue;
    changed = true;
    out = c.put(out, keep);
  }
  if (!changed) return doc;
  if (kind === "railway") {
    const d = obj(out);
    // A yard lists only the tracks the scenario shows; the others come back when it is saved (`mergeView`).
    const yards = Array.isArray(d.yards)
      ? (d.yards as unknown[]).map((y) => ({
          ...obj(y),
          tracks: yardTracks(y).filter((t) => shows("tracks", String(t), null)),
        }))
      : d.yards;
    out = { ...d, yards, last_id: lastRailId(doc) };
  }
  return out;
}

/**
 * Purpose: the whole drawing after a tool changed what one scenario shows of it. Objects the scenario does not
 * show are kept as they are. Objects the tool removed leave this scenario only: one that belongs to other
 * scenarios too stays in those. New objects belong to the scenario shown. Objects keep the scenarios they belong
 * to in the whole drawing. A new object whose key another scenario's object has (a setup of the same street, a
 * tool's first line) is kept beside that one, never in its place.
 * Inputs: the kind, the whole document before, the document the tool sent, the scenario shown and the base.
 */
export function mergeView(
  kind: DrawingKind,
  full: unknown,
  next: unknown,
  scenario: string,
  base: string,
): unknown {
  const lists = SCOPED[kind];
  if (!lists || full === null || full === undefined || next === null || next === undefined) return next;
  const shows = showsIn(kind, full, scenario, base);
  let out: unknown = next;
  for (const [name, c] of Object.entries(lists)) {
    const before = c.get(full);
    const sent = new Map<string, unknown[]>();
    for (const [k, x] of c.get(next)) sent.set(k, [...(sent.get(k) ?? []), x]);
    const had = new Set(before.map(([k]) => k));
    const taken = new Set([...had, ...sent.keys()]);
    /** Whether an object sent is another one than the hidden object of its key. */
    const isApart = (k: string, x: unknown) => !!c.apart?.(k, x, taken);
    const items: [string, unknown][] = [];
    for (const [k, old] of before) {
      const shown = shows(name, k, old);
      const same = sent.get(k);
      const now = same?.length && (shown || !isApart(k, same[0])) ? same.shift() : undefined;
      if (now !== undefined) {
        items.push([k, withMembers(now, old)]);
      } else if (!shown) {
        items.push([k, old]);
      } else {
        // Removed here: it stays in the other scenarios it belongs to.
        const rest = membersOf(old, base).filter((s) => s !== scenario);
        if (rest.length) items.push([k, { ...obj(old), scenarios: rest }]);
      }
    }
    for (const [k, left] of sent)
      for (const x of left) {
        // Beside another scenario's object of its key it belongs to this scenario alone, also when it was sent with
        // a list (put back by an undo): the others have their own.
        const beside = had.has(k) ? c.apart?.(k, x, taken) : null;
        const [key, item] = beside ?? [k, x];
        taken.add(key);
        const own = (item as Member).scenarios;
        const keeps = !beside && Array.isArray(own) && own.length;
        items.push([key, keeps ? item : { ...obj(item), scenarios: [scenario] }]);
      }
    out = c.put(out, items);
  }
  if (kind === "railway") {
    const d = obj(out);
    const hiddenTracks = new Set(
      (Array.isArray(obj(full).tracks) ? (obj(full).tracks as unknown[]) : [])
        .map((t) => String(obj(t).id))
        .filter((id) => !shows("tracks", id, null)),
    );
    const oldYards = new Map(
      (Array.isArray(obj(full).yards) ? (obj(full).yards as unknown[]) : []).map((y) => [
        String(obj(y).id),
        y,
      ]),
    );
    // A yard keeps its tracks the scenario did not show.
    const yards = Array.isArray(d.yards)
      ? (d.yards as unknown[]).map((y) => {
          const old = oldYards.get(String(obj(y).id));
          if (!old) return y;
          const hidden = yardTracks(old).filter((t) => hiddenTracks.has(String(t)));
          if (!hidden.length) return y;
          const now = yardTracks(y);
          return { ...obj(y), tracks: [...now, ...hidden.filter((t) => !now.includes(t))] };
        })
      : d.yards;
    out = { ...d, yards, last_id: Math.max(lastRailId(full), lastRailId(next)) };
    if (d.yards === undefined) delete (out as Loose).yards;
    // As `rememberIds`: `last_id` is only kept while it is above every id in use, so a drawing opened and sent
    // back unchanged stays as saved (Webtop retest 14 Dec: opening Rail route saved railway v1 to v2 with only
    // "last_id" added).
    const o = out as Loose;
    const list = (f: string) => (Array.isArray(o[f]) ? o[f] : []) as never;
    const inUse = highestId({
      stations: list("stations"),
      tracks: list("tracks"),
      switches: list("switches"),
      signals: list("signals"),
      yards: list("yards"),
      changeovers: list("changeovers"),
    } as unknown as Network);
    if ((o.last_id as number) <= inUse) delete o.last_id;
  }
  return out;
}

/**
 * Purpose: an object the tool sent back, with the scenarios it belongs to in the whole drawing. Tools never change
 * them (only the object's Scenarios settings do), and the railway engine drops fields it does not know.
 */
function withMembers(now: unknown, old: unknown): unknown {
  const had = (old as Member).scenarios;
  const own = (now as Member).scenarios;
  if (Array.isArray(had) && had.length) return own === had ? now : { ...obj(now), scenarios: had };
  if (own === undefined) return now;
  const out = { ...obj(now) };
  delete out.scenarios;
  return out;
}

/** Where an object is: its drawing, its list and its key. */
export interface ObjectRef {
  kind: DrawingKind;
  list: string;
  key: string;
}

/**
 * Purpose: where an object is in its list, or -1. Of several with its key, the one the scenario shown has, else the
 * first.
 */
function indexOfRef(items: [string, unknown][], ref: ObjectRef, base: string, shown?: string): number {
  const own = items.findIndex(([k, x]) => k === ref.key && shown !== undefined && inScenario(x, shown, base));
  return own >= 0 ? own : items.findIndex(([k]) => k === ref.key);
}

/**
 * Purpose: the scenarios one object belongs to, or null when it is not in the drawing.
 * Inputs: the whole drawing, the object, the base scenario, and the scenario shown (its own object of that key is
 * meant).
 */
export function objectMembers(doc: unknown, ref: ObjectRef, base: string, shown?: string): string[] | null {
  const items = SCOPED[ref.kind]?.[ref.list]?.get(doc) ?? [];
  const hit = items[indexOfRef(items, ref, base, shown)];
  return hit ? membersOf(hit[1], base) : null;
}

/**
 * Purpose: the scenarios one object cannot be put in, because they have their own setup of the same street or
 * junction: a scenario shows one of them only, and the other's design would be lost.
 * Inputs: as `objectMembers`. Output: scenario ids, none for other objects.
 */
export function takenScenarios(doc: unknown, ref: ObjectRef, base: string, shown?: string): string[] {
  const c = SCOPED[ref.kind]?.[ref.list];
  if (!c?.places) return [];
  const items = c.get(doc);
  const at = indexOfRef(items, ref, base, shown);
  if (at < 0) return [];
  const own = new Set(c.places(items[at]![1]));
  const out = new Set<string>();
  items.forEach(([, x], i) => {
    if (i !== at && c.places!(x).some((p) => own.has(p))) for (const s of membersOf(x, base)) out.add(s);
  });
  return [...out];
}

/**
 * Purpose: a list of street or junction setups with one per street or junction, for what reads the whole drawing
 * and not one scenario (server runs, agents): the base scenario's own, else the first.
 * Inputs: the drawing's kind, its setups and the base scenario. Output: the same list when nothing is left out.
 */
export function onePerPlace<T>(
  kind: "street-setups" | "junction-setups",
  list: readonly T[],
  base: string,
): readonly T[] {
  const places = SCOPED[kind]!.setups!.places!;
  const claimed = new Set(list.filter((x) => inScenario(x, base, base)).flatMap(places));
  const out = list.filter((x) => {
    if (inScenario(x, base, base)) return true;
    const own = places(x);
    if (own.some((p) => claimed.has(p))) return false;
    for (const p of own) claimed.add(p);
    return true;
  });
  return out.length === list.length ? list : out;
}

/**
 * Purpose: the drawing with one object in these scenarios (at least one); unchanged when it is not there. A railway
 * object's scenarios added also go to the objects that hang on it (the tracks ending at a station or a switch, the
 * switches on a track, the signals at any of them), and on to what hangs on those, as far as an object had to take
 * one: else they would be left in scenarios that cannot show them, and seen in none (Homlo, 17 Dec: the airport
 * station moved to stages 3 and 4, and its tracks were seen on no stage). They also go to what the object and those
 * hang on (the station or switch at a track's ends, the track a switch sits on, and on to what that hangs on), since
 * a stage shows a track only with them (Homlo, 17 Dec: tracks ticked into stages 2 to 4 were not all seen on stage
 * 4). What an object hangs on does not take along the rest that hangs on it. Scenarios taken off are not taken off
 * what hangs on it: the map leaves those out there anyway, and they show again if the object comes back. A
 * scenario with its own setup of the same street or junction is not added (`takenScenarios`).
 * Inputs: the whole drawing, the object, its scenarios, the base scenario, and the scenario shown.
 */
export function withObjectMembers(
  doc: unknown,
  ref: ObjectRef,
  asked: readonly string[],
  base: string,
  shown?: string,
): unknown {
  const c = SCOPED[ref.kind]?.[ref.list];
  if (!c) return doc;
  const items = c.get(doc);
  const at = indexOfRef(items, ref, base, shown);
  if (at < 0) return doc;
  const was = membersOf(items[at]![1], base);
  const taken = takenScenarios(doc, ref, base, shown);
  const scenarios = asked.filter((s) => was.includes(s) || !taken.includes(s));
  if (!scenarios.length) return doc;
  const added = scenarios.filter((s) => !was.includes(s));
  const out = c.put(
    doc,
    items.map(([k, x], i) => [k, i === at ? { ...obj(x), scenarios: [...scenarios] } : x]),
  );
  if (ref.kind !== "railway" || !added.length) return out;
  return withHangersIn(out, ref.list, ref.key, added, base);
}

/** Purpose: the railway with these scenarios added to what hangs on one object, as `withObjectMembers` says. */
function withHangersIn(
  doc: unknown,
  list: string,
  key: string,
  added: readonly string[],
  base: string,
): unknown {
  const d = obj(doc);
  const lists: Record<string, Loose[]> = {};
  for (const f of ["stations", "tracks", "switches", "signals"])
    lists[f] = Array.isArray(d[f]) ? (d[f] as Loose[]).map((x) => obj(x)) : [];
  /** Whether an anchor or a signal's place is on this station (`station`), switch or track. */
  const anchorOn = (a: unknown, type: string, id: string) => {
    const x = obj(a);
    return x.type === type && String(x[type]) === id;
  };
  /** What hangs directly on one object, as [list, index] pairs. */
  const hangers = (from: string, id: string): [string, number][] => {
    const out: [string, number][] = [];
    const add = (f: string, ok: (x: Loose) => boolean) =>
      lists[f]!.forEach((x, i) => {
        if (ok(x)) out.push([f, i]);
      });
    if (from === "stations") {
      add("tracks", (t) => anchorOn(t.start, "station", id) || anchorOn(t.end, "station", id));
      add("signals", (s) => anchorOn(s.at, "station", id));
    } else if (from === "switches") {
      add("tracks", (t) => anchorOn(t.start, "switch", id) || anchorOn(t.end, "switch", id));
      add("signals", (s) => obj(s.at).type === "leg" && String(obj(s.at).switch) === id);
    } else if (from === "tracks") {
      add("switches", (w) => String(w.track) === id);
      add("signals", (s) => anchorOn(s.at, "track", id));
    }
    return out;
  };
  /** What one object hangs on, as [list, index] pairs: a track's end stations and switches, a switch's track. */
  const supports = (from: string, id: string): [string, number][] => {
    const out: [string, number][] = [];
    const find = (f: string, ref: unknown) => {
      const i = lists[f]!.findIndex((x) => String(x.id) === String(ref));
      if (i >= 0) out.push([f, i]);
    };
    if (from === "tracks") {
      const t = lists.tracks!.find((x) => String(x.id) === id);
      for (const a of [t?.start, t?.end]) {
        const x = obj(a);
        if (x.type === "station") find("stations", x.station);
        if (x.type === "switch") find("switches", x.switch);
      }
    } else if (from === "switches") {
      find("tracks", lists.switches!.find((x) => String(x.id) === id)?.track);
    }
    return out;
  };
  /** Objects that took a scenario here. */
  const took = new Set<string>();
  /** Objects reached, and whether what hangs on them was taken along too (only for the object and its hangers). */
  const seen = new Map<string, boolean>([[`${list}:${key}`, true]]);
  const queue: [string, string, boolean][] = [[list, key, true]];
  while (queue.length) {
    const [from, id, down] = queue.shift()!;
    const next: [string, number, boolean][] = [
      ...(down ? hangers(from, id).map(([f, i]): [string, number, boolean] => [f, i, true]) : []),
      ...supports(from, id).map(([f, i]): [string, number, boolean] => [f, i, false]),
    ];
    for (const [f, i, takesHangers] of next) {
      const x = lists[f]![i]!;
      const k = `${f}:${String(x.id)}`;
      if (seen.has(k) && (seen.get(k) || !takesHangers)) continue;
      seen.set(k, takesHangers || seen.get(k) === true);
      const was = membersOf(x, base);
      const more = added.filter((s) => !was.includes(s));
      if (more.length) {
        lists[f]![i] = { ...x, scenarios: [...was, ...more] };
        took.add(k);
      }
      // One that already had every scenario added keeps what hangs on it as it is, but what it hangs on is still
      // followed: that may lack one (a switch ticked into a stage whose track was not).
      queue.push([f, String(x.id), takesHangers && took.has(k)]);
    }
  }
  if (!took.size) return doc;
  const out: Loose = { ...d };
  for (const f of ["stations", "tracks", "switches", "signals"]) if (Array.isArray(d[f])) out[f] = lists[f];
  return out;
}

/**
 * Purpose: a drawing without one scenario: objects that belonged only to it are removed, the others leave it. Then
 * railway objects no remaining scenario can show any more (a switch whose track went) are removed too.
 * Inputs: the kind, the whole document, the scenario removed, the base before, and the scenarios that stay.
 */
export function withoutScenarioIn(
  kind: DrawingKind,
  doc: unknown,
  scenario: string,
  base: string,
  remaining: readonly string[],
  nextBase: string,
): unknown {
  const lists = SCOPED[kind];
  if (!lists || doc === null || doc === undefined) return doc;
  let out: unknown = doc;
  for (const c of Object.values(lists)) {
    const items: [string, unknown][] = [];
    for (const [k, x] of c.get(out)) {
      const was = membersOf(x, base);
      const rest = was.filter((s) => s !== scenario);
      if (!rest.length) continue;
      // Objects of the base keep belonging to it by name once the base changes.
      const explicit = Array.isArray((x as Member).scenarios) && (x as Member).scenarios!.length;
      items.push([
        k,
        rest.length !== was.length || (!explicit && base !== nextBase) ? { ...obj(x), scenarios: rest } : x,
      ]);
    }
    out = c.put(out, items);
  }
  if (kind !== "railway") return out;
  const shownAnywhere = (d: unknown, scenarios: readonly string[], b: string): Shown => {
    const seen: Shown = {};
    for (const s of scenarios) {
      for (const [name, keys] of Object.entries(railShown(d, s, b))) {
        const into = (seen[name] ??= new Set());
        for (const k of keys) into.add(k);
      }
    }
    return seen;
  };
  // Only objects the deleted scenario left without a place go: one no scenario showed before is kept, to be
  // shown again when what it hangs on comes back (tracks of a station moved to other stages).
  const before = shownAnywhere(doc, [...remaining, scenario], base);
  const seen = shownAnywhere(out, remaining, nextBase);
  for (const [name, c] of Object.entries(lists)) {
    const items = c.get(out);
    const keep = items.filter(([k]) => seen[name]?.has(k) || !before[name]?.has(k));
    if (keep.length !== items.length) out = c.put(out, keep);
  }
  return out;
}

/** Purpose: a drawing where every object of scenario `from` also belongs to scenario `to` (a new scenario). */
export function copyMembersIn(
  kind: DrawingKind,
  doc: unknown,
  from: string,
  to: string,
  base: string,
): unknown {
  const lists = SCOPED[kind];
  if (!lists || doc === null || doc === undefined) return doc;
  let out: unknown = doc;
  for (const c of Object.values(lists)) {
    out = c.put(
      out,
      c.get(out).map(([k, x]) => {
        const was = membersOf(x, base);
        return [k, was.includes(from) && !was.includes(to) ? { ...obj(x), scenarios: [...was, to] } : x];
      }),
    );
  }
  return out;
}

/** Purpose: a new scenario id, unlike the ones in use. */
export function newScenarioId(list: readonly ScenarioDef[]): string {
  let n = list.length + 1;
  while (list.some((s) => s.id === `s${n}`)) n++;
  return `s${n}`;
}
