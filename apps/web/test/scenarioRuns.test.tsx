import { cleanup, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Simulation } from "../src/features/sim-lab/api";
import {
  changedSinceRun,
  RUN_INPUT_KINDS,
  scenarioRunOf,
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

describe("the run each scenario of the comparison reads", () => {
  it("takes the run chosen in Sim Lab, else the newest full simulation with Ridership", () => {
    const list = [
      full("a1", "a", "2026-12-01T00:00:00Z"),
      full("a2", "a", "2026-12-03T00:00:00Z"),
      full("a3", "a", "2026-12-04T00:00:00Z", false),
      full("b1", "b", "2026-12-02T00:00:00Z"),
    ];
    expect(scenarioRunOf(list, "a", null)).toMatchObject({ run: { id: "a2" }, chosen: false });
    expect(scenarioRunOf(list, "a", "a1")).toMatchObject({ run: { id: "a1" }, chosen: true });
    expect(scenarioRunOf(list, "a", "a2")).toMatchObject({ run: { id: "a2" }, chosen: false });
    // A source of another scenario is not taken.
    expect(scenarioRunOf(list, "a", "b1")).toMatchObject({ run: { id: "a2" } });
    expect(scenarioRunOf(list, "c", null)).toBeNull();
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

  it("reads each run's record once and marks a run out of date when the project changed since", async () => {
    const list = [full("a1", "a", "2026-12-01T00:00:00Z"), full("b1", "b", "2026-12-02T00:00:00Z")];
    const record = vi.fn(async (id: string) =>
      id === "a1" ? { drawings: recordOf(versions) } : { drawings: recordOf({ ...versions, costs: 1 }) },
    );
    const scenarios = [{ id: "a" }, { id: "b" }, { id: "c" }];
    let now = { ...versions };
    const h = renderHook(() => useScenarioRuns(list, scenarios, { record }, (k) => now[k] ?? null));
    await waitFor(() => expect(h.result.current.a?.state).toBe("up_to_date"));
    expect(h.result.current.b).toMatchObject({ state: "out_of_date", id: "b1" });
    expect(h.result.current.c).toMatchObject({ state: "missing", id: null });
    now = { ...now, railway: 50 };
    h.rerender();
    expect(h.result.current.a?.state).toBe("out_of_date");
    expect(record).toHaveBeenCalledTimes(2);
  });

  it("cannot tell without the run's record", async () => {
    const list = [full("a1", "a", "2026-12-01T00:00:00Z")];
    const h = renderHook(() =>
      useScenarioRuns(list, [{ id: "a" }], { record: async () => ({ drawings: null }) }, () => 1),
    );
    await waitFor(() => expect(h.result.current.a).toMatchObject({ state: "unknown", id: "a1" }));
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
    const header = (name: string) => within(table).getByText(name).closest("th")!;
    expect(header("Base").textContent).toContain("Run of");
    expect(header("Base").textContent).not.toContain("Out of date");
    expect(header("2030").textContent).toContain("(not the newest)");
    expect(header("2030").textContent).toContain("Out of date");
    expect(header("Tram").textContent).toContain("No run yet");
    expect(within(header("Base")).queryByRole("button")).toBeNull();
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
