import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { buildReplay, type ReplayInput } from "../src/features/capacity/replayBuild";
import type { ReplayProblem } from "../src/features/capacity/replayFixes";
import {
  SimulationFindingsProvider,
  useSimulationFindings,
} from "../src/features/capacity/simulationFindings";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CapacityRun, explain, practicalMaximum } from "../src/features/capacity/CapacityRun";
import { buildDrawnNetwork } from "../src/features/capacity/drawn";
import type { RunsApi, SavedRunDetail } from "../src/features/capacity/server";
import type { CapacityEngine, CapacityRun as Run, EngineLoader, Point } from "../src/features/capacity/types";
import { engineLines } from "../src/features/railways/serviceLines";
import type { Network, RailEngine, RailView } from "../src/features/railways/types";
import { consoleText, withConsole } from "./console";
import { renderWithJobs } from "./withJobs";

afterEach(cleanup);

const H = 3600;

function point(over: Partial<Point> = {}): Point {
  return {
    headway_s: 300,
    per_hour: 12,
    unplaced: 0,
    consumption: 0.72,
    terminal: "Westpark",
    terminal_share: 0.85,
    bottleneck: "wp1#0",
    bottleneck_share: 0.85,
    theoretical_per_hour: 14.1,
    limit_per_hour: 12,
    punctuality: 1,
    max_delay_s: 0,
    knock_on_s: 4,
    disturbed_punctuality: 0.98,
    residual_delay_s: 0,
    stable: true,
    problems: [],
    verdict: "near_limit",
    ...over,
  };
}

function run(p: Point): Run {
  return {
    params: {
      from_s: 7 * H,
      to_s: 9 * H,
      warmup_s: 1800,
      recovery_s: 1800,
      min_buffer_s: 20,
      occupancy_limit_share: 0.85,
      spare_share: 0.15,
      late_threshold_s: 120,
      stability_runs: 8,
      delayed_share: 0.2,
      primary_delay_mean_s: 45,
      primary_delay_max_s: 180,
      residual_delay_s: 30,
      seed: 1,
    },
    verdict: p.verdict,
    lines: [{ line: "M1", name: "M1", planned: p }],
    fleet: { trips: 66, vehicles: 4, peak_out: 4, reserve: 1, routes_locked: 602 },
    issues: [],
  };
}

function fakeLoader(): { loader: EngineLoader; engine: CapacityEngine } {
  const engine: CapacityEngine = {
    lines: vi.fn(async () => [
      { id: "M1", name: "M1", bands: [{ from_s: 6.5 * H, to_s: 9 * H, headway_s: 300 }] },
    ]),
    notes: vi.fn(async () => []),
    run: vi.fn(async () => run(point())),
    sweepHeadways: vi.fn(async () => [240, 180]),
    sweepPoint: vi.fn(async (_p, _l, h: number) =>
      point({ headway_s: h, per_hour: 3600 / h, unplaced: 1, verdict: "not_enough_capacity" }),
    ),
    replay: vi.fn(async () => ({
      begin: 6.5 * H,
      frame_s: 10,
      frames: 2,
      tracks: [["s1", 0]] as [string, number][],
      lines: [["M1", "M1"]] as [string, string][],
      trains: [{ vehicle: 0, line: 0, s: [0, 10, 0, 0, 20, 36], st: [] }],
      stopped: null,
    })),
    dispose: vi.fn(),
  };
  return { loader: vi.fn(async () => engine), engine };
}

describe("capacity run helpers", () => {
  it("takes the highest frequency that works as the practical maximum", () => {
    expect(
      practicalMaximum([
        point(),
        point({ per_hour: 15, verdict: "not_enough_capacity" }),
        point({ per_hour: 10, verdict: "works" }),
      ]),
    ).toBe(12);
    expect(practicalMaximum([point({ verdict: "delays_pile_up" })])).toBeNull();
  });

  it("explains a verdict in a sentence", () => {
    expect(explain(point(), 0.85)).toContain("Westpark terminal platforms, in use 85 %");
    expect(explain(point({ unplaced: 2 }), 0.85)).toBe("2 trips could not be given a conflict-free path.");
    expect(explain(point({ stable: false, residual_delay_s: 75 }), 0.85)).toContain("75 s late on average");
  });
});

const METRO_TRAIN = "alstom_metropolis-amsterdam-m5-6-car";

/** A two-station metro drawn in the railway tool, with line M1 (and M2, which has one stop only). */
function drawn(): Network {
  const station = (id: number, x: number) => ({
    id,
    name: `S${id}`,
    x,
    y: 0,
    rotation_deg: 0,
    level: "street" as const,
    side_platforms: 2,
    island_platforms: 0,
    platform_length_m: 120,
  });
  const line = (id: string, stations: number[]) => ({
    id,
    name: id,
    color: "#0055aa",
    stations,
    vehicle: METRO_TRAIN,
    units: 1,
    first_min: 300,
    last_min: 1440,
    peak_headway_min: 5,
    offpeak_headway_min: 10,
  });
  return {
    origin: [4.9, 52.37],
    mode: "metro",
    stations: [station(1, 0), station(2, 2000)],
    tracks: [
      {
        id: 10,
        name: "Main",
        start: { type: "station", station: 1, end: 1, tracks: [0, 1] },
        end: { type: "station", station: 2, end: 0, tracks: [0, 1] },
        points: [],
        tracks: 2,
        level: "street",
        power: "auto",
        use: "running",
        bed: "auto",
        lead_start_m: 30,
        lead_end_m: 30,
      },
    ],
    switches: [],
    lines: [line("M1", [1, 2]), line("M2", [1])],
  } as Network;
}

function fakeRail(errors = 0): { loadRail: () => Promise<RailEngine>; engine: RailEngine } {
  const view = { counts: { errors, warnings: 0, track_km: 2, route_km: 2 } } as RailView;
  const engine = {
    build: vi.fn(() => view),
    topology: vi.fn(() => ({ version: 1, parts: [] })),
    dispose: vi.fn(),
  } as unknown as RailEngine;
  return { loadRail: vi.fn(async () => engine), engine };
}

describe("drawn railway for the test", () => {
  it("gives the topology and the service lines ready to publish", async () => {
    const { loadRail, engine } = fakeRail();
    const net = await buildDrawnNetwork(drawn(), loadRail);
    if (typeof net === "string") throw new Error(net);
    expect(JSON.parse(net.topology)).toEqual({ version: 1, parts: [] });
    const lines = JSON.parse(net.lines).service_lines;
    expect(lines.map((l: { id: string }) => l.id)).toEqual(["M1"]);
    expect(lines[0].stations).toEqual(["st1", "st2"]);
    expect(lines[0].peak_headway_s).toBe(300);
    expect(engine.dispose).toHaveBeenCalled();
  });

  it("plans the lines away from the page to say which cannot run, so a large network leaves the page free", async () => {
    // Planned in the page, the Syria N1 network held it for over a minute: the page missed the server's heartbeats,
    // every calculation on the server stopped and started again, and the project never finished opening.
    const { loadRail, engine } = fakeRail();
    const inPage = vi.fn(() => {
      throw new Error("planned in the page");
    });
    const away = vi.fn(async () => ({
      lines: [{ id: "M1", trips: 0, issues: ["the train stalls on a gradient too steep for it"] }],
    }));
    Object.assign(engine, { publishLines: inPage, publishLinesInWorker: away });
    const net = await buildDrawnNetwork(drawn(), loadRail);
    if (typeof net === "string") throw new Error(net);
    expect(away).toHaveBeenCalledTimes(1);
    expect(inPage).not.toHaveBeenCalled();
    expect(net.cannotRun).toHaveLength(1);
    expect(net.cannotRun[0]).toContain("M1");
  });

  it("says what is missing", async () => {
    expect(await buildDrawnNetwork(null)).toBe("noTrack");
    expect(await buildDrawnNetwork({ ...drawn(), lines: [] })).toBe("noLines");
    expect(await buildDrawnNetwork(drawn(), fakeRail(2).loadRail)).toBe("errors");
  });
});

/** The drawn railway and a fake build of it, for a panel that tests what is drawn. */
const BUILT = { topology: "{}", lines: '{"service_lines":[]}', cannotRun: [] };
const drawnProps = () => ({ railway: drawn(), buildDrawn: vi.fn(async () => BUILT) });

describe("capacity run panel", () => {
  it("always tests the railway drawn in the project, with no choice of network", async () => {
    const { loader, engine } = fakeLoader();
    const buildDrawn = vi.fn(async () => BUILT);
    renderWithJobs(<CapacityRun loadEngine={loader} railway={drawn()} buildDrawn={buildDrawn} />);
    expect(screen.queryByRole("radiogroup", { name: "Network" })).toBeNull();
    expect(screen.queryByText("Example metro")).toBeNull();
    expect(screen.queryByText("From files")).toBeNull();
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "Run the test" }));
    await screen.findByTestId("capacity-result");
    expect(loader).toHaveBeenCalledWith({ topology: BUILT.topology, lines: BUILT.lines });
    expect(engine.run).toHaveBeenCalled();
    // The same drawing is not built again.
    fireEvent.click(screen.getByRole("button", { name: "Run again" }));
    await waitFor(() => expect(engine.run).toHaveBeenCalledTimes(2));
    expect(buildDrawn).toHaveBeenCalledTimes(1);
  });

  it("makes trains stand longer at busy stations when the passenger loads are on", async () => {
    const { loader } = fakeLoader();
    const railway = drawn();
    const buildDrawn = vi.fn(async () => ({
      topology: "{}",
      lines: JSON.stringify({ service_lines: engineLines(railway) }),
      cannotRun: [],
    }));
    renderWithJobs(
      <CapacityRun
        loadEngine={loader}
        railway={railway}
        buildDrawn={buildDrawn}
        ridership={{ timetable: null, regions: [], prefs: undefined, doc: null, country: null }}
        loadRidership={async () => ({ zones: [], notes: [] })}
        ownBoardings={{ S1: 400000, S2: 400000 }}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Run the test" }));
    const result = await screen.findByTestId("capacity-result");
    const sent = JSON.parse((loader as ReturnType<typeof vi.fn>).mock.calls[0]![0].lines).service_lines;
    const dwells = sent[0].stop_dwells_s as number[];
    expect(dwells).toHaveLength(2);
    expect(dwells.every((d) => d > 20)).toBe(true);
    await waitFor(() => expect(within(result).getByText(/Trains stand up to/)).toBeTruthy());
    expect(within(result).getByText(/Trains stand longer where many people board and alight/)).toBeTruthy();
  });

  it("explains why the drawn railway cannot be tested", async () => {
    const { loader } = fakeLoader();
    renderWithJobs(<CapacityRun loadEngine={loader} railway={{ ...drawn(), lines: [] }} />);
    expect(screen.getByText(/No service line is ready to test/)).toBeTruthy();
    expect((screen.getByRole("button", { name: "Run the test" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("reports errors in the drawn railway", async () => {
    const { loader } = fakeLoader();
    renderWithJobs(
      withConsole(<CapacityRun loadEngine={loader} railway={drawn()} buildDrawn={async () => "errors"} />),
    );
    fireEvent.click(screen.getByRole("button", { name: "Run the test" }));
    await waitFor(() => expect(consoleText()).toContain("The drawn railway has errors"));
    expect(loader).not.toHaveBeenCalled();
  });

  it("runs the drawn lines in the morning peak and sweeps other frequencies", async () => {
    const { loader, engine } = fakeLoader();
    renderWithJobs(<CapacityRun loadEngine={loader} {...drawnProps()} />);
    fireEvent.click(screen.getByRole("button", { name: "Run the test" }));
    const result = await screen.findByTestId("capacity-result");
    expect(loader).toHaveBeenCalledWith({ topology: BUILT.topology, lines: BUILT.lines });
    expect(engine.run).toHaveBeenCalledWith({ from_s: 7 * H, to_s: 9 * H });
    expect(within(result).getAllByText("Works, close to the limit").length).toBeGreaterThan(0);
    await waitFor(() => expect(screen.getByText("Works up to 12 trains an hour each way")).toBeTruthy());
    expect(engine.sweepPoint).toHaveBeenCalledTimes(2);
    expect(screen.getAllByText("1 trip does not fit").length).toBe(2);
    // The job's line goes once the run has ended; on a slow machine a moment after the results show.
    await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
  });

  it("offers the replay of the run on the map, from the drawn railway's trains", async () => {
    const { loader, engine } = fakeLoader();
    const topology = JSON.stringify({
      origin: [8, 47],
      sections: [
        {
          id: "s1",
          length_m: 100,
          geometry: [
            [0, 0],
            [100, 0],
          ],
        },
      ],
    });
    // The server's replay engine, here in the test: the rail engine's replay comes from the fake engine.
    // One problem found, about a planned rail line: it goes to the plan too.
    const found: ReplayProblem = {
      kind: "tooFast",
      vehicle: "S1 1",
      t: 8 * H,
      at: null,
      fixed: true,
      detail: "",
      plan: ["rail:s1"],
    };
    const makeReplay = vi.fn(async (input: ReplayInput) => {
      const out = buildReplay({
        ...input,
        rail: input.rail && { ...input.rail, replay: await engine.replay({}, 2) },
      });
      return { ...out, problems: [found] };
    });
    function Findings() {
      return <span>{`plan findings ${useSimulationFindings().length}`}</span>;
    }
    renderWithJobs(
      <SimulationFindingsProvider>
        <CapacityRun
          loadEngine={loader}
          railway={drawn()}
          buildDrawn={vi.fn(async () => ({ ...BUILT, topology }))}
          makeReplay={makeReplay}
          fetchHeights={async (pts) => pts.map(() => 0)}
        />
        <Findings />
      </SimulationFindingsProvider>,
    );
    expect(screen.getByText("plan findings 0")).toBeTruthy();
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "Run the test" }));
    const replay = await screen.findByRole("heading", { name: "Replay on the map" });
    // The replay is made on the server from the network the run loaded, for the period of the run.
    await waitFor(() => expect(makeReplay).toHaveBeenCalled());
    const input = makeReplay.mock.calls[0]![0];
    expect(input.rail?.topology).toBe(topology);
    expect(input.rail?.lines).toBeTruthy();
    expect(input.railParams).toMatchObject({ from_s: 7 * H, to_s: 9 * H });
    expect(input.planned).toBe(false);
    const box = replay.closest("section")!;
    await waitFor(() => expect(within(box).getByRole("button", { name: "Play" })).toBeTruthy());
    expect(within(box).getByText(/All drawn lines move together on one clock/)).toBeTruthy();
    expect(screen.getByText("plan findings 1")).toBeTruthy();
  });

  it("runs another period and refuses an end before the start", async () => {
    const { loader, engine } = fakeLoader();
    renderWithJobs(withConsole(<CapacityRun loadEngine={loader} {...drawnProps()} />));
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("radio", { name: /Midday/ }));
    fireEvent.click(screen.getByRole("button", { name: "Run the test" }));
    await screen.findByTestId("capacity-result");
    expect(engine.run).toHaveBeenCalledWith({ from_s: 11 * H, to_s: 13 * H });
    expect(engine.sweepPoint).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("radio", { name: "Other" }));
    fireEvent.change(screen.getByLabelText("From"), { target: { value: "10:00" } });
    fireEvent.change(screen.getByLabelText("To"), { target: { value: "09:00" } });
    fireEvent.click(screen.getByRole("button", { name: "Run again" }));
    await waitFor(() => expect(consoleText()).toContain("the end after the start"));
  });

  it("shows an engine error", async () => {
    const loader: EngineLoader = async () => {
      throw new Error("not a lines file: expected value");
    };
    renderWithJobs(withConsole(<CapacityRun loadEngine={loader} {...drawnProps()} />));
    fireEvent.click(screen.getByRole("button", { name: "Run the test" }));
    await waitFor(() => expect(consoleText()).toContain("not a lines file"));
  });
});

describe("capacity runs on the server", () => {
  const AM = { from_s: 7 * H, to_s: 9 * H };
  const saved = (over: Partial<SavedRunDetail> = {}): SavedRunDetail => ({
    id: "r1",
    kind: "capacity",
    status: "queued",
    network: { kind: "example" },
    params: AM,
    sweep: true,
    verdict: null,
    error: null,
    cancelRequested: false,
    createdBy: { id: "u1", displayName: "Alice" },
    createdAt: "2026-11-16T08:00:00.000Z",
    startedAt: null,
    finishedAt: null,
    progress: null,
    result: null,
    ...over,
  });
  const result = (): SavedRunDetail["result"] => ({
    notes: [],
    run: run(point()),
    lines: [
      {
        info: { id: "M1", name: "M1", bands: [] },
        planned: point(),
        sweep: [point({ headway_s: 240, per_hour: 15, unplaced: 1, verdict: "not_enough_capacity" })],
        sweeping: false,
      },
    ],
  });

  function fakeRuns(states: SavedRunDetail[], list: SavedRunDetail[] = []): RunsApi {
    let i = 0;
    const next = () => states[Math.min(i++, states.length - 1)]!;
    return {
      list: vi.fn(async () => list),
      get: vi.fn(async () => next()),
      start: vi.fn(async () => states[0]!),
      cancel: vi.fn(async () => ({ ...states[0]!, cancelRequested: true, status: "running" as const })),
      rerun: vi.fn(async () => ({ ...states[0]!, status: "queued" as const, result: null, verdict: null })),
      remove: vi.fn(async () => undefined),
    };
  }

  it("starts the run on the server, follows it and shows the saved result", async () => {
    const { loader } = fakeLoader();
    const runs = fakeRuns([
      saved(),
      saved({
        status: "running",
        progress: { step: "sweeping", line: "M1", headway_s: 240, n: 1, total: 2 },
      }),
      saved({ status: "done", verdict: "near_limit", result: result() }),
    ]);
    renderWithJobs(<CapacityRun loadEngine={loader} runs={runs} canRun pollMs={10} {...drawnProps()} />);
    expect(await screen.findByText("No saved runs in this project yet.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Run on the server and save" }));
    await waitFor(() =>
      expect(runs.start).toHaveBeenCalledWith(
        expect.objectContaining({ kind: "files", topology: "{}" }),
        AM,
        true,
      ),
    );
    // The browser's engine is not used for a run on the server.
    expect(loader).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(screen.getByTestId("console-job").textContent).toContain("Waiting for the server"),
    );
    await screen.findByText("Trying M1 every 4 min (1 of 2)…");
    const shown = await screen.findByTestId("capacity-result");
    expect(within(shown).getAllByText("Works, close to the limit").length).toBeGreaterThan(0);
    expect(screen.getByText("1 trip does not fit")).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
  });

  it("qualifies On time and Delays by the trips that ran when planned trips were left out", async () => {
    const { loader } = fakeLoader();
    const line = (id: string, planned: Point) => ({
      info: { id, name: id, bands: [] },
      planned,
      sweep: [],
      sweeping: false,
    });
    const bad = { verdict: "not_enough_capacity" as const, punctuality: 1, disturbed_punctuality: 1 };
    const done = saved({
      status: "done",
      verdict: "not_enough_capacity",
      result: {
        notes: [],
        run: run(point(bad)),
        lines: [
          line("T2", point({ ...bad, unplaced: 33, trips: 7 })),
          line("T1", point({ ...bad, unplaced: 40, trips: 0 })),
          line("T9", point({ ...bad, unplaced: 2 })),
        ],
      },
    });
    const runs = fakeRuns([done], [done]);
    renderWithJobs(<CapacityRun loadEngine={loader} runs={runs} />);
    const list = await screen.findByRole("region", { name: "Saved runs" });
    fireEvent.click(within(list).getAllByRole("button")[0]!);
    const t2 = await screen.findByRole("article", { name: "Line T2" });
    // The on-time share and the delays are of the trips that ran, and say so.
    expect(within(t2).getByText("100 %")).toBeTruthy();
    expect(within(t2).getAllByText("Trips that ran: 7 of 40 planned (18 %), 33 left out")).toHaveLength(1);
    // A line that ran no trip has nothing to be on time with.
    const t1 = screen.getByRole("article", { name: "Line T1" });
    expect(within(t1).queryByText("100 %")).toBeNull();
    expect(within(t1).queryByText("Die out")).toBeNull();
    expect(within(t1).getAllByText("–")).toHaveLength(2);
    expect(within(t1).getAllByText("None of the 40 planned trips ran")).toHaveLength(1);
    // A run saved before the trips that ran were counted still says trips were left out.
    const t9 = screen.getByRole("article", { name: "Line T9" });
    expect(within(t9).getAllByText("2 trips do not fit")).toHaveLength(1);
  });

  it("starts the drawn railway on the server with its built topology and service lines", async () => {
    const { loader } = fakeLoader();
    const runs = fakeRuns([saved()]);
    const buildDrawn = vi.fn(async () => ({
      topology: '{"t":1}',
      lines: '{"service_lines":[]}',
      cannotRun: ["R1 has no trains: the train stalls on a gradient too steep for it"],
    }));
    renderWithJobs(
      <CapacityRun
        loadEngine={loader}
        runs={runs}
        canRun
        pollMs={10}
        railway={drawn()}
        buildDrawn={buildDrawn}
      />,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Run on the server and save" }));
    await waitFor(() =>
      expect(runs.start).toHaveBeenCalledWith(
        {
          kind: "files",
          topology: '{"t":1}',
          topologyName: "Drawn in this project",
          lines: '{"service_lines":[]}',
          linesName: "Drawn in this project",
        },
        AM,
        true,
      ),
    );
    expect(loader).not.toHaveBeenCalled();
    // The lines the timetable planner cannot run say why above the result.
    expect(screen.getByTestId("cannot-run").textContent).toBe(
      "R1 has no trains: the train stalls on a gradient too steep for it",
    );
  });

  it("says that it builds the drawn railway before a server run is sent", async () => {
    // Syria N1 retest, 14 Dec: the button looked as if it did nothing while the national railway was built.
    const runs = fakeRuns([saved()]);
    type Built = Awaited<ReturnType<NonNullable<Parameters<typeof CapacityRun>[0]["buildDrawn"]>>>;
    let finish: (v: Built) => void = () => {};
    const buildDrawn = vi.fn(() => new Promise<Built>((r) => (finish = r)));
    renderWithJobs(<CapacityRun runs={runs} canRun pollMs={10} railway={drawn()} buildDrawn={buildDrawn} />);
    fireEvent.click(await screen.findByRole("button", { name: "Run on the server and save" }));
    expect((await screen.findByRole("status")).textContent).toContain("Building the drawn railway");
    expect(runs.start).not.toHaveBeenCalled();
    act(() => finish({ topology: '{"t":1}', lines: '{"service_lines":[]}', cannotRun: [] }));
    await waitFor(() => expect(runs.start).toHaveBeenCalled());
  });

  it("lists the project's saved runs for a reader who cannot start one", async () => {
    const done = saved({ status: "done", verdict: "near_limit", result: result() });
    const runs = fakeRuns([done], [done, saved({ id: "r2", status: "failed", error: "topology: bad" })]);
    renderWithJobs(<CapacityRun runs={runs} />);
    const list = await screen.findByRole("region", { name: "Saved runs" });
    expect(screen.queryByRole("button", { name: "Run on the server and save" })).toBeNull();
    expect(within(list).getAllByText(/Alice/).length).toBe(2);
    expect(within(list).getByText("Failed")).toBeTruthy();
    fireEvent.click(within(list).getAllByRole("button")[0]!);
    await screen.findByTestId("capacity-result");
    expect(runs.get).toHaveBeenCalledWith("r1");
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByTestId("capacity-result")).toBeNull();
  });

  it("stops a run on the server", async () => {
    const running = saved({ status: "running", progress: { step: "planning" } });
    const runs = fakeRuns([running]);
    renderWithJobs(<CapacityRun runs={runs} canRun pollMs={100000} {...drawnProps()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Run on the server and save" }));
    fireEvent.click(await screen.findByRole("button", { name: "Stop" }));
    await waitFor(() => expect(runs.cancel).toHaveBeenCalledWith("r1"));
    // The job's line changes its text once the stop is asked; wait for it, not for the line alone.
    await waitFor(() =>
      expect(screen.getByTestId("console-job").textContent).toContain("Stopping after the current step"),
    );
  });

  it("shows why a run failed", async () => {
    const runs = fakeRuns([saved({ status: "failed", error: "topology: expected value at line 1" })]);
    renderWithJobs(withConsole(<CapacityRun runs={runs} canRun {...drawnProps()} />));
    fireEvent.click(await screen.findByRole("button", { name: "Run on the server and save" }));
    await waitFor(() => expect(consoleText()).toContain("topology: expected value"));
  });

  it("runs a saved run again and deletes one after asking", async () => {
    const done = saved({ status: "done", verdict: "near_limit", result: result() });
    const runs = fakeRuns([done], [done]);
    renderWithJobs(<CapacityRun runs={runs} canRun pollMs={100000} />);
    const list = await screen.findByRole("region", { name: "Saved runs" });
    fireEvent.click(within(list).getAllByRole("button")[0]!);
    await screen.findByTestId("capacity-result");
    fireEvent.click(screen.getByRole("button", { name: "Run again" }));
    await waitFor(() => expect(runs.rerun).toHaveBeenCalledWith("r1"));
    // The old result is replaced; the run waits for the worker again.
    expect((await screen.findByTestId("console-job")).textContent).toContain("Waiting for the server");
    expect(screen.queryByTestId("capacity-result")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    const ask = screen.getByRole("alertdialog", { name: "Delete this run for everyone in the project?" });
    fireEvent.click(within(ask).getByRole("button", { name: "Keep" }));
    expect(runs.remove).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(runs.remove).toHaveBeenCalledWith("r1"));
    expect(await screen.findByText("No saved runs in this project yet.")).toBeTruthy();
  });

  it("offers neither Run again nor Delete to a reader who cannot run", async () => {
    const done = saved({ status: "done", verdict: "near_limit", result: result() });
    renderWithJobs(<CapacityRun runs={fakeRuns([done], [done])} />);
    const list = await screen.findByRole("region", { name: "Saved runs" });
    fireEvent.click(within(list).getAllByRole("button")[0]!);
    await screen.findByTestId("capacity-result");
    expect(screen.queryByRole("button", { name: "Run again" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Delete" })).toBeNull();
  });
});

describe("project values in the capacity run", () => {
  it("takes the run settings and signalling values the project sets in All parameters", async () => {
    const { projectRunSettings } = await import("../src/features/capacity/projectSettings");
    expect(projectRunSettings(undefined)).toEqual({});
    expect(
      projectRunSettings({
        "timetable.min_buffer_s": 30,
        "stability.runs": 4.4,
        "signalling.route_setting_s": 8,
        "sim.ato_brake_share": 0.9,
        "mode.dwell_s": 40,
        "stability.recovery_s": -1,
      }),
    ).toEqual({
      min_buffer_s: 30,
      stability_runs: 4,
      signalling: { route_setting_s: 8, ato_brake_share: 0.9 },
    });
  });
});
