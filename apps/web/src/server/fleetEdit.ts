/**
 * Project preferences → Vehicles, the fleet, for an agent: read the vehicles the project can use (the catalogue's
 * street vehicles and trains, with its own) and its fleet (each vehicle with its fleet number, home depot, year
 * and status), add fleet vehicles numbered on from a first number, change or remove them, and remove an own
 * vehicle type, with the page's own functions (`features/fleet/model.ts`).
 */
import {
  duplicateNumbers,
  type FleetDoc,
  fleetFrom,
  MAX_UNITS,
  UNIT_STATUSES,
  type UnitStatus,
  withNewUnits,
  withoutOwnVehicle,
  withoutUnits,
  withUnit,
} from "../features/fleet/model";
import { railVehicles, streetVehicles } from "../features/fleet/registry";

export type FleetAsk =
  | { action: "read"; catalogue?: boolean }
  | {
      action: "add_units";
      vehicle: string;
      count: number;
      first_number: string;
      depot?: string | null;
      year?: number | null;
      status?: UnitStatus;
    }
  | {
      action: "change_units";
      units: string[];
      number?: string;
      depot?: string | null;
      year?: number | null;
      status?: UnitStatus;
    }
  | { action: "remove_units"; units: string[] }
  | { action: "remove_own_vehicle"; vehicle: string };

export interface FleetDone {
  doc: FleetDoc | null;
  fleet: {
    units: FleetDoc["units"];
    by_vehicle: { vehicle: string; name: string; count: number; active: number }[];
    duplicate_numbers: string[];
  };
  own_vehicles: { id: string; name: string; mode: string }[];
  catalogue?: { id: string; name: string; mode: string }[];
  added?: number;
}

/** Purpose: the vehicles the project can use, by id, with their names and modes. */
function knownVehicles(doc: FleetDoc): Map<string, { name: string; mode: string }> {
  const out = new Map<string, { name: string; mode: string }>();
  for (const v of streetVehicles()) out.set(v.id, { name: v.name, mode: String(v.mode) });
  for (const v of railVehicles()) out.set(v.id, { name: v.name, mode: String(v.mode) });
  for (const v of doc.vehicles) out.set(v.id, { name: v.name, mode: v.mode });
  return out;
}

function summary(
  doc: FleetDoc,
  known: Map<string, { name: string; mode: string }>,
  catalogue: boolean,
): Omit<FleetDone, "doc"> {
  const counts = new Map<string, { count: number; active: number }>();
  for (const u of doc.units) {
    const c = counts.get(u.vehicle) ?? { count: 0, active: 0 };
    c.count++;
    if (u.status === "active") c.active++;
    counts.set(u.vehicle, c);
  }
  return {
    fleet: {
      units: doc.units,
      by_vehicle: [...counts].map(([vehicle, c]) => ({
        vehicle,
        name: known.get(vehicle)?.name ?? vehicle,
        ...c,
      })),
      duplicate_numbers: [...duplicateNumbers(doc)],
    },
    own_vehicles: doc.vehicles.map((v) => ({ id: v.id, name: v.name, mode: v.mode })),
    ...(catalogue ? { catalogue: [...known].map(([id, v]) => ({ id, name: v.name, mode: v.mode })) } : {}),
  };
}

/**
 * Purpose: carry out an agent's fleet step. Inputs: the saved fleet, the depot ids the project has, the ask.
 * Output: the fleet to save (null for a read) and the fleet as it is now. Throws with a message for the agent.
 */
export function fleetChange(saved: unknown, depotIds: readonly string[], ask: FleetAsk): FleetDone {
  let doc = fleetFrom(saved ?? { vehicles: [], units: [] });
  const known = knownVehicles(doc);
  if (ask.action === "read") return { doc: null, ...summary(doc, known, !!ask.catalogue) };
  const checkDepot = (d: string | null | undefined) => {
    if (d && !depotIds.includes(d))
      throw new Error(`no depot ${d}; the project's depots: ${depotIds.join(", ") || "none"} (read_depots)`);
  };
  const checkYear = (y: number | null | undefined) => {
    if (y != null && !(Number.isInteger(y) && y >= 1850 && y <= 2200))
      throw new Error("year is a whole year");
  };
  const checkStatus = (s: string | undefined) => {
    if (s !== undefined && !(UNIT_STATUSES as readonly string[]).includes(s))
      throw new Error(`status is one of ${UNIT_STATUSES.join(", ")}`);
  };
  // Each key names one vehicle: its id, or a fleet number no other vehicle has. A number several vehicles share
  // is refused with their ids (removing by it removed all of them, code review 21 Dec, D6).
  const findUnits = (keys: readonly string[]) => {
    const missing: string[] = [];
    const shared: string[] = [];
    const out = new Set<string>();
    for (const key of keys) {
      const byId = doc.units.find((u) => u.id === key);
      if (byId) {
        out.add(byId.id);
        continue;
      }
      const byNumber = doc.units.filter((u) => u.number === key);
      if (!byNumber.length) missing.push(key);
      else if (byNumber.length > 1) shared.push(`${key} (ids ${byNumber.map((u) => u.id).join(", ")})`);
      else out.add(byNumber[0]!.id);
    }
    if (missing.length) throw new Error(`no fleet vehicle ${missing.join(", ")}; give ids or fleet numbers`);
    if (shared.length)
      throw new Error(
        `more than one fleet vehicle has the number ${shared.join("; ")}; give the id of the one meant`,
      );
    return [...out];
  };
  let added: number | undefined;
  if (ask.action === "add_units") {
    if (!known.has(ask.vehicle))
      throw new Error(`no vehicle ${ask.vehicle}; read_fleet with catalogue lists the vehicles`);
    if (!(Number.isInteger(ask.count) && ask.count >= 1)) throw new Error("count is a whole number from 1");
    if (doc.units.length + ask.count > MAX_UNITS)
      throw new Error(`a fleet has at most ${MAX_UNITS} vehicles`);
    if (!ask.first_number.trim()) throw new Error("first_number is the first fleet number, such as 101");
    checkDepot(ask.depot);
    checkYear(ask.year);
    checkStatus(ask.status);
    const before = doc.units.length;
    doc = withNewUnits(doc, {
      vehicle: ask.vehicle,
      count: ask.count,
      first: ask.first_number,
      depot: ask.depot ?? null,
      year: ask.year ?? null,
      status: ask.status ?? "active",
    });
    added = doc.units.length - before;
  } else if (ask.action === "change_units") {
    const ids = findUnits(ask.units);
    if (ask.number !== undefined && ids.length !== 1)
      throw new Error("a fleet number is changed one vehicle at a time");
    checkDepot(ask.depot);
    checkYear(ask.year);
    checkStatus(ask.status);
    const change = {
      ...(ask.number !== undefined ? { number: ask.number.trim().slice(0, 40) } : {}),
      ...(ask.depot !== undefined ? { depot: ask.depot } : {}),
      ...(ask.year !== undefined ? { year: ask.year } : {}),
      ...(ask.status !== undefined ? { status: ask.status } : {}),
    };
    if (!Object.keys(change).length) throw new Error("nothing to change");
    for (const id of ids) doc = withUnit(doc, id, change);
  } else if (ask.action === "remove_units") {
    doc = withoutUnits(doc, findUnits(ask.units));
  } else {
    if (!doc.vehicles.some((v) => v.id === ask.vehicle))
      throw new Error(
        `no own vehicle ${ask.vehicle}; the project's own: ${doc.vehicles.map((v) => v.id).join(", ") || "none"}`,
      );
    doc = withoutOwnVehicle(doc, ask.vehicle);
  }
  return { doc, ...summary(doc, knownVehicles(doc), false), ...(added !== undefined ? { added } : {}) };
}
