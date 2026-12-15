import type { CheckFix } from "../../shell/checks";
import type { GateKind, Issue, Report, SavedDepot } from "./types";

/** A slot of a lane, for giving it a charger. */
export interface SlotRef {
  lane: string;
  slot: string;
}

/** What a depot fix can do in the depot editor. */
export interface DepotFixActions {
  drawOutline: () => void;
  addGate: (kind: GateKind) => void;
  drawZone: () => void;
  /** Runs the auto layout, which replaces the lanes. */
  autoLayout: () => void;
  selectLane: (lane: string) => void;
  removeLane: (lane: string) => void;
  /** Sets the zone to straight (90°) lanes and lays the depot out again. */
  straightLanes: (zone: string) => void;
  addChargers: (slots: SlotRef[]) => void;
}

/** The fixes' button texts, in the user's language. */
export interface DepotFixTexts {
  drawOutline: string;
  addEntrance: string;
  addExit: string;
  drawZone: string;
  autoLayout: string;
  relayout: string;
  selectLane: string;
  removeLane: string;
  straightLanes: string;
  addChargers: (count: number) => string;
}

/**
 * Purpose: the fixes the Checks tab offers under a depot check (D1–D10 of the checks list): draw the outline, add a
 * missing gate, draw a zone, lay the depot out, pick or remove a lane that cannot be driven, use straight lanes
 * where a vehicle cannot turn into angled ones, and give chargers to the slots battery vehicles park on without one.
 * Inputs: the check, the open depot and its latest report. Output: the fixes, none when the check has no fix.
 */
export function depotIssueFixes(
  issue: Issue,
  depot: SavedDepot,
  report: Report | null,
  a: DepotFixActions,
  tx: DepotFixTexts,
): CheckFix[] {
  const key = issue.msg?.key ?? "";
  const lane = issue.subject ? depot.layout?.lanes.find((l) => l.id === issue.subject) : undefined;
  const slotZones = depot.zones.some((z) => z.kind !== "circulation");
  if (key === "depot.outline_first") return [{ label: tx.drawOutline, run: a.drawOutline }];
  if (key === "depot.no_entrance") return [{ label: tx.addEntrance, run: () => a.addGate("entrance") }];
  if (key === "depot.no_exit") return [{ label: tx.addExit, run: () => a.addGate("exit") }];
  if (key === "depot.draw_zone") return [{ label: tx.drawZone, run: a.drawZone }];
  if (key === "depot.no_slots")
    return slotZones
      ? [{ label: tx.autoLayout, run: a.autoLayout }]
      : [{ label: tx.drawZone, run: a.drawZone }];
  if ((key.startsWith("depot.lane.") || key.startsWith("depot.no_drive_")) && lane)
    return [
      { label: tx.selectLane, run: () => a.selectLane(lane.id) },
      { label: tx.removeLane, run: () => a.removeLane(lane.id) },
    ];
  if (key === "depot.cannot_turn") {
    const zone = depot.zones.find((z) => z.id === issue.subject);
    return zone && zone.angle_deg !== 90
      ? [{ label: tx.straightLanes, run: () => a.straightLanes(zone.id) }]
      : [];
  }
  if (key === "depot.no_slot_fits" && slotZones)
    return [{ label: depot.layout ? tx.relayout : tx.autoLayout, run: a.autoLayout }];
  if (key === "depot.no_charger" && report) {
    const slots = report.capacity.assignments
      .filter((s) => s.line === issue.subject && !s.charger)
      .map((s) => ({ lane: s.lane, slot: s.slot }));
    return slots.length ? [{ label: tx.addChargers(slots.length), run: () => a.addChargers(slots) }] : [];
  }
  return [];
}
