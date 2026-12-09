import { describe, expect, it } from "vitest";
import { alongOf, stopRules } from "../src/agents/analysis.service";
import type { ScenarioDoc } from "../src/agents/scenario";
import { projectValues, useChecks, useValues, withValues } from "../src/agents/values";
import DEFAULTS from "../src/agents/defaults.json";

// A straight bus line 3 km east along latitude 50, with stops at 0, 400 and 3000 m.
const k = Math.cos((50 * Math.PI) / 180) * 111_195;
const at = (m: number): [number, number] => [7 + m / k, 50];
const doc: ScenarioDoc = {
  stops: [
    { id: "a", name: "A", lon: at(0)[0], lat: 50 },
    { id: "b", name: "B", lon: at(400)[0], lat: 50 },
    { id: "c", name: "C", lon: at(3000)[0], lat: 50 },
  ],
  lines: [
    {
      id: "L1",
      name: "1",
      mode: "bus",
      stop_ids: ["a", "b", "c"],
      headway_min: { peak: 10, off_peak: 20 },
    },
  ],
  routed: { L1: { directions: [{ coords: [at(0), at(3000)] }] } } as unknown as ScenarioDoc["routed"],
};

describe("stop suggestions scored against the design rules", () => {
  it("measures along the route", () => {
    expect(alongOf([at(0), at(3000)], at(1200))).toBeCloseTo(1200, 0);
  });

  it("gives the gaps either side against the mode's range, and a long gap it splits", () => {
    const [lo, , hi] = DEFAULTS.modes.bus.stop_spacing_m as [number, number, number];
    const r = withValues(() => stopRules(doc, "L1@1700m", at(1700)))!;
    expect(r.gaps_m).toEqual([1300, 1300]);
    expect(r.range_m).toEqual([lo, hi]);
    expect(r.splits_long_gap_m).toBe(2600);
    expect(r.meets_rules).toBe(1300 <= hi);
    expect(withValues(() => stopRules(doc, "nope@0m", at(0)))).toBeNull();
  });

  it("uses the project's own stop spacing range and its rule setting", () => {
    const prefs = {
      values: { "check.stop_spacing_min_m.bus": 200, "check.stop_spacing_max_m.bus": 1000 },
      checks: { stop_spacing: "error" },
    };
    expect(projectValues(prefs).modes.bus.stop_spacing_m).toEqual([200, expect.any(Number), 1000]);
    const r = withValues(() => {
      useValues(projectValues(prefs));
      useChecks(prefs);
      return stopRules(doc, "L1@500m", at(500))!;
    });
    expect(r.range_m).toEqual([200, 1000]);
    // 100 m to B is short (a recommendation); 2500 m to C is over twice the longest (a warning), shown as an
    // error by the project's setting.
    expect(r.findings).toEqual([
      expect.objectContaining({ rule: "stop_spacing", severity: "info" }),
      expect.objectContaining({ rule: "stop_spacing", severity: "error", found_as: "warning" }),
    ]);
    const off = withValues(() => {
      useValues(projectValues(prefs));
      useChecks({ checks: { stop_spacing: "off" } });
      return stopRules(doc, "L1@500m", at(500))!;
    });
    expect(off).toMatchObject({ findings: [], meets_rules: true, turned_off: 2 });
  });
});
