import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { NewSimulation, SimulationDetail, SimulationsApi } from "../src/features/sim-lab/api";
import { scenarioTag, SimLabTest, tagShowable } from "../src/features/sim-lab/SimLabTest";
import type { SavedStreetLine } from "../src/features/street-lines/saved";
import { ScenariosContext, type ScenariosState } from "../src/features/scenarios/useScenarios";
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

function sim(over: Partial<SimulationDetail> = {}): SimulationDetail {
  return {
    id: "r1",
    kind: "simulation",
    status: "done",
    simulation: {
      scope: { kind: "full" },
      checks: { max_capacity: false, ridership: false, street_peaks: false, conflicts: false },
      periods: [],
      street_peaks: [],
    },
    plan: {
      mode: "years",
      day_types: {} as never,
      periods: [{ label: "2027", counts: {}, share_of_year: 1 }] as never,
      fixed_per_year: { operating_cost: null },
      currency: null,
    },
    tag: null,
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
      return sim({ status: "queued", tag: s.tag });
    }),
    pause: vi.fn(),
    resume: vi.fn(),
    cancel: vi.fn(),
    rerun: vi.fn(),
    remove: vi.fn(async () => undefined),
    part: vi.fn(async () => ({}) as never),
    topology: vi.fn(async () => null),
    record: vi.fn(async () => ({})),
  } as unknown as SimulationsApi & { sent: NewSimulation[] };
}

function scenarios(shown: string): ScenariosState & { choose: ReturnType<typeof vi.fn> } {
  return {
    list: [
      { id: "default", name: "Stage 1" },
      { id: "s2", name: "Stage 2" },
      { id: "s3", name: "Stage 3", archived: true },
    ],
    shown,
    base: "default",
    choose: vi.fn(),
  } as unknown as ScenariosState & { choose: ReturnType<typeof vi.fn> };
}

function page(api: SimulationsApi, sc: ScenariosState, canRun = true, tablesRun: string | null = null) {
  return render(
    <ScenariosContext.Provider value={sc}>
      <SimLabTest
        api={api}
        canRun={canRun}
        railway={null}
        preferences={PREFS}
        tables={TABLES}
        currency={null}
        streetLines={[LINE]}
        today={TODAY}
        tablesRun={tablesRun}
      />
    </ScenariosContext.Provider>,
  );
}

describe("scenario tags of simulation runs", () => {
  it("tags a new simulation with the scenario shown under Map layers", async () => {
    const api = fakeApi();
    page(api, scenarios("s2"));
    fireEvent.click(screen.getByLabelText("Simulate street peaks"));
    fireEvent.click(screen.getByRole("button", { name: "Run simulation" }));
    await waitFor(() => expect(api.sent).toHaveLength(1));
    expect(api.sent[0]!.tag).toEqual({ id: "s2", name: "Stage 2" });
  });

  it("shows the tag in the list and switches the scenario layer to it when the run opens", async () => {
    const sc = scenarios("default");
    const api = fakeApi([sim({ tag: { id: "s2", name: "Stage 2" } })]);
    page(api, sc, false);
    expect(await screen.findByText("Scenario: Stage 2")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /^Full simulation · 2027/ }));
    await waitFor(() => expect(sc.choose).toHaveBeenCalledWith("s2"));
    expect(await screen.findByRole("button", { name: "Close" })).toBeTruthy();
    // Viewers read and write comments on the run's page too (the box shows inside a comments provider).
    expect(screen.queryByText(/archived or deleted/)).toBeNull();
  });

  it("leaves the layer alone for a run whose scenario is archived or deleted, and says why", async () => {
    const sc = scenarios("default");
    const api = fakeApi([
      sim({ id: "a", tag: { id: "s3", name: "Stage 3" } }),
      sim({ id: "b", tag: { id: "gone", name: "Old stage" }, createdAt: "2027-02-01T10:00:00Z" }),
    ]);
    page(api, sc);
    const rows = await screen.findAllByRole("button", { name: /^Full simulation · 2027/ });
    fireEvent.click(rows[1]!);
    expect(
      await screen.findByText(
        "The map can't switch to this run's scenario, Old stage: it has been archived or deleted.",
      ),
    ).toBeTruthy();
    expect(sc.choose).not.toHaveBeenCalled();
  });

  it("leaves the layer alone for a run from before tags", async () => {
    const sc = scenarios("s2");
    const api = fakeApi([sim()]);
    page(api, sc);
    fireEvent.click(await screen.findByRole("button", { name: /^Full simulation · 2027/ }));
    expect(await screen.findByRole("button", { name: "Close" })).toBeTruthy();
    expect(sc.choose).not.toHaveBeenCalled();
    expect(screen.queryByText(/^Scenario:/)).toBeNull();
  });

  it("marks the simulation the Tables tab reads and makes another the scenario's source", async () => {
    const sc = Object.assign(scenarios("s2"), { editable: true, setSource: vi.fn() });
    const withRiders = (id: string, finishedAt: string, tag = "s2") =>
      sim({
        id,
        finishedAt,
        tag: { id: tag, name: tag },
        simulation: { ...sim().simulation, checks: { ...sim().simulation.checks, ridership: true } },
      });
    const api = fakeApi([
      withRiders("new", "2027-02-20T10:00:00Z"),
      withRiders("old", "2027-02-10T10:00:00Z"),
      withRiders("other", "2027-02-15T10:00:00Z", "default"),
      sim({ id: "plain", tag: { id: "s2", name: "s2" } }),
    ]);
    page(api, sc, true, "new");
    expect(await screen.findByText("Shown in Tables")).toBeTruthy();
    // Only the scenario's other full simulation with riders can be chosen: not another scenario's, nor one without.
    const choose = screen.getAllByRole("button", { name: /^Show in Tables/ });
    expect(choose).toHaveLength(1);
    fireEvent.click(choose[0]!);
    expect(sc.setSource).toHaveBeenCalledWith("s2", "old");
  });

  it("goes back to the newest when the newest is chosen again, and offers no choice to viewers", async () => {
    const sc = Object.assign(scenarios("s2"), { editable: true, setSource: vi.fn() });
    sc.list = sc.list.map((x) => (x.id === "s2" ? { ...x, source: "old" } : x));
    const riders = { ...sim().simulation, checks: { ...sim().simulation.checks, ridership: true } };
    const list = [
      sim({
        id: "new",
        finishedAt: "2027-02-20T10:00:00Z",
        tag: { id: "s2", name: "s2" },
        simulation: riders,
      }),
      sim({
        id: "old",
        finishedAt: "2027-02-10T10:00:00Z",
        tag: { id: "s2", name: "s2" },
        simulation: riders,
      }),
    ];
    page(fakeApi(list), sc, true, "old");
    fireEvent.click(await screen.findByRole("button", { name: /^Show in Tables/ }));
    expect(sc.setSource).toHaveBeenCalledWith("s2", null);
    cleanup();
    page(fakeApi(list), { ...sc, editable: false }, false, "old");
    expect(await screen.findByText("Shown in Tables")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Show in Tables/ })).toBeNull();
  });

  it("lets a new full simulation with riders replace the source chosen, so the tables follow it", async () => {
    const sc = Object.assign(scenarios("s2"), { editable: true, setSource: vi.fn() });
    sc.list = sc.list.map((x) => (x.id === "s2" ? { ...x, source: "old" } : x));
    const api = fakeApi();
    page(api, sc);
    fireEvent.click(screen.getByLabelText("Simulate street peaks"));
    fireEvent.click(screen.getByRole("button", { name: "Run simulation" }));
    await waitFor(() => expect(api.sent).toHaveLength(1));
    expect(api.sent[0]!.simulation.checks.ridership).toBe(true);
    await waitFor(() => expect(sc.setSource).toHaveBeenCalledWith("s2", null));
  });

  it("offers no choice of the newest when nothing was chosen and the tables read an older one", async () => {
    const sc = Object.assign(scenarios("s2"), { editable: true, setSource: vi.fn() });
    const riders = { ...sim().simulation, checks: { ...sim().simulation.checks, ridership: true } };
    const list = [
      sim({
        id: "new",
        finishedAt: "2027-02-20T10:00:00Z",
        tag: { id: "s2", name: "s2" },
        simulation: riders,
      }),
      sim({
        id: "old",
        finishedAt: "2027-02-10T10:00:00Z",
        tag: { id: "s2", name: "s2" },
        simulation: riders,
      }),
    ];
    page(fakeApi(list), sc, true, "old");
    expect(await screen.findByText("Shown in Tables")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Show in Tables/ })).toBeNull();
  });

  it("works out the tag and whether the map can show it", () => {
    expect(scenarioTag(null)).toBeNull();
    expect(scenarioTag(scenarios("default"))).toEqual({ id: "default", name: "Stage 1" });
    expect(tagShowable(scenarios("default"), { id: "s2", name: "x" })).toBe(true);
    expect(tagShowable(scenarios("default"), { id: "s3", name: "x" })).toBe(false);
    expect(tagShowable(scenarios("default"), null)).toBe(false);
  });
});
