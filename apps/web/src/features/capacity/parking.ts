/**
 * Where the street line vehicles park on the map: the slot the depot layout gives each vehicle of a line, as the
 * road run parks them (road-sim/scenario.ts `roadDepot`), so the system test's replay and the vehicles as planned
 * start and end each vehicle's day in the same slot.
 */
import { roadDepot } from "../road-sim/scenario";
import type { DepotReports, SavedDepot } from "../depots/types";
import type { SavedStreetLine } from "../street-lines/saved";
import type { PreferencesDoc } from "../../workspace/preferences";
import type { Parking } from "./systemReplay";

/**
 * Purpose: each street line vehicle's depot slot.
 * Inputs: the project's depots and street lines, the project values, the depots' reports from the depot layout
 * engine (road-sim/scenario.ts `analysedDepots`).
 * Output: the slot of a line's vehicle (the line's index among the project's street lines, the vehicle's number
 * from 0), or null when its line has no laid-out depot or the depot has no slot for it.
 */
export function depotParking(
  depots: readonly SavedDepot[],
  lines: readonly SavedStreetLine[],
  prefs: PreferencesDoc["values"] | undefined,
  engine: DepotReports,
): (line: number, vehicle: number) => Parking | null {
  const slots = new Map<string, Parking>();
  for (const depot of depots) {
    if (!(depot.layout?.lanes.length ?? 0) || !lines.some((l) => l.depotId === depot.id)) continue;
    let d: ReturnType<typeof roadDepot>;
    try {
      d = roadDepot(depot, lines, prefs, engine);
    } catch {
      // A depot the engine cannot read: its lines park at their depot point or first stop.
      continue;
    }
    for (const a of d.assignments) {
      const slot = d.lanes.find((l) => l.id === a.lane)?.slots.find((x) => x.id === a.slot);
      if (slot) slots.set(`${a.line}|${a.vehicle}`, { at: slot.center, heading: slot.heading_deg });
    }
  }
  return (line, vehicle) => slots.get(`street:${line}|${vehicle}`) ?? null;
}
