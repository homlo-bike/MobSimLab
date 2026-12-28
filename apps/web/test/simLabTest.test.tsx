import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  hasFullSimulation,
  RIDERSHIP_PART,
  riderSimulations,
  type NewSimulation,
  type SimulationDetail,
  type SimulationsApi,
} from "../src/features/sim-lab/api";
import { ViewSwitch } from "../src/workspace/WorkspaceTabs";
import { SimulationSection } from "../src/workspace/SimulationSection";
import type { buildDrawnNetwork } from "../src/features/capacity/drawn";
import { replayLayout, SimLabTest } from "../src/features/sim-lab/SimLabTest";
import type { SavedStreetLine } from "../src/features/street-lines/saved";
import { withSimulationYears } from "../src/workspace/calendar";
import { ChecksProvider, useCheckGroups, usePublishChecks, useReportChecks } from "../src/shell/checks";
import type { IssueView, Network } from "../src/features/railways/types";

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
    topology: vi.fn(async () => null),
    record: vi.fn(async (id: string) => ({ format: "mobsimlab-run-record", run: { id } })),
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
    const onCalculate = vi.fn();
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
        onCalculate={onCalculate}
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
    // Run also works out the tabs' results from the scenario as drawn.
    expect(onCalculate).toHaveBeenCalledTimes(1);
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
    fireEvent.click(await screen.findByRole("button", { name: /^Full simulation · 2027/ }));
    expect(await screen.findByRole("button", { name: "Close" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Run simulation" })).toBeNull();
    // Run again waits until the simulation is stopped; Delete asks first.
    expect(screen.getByRole("button", { name: "Run again" }).getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Resume" }));
    await waitFor(() => expect(api.resume).toHaveBeenCalledWith("s1"));
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.getByRole("button", { name: "Run simulation" })).toBeTruthy();
  });

  it("downloads the run record of a settled simulation, and offers none while one runs", async () => {
    const api = fakeApi([sim({ id: "s1", status: "done" }), sim({ id: "s2", status: "running" })]);
    const made: Blob[] = [];
    const url = vi.spyOn(URL, "createObjectURL").mockImplementation((b) => (made.push(b as Blob), "blob:x"));
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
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
    const buttons = await screen.findAllByRole("button", { name: /^Run record: / });
    expect(buttons).toHaveLength(1);
    fireEvent.click(buttons[0]!);
    await waitFor(() => expect(click).toHaveBeenCalled());
    expect(api.record).toHaveBeenCalledWith("s1");
    expect(JSON.parse(await made[0]!.text())).toEqual({ format: "mobsimlab-run-record", run: { id: "s1" } });
    url.mockRestore();
    click.mockRestore();
  });

  it("keeps the steps of a simulation that failed in a step, says why, and resumes it", async () => {
    const result = {
      steps: [],
      steps_done: ["calendar"],
      calendar: null,
      capacity: {},
      road: {},
      parts: [],
      checks: { max_capacity: true, ridership: true, street_peaks: true, conflicts: true },
      // The calendar's verdict, kept with its step: not the failed run's, so it is not shown.
      verdict: "works",
      failed_step: "road:am",
    };
    const failed = sim({
      status: "failed",
      error: "Street peak am failed: an internal check failed (AssertionError)",
      result,
    });
    const api = fakeApi([failed]);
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
    fireEvent.click(await screen.findByRole("button", { name: /^Full simulation · 2027/ }));
    expect((await screen.findByRole("alert")).textContent).toContain("Street peak am failed");
    expect(screen.queryByText("Works as intended")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Resume" }));
    await waitFor(() => expect(api.resume).toHaveBeenCalledWith("s1"));
  });

  it("does not offer Resume for a simulation that failed before any step", async () => {
    const api = fakeApi([sim({ status: "failed", error: "this worker cannot run it" })]);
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
    fireEvent.click(await screen.findByRole("button", { name: /^Full simulation/ }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Resume" })).toBeNull();
  });
});

describe("a railway drawing with errors", () => {
  /** Two stations, one double track between them and one line: enough to try a run. */
  const RAILWAY = {
    origin: [36.3, 33.51],
    mode: "tram",
    stations: [1, 2].map((id) => ({
      id,
      name: `S${id}`,
      x: (id - 1) * 1000,
      y: 0,
      rotation_deg: 0,
      level: "street",
      side_platforms: 0,
      island_platforms: 1,
      platform_length_m: 45,
    })),
    tracks: [
      {
        id: 124,
        name: "",
        start: { type: "station", station: 1, end: 1, tracks: [0, 1] },
        end: { type: "station", station: 2, end: 0, tracks: [0, 1] },
        points: [],
        tracks: 2,
        level: "street",
        power: "auto",
        use: "running",
        bed: "auto",
        lead_start_m: 15,
        lead_end_m: 15,
      },
    ],
    switches: [],
    lines: [
      {
        id: "T1",
        name: "T1",
        color: "#b91c1c",
        stations: [1, 2],
        vehicle: "pesa_swing-120na-warsaw",
        units: 1,
        first_min: 330,
        last_min: 1410,
        peak_headway_min: 12,
        offpeak_headway_min: 15,
      },
    ],
  } as unknown as Network;
  const ERROR: IssueView = {
    severity: "error",
    text: "Curve radius 19 m is below the 20 m minimum for 60 km/h (not enough room between the points).",
    at: null,
    ref_id: 124,
  };

  it("names the errors, and puts them in the Checks list, which had the railway's only once its tool ran (SIM-1)", async () => {
    const api = fakeApi();
    const build = vi.fn(async (...args: Parameters<typeof buildDrawnNetwork>) => {
      args[6]?.([ERROR]);
      return "errors" as const;
    });
    let groups: ReturnType<typeof useCheckGroups> = [];
    function Groups() {
      groups = useCheckGroups();
      return null;
    }
    render(
      <ChecksProvider>
        <Groups />
        <SimLabTest
          api={api}
          canRun
          railway={RAILWAY}
          preferences={PREFS}
          tables={TABLES}
          currency={null}
          buildDrawn={build as unknown as typeof buildDrawnNetwork}
          today={TODAY}
        />
      </ChecksProvider>,
    );
    fireEvent.click(screen.getByLabelText("Simulate street peaks"));
    fireEvent.click(screen.getByRole("button", { name: "Run simulation" }));
    await waitFor(() => expect(screen.getByTestId("drawn-errors").textContent).toContain(ERROR.text));
    expect(api.sent).toHaveLength(0);
    // The "Building the railway…" status ends with the refusal, so Run can be pressed again.
    await waitFor(() =>
      expect((screen.getByRole("button", { name: "Run simulation" }) as HTMLButtonElement).disabled).toBe(
        false,
      ),
    );
    const rail = groups.find((g) => g.source === "rail");
    expect(rail?.live).toBe(false);
    expect(rail?.items.map((i) => [i.severity, i.text, i.rule])).toEqual([["error", ERROR.text, undefined]]);
  });

  it("leaves the railway tool's errors when a run does not build the railway (no line ready, code review)", async () => {
    const api = fakeApi();
    let groups: ReturnType<typeof useCheckGroups> = [];
    function Probe() {
      groups = useCheckGroups();
      return null;
    }
    function Tool() {
      usePublishChecks("rail", "Railway", [{ severity: "error", text: "old error", drawing: true }]);
      return null;
    }
    const tree = (tool: boolean) => (
      <ChecksProvider>
        <Probe />
        {tool && <Tool />}
        <SimLabTest
          api={api}
          canRun
          railway={{ ...RAILWAY, lines: [] }}
          preferences={PREFS}
          tables={TABLES}
          currency={null}
          streetLines={[LINE]}
          today={TODAY}
        />
      </ChecksProvider>
    );
    const { rerender } = render(tree(true));
    rerender(tree(false));
    fireEvent.click(screen.getByLabelText("Simulate street peaks"));
    fireEvent.click(screen.getByRole("button", { name: "Run simulation" }));
    await waitFor(() => expect(api.sent).toHaveLength(1));
    expect(groups.find((g) => g.source === "rail")?.items.map((i) => i.text)).toEqual(["old error"]);
  });

  it("keeps the tool's last warnings, and takes the errors back once a run builds without them (code review)", async () => {
    const warning = {
      severity: "warning" as const,
      text: "Curve radius 33 m is below the recommended 50 m.",
    };
    let report: ReturnType<typeof useReportChecks> = () => {};
    let groups: ReturnType<typeof useCheckGroups> = [];
    function Probe() {
      groups = useCheckGroups();
      report = useReportChecks();
      return null;
    }
    function Tool() {
      usePublishChecks("rail", "Railway", [
        { severity: "error", text: "old error", drawing: true },
        { severity: "error", text: "network check error" },
        warning,
      ]);
      return null;
    }
    const { rerender } = render(
      <ChecksProvider>
        <Probe />
        <Tool />
      </ChecksProvider>,
    );
    // The tool closes: its checks stay, not live.
    rerender(
      <ChecksProvider>
        <Probe />
      </ChecksProvider>,
    );
    act(() => report("rail", "Railway", [{ severity: "error", text: ERROR.text }]));
    expect(groups.find((g) => g.source === "rail")?.items.map((i) => i.text)).toEqual([
      ERROR.text,
      "network check error",
      warning.text,
    ]);
    act(() => report("rail", "Railway", []));
    expect(groups.find((g) => g.source === "rail")?.items.map((i) => i.text)).toEqual([
      "network check error",
      warning.text,
    ]);
  });
});

describe("a finished simulation's capacity period", () => {
  it("lists what to improve above the line cards (lost in the Sim Lab rework)", async () => {
    const planned = {
      headway_s: 300,
      per_hour: 12,
      unplaced: 4,
      trips: 20,
      consumption: 0.7,
      terminal: "Westpark",
      terminal_share: 0.5,
      bottleneck: "t1#0",
      bottleneck_share: 0.7,
      theoretical_per_hour: 14,
      limit_per_hour: 12,
      punctuality: 1,
      max_delay_s: 0,
      knock_on_s: 0,
      disturbed_punctuality: 1,
      residual_delay_s: 0,
      stable: true,
      problems: [],
      verdict: "not_enough_capacity",
    };
    const done = sim({
      status: "done",
      result: {
        steps: [{ key: "capacity:am", kind: "capacity", period: "am", from_s: 7 * 3600, to_s: 9 * 3600 }],
        steps_done: ["capacity:am"],
        calendar: null,
        capacity: {
          am: {
            run: {
              params: { from_s: 7 * 3600, to_s: 9 * 3600, occupancy_limit_share: 0.85 },
              verdict: "not_enough_capacity",
              lines: [],
              fleet: { trips: 20, vehicles: 4, peak_out: 4, reserve: 1, routes_locked: 0 },
              issues: [],
            },
            lines: [{ info: { id: "M1", name: "M1", bands: [] }, planned, sweep: [], sweeping: false }],
            notes: [],
          },
        } as never,
        road: {},
        parts: [],
        checks: { max_capacity: false, ridership: false, street_peaks: false, conflicts: false },
        verdict: null,
      },
    });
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
    fireEvent.click(await screen.findByRole("button", { name: /^Full simulation · 2027/ }));
    const advice = await screen.findByRole("region", { name: "What to improve" });
    expect(advice.textContent).toContain("M1: trips that do not fit on the track: 4");
  });
});

describe("a finished simulation's Ridership step", () => {
  const result = (over: Record<string, unknown>) => ({
    steps: [{ key: "ridership", kind: "ridership" }],
    steps_done: ["ridership"],
    calendar: null,
    capacity: {},
    road: {},
    parts: [],
    checks: { max_capacity: false, ridership: true, street_peaks: false, conflicts: false },
    verdict: null,
    ...over,
  });
  const open = async (r: Record<string, unknown>) => {
    render(
      <SimLabTest
        api={fakeApi([sim({ status: "done", result: r as never })])}
        canRun
        railway={null}
        preferences={PREFS}
        tables={TABLES}
        currency={null}
        today={TODAY}
      />,
    );
    fireEvent.click(await screen.findByRole("button", { name: /^Full simulation · 2027/ }));
  };

  it("says the day's trips and how many go by public transport", async () => {
    await open(
      result({
        ridership: {
          zones_count: 144,
          totals: { trips: 125000.4, by_mode: { car: 70000, transit: 30000, walk: 20000, cycle: 5000 } },
          quick: { zones_given: 576, zones: 144 },
        },
      }),
    );
    expect(
      await screen.findByText(
        /Quick estimate: 125,000 trips a day, 30,000 of them by public transport \(144 zones/,
      ),
    ).toBeTruthy();
  });

  it("says why the demand model did not run", async () => {
    await open(result({ steps: [], steps_done: [], ridership: null, ridership_note: "no zones" }));
    expect(await screen.findByText("Ridership was not modelled: no zones.")).toBeTruthy();
  });
});

describe("the project's riders from its simulations", () => {
  it("come from the newest finished full simulation asked for riders, never from a test of one period", () => {
    const full = (id: string, finishedAt: string, ridership = true) =>
      sim({ id, status: "done", finishedAt }, {
        simulation: {
          scope: { kind: "full" },
          checks: { max_capacity: true, ridership, street_peaks: true, conflicts: true },
          periods: [],
          street_peaks: [],
        },
      } as unknown as NewSimulation);
    const period = sim({ id: "p", status: "done", finishedAt: "2026-12-09T00:00:00Z" }, {
      simulation: {
        scope: { kind: "period", from_s: 0, to_s: 3600 },
        checks: { max_capacity: true, ridership: true, street_peaks: true, conflicts: true },
        periods: [],
        street_peaks: [],
      },
    } as unknown as NewSimulation);
    const list = [
      full("old", "2026-12-01T00:00:00Z"),
      period,
      full("new", "2026-12-05T00:00:00Z"),
      full("off", "2026-12-07T00:00:00Z", false),
      sim({ id: "going", status: "running" }),
    ];
    // Only runs of the scenario shown count: switching scenario switches to that scenario's runs, and runs from
    // before tags count for none.
    const tag = (id: string) => ({ tag: { id, name: id } });
    const tagged = [
      ...list.map((r) => ({ ...r, ...tag("default") })),
      { ...full("b1", "2026-12-08T00:00:00Z"), ...tag("b") },
      full("untagged", "2026-12-09T00:00:00Z"),
    ];
    expect(riderSimulations(tagged, "default").map((r) => r.id)).toEqual(["new", "old"]);
    expect(riderSimulations(tagged, "b").map((r) => r.id)).toEqual(["b1"]);
    expect(riderSimulations(tagged, "c")).toEqual([]);
    expect(RIDERSHIP_PART).toMatch(/^[a-z]+-[a-z0-9_]{1,40}$/);
  });
});

describe("the Journey view", () => {
  it("opens once a full simulation has finished", async () => {
    const period = sim({ id: "p", status: "done" }, {
      simulation: {
        scope: { kind: "period", from_s: 0, to_s: 3600 },
        checks: { max_capacity: true, ridership: true, street_peaks: true, conflicts: true },
        periods: [],
        street_peaks: [],
      },
    } as unknown as NewSimulation);
    expect(hasFullSimulation([sim({ status: "running" }), period])).toBe(false);
    expect(hasFullSimulation([sim({ status: "done" })])).toBe(true);
    // The Test tab tells the page what is saved, once it has read the list.
    const onSaved = vi.fn();
    render(
      <SimLabTest
        api={fakeApi([sim({ status: "done" })])}
        canRun
        railway={null}
        preferences={PREFS}
        tables={TABLES}
        currency={null}
        today={TODAY}
        onSaved={onSaved}
      />,
    );
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(onSaved.mock.calls.every(([l]) => hasFullSimulation(l))).toBe(true);
  });

  it("cannot be chosen before then, and says why", () => {
    const onChoose = vi.fn();
    render(
      <ViewSwitch
        label="Sim Lab"
        onChoose={onChoose}
        views={[
          { id: "test", label: "Test", chosen: true },
          { id: "journey", label: "Journey", chosen: false, disabled: "Run a full simulation first." },
        ]}
      />,
    );
    const tab = screen.getByRole("tab", { name: "Journey" });
    expect(tab.getAttribute("aria-disabled")).toBe("true");
    expect(tab.dataset.hoverLabel).toBe("Run a full simulation first.");
    fireEvent.click(tab);
    expect(onChoose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("tab", { name: "Test" }));
    expect(onChoose).toHaveBeenCalledWith("test");
  });
});

describe("walking and changing in Project preferences", () => {
  it("shows the planner's values and saves the project's own", () => {
    const onPreferences = vi.fn();
    render(<SimulationSection preferences={PREFS} editable onPreferences={onPreferences} />);
    expect(screen.getByRole("heading", { name: "Walking and changing" })).toBeTruthy();
    const access = screen.getByLabelText("Longest walk to a stop (m)") as HTMLInputElement;
    expect(access.value).toBe("1000");
    fireEvent.change(access, { target: { value: "800" } });
    expect(onPreferences.mock.calls.at(-1)![0].values["journey.max_access_m"]).toBe(800);
    // Back to the planner's own value: the project's goes.
    fireEvent.change(screen.getByLabelText("Most vehicles"), { target: { value: "5" } });
    expect(onPreferences.mock.calls.at(-1)![0].values["journey.max_rides"]).toBeUndefined();
  });
});

describe("the track layout a simulation's replay draws on", () => {
  it("takes the layout saved with the run and builds nothing", async () => {
    const build = vi.fn(async () => "errors" as const);
    const api = { topology: vi.fn(async () => '{"sections":[]}') };
    expect(await replayLayout(api, "s1", build)).toBe('{"sections":[]}');
    expect(api.topology).toHaveBeenCalledWith("s1");
    expect(build).not.toHaveBeenCalled();
  });

  it("builds the drawing when the run has no saved layout, or the server cannot send it", async () => {
    const built = { topology: '{"built":true}' } as unknown as Awaited<ReturnType<typeof buildDrawnNetwork>>;
    const build = vi.fn(async () => built);
    expect(await replayLayout({ topology: async () => null }, "s1", build)).toBe('{"built":true}');
    expect(
      await replayLayout({ topology: async () => Promise.reject(new Error("offline")) }, "s1", build),
    ).toBe('{"built":true}');
    expect(build).toHaveBeenCalledTimes(2);
  });

  it("has no layout when the drawing has errors and none was saved", async () => {
    expect(await replayLayout({ topology: async () => null }, "s1", async () => "errors")).toBeNull();
  });
});
