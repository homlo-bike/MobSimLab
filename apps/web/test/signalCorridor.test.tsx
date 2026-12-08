import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { CorridorReport } from "../src/features/road-sim/CorridorReport";
import { roadTables } from "../src/features/road-sim/export";
import { signalPlan } from "../src/features/road-sim/scenario";
import type { CorridorResult, RoadResult } from "../src/features/road-sim/types";
import {
  bands,
  corridorPlan,
  lineTravel,
  mainWays,
  metres,
  splits,
  websterCycle,
  type JunctionInput,
  type PlanValues,
} from "../src/features/signal-plan/plan";
import type { SignalCorridor } from "../src/features/signal-plan/types";
import type { LonLat } from "../src/features/street-lines/types";

afterEach(cleanup);

const V: PlanValues = {
  saturation: 1800,
  lost_s: 4,
  cycle_min_s: 40,
  cycle_max_s: 120,
  min_green_s: 7,
  intergreen_s: 5,
};

/** Three junctions along an east–west street, 500 m apart, each with a cross street. */
const LAT = 47.37;
const STEP = 500 / ((Math.PI / 180) * 6_371_000 * Math.cos((LAT * Math.PI) / 180));
const at = (i: number): LonLat => [8.5 + i * STEP, LAT];
function junction(i: number, mainCars: number, crossCars: number): JunctionInput {
  return {
    lonlat: at(i),
    approaches: [
      { way: 1, bearing: 270, lanes: 2, cars_h: mainCars },
      { way: 2, bearing: 90, lanes: 2, cars_h: mainCars },
      { way: 10 + i, bearing: 0, lanes: 1, cars_h: crossCars },
      { way: 20 + i, bearing: 180, lanes: 1, cars_h: crossCars },
    ],
  };
}

describe("corridor signal plan", () => {
  it("takes Webster's cycle within the library's limits", () => {
    expect(websterCycle(0.3, 0.2, V)).toBe(40);
    expect(websterCycle(0.6, 0.2, V)).toBeCloseTo(85, 5);
    expect(websterCycle(0.7, 0.3, V)).toBe(120);
  });

  it("splits the green by the stages' flow ratios, each at least the minimum green", () => {
    const [main, cross] = splits(85, 0.6, 0.2, V);
    expect(main + cross + 2 * V.intergreen_s).toBeCloseTo(85, 5);
    expect(main).toBeCloseTo(56.75, 1);
    const [m2, c2] = splits(60, 0.01, 0.5, V);
    expect(m2).toBe(V.min_green_s);
    expect(c2).toBe(60 - 2 * V.intergreen_s - V.min_green_s);
  });

  it("finds the corridor street at each junction", () => {
    const js = [junction(0, 600, 200), junction(1, 600, 200), junction(2, 600, 200)];
    expect(mainWays(js)).toEqual([
      [1, 2],
      [1, 2],
      [1, 2],
    ]);
  });

  it("gives every light one common cycle, the longest of their own", () => {
    const plan = corridorPlan(
      [junction(0, 400, 100), junction(1, 1600, 500), junction(2, 400, 100)],
      { kind: "cars", speed_kmh: 36 },
      0.5,
      V,
    )!;
    const own = plan.junctions.map((j) => j.own_cycle_s);
    expect(plan.cycle_s).toBeGreaterThanOrEqual(Math.max(...own));
    expect(plan.cycle_s).toBeLessThanOrEqual(Math.max(...own) + 1);
    for (const j of plan.junctions)
      expect(j.main_green_s + j.cross_green_s + 2 * V.intergreen_s).toBeCloseTo(plan.cycle_s, 5);
    expect(plan.junctions[0]!.offset_s).toBe(0);
    expect(plan.at_m[1]).toBeCloseTo(500, -1);
    expect(plan.travel_a_s[2]).toBeCloseTo(100, 0);
  });

  it("opens a band through every light in the direction that weighs all, as wide as the narrowest green", () => {
    const js = [junction(0, 600, 200), junction(1, 600, 200), junction(2, 600, 200)];
    const toLast = corridorPlan(js, { kind: "cars", speed_kmh: 36 }, 1, V)!;
    const green = Math.min(...toLast.junctions.map((j) => j.main_green_s));
    expect(toLast.band_a_s).toBeGreaterThanOrEqual(Math.floor(green));
    const toFirst = corridorPlan(js, { kind: "cars", speed_kmh: 36 }, 0, V)!;
    expect(toFirst.band_b_s).toBeGreaterThanOrEqual(Math.floor(green));
    // The bands follow from the offsets alone.
    expect(
      bands(
        toLast.junctions.map((j) => j.offset_s),
        toLast.junctions.map((j) => j.main_green_s),
        toLast.travel_a_s,
        toLast.travel_b_s,
        toLast.cycle_s,
      ),
    ).toEqual([toLast.band_a_s, toLast.band_b_s]);
  });

  it("needs two junctions", () => {
    expect(corridorPlan([junction(0, 600, 200)], { kind: "cars", speed_kmh: 36 }, 0.5, V)).toBeNull();
  });

  it("times a street line between the junctions from its legs, each way", () => {
    const west: LonLat = [8.5 - STEP, LAT];
    const east: LonLat = [8.5 + 3 * STEP, LAT];
    const line = {
      points: [
        { kind: "end_stop", lonlat: west },
        { kind: "end_stop", lonlat: east },
      ],
      legs: [
        { coords: [west, at(0), at(1), at(2), east], time_s: 200 },
        { coords: [east, at(2), at(1), at(0), west], time_s: 200 },
      ],
      dwell_s: 20,
    };
    const t = lineTravel(line, [{ lonlat: at(0) }, { lonlat: at(1) }, { lonlat: at(2) }]);
    // 2000 m in 200 s: 500 m take 50 s each way.
    expect(t.a[0]).toBeCloseTo(50, 0);
    expect(t.a[1]).toBeCloseTo(50, 0);
    expect(t.b[0]).toBeCloseTo(50, 0);
    expect(metres(at(0), at(1))).toBeCloseTo(500, 0);
    const plan = corridorPlan(
      [junction(0, 600, 200), junction(1, 600, 200), junction(2, 600, 200)],
      { kind: "line", a: t.a, b: t.b, speed_kmh: 50 },
      1,
      V,
    )!;
    expect(plan.travel_a_s[2]).toBeCloseTo(100, 0);
  });

  it("sends the corridors used in road runs with their plans, and leaves the others out", () => {
    const corridor: SignalCorridor = {
      id: "c1",
      name: "Main Street",
      junctions: [0, 1, 2].map((i) => ({
        nodes: [100 + i],
        lonlat: at(i),
        name: `J${i}`,
        approaches: junction(i, 600, 200).approaches,
      })),
      wave: "cars",
      weight_a: 0.5,
      on: true,
    };
    const { signal_plan } = signalPlan([corridor], [], undefined);
    const c = signal_plan!.corridors[0]!;
    expect(c.name).toBe("Main Street");
    expect(c.cycle_s).toBeGreaterThanOrEqual(30);
    expect(c.junctions.map((j) => j.nodes)).toEqual([[100], [101], [102]]);
    expect(c.junctions[1]).toMatchObject({ name: "J1", main: [1, 2] });
    expect(signalPlan([{ ...corridor, on: false }], [], undefined)).toEqual({});
    expect(signalPlan([{ ...corridor, junctions: corridor.junctions.slice(0, 1) }], [], undefined)).toEqual(
      {},
    );
  });
});

const RESULT: CorridorResult = {
  name: "Main Street",
  cycle_s: 80,
  length_m: 1000,
  junctions: [
    {
      name: "First",
      lonlat: at(0),
      at_m: 0,
      offset_s: 0,
      main_green_s: 45,
      cross_green_s: 25,
      windows: [[0, 45]],
      planned: true,
      main_delay_s: 8,
      without_main_delay_s: 15,
      cross_delay_s: 30,
      without_cross_delay_s: 25,
    },
    {
      name: "Last",
      lonlat: at(2),
      at_m: 1000,
      offset_s: 20,
      main_green_s: 45,
      cross_green_s: 25,
      windows: [[0, 45]],
      planned: false,
      main_delay_s: null,
      without_main_delay_s: null,
      cross_delay_s: null,
      without_cross_delay_s: null,
    },
  ],
  lines: [
    { index: 0, name: "Bus 1", dir: "a", passes: 6, time_s: 150, without_passes: 6, without_time_s: 185 },
  ],
  paths: [
    {
      line: 0,
      dir: "a",
      points: [
        [25_200, 0],
        [25_350, 1000],
      ],
    },
  ],
};

describe("corridor results", () => {
  it("shows each line's time through without and with the plan, and each light's delays", () => {
    render(<CorridorReport corridor={RESULT} lines={[{ index: 0, color: "#ff0000" }]} />);
    const [lines, lights] = screen.getAllByRole("table");
    const bus = within(lines!).getByRole("row", { name: /Bus 1/ });
    expect(bus.textContent).toContain("Last");
    expect(bus.textContent).toContain("3:05 → 2:30");
    expect(bus.textContent).toContain("0:35");
    const first = within(lights!).getByRole("row", { name: /First/ });
    expect(first.textContent).toMatch(/15\.0\s?s → 8\.0\s?s/);
    expect(first.textContent).toMatch(/25\.0\s?s → 30\.0\s?s/);
    expect(within(lights!).getByRole("row", { name: /Last/ }).textContent).toContain("Keeps its own program");
    expect(screen.getByRole("img", { name: /Main Street/ })).toBeTruthy();
  });

  it("exports the lines and the lights as Parquet tables", () => {
    const result = { lines: [], events: [], notes: [], corridors: [RESULT] } as unknown as RoadResult;
    const tables = roadTables(result, null);
    const lines = tables.find((t) => t.name === "corridor_lines")!;
    expect(lines.columns.find((c) => c.name === "towards")!.values).toEqual(["Last"]);
    expect(lines.columns.find((c) => c.name === "without_time_s")!.values).toEqual([185]);
    const js = tables.find((t) => t.name === "corridor_junctions")!;
    expect(js.columns.find((c) => c.name === "planned")!.values).toEqual(["yes", "no"]);
    expect(js.columns.find((c) => c.name === "offset_s")!.values).toEqual([0, 20]);
  });
});
