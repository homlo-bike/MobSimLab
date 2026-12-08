import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { roadTables } from "../src/features/road-sim/export";
import { PriorityReport } from "../src/features/road-sim/PriorityReport";
import { buildScenario } from "../src/features/road-sim/scenario";
import type { PriorityResult, RoadResult } from "../src/features/road-sim/types";
import { DEFAULT_TIMING } from "../src/features/street-lines/modes";
import type { SavedStreetLine } from "../src/features/street-lines/saved";
import type { LegView, LineView, PointView } from "../src/features/street-lines/types";
import { setJunction } from "../src/features/street-setup/model";

afterEach(cleanup);

const H = 3600;

/** A bus line A – B – C – D with its two directions. */
function bus(over: Partial<SavedStreetLine> = {}): SavedStreetLine {
  const kinds = ["end_stop", "stop", "end_stop", "stop"] as const;
  const names = ["A", "B", "C", "D"];
  const points: PointView[] = kinds.map((kind, i) => ({
    id: i + 10,
    seq: i,
    kind,
    name: names[i]!,
    lonlat: [8.5 + i * 0.01, 47.37],
    status: "ok",
    message: null,
    bearing_deg: null,
    bay: null,
  }));
  const legs: LegView[] = points.map((p, i) => ({
    index: i,
    from: p.id,
    to: points[(i + 1) % 4]!.id,
    coords: [p.lonlat, points[(i + 1) % 4]!.lonlat],
    length_m: 800,
    time_s: 120,
    direct_m: null,
    status: "ok",
    message: null,
    ways: [],
    crossing_wait_s: 0,
    level_crossings: [],
    traffic_delay_s: 0,
  }));
  const view = {
    points,
    legs,
    directions: [{ stops: [10, 11, 12] }, { stops: [12, 13, 10] }],
    station_groups: [],
    depot: null,
    depot_trips: [],
    issues: [],
    length_m: 3200,
    time_s: 480,
    level_crossings: [],
    crossing_wait_s: 0,
    traffic_delay_s: 0,
  } as unknown as LineView;
  return {
    name: "Bus 1",
    profile: {
      mode: "bus",
      height_m: 3.1,
      weight_t: 19,
      length_m: 12,
      max_speed_kmh: 80,
      battery_range_m: 0,
      doors_both_sides: false,
    },
    rules: {
      traffic_side: "right",
      detour_warn_m: 500,
      detour_warn_ratio: 0.25,
      grouping_distance_m: 150,
      max_snap_m: 150,
    },
    timing: { ...DEFAULT_TIMING, headwayMin: 10, offPeakHeadwayMin: 20, dwellS: 20, layoverMin: 4 },
    points: points.map((p) => ({ lonlat: p.lonlat, kind: p.kind, name: p.name })),
    depot: null,
    depotStops: {},
    view,
    ...over,
  } as SavedStreetLine;
}

const PRIORITY: PriorityResult = {
  lines: [
    {
      index: 0,
      name: "Bus 1",
      when: "late",
      run_cycle_s: 1800,
      without_run_cycle_s: 1860,
      lost_signals_s: 30,
      without_lost_signals_s: 75,
      punctuality: 0.9,
      without_punctuality: 0.8,
      mean_delay_s: 40,
      without_mean_delay_s: 70,
      trips_run: 12,
      without_trips_run: 12,
    },
  ],
  junctions: [
    {
      id: "J1",
      name: "Main / Cross",
      lonlat: [8.5, 47.37],
      calls: 14,
      extended: 6,
      extended_s: 41.5,
      early: 4,
      inserted: 1,
      delay_s: 22,
      without_delay_s: 20,
      approaches: [
        { street: "Main", from_deg: 90, delay_s: 12, without_delay_s: 14 },
        { street: "Cross", from_deg: 0, delay_s: 31, without_delay_s: 26.5 },
      ],
    },
  ],
};

describe("signal priority", () => {
  const scenario = (line: SavedStreetLine, junctions = []) =>
    buildScenario({
      lines: [line],
      depots: [],
      setups: [],
      junctions,
      prefs: undefined,
      from: 7 * H,
      to: 9 * H,
      warmup: 0,
      engine: null,
    }).scenario;

  it("sends a line's priority, the junctions' own settings and the library's values to the run", () => {
    const off = scenario(bus());
    expect(off.lines[0]!.signal_priority).toBeUndefined();
    const on = scenario(
      bus({
        timing: {
          ...DEFAULT_TIMING,
          headwayMin: 10,
          signalPriority: { when: "late", actions: ["extend", "insert"] },
        },
      }),
      [
        {
          nodes: [7],
          lonlat: [8.5, 47.37],
          signal_priority: { mode: "own", actions: ["extend"], detect_m: 60 },
        },
      ] as never,
    );
    expect(on.lines[0]!.signal_priority).toEqual({ when: "late", actions: ["extend", "insert"] });
    expect(on.junctions![0]!.signal_priority).toEqual({ mode: "own", actions: ["extend"], detect_m: 60 });
    expect(on.signal_priority).toMatchObject({ detect_m: 100, max_extension_s: 15, late_s: 120 });
  });

  it("asks for no priority when a line allows the lights no action", () => {
    const line = bus({
      timing: { ...DEFAULT_TIMING, signalPriority: { when: "always", actions: [] } },
    });
    expect(scenario(line).lines[0]!.signal_priority).toBeUndefined();
  });

  it("keeps a junction set up only for priority, and drops it again", () => {
    const j = { nodes: [1], lonlat: [0, 0] as [number, number] };
    const a = setJunction([], j, { signal_priority: { mode: "off" } });
    expect(a).toEqual([{ ...j, signal_priority: { mode: "off" } }]);
    expect(setJunction(a, j, { signal_priority: null })).toEqual([]);
  });

  it("shows each line's time saved and each approach's delay without and with priority", () => {
    render(<PriorityReport priority={PRIORITY} />);
    const lines = screen.getAllByRole("table")[0]!;
    const row = within(lines).getByRole("row", { name: /Bus 1/ });
    expect(row.textContent).toContain("31:00 → 30:00");
    expect(row.textContent).toContain("1:00");
    expect(row.textContent).toContain("80 % → 90 %");
    const lights = screen.getAllByRole("table")[1]!;
    const cross = within(lights).getAllByRole("row").at(-1)!;
    expect(cross.textContent).toContain("Cross");
    expect(cross.textContent).toMatch(/26\.5\s?s → 31\.0\s?s/);
    expect(cross.textContent).toMatch(/4\.5\s?s/);
    expect(within(lights).getByRole("row", { name: /Main \/ Cross/ }).textContent).toContain("14");
  });

  it("exports the lines and the lights' approaches as Parquet tables", () => {
    const result = { lines: [], events: [], notes: [], priority: PRIORITY } as unknown as RoadResult;
    const tables = roadTables(result, null);
    const lines = tables.find((t) => t.name === "priority_lines")!;
    expect(lines.columns.find((c) => c.name === "without_run_cycle_s")!.values).toEqual([1860]);
    const js = tables.find((t) => t.name === "priority_junctions")!;
    expect(js.columns.find((c) => c.name === "approach")!.values).toEqual(["Main", "Cross"]);
    expect(js.columns.find((c) => c.name === "phases_inserted")!.values).toEqual([1, 1]);
  });
});
