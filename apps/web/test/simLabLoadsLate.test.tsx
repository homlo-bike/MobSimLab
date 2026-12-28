import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SimulationDetail, SimulationsApi } from "../src/features/sim-lab/api";
import { SimLabTest } from "../src/features/sim-lab/SimLabTest";
import { withSimulationYears } from "../src/workspace/calendar";

const seen = vi.hoisted(() => [] as unknown[]);
vi.mock("../src/features/sim-lab/archive", async (orig) => ({
  ...(await orig<typeof import("../src/features/sim-lab/archive")>()),
  simulationLoads: vi.fn(async (riders: { ridership: unknown }) => {
    seen.push(riders.ridership);
    return {};
  }),
}));

afterEach(cleanup);

const TODAY = new Date("2027-03-01T12:00:00Z");
const PREFS = withSimulationYears(null, { first: 2027, last: 2028 });
const TABLES = { estimate: null, riders: null, energy: null };

const done = {
  id: "s1",
  kind: "simulation",
  status: "done",
  simulation: {
    scope: { kind: "full" },
    checks: { max_capacity: false, ridership: true, street_peaks: false, conflicts: false },
    periods: [],
    street_peaks: [],
  },
  plan: {
    mode: "years",
    day_types: {},
    periods: [{ label: "2027", counts: {}, share_of_year: 1 }],
    fixed_per_year: { operating_cost: null },
    currency: null,
  },
  verdict: null,
  error: null,
  cancelRequested: false,
  pauseRequested: false,
  createdBy: { id: "u", displayName: "Alice" },
  createdAt: "2027-03-01T10:00:00Z",
  startedAt: null,
  finishedAt: null,
  progress: null,
  result: {
    steps: [{ key: "capacity:am", kind: "capacity", period: "am", from_s: 7 * 3600, to_s: 9 * 3600 }],
    steps_done: ["capacity:am"],
    calendar: null,
    capacity: {
      am: {
        run: {
          params: { from_s: 7 * 3600, to_s: 9 * 3600, occupancy_limit_share: 0.85 },
          verdict: "works",
          lines: [],
          fleet: { trips: 0, vehicles: 0, peak_out: 0, reserve: 0, routes_locked: 0 },
          issues: [],
        },
        lines: [],
        notes: [],
      },
    },
    road: {},
    parts: [],
    checks: { max_capacity: false, ridership: true, street_peaks: false, conflicts: false },
    verdict: null,
  },
} as unknown as SimulationDetail;

const api = {
  list: vi.fn(async () => [done]),
  get: vi.fn(async () => done),
} as unknown as SimulationsApi;

describe("the passenger loads of a saved simulation", () => {
  it("are worked out again once the ridership estimate has loaded (retest of 15 Dec)", async () => {
    const props = {
      api,
      canRun: true,
      railway: null,
      preferences: PREFS,
      tables: TABLES,
      currency: null,
      today: TODAY,
    };
    const { rerender } = render(
      <SimLabTest {...props} loads={{ ridership: null, demandRidership: null, ownBoardings: undefined }} />,
    );
    fireEvent.click(await screen.findByRole("button", { name: /^Full simulation · 2027/ }));
    await waitFor(() => expect(seen).toEqual([null]));
    const timetable = { lines: [] };
    const ridership = { timetable, regions: [], prefs: undefined, doc: null, country: null };
    rerender(
      <SimLabTest
        {...props}
        loads={{ ridership: ridership as never, demandRidership: null, ownBoardings: undefined }}
      />,
    );
    await waitFor(() => expect(seen).toHaveLength(2));
    expect(seen[1]).toBe(ridership);
  });
});
