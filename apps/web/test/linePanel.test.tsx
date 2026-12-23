import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LinePanel, type PanelActions } from "../src/features/street-lines/LinePanel";
import { DEFAULT_TIMING, type Timing } from "../src/features/street-lines/modes";
import type { LineView, VehicleProfile } from "../src/features/street-lines/types";
import { withConsole } from "./console";
import { sampleView } from "./streetLineFakes";

/**
 * The street line panel on its own: the parts the editor's tests do not reach (reliability, the depot runs
 * section, a day type's own service, signal priority, short turn windows and checks), so the panel can be split
 * into parts without changing any of them.
 */

afterEach(cleanup);

const bus: VehicleProfile = {
  mode: "bus",
  height_m: 3.1,
  weight_t: 19,
  length_m: 12,
  max_speed_kmh: 80,
  battery_range_m: 0,
  doors_both_sides: false,
};

/** Every action as a spy; `setTiming` also changes the timing the panel shows. */
function spies(): PanelActions {
  const f = () => vi.fn();
  return {
    setName: f(),
    setNote: f(),
    setColor: f(),
    setBrtLayout: f(),
    setPointFeatures: f(),
    setPointAreas: f(),
    setPointBuild: f(),
    setMode: f(),
    setVehicle: f(),
    setProfile: f(),
    setTiming: f(),
    select: f(),
    setKind: f(),
    switchSide: f(),
    movePoint: f(),
    setDesign: f(),
    sideCost: vi.fn(() => null),
    setPointName: f(),
    deletePoint: f(),
    optimise: f(),
    clear: f(),
    placeDepot: f(),
    removeDepot: f(),
    chooseDepot: f(),
    setDepotStops: f(),
    setShowDepot: f(),
    setShowRoads: f(),
    setShowSwept: f(),
    showAt: f(),
  };
}

type PanelProps = Parameters<typeof LinePanel>[0];

/** The panel for a three-point line with Select in hand, with the timing kept in state as the editor does. */
function panel(over: Partial<PanelProps> = {}, timing0: Timing = DEFAULT_TIMING) {
  const actions = spies();
  const setTiming = vi.mocked(actions.setTiming);
  function Panel() {
    const [timing, set] = useState(timing0);
    return (
      <LinePanel
        lineName="Line 1"
        lineColor="#0057b8"
        view={sampleView(["end_stop", "via", "stop"])}
        profile={bus}
        timing={timing}
        vehicle={null}
        selected={null}
        tool="select"
        depotStops={{}}
        showDepot
        showRoads={false}
        {...over}
        actions={{
          ...actions,
          setTiming: (t) => {
            setTiming(t);
            set(t);
          },
        }}
      />
    );
  }
  render(withConsole(<Panel />));
  return { actions, lastTiming: () => setTiming.mock.calls.at(-1)![0] as Timing };
}

const number = (label: string) =>
  screen.getByText(label).parentElement!.querySelector("input") as HTMLInputElement;

describe("Street line panel reliability", () => {
  it("says how much runs in traffic and in bus lanes, the junctions, and how direct each direction is", () => {
    const base = sampleView(["end_stop", "via", "stop"]);
    const view: LineView = {
      ...base,
      mixed_traffic_m: 1200,
      bus_lane_m: 400,
      traffic_delay_s: 90,
      mixed_streets: [{ way: 1, name: "Harbour Road", length_m: 900 }],
      junction_waits: { signals: 2, stops: 0, all_way_stops: 0, zebras: 1, wait_s: 66 },
      directions: [{ ...base.directions[0]!, directness: 1.25 }],
    } as LineView;
    panel({ view });
    const r = screen.getByRole("region", { name: "Reliability" }).textContent!;
    expect(r).toMatch(/1\.20 km mixed · 400 m bus lanes · ~1\.5 min peak delay/);
    expect(r).toMatch(/traffic lights: 2 · zebra crossings: 1 · ~1\.1 min junction wait/);
    expect(r).toMatch(/In traffic on Harbour Road\. Give these streets a bus lane/);
    expect(r).toMatch(/Directness:.*1\.25× Street 1 → Street 3/);
  });
});

describe("Street line panel depot runs", () => {
  const depotView = (): LineView => {
    const v = sampleView(["end_stop", "via", "stop"]);
    const trip = (kind: "pull_out" | "pull_in", stop: number) => ({
      kind,
      stop,
      coords: [],
      length_m: 1500,
      crossing_wait_s: 0,
      time_s: 200,
      status: "ok" as const,
      message: null,
    });
    return {
      ...v,
      depot: [7.41, 43.73],
      depot_trips: [trip("pull_out", 1), trip("pull_in", 1), trip("pull_out", 3), trip("pull_in", 3)],
    } as LineView;
  };

  it("chooses the end stops of the runs, shows them, and moves or removes the line's own gate", () => {
    const { actions } = panel({ view: depotView(), depotStops: { out: 1, in: 1 } });
    const pullOut = screen.getByText("Pull-out to").parentElement!.querySelector("select")!;
    expect([...pullOut.options].map((o) => o.textContent)).toEqual(["1 · Street 1", "3 · Street 3"]);
    expect(screen.getAllByText("1.50 km")).toHaveLength(2);
    fireEvent.change(pullOut, { target: { value: "3" } });
    expect(actions.setDepotStops).toHaveBeenCalledWith({ out: 3, in: 1 });
    fireEvent.click(screen.getByText("Show depot runs").querySelector("input")!);
    expect(actions.setShowDepot).toHaveBeenCalledWith(false);
    fireEvent.click(screen.getByRole("button", { name: "Move depot gate" }));
    expect(actions.placeDepot).toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Remove depot" }));
    expect(actions.removeDepot).toHaveBeenCalled();
    expect(screen.getByText("No depots yet. Draw one in the depot tool.")).toBeTruthy();
  });

  it("says why the chosen depot does not fit, that a depot was deleted, and that runs need stops", () => {
    panel({
      view: depotView(),
      depotId: "dp1",
      depots: [{ id: "dp1", name: "North depot", problem: "depot.fit.size" }],
      vehicleLengthM: 13,
    });
    expect(screen.getAllByText(/no slot fits: 13 m/).length).toBeGreaterThan(0);
    // A shared depot's gates move in the depot tool only.
    expect(screen.queryByRole("button", { name: "Move depot gate" })).toBeNull();
    cleanup();
    panel({
      view: { ...sampleView(["via", "via"]), depot: [7.41, 43.73] },
      depotId: "gone",
      depots: [{ id: "dp1", name: "North depot", problem: null }],
    });
    expect(screen.getByText("The depot this line used was deleted.")).toBeTruthy();
    expect(screen.getByText("Add stops to route the depot runs.")).toBeTruthy();
  });
});

describe("Street line panel service", () => {
  it("gives a day type its own service, headways and bands", () => {
    const { lastTiming } = panel();
    fireEvent.change(screen.getByRole("combobox", { name: "Timetable for" }), {
      target: { value: "saturday" },
    });
    fireEvent.click(screen.getByText("Same as weekday").querySelector("input")!);
    expect(lastTiming().days?.saturday).toBeTruthy();
    fireEvent.change(number("Peak headway"), { target: { value: "15" } });
    expect(lastTiming().days?.saturday).toMatchObject({ peakHeadwayMin: 15 });
    // The weekday keeps its own.
    expect(lastTiming().headwayMin).toBe(DEFAULT_TIMING.headwayMin);
    fireEvent.click(screen.getByRole("button", { name: "Add band" }));
    expect(lastTiming().days?.saturday?.bands).toHaveLength(1);
    expect(lastTiming().bands).toBeUndefined();
  });

  it("sets the dwell, the layover and signal priority with its light actions", () => {
    const { lastTiming } = panel();
    fireEvent.change(number("Dwell per stop"), { target: { value: "25" } });
    expect(lastTiming().dwellS).toBe(25);
    fireEvent.change(number("End-stop layover"), { target: { value: "6" } });
    expect(lastTiming().layoverMin).toBe(6);
    const priority = screen.getByText("Signal priority").parentElement!.querySelector("select")!;
    fireEvent.change(priority, { target: { value: "late" } });
    expect(lastTiming().signalPriority).toEqual({ when: "late", actions: ["extend", "early", "insert"] });
    fireEvent.click(screen.getByText("Hold the green").querySelector("input")!);
    expect(lastTiming().signalPriority!.actions).toEqual(["early", "insert"]);
    fireEvent.click(screen.getByText("Hold the green").querySelector("input")!);
    expect(lastTiming().signalPriority!.actions).toEqual(["extend", "early", "insert"]);
    fireEvent.change(priority, { target: { value: "off" } });
    expect(lastTiming().signalPriority).toBeUndefined();
  });

  it("changes a short turn's window and its stops", () => {
    const { lastTiming } = panel(
      {},
      {
        ...DEFAULT_TIMING,
        shortTurns: [{ turnAt: 2, backFrom: 2, trips: { fromMin: 7 * 60, toMin: 9 * 60 } }],
      },
    );
    fireEvent.change(screen.getByLabelText("Window from"), { target: { value: "06:30" } });
    fireEvent.change(screen.getByLabelText("Window to"), { target: { value: "09:30" } });
    expect(lastTiming().shortTurns![0]!.trips).toEqual({ fromMin: 6 * 60 + 30, toMin: 9 * 60 + 30 });
    fireEvent.change(screen.getByRole("combobox", { name: "Turn at" }), { target: { value: "0" } });
    expect(lastTiming().shortTurns![0]).toMatchObject({ turnAt: 0, backFrom: 2 });
  });
});

describe("Street line panel vehicle and checks", () => {
  it("sets a trolleybus's battery range and a BRT's doors on both sides", () => {
    const { actions } = panel({ profile: { ...bus, mode: "trolleybus" } });
    fireEvent.change(number("Battery range"), { target: { value: "4000" } });
    expect(actions.setProfile).toHaveBeenCalledWith(expect.objectContaining({ battery_range_m: 4000 }));
    cleanup();
    const brt = panel({ profile: { ...bus, mode: "brt" } });
    fireEvent.click(screen.getByText("Doors both sides").querySelector("input")!);
    expect(brt.actions.setProfile).toHaveBeenCalledWith(expect.objectContaining({ doors_both_sides: true }));
  });

  it("selects a check's point, and lists a short turn with no way between its stops", () => {
    const { actions } = panel(
      { simulation: [{ sev: "warn", text: "Buses bunch here", point: 3 }] },
      {
        ...DEFAULT_TIMING,
        shortTurns: [
          {
            turnAt: 2,
            backFrom: 0,
            trips: { every: 2 },
            route: { coords: [], length_m: 0, time_s: 0, status: "error", message: "No way found" },
          },
        ],
      },
    );
    fireEvent.click(screen.getByText("Buses bunch here"));
    expect(actions.select).toHaveBeenCalledWith(3);
    expect(screen.getByText(/Street 3 → Street 1: No way found/)).toBeTruthy();
  });
});
