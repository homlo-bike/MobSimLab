import { describe, expect, it } from "vitest";
import { oneWayS, roundTripS } from "../src/features/railways/tripTime";

describe("a rail line's running time from its report", () => {
  it("is the mean of both directions", () => {
    expect(oneWayS({ outbound_s: 5000, return_s: 5200 })).toBe(5100);
    expect(roundTripS({ outbound_s: 5000, return_s: 5200 })).toBe(10200);
  });

  it("is the one direction that runs, not half of it (Syria IC1b ran its return trips only)", () => {
    expect(oneWayS({ outbound_s: null, return_s: 7146 })).toBe(7146);
    expect(oneWayS({ outbound_s: 7146, return_s: null })).toBe(7146);
    expect(roundTripS({ outbound_s: null, return_s: 7146 })).toBe(14292);
  });

  it("is nothing when no trip runs", () => {
    expect(oneWayS({ outbound_s: null, return_s: null })).toBe(0);
    expect(roundTripS({ outbound_s: null, return_s: null })).toBeNull();
  });
});
