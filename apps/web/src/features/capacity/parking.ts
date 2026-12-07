/**
 * Where the street line vehicles park on the map: the slot the depot step gives each vehicle across all the
 * project's depots (features/depots/fleetHomes.ts), so the system test's replay, the vehicles as planned and the
 * Vehicles and depots map layer start and end each vehicle's day in the same slot.
 */
import { fleetInput } from "../depots/fleetHomes";
import type { DepotEngine, SavedDepot } from "../depots/types";
import type { FleetDoc } from "../fleet/model";
import type { SavedStreetLine } from "../street-lines/saved";
import type { PreferencesDoc } from "../../workspace/preferences";
import type { Parking } from "./systemReplay";

/**
 * Purpose: each street line vehicle's depot slot.
 * Inputs: the project's depots, street lines and Fleet, the project values, the depot layout engine (on the
 * server, or in the page).
 * Output: the slot of a line's vehicle (the line's index among the project's street lines, the vehicle's number
 * from 0, as the replay counts them), or null when it has no slot (no laid-out depot, or no room).
 */
export async function depotParking(
  depots: readonly SavedDepot[],
  lines: readonly SavedStreetLine[],
  fleet: FleetDoc | null,
  prefs: PreferencesDoc["values"] | undefined,
  engine: Pick<DepotEngine, "assignFleet">,
): Promise<(line: number, vehicle: number) => Parking | null> {
  const slots = new Map<string, Parking>();
  const at = new Map<string, Parking>();
  for (const d of depots)
    for (const lane of d.layout?.lanes ?? [])
      for (const s of lane.slots) at.set(`${d.id}|${s.id}`, { at: s.center, heading: s.heading_deg });
  const homes = await engine.assignFleet(fleetInput(depots, lines, fleet, prefs));
  for (const s of homes.slots) {
    const p = at.get(`${s.depot}|${s.slot}`);
    if (p) slots.set(`${s.line}|${s.vehicle}`, p);
  }
  // The step numbers a line's vehicles from 1.
  return (line, vehicle) => slots.get(`street:${line}|${vehicle + 1}`) ?? null;
}
