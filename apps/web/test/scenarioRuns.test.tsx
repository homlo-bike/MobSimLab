import { cleanup, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Simulation, SimulationDetail } from "../src/features/sim-lab/api";
import {
  changedSinceRun,
  RUN_INPUT_KINDS,
  scenarioRunCandidates,
  useScenarioRuns,
  type ScenarioRun,
} from "../src/features/tables/scenarioRuns";
import { Scenarios } from "../src/features/tables/Scenarios";
import { ScenariosContext, type ScenariosState } from "../src/features/scenarios/useScenarios";

// The comparison builds railways with the rail engine; these tests show no railway.
vi.mock("../src/features/tables/railBuild", () => ({ buildRailway: vi.fn() }));
vi.mock("../src/features/railways/engine", () => ({}));

const full = (id: string, tag: string, finishedAt: string, ridership = true) =>
  ({
    id,
    kind: "simulation",
    status: "done",
    finishedAt,
    tag: { id: tag, name: tag },
    simulation: { scope: { kind: "full" }, checks: { ridership } },
  }) as unknown as Simulation;

const versions: Record<string, number> = Object.fromEntries(RUN_INPUT_KINDS.map((k, i) => [k, i + 1]));
const recordOf = (v: Record<string, number>) =>
  Object.entries(v).map(([kind, version]) => ({ kind, version }));

// A simulation's detail, with the riders part when it saved riders.
const detail = (withRiders: boolean) =>
  ({ result: { parts: withRiders ? ["ridership-result"] : [] } }) as unknown as SimulationDetail;

describe("the run each scenario of the comparison reads", () => {
  it("tries the run chosen in Sim Lab, then the three newest full simulations with Ridership", () => {
    const list = [
      full("a1", "a", "2026-12-01T00:00:00Z"),
      full("a2", "a", "2026-12-03T00:00:00Z"),
      full("a3", "a", "2026-12-04T00:00:00Z", false),
      full("a4", "a", "2026-11-30T00:00:00Z"),
      full("a5", "a", "2026-11-29T00:00:00Z"),
      full("b1", "b", "2026-12-02T00:00:00Z"),
    ];
    const ids = (source: string | null) =>
      scenarioRunCandidates(list, "a", source).map((c) => `${c.run.id}${c.chosen ? "*" : ""}`);
    expect(ids(null)).toEqual(["a2", "a1", "a4"]);
    expect(ids("a5")).toEqual(["a5*", "a2", "a1", "a4"]);
    expect(ids("a2")).toEqual(["a2", "a1", "a4", "a5"]);
    // A source of another scenario is not taken.
    expect(ids("b1")).toEqual(["a2", "a1", "a4"]);
    expect(scenarioRunCandidates(list, "c", null)).toEqual([]);
  });

  it("names the parts saved since the run, as the server does", () => {
    const now = (k: string) => versions[k] ?? null;
    expect(changedSinceRun(recordOf(versions), now)).toEqual([]);
    expect(changedSinceRun(recordOf({ ...versions, railway: 0 }), now)).toEqual(["railway"]);
    // A part saved first since the run counts; one the comparison does not read does not.
    const noDemand = Object.fromEntries(Object.entries(versions).filter(([k]) => k !== "demand"));
    expect(changedSinceRun([...recordOf(noDemand), { kind: "scenarios", version: 99 }], now)).toEqual([
      "demand",
    ]);
    expect(changedSinceRun(null, now)).toBeNull();
  });

  it("reads each run once and marks a run out of date when the project changed since", async () => {
    const list = [full("a1", "a", "2026-12-01T00:00:00Z"), full("b1", "b", "2026-12-02T00:00:00Z")];
    const get = vi.fn(async () => detail(true));
    const record = vi.fn(async (id: string) =>
      id === "a1" ? { drawings: recordOf(versions) } : { drawings: recordOf({ ...versions, costs: 1 }) },
    );
    const scenarios = [{ id: "a" }, { id: "b" }, { id: "c" }];
    let now = { ...versions };
    const h = renderHook(() => useScenarioRuns(list, scenarios, { get, record }, (k) => now[k] ?? null));
    expect(h.result.current.a?.state).toBe("reading");
    expect(h.result.current.c?.state).toBe("missing");
    await waitFor(() => expect(h.result.current.a?.state).toBe("up_to_date"));
    expect(h.result.current.b).toMatchObject({ state: "out_of_date", id: "b1" });
    now = { ...now, railway: 50 };
    h.rerender();
    expect(h.result.current.a?.state).toBe("out_of_date");
    expect(get).toHaveBeenCalledTimes(2);
    expect(record).toHaveBeenCalledTimes(2);
  });

  it("passes over a run that saved no riders, as the Tables do", async () => {
    const list = [full("a2", "a", "2026-12-02T00:00:00Z"), full("a1", "a", "2026-12-01T00:00:00Z")];
    const get = vi.fn(async (id: string) => detail(id === "a1"));
    const record = vi.fn(async () => ({ drawings: recordOf(versions) }));
    const h = renderHook(() =>
      useScenarioRuns(list, [{ id: "a" }], { get, record }, (k) => versions[k] ?? null),
    );
    await waitFor(() => expect(h.result.current.a).toMatchObject({ state: "up_to_date", id: "a1" }));
    expect(record).toHaveBeenCalledTimes(1);
    const none = renderHook(() =>
      useScenarioRuns(list, [{ id: "a" }], { get: async () => detail(false), record }, () => 1),
    );
    await waitFor(() => expect(none.result.current.a?.state).toBe("missing"));
  });

  it("cannot tell without the run's record, and keeps no failed read", async () => {
    const list = [full("a1", "a", "2026-12-01T00:00:00Z")];
    const h = renderHook(() =>
      useScenarioRuns(
        list,
        [{ id: "a" }],
        { get: async () => detail(true), record: async () => ({ drawings: null }) },
        () => 1,
      ),
    );
    await waitFor(() => expect(h.result.current.a).toMatchObject({ state: "unknown", id: "a1" }));
    const get = vi.fn().mockRejectedValueOnce(new Error("503")).mockResolvedValue(detail(true));
    const api = { get, record: async () => ({ drawings: recordOf(versions) }) };
    const failing = renderHook(
      ({ l }) => useScenarioRuns(l, [{ id: "a" }], api, (k) => versions[k] ?? null),
      {
        initialProps: { l: list },
      },
    );
    await waitFor(() => expect(get).toHaveBeenCalledTimes(1));
    expect(failing.result.current.a?.state).toBe("reading");
    failing.rerender({ l: [...list] });
    // The same runs: nothing is read again until they change.
    expect(get).toHaveBeenCalledTimes(1);
    failing.rerender({ l: [full("a0", "a", "2026-11-01T00:00:00Z"), ...list] });
    await waitFor(() => expect(failing.result.current.a).toMatchObject({ state: "up_to_date", id: "a1" }));
  });
});

describe("Compare scenarios, run against run", () => {
  afterEach(cleanup);
  const state = {
    list: [
      { id: "a", name: "Base" },
      { id: "b", name: "2030" },
      { id: "c", name: "Tram" },
    ],
    shown: "a",
    base: "a",
    fullDoc: () => null,
  } as unknown as ScenariosState;
  const runs: Record<string, ScenarioRun> = {
    a: { state: "up_to_date", id: "a1", finishedAt: "2026-12-25T08:00:00Z", chosen: false },
    b: { state: "out_of_date", id: "b1", finishedAt: "2026-12-20T08:00:00Z", chosen: true },
    c: { state: "missing", id: null, finishedAt: null, chosen: false },
  };
  const show = (onRun?: (id: string) => void) =>
    render(
      <ScenariosContext.Provider value={state}>
        <Scenarios
          railway={null}
          streetLines={null}
          preferences={{ values: {} }}
          doc={null}
          notCalculated
          runs={runs}
          onRun={onRun}
        />
      </ScenariosContext.Provider>,
    );

  it("says which run each scenario reads, marks missing and out-of-date runs, and offers Run for them", async () => {
    const onRun = vi.fn();
    show(onRun);
    const table = await screen.findByRole("region", { name: "Scenario comparison" });
    const runRow = within(table).getByRole("rowheader", { name: "Full simulation" }).closest("tr")!;
    const cell = (i: number) => within(runRow).getAllByRole("cell")[i]!;
    expect(cell(0).textContent).toContain("Last run:");
    expect(cell(0).textContent).not.toContain("Outdated run");
    expect(cell(1).textContent).toContain("Chosen run:");
    expect(cell(1).textContent).toContain("Outdated run");
    expect(cell(2).textContent).toContain("No run yet");
    // The column headers keep only the names.
    expect(within(table).getByText("Tram").closest("th")!.textContent).toBe("Tram");
    expect(within(cell(0)).queryByRole("button")).toBeNull();
    fireEvent.click(within(table).getByRole("button", { name: "Run Tram" }));
    expect(onRun).toHaveBeenCalledWith("c");
    fireEvent.click(within(table).getByRole("button", { name: "Run 2030" }));
    expect(onRun).toHaveBeenLastCalledWith("b");
    expect(screen.getByText("Run opens Sim Lab with that scenario on the map.")).toBeTruthy();
  });

  it("offers no Run to people who may not run", async () => {
    show();
    const table = await screen.findByRole("region", { name: "Scenario comparison" });
    expect(within(table).getByText("No run yet")).toBeTruthy();
    expect(within(table).queryByRole("button")).toBeNull();
    expect(screen.queryByText("Run opens Sim Lab with that scenario on the map.")).toBeNull();
  });
});
