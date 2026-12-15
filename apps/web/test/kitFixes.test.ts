import { describe, expect, it, vi } from "vitest";
import { spanIssueFixes, waterIssueFixes, zoneIssueFixes } from "../src/kits/kitFixes";
import type { Issue, SpanView } from "../src/kits/types";

const issue = (code: string, args: Record<string, string> = {}, at: Partial<Issue> = {}): Issue => ({
  level: "error",
  code,
  message: code,
  msg: { key: `kits.${code}`, args },
  ...at,
});
const tx = { addTower: "Add tower", selectStation: "Select station" };
const view = {
  stations: [
    { kind: "terminal", boarding: true, at_m: 0, deflection_deg: 0 },
    { kind: "terminal", boarding: true, at_m: 1000, deflection_deg: 0 },
  ],
  sections: [
    {
      length_m: 1000,
      towers: [{ at_m: 200, lonlat: [0, 0], height_m: 20, auto: true }],
      spans_m: [200, 800],
      min_clearance_m: 3,
      manual: false,
    },
  ],
  profile: [
    { at_m: 100, ground_m: 0, obstacle_m: 0, rope_m: 30, cabin_m: 25 },
    { at_m: 600, ground_m: 10, obstacle_m: 5, rope_m: 22, cabin_m: 17 },
    { at_m: 900, ground_m: 0, obstacle_m: 0, rope_m: 30, cabin_m: 25 },
  ],
} as unknown as SpanView;

describe("cable car check fixes", () => {
  it("adds a tower in the middle of the long span, keeping the others", () => {
    const a = { setTowers: vi.fn(), selectStation: vi.fn() };
    const [fix] = spanIssueFixes(issue("span.too_long", { span: "2" }, { section: 0 }), view, 25, a, tx);
    expect(fix!.label).toBe("Add tower");
    fix!.run();
    expect(a.setTowers).toHaveBeenCalledWith(0, [
      { at_m: 200, height_m: 20 },
      { at_m: 600, height_m: 25 },
    ]);
  });

  it("adds a tower where the cabin is nearest the ground", () => {
    const a = { setTowers: vi.fn(), selectStation: vi.fn() };
    spanIssueFixes(issue("clearance.min", {}, { section: 0 }), view, 25, a, tx)[0]!.run();
    expect(a.setTowers.mock.calls[0]![1]).toContainEqual({ at_m: 600, height_m: 25 });
  });

  it("picks the station that turns too much", () => {
    const a = { setTowers: vi.fn(), selectStation: vi.fn() };
    spanIssueFixes(issue("station.angle", {}, { station: 1 }), view, 25, a, tx)[0]!.run();
    expect(a.selectStation).toHaveBeenCalledWith(1);
    expect(spanIssueFixes(issue("capacity.ceiling"), view, 25, a, tx)).toEqual([]);
  });
});

describe("ferry and zone check fixes", () => {
  it("removes the call at a removed pier, and the repeated call", () => {
    const keep = vi.fn();
    const calls = [{ pier: 0 }, { pier: 5 }, { pier: 1 }, { pier: 1 }];
    waterIssueFixes(issue("call.unknown_pier"), 2, calls, keep, { removeCall: "Remove call" })[0]!.run();
    const k1 = keep.mock.calls[0]![0] as (i: number) => boolean;
    expect([0, 1, 2, 3].filter(k1)).toEqual([0, 2, 3]);
    // Leg 1 runs between the known calls 2 and 3.
    waterIssueFixes(issue("leg.same_pier", {}, { section: 1 }), 2, calls, keep, {
      removeCall: "Remove call",
    })[0]!.run();
    const k2 = keep.mock.calls[1]![0] as (i: number) => boolean;
    expect([0, 1, 2, 3].filter(k2)).toEqual([0, 1, 2]);
  });

  it("sets the fleet to the vehicles needed", () => {
    const set = vi.fn();
    const [fix] = zoneIssueFixes(issue("zone.fleet_short", { needed: "7" }), set, {
      setFleet: (n) => `Set fleet to ${n}`,
    });
    expect(fix!.label).toBe("Set fleet to 7");
    fix!.run();
    expect(set).toHaveBeenCalledWith(7);
    expect(zoneIssueFixes(issue("zone.wait", {}), set, { setFleet: String })).toEqual([]);
  });
});
