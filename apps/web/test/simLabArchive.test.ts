import { describe, expect, it, vi } from "vitest";

vi.mock("../src/features/capacity/loadPlans", async (orig) => ({
  ...(await orig<typeof import("../src/features/capacity/loadPlans")>()),
  railLoadPlans: () => [
    {
      key: "rail:m1",
      id: "m1",
      name: "M1",
      mode: "metro",
      sequences: [
        ["A", "B", "C"],
        ["C", "B", "A"],
      ],
      loop: false,
      capacity: 600,
      perHour: () => 6,
    },
  ],
}));

// One drawn train line: 6 trains an hour all day, 100 m trains standing 30 s.
vi.mock("../src/features/railways/serviceLines", async (orig) => ({
  ...(await orig<typeof import("../src/features/railways/serviceLines")>()),
  engineLines: () => [
    {
      id: "m1",
      mode: "metro",
      first_s: 5 * 3600,
      last_s: 24 * 3600,
      peak_headway_s: 600,
      offpeak_headway_s: 600,
      dwell_s: 30,
      units: 1,
      vehicle: { length_m: 100 },
    },
  ],
}));

const { archiveSimulation, simulationDwells, simulationLoads, simulationTest } =
  await import("../src/features/sim-lab/archive");
const { networkKey } = await import("../src/features/capacity/testSummary");

const railway = { stations: [], tracks: [], lines: [] } as never;
const sim = (capacity: Record<string, unknown>, key = "capacity:am") =>
  ({
    id: "s1",
    status: "done",
    result: {
      steps: [{ key, kind: "capacity", period: key.split(":")[1], from_s: 7 * 3600, to_s: 9 * 3600 }],
      steps_done: [key],
      capacity,
      road: {},
      parts: [],
      calendar: null,
      checks: { max_capacity: true, ridership: true, street_peaks: false, conflicts: false },
      verdict: null,
    },
  }) as never;
const cap = {
  notes: [],
  run: null,
  lines: [
    { info: { id: "m1", name: "M1", bands: [] }, planned: { sd_lateness_s: 90, run_s: 1200 }, sweep: [] },
  ],
};
const inputs = {
  railway,
  streetLines: [],
  prefs: undefined,
  ridership: null,
  demandRidership: null,
  ownBoardings: { A: 4000, B: 2000, C: 4000 },
};

describe("a finished simulation's test for the appraisal", () => {
  it("sums up each rail line's lateness and load in the capacity period", async () => {
    const found = await simulationTest(sim({ am: cap }), inputs);
    expect(found?.key).toBe(networkKey(railway, []));
    expect(found?.summary).toMatchObject({ from_s: 7 * 3600, to_s: 9 * 3600 });
    expect(found?.summary.lines["rail:m1"]).toMatchObject({ name: "M1", sdLateS: 90 });
    expect(found!.summary.lines["rail:m1"]!.boardings).toBeGreaterThan(0);
  });

  it("keeps it in the project's archive, and nothing without a capacity period or boardings", async () => {
    const save = vi.fn(async () => "id");
    const results = { load: vi.fn(async () => null), save } as never;
    expect(await archiveSimulation(sim({ am: cap }), inputs, results)).toBe(true);
    expect(save).toHaveBeenCalledWith(
      "test-archive",
      { tests: { [networkKey(railway, [])]: expect.objectContaining({ from_s: 7 * 3600 }) } },
      "",
    );
    expect(await simulationTest(sim({}), inputs)).toBeNull();
    expect(await simulationTest(sim({ am: cap }), { ...inputs, ownBoardings: {} })).toBeNull();
  });
});

describe("passenger loads of a simulation with the ridership estimates", () => {
  const w = { from_s: 7 * 3600, to_s: 9 * 3600 };
  const busy = { ...inputs, ownBoardings: { A: 60000, B: 30000, C: 60000 } };

  it("works out each line's load in a period, with the stop its trains stand longest at", async () => {
    const loads = await simulationLoads(busy, [{ id: "m1", name: "M1", bands: [] }] as never, w);
    expect(loads["rail:m1"]!.daily).toBeGreaterThan(0);
    expect(loads["rail:m1"]!.dwell).toMatchObject({ usual_s: 30 });
    expect(loads["rail:m1"]!.dwell!.dwell_s).toBeGreaterThan(30);
  });

  it("makes the trains stand longer at busy stops, and leaves the dwells alone without riders", async () => {
    const dwells = await simulationDwells(busy, w);
    expect(dwells.m1!.some((d) => d !== null && d > 30)).toBe(true);
    const quiet = await simulationDwells({ ...inputs, ownBoardings: {} }, w);
    expect(quiet.m1!.every((d) => d === null)).toBe(true);
    expect(await simulationDwells({ ...inputs, railway: null }, w)).toEqual({});
  });
});
