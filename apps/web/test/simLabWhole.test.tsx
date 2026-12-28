/**
 * Safety tests for the Sim Lab's Test tab (`features/sim-lab/SimLabTest.tsx`) before it is split into smaller
 * files: what the other Sim Lab tests do not reach. The console line of the followed run, following and reading
 * runs again, keeping a finished run for the appraisal, the opened run's buttons and sections, the movement replay,
 * the street peaks' scenario, a run's comment, the server failing, viewers, and a period's crowding on the map.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useEffect, useState, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { NewSimulation, SimulationDetail, SimulationsApi } from "../src/features/sim-lab/api";
import { SimLabTest } from "../src/features/sim-lab/SimLabTest";
import { simulationLoads } from "../src/features/sim-lab/archive";
import type { SavedStreetLine } from "../src/features/street-lines/saved";
import type { SavedDepot } from "../src/features/depots/types";
import type { ResultsApi } from "../src/projects/results";
import { withSimulationYears } from "../src/workspace/calendar";
import { MessageConsole, MessageConsoleProvider } from "../src/shell/messageConsole";
import { focusCommentObject, pendingCommentFocus } from "../src/features/comments/focus";

/** The live connection's `runs` pings and whether it is up, driven by the tests (collab/live.ts). */
const pings = vi.hoisted(() => ({ n: 0, up: false, listeners: new Set<() => void>() }));
vi.mock("../src/collab/live", async (orig) => {
  const react = await import("react");
  return {
    ...(await orig<object>()),
    useLiveChange: () => {
      const [, redraw] = react.useReducer((x: number) => x + 1, 0);
      react.useEffect(() => {
        pings.listeners.add(redraw);
        return () => void pings.listeners.delete(redraw);
      }, []);
      return { pings: pings.n, up: pings.up };
    },
  };
});
function ping(change: Partial<{ up: boolean }> = {}) {
  if (change.up === undefined) pings.n++;
  else pings.up = change.up;
  for (const l of pings.listeners) l();
}

/** Keeping a finished run for the appraisal, and the passenger loads of its periods. */
const archive = vi.hoisted(() => ({
  archived: [] as string[],
  loads: null as Record<string, { daily: number }> | null,
}));
vi.mock("../src/features/sim-lab/archive", async (orig) => ({
  ...(await orig<typeof import("../src/features/sim-lab/archive")>()),
  archiveSimulation: vi.fn(async (s: { id: string }) => {
    archive.archived.push(s.id);
    return true;
  }),
  simulationLoads: vi.fn(async () => archive.loads ?? {}),
}));

/** The street peaks' scenario: what the page asked for, and a scenario with one line. */
const road = vi.hoisted(() => ({ asked: [] as Record<string, unknown>[], lines: 1 }));
vi.mock("../src/features/road-sim/scenario", async (orig) => ({
  ...(await orig<typeof import("../src/features/road-sim/scenario")>()),
  analysedDepots: vi.fn(async () => "engine"),
  buildScenario: vi.fn((input: Record<string, unknown>) => {
    road.asked.push(input);
    return {
      scenario: { lines: Array.from({ length: road.lines }, (_, i) => ({ id: `l${i}` })) },
      problems: [],
    };
  }),
}));

/** The replay engine on the server: what it was asked, and what it gives back. */
const replay = vi.hoisted(() => ({
  asked: [] as Record<string, unknown>[],
  fails: null as Error | null,
}));
vi.mock("../src/features/capacity/replayClient", async (orig) => ({
  ...(await orig<typeof import("../src/features/capacity/replayClient")>()),
  makeReplayOnServer: vi.fn(async (input: Record<string, unknown>) => {
    replay.asked.push(input);
    if (replay.fails) throw replay.fails;
    return {
      replay: { frames: [] },
      problems: [{ kind: "held", line: "l1", t: 0 }],
      stopped: { text: "a train was held too long" },
    };
  }),
}));

/** The replay player: loads its replay once it is shown, and says what came back or why it failed. */
vi.mock("../src/features/road-sim/ReplayPlayer", () => ({
  ReplayPlayer: ({
    load,
    title,
    startAt,
    children,
  }: {
    load: () => Promise<unknown>;
    title?: string;
    startAt?: number;
    children?: ReactNode;
  }) => {
    const [said, setSaid] = useState("loading");
    useEffect(() => {
      void load().then(
        (r) => setSaid(r ? "loaded" : "empty"),
        (e: Error) => setSaid(`failed: ${e.message}`),
      );
    }, [load]);
    return (
      <div data-testid="player" data-title={title ?? ""} data-start={startAt ?? ""}>
        {said}
        {children}
      </div>
    );
  },
}));

/** Where each street vehicle parks in its depot. */
const parking = vi.hoisted(() => ({ asked: 0, fails: false }));
vi.mock("../src/features/capacity/parking", async (orig) => ({
  ...(await orig<typeof import("../src/features/capacity/parking")>()),
  depotParking: vi.fn(async () => {
    parking.asked++;
    if (parking.fails) throw new Error("no depot engine");
    return () => null;
  }),
}));

/** A street peak's results and its Parquet download. */
vi.mock("../src/features/road-sim/RoadResults", async (orig) => ({
  ...(await orig<typeof import("../src/features/road-sim/RoadResults")>()),
  Results: ({ result }: { result: { name: string } }) => <p data-testid="road-results">{result.name}</p>,
  ParquetDownload: ({ name }: { name: string }) => <p data-testid="parquet">{name}</p>,
}));

/** What the server's checks found in the replay shown. */
vi.mock("../src/features/capacity/ReplayChecks", () => ({
  ReplayChecks: ({ problems }: { problems: readonly unknown[] }) => (
    <p data-testid="replay-checks">{problems.length}</p>
  ),
}));

/** A capacity period's advice, with its "crowding on the map" switch, and its results. */
vi.mock("../src/features/sim-lab/PeriodAdvice", () => ({
  PeriodAdvice: ({
    run,
    loads,
    crowdOnMap,
    setCrowdOnMap,
  }: {
    run: { id: string };
    loads: Record<string, unknown>;
    crowdOnMap: boolean;
    setCrowdOnMap: (on: boolean) => void;
  }) => (
    <label>
      <input type="checkbox" checked={crowdOnMap} onChange={(e) => setCrowdOnMap(e.target.checked)} />
      {`Crowding ${run.id}`} {Object.keys(loads).length}
    </label>
  ),
}));
vi.mock("../src/features/capacity/CapacityResults", async (orig) => ({
  ...(await orig<typeof import("../src/features/capacity/CapacityResults")>()),
  RunResults: ({ run }: { run: { id: string } }) => <p data-testid="run-results">{run.id}</p>,
}));

beforeEach(() => {
  pings.n = 0;
  pings.up = false;
  archive.archived = [];
  archive.loads = null;
  vi.mocked(simulationLoads).mockClear();
  road.asked = [];
  road.lines = 1;
  replay.asked = [];
  replay.fails = null;
  parking.asked = 0;
  parking.fails = false;
});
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
const ALL = { max_capacity: true, ridership: true, street_peaks: true, conflicts: true };

function sim(over: Partial<SimulationDetail> = {}, s?: NewSimulation): SimulationDetail {
  return {
    id: "s1",
    kind: "simulation",
    status: "running",
    simulation: s?.simulation ?? { scope: { kind: "full" }, checks: ALL, periods: [], street_peaks: [] },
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

/** A result with the given steps done, parts saved and sections. */
function result(over: Record<string, unknown> = {}): SimulationDetail["result"] {
  return {
    steps: [],
    steps_done: [],
    calendar: null,
    capacity: {},
    road: {},
    parts: [],
    checks: ALL,
    verdict: null,
    ...over,
  } as unknown as SimulationDetail["result"];
}

/** Step 2 of 4, the morning street peak. */
const ON_ROAD = {
  progress: { key: "road:am", n: 2, total: 4 } as SimulationDetail["progress"],
  result: result({ steps: [{ key: "road:am", kind: "road", peak: "am", from_s: 7 * 3600, to_s: 9 * 3600 }] }),
};

/**
 * A server in memory: `list` gives the runs as they stand, `get` one of them; the actions change them as the
 * server would and answer with the run.
 */
function fakeApi(start: SimulationDetail[] = []) {
  const runs = new Map(start.map((r) => [r.id, r]));
  const sent: NewSimulation[] = [];
  const set = (r: SimulationDetail) => (runs.set(r.id, r), r);
  const of = (id: string) => runs.get(id) ?? sim({ id });
  const api = {
    sent,
    runs,
    set,
    list: vi.fn(async () => [...runs.values()]),
    get: vi.fn(async (id: string) => of(id)),
    start: vi.fn(async (s: NewSimulation) => {
      sent.push(s);
      // The server lists the newest first.
      const r = sim({ id: `new${sent.length}`, status: "queued" }, s);
      const older = [...runs.values()];
      runs.clear();
      for (const x of [r, ...older]) runs.set(x.id, x);
      return r;
    }),
    pause: vi.fn(async (id: string) => set({ ...of(id), status: "paused" })),
    resume: vi.fn(async (id: string) => set({ ...of(id), status: "queued" })),
    cancel: vi.fn(async (id: string) => set({ ...of(id), status: "cancelled" })),
    rerun: vi.fn(async (id: string) => set({ ...of(id), status: "queued", result: null })),
    remove: vi.fn(async (id: string) => void runs.delete(id)),
    part: vi.fn(async (_id: string, part: string) => ({ part }) as never),
    topology: vi.fn(async () => "saved layout"),
    record: vi.fn(async (id: string) => ({ run: { id } })),
  };
  return api as typeof api & SimulationsApi;
}

type Page = Partial<Parameters<typeof SimLabTest>[0]>;

/** The Test tab with the given props over the defaults; with `console`, the message console under it. */
function page(api: SimulationsApi | null, over: Page = {}, console = false) {
  return render(tabOf(api, over, console));
}

/** The page `page` renders, for a test that renders it again with other props. */
function tabOf(api: SimulationsApi | null, over: Page = {}, console = false) {
  const tab = (
    <SimLabTest
      api={api}
      canRun
      railway={null}
      preferences={PREFS}
      tables={TABLES}
      currency={null}
      today={TODAY}
      pollMs={20}
      loadDepots={async () => ({}) as never}
      {...over}
    />
  );
  return console ? (
    <MessageConsoleProvider on kinds={undefined} agents={false}>
      {tab}
      <MessageConsole />
    </MessageConsoleProvider>
  ) : (
    tab
  );
}

/** The console's line for the followed run, and its buttons. */
function consoleRow(text: string) {
  const rows = within(screen.getByRole("log"))
    .getAllByRole("listitem")
    .filter((li) => li.textContent?.includes(text));
  return rows.at(-1)!;
}

describe("the console line of the run followed in the page", () => {
  it("follows a run still going when the page opens, with its step, Pause and Stop", async () => {
    const api = fakeApi([sim({ status: "running", ...ON_ROAD })]);
    page(api, {}, true);
    await screen.findByText("Step 2 of 4: Street peak, Morning peak");
    const row = consoleRow("Step 2 of 4: Street peak, Morning peak");
    expect(within(row).getByRole("button", { name: "Pause" })).toBeTruthy();
    fireEvent.click(within(row).getByRole("button", { name: "Pause" }));
    await waitFor(() => expect(api.pause).toHaveBeenCalledWith("s1"));
    // Paused: Resume first, and Stop.
    await screen.findByText("Simulation paused.");
    const paused = consoleRow("Simulation paused.");
    expect(within(paused).getByRole("button", { name: "Resume" })).toBeTruthy();
    fireEvent.click(within(paused).getByRole("button", { name: "Stop" }));
    await waitFor(() => expect(api.cancel).toHaveBeenCalledWith("s1"));
    expect(await screen.findByText("Simulation stopped.")).toBeTruthy();
  });

  it("says Waiting before the run is on a step, and Resume goes on with a paused run", async () => {
    const api = fakeApi([sim({ status: "queued" })]);
    page(api, {}, true);
    // A queued run without a step yet.
    await waitFor(() =>
      expect(within(screen.getByRole("log")).getAllByText("Waiting").length).toBeGreaterThan(0),
    );
    api.set(sim({ status: "paused" }));
    fireEvent.click(within(consoleRow("Waiting")).getByRole("button", { name: "Pause" }));
    await screen.findByText("Simulation paused.");
    const row = consoleRow("Simulation paused.");
    fireEvent.click(within(row).getByRole("button", { name: "Resume" }));
    await waitFor(() => expect(api.resume).toHaveBeenCalledWith("s1"));
  });

  it("says a run that failed in a step failed, with Resume and no Stop", async () => {
    const failed = sim({
      status: "failed",
      error: "out of memory",
      result: result({ failed_step: "road:am" }),
    });
    // Followed while it ran, then read again once it failed.
    const api = fakeApi([sim({ status: "running", ...ON_ROAD })]);
    page(api, {}, true);
    await screen.findByText("Step 2 of 4: Street peak, Morning peak");
    api.set(failed);
    await screen.findByText("The run failed: out of memory");
    const row = consoleRow("The run failed: out of memory");
    expect(within(row).getByRole("button", { name: "Resume" })).toBeTruthy();
    expect(within(row).queryByRole("button", { name: "Stop" })).toBeNull();
  });

  it("says a run is complete once it is done", async () => {
    const api = fakeApi([sim({ status: "running", ...ON_ROAD })]);
    page(api, {}, true);
    await screen.findByText("Step 2 of 4: Street peak, Morning peak");
    api.set(sim({ status: "done", result: result() }));
    expect(await screen.findByText("Simulation complete.")).toBeTruthy();
  });

  it("shows the line and its buttons in the page when the console is off, and nothing once it is settled", async () => {
    const api = fakeApi([sim({ status: "running", ...ON_ROAD })]);
    page(api);
    const line = await screen.findByText("Step 2 of 4: Street peak, Morning peak");
    expect(line.getAttribute("role")).toBe("status");
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    await waitFor(() => expect(api.cancel).toHaveBeenCalledWith("s1"));
    await waitFor(() => expect(screen.queryByText("Simulation stopped.")).toBeNull());
    expect(screen.queryByRole("button", { name: "Stop" })).toBeNull();
  });

  it("offers no buttons to a viewer", async () => {
    const api = fakeApi([sim({ status: "running", ...ON_ROAD })]);
    page(api, { canRun: false }, true);
    await screen.findByText("Step 2 of 4: Street peak, Morning peak");
    const row = consoleRow("Step 2 of 4: Street peak, Morning peak");
    expect(within(row).queryByRole("button")).toBeNull();
  });
});

describe("reading the runs again", () => {
  it("reads the list and the followed run while one is going, and stops once none is", async () => {
    const api = fakeApi([sim({ status: "running", ...ON_ROAD })]);
    page(api);
    await screen.findByText("Step 2 of 4: Street peak, Morning peak");
    await waitFor(() => expect(api.list.mock.calls.length).toBeGreaterThan(2));
    expect(api.get).toHaveBeenCalledWith("s1");
    api.set(sim({ status: "done", result: result() }));
    await waitFor(() => expect(screen.queryByText("Step 2 of 4: Street peak, Morning peak")).toBeNull());
    // Once the list too says it is done, nothing is read any more.
    const item = screen.getByRole("button", { name: /^Full simulation · 2027/ });
    await waitFor(() => expect(within(item).getByText("Done")).toBeTruthy());
    const after = api.list.mock.calls.length;
    await new Promise((r) => setTimeout(r, 100));
    expect(api.list.mock.calls.length).toBe(after);
  });

  it("reads once on a ping of the live connection, and only slowly on the timer while it is up", async () => {
    pings.up = true;
    const api = fakeApi([sim({ status: "running", ...ON_ROAD })]);
    page(api);
    await screen.findByText("Step 2 of 4: Street peak, Morning peak");
    await new Promise((r) => setTimeout(r, 80));
    const before = api.list.mock.calls.length;
    // The timer waits 30 s while the connection is up: nothing is read on its own.
    await new Promise((r) => setTimeout(r, 80));
    expect(api.list.mock.calls.length).toBe(before);
    api.set(
      sim({
        status: "running",
        progress: { key: "road:pm", n: 3, total: 4 } as never,
        result: result({
          steps: [{ key: "road:pm", kind: "road", peak: "pm", from_s: 16 * 3600, to_s: 18 * 3600 }],
        }),
      }),
    );
    act(() => ping());
    expect(await screen.findByText("Step 3 of 4: Street peak, Evening peak")).toBeTruthy();
    expect(api.list.mock.calls.length).toBe(before + 1);
  });

  it("reads an opened run that is going, and the panel follows it", async () => {
    // Two runs going: the page follows the first in the list, and the second is opened.
    const api = fakeApi([
      sim({ id: "s1", status: "running", ...ON_ROAD }),
      sim({ id: "s2", status: "running", ...ON_ROAD }),
    ]);
    page(api);
    await screen.findByText("Step 2 of 4: Street peak, Morning peak");
    const items = await screen.findAllByRole("button", { name: /^Full simulation · 2027/ });
    fireEvent.click(items[1]!);
    expect(await screen.findByRole("button", { name: "Close" })).toBeTruthy();
    await waitFor(() => expect(api.get).toHaveBeenCalledWith("s2"));
    api.set(sim({ id: "s2", status: "done", verdict: "works", result: result({ verdict: "works" }) }));
    const panel = screen.getByRole("heading", { level: 2 }).closest("section")!;
    expect((await within(panel).findAllByText("Works as intended")).length).toBeGreaterThan(0);
  });
});

describe("keeping a finished run for the appraisal", () => {
  const results = { load: vi.fn(), save: vi.fn() } as unknown as ResultsApi;

  it("keeps a run with riders seen finishing in the page, once", async () => {
    const api = fakeApi([sim({ status: "running", ...ON_ROAD })]);
    const { rerender } = page(api, { results });
    await screen.findByText("Step 2 of 4: Street peak, Morning peak");
    api.set(sim({ status: "done", result: result() }));
    await waitFor(() => expect(archive.archived).toEqual(["s1"]));
    // What the loads come from changes after: the run is not kept again.
    rerender(
      tabOf(api, { results, loads: { ridership: null, demandRidership: null, ownBoardings: undefined } }),
    );
    await new Promise((r) => setTimeout(r, 80));
    expect(archive.archived).toEqual(["s1"]);
  });

  it("keeps nothing for a run the list says is going but that is done once read", async () => {
    const api = fakeApi([sim({ status: "running", ...ON_ROAD })]);
    // Done by the time the page reads it: it was never seen going in this page.
    api.get.mockImplementation(async (id: string) => sim({ id, status: "done", result: result() }));
    page(api, { results });
    await waitFor(() => expect(api.get).toHaveBeenCalledWith("s1"));
    await waitFor(() => expect(api.list.mock.calls.length).toBeGreaterThan(2));
    expect(archive.archived).toEqual([]);
  });

  it("keeps nothing for a run done before the page opened, one without riders, or for a viewer", async () => {
    const noRiders = { ...ALL, ridership: false };
    const api = fakeApi([
      sim({ id: "s1", status: "done", result: result() }),
      sim({
        id: "s2",
        status: "running",
        ...ON_ROAD,
        simulation: { scope: { kind: "full" }, checks: noRiders, periods: [], street_peaks: [] },
      }),
    ]);
    page(api, { results });
    await screen.findByText("Step 2 of 4: Street peak, Morning peak");
    api.set(
      sim({
        id: "s2",
        status: "done",
        result: result(),
        simulation: { scope: { kind: "full" }, checks: noRiders, periods: [], street_peaks: [] },
      }),
    );
    await waitFor(() => expect(screen.queryByText("Step 2 of 4: Street peak, Morning peak")).toBeNull());
    cleanup();
    const viewer = fakeApi([sim({ status: "running", ...ON_ROAD })]);
    page(viewer, { results, canRun: false });
    await screen.findByText("Step 2 of 4: Street peak, Morning peak");
    viewer.set(sim({ status: "done", result: result() }));
    await waitFor(() => expect(screen.queryByText("Step 2 of 4: Street peak, Morning peak")).toBeNull());
    await new Promise((r) => setTimeout(r, 50));
    expect(archive.archived).toEqual([]);
  });
});

describe("an opened run", () => {
  async function open(api: SimulationsApi, over: Page = {}) {
    page(api, over);
    fireEvent.click((await screen.findAllByRole("button", { name: /^Full simulation · 2027/ }))[0]!);
    await screen.findByRole("button", { name: "Close" });
  }

  it("runs a settled run again, and has no Stop", async () => {
    const api = fakeApi([sim({ status: "done", result: result() })]);
    await open(api);
    expect(screen.queryByRole("button", { name: "Stop" })).toBeNull();
    const again = screen.getByRole("button", { name: "Run again" });
    expect(again.getAttribute("aria-disabled")).toBeNull();
    fireEvent.click(again);
    await waitFor(() => expect(api.rerun).toHaveBeenCalledWith("s1"));
    // Going again: Run again waits until it is stopped, and Stop shows.
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Run again" }).getAttribute("aria-disabled")).toBe("true"),
    );
    expect(screen.getByRole("button", { name: "Run again" }).getAttribute("data-hover-label")).toBe(
      "Run again: Stop it first",
    );
    fireEvent.click(screen.getByRole("button", { name: "Run again" }));
    expect(api.rerun).toHaveBeenCalledTimes(1);
    const panel = screen.getByRole("heading", { level: 2 }).closest("section")!;
    fireEvent.click(within(panel).getByRole("button", { name: "Stop" }));
    await waitFor(() => expect(api.cancel).toHaveBeenCalledWith("s1"));
  });

  it("shows the step it is on, and hides Stop once a stop was asked for", async () => {
    const api = fakeApi([sim({ status: "running", ...ON_ROAD })]);
    await open(api);
    const panel = screen.getByRole("heading", { level: 2 }).closest("section")!;
    expect(within(panel).getByText("Step 2 of 4: Street peak, Morning peak").getAttribute("role")).toBe(
      "status",
    );
    expect(within(panel).getByRole("button", { name: "Stop" })).toBeTruthy();
    cleanup();
    await open(fakeApi([sim({ status: "running", cancelRequested: true, ...ON_ROAD })]));
    const again = screen.getByRole("heading", { level: 2 }).closest("section")!;
    expect(within(again).queryByRole("button", { name: "Stop" })).toBeNull();
  });

  it("asks before Delete: Cancel keeps it, Delete removes it and goes back to the list", async () => {
    const api = fakeApi([
      sim({ id: "s1", status: "done", result: result() }),
      sim({ id: "s2", status: "done", result: result() }),
    ]);
    await open(api);
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    const ask = screen.getByRole("alertdialog", { name: "Delete this run for everyone?" });
    fireEvent.click(within(ask).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(api.remove).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(api.remove).toHaveBeenCalledWith("s1"));
    expect(await screen.findByRole("button", { name: "Run simulation" })).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /^Full simulation · 2027/ })).toHaveLength(1);
  });

  it("closes back to the options", async () => {
    await open(fakeApi([sim({ status: "done", result: result() })]));
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.getByRole("button", { name: "Run simulation" })).toBeTruthy();
  });

  it("says why a paused run waits, and gives the verdict of a done one", async () => {
    await open(fakeApi([sim({ status: "paused", error: "Paused for the server's update" })]));
    expect(screen.getByText("Paused for the server's update").getAttribute("role")).toBe("status");
    expect(screen.getByText("Paused")).toBeTruthy();
    cleanup();
    await open(fakeApi([sim({ status: "done", result: result({ verdict: "works" }) })]));
    expect(screen.getByText("Works as intended")).toBeTruthy();
  });

  it("has no Stop, Run again, Delete or Resume for a viewer", async () => {
    await open(fakeApi([sim({ status: "paused", ...ON_ROAD })]), { canRun: false });
    for (const name of ["Stop", "Run again", "Delete", "Resume"])
      expect(screen.queryByRole("button", { name })).toBeNull();
    expect(screen.getByRole("button", { name: "Close" })).toBeTruthy();
  });

  it("names the scenario the run was of", async () => {
    await open(fakeApi([sim({ status: "done", result: result(), tag: { id: "x", name: "Stage 2" } })]));
    expect(screen.getAllByText("Scenario: Stage 2").length).toBeGreaterThan(0);
  });
});

describe("a street peak of an opened run", () => {
  const PEAK = {
    status: "done" as const,
    result: result({
      steps: [{ key: "road:am", kind: "road", peak: "am", from_s: 7 * 3600, to_s: 9 * 3600 }],
      road: { am: { name: "morning results" } },
      parts: ["road-am"],
    }),
  };

  it("shows its results, the Parquet download and its replay from the saved part", async () => {
    const api = fakeApi([sim(PEAK)]);
    page(api);
    fireEvent.click(await screen.findByRole("button", { name: /^Full simulation · 2027/ }));
    expect(await screen.findByRole("heading", { name: "Street peak, Morning peak" })).toBeTruthy();
    expect(screen.getByTestId("road-results").textContent).toBe("morning results");
    expect(screen.getByTestId("parquet").textContent).toBe("simulation-am");
    const player = screen.getByTestId("player");
    expect(player.getAttribute("data-title")).toBe("Replay");
    await waitFor(() => expect(player.textContent).toBe("loaded"));
    expect(api.part).toHaveBeenCalledWith("s1", "road-am");
  });

  it("has no Parquet download before the run is done, and no replay without its part", async () => {
    const api = fakeApi([sim({ ...PEAK, status: "running", result: { ...PEAK.result!, parts: [] } })]);
    page(api);
    fireEvent.click(await screen.findByRole("button", { name: /^Full simulation · 2027/ }));
    expect(await screen.findByTestId("road-results")).toBeTruthy();
    expect(screen.queryByTestId("parquet")).toBeNull();
    expect(screen.queryByTestId("player")).toBeNull();
  });

  it("loads the replay once while the page draws again", async () => {
    const api = fakeApi([sim({ ...PEAK, status: "running" })]);
    page(api);
    fireEvent.click(await screen.findByRole("button", { name: /^Full simulation · 2027/ }));
    await waitFor(() => expect(screen.getByTestId("player").textContent).toBe("loaded"));
    // The open run is read again and again while it runs.
    const reads = api.get.mock.calls.length;
    await waitFor(() => expect(api.get.mock.calls.length).toBeGreaterThan(reads + 2));
    expect(api.part.mock.calls.filter(([, p]) => p === "road-am")).toHaveLength(1);
  });
});

describe("the movement replay of an opened run", () => {
  const MOVED = (over: Partial<SimulationDetail> = {}) =>
    sim({ status: "done", result: result({ parts: ["movement-weekday"] }), ...over });

  it("replays the weekday of the chosen day at 8:00, from the saved layout and movement", async () => {
    const api = fakeApi([MOVED()]);
    page(api, { streetLines: [LINE] });
    fireEvent.click(await screen.findByRole("button", { name: /^Full simulation · 2027/ }));
    const day = (await screen.findByLabelText("Day")) as HTMLInputElement;
    expect(day.value).toBe("2027-01-15");
    expect(day.min).toBe("2027-01-01");
    expect(day.max).toBe("2028-12-31");
    expect((screen.getByLabelText("Time") as HTMLInputElement).value).toBe("08:00");
    const player = screen.getByTestId("player");
    expect(player.getAttribute("data-start")).toBe(String(8 * 3600));
    await waitFor(() => expect(player.textContent).toContain("loaded"));
    expect(api.part).toHaveBeenCalledWith("s1", "movement-weekday");
    expect(api.topology).toHaveBeenCalledWith("s1");
    const asked = replay.asked[0]!;
    expect(asked.rail).toEqual({
      topology: "saved layout",
      colors: {},
      replay: { part: "movement-weekday" },
    });
    expect(asked.planned).toBe(true);
    // What the server's checks found, and why the trains stopped early.
    expect(screen.getByTestId("replay-checks").textContent).toBe("1");
    expect(player.textContent).toContain("Run stopped early: a train was held too long");
  });

  it("starts the player again at another time, and shows nothing on a day type without movement", async () => {
    const api = fakeApi([MOVED()]);
    page(api);
    fireEvent.click(await screen.findByRole("button", { name: /^Full simulation · 2027/ }));
    fireEvent.change(await screen.findByLabelText("Time"), { target: { value: "17:30" } });
    expect(screen.getByTestId("player").getAttribute("data-start")).toBe(String(17.5 * 3600));
    // 17 Jan 2027 is a Sunday: the run saved only the weekday's movement.
    fireEvent.change(screen.getByLabelText("Day"), { target: { value: "2027-01-17" } });
    expect(screen.queryByTestId("player")).toBeNull();
    expect(screen.getByTestId("replay-checks").textContent).toBe("0");
  });

  it("has no day for a run of one period, and starts at its beginning", async () => {
    const api = fakeApi([
      sim({
        status: "done",
        simulation: {
          scope: { kind: "period", from_s: 16 * 3600, to_s: 18 * 3600 },
          checks: ALL,
          periods: [],
          street_peaks: [],
        },
        result: result({ parts: ["movement-test"] }),
      }),
    ]);
    page(api);
    fireEvent.click(await screen.findByRole("button", { name: /^One period · 16:00/ }));
    expect(await screen.findByLabelText("Time")).toBeTruthy();
    expect(screen.queryByLabelText("Day")).toBeNull();
    expect((screen.getByLabelText("Time") as HTMLInputElement).value).toBe("16:00");
    await waitFor(() => expect(api.part).toHaveBeenCalledWith("s1", "movement-test"));
  });

  it("says the static viewer cannot make the replay", async () => {
    const { NoReplayServer } = await import("../src/features/capacity/replayClient");
    replay.fails = new NoReplayServer();
    page(fakeApi([MOVED()]));
    fireEvent.click(await screen.findByRole("button", { name: /^Full simulation · 2027/ }));
    await waitFor(() =>
      expect(screen.getByTestId("player").textContent).toBe(
        "failed: The replay is made on the server, so the static viewer cannot show it.",
      ),
    );
  });

  it("asks where the vehicles park only when a depot is laid out, and replays without it when that fails", async () => {
    const laidOut = { id: "d1", layout: { lanes: [{}] } } as unknown as SavedDepot;
    page(fakeApi([MOVED()]), { depots: [{ id: "d0" } as unknown as SavedDepot] });
    fireEvent.click(await screen.findByRole("button", { name: /^Full simulation · 2027/ }));
    await waitFor(() => expect(screen.getByTestId("player").textContent).toContain("loaded"));
    expect(parking.asked).toBe(0);
    cleanup();
    parking.fails = true;
    page(fakeApi([MOVED()]), { depots: [laidOut] });
    fireEvent.click(await screen.findByRole("button", { name: /^Full simulation · 2027/ }));
    await waitFor(() => expect(screen.getByTestId("player").textContent).toContain("loaded"));
    expect(parking.asked).toBe(1);
    expect(replay.asked.at(-1)!.parking).toEqual([]);
  });

  it("has no replay section for a run without movement", async () => {
    page(fakeApi([sim({ status: "done", result: result() })]));
    fireEvent.click(await screen.findByRole("button", { name: /^Full simulation · 2027/ }));
    await screen.findByRole("button", { name: "Close" });
    expect(screen.queryByLabelText("Time")).toBeNull();
  });
});

describe("the street peaks of a new run", () => {
  const DEPOT = { id: "d1", layout: { lanes: [] } } as unknown as SavedDepot;

  it("sends the street lines of both peaks with the run, after 30 minutes of service", async () => {
    const api = fakeApi();
    page(api, { streetLines: [LINE], depots: [DEPOT] });
    fireEvent.click(screen.getByRole("button", { name: "Run simulation" }));
    await waitFor(() => expect(api.sent).toHaveLength(1));
    const asked = road.asked[0]!;
    expect(asked).toMatchObject({
      from: 7 * 3600,
      to: 9 * 3600,
      second: { from: 16 * 3600, to: 18 * 3600 },
      warmup: 1800,
      conflicts: true,
      engine: "engine",
      tramsFromRail: true,
    });
    expect(asked.lines).toEqual([LINE]);
    expect(asked.depots).toEqual([DEPOT]);
    expect(api.sent[0]!.scenario).toEqual({ lines: [{ id: "l0" }] });
    expect(api.sent[0]!.simulation.road).toEqual({ warmup_s: 1800, seed: 1 });
  });

  it("sends one period's window and no conflict count when they are off", async () => {
    const api = fakeApi();
    page(api, { streetLines: [LINE] });
    fireEvent.click(screen.getByRole("radio", { name: "One period" }));
    fireEvent.click(screen.getByRole("radio", { name: /^Midday/ }));
    fireEvent.click(screen.getByLabelText("Count vehicle conflicts"));
    fireEvent.click(screen.getByRole("button", { name: "Run simulation" }));
    await waitFor(() => expect(api.sent).toHaveLength(1));
    expect(road.asked[0]).toMatchObject({ from: 11 * 3600, to: 13 * 3600, conflicts: false });
    expect(road.asked[0]!.second).toBeUndefined();
    expect(api.sent[0]!.simulation.checks.conflicts).toBe(false);
  });

  it("sends the plan without passengers when the ridership estimates are off", async () => {
    // The Tables tab's riders give each day type its passengers.
    const tables = { ...TABLES, riders: { l1: [800, 1000, 1200] as [number, number, number] } };
    const api = fakeApi();
    page(api, { streetLines: [LINE], tables });
    fireEvent.click(screen.getByRole("button", { name: "Run simulation" }));
    await waitFor(() => expect(api.sent).toHaveLength(1));
    const withRiders = Object.values(api.sent[0]!.plan.day_types);
    expect(withRiders.length).toBeGreaterThan(0);
    for (const d of withRiders) expect(d.per_day.passengers).toBeGreaterThan(0);
    await waitFor(() =>
      expect((screen.getByRole("button", { name: "Run simulation" }) as HTMLButtonElement).disabled).toBe(
        false,
      ),
    );
    fireEvent.click(screen.getByLabelText("Ridership estimates"));
    fireEvent.click(screen.getByRole("button", { name: "Run simulation" }));
    await waitFor(() => expect(api.sent).toHaveLength(2));
    const days = Object.values(api.sent[1]!.plan.day_types);
    expect(days.length).toBe(withRiders.length);
    for (const d of days) expect(d.per_day.passengers).toBeNull();
    // Everything else of the plan stays.
    expect(days.map((d) => ({ ...d.per_day, passengers: null }))).toEqual(
      withRiders.map((d) => ({ ...d.per_day, passengers: null })),
    );
    expect(api.sent[1]!.simulation.checks.ridership).toBe(false);
  });

  it("sends no scenario when no street line can run", async () => {
    road.lines = 0;
    const api = fakeApi();
    page(api, { streetLines: [LINE] });
    fireEvent.click(screen.getByRole("button", { name: "Run simulation" }));
    await waitFor(() => expect(api.sent).toHaveLength(1));
    expect(api.sent[0]!.scenario).toBeNull();
  });

  it("follows the new run in the console and puts it first in the list", async () => {
    const api = fakeApi([sim({ id: "old", status: "done", result: result() })]);
    page(api, { streetLines: [LINE] }, true);
    await screen.findAllByRole("button", { name: /^Full simulation · 2027/ });
    fireEvent.click(screen.getByRole("button", { name: "Run simulation" }));
    await waitFor(() => expect(api.sent).toHaveLength(1));
    await waitFor(() =>
      expect(within(screen.getByRole("log")).getAllByText("Waiting").length).toBeGreaterThan(0),
    );
    const items = screen.getAllByRole("button", { name: /^Full simulation · 2027/ });
    expect(items).toHaveLength(2);
    expect(within(items[0]!.closest("li")!).getByText("Waiting")).toBeTruthy();
  });
});

describe("a run's comment chosen in the console", () => {
  it("opens that run", async () => {
    const api = fakeApi([sim({ id: "s9", status: "done", result: result() })]);
    page(api);
    await screen.findByRole("button", { name: /^Full simulation · 2027/ });
    act(() => focusCommentObject("simulation-run", "s9"));
    expect(await screen.findByRole("button", { name: "Close" })).toBeTruthy();
    expect(api.get).toHaveBeenCalledWith("s9");
    await waitFor(() => expect(pendingCommentFocus()).toBeNull());
  });
});

describe("the server failing", () => {
  const consoleText = () => screen.getByRole("log").textContent ?? "";

  it("says when the list cannot be read", async () => {
    const api = fakeApi();
    api.list.mockRejectedValueOnce(new Error("list down"));
    page(api, {}, true);
    await waitFor(() => expect(consoleText()).toContain("list down"));
  });

  it("says when a run cannot start, and the Run button works again", async () => {
    const api = fakeApi();
    api.start.mockRejectedValueOnce(new Error("start refused"));
    page(api, { streetLines: [LINE] }, true);
    fireEvent.click(screen.getByRole("button", { name: "Run simulation" }));
    await waitFor(() => expect(consoleText()).toContain("start refused"));
    expect((screen.getByRole("button", { name: "Run simulation" }) as HTMLButtonElement).disabled).toBe(
      false,
    );
  });

  it("says when a run record cannot be read, or a run cannot be opened or paused", async () => {
    const api = fakeApi([sim({ id: "s1", status: "done", result: result() })]);
    api.record.mockRejectedValueOnce(new Error("no record"));
    page(api, {}, true);
    fireEvent.click(await screen.findByRole("button", { name: /^Run record: / }));
    await waitFor(() => expect(consoleText()).toContain("no record"));
    api.get.mockRejectedValueOnce(new Error("cannot open"));
    fireEvent.click(screen.getByRole("button", { name: /^Full simulation · 2027/ }));
    await waitFor(() => expect(consoleText()).toContain("cannot open"));
    expect(screen.queryByRole("button", { name: "Close" })).toBeNull();
  });

  it("says when a pause fails", async () => {
    const api = fakeApi([sim({ status: "running", ...ON_ROAD })]);
    api.pause.mockRejectedValueOnce(new Error("pause refused"));
    page(api, {}, true);
    await screen.findByText("Step 2 of 4: Street peak, Morning peak");
    fireEvent.click(
      within(consoleRow("Step 2 of 4: Street peak, Morning peak")).getByRole("button", { name: "Pause" }),
    );
    await waitFor(() => expect(consoleText()).toContain("pause refused"));
  });
});

describe("viewers and pages without a server", () => {
  it("tell a viewer only Owners and Editors can run", async () => {
    page(fakeApi(), { canRun: false, streetLines: [LINE] });
    expect(screen.queryByRole("button", { name: "Run simulation" })).toBeNull();
    expect(screen.getByText("Only Owners and Editors can start a run.")).toBeTruthy();
    expect(await screen.findByText("Saved simulations")).toBeTruthy();
  });

  it("show only the options without a server", () => {
    page(null, { streetLines: [LINE] });
    expect(screen.getByRole("radio", { name: "Full simulation" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Run simulation" })).toBeNull();
    expect(screen.queryByText("Saved simulations")).toBeNull();
  });

  it("links the simulation years to Preferences", () => {
    const onOpenPreferences = vi.fn();
    page(fakeApi(), { onOpenPreferences });
    fireEvent.click(screen.getByRole("button", { name: "Change in Preferences" }));
    expect(onOpenPreferences).toHaveBeenCalled();
  });
});

describe("a capacity period's crowding on the map", () => {
  const CAP = (id: string, from: number, to: number) => ({
    run: { id },
    lines: [],
    notes: [],
    step: { key: `capacity:${id}`, kind: "capacity", period: id, from_s: from, to_s: to },
  });

  it("shows the first period with loads, then the one picked, then none", async () => {
    archive.loads = { "rail:x": { daily: 10 } };
    const am = CAP("am", 7 * 3600, 9 * 3600);
    const pm = CAP("pm", 16 * 3600, 18 * 3600);
    const api = fakeApi([
      sim({
        status: "done",
        result: result({
          steps: [am.step, pm.step],
          capacity: { am: { run: am.run, lines: [], notes: [] }, pm: { run: pm.run, lines: [], notes: [] } },
        }),
      }),
    ]);
    page(api);
    fireEvent.click(await screen.findByRole("button", { name: /^Full simulation · 2027/ }));
    expect(await screen.findByRole("heading", { name: "Capacity, Morning peak" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Capacity, Evening peak" })).toBeTruthy();
    const amBox = () => screen.getByLabelText(/^Crowding am/) as HTMLInputElement;
    const pmBox = () => screen.getByLabelText(/^Crowding pm/) as HTMLInputElement;
    await waitFor(() => expect(amBox().checked).toBe(true));
    expect(amBox().parentElement!.textContent).toContain("1");
    expect(pmBox().checked).toBe(false);
    fireEvent.click(pmBox());
    expect(pmBox().checked).toBe(true);
    expect(amBox().checked).toBe(false);
    fireEvent.click(pmBox());
    expect(pmBox().checked).toBe(false);
    expect(amBox().checked).toBe(false);
    expect(screen.getAllByTestId("run-results").map((e) => e.textContent)).toEqual(["am", "pm"]);
  });

  it("works out no loads for a run without riders", async () => {
    archive.loads = { "rail:x": { daily: 10 } };
    const am = CAP("am", 7 * 3600, 9 * 3600);
    page(
      fakeApi([
        sim({
          status: "done",
          simulation: {
            scope: { kind: "full" },
            checks: { ...ALL, ridership: false },
            periods: [],
            street_peaks: [],
          },
          result: result({ steps: [am.step], capacity: { am: { run: am.run, lines: [], notes: [] } } }),
        }),
      ]),
    );
    fireEvent.click(await screen.findByRole("button", { name: /^Full simulation · 2027/ }));
    const box = (await screen.findByLabelText(/^Crowding am/)) as HTMLInputElement;
    await new Promise((r) => setTimeout(r, 50));
    expect(vi.mocked(simulationLoads)).not.toHaveBeenCalled();
    expect(box.checked).toBe(false);
    expect(box.parentElement!.textContent).toContain("0");
  });
});
