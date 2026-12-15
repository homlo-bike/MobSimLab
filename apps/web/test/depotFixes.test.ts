import { describe, expect, it, vi } from "vitest";
import { depotIssueFixes, type DepotFixActions } from "../src/features/depots/depotFixes";
import { newDepot } from "../src/features/depots/model";
import type { Issue, Lane, Report, SavedDepot, Zone } from "../src/features/depots/types";

const tx = {
  drawOutline: "Draw the outline",
  addEntrance: "Add: Entrance",
  addExit: "Add: Exit",
  drawZone: "Draw a zone",
  autoLayout: "Auto layout",
  relayout: "Lay out again",
  selectLane: "Select lane",
  removeLane: "Remove lane",
  straightLanes: "Use straight lanes",
  addChargers: (n: number) => (n === 1 ? `Add ${n} charger` : `Add ${n} chargers`),
};
const actions = (): DepotFixActions => ({
  drawOutline: vi.fn(),
  addGate: vi.fn(),
  drawZone: vi.fn(),
  autoLayout: vi.fn(),
  selectLane: vi.fn(),
  removeLane: vi.fn(),
  straightLanes: vi.fn(),
  addChargers: vi.fn(),
});
const issue = (key: string, subject: string | null = null): Issue => ({
  severity: "error",
  subject,
  message: key,
  msg: { key, args: {} },
});
const zone = (angle: Zone["angle_deg"]): Zone => ({
  id: "z1",
  kind: "parking",
  ring: [],
  angle_deg: angle,
  vehicles_per_lane: null,
  vehicle: null,
  aisle_width_m: null,
  heading_deg: null,
});
const depot = (over: Partial<SavedDepot> = {}): SavedDepot => ({ ...newDepot("D"), ...over });

describe("depot check fixes", () => {
  it("adds the missing gate, outline or zone", () => {
    const a = actions();
    const d = depot();
    const [gate] = depotIssueFixes(issue("depot.no_exit"), d, null, a, tx);
    expect(gate!.label).toBe("Add: Exit");
    gate!.run();
    expect(a.addGate).toHaveBeenCalledWith("exit");
    expect(depotIssueFixes(issue("depot.outline_first"), d, null, a, tx)[0]!.label).toBe("Draw the outline");
    // No slots and no zone to lay out: draw a zone first.
    expect(depotIssueFixes(issue("depot.no_slots"), d, null, a, tx)[0]!.label).toBe("Draw a zone");
    expect(
      depotIssueFixes(issue("depot.no_slots"), depot({ zones: [zone(90)] }), null, a, tx)[0]!.label,
    ).toBe("Auto layout");
  });

  it("picks or removes a lane that cannot be driven", () => {
    const a = actions();
    const lane = { id: "ln1", slots: [] } as unknown as Lane;
    const d = depot({ layout: { lanes: [lane], aisles: [] } });
    const fixes = depotIssueFixes(issue("depot.lane.too_sharp", "ln1"), d, null, a, tx);
    expect(fixes.map((f) => f.label)).toEqual(["Select lane", "Remove lane"]);
    fixes[1]!.run();
    expect(a.removeLane).toHaveBeenCalledWith("ln1");
    expect(depotIssueFixes(issue("depot.no_drive_in", "gone"), d, null, a, tx)).toEqual([]);
  });

  it("uses straight lanes only for an angled zone", () => {
    const a = actions();
    expect(
      depotIssueFixes(issue("depot.cannot_turn", "z1"), depot({ zones: [zone(45)] }), null, a, tx)[0]!.label,
    ).toBe("Use straight lanes");
    expect(
      depotIssueFixes(issue("depot.cannot_turn", "z1"), depot({ zones: [zone(90)] }), null, a, tx),
    ).toEqual([]);
  });

  it("gives chargers to the slots the line's battery vehicles park on", () => {
    const a = actions();
    const report = {
      capacity: {
        assignments: [
          { line: "L1", vehicle: 1, lane: "ln1", slot: "s1", charger: false },
          { line: "L1", vehicle: 2, lane: "ln1", slot: "s2", charger: true },
          { line: "L2", vehicle: 1, lane: "ln2", slot: "s1", charger: false },
        ],
      },
    } as unknown as Report;
    const [fix] = depotIssueFixes(issue("depot.no_charger", "L1"), depot(), report, a, tx);
    expect(fix!.label).toBe("Add 1 charger");
    fix!.run();
    expect(a.addChargers).toHaveBeenCalledWith([{ lane: "ln1", slot: "s1" }]);
  });
});
