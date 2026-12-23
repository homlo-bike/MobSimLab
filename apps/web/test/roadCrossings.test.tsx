import { cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { crossingClosures, scenarioCrossings, scenarioTrams } from "../src/features/road-sim/crossings";
import { LevelCrossingsTable } from "../src/features/road-sim/RoadResults";
import { buildScenario } from "../src/features/road-sim/scenario";
import { renderWithJobs } from "./withJobs";

vi.mock("../src/features/depots/engine", () => ({ loadDepotEngine: vi.fn() }));

afterEach(() => {
  cleanup();
});

const H = 3600;

/** A topology export with a street crossing, a footpath crossing and one without a service. */
function topology(): string {
  const lc = (id: string, extra: Record<string, unknown>) => ({
    id,
    protection: "barriers",
    lonlat: [8.54, 47.37],
    street: { way: 111, name: "Main Street", path: null },
    road_closure: {
      closure_s: 60,
      assumed_trains_per_hour_peak: 6,
      assumed_trains_per_hour_off_peak: 2,
    },
    ...extra,
  });
  return JSON.stringify({
    schema: "mobsimlab.rail-topology/1",
    level_crossings: [
      lc("lc1-111-0", {}),
      lc("lc1-222-0", { protection: "path_gates", street: { way: 222, name: "Path", path: "foot" } }),
      lc("lc1-333-0", { road_closure: null }),
    ],
  });
}

describe("level crossings of a road run", () => {
  it("closes the street for each train, more often in the peaks", () => {
    const c = crossingClosures(60, 6, 2, [[7 * H, 9 * H]]);
    const inside = (a: number, b: number) => c.filter(([s]) => s >= a && s < b).length;
    expect(inside(7 * H, 9 * H)).toBe(12);
    expect(inside(10 * H, 12 * H)).toBe(4);
    expect(c.every(([s, e]) => e - s === 60)).toBe(true);
    expect(c.every(([s], i) => i === 0 || s > c[i - 1]![1])).toBe(true);
  });

  it("joins trains closer than the closure and leaves out hours without trains", () => {
    expect(crossingClosures(600, 12, 0, [[7 * H, 8 * H]])).toEqual([[7 * H, 8 * H + 300]]);
    expect(crossingClosures(0, 6, 6, [])).toEqual([]);
  });

  it("takes the street crossings with a service from the topology", () => {
    const out = scenarioCrossings(topology(), [[7 * H, 9 * H]]);
    expect(out.map((x) => x.id)).toEqual(["lc1-111-0"]);
    expect(out[0]).toMatchObject({
      way: 111,
      street: "Main Street",
      protection: "barriers",
      lonlat: [8.54, 47.37],
    });
    expect(out[0]!.closures.length).toBeGreaterThan(40);
    expect(scenarioCrossings("", [])).toEqual([]);
    expect(scenarioCrossings("not json", [])).toEqual([]);
  });

  it("goes in the scenario only when the railway has crossings", () => {
    const base = {
      lines: [],
      depots: [],
      setups: [],
      prefs: undefined,
      from: 7 * H,
      to: 9 * H,
      warmup: 1800,
      engine: null,
    };
    expect(buildScenario(base).scenario.level_crossings).toBeUndefined();
    const withRail = buildScenario({ ...base, railTopology: topology() }).scenario;
    expect(withRail.level_crossings?.map((x) => x.way)).toEqual([111]);
  });

  it("sends the railway along when its trams run in the streets", () => {
    const base = {
      lines: [],
      depots: [],
      setups: [],
      prefs: undefined,
      from: 7 * H,
      to: 9 * H,
      warmup: 1800,
      engine: null,
    };
    const street = JSON.stringify({ street_running: [{ id: "sr3", track: 3 }] });
    const lines = JSON.stringify({ lines: [{ id: "T1" }] });
    const params = { min_buffer_s: 20 };
    expect(scenarioTrams(street, lines, params)).toEqual({ topology: street, lines, params });
    // No street running, no service lines, or a text that cannot be read: no trams.
    expect(scenarioTrams(topology(), lines, params)).toBeNull();
    expect(scenarioTrams(street, JSON.stringify({ lines: [] }), params)).toBeNull();
    expect(scenarioTrams(street, null, params)).toBeNull();
    expect(scenarioTrams("not json", lines, params)).toBeNull();
    const run = buildScenario({ ...base, railTopology: street, railLines: lines, railParams: params });
    expect(run.scenario.trams).toEqual({ topology: street, lines, params });
    expect(buildScenario({ ...base, railTopology: street }).scenario.trams).toBeUndefined();
    // The drawn railway's own service lines count too.
    const drawn = JSON.stringify({ service_lines: [{ id: "line1" }] });
    expect(scenarioTrams(street, drawn, params)?.lines).toBe(drawn);
    // A simulation sends the railway itself: its road scenario only asks for the trams.
    const sim = buildScenario({ ...base, railTopology: street, railLines: lines, tramsFromRail: true });
    expect(sim.scenario.trams).toEqual({ from_rail: true });
  });

  it("lists each crossing's closures, queue and the lines' wait with a button to the map", () => {
    const onShow = vi.fn();
    renderWithJobs(
      <LevelCrossingsTable
        names={new Map([[0, "Bus 1"]])}
        onShow={onShow}
        crossings={[
          {
            ids: ["lc1-111-0"],
            street: "Main Street",
            lonlat: [8.54, 47.37],
            protection: "barriers",
            closures: 9,
            closed_s: 1080,
            max_queue: 7,
            lines_lost_s: 240,
            lines: [0],
          },
        ]}
      />,
    );
    expect(screen.getByText("Level crossings")).toBeTruthy();
    expect(screen.getByText(/9 closures, closed 18 min, up to 7 vehicles waiting/)).toBeTruthy();
    expect(screen.getByText(/Bus 1/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Show on map" }));
    expect(onShow).toHaveBeenCalledWith([8.54, 47.37]);
  });
});
