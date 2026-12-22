import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type {
  DesignBasis,
  DesignMetrics,
  LineDesignApi,
  LineDesignParams,
  LineDesignRunDetail,
} from "../src/features/line-design/api";
import { parseHeadways } from "../src/features/line-design/api";
import { formParams, LineDesign } from "../src/features/line-design/LineDesign";

afterEach(cleanup);

const metrics = (over: Partial<DesignMetrics> = {}): DesignMetrics => ({
  journey_min: 31.2,
  transfers_per_transit_trip: 0.4,
  transit_share_pct: 22,
  coverage_pct: 64.5,
  operating_cost_year: 2_400_000,
  fleet: 14,
  fleet_with_spares: 16,
  vehicle_hours_day: 180,
  route_km: 42,
  ...over,
});

function fakeDesigns(
  basis: DesignBasis | null = { id: "d1", kind: "simulation", finishedAt: "2026-12-01T09:00:00Z" },
) {
  const started: LineDesignParams[] = [];
  const saved: { id: string; options: number[]; names?: string[] }[] = [];
  const done: LineDesignRunDetail = {
    id: "ld1",
    kind: "line_design",
    status: "done",
    network: { kind: "line_design", demandRunId: "d1" },
    error: null,
    cancelRequested: false,
    createdBy: null,
    createdAt: "2026-12-02T09:00:00Z",
    startedAt: null,
    finishedAt: "2026-12-02T09:05:00Z",
    progress: null,
    result: {
      version: 1,
      currency: "EUR",
      mode: "bus",
      keep_existing: true,
      trips: 5400,
      trips_by_period: { am: 1500, md: 1600, pm: 1500, ev: 600, nt: 200 },
      candidates: 60,
      evaluated: 1200,
      reference: metrics({ journey_min: 40, coverage_pct: 30 }),
      notes: [],
      options: [
        {
          rank: 1,
          score: 0.21,
          parts: { time: 0.2, transfers: 0.3, coverage: 0.1, cost: 0.25 },
          metrics: metrics(),
          lines: [
            {
              id: "L1",
              candidate: 3,
              stops: [
                [4.9, 52.37],
                [4.91, 52.38],
              ],
              headway_min: 10,
              off_peak_headway_min: 20,
              length_km: 6.2,
              run_min: 18,
              cycle_min: 46,
              vehicles: 5,
              vehicle_hours_day: 60,
              operating_cost_year: 800_000,
              trips_between_ends: 900,
            },
          ],
        },
      ],
    },
  };
  const api: LineDesignApi & { started: typeof started; saved: typeof saved } = {
    started,
    saved,
    basis: async () => basis,
    list: async () => [done],
    get: async () => done,
    start: async (p) => {
      started.push(p);
      return { ...done, id: "ld2", status: "queued", result: null };
    },
    cancel: async () => done,
    remove: async () => undefined,
    save: async (id, options, names) => {
      saved.push({ id, options, names });
      return {
        scenarios: [{ id: "s1", name: names?.[0] ?? "x", option: 1, lines: 1, unrouted: 0 }],
        version: 7,
      };
    },
  };
  return api;
}

const simulation = { id: "d1", finishedAt: "2026-12-01T09:00:00Z" };

describe("line design form", () => {
  const base = {
    demandRunId: "d1",
    mode: "bus" as const,
    keepExisting: true,
    fleet: "20",
    cost: "",
    headways: "5, 10, 15",
    maxLines: "12",
    options: "5",
    weights: { time: "1", transfers: "1", coverage: "1", cost: "1" },
  };

  it("reads headways in minutes, sorted and without repeats", () => {
    expect(parseHeadways("15, 5;10 10")).toEqual([5, 10, 15]);
    expect(parseHeadways("7.5")).toEqual([7.5]);
    expect(parseHeadways("")).toBeNull();
    expect(parseHeadways("0, 10")).toBeNull();
    expect(parseHeadways("ten")).toBeNull();
  });

  it("turns the fields into parameters and names the first problem", () => {
    const ok = formParams(base);
    expect(ok.params).toMatchObject({
      fleetLimit: 20,
      costLimit: null,
      headwaysMin: [5, 10, 15],
      maxLines: 12,
    });
    expect(formParams({ ...base, fleet: "", cost: "" }).problem).toBe("ld.limitNeeded");
    expect(formParams({ ...base, fleet: "2.5" }).problem).toBe("ld.limitNeeded");
    expect(formParams({ ...base, fleet: "", cost: "500000" }).params?.costLimit).toBe(500000);
    expect(formParams({ ...base, headways: "x" }).problem).toBe("ld.headwaysBad");
    expect(
      formParams({ ...base, weights: { time: "0", transfers: "0", coverage: "0", cost: "0" } }).problem,
    ).toBe("ld.weightsZero");
    expect(formParams({ ...base, maxLines: "500" }).params?.maxLines).toBe(40);
  });
});

describe("Design lines section", () => {
  it("asks for a full simulation with Ridership first", async () => {
    render(<LineDesign simulation={null} designs={fakeDesigns(null)} canRun currency="EUR" />);
    expect(await screen.findByText(/Run a full simulation with Ridership on first/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Design lines" })).toBeNull();
  });

  it("designs from the latest demand run when no full simulation kept its trips", async () => {
    const designs = fakeDesigns({ id: "dr", kind: "demand", finishedAt: "2026-11-01T09:00:00Z" });
    render(<LineDesign simulation={null} designs={designs} canRun currency="EUR" pollMs={60_000} />);
    expect(await screen.findByText(/^Trips of the demand run of /)).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Fleet limit, vehicles"), { target: { value: "12" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Design lines" }));
    });
    expect(designs.started[0]).toMatchObject({ demandRunId: "dr" });
  });

  it("starts a design with the form's choices, shows the options and saves one as a scenario", async () => {
    const designs = fakeDesigns();
    const versions: number[] = [];
    render(
      <LineDesign
        simulation={simulation}
        designs={designs}
        canRun
        currency="EUR"
        onScenariosSaved={(v) => versions.push(v)}
        pollMs={60_000}
      />,
    );
    const start = await screen.findByRole("button", { name: "Design lines" });
    // The design takes the latest simulation's trips: there is no run to pick.
    expect(screen.getByText(/^Trips of the simulation of /)).toBeTruthy();
    expect(screen.queryByRole("combobox", { name: "Demand run" })).toBeNull();
    fireEvent.click(screen.getByLabelText("Design from scratch"));
    fireEvent.change(screen.getByLabelText("Fleet limit, vehicles"), { target: { value: "12" } });
    fireEvent.change(screen.getByLabelText("Coverage"), { target: { value: "3" } });
    await act(async () => {
      fireEvent.click(start);
    });
    expect(designs.started).toHaveLength(1);
    expect(designs.started[0]).toMatchObject({
      demandRunId: "d1",
      mode: "bus",
      keepExisting: false,
      fleetLimit: 12,
      weights: { time: 1, transfers: 1, coverage: 3, cost: 1 },
    });

    // The finished design from the list.
    fireEvent.click(screen.getByText(/Saved designs/));
    fireEvent.click(
      screen.getAllByRole("button", { name: new Date("2026-12-02T09:00:00Z").toLocaleString("en") })[0]!,
    );
    expect(await screen.findByText("Option 1")).toBeTruthy();
    expect(screen.getByText("Lines already drawn")).toBeTruthy();
    expect(screen.getByText(/5,400 trips a day/)).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save as scenario" }));
    });
    await waitFor(() => expect(designs.saved).toHaveLength(1));
    expect(designs.saved[0]).toMatchObject({ id: "ld1", options: [1] });
    expect(versions).toEqual([7]);
    expect(screen.getByText(/Saved as the scenario/)).toBeTruthy();
  });

  it("offers no start or save to someone who may only view", async () => {
    render(<LineDesign simulation={simulation} designs={fakeDesigns()} canRun={false} currency="EUR" />);
    expect(await screen.findByText("Option 1")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Design lines" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Save as scenario" })).toBeNull();
  });
});
