import { describe, expect, it } from "vitest";
import { runNeedsCalculation } from "../src/workspace/useCalculatedResults";

describe("Sim Lab's Run and the tabs' results", () => {
  const base = { ready: true, pending: false, stale: false, busy: false };
  it("starts nothing while the results are current", () => {
    expect(runNeedsCalculation(base)).toBe(false);
  });
  it("calculates when they are out of date or were never worked out", () => {
    expect(runNeedsCalculation({ ...base, stale: true })).toBe(true);
    expect(runNeedsCalculation({ ...base, pending: true })).toBe(true);
  });
  it("starts nothing while a calculation runs, or before the kept results were read", () => {
    expect(runNeedsCalculation({ ...base, stale: true, busy: true })).toBe(false);
    expect(runNeedsCalculation({ ...base, stale: true, ready: false })).toBe(false);
  });
});
