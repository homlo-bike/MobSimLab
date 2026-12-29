import { describe, expect, it } from "vitest";
import { fitTurnouts } from "../src/features/railways/takeover";
import type { Switch, TurnoutOption } from "../src/features/railways/types";

const opt = (id: string, total: number): TurnoutOption => ({
  id,
  label: id,
  radius_m: null,
  crossing_ratio_n: null,
  diverging_speed_kmh: null,
  total_length_m: total,
  length_a_m: null,
});
const catalogue = [opt("300-1:9", 33), opt("190-1:9", 27), opt("190-1:7.5", 24)];
const sw = (id: number, s: number, direction: 1 | -1 = 1): Switch =>
  ({ id, kind: "turnout", track: 1, s, element: "300-1:9", side: 1, direction }) as Switch;

describe("fitTurnouts (O24)", () => {
  it("uses the longest catalogue turnout that fits between OSM's switches", () => {
    const out = fitTurnouts([sw(1, 0), sw(2, 25), sw(3, 200)], () => catalogue);
    expect(out.map((w) => w.element)).toEqual(["190-1:7.5", "300-1:9", "300-1:9"]);
  });

  it("leaves turnouts facing away from each other alone, and takes the shortest when none fits", () => {
    expect(fitTurnouts([sw(1, 0, -1), sw(2, 1)], () => catalogue).map((w) => w.element)).toEqual([
      "300-1:9",
      "300-1:9",
    ]);
    expect(fitTurnouts([sw(1, 0), sw(2, 10)], () => catalogue)[0]!.element).toBe("190-1:7.5");
  });

  it("changes only the switches it is given, fitting them around the others (SYR-B9)", () => {
    // 1 and 2 overlap, as the planner drew them: they keep their turnouts. 3 is new and would overlap 2 at 33 m.
    const out = fitTurnouts([sw(1, 0), sw(2, 25), sw(3, 85, -1)], () => catalogue, new Set([3]));
    expect(out.map((w) => w.element)).toEqual(["300-1:9", "300-1:9", "190-1:9"]);
  });
});
