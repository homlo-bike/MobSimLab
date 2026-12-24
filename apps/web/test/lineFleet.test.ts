/**
 * Mixed fleets on rail service lines: the types a line runs with their numbers of trains, how the trains are given
 * out, and the train lengths the platforms are checked against.
 */
import { describe, expect, it } from "vitest";
import {
  engineTrains,
  isMixedFleet,
  lineFleet,
  splitTrains,
  weightedMean,
} from "../src/features/railways/lineFleet";
import { fleetCounts, fleetTrains, longestTrainM, trainsFor } from "../src/features/railways/serviceLines";
import type { ServiceLine } from "../src/features/railways/types";

const [a, b] = [...trainsFor("tram")].sort((x, y) => x.length_m - y.length_m);

const line = (
  others?: ServiceLine["other_vehicles"],
): Pick<ServiceLine, "vehicle" | "units" | "other_vehicles"> => ({
  vehicle: a!.id,
  units: 1,
  ...(others ? { other_vehicles: others } : {}),
});

describe("lineFleet", () => {
  it("gives a line of one type that type alone, as the main type", () => {
    expect(lineFleet(line())).toEqual([{ vehicle: a!.id, units: 1, trains: null }]);
    expect(isMixedFleet(line([]))).toBe(false);
    expect(isMixedFleet(line([{ vehicle: b!.id, units: 1, trains: 0 }]))).toBe(false);
  });

  it("lists the other types with their numbers after the main one", () => {
    expect(lineFleet(line([{ vehicle: b!.id, units: 2, trains: 3 }]))).toEqual([
      { vehicle: a!.id, units: 1, trains: null },
      { vehicle: b!.id, units: 2, trains: 3 },
    ]);
  });
});

describe("splitTrains", () => {
  const fleet = [{ trains: null }, { trains: 3 }, { trains: 2 }];
  it("gives each other type its number and the main type the rest", () => {
    expect(splitTrains(fleet, 9)).toEqual([4, 3, 2]);
  });
  it("gives the other types what is there, in order, when the line needs fewer trains", () => {
    expect(splitTrains(fleet, 4)).toEqual([0, 3, 1]);
    expect(splitTrains(fleet, 0)).toEqual([0, 0, 0]);
  });
});

describe("the trains of a mixed fleet", () => {
  const l = line([{ vehicle: b!.id, units: 2, trains: 3 }]);

  it("are the longest of the types for the platforms", () => {
    expect(fleetTrains(l)).toHaveLength(2);
    expect(longestTrainM(l)).toBeCloseTo(Math.max(a!.length_m, b!.length_m * 2));
    expect(longestTrainM(line())).toBeCloseTo(a!.length_m);
  });

  it("are counted from the report where it gives them, else given out as the planner does", () => {
    expect(fleetCounts(l, { trains: 10 }).map((f) => f.count)).toEqual([7, 3]);
    const fleet = [
      { vehicle: a!.id, units: 1, asked: null, trains: 8 },
      { vehicle: b!.id, units: 2, asked: 3, trains: 2 },
    ];
    expect(fleetCounts(l, { trains: 10, fleet }).map((f) => f.count)).toEqual([8, 2]);
  });

  it("weigh a value per train by the trains of each type", () => {
    expect(weightedMean([100, 200], [3, 1], (x) => x)).toBeCloseTo(125);
    expect(weightedMean([100, 200], [0, 0], (x) => x)).toBeNull();
  });

  it("in the engine's form: the longest, the slowest and the mean once the trains are known", () => {
    const e = {
      vehicle: { length_m: 30, top_speed_kmh: 70, capacity: 200 },
      units: 1,
      other_vehicles: [{ vehicle: { length_m: 40, top_speed_kmh: 60, capacity: 300 }, units: 1, trains: 1 }],
    };
    const known = engineTrains(e, 4);
    expect(known.longestM).toBe(40);
    expect(known.topKmh).toBe(60);
    expect(known.meanCapacity).toBeCloseTo(225);
    expect(engineTrains(e).meanCapacity).toBe(200);
  });
});
