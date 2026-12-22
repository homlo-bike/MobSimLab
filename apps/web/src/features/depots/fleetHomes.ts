/**
 * A home depot and slot for every street vehicle of the project (Homlo, depot assignment): what the depot step
 * (`crates/depot-layout` `fleet`, WebAssembly `assign_fleet`) is given, and readers of its answer.
 *
 * Which vehicles count: the project's Fleet when it has vehicles of a line's type, else the timetable's vehicles
 * with spares (`lineFleet`). A line takes Fleet vehicles without a home depot first, then those with one; the
 * Fleet vehicles no line needs are spares: those with a home depot stay there, the others get the depot nearest
 * the lines of their type. A line the planner put in a depot stays there; an "Auto" line keeps its depot while
 * it passes every check and has room.
 */
import type { MessageKey } from "../../i18n/messages";
import type { PreferencesDoc } from "../../workspace/preferences";
import type { FleetDoc } from "../fleet/model";
import { isStreetMode } from "../fleet/model";
import type { SavedStreetLine } from "../street-lines/saved";
import { vehicleById } from "../street-lines/service";
import type { LonLat } from "../street-lines/types";
import { depotGates, lineFleet, lineVehicle } from "./model";
import type { Assignment, Layout, SavedDepot, VehicleSpec } from "./types";

/** A depot as the step sees it (Rust `FleetDepot`). */
export interface FleetDepot {
  id: string;
  modes: string[];
  exits: LonLat[];
  layout: Layout | null;
}

/** Vehicles of one type that belong together (Rust `VehicleGroup`). */
export interface VehicleGroup {
  /** `street:<index>` for a line's vehicles, `spare:<vehicle>[@<depot>]` for Fleet spares. */
  id: string;
  name: string;
  mode: string;
  vehicle: string;
  count: number;
  charging: boolean;
  ends: LonLat[];
  current: string | null;
  fixed: boolean;
  /** The dead run on the streets from depots, m, by depot id (the line's `deadRuns` that still hold). */
  dead_runs?: Record<string, number>;
}

export interface FleetInput {
  depots: FleetDepot[];
  vehicles: VehicleSpec[];
  groups: VehicleGroup[];
}

/** The check layer that stopped a vehicle from getting a home (Rust `Layer`). */
export type Layer = "no_depot" | "mode" | "size" | "reach" | "energy" | "capacity";

export interface Part {
  depot: string;
  /** First vehicle number, from 1. */
  first: number;
  count: number;
  /** The dead run from the depot to the group's nearest terminal, m: on the streets, or estimated (Rust `fleet`). */
  dead_run_m: number;
}

export interface GroupHome {
  group: string;
  parts: Part[];
  unplaced: number;
  layer: Layer | null;
  moved: boolean;
  fixed_fails: Layer | null;
  /** Where most of the group went, else the depot it keeps or the nearest that passes; null: none passes. */
  depot: string | null;
}

export interface FleetHomes {
  groups: GroupHome[];
  /** A slot for every vehicle placed in a laid-out depot (`line` is the group id, `vehicle` from 1). */
  slots: (Assignment & { depot: string })[];
  depots: { depot: string; vehicles: number; slots: number | null }[];
}

/** The step as the app calls it (on the server, or in the page). */
export type AssignFleet = (input: FleetInput) => FleetHomes | Promise<FleetHomes>;

/** Purpose: a street line's terminals: its first and last end stop, else its first and last point. */
export function lineEnds(line: Pick<SavedStreetLine, "view">): LonLat[] {
  const pts = line.view?.points ?? [];
  const ends = pts.filter((p) => p.kind === "end_stop");
  const pick = ends.length ? ends : pts;
  if (!pick.length) return [];
  const a = pick[0]!.lonlat;
  const b = pick[pick.length - 1]!.lonlat;
  return a[0] === b[0] && a[1] === b[1] ? [a] : [a, b];
}

/** Purpose: whether a line takes part: it uses a shared depot (chosen or Auto), not a depot point of its own. */
function inStep(line: SavedStreetLine): boolean {
  return !line.depot && (!!line.depotId || !!line.depotAuto);
}

/**
 * Purpose: a line's dead runs on the streets that still hold: from depots of the project whose exit gates are
 * where they were when the street line tool routed them.
 * Output: `{ dead_runs }` by depot id, or nothing when none holds.
 */
export function streetDeadRuns(
  line: Pick<SavedStreetLine, "deadRuns">,
  depots: readonly SavedDepot[],
): { dead_runs?: Record<string, number> } {
  const out: Record<string, number> = {};
  for (const r of line.deadRuns ?? []) {
    const d = depots.find((x) => x.id === r.depot);
    if (d && JSON.stringify(depotGates(d).exits) === JSON.stringify(r.exits)) out[r.depot] = r.m;
  }
  return Object.keys(out).length ? { dead_runs: out } : {};
}

/**
 * Purpose: what the depot step is given for the project.
 * Inputs: the depots, the street lines, the Fleet (or null), the project values.
 * Output: the depots, vehicle types and groups (see the module documentation).
 */
export function fleetInput(
  depots: readonly SavedDepot[],
  lines: readonly SavedStreetLine[],
  fleet: FleetDoc | null,
  prefs: PreferencesDoc["values"] | undefined,
): FleetInput {
  const vehicles = new Map<string, VehicleSpec>();
  const groups: VehicleGroup[] = [];
  // Fleet vehicles of each street type: those without a home depot first.
  const units = new Map<string, { depot: string | null }[]>();
  for (const u of fleet?.units ?? []) {
    if (u.status === "retired") continue;
    const list = units.get(u.vehicle) ?? [];
    list.push({ depot: u.depot && depots.some((d) => d.id === u.depot) ? u.depot : null });
    units.set(u.vehicle, list);
  }
  for (const list of units.values())
    list.sort((a, b) => (a.depot === null ? 0 : 1) - (b.depot === null ? 0 : 1));
  const used = new Map<string, number>();
  const linesOfType = new Map<string, number[]>();
  lines.forEach((line, index) => {
    if (!inStep(line)) return;
    const { battery, ...spec } = lineVehicle(line);
    const name = line.name || `Street line ${index + 1}`;
    if (!spec.name) spec.name = name;
    if (!vehicles.has(spec.key)) vehicles.set(spec.key, spec);
    let count = lineFleet(line, prefs);
    const own = units.get(spec.key);
    if (own) {
      const from = used.get(spec.key) ?? 0;
      count = Math.max(0, Math.min(count, own.length - from));
      used.set(spec.key, from + count);
    }
    linesOfType.set(spec.key, [...(linesOfType.get(spec.key) ?? []), index]);
    groups.push({
      id: `street:${index}`,
      name,
      mode: line.profile.mode,
      vehicle: spec.key,
      count,
      charging: battery,
      ends: lineEnds(line),
      current: line.depotId ?? null,
      fixed: !!line.depotId && !line.depotAuto,
      ...streetDeadRuns(line, depots),
    });
  });
  // Spares: the Fleet vehicles no line needs.
  for (const [key, list] of units) {
    const c = vehicleById(key);
    if (!c || !isStreetMode(c.mode)) continue;
    const rest = list.slice(used.get(key) ?? 0);
    if (!rest.length) continue;
    if (!vehicles.has(key)) {
      const spec: VehicleSpec & { battery?: boolean } = lineVehicle({
        profile: { mode: c.mode, length_m: c.length_m } as SavedStreetLine["profile"],
        vehicle: key,
      });
      delete spec.battery;
      vehicles.set(key, spec);
    }
    const of = linesOfType.get(key) ?? [];
    const ends = of.flatMap((i) => lineEnds(lines[i]!));
    const byDepot = new Map<string | null, number>();
    for (const u of rest) byDepot.set(u.depot, (byDepot.get(u.depot) ?? 0) + 1);
    for (const [depot, count] of byDepot)
      groups.push({
        id: depot ? `spare:${key}@${depot}` : `spare:${key}`,
        name: c.name,
        mode: c.mode,
        vehicle: key,
        count,
        charging: c.energy === "battery",
        ends,
        current: depot ?? (of.length ? (lines[of[0]!]!.depotId ?? null) : null),
        fixed: depot !== null,
      });
  }
  return {
    depots: depots.map((d) => ({
      id: d.id,
      modes: [...d.modes],
      exits: depotGates(d).exits,
      layout: d.layout,
    })),
    vehicles: [...vehicles.values()],
    groups,
  };
}

/**
 * Purpose: the depot the step gives a line now (where most of its vehicles go; for a line without vehicles yet,
 * the depot it would go to), for the street line tool's "Auto" choice.
 * Inputs: the step's answer and the line's index. Output: the depot id, or null when no depot passes.
 */
export function lineDepot(homes: FleetHomes, index: number): string | null {
  return homes.groups.find((g) => g.group === `street:${index}`)?.depot ?? null;
}

/**
 * Purpose: the depot step's "Auto" choice for a line being edited, with every other line and the Fleet as saved.
 * Inputs: the line as drawn now and its index, the project's lines, depots, Fleet and values, and the step.
 * Output: the depot id, or null.
 */
export async function pickLineDepot(
  line: SavedStreetLine,
  index: number,
  lines: readonly SavedStreetLine[],
  depots: readonly SavedDepot[],
  fleet: FleetDoc | null,
  prefs: PreferencesDoc["values"] | undefined,
  assign: AssignFleet,
): Promise<string | null> {
  const all = [...lines];
  all[index] = line;
  return lineDepot(await assign(fleetInput(depots, all, fleet, prefs)), index);
}

/** One vehicle as the map layer shows it. */
export interface VehicleHome {
  /** Group id and vehicle number from 1. */
  group: string;
  vehicle: number;
  /** Name of the line or vehicle type. */
  name: string;
  /** The depot, or null when no depot takes it. */
  depot: string | null;
  /** Where it stands: its slot, else the depot's middle or exit, else (no home) its line's terminal. */
  at: LonLat;
  heading: number;
  /** The layer that stopped it (no home, or a fixed depot that fails a check). */
  problem: Layer | null;
}

/** Purpose: the middle of a depot (its outline's corners averaged), else its first gate. */
function depotMiddle(d: SavedDepot): LonLat | null {
  if (d.boundary.length)
    return [
      d.boundary.reduce((a, p) => a + p[0], 0) / d.boundary.length,
      d.boundary.reduce((a, p) => a + p[1], 0) / d.boundary.length,
    ];
  return d.gates[0]?.lonlat ?? null;
}

/**
 * Purpose: every vehicle of the step's answer where it stands, so each can be found on the map.
 * Inputs: the input given to the step, its answer, and the depots. Output: one entry per vehicle.
 */
export function vehicleHomes(
  input: FleetInput,
  homes: FleetHomes,
  depots: readonly SavedDepot[],
): VehicleHome[] {
  const slotAt = new Map<string, { at: LonLat; heading: number }>();
  for (const d of depots)
    for (const lane of d.layout?.lanes ?? [])
      for (const s of lane.slots) slotAt.set(`${d.id}|${s.id}`, { at: s.center, heading: s.heading_deg });
  const bySlot = new Map(homes.slots.map((s) => [`${s.line}|${s.vehicle}`, s]));
  const out: VehicleHome[] = [];
  input.groups.forEach((g, k) => {
    const h = homes.groups[k];
    if (!h) return;
    for (const p of h.parts) {
      const d = depots.find((x) => x.id === p.depot);
      for (let v = p.first; v < p.first + p.count; v++) {
        const s = bySlot.get(`${g.id}|${v}`);
        const place = (s && slotAt.get(`${s.depot}|${s.slot}`)) ?? null;
        const at = place?.at ?? (d ? depotMiddle(d) : null) ?? g.ends[0];
        if (!at) continue;
        out.push({
          group: g.id,
          vehicle: v,
          name: g.name,
          depot: p.depot,
          at,
          heading: place?.heading ?? 0,
          problem: h.fixed_fails,
        });
      }
    }
    const placed = g.count - h.unplaced;
    const fallback = g.ends[0] ?? depots.map(depotMiddle).find((p) => p !== null) ?? null;
    for (let v = placed + 1; v <= g.count; v++) {
      const at = fallback;
      if (!at) continue;
      out.push({ group: g.id, vehicle: v, name: g.name, depot: null, at, heading: 0, problem: h.layer });
    }
  });
  return out;
}

/** One Vehicle homes check: a line whose vehicles have no home, a chosen depot that fails, or a split line. */
export interface HomeCheck {
  /** The vehicle group (`street:<index>` or a spare group). */
  group: string;
  /** The line's (or spare group's) name. */
  name: string;
  severity: "warning" | "info";
  kind: "noHome" | "fixedFails" | "split";
  /** Vehicles without a home (noHome), or depots the line is split over (split). */
  count: number;
  /** The check that stopped it (noHome, fixedFails). */
  layer: Layer | null;
}

/**
 * Purpose: the Vehicle homes checks of the step's answer, as the Checks panel lists them (FleetLayer) and as agents
 * get them (check_design_rules): for each group, its vehicles without a home, a fixed depot that fails a check,
 * and a split over depots. Inputs: the step's input and answer. Output: the checks, in the groups' order.
 */
export function homeChecks(input: FleetInput, homes: FleetHomes): HomeCheck[] {
  const out: HomeCheck[] = [];
  input.groups.forEach((g, k) => {
    const h = homes.groups[k];
    if (!h) return;
    const base = { group: g.id, name: g.name };
    if (h.unplaced > 0 && h.layer)
      out.push({ ...base, severity: "warning", kind: "noHome", count: h.unplaced, layer: h.layer });
    if (h.fixed_fails)
      out.push({ ...base, severity: "warning", kind: "fixedFails", count: 0, layer: h.fixed_fails });
    if (h.parts.length > 1)
      out.push({ ...base, severity: "info", kind: "split", count: h.parts.length, layer: null });
  });
  return out;
}

/** Message keys of the check layers, as the reason a vehicle has no home. */
export const LAYER_TEXT: Record<Layer, MessageKey> = {
  no_depot: "fleetHomes.layer.no_depot",
  mode: "fleetHomes.layer.mode",
  size: "fleetHomes.layer.size",
  reach: "fleetHomes.layer.reach",
  energy: "fleetHomes.layer.energy",
  capacity: "fleetHomes.layer.capacity",
};

/** Purpose: a Vehicle homes check as the Checks panel words it (and agents get it). */
export function homeCheckText(
  c: HomeCheck,
  t: (key: MessageKey, vars?: Record<string, string | number>) => string,
) {
  if (c.kind === "split") return t("fleetHomes.split", { name: c.name, count: c.count });
  const reason = c.layer ? t(LAYER_TEXT[c.layer]) : "";
  return c.kind === "noHome"
    ? t("fleetHomes.noHome", { name: c.name, count: c.count, reason })
    : t("fleetHomes.fixedFails", { name: c.name, reason });
}
