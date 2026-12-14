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

const { archiveSimulation, simulationTest } = await import("../src/features/sim-lab/archive");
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
