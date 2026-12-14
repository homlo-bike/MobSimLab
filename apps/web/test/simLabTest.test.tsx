import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { NewSimulation, SimulationDetail, SimulationsApi } from "../src/features/sim-lab/api";
import { SimLabTest } from "../src/features/sim-lab/SimLabTest";
import type { SavedStreetLine } from "../src/features/street-lines/saved";
import { withSimulationYears } from "../src/workspace/calendar";

afterEach(cleanup);

const TODAY = new Date("2027-03-01T12:00:00Z");
const PREFS = withSimulationYears(null, { first: 2027, last: 2028 });
const TABLES = { estimate: null, riders: null, energy: null };
const LINE = {
  id: "l1",
  name: "1",
  points: [],
  stops: [],
  view: { points: [], stops: [], legs: [] },
} as unknown as SavedStreetLine;

function sim(over: Partial<SimulationDetail> = {}, s?: NewSimulation): SimulationDetail {
  return {
    id: "s1",
    kind: "simulation",
    status: "running",
    simulation: s?.simulation ?? {
      scope: { kind: "full" },
      checks: { max_capacity: true, ridership: true, street_peaks: true, conflicts: true },
      periods: [],
      street_peaks: [],
    },
    plan: s?.plan ?? {
      mode: "years",
      day_types: {} as never,
      periods: [{ label: "2027", counts: {}, share_of_year: 1 }] as never,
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
    result: null,
    ...over,
  };
}

function fakeApi(list: SimulationDetail[] = []): SimulationsApi & { sent: NewSimulation[] } {
  const sent: NewSimulation[] = [];
  return {
    sent,
    list: vi.fn(async () => list),
    get: vi.fn(async (id: string) => list.find((x) => x.id === id) ?? sim({ id })),
    start: vi.fn(async (s: NewSimulation) => {
      sent.push(s);
      return sim({}, s);
    }),
    pause: vi.fn(async (id: string) => sim({ id, status: "paused" })),
    resume: vi.fn(async (id: string) => sim({ id, status: "queued" })),
    cancel: vi.fn(async (id: string) => sim({ id, status: "cancelled" })),
    rerun: vi.fn(async (id: string) => sim({ id, status: "queued" })),
    remove: vi.fn(async () => undefined),
    part: vi.fn(async () => ({}) as never),
  };
}

describe("Sim Lab Test tab", () => {
  it("asks for lines before it runs", () => {
    render(
      <SimLabTest
        api={fakeApi()}
        canRun
        railway={null}
        preferences={PREFS}
        tables={TABLES}
        currency={null}
        today={TODAY}
      />,
    );
    const run = screen.getByRole("button", { name: "Run simulation" }) as HTMLButtonElement;
    expect(run.disabled).toBe(true);
    expect(screen.getByText("Add lines first")).toBeTruthy();
  });

  it("runs the full simulation with every check on by default", async () => {
    const api = fakeApi();
    render(
      <SimLabTest
        api={api}
        canRun
        railway={null}
        preferences={PREFS}
        tables={TABLES}
        currency={null}
        streetLines={[LINE]}
        today={TODAY}
      />,
    );
    expect(screen.getByText("Simulation years 2027 to 2028.")).toBeTruthy();
    for (const name of [
      "Find maximum capacity",
      "Ridership estimates",
      "Simulate street peaks",
      "Count vehicle conflicts",
    ])
      expect((screen.getByLabelText(name) as HTMLInputElement).checked).toBe(true);
    // Without the street peaks the street lines need no depot engine.
    fireEvent.click(screen.getByLabelText("Simulate street peaks"));
    fireEvent.click(screen.getByRole("button", { name: "Run simulation" }));
    await waitFor(() => expect(api.sent).toHaveLength(1));
    const s = api.sent[0]!;
    expect(s.simulation.scope).toEqual({ kind: "full" });
    expect(s.simulation.checks).toEqual({
      max_capacity: true,
      ridership: true,
      street_peaks: false,
      conflicts: true,
    });
    expect(s.simulation.street_peaks.map((p) => p.id)).toEqual(["am", "pm"]);
    expect(s.plan.mode).toBe("years");
    expect(s.scenario).toBeNull();
  });

  it("runs one period", async () => {
    const api = fakeApi();
    render(
      <SimLabTest
        api={api}
        canRun
        railway={null}
        preferences={PREFS}
        tables={TABLES}
        currency={null}
        streetLines={[LINE]}
        today={TODAY}
      />,
    );
    fireEvent.click(screen.getByRole("radio", { name: "One period" }));
    fireEvent.click(screen.getByRole("radio", { name: /^Evening20/ }));
    fireEvent.click(screen.getByLabelText("Simulate street peaks"));
    fireEvent.click(screen.getByRole("button", { name: "Run simulation" }));
    await waitFor(() => expect(api.sent).toHaveLength(1));
    expect(api.sent[0]!.simulation.scope).toEqual({ kind: "period", from_s: 20 * 3600, to_s: 22 * 3600 });
    expect(api.sent[0]!.simulation.street_peaks).toEqual([]);
  });

  it("opens a saved simulation in place of the options, and resumes a paused one", async () => {
    const paused = sim({ status: "paused" });
    const api = fakeApi([paused]);
    render(
      <SimLabTest
        api={api}
        canRun
        railway={null}
        preferences={PREFS}
        tables={TABLES}
        currency={null}
        today={TODAY}
      />,
    );
    expect(await screen.findByText("Saved simulations")).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: /Full simulation · 2027/ }));
    expect(await screen.findByRole("button", { name: "Close" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Run simulation" })).toBeNull();
    // Run again waits until the simulation is stopped; Delete asks first.
    expect(screen.getByRole("button", { name: "Run again" }).getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Resume" }));
    await waitFor(() => expect(api.resume).toHaveBeenCalledWith("s1"));
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.getByRole("button", { name: "Run simulation" })).toBeTruthy();
  });
});
