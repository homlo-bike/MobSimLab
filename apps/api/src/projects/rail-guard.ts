import { ForbiddenException } from "@nestjs/common";
import { z } from "zod";
import { agentAccess } from "../agents/agent-call";
import type { Database } from "../db/database";
import { apiTokenCall } from "../iam/api-tokens";

/**
 * Guard rules for agents' railway saves (plan B5, 30 Dec 2026): what an agent may not do to a project's railway,
 * checked when it saves instead of written into each agent's brief. The project's Owners set them in Project
 * preferences; they hold for every agent that saves the railway directly (one that proposes its changes is not
 * held: its person reviews the proposal), and for scripts that save with an API token. A person's own saves are
 * never held.
 *
 * - Protected tracks: tracks an agent may not change or remove, nor take into or out of a scenario or a yard, nor
 *   add, change or remove a switch or signal on. With them, the railway's origin, system and design values.
 * - Most switch move: how far, m, one save may move a switch that is on the railway before and after.
 * - Cool-down: for how many minutes after a person saved the railway agents may not save it.
 */

/** Most tracks one project protects. */
export const MAX_PROTECTED_TRACKS = 2000;

/** The rules as the API gives and takes them. Null or empty: that rule is off. */
export const railGuardSchema = z.strictObject({
  protectedTracks: z.array(z.number().int().min(0).max(1e9)).max(MAX_PROTECTED_TRACKS),
  maxSwitchMoveM: z.number().min(1).max(100000).nullable(),
  cooldownMin: z.number().int().min(1).max(1440).nullable(),
});
export type RailGuard = z.infer<typeof railGuardSchema>;

/**
 * An agent's railway save the project's rules refuse. 403, not 409: a 409 tells agent tools someone saved since
 * (stale-base.ts), and this save would be refused again from any version.
 */
export class RailGuardRefusal extends ForbiddenException {}

/** No rule on. */
export const NO_RAIL_GUARD: RailGuard = { protectedTracks: [], maxSwitchMoveM: null, cooldownMin: null };

/** Purpose: the rules as stored (null when never set); anything unreadable is no rule. */
export function storedRailGuard(raw: unknown): RailGuard {
  const r = railGuardSchema.safeParse(raw);
  return r.success ? r.data : NO_RAIL_GUARD;
}

/** Purpose: whether any rule is on. */
export function railGuardOn(g: RailGuard): boolean {
  return g.protectedTracks.length > 0 || g.maxSwitchMoveM !== null || g.cooldownMin !== null;
}

/** Purpose: the rules with the protected tracks sorted and once each, for storing and comparing. */
export function normalRailGuard(g: RailGuard): RailGuard {
  return { ...g, protectedTracks: [...new Set(g.protectedTracks)].sort((a, b) => a - b) };
}

/**
 * Purpose: whether the current call's saves are held to the rules: an agent's, which carries its connection
 * (agent-call.ts) whether or not the actor names it, or a script's with an API token. A person's are not.
 */
export function heldByRailGuard(actor: { agent?: unknown }, projectId: string): boolean {
  return !!actor.agent || agentAccess(projectId) !== null || apiTokenCall() !== undefined;
}

type El = Record<string, unknown> & { id: number };
type Pin = { x: number; y: number; s: number };

/** How far a switch's chainage and its pin's may differ and still be one, m (web `switchPins.ts` SAME_M). */
const SAME_M = 0.01;

function elements(doc: unknown, key: "tracks" | "switches" | "signals" | "yards" | "stations"): El[] {
  const list = doc && typeof doc === "object" ? (doc as Record<string, unknown>)[key] : null;
  return Array.isArray(list)
    ? list.filter((e): e is El => !!e && typeof e === "object" && typeof (e as El).id === "number")
    : [];
}

/** Purpose: whether two JSON values hold the same data, whatever the order of their objects' keys. */
function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== typeof b || a === null || b === null || typeof a !== "object") return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    const bb = b as unknown[];
    return a.length === bb.length && a.every((x, i) => same(x, bb[i]));
  }
  const ao = a as Record<string, unknown>;
  const bo = b as Record<string, unknown>;
  const keys = new Set([...Object.keys(ao), ...Object.keys(bo)]);
  for (const k of keys) if (!same(ao[k], bo[k])) return false;
  return true;
}

/** A switch's pin when it holds (taken at the chainage the switch has), else null. */
function heldPin(w: El): Pin | null {
  const p = w.pin as Pin | null | undefined;
  if (!p || typeof p.x !== "number" || typeof p.y !== "number" || typeof p.s !== "number") return null;
  return typeof w.s === "number" && Math.abs(p.s - w.s) <= SAME_M ? p : null;
}

/**
 * Purpose: how far a save moved a switch, m: between its pins on the map when both hold, else along its track
 * when it stays on the same one; null when it cannot be told (moved to another track without pins that hold).
 */
export function switchMoveM(before: El, after: El): number | null {
  const a = heldPin(before);
  const b = heldPin(after);
  if (a && b) return Math.hypot(b.x - a.x, b.y - a.y);
  if (before.track === after.track && typeof before.s === "number" && typeof after.s === "number")
    return Math.abs(after.s - before.s);
  return null;
}

/** An element without the fields that change nothing on the map: a pin taken again, names and notes, and its
 * scenarios, which are compared apart (`sameScenarios`, `shownTracks`). */
function shape(e: El | undefined, drop: readonly string[]): El | undefined {
  if (!e) return e;
  const rest: El = { ...e };
  for (const k of drop) delete rest[k];
  return rest;
}
const TRACK_FREE = ["scenarios", "note", "name"] as const;
const SWITCH_FREE = ["scenarios", "note", "pin"] as const;
const STATION_FREE = ["scenarios", "note", "name"] as const;
const SIGNAL_FREE = ["scenarios", "note", "name"] as const;

/** Purpose: a JSON value as text whatever the order of its objects' keys, to compare entries of a list. */
function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  if (v && typeof v === "object")
    return `{${Object.keys(v)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`)
      .join(",")}}`;
  return JSON.stringify(v) ?? "null";
}

function list(doc: unknown, key: string): unknown[] {
  const v = doc && typeof doc === "object" ? (doc as Record<string, unknown>)[key] : null;
  return Array.isArray(v) ? v : [];
}

/** The ids of the stations and switches a track starts or ends at (its anchors). */
function anchors(t: El | undefined): { stations: number[]; switches: number[] } {
  const out = { stations: [] as number[], switches: [] as number[] };
  for (const a of [t?.start, t?.end] as ({ type?: unknown; station?: unknown; switch?: unknown } | null)[]) {
    if (a?.type === "station" && typeof a.station === "number") out.stations.push(a.station);
    if (a?.type === "switch" && typeof a.switch === "number") out.switches.push(a.switch);
  }
  return out;
}

/** The scenario objects without a list of their own belong to when the project names none (web `model.ts` DEFAULT_ID). */
const DEFAULT_SCENARIO = "default";

/** Purpose: the scenarios an object belongs to (web `features/scenarios/model.ts` `membersOf`). */
function scenariosOf(e: El | undefined, base: string): string[] {
  const own = e?.scenarios;
  return Array.isArray(own) && own.length ? (own as string[]) : [base];
}

/** Purpose: whether an object belongs to the same scenarios before and after. */
function sameScenarios(a: El, b: El, base: string): boolean {
  const [x, y] = [new Set(scenariosOf(a, base)), new Set(scenariosOf(b, base))];
  return x.size === y.size && [...x].every((s) => y.has(s));
}

/**
 * Purpose: a function giving the tracks a scenario shows, as the map does (web `features/scenarios/model.ts`
 * `railShown`): those that belong to it, less those that start or end at a station or switch it does not show; a
 * switch is not shown without its track. Input: the railway and the base scenario.
 */
function shownTracks(doc: unknown, base: string): (scenario: string) => Set<number> {
  const byId = (key: "tracks" | "switches" | "stations") => new Map(elements(doc, key).map((e) => [e.id, e]));
  const [tracks, switches, stations] = [byId("tracks"), byId("switches"), byId("stations")];
  // What hangs on each station, switch and track.
  const hangers = new Map<string, string[]>();
  const hang = (on: string, what: string) => {
    const there = hangers.get(on);
    if (there) there.push(what);
    else hangers.set(on, [what]);
  };
  for (const [id, t] of tracks) {
    const on = anchors(t);
    on.stations.forEach((s) => hang(`s${s}`, `t${id}`));
    on.switches.forEach((w) => hang(`w${w}`, `t${id}`));
  }
  for (const [id, w] of switches) hang(`t${String(w.track)}`, `w${id}`);
  return (scenario) => {
    const shown = new Set<string>();
    for (const [kind, all] of [
      ["s", stations],
      ["w", switches],
      ["t", tracks],
    ] as const)
      for (const [id, e] of all) if (scenariosOf(e, base).includes(scenario)) shown.add(`${kind}${id}`);
    // Whatever hangs on something not shown goes, and on to what hangs on that.
    const gone = [...hangers.keys()].filter((k) => !shown.has(k));
    for (let k = gone.pop(); k !== undefined; k = gone.pop())
      for (const h of hangers.get(k) ?? []) if (shown.delete(h)) gone.push(h);
    return new Set([...tracks.keys()].filter((id) => shown.has(`t${id}`)));
  };
}

/**
 * The railway's own fields that shape or place its tracks: the point their local metres are measured from, the
 * railway system, its design values and the train length they are worked out for.
 */
const RAILWAY_FIELDS = ["origin", "mode", "params", "train_length_m"] as const;

/**
 * Purpose: what in a railway save touches the protected tracks: the railway's own fields that place or shape them, each track itself, the stations and switches it
 * starts or ends at (moving one reshapes the track without changing its own data), the switches, signals and
 * removed signals on it or on a switch on it, the slips of its diamond crossings and the yards it belongs to.
 * A track, switch or signal taken into or out of a scenario counts, and so does a change that leaves a protected
 * track out of a scenario by what it hangs on; names and notes do not. `base`: the scenario objects without a list
 * of their own belong to. Output: one short line per element touched. Pure.
 */
function protectedTouched(prot: Set<number>, before: unknown, after: unknown, base: string): string[] {
  const touched: string[] = [];
  const byId = (doc: unknown, key: "tracks" | "switches" | "signals" | "yards" | "stations") =>
    new Map(elements(doc, key).map((e) => [e.id, e]));
  const [tb, ta] = [byId(before, "tracks"), byId(after, "tracks")];
  const [wb, wa] = [byId(before, "switches"), byId(after, "switches")];
  const [sb, sa] = [byId(before, "stations"), byId(after, "stations")];
  const changed = (a: El | undefined, b: El | undefined, drop: readonly string[]) =>
    !same(shape(a, drop), shape(b, drop));
  const field = (doc: unknown, key: string) => (doc as Record<string, unknown> | null)?.[key] ?? null;
  if ([...prot].some((id) => tb.has(id)))
    for (const f of RAILWAY_FIELDS)
      if (!same(field(before, f), field(after, f))) touched.push(`the railway's ${f} changed`);
  const anchorStations = new Set<number>();
  const anchorSwitches = new Set<number>();
  for (const id of prot) {
    const a = tb.get(id);
    const b = ta.get(id);
    if (a && !b) touched.push(`track ${id} removed (or split)`);
    else if (!a && b) touched.push(`track ${id} added`);
    else if (a && b && changed(a, b, TRACK_FREE)) touched.push(`track ${id} changed`);
    else if (a && b && !sameScenarios(a, b, base))
      touched.push(`track ${id} taken into or out of a scenario`);
    for (const t of [a, b]) {
      const x = anchors(t);
      x.stations.forEach((s) => anchorStations.add(s));
      x.switches.forEach((w) => anchorSwitches.add(w));
    }
  }
  for (const id of anchorStations)
    if (changed(sb.get(id), sa.get(id), STATION_FREE))
      touched.push(
        `station ${id}, which a protected track starts or ends at, ${sa.has(id) ? "changed" : "removed"}`,
      );
  const onProt = (w: El | undefined) => !!w && prot.has(w.track as number);
  for (const id of new Set([...wb.keys(), ...wa.keys()])) {
    const a = wb.get(id);
    const b = wa.get(id);
    if (onProt(a) || onProt(b)) {
      if (!a) touched.push(`switch ${id} added on track ${String(b!.track)}`);
      else if (!b) touched.push(`switch ${id} removed from track ${String(a.track)}`);
      else if (changed(a, b, SWITCH_FREE)) touched.push(`switch ${id} on track ${String(a.track)} changed`);
      else if (!sameScenarios(a, b, base)) touched.push(`switch ${id} taken into or out of a scenario`);
    } else if (anchorSwitches.has(id) && changed(a, b, SWITCH_FREE))
      touched.push(`switch ${id}, which a protected track starts or ends at, ${b ? "changed" : "removed"}`);
  }
  // A signal (or a generated signal removed) on a protected track or on a leg of a switch on one.
  const signalOnProt = (at: unknown, switches: Map<number, El>) => {
    const x = at as { type?: unknown; track?: unknown; switch?: unknown } | undefined;
    if (x?.type === "track") return prot.has(x.track as number);
    if (x?.type === "leg") return onProt(switches.get(x.switch as number));
    return false;
  };
  const [gb, ga] = [byId(before, "signals"), byId(after, "signals")];
  for (const id of new Set([...gb.keys(), ...ga.keys()])) {
    const a = gb.get(id);
    const b = ga.get(id);
    if (!signalOnProt(a?.at, wb) && !signalOnProt(b?.at, wa)) continue;
    if (!a) touched.push(`signal ${id} added`);
    else if (!b) touched.push(`signal ${id} removed`);
    else if (changed(a, b, SIGNAL_FREE)) touched.push(`signal ${id} changed`);
    else if (!sameScenarios(a, b, base)) touched.push(`signal ${id} taken into or out of a scenario`);
  }
  const keys = (doc: unknown, switches: Map<number, El>) =>
    new Set(
      list(doc, "signals_removed")
        .filter((k) => signalOnProt((k as { at?: unknown } | null)?.at, switches))
        .map(canonical),
    );
  const [rb, ra] = [keys(before, wb), keys(after, wa)];
  if (rb.size !== ra.size || [...rb].some((k) => !ra.has(k)))
    touched.push("generated signals on them removed or put back (signals_removed)");
  // Slips by their crossing id `x{trackA}-{trackB}-{n}` (crates/rail-design slip.rs).
  const slips = (doc: unknown) =>
    new Set(
      list(doc, "slips")
        .filter((s) => {
          const m = /^x(\d+)-(\d+)-/.exec(String((s as { crossing?: unknown } | null)?.crossing ?? ""));
          return !!m && (prot.has(Number(m[1])) || prot.has(Number(m[2])));
        })
        .map(canonical),
    );
  const [lb, la] = [slips(before), slips(after)];
  if (lb.size !== la.size || [...lb].some((k) => !la.has(k)))
    touched.push("slips in their diamond crossings added, changed or removed");
  // A yard that takes a protected track in or out.
  const [yb, ya] = [byId(before, "yards"), byId(after, "yards")];
  const yardTracks = (y: El | undefined) =>
    new Set(Array.isArray(y?.tracks) ? (y.tracks as unknown[]).filter((t) => prot.has(t as number)) : []);
  for (const id of new Set([...yb.keys(), ...ya.keys()])) {
    const a = yardTracks(yb.get(id));
    const b = yardTracks(ya.get(id));
    if (a.size !== b.size || [...a].some((t) => !b.has(t)))
      touched.push(`yard ${id} takes protected tracks in or out`);
  }
  // Tracks left as they are, but no longer shown in a scenario because a station, switch or track they hang on left it.
  if (!touched.length) {
    const [was, is] = [shownTracks(before, base), shownTracks(after, base)];
    const kept = [...prot].filter((id) => tb.has(id));
    for (const s of new Set(kept.flatMap((id) => scenariosOf(tb.get(id), base)))) {
      const [x, y] = [was(s), is(s)];
      for (const id of kept)
        if (x.has(id) && !y.has(id))
          touched.push(`track ${id} no longer shown in scenario "${s}", as something it hangs on left it`);
    }
  }
  return touched;
}

/** Metres in a degree of latitude, on a sphere of the Earth's mean radius (6,371 km). */
const M_PER_DEG = 111_195;

/** Purpose: how far apart two railways' origins lie, m (their drawings' points are metres from them); 0 without two. */
function originMoveM(before: unknown, after: unknown): number {
  const [a, b] = [list(before, "origin"), list(after, "origin")];
  if (![a, b].every((o) => typeof o[0] === "number" && typeof o[1] === "number")) return 0;
  const [lonA, latA] = a as [number, number];
  const [lonB, latB] = b as [number, number];
  const k = Math.cos((((latA + latB) / 2) * Math.PI) / 180);
  return Math.hypot((lonB - lonA) * k, latB - latA) * M_PER_DEG;
}

/** Purpose: whether a sorted list holds a number within `max` of `x`. */
function hasWithin(sorted: readonly number[], x: number, max: number): boolean {
  let [lo, hi] = [0, sorted.length];
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid]! < x - max) lo = mid + 1;
    else hi = mid;
  }
  return lo < sorted.length && sorted[lo]! <= x + max;
}

/**
 * Purpose: a test of whether any of these switches lies within `max` m of a given one: by their pins when both
 * hold, else along the track when both are on the same one; one without a pin that holds, on a track new in the
 * save (`had`: the tracks before), is taken as where the given one was (its track split). The switches are looked
 * up by place and by track, not one by one: a take-over drawn again gives thousands of switches new ids.
 */
function nearAny(switches: readonly El[], max: number, had: ReadonlySet<number>): (w: El) => boolean {
  const cell = Math.max(max, 1);
  const pins = new Map<string, Pin[]>();
  // The chainages on each track, and the tracks new in the save: of all the switches, and of those without a pin.
  const index = () => ({ s: new Map<number, number[]>(), fresh: new Set<number>() });
  const [every, unpinned] = [index(), index()];
  for (const w of switches) {
    const p = heldPin(w);
    if (p) {
      const key = `${Math.floor(p.x / cell)}:${Math.floor(p.y / cell)}`;
      const there = pins.get(key);
      if (there) there.push(p);
      else pins.set(key, [p]);
    }
    const track = w.track as number;
    for (const x of p ? [every] : [every, unpinned]) {
      if (!had.has(track)) x.fresh.add(track);
      if (typeof w.s !== "number") continue;
      const on = x.s.get(track);
      if (on) on.push(w.s);
      else x.s.set(track, [w.s]);
    }
  }
  for (const x of [every, unpinned]) for (const on of x.s.values()) on.sort((a, b) => a - b);
  return (w) => {
    const p = heldPin(w);
    if (p) {
      const [cx, cy] = [Math.floor(p.x / cell), Math.floor(p.y / cell)];
      for (let i = cx - 1; i <= cx + 1; i++)
        for (let j = cy - 1; j <= cy + 1; j++)
          if (pins.get(`${i}:${j}`)?.some((q) => Math.hypot(q.x - p.x, q.y - p.y) <= max)) return true;
    }
    const by = p ? unpinned : every;
    const track = w.track as number;
    if (typeof w.s === "number" && hasWithin(by.s.get(track) ?? [], w.s, max)) return true;
    return by.fresh.size > (by.fresh.has(track) ? 1 : 0);
  };
}

/**
 * Purpose: switches the save moved further than `max` m: those kept (by id), and a switch removed and another
 * added in the same save (the same switch under a new id) when no switch added lies within `max` of it. A changed
 * origin moves every switch: its move counts on top of each switch's own.
 */
function switchMoves(max: number, before: unknown, after: unknown): string[] {
  const moved: string[] = [];
  const tb = new Set(elements(before, "tracks").map((t) => t.id));
  const wb = new Map(elements(before, "switches").map((w) => [w.id, w]));
  const wa = new Map(elements(after, "switches").map((w) => [w.id, w]));
  const shift = originMoveM(before, after);
  if (shift > max && wb.size) return [`the whole railway by ${Math.round(shift)} m (its origin)`];
  for (const [id, b] of wa) {
    const a = wb.get(id);
    if (!a) continue;
    const own = switchMoveM(a, b);
    if (own !== null) {
      const m = own + shift;
      if (m > max) moved.push(`switch ${id} by ${Math.round(m)} m`);
    }
    // Onto a track the railway had before, with no pin to tell how far: refused, as it may be any distance. Onto
    // a track new in this save (its track split or redrawn), the switch most likely stayed where it was.
    else if (tb.has(b.track as number))
      moved.push(
        `switch ${id} from track ${String(a.track)} to track ${String(b.track)} (how far cannot be told)`,
      );
  }
  const removed = [...wb.values()].filter((w) => !wa.has(w.id) && w.kind !== "merge");
  const added = [...wa.values()].filter((w) => !wb.has(w.id) && w.kind !== "merge");
  if (removed.length && added.length) {
    const near = nearAny(added, max - shift, tb);
    const names = listed(
      added.map((n) => String(n.id)),
      ", ",
    );
    for (const r of removed)
      if (!near(r))
        moved.push(
          `switch ${r.id} removed while switch ${names} added more than ${max} m from it ` +
            "(remove and add switches in separate saves when one is not the other moved)",
        );
  }
  return moved;
}

/**
 * Purpose: what in a railway save breaks the protected-track and switch-move rules, said so an agent knows what
 * to leave out. Inputs: the rules, the saved railway before (null: none saved) and the one to save, and
 * the project's base scenario. Output: one
 * line per broken rule, at most a few elements named in each; empty when the save keeps the rules. Pure.
 */
export function railGuardBreaches(
  g: RailGuard,
  before: unknown,
  after: unknown,
  base = DEFAULT_SCENARIO,
): string[] {
  const out: string[] = [];
  if (g.protectedTracks.length) {
    const touched = protectedTouched(new Set(g.protectedTracks), before, after, base);
    if (touched.length)
      out.push(
        `the project protects tracks ${g.protectedTracks.join(", ")} from agents' changes, and this change touches them: ` +
          listed(touched) +
          ". Leave those tracks, the stations and switches they start or end at, and their switches, signals and scenarios as they are, or ask the project's Owner to change the protected tracks in Project preferences",
      );
  }
  if (g.maxSwitchMoveM !== null) {
    const moved = switchMoves(g.maxSwitchMoveM, before, after);
    if (moved.length)
      out.push(
        `the project lets agents move a switch at most ${g.maxSwitchMoveM} m in one save, and this change moves ` +
          listed(moved) +
          ". Move it in smaller steps only when that is meant, or ask a person to move it",
      );
  }
  return out;
}

/**
 * Purpose: what in a save of the project's scenarios takes protected tracks out of one: another base scenario, to
 * which every object without a list of its own belongs, or a scenario deleted or archived (hidden from the map) that a protected track is in.
 * Inputs: the rules, the saved railway, and the `scenarios` drawing before and after (null: none). Output: one line
 * per breach. Pure.
 */
export function scenarioGuardBreaches(
  g: RailGuard,
  railway: unknown,
  before: unknown,
  after: unknown,
): string[] {
  const prot = new Set(g.protectedTracks);
  const tracks = elements(railway, "tracks").filter((t) => prot.has(t.id));
  if (!tracks.length) return [];
  const [base, next] = [baseScenario(before), baseScenario(after)];
  const out: string[] = [];
  if (base !== next) out.push(`the base scenario changed from "${base}" to "${next}"`);
  const ids = (doc: unknown) => {
    const all = list(doc, "list").map((s) => (s as { id?: unknown } | null)?.id);
    return new Set(all.length ? all : [DEFAULT_SCENARIO]);
  };
  const [had, has] = [ids(before), ids(after)];
  const archived = (doc: unknown) =>
    new Set(
      (list(doc, "list") as ({ id?: unknown; archived?: unknown } | null)[])
        .filter((s) => s?.archived)
        .map((s) => s!.id),
    );
  const [wasArchived, isArchived] = [archived(before), archived(after)];
  for (const s of new Set(tracks.flatMap((t) => scenariosOf(t, base))))
    if (had.has(s) && !has.has(s)) out.push(`scenario "${s}", which protected tracks are in, deleted`);
    else if (!wasArchived.has(s) && isArchived.has(s))
      out.push(`scenario "${s}", which protected tracks are in, archived`);
  return out;
}

/** Purpose: the base scenario the `scenarios` drawing names (web `features/scenarios/model.ts` `baseOf`). */
function baseScenario(doc: unknown): string {
  const b = doc && typeof doc === "object" ? (doc as { base?: unknown }).base : null;
  return typeof b === "string" ? b : DEFAULT_SCENARIO;
}

function listed(items: string[], sep = "; "): string {
  const MAX = 10;
  return items.length > MAX
    ? `${items.slice(0, MAX).join(sep)}${sep}and ${items.length - MAX} more`
    : items.join(sep);
}

/** Purpose: the project's rules, read in the caller's transaction. */
export async function readRailGuard(db: Database, projectId: string): Promise<RailGuard> {
  const row = await db
    .selectFrom("project.project")
    .select("agent_rail_guard")
    .where("id", "=", projectId)
    .executeTakeFirst();
  return storedRailGuard(row?.agent_rail_guard ?? null);
}

/**
 * Purpose: when a person last saved the project's railway within the last `minutes`, or null. Reads the versions
 * saved in that time only (index drawing_version_saved_idx). A script's saves with an API token are no person's.
 */
export async function personRailSaveSince(
  db: Database,
  projectId: string,
  minutes: number,
  now: Date,
): Promise<Date | null> {
  const row = await db
    .selectFrom("project.drawing_version")
    .select("saved_at")
    .where("project_id", "=", projectId)
    .where("kind", "=", "railway")
    .where("saved_at", ">", new Date(now.getTime() - minutes * 60_000))
    .where("agent_client", "is", null)
    .where("api_token_id", "is", null)
    .where("saved_by", "is not", null)
    .orderBy("saved_at", "desc")
    .limit(1)
    .executeTakeFirst();
  return row ? new Date(row.saved_at) : null;
}

/** Purpose: a project's saved part of one kind, read in the caller's transaction; null when never saved. */
export async function savedDoc(
  db: Database,
  projectId: string,
  kind: "railway" | "scenarios",
): Promise<unknown> {
  const row = await db
    .selectFrom("project.drawing")
    .select("doc")
    .where("project_id", "=", projectId)
    .where("kind", "=", kind)
    .executeTakeFirst();
  return row?.doc ?? null;
}

/**
 * Purpose: refuse an agent's save of the project's scenarios that takes protected tracks out of one (403). Inputs:
 * the transaction the save is in, the project, the saved `scenarios` drawing (null: none) and the one to save.
 * Side effects: none; throws RailGuardRefusal.
 */
export async function checkAgentScenariosSave(
  db: Database,
  projectId: string,
  cur: unknown,
  doc: unknown,
): Promise<void> {
  const g = await readRailGuard(db, projectId);
  if (!g.protectedTracks.length) return;
  const breaches = scenarioGuardBreaches(g, await savedDoc(db, projectId, "railway"), cur, doc);
  if (breaches.length)
    throw new RailGuardRefusal({
      message:
        `this change to the scenarios was not saved: the project protects tracks ${listed(g.protectedTracks.map(String), ", ")} ` +
        `from agents' changes, and this takes them out of a scenario or hides one they are in: ${listed(breaches)}. Leave the base scenario ` +
        "and the scenarios those tracks are in as they are, or ask a person to change them",
      guard: "rules",
    });
}

/**
 * Purpose: refuse an agent's railway save that breaks the project's rules (403, with the rule and what to do).
 * Inputs: the transaction the save is in, the project, the saved railway (null: none saved) and the one to save.
 * Side effects: none; throws RailGuardRefusal with `guard` set to the rule broken.
 */
export async function checkAgentRailSave(
  db: Database,
  projectId: string,
  cur: { doc: unknown } | null,
  doc: unknown,
  now = new Date(),
): Promise<void> {
  const g = await readRailGuard(db, projectId);
  if (!railGuardOn(g)) return;
  if (g.cooldownMin !== null) {
    const at = await personRailSaveSince(db, projectId, g.cooldownMin, now);
    if (at) {
      const until = new Date(at.getTime() + g.cooldownMin * 60_000);
      throw new RailGuardRefusal({
        message:
          `a person saved this project's railway at ${at.toISOString()}, and the project keeps agents from saving ` +
          `the railway for ${g.cooldownMin} minutes after a person's save: try again after ${until.toISOString()}`,
        guard: "cooldown",
        retryAfter: until.toISOString(),
      });
    }
  }
  const base = g.protectedTracks.length
    ? baseScenario(await savedDoc(db, projectId, "scenarios"))
    : DEFAULT_SCENARIO;
  const breaches = railGuardBreaches(g, cur?.doc ?? null, doc, base);
  if (breaches.length)
    throw new RailGuardRefusal({
      message: `this railway change was not saved: ${breaches.join("; ")}`,
      guard: "rules",
    });
}
