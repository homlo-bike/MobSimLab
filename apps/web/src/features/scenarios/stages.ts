/**
 * Project stages built on each other, for the agents' railway tools: the project's scenarios in their order are
 * stages, and work done in one stage carries on into the stages after it. An object built in a stage belongs to
 * that stage and every later one. A change made in a stage applies from that stage on: when the object also
 * belongs to earlier stages, it keeps its old form there, and a new version of it (with a new id) takes the change
 * in that stage and the later ones. Objects that hang on a changed object (a track ending at a station, a switch
 * on a track, a track leaving that switch, a signal, a yard's tracks, a service line's stops) get a version of
 * their own in the later stages too, so each stage's objects refer to each other. A removal in a stage removes
 * the object from that stage on.
 *
 * Built on the membership lists of `model.ts` (ADR-0051): it adds no field and no new kind of object.
 */
import { highestId } from "../railways/doc";
import type { Network } from "../railways/types";
import { membersOf, type ScenarioDef } from "./model";

type Loose = Record<string, unknown>;

/** The railway's lists of objects that belong to scenarios. */
const LISTS = ["stations", "tracks", "switches", "signals", "yards", "lines", "changeovers"] as const;
type ListName = (typeof LISTS)[number];

const obj = (x: unknown): Loose => (x && typeof x === "object" && !Array.isArray(x) ? (x as Loose) : {});
const listOf = (doc: unknown, name: string): Loose[] => {
  const v = obj(doc)[name];
  return Array.isArray(v) ? (v as Loose[]) : [];
};
const keyOf = (x: Loose): string => String(x.id);

/** Purpose: a stage and every scenario after it, in the project's order; empty when it is not in the list. */
export function fromStageOn(list: readonly ScenarioDef[], id: string): string[] {
  const i = list.findIndex((s) => s.id === id);
  return i < 0 ? [] : list.slice(i).map((s) => s.id);
}

/** An object's content without its scenarios, to tell whether a tool changed it. */
function content(x: Loose): string {
  if (!("scenarios" in x)) return JSON.stringify(x);
  const rest = { ...x };
  delete rest.scenarios;
  return JSON.stringify(rest);
}

/** Purpose: the object with these scenarios, or without a list when it keeps the one it had by default. */
function withList(x: Loose, scenarios: readonly string[] | null): Loose {
  const out = { ...x };
  if (scenarios === null) delete out.scenarios;
  else out.scenarios = [...scenarios];
  return out;
}

/** Purpose: the railway ids an object refers to (stations, tracks and switches). */
function refsOf(list: ListName, x: Loose): number[] {
  const ids: number[] = [];
  const anchor = (a: unknown) => {
    const o = obj(a);
    if (o.type === "station" && typeof o.station === "number") ids.push(o.station);
    if (o.type === "switch" && typeof o.switch === "number") ids.push(o.switch);
  };
  const nums = (v: unknown) => {
    if (Array.isArray(v)) for (const n of v) if (typeof n === "number") ids.push(n);
  };
  switch (list) {
    case "tracks":
      anchor(x.start);
      anchor(x.end);
      break;
    case "switches":
      if (typeof x.track === "number") ids.push(x.track);
      break;
    case "signals":
      ids.push(...signalRefs(x.at));
      break;
    case "yards":
      nums(x.tracks);
      break;
    case "lines":
      nums(x.stations);
      nums(x.reverse_at);
      for (const t of Array.isArray(x.short_turns) ? x.short_turns : [])
        if (typeof obj(t).at === "number") ids.push(obj(t).at as number);
      for (const k of Object.keys(obj(x.stop_dwell_s))) if (Number.isFinite(Number(k))) ids.push(Number(k));
      break;
    default:
      break;
  }
  return ids;
}

/** Purpose: the ids where a signal (or a removed generated one) stands: its track, station or switch. */
function signalRefs(at: unknown): number[] {
  const a = obj(at);
  const id =
    a.type === "track" ? a.track : a.type === "station" ? a.station : a.type === "leg" ? a.switch : null;
  return typeof id === "number" ? [id] : [];
}

/** Purpose: a signal's place with its track, station or switch replaced by its new version. */
function rewireAt(at: unknown, map: ReadonlyMap<number, number>): unknown {
  const a = obj(at);
  const field =
    a.type === "track" ? "track" : a.type === "station" ? "station" : a.type === "leg" ? "switch" : null;
  if (!field || typeof a[field] !== "number" || !map.has(a[field] as number)) return at;
  return { ...a, [field]: map.get(a[field] as number) };
}

/** Purpose: an object with the ids it refers to replaced by their new versions. */
function rewire(list: ListName, x: Loose, map: ReadonlyMap<number, number>): Loose {
  const id = (n: unknown) => (typeof n === "number" && map.has(n) ? map.get(n)! : n);
  const anchor = (a: unknown) => {
    const o = obj(a);
    if (o.type === "station" && map.has(o.station as number)) return { ...o, station: id(o.station) };
    if (o.type === "switch" && map.has(o.switch as number)) return { ...o, switch: id(o.switch) };
    return a;
  };
  const nums = (v: unknown) => (Array.isArray(v) ? v.map(id) : v);
  switch (list) {
    case "tracks":
      return { ...x, start: anchor(x.start), end: anchor(x.end) };
    case "switches":
      return { ...x, track: id(x.track) };
    case "signals":
      return { ...x, at: rewireAt(x.at, map) };
    case "yards":
      return { ...x, tracks: nums(x.tracks) };
    case "lines": {
      const out: Loose = { ...x, stations: nums(x.stations) };
      if (Array.isArray(x.reverse_at)) out.reverse_at = nums(x.reverse_at);
      if (Array.isArray(x.short_turns))
        out.short_turns = x.short_turns.map((t) => ({ ...obj(t), at: id(obj(t).at) }));
      if (x.stop_dwell_s && typeof x.stop_dwell_s === "object")
        out.stop_dwell_s = Object.fromEntries(
          Object.entries(obj(x.stop_dwell_s)).map(([k, v]) => [String(id(Number(k))), v]),
        );
      return out;
    }
    default:
      return x;
  }
}

/** A new version of an object, made for the stages from the one worked in on. */
export interface StageVersion {
  /** The list it is in: stations, tracks, switches, signals, yards, lines or changeovers. */
  list: ListName;
  /** The id it keeps in the earlier stages. */
  from: number | string;
  /** The new version's id, in the stage worked in and the later ones. */
  to: number | string;
  /** The scenarios the new version belongs to. */
  scenarios: string[];
}

/** What merging a change made in one stage gives. */
export interface StageMerged {
  /** The whole railway, with every scenario's objects. */
  doc: Loose;
  /** The new versions made for the later stages. */
  versions: StageVersion[];
  /** The ids of objects new in the drawing (not versions), with a new line id where one was taken. */
  made: Map<number | string, number | string>;
}

/**
 * Purpose: the whole railway after a tool changed what one stage shows of it, with the stage model above: new
 * objects belong to the stage and every later one; removed objects leave the stage and the later ones; a changed
 * object that also belongs to earlier stages keeps its old form there and gets a new version from the stage on,
 * and so do the objects that hang on it. Objects the stage does not show are kept, and those in later stages are
 * joined to the new versions.
 * Inputs: the whole railway before, the stage's view of it the tool started from (`scenarioView`), the railway
 * the tool sent back, the stage and the scenarios after it (`fromStageOn`), and the base scenario.
 */
export function stageMerge(
  full: unknown,
  view: unknown,
  next: unknown,
  later: readonly string[],
  base: string,
): StageMerged {
  const laterSet = new Set(later);
  const inLater = (m: readonly string[]) => m.filter((s) => laterSet.has(s));
  const earlier = (m: readonly string[]) => m.filter((s) => !laterSet.has(s));
  const hasOwn = (x: Loose) => Array.isArray(x.scenarios) && (x.scenarios as unknown[]).length > 0;

  // The highest railway id in use or given, so new versions take ids never given before.
  let top = Math.max(lastId(full), lastId(next));
  const takeId = () => ++top;
  const lineIds = new Set<string>([...listOf(full, "lines").map(keyOf), ...listOf(next, "lines").map(keyOf)]);
  const takeLineId = (old: string) => {
    let n = 2;
    while (lineIds.has(`${old}-v${n}`)) n++;
    const id = `${old}-v${n}`;
    lineIds.add(id);
    return id;
  };

  const shownTracks = new Set(listOf(view, "tracks").map(keyOf));
  const versions: StageVersion[] = [];
  const made = new Map<number | string, number | string>();
  /** Old railway id → its new version's id. */
  const map = new Map<number, number>();
  const out = {} as Record<ListName, Loose[]>;

  /** Purpose: split an object: its old form stays in the earlier stages, a new version takes the later ones. */
  const split = (list: ListName, old: Loose, now: Loose, members: readonly string[]): [Loose, Loose] => {
    const keep = withList(old, earlier(members));
    const id = list === "lines" ? takeLineId(String(old.id)) : takeId();
    const scenarios = inLater(members);
    const version = withList({ ...now, id }, scenarios);
    versions.push({ list, from: old.id as number | string, to: id, scenarios });
    if (typeof old.id === "number" && typeof id === "number") map.set(old.id, id);
    return [keep, version];
  };

  for (const list of LISTS) {
    const viewed = new Map(listOf(view, list).map((x) => [keyOf(x), x]));
    const sent = new Map(listOf(next, list).map((x) => [keyOf(x), x]));
    const items: Loose[] = [];
    const wholeKeys = new Set<string>();
    for (const old of listOf(full, list)) {
      const k = keyOf(old);
      wholeKeys.add(k);
      const seen = viewed.get(k);
      if (!seen) {
        items.push(old);
        continue;
      }
      const members = membersOf(old, base);
      const now = sent.get(k);
      if (!now) {
        // Removed in this stage: it stays in the earlier ones only.
        const rest = earlier(members);
        if (rest.length) items.push(withList(old, rest));
        continue;
      }
      if (content(now) === content(seen)) {
        items.push(old);
        continue;
      }
      let changed = { ...now };
      if (list === "yards") {
        // A yard keeps its tracks the stage does not show.
        const hidden = (Array.isArray(old.tracks) ? old.tracks : []).filter(
          (t) => !shownTracks.has(String(t)),
        );
        const kept = Array.isArray(now.tracks) ? (now.tracks as unknown[]) : [];
        changed = { ...changed, tracks: [...kept, ...hidden.filter((t) => !kept.includes(t))] };
      }
      if (!earlier(members).length) {
        items.push(withList(changed, hasOwn(old) ? (old.scenarios as string[]) : null));
        continue;
      }
      items.push(...split(list, old, changed, members));
    }
    for (const [k, x] of sent) {
      if (viewed.has(k)) continue;
      let item = x;
      // A line id the stage did not show may already be taken by a line of another scenario.
      if (wholeKeys.has(k)) {
        const id = list === "lines" ? takeLineId(k) : takeId();
        made.set(x.id as number | string, id);
        item = { ...x, id };
      } else made.set(x.id as number | string, x.id as number | string);
      items.push(hasOwn(item) ? item : withList(item, later));
    }
    out[list] = items;
  }

  // Objects in the stage worked in or the later ones that refer to an object with a new version follow it there;
  // those that also belong to earlier stages get a version of their own, until nothing changes.
  for (let changed = true; changed;) {
    changed = false;
    for (const list of LISTS) {
      const items: Loose[] = [];
      for (const x of out[list]) {
        const members = membersOf(x, base);
        if (!inLater(members).length || !refsOf(list, x).some((id) => map.has(id))) {
          items.push(x);
          continue;
        }
        const now = rewire(list, x, map);
        if (!earlier(members).length) {
          items.push(now);
          continue;
        }
        items.push(...split(list, x, now, members));
        changed = true;
      }
      out[list] = items;
    }
  }

  const doc: Loose = { ...obj(next) };
  for (const list of LISTS) {
    const had = obj(next)[list] !== undefined || obj(full)[list] !== undefined;
    if (had || out[list].length) doc[list] = out[list];
  }
  // Findings accepted and generated signals removed on an object hold on its new versions too.
  if (map.size) {
    if (Array.isArray(doc.accepted))
      doc.accepted = (doc.accepted as Loose[]).flatMap((a) =>
        map.has(a.track as number) ? [a, { ...a, track: map.get(a.track as number) }] : [a],
      );
    if (Array.isArray(doc.signals_removed))
      doc.signals_removed = (doc.signals_removed as Loose[]).flatMap((s) =>
        signalRefs(s.at).some((id) => map.has(id)) ? [s, { ...s, at: rewireAt(s.at, map) }] : [s],
      );
    if (Array.isArray(doc.slips))
      doc.slips = (doc.slips as Loose[]).flatMap((s) => {
        const m = /^x(\d+)-(\d+)-(\d+)$/.exec(String(s.crossing));
        if (!m) return [s];
        const [a, b] = [Number(m[1]), Number(m[2])];
        if (!map.has(a) && !map.has(b)) return [s];
        return [s, { ...s, crossing: `x${map.get(a) ?? a}-${map.get(b) ?? b}-${m[3]}` }];
      });
    if (doc.station_train_m && typeof doc.station_train_m === "object") {
      const lengths = { ...obj(doc.station_train_m) };
      for (const [k, v] of Object.entries(lengths))
        if (map.has(Number(k))) lengths[String(map.get(Number(k)))] = v;
      doc.station_train_m = lengths;
    }
  }
  // As `mergeView`: `last_id` is kept only while it is above every id in use.
  const inUse = highestId({
    stations: listOf(doc, "stations"),
    tracks: listOf(doc, "tracks"),
    switches: listOf(doc, "switches"),
    signals: listOf(doc, "signals"),
    yards: listOf(doc, "yards"),
    changeovers: listOf(doc, "changeovers"),
  } as unknown as Network);
  if (top > inUse) doc.last_id = top;
  else delete doc.last_id;
  return { doc, versions, made };
}

/** Purpose: the highest railway id a drawing has given (its `last_id` or an id in use). */
function lastId(doc: unknown): number {
  const d = obj(doc);
  let max = typeof d.last_id === "number" ? d.last_id : 0;
  for (const list of LISTS) {
    if (list === "lines") continue;
    for (const x of listOf(doc, list)) if (typeof x.id === "number" && x.id > max) max = x.id;
  }
  return max;
}

/**
 * Purpose: the railway with these objects in exactly these scenarios.
 * Inputs: the whole railway, the objects by id (railway ids, or service line ids), and the scenarios.
 */
export function withMembersOf(
  doc: unknown,
  ids: ReadonlySet<number | string>,
  scenarios: readonly string[],
): Loose {
  const out: Loose = { ...obj(doc) };
  for (const list of LISTS) {
    const items = obj(doc)[list];
    if (!Array.isArray(items)) continue;
    out[list] = (items as Loose[]).map((x) =>
      ids.has(x.id as number | string) ? withList(x, scenarios) : x,
    );
  }
  return out;
}

/** Purpose: the ids of the railway's objects (railway ids and service line ids). */
export function railIds(doc: unknown): Set<number | string> {
  const ids = new Set<number | string>();
  for (const list of LISTS) for (const x of listOf(doc, list)) ids.add(x.id as number | string);
  return ids;
}
