import { describe, expect, it } from "vitest";
import { simulationSettings } from "../src/simulation/sim-lab";

const base = {
  scope: { kind: "full" },
  checks: { max_capacity: true, ridership: true, street_peaks: true, conflicts: true },
  periods: [{ id: "am", from_s: 25200, to_s: 32400 }],
  street_peaks: [],
};

const ferry = {
  id: "ferry",
  name: "F1",
  color: "#0e7490",
  headway_s: 1800,
  layover_s: 600,
  turn_s: 300,
  stops: [
    { name: "Beirut", pier: 0 },
    { name: "Jounieh", pier: 1 },
  ],
  piers: [
    { name: "Beirut", berths: 2 },
    { name: "Jounieh", berths: 1 },
  ],
  directions: [
    [
      { stop: 0, run_s: 0, dwell_s: 0 },
      { stop: 1, run_s: 1500, dwell_s: 0 },
    ],
    [
      { stop: 1, run_s: 0, dwell_s: 0 },
      { stop: 0, run_s: 1500, dwell_s: 0 },
    ],
  ],
};

describe("simulation settings", () => {
  it("take ferry lines, or none", () => {
    expect(simulationSettings.safeParse(base).success).toBe(true);
    expect(simulationSettings.safeParse({ ...base, ferries: [ferry] }).success).toBe(true);
  });

  it("refuse a ferry line whose stops name a pier it does not have", () => {
    const bad = { ...ferry, stops: [ferry.stops[0], { name: "Byblos", pier: 2 }] };
    expect(simulationSettings.safeParse({ ...base, ferries: [bad] }).success).toBe(false);
  });

  it("refuse a ferry line with one direction or a pier without a berth", () => {
    const oneWay = { ...ferry, directions: [ferry.directions[0]] };
    expect(simulationSettings.safeParse({ ...base, ferries: [oneWay] }).success).toBe(false);
    const noBerth = { ...ferry, piers: [{ name: "Beirut", berths: 0 }, ferry.piers[1]] };
    expect(simulationSettings.safeParse({ ...base, ferries: [noBerth] }).success).toBe(false);
  });
});
