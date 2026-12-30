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

function elements(doc: unknown, key: "tracks" | "switches" | "signals" | "yards"): El[] {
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

/** A switch without its pin: a pin taken again where the switch already is changes nothing on the map. */
function withoutPin(w: El): El {
  const rest: El = { ...w };
  delete rest.pin;
  return rest;
}

/**
 * Purpose: what in a railway save breaks the protected-track and switch-move rules, said so an agent knows what
 * to leave out. Inputs: the rules, the saved railway before (null: none saved) and the one to save. Output: one
 * line per broken rule, at most a few elements named in each; empty when the save keeps the rules. Pure.
 */
export function railGuardBreaches(g: RailGuard, before: unknown, after: unknown): string[] {
  const out: string[] = [];
  const tracksBefore = new Map(elements(before, "tracks").map((t) => [t.id, t]));
  const tracksAfter = new Map(elements(after, "tracks").map((t) => [t.id, t]));
  const switchesBefore = new Map(elements(before, "switches").map((w) => [w.id, w]));
  const switchesAfter = new Map(elements(after, "switches").map((w) => [w.id, w]));
  if (g.protectedTracks.length) {
    const prot = new Set(g.protectedTracks);
    const touched: string[] = [];
    for (const id of prot) {
      const a = tracksBefore.get(id);
      const b = tracksAfter.get(id);
      if (a && !b) touched.push(`track ${id} removed (or split)`);
      else if (!a && b) touched.push(`track ${id} added`);
      else if (a && b && !same(a, b)) touched.push(`track ${id} changed`);
    }
    // The switches on a protected track, before or after.
    const onProt = (w: El | undefined) => !!w && prot.has(w.track as number);
    for (const id of new Set([...switchesBefore.keys(), ...switchesAfter.keys()])) {
      const a = switchesBefore.get(id);
      const b = switchesAfter.get(id);
      if (!onProt(a) && !onProt(b)) continue;
      if (!a) touched.push(`switch ${id} added on track ${String(b!.track)}`);
      else if (!b) touched.push(`switch ${id} removed from track ${String(a.track)}`);
      else if (!same(withoutPin(a), withoutPin(b)))
        touched.push(`switch ${id} on track ${String(a.track)} changed`);
    }
    // The signals on a protected track or on a leg of a switch on one, before or after.
    const signalOnProt = (sg: El | undefined, switches: Map<number, El>) => {
      const at = sg?.at as { type?: unknown; track?: unknown; switch?: unknown } | undefined;
      if (!at) return false;
      if (at.type === "track") return prot.has(at.track as number);
      if (at.type === "leg") return onProt(switches.get(at.switch as number));
      return false;
    };
    const signalsBefore = new Map(elements(before, "signals").map((x) => [x.id, x]));
    const signalsAfter = new Map(elements(after, "signals").map((x) => [x.id, x]));
    for (const id of new Set([...signalsBefore.keys(), ...signalsAfter.keys()])) {
      const a = signalsBefore.get(id);
      const b = signalsAfter.get(id);
      if (!signalOnProt(a, switchesBefore) && !signalOnProt(b, switchesAfter)) continue;
      if (!a) touched.push(`signal ${id} added`);
      else if (!b) touched.push(`signal ${id} removed`);
      else if (!same(a, b)) touched.push(`signal ${id} changed`);
    }
    // A yard that takes a protected track in or out.
    const yardsBefore = new Map(elements(before, "yards").map((x) => [x.id, x]));
    const yardsAfter = new Map(elements(after, "yards").map((x) => [x.id, x]));
    const yardTracks = (y: El | undefined) =>
      new Set(Array.isArray(y?.tracks) ? (y.tracks as unknown[]).filter((t) => prot.has(t as number)) : []);
    for (const id of new Set([...yardsBefore.keys(), ...yardsAfter.keys()])) {
      const a = yardTracks(yardsBefore.get(id));
      const b = yardTracks(yardsAfter.get(id));
      if (a.size !== b.size || [...a].some((t) => !b.has(t)))
        touched.push(`yard ${id} takes protected tracks in or out`);
    }
    if (touched.length)
      out.push(
        `the project protects tracks ${g.protectedTracks.join(", ")} from agents' changes, and this change touches them: ` +
          listed(touched) +
          ". Leave those tracks, their switches and signals as they are, or ask the project's Owner to change the protected tracks in Project preferences",
      );
  }
  if (g.maxSwitchMoveM !== null) {
    const moved: string[] = [];
    for (const [id, b] of switchesAfter) {
      const a = switchesBefore.get(id);
      if (!a) continue;
      const m = switchMoveM(a, b);
      if (m !== null) {
        if (m > g.maxSwitchMoveM) moved.push(`switch ${id} by ${Math.round(m)} m`);
      }
      // Onto a track the railway had before, with no pin to tell how far: refused, as it may be any distance. Onto
      // a track new in this save (its track split or redrawn), the switch most likely stayed where it was.
      else if (tracksBefore.has(b.track as number))
        moved.push(
          `switch ${id} from track ${String(a.track)} to track ${String(b.track)} (how far cannot be told)`,
        );
    }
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
