import { ForbiddenException } from "@nestjs/common";
import { z } from "zod";
import type { Database } from "../db/database";

/**
 * Guard rules for agents' railway saves (plan B5, 30 Dec 2026): what an agent may not do to a project's railway,
 * checked when it saves instead of written into each agent's brief. The project's Owners set them in Project
 * preferences; they hold for every agent that saves the railway directly (one that proposes its changes is not
 * held: its person reviews the proposal). A person's own saves are never held.
 *
 * - Protected tracks: tracks an agent may not change or remove, nor add, change or remove a switch or signal on,
 *   nor take into or out of a yard.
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

/** An element without the fields that change nothing on the map: a pin taken again, scenarios, names and notes. */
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

/**
 * Purpose: what in a railway save touches the protected tracks: each track itself, the stations and switches it
 * starts or ends at (moving one reshapes the track without changing its own data), the switches, signals and
 * removed signals on it or on a switch on it, the slips of its diamond crossings and the yards it belongs to.
 * Scenario membership, names and notes are no change. Output: one short line per element touched. Pure.
 */
function protectedTouched(prot: Set<number>, before: unknown, after: unknown): string[] {
  const touched: string[] = [];
  const byId = (doc: unknown, key: "tracks" | "switches" | "signals" | "yards" | "stations") =>
    new Map(elements(doc, key).map((e) => [e.id, e]));
  const [tb, ta] = [byId(before, "tracks"), byId(after, "tracks")];
  const [wb, wa] = [byId(before, "switches"), byId(after, "switches")];
  const [sb, sa] = [byId(before, "stations"), byId(after, "stations")];
  const changed = (a: El | undefined, b: El | undefined, drop: readonly string[]) =>
    !same(shape(a, drop), shape(b, drop));
  const anchorStations = new Set<number>();
  const anchorSwitches = new Set<number>();
  for (const id of prot) {
    const a = tb.get(id);
    const b = ta.get(id);
    if (a && !b) touched.push(`track ${id} removed (or split)`);
    else if (!a && b) touched.push(`track ${id} added`);
    else if (a && b && changed(a, b, TRACK_FREE)) touched.push(`track ${id} changed`);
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
  return touched;
}

/**
 * Purpose: switches the save moved further than `max` m: those kept (by id), and a switch removed and another
 * added in the same save (the same switch under a new id) when no switch added lies within `max` of it.
 */
function switchMoves(max: number, before: unknown, after: unknown): string[] {
  const moved: string[] = [];
  const tb = new Set(elements(before, "tracks").map((t) => t.id));
  const wb = new Map(elements(before, "switches").map((w) => [w.id, w]));
  const wa = new Map(elements(after, "switches").map((w) => [w.id, w]));
  for (const [id, b] of wa) {
    const a = wb.get(id);
    if (!a) continue;
    const m = switchMoveM(a, b);
    if (m !== null) {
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
  if (removed.length && added.length)
    for (const r of removed) {
      const near = added.some((n) => {
        const p = heldPin(r);
        const q = heldPin(n);
        if (p && q) return Math.hypot(q.x - p.x, q.y - p.y) <= max;
        if (r.track === n.track && typeof r.s === "number" && typeof n.s === "number")
          return Math.abs(n.s - r.s) <= max;
        // A switch added onto a track new in this save (a split): taken as where the removed one was.
        return !tb.has(n.track as number);
      });
      if (!near)
        moved.push(
          `switch ${r.id} removed while switch ${added.map((n) => n.id).join(", ")} added more than ${max} m from it ` +
            "(remove and add switches in separate saves when one is not the other moved)",
        );
    }
  return moved;
}

/**
 * Purpose: what in a railway save breaks the protected-track and switch-move rules, said so an agent knows what
 * to leave out. Inputs: the rules, the saved railway before (null: none saved) and the one to save. Output: one
 * line per broken rule, at most a few elements named in each; empty when the save keeps the rules. Pure.
 */
export function railGuardBreaches(g: RailGuard, before: unknown, after: unknown): string[] {
  const out: string[] = [];
  if (g.protectedTracks.length) {
    const touched = protectedTouched(new Set(g.protectedTracks), before, after);
    if (touched.length)
      out.push(
        `the project protects tracks ${g.protectedTracks.join(", ")} from agents' changes, and this change touches them: ` +
          listed(touched) +
          ". Leave those tracks, the stations and switches they start or end at, and their switches and signals as they are, or ask the project's Owner to change the protected tracks in Project preferences",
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

function listed(items: string[]): string {
  const MAX = 10;
  return items.length > MAX
    ? `${items.slice(0, MAX).join("; ")}; and ${items.length - MAX} more`
    : items.join("; ");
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
 * saved in that time only (index drawing_version_saved_idx).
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
    .where("saved_by", "is not", null)
    .orderBy("saved_at", "desc")
    .limit(1)
    .executeTakeFirst();
  return row ? new Date(row.saved_at) : null;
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
  const breaches = railGuardBreaches(g, cur?.doc ?? null, doc);
  if (breaches.length)
    throw new RailGuardRefusal({
      message: `this railway change was not saved: ${breaches.join("; ")}`,
      guard: "rules",
    });
}
