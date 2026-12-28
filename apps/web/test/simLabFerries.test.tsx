import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { NewSimulation, SimulationDetail, SimulationsApi } from "../src/features/sim-lab/api";
import { ferryRunLines, type FerryResult } from "../src/features/sim-lab/ferries";
import { SimLabTest } from "../src/features/sim-lab/SimLabTest";
import type { SavedPluginLine } from "../src/kits/saved";
import { withSimulationYears } from "../src/workspace/calendar";

afterEach(cleanup);

const TODAY = new Date("2027-03-01T12:00:00Z");
const PREFS = withSimulationYears(null, { first: 2027, last: 2027 });
const TABLES = { estimate: null, riders: null, energy: null };

/** Beirut – Jounieh – Byblos every 30 min, as the water route kit saves it. */
const FERRY: SavedPluginLine = {
  kit: "water-route",
  doc: {
    name: "F1 Beirut – Byblos",
    mode: "ferry",
    vessel: "catamaran",
    piers: [
      { name: "Beirut – Zaitunay Bay", lonlat: [35.4948, 33.9011], berths: 2, gangways: 2 },
      { name: "Jounieh port", lonlat: [35.6156, 33.9787], berths: 1, gangways: 1 },
      { name: "", lonlat: [35.6422, 34.1211], berths: 0, gangways: 1 },
    ],
    calls: [
      { pier: 0, via: [] },
      { pier: 1, via: [[35.55, 33.95]] },
      { pier: 2, via: [] },
    ],
    zones: [],
    headwayMin: 30,
    layoverS: 300,
    paxPerCall: null,
    speedKn: null,
  },
  line: {
    id: "ferry",
    name: "F1 Beirut – Byblos",
    mode: "ferry",
    color: "#0e7490",
    stops: [
      { name: "Beirut – Zaitunay Bay", lonlat: [35.4948, 33.9011] },
      { name: "Jounieh port", lonlat: [35.6156, 33.9787] },
      { name: "Pier 3", lonlat: [35.6422, 34.1211] },
    ],
    directions: [
      [
        { stop: 0, run_s: 0, dwell_s: 0 },
        { stop: 1, run_s: 1500, dwell_s: 120 },
        { stop: 2, run_s: 1800, dwell_s: 0 },
      ],
      [
        { stop: 2, run_s: 0, dwell_s: 0 },
        { stop: 1, run_s: 1800, dwell_s: 120 },
        { stop: 0, run_s: 1500, dwell_s: 0 },
      ],
    ],
    headwayS: 1800,
  },
  noise: {
    kit: "water-route",
    mode: "ferry",
    vessel: "catamaran",
    headway_s: 1800,
    legs: [
      {
        path: [
          [35.4948, 33.9011],
          [35.55, 33.95],
          [35.6156, 33.9787],
        ],
        length_m: 14000,
        time_s: 1500,
      },
      {
        path: [
          [35.6156, 33.9787],
          [35.6422, 34.1211],
        ],
        length_m: 16000,
        time_s: 1800,
      },
    ],
    berths: [
      { lonlat: [35.4948, 33.9011], name: "Beirut – Zaitunay Bay", docked_s: 400 },
      { lonlat: [35.6156, 33.9787], name: "Jounieh port", docked_s: 240 },
      { lonlat: [35.6422, 34.1211], name: "Pier 3", docked_s: 400 },
    ],
  },
};

function fakeApi(list: SimulationDetail[] = []): SimulationsApi & { sent: NewSimulation[] } {
  const sent: NewSimulation[] = [];
  const sim = (s?: NewSimulation, over: Partial<SimulationDetail> = {}): SimulationDetail => ({
    id: "s1",
    kind: "simulation",
    status: "queued",
    simulation: s?.simulation ?? {
      scope: { kind: "period", from_s: 7 * 3600, to_s: 9 * 3600 },
      checks: { max_capacity: true, ridership: false, street_peaks: false, conflicts: false },
      periods: [],
      street_peaks: [],
    },
    plan: s?.plan ?? ({ mode: "years", day_types: {}, periods: [] } as never),
    verdict: null,
    error: null,
    cancelRequested: false,
    pauseRequested: false,
    createdBy: null,
    createdAt: "2027-03-01T10:00:00Z",
    startedAt: null,
    finishedAt: null,
    progress: null,
    result: null,
    ...over,
  });
  return {
    sent,
    list: vi.fn(async () => list),
    get: vi.fn(async (id: string) => list.find((x) => x.id === id) ?? sim()),
    start: vi.fn(async (s: NewSimulation) => {
      sent.push(s);
      return sim(s);
    }),
    pause: vi.fn(),
    resume: vi.fn(),
    cancel: vi.fn(),
    rerun: vi.fn(),
    remove: vi.fn(),
    part: vi.fn(),
    topology: vi.fn(async () => null),
    record: vi.fn(async () => ({})),
  } as unknown as SimulationsApi & { sent: NewSimulation[] };
}

describe("ferry lines in the simulation", () => {
  it("are sent as the journey planner rides them, with their piers' berths and layover", () => {
    const [f, ...rest] = ferryRunLines(
      { ferry: FERRY, "cable-car": { ...FERRY, kit: "straight-spans" } },
      {},
    );
    expect(rest).toEqual([]);
    expect(f!.name).toBe("F1 Beirut – Byblos");
    expect(f!.headway_s).toBe(1800);
    // The noise shape's time at the piers less the dwells: both ends' layover.
    expect(f!.layover_s).toBe(1040 - 240);
    expect(f!.turn_s).toBeGreaterThanOrEqual(300);
    expect(f!.stops).toEqual([
      { name: "Beirut – Zaitunay Bay", pier: 0 },
      { name: "Jounieh port", pier: 1 },
      { name: "Pier 3", pier: 2 },
    ]);
    // A pier without a berth count has one; an unnamed one its number.
    expect(f!.piers.map((p) => [p.name, p.berths])).toEqual([
      ["Beirut – Zaitunay Bay", 2],
      ["Jounieh port", 1],
      ["Pier 3", 1],
    ]);
    expect(f!.directions[1]!.map((s) => s.stop)).toEqual([2, 1, 0]);
  });

  it("leave out a ferry line with one pier", () => {
    expect(ferryRunLines({ ferry: { ...FERRY, line: null } }, {})).toEqual([]);
  });

  it("let a project with only a ferry run the simulation", async () => {
    const api = fakeApi();
    render(
      <SimLabTest
        api={api}
        canRun
        railway={null}
        preferences={PREFS}
        tables={TABLES}
        currency={null}
        pluginLines={{ ferry: FERRY }}
        today={TODAY}
      />,
    );
    const run = screen.getByRole("button", { name: "Run simulation" }) as HTMLButtonElement;
    expect(run.disabled).toBe(false);
    expect(screen.queryByText("Add lines first")).toBeNull();
    fireEvent.click(screen.getByRole("radio", { name: "One period" }));
    fireEvent.click(run);
    await waitFor(() => expect(api.sent).toHaveLength(1));
    const s = api.sent[0]!;
    expect(s.network).toBeNull();
    expect(s.scenario).toBeNull();
    expect(s.simulation.ferries?.map((f) => f.id)).toEqual(["ferry"]);
  });

  it("show what the ferry step found", async () => {
    const found: FerryResult = {
      late_threshold_s: 120,
      residual_delay_s: 30,
      lines: [
        {
          id: "ferry",
          name: "F1 Beirut – Byblos",
          color: "#0e7490",
          headway_s: 1800,
          vessels: 5,
          cycle_s: 9000,
          trips: 8,
          per_hour: 2,
          departures: 128,
          punctuality: 0.94,
          mean_delay_s: 21,
          p95_delay_s: 140,
          residual_delay_s: 95,
          recovers: false,
          holds: 1.5,
          held_s: 240,
          berths: [
            { pier: 0, name: "Beirut – Zaitunay Bay", berths: 2, peak: 2, holds: 0, held_s: 0 },
            { pier: 1, name: "Jounieh port", berths: 1, peak: 1, holds: 1.5, held_s: 240 },
          ],
          runs: 8,
        },
      ],
    };
    const done = {
      id: "s1",
      kind: "simulation",
      status: "done",
      simulation: {
        scope: { kind: "period", from_s: 7 * 3600, to_s: 9 * 3600 },
        checks: { max_capacity: true, ridership: false, street_peaks: false, conflicts: false },
        periods: [],
        street_peaks: [],
      },
      plan: { mode: "years", day_types: {}, periods: [] },
      verdict: null,
      error: null,
      cancelRequested: false,
      pauseRequested: false,
      createdBy: null,
      createdAt: "2027-03-01T10:00:00Z",
      startedAt: null,
      finishedAt: null,
      progress: null,
      result: {
        steps: [{ key: "ferry:test", kind: "ferry", period: "test", from_s: 7 * 3600, to_s: 9 * 3600 }],
        steps_done: ["ferry:test"],
        calendar: null,
        capacity: {},
        road: {},
        ferry: { test: found },
        parts: [],
        checks: { max_capacity: true, ridership: false, street_peaks: false, conflicts: false },
        verdict: null,
      },
    } as unknown as SimulationDetail;
    render(
      <SimLabTest
        api={fakeApi([done])}
        canRun
        railway={null}
        preferences={PREFS}
        tables={TABLES}
        currency={null}
        today={TODAY}
      />,
    );
    fireEvent.click(await screen.findByRole("button", { name: /^One period/ }));
    expect(await screen.findByRole("heading", { name: "Ferries, 07:00–09:00" })).toBeTruthy();
    const card = screen.getByRole("article", { name: "Line F1 Beirut – Byblos" });
    expect(card.textContent).toContain("94 %");
    expect(card.textContent).toContain("Delays pile up");
    expect(card.textContent).toContain("Jounieh port: 1.5 waits a run, 4.0 min in all (berths: 1).");
    expect(card.textContent).toContain("still 1.6 min late");
  });
});
