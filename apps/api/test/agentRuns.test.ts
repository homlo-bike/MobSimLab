import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { BadRequestException, HttpException, HttpStatus } from "@nestjs/common";
import { describe, expect, it, vi } from "vitest";
import { buildMcpServer, type ToolDeps } from "../src/agents/mcp.tools";
import type { AgentPrincipal } from "../src/agents/oauth.service";
import { AGENT_MAX_OPEN_RUNS, summariseResult } from "../src/agents/run.tools";
import { capacityParams, MAX_SWEEP_VARIANTS, sweepDesign, variantCount } from "../src/simulation/params";
import { calendarPlan } from "../src/simulation/calendar";
import { roadScenario } from "../src/simulation/road";
import type { RunDetail } from "../src/simulation/runs.service";

// Tool answers are JSON; the tests read into them freely.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Loose = any;

const PROJECT = "11111111-1111-4111-8111-111111111111";
const RUN = "22222222-2222-4222-8222-222222222222";

function detail(over: Partial<RunDetail> = {}): RunDetail {
  return {
    id: RUN,
    kind: "capacity",
    status: "queued",
    network: { kind: "example" },
    params: { from_s: 25200, to_s: 32400 },
    sweep: false,
    agent: "Claude",
    verdict: null,
    error: null,
    cancelRequested: false,
    pauseRequested: false,
    createdBy: { id: "u1", displayName: "Ana" },
    createdAt: "2026-11-16T07:00:00.000Z",
    startedAt: null,
    finishedAt: null,
    progress: null,
    result: null,
    ...over,
  };
}

const SWEEP_RESULT = {
  total: 3,
  variants: [
    {
      i: 0,
      params: { spare_share: 0.1 },
      verdict: "works",
      metrics: { vehicles: 11, min_disturbed_punctuality: 0.9 },
    },
    {
      i: 1,
      params: { spare_share: 0.2 },
      verdict: "works",
      metrics: { vehicles: 12, min_disturbed_punctuality: 0.95 },
    },
    { i: 2, params: { spare_share: 0.3 }, verdict: null, metrics: {}, error: "refused" },
  ],
  pareto: [0, 1],
};

async function connect(
  scopes: AgentPrincipal["scopes"],
  runs: Record<string, unknown>,
  drawn: Record<string, unknown> = {},
  more: Record<string, unknown> = {},
) {
  const principal: AgentPrincipal = {
    userId: "u1",
    role: "user",
    connectionId: "c1",
    clientName: "Claude",
    clientId: "client",
    scopes,
  };
  const projects = {
    authorize: vi.fn(async () => "editor"),
    list: vi.fn(async () => [
      {
        id: PROJECT,
        name: "Metro",
        description: "",
        areaName: null,
        modes: ["metro"],
        myRole: "editor",
        updatedAt: "x",
      },
    ]),
  };
  const deps = {
    scenarios: {},
    analysis: {},
    access: {},
    simulation: { runs, projects, drawn, ...more },
    instanceName: "Test",
  } as unknown as ToolDeps;
  const server = buildMcpServer(principal, deps);
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const client = new Client({ name: "test", version: "1" });
  await client.connect(b);
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = (await client.callTool({ name, arguments: args })) as {
      content: { type: string; text: string }[];
      isError?: boolean;
    };
    const text = r.content[0]?.text ?? "";
    return {
      isError: r.isError ?? false,
      text,
      json: r.isError ? null : (JSON.parse(text) as Record<string, Loose>),
    };
  };
  return { client, call, projects };
}

describe("sweep settings", () => {
  it("counts the variants of a design", () => {
    const grid = sweepDesign.parse({
      design: "grid",
      parameters: [
        { name: "spare_share", values: [0.1, 0.2] },
        { name: "seed", values: [1, 2, 3] },
      ],
    });
    expect(variantCount(grid)).toBe(6);
    const lhs = sweepDesign.parse({
      design: "latin_hypercube",
      parameters: [{ name: "delayed_share", min: 0, max: 0.5 }],
      samples: 20,
    });
    expect(lhs.design === "latin_hypercube" && lhs.seed).toBe(1);
    expect(variantCount(lhs)).toBe(20);
  });

  it("refuses grids that are too big, values out of range, repeated settings and the period", () => {
    const big = Array.from({ length: 15 }, (_, i) => i);
    const r = sweepDesign.safeParse({
      design: "grid",
      parameters: [
        { name: "seed", values: big },
        { name: "stability_runs", values: big },
      ],
    });
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]?.message).toContain(`at most ${MAX_SWEEP_VARIANTS}`);
    expect(
      sweepDesign.safeParse({ design: "grid", parameters: [{ name: "spare_share", values: [1.5] }] }).success,
    ).toBe(false);
    expect(
      sweepDesign.safeParse({
        design: "grid",
        parameters: [
          { name: "seed", values: [1] },
          { name: "seed", values: [2] },
        ],
      }).success,
    ).toBe(false);
    expect(
      sweepDesign.safeParse({ design: "grid", parameters: [{ name: "from_s", values: [0] }] }).success,
    ).toBe(false);
    expect(
      sweepDesign.safeParse({
        design: "latin_hypercube",
        parameters: [{ name: "spare_share", min: 0.4, max: 0.1 }],
        samples: 5,
      }).success,
    ).toBe(false);
  });

  it("checks capacity settings as the runs API does", () => {
    expect(capacityParams.safeParse({ from_s: 100, to_s: 50 }).success).toBe(false);
    expect(capacityParams.safeParse({ from_s: 0, to_s: 50, nonsense: 1 }).success).toBe(false);
    // The project's signalling values pass; unknown ones are refused.
    expect(
      capacityParams.safeParse({ from_s: 0, to_s: 50, signalling: { route_setting_s: 8 } }).success,
    ).toBe(true);
    expect(capacityParams.safeParse({ from_s: 0, to_s: 50, signalling: { nonsense: 1 } }).success).toBe(
      false,
    );
    expect(capacityParams.safeParse({ from_s: 0, to_s: 50, delayed_share: 0.3 }).success).toBe(true);
  });
});

describe("run results for agents", () => {
  it("summarises a sweep as its Pareto front and the best variant per objective", () => {
    const s = summariseResult(
      detail({
        kind: "sweep",
        status: "done",
        result: SWEEP_RESULT,
        objectives: [
          { metric: "vehicles", better: "lower" },
          { metric: "min_disturbed_punctuality", better: "higher" },
        ],
      }),
    ) as Record<string, Loose>;
    expect(s.variants_done).toBe(3);
    expect(s.variants_failed).toBe(1);
    expect(s.best_variant_per_objective).toEqual({ vehicles: 0, min_disturbed_punctuality: 1 });
    expect(s.pareto_front.map((v: { i: number }) => v.i)).toEqual([0, 1]);
  });

  it("summarises a capacity run by line", () => {
    const planned = {
      headway_s: 180,
      per_hour: 20,
      verdict: "works",
      consumption: 0.6,
      punctuality: 0.98,
      disturbed_punctuality: 0.9,
      knock_on_s: 30,
      residual_delay_s: 5,
      unplaced: 0,
      stable: true,
      problems: [],
      bottleneck: "x",
    };
    const s = summariseResult(
      detail({
        status: "done",
        result: {
          notes: ["n"],
          run: { verdict: "works", fleet: { vehicles: 12 }, issues: [] },
          lines: [{ info: { id: "M1", name: "M1" }, planned, sweep: [], sweeping: false }],
        },
      }),
    ) as Record<string, Loose>;
    expect(s.verdict).toBe("works");
    expect(s.lines[0].planned.consumption).toBe(0.6);
    expect(s.lines[0].planned.bottleneck).toBeUndefined();
    expect(s.lines[0].headway_sweep).toBeUndefined();
  });
});

describe("run tools", () => {
  it("are listed only with the simulation:run permission", async () => {
    const without = await connect(["analysis:run"], {});
    expect((await without.call("list_projects")).text).toContain("project:read or simulation:run");
    // list_projects also serves connections that only read projects.
    const reader = await connect(["project:read"], {});
    expect((await reader.call("list_projects")).text).not.toContain("permission");
    const { client } = await connect(["simulation:run"], {});
    const names = (await client.listTools()).tools.map((t) => t.name);
    expect(names).toEqual(
      expect.arrayContaining([
        "list_projects",
        "list_runs",
        "start_run",
        "run_sweep",
        "get_run_status",
        "cancel_run",
        "rerun",
        "wait_for_run",
      ]),
    );
  });

  it("save line design options only with leave to change the project, as the agent", async () => {
    const saveOptions = vi.fn(async () => ({ scenarios: [], version: 2 }));
    const args = { project_id: PROJECT, run_id: RUN, options: [1] };
    // Running simulations does not include saving the project's scenarios.
    const runner = await connect(["simulation:run"], {}, {}, { designs: { saveOptions } });
    expect((await runner.call("save_line_design_options", args)).text).toContain("project:write");
    expect(saveOptions).not.toHaveBeenCalled();
    const writer = await connect(["project:write"], {}, {}, { designs: { saveOptions } });
    expect((await writer.call("save_line_design_options", args)).isError).toBe(false);
    // The agent is named, so a proposing agent's save goes into its proposal and its session can undo it.
    expect(saveOptions).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: "u1",
        agent: { connectionId: "c1", client: "Claude", tool: "save_line_design_options" },
      }),
      PROJECT,
      RUN,
      [1],
      undefined,
    );
  });

  it("start a run as the agent's connection, under its limit of runs at once", async () => {
    const start = vi.fn(async () => detail());
    const { call, projects } = await connect(["simulation:run"], { start });
    expect((await call("list_projects")).json!.projects[0]).toMatchObject({
      id: PROJECT,
      can_start_runs: true,
    });
    expect(projects.list).toHaveBeenCalledWith(expect.objectContaining({ userId: "u1" }), false);
    const r = await call("start_run", {
      project_id: PROJECT,
      network: { kind: "run", run_id: RUN },
      params: { from_s: 25200, to_s: 32400 },
    });
    expect(r.isError).toBe(false);
    expect(r.json!.run.started_by).toBe("agent: Claude");
    expect(start).toHaveBeenCalledWith(
      expect.objectContaining({ userId: "u1", role: "user" }),
      PROJECT,
      {
        kind: "capacity",
        network: { kind: "run", runId: RUN },
        params: { from_s: 25200, to_s: 32400 },
        sweep: false,
      },
      { connectionId: "c1", clientName: "Claude", tool: "start_run", maxOpen: AGENT_MAX_OPEN_RUNS },
    );
  });

  it("start a run on the project's own drawing, built as the simulator tab builds it", async () => {
    const start = vi.fn<(...a: unknown[]) => Promise<RunDetail>>(async () => detail());
    const build = vi.fn(async () => ({
      topology: '{"schema":"mobsimlab.rail-topology/1"}',
      lines: '{"service_lines":[]}',
      cannotRun: ["T9 has no trains: a platform is too short"],
      settings: { stability_runs: 20, spare_share: 0.2 },
    }));
    const { call } = await connect(["simulation:run"], { start }, { build });
    const r = await call("start_run", {
      project_id: PROJECT,
      network: { kind: "project" },
      params: { from_s: 25200, to_s: 32400, spare_share: 0.1 },
    });
    expect(r.isError).toBe(false);
    expect(build).toHaveBeenCalledWith(expect.objectContaining({ userId: "u1" }), PROJECT);
    expect(start.mock.calls[0]![2]).toEqual({
      kind: "capacity",
      network: {
        kind: "files",
        topology: '{"schema":"mobsimlab.rail-topology/1"}',
        topologyName: "Project railway drawing",
        lines: '{"service_lines":[]}',
        linesName: "Project railway drawing",
      },
      // The project's settings, under the ones the agent gave.
      params: { from_s: 25200, to_s: 32400, stability_runs: 20, spare_share: 0.1 },
      sweep: false,
    });
    expect(r.json!.lines_that_cannot_run).toEqual(["T9 has no trains: a platform is too short"]);
    // A drawing that cannot be tested: the reason, and no run.
    const refused = vi.fn(async () => {
      throw new HttpException("the project has no railway drawing", HttpStatus.BAD_REQUEST);
    });
    const second = await connect(["simulation:run"], { start }, { build: refused });
    const no = await second.call("start_run", {
      project_id: PROJECT,
      network: { kind: "project" },
      params: { from_s: 0, to_s: 3600 },
    });
    expect(no.isError).toBe(true);
    expect(no.text).toContain("no railway drawing");
    expect(start).toHaveBeenCalledTimes(1);
  });

  it("start a sweep with the objectives' directions", async () => {
    const start = vi.fn<(...a: unknown[]) => Promise<RunDetail>>(async () => detail({ kind: "sweep" }));
    const { call } = await connect(["simulation:run"], { start });
    const r = await call("run_sweep", {
      project_id: PROJECT,
      network: { kind: "example" },
      params: { from_s: 25200, to_s: 32400 },
      design: { design: "grid", parameters: [{ name: "spare_share", values: [0.1, 0.2, 0.3] }] },
      objectives: ["vehicles", "min_punctuality"],
    });
    expect(r.isError).toBe(false);
    expect(r.json!.variants).toBe(3);
    expect(start.mock.calls[0]![2]).toMatchObject({
      kind: "sweep",
      objectives: [
        { metric: "vehicles", better: "lower" },
        { metric: "min_punctuality", better: "higher" },
      ],
    });
    const tooBig = await call("run_sweep", {
      project_id: PROJECT,
      network: { kind: "example" },
      params: { from_s: 0, to_s: 3600 },
      design: { design: "latin_hypercube", parameters: [{ name: "seed", min: 1, max: 9 }], samples: 500 },
    });
    expect(tooBig.isError).toBe(true);
  });

  it("pass the services' refusals to the agent", async () => {
    const start = vi.fn(async () => {
      throw new HttpException(
        "this agent connection already has 2 runs queued or running",
        HttpStatus.TOO_MANY_REQUESTS,
      );
    });
    const { call } = await connect(["simulation:run"], { start });
    const r = await call("start_run", {
      project_id: PROJECT,
      network: { kind: "example" },
      params: { from_s: 0, to_s: 3600 },
    });
    expect(r.isError).toBe(true);
    expect(r.text).toContain("already has 2 runs");
  });

  it("return the summary, or the full result when asked", async () => {
    const get = vi.fn(async () =>
      detail({
        kind: "sweep",
        status: "done",
        result: SWEEP_RESULT,
        objectives: [{ metric: "vehicles", better: "lower" }],
      }),
    );
    const { call } = await connect(["simulation:run"], { get });
    const s = await call("get_run_status", { project_id: PROJECT, run_id: RUN });
    expect(s.json!.result.best_variant_per_objective).toEqual({ vehicles: 0 });
    expect(s.json!.full_result).toBeUndefined();
    const f = await call("get_run_status", { project_id: PROJECT, run_id: RUN, detail: "full" });
    expect(f.json!.full_result.variants).toHaveLength(3);
  });
});

describe("road runs", () => {
  const built = (over: Record<string, unknown> = {}) => ({
    params: { from_s: 25200, to_s: 32400, warmup_s: 1800, seed: 1 },
    scenario: { lines: [], depots: [] },
    skipped: [],
    noDepot: [],
    unknownLines: [],
    dwellNote: null,
    ...over,
  });

  it("are built from the project as the simulator tab builds them, then started", async () => {
    const roadRun = vi.fn(async () => built({ noDepot: [{ index: 0, name: "B1" }] }));
    const start = vi.fn(async () => detail({ kind: "road" }));
    const parse = vi.spyOn(roadScenario, "safeParse").mockReturnValue({
      success: true,
      data: { lines: [] },
    } as never);
    const { call } = await connect(["simulation:run"], { start }, {}, { projectRuns: { roadRun } });
    const r = await call("start_road_run", { project_id: PROJECT, period: "peaks", warmup_min: 15 });
    parse.mockRestore();
    expect(r.isError).toBe(false);
    expect(roadRun).toHaveBeenCalledWith(expect.anything(), PROJECT, {
      from_s: 25200,
      to_s: 32400,
      second: { from_s: 57600, to_s: 64800 },
      warmup_s: 900,
      seed: 1,
      conflicts: false,
    });
    expect(start).toHaveBeenCalledWith(
      expect.anything(),
      PROJECT,
      expect.objectContaining({ kind: "road" }),
      expect.objectContaining({ tool: "start_road_run" }),
    );
    expect(r.json!.lines_without_a_depot).toEqual([{ index: 0, name: "B1" }]);
  });

  it("refuse a custom period without its times, and lines the project does not have", async () => {
    const roadRun = vi.fn(async () => built({ unknownLines: ["X9"] }));
    const start = vi.fn();
    const { call } = await connect(["simulation:run"], { start }, {}, { projectRuns: { roadRun } });
    const custom = await call("start_road_run", { project_id: PROJECT, period: "custom", from_s: 3600 });
    expect(custom.isError).toBe(true);
    expect(custom.text).toContain("from_s and to_s");
    const unknown = await call("start_road_run", { project_id: PROJECT, lines: ["X9"] });
    expect(unknown.isError).toBe(true);
    expect(unknown.text).toContain("no street line X9");
    expect(start).not.toHaveBeenCalled();
  });

  it("say which lines cannot run when none can", async () => {
    const roadRun = vi.fn(async () =>
      built({ skipped: [{ index: 0, name: "B1", problem: "noRoute" }], scenario: { lines: [] } }),
    );
    const { call } = await connect(["simulation:run"], { start: vi.fn() }, {}, { projectRuns: { roadRun } });
    const r = await call("start_road_run", { project_id: PROJECT });
    expect(r.isError).toBe(true);
    expect(r.text).toContain("no street line can run: B1 (noRoute)");
  });
});

describe("calendar runs", () => {
  const built = (over: Record<string, unknown> = {}) => ({
    network: {
      kind: "files",
      topology: "{}",
      topologyName: "railway.json",
      lines: "{}",
      linesName: "l.json",
    },
    params: {},
    plan: { mode: "years" },
    cannotRun: ["T9: too steep"],
    missing: [],
    problem: null,
    notes: ["one note"],
    ...over,
  });

  it("are built from the project as the simulator tab builds them, then started", async () => {
    const calendarRun = vi.fn(async () => built());
    const start = vi.fn(async () => detail({ kind: "calendar" }));
    const parse = vi.spyOn(calendarPlan, "safeParse").mockReturnValue({
      success: true,
      data: { mode: "date" },
    } as never);
    const { call } = await connect(["simulation:run"], { start }, {}, { projectRuns: { calendarRun } });
    const r = await call("start_calendar_run", { project_id: PROJECT, mode: "date", date: "2027-03-15" });
    parse.mockRestore();
    expect(r.isError).toBe(false);
    expect(calendarRun).toHaveBeenCalledWith(expect.anything(), PROJECT, {
      mode: "date",
      date: "2027-03-15",
    });
    expect(start).toHaveBeenCalledWith(
      expect.anything(),
      PROJECT,
      expect.objectContaining({ kind: "calendar", network: expect.objectContaining({ kind: "files" }) }),
      expect.objectContaining({ tool: "start_calendar_run" }),
    );
    expect(r.json!.lines_that_cannot_run).toEqual(["T9: too steep"]);
    expect(r.json!.notes).toEqual(["one note"]);
  });

  it("refuse what the page would not start, and a date that is not one", async () => {
    const calendarRun = vi.fn(async () => built({ problem: "at most 366 dates in a row (731 asked)" }));
    const start = vi.fn();
    const { call } = await connect(["simulation:run"], { start }, {}, { projectRuns: { calendarRun } });
    const r = await call("start_calendar_run", { project_id: PROJECT, mode: "days" });
    expect(r.isError).toBe(true);
    expect(r.text).toContain("at most 366 dates");
    const bad = await call("start_calendar_run", { project_id: PROJECT, mode: "date", date: "15.03.2027" });
    expect(bad.isError).toBe(true);
    expect(start).not.toHaveBeenCalled();
  });
});

describe("demand runs", () => {
  const built = (over: Record<string, unknown> = {}) => ({
    bundle: JSON.stringify({ zones: [] }),
    values: { "demand.area_buffer_m": 800 },
    summary: { zones: 12, stops: 30, lines: 4 },
    problem: null,
    notes: [],
    ...over,
  });

  it("are built from the project as the Demand section builds them, then started", async () => {
    const demandRun = vi.fn(async () => built({ gbfsUrl: "https://bikes.example/gbfs.json" }));
    const start = vi.fn(async () => detail({ kind: "demand" }));
    const { call } = await connect(["simulation:run"], { start }, {}, { projectRuns: { demandRun } });
    const r = await call("start_demand_run", { project_id: PROJECT });
    expect(r.isError).toBe(false);
    expect(start).toHaveBeenCalledWith(
      expect.anything(),
      PROJECT,
      expect.objectContaining({
        kind: "demand",
        summary: { zones: 12, stops: 30, lines: 4 },
        gbfsUrl: "https://bikes.example/gbfs.json",
      }),
      expect.objectContaining({ tool: "start_demand_run" }),
    );
    expect(r.json!.size).toEqual({ zones: 12, stops: 30, lines: 4 });
  });

  it("are refused as the page refuses them", async () => {
    const demandRun = vi.fn(async () => built({ problem: "The network has no lines yet." }));
    const start = vi.fn();
    const { call } = await connect(["simulation:run"], { start }, {}, { projectRuns: { demandRun } });
    const r = await call("start_demand_run", { project_id: PROJECT });
    expect(r.isError).toBe(true);
    expect(r.text).toContain("The network has no lines yet.");
    expect(start).not.toHaveBeenCalled();
  });
});

describe("a road run's Parquet tables", () => {
  it("come back as an attached zip", async () => {
    const roadParquet = vi.fn(async () => ({
      name: "road-run-07-00-09-00-parquet.zip",
      type: "application/zip",
      data: new Uint8Array([0x50, 0x4b, 3, 4]),
      note: null,
    }));
    const { client } = await connect(["simulation:run"], {}, {}, { projectRuns: { roadParquet } });
    const r = (await client.callTool({
      name: "export_road_run_parquet",
      arguments: { project_id: PROJECT, run_id: RUN },
    })) as {
      content: { text?: string; resource?: { blob?: string; mimeType?: string } }[];
      isError?: boolean;
    };
    expect(r.isError ?? false).toBe(false);
    expect(JSON.parse(r.content[0]!.text!)).toMatchObject({
      file_name: "road-run-07-00-09-00-parquet.zip",
      bytes: 4,
    });
    expect(r.content[1]!.resource).toMatchObject({ mimeType: "application/zip", blob: "UEsDBA==" });
    expect(roadParquet).toHaveBeenCalledWith(expect.anything(), PROJECT, RUN);
  });

  it("are refused for a run that is not a finished road run", async () => {
    const roadParquet = vi.fn(async () => {
      throw new BadRequestException("no such road run");
    });
    const { call } = await connect(["simulation:run"], {}, {}, { projectRuns: { roadParquet } });
    const r = await call("export_road_run_parquet", { project_id: PROJECT, run_id: RUN });
    expect(r.isError).toBe(true);
    expect(r.text).toContain("no such road run");
  });
});

describe("run files", () => {
  it("are listed with the replay and the road scenario", async () => {
    const fileList = vi.fn(async () => ({
      files: [{ name: "od.omx", mediaType: "application/x-hdf5", bytes: 2048 }],
      replayBytes: 900,
      scenarioBytes: 120,
    }));
    const { call } = await connect(["simulation:run"], { fileList });
    const r = await call("list_run_files", { project_id: PROJECT, run_id: RUN });
    expect(r.json!.files[0]).toEqual({ name: "od.omx", media_type: "application/x-hdf5", bytes: 2048 });
    expect(r.json!.replay).toEqual({ name: "replay", bytes_compressed: 900 });
    expect(r.json!.scenario.bytes).toBe(120);
  });

  it("are attached as files; the scenario as JSON, whole or in part", async () => {
    const file = vi.fn(async () => ({
      name: "od.omx",
      mediaType: "application/x-hdf5",
      content: Buffer.from("omx"),
    }));
    const replay = vi.fn(async () => Buffer.from([0x1f, 0x8b, 1]));
    const roadScenario = vi.fn(async () => JSON.stringify({ lines: [{ name: "B1" }] }));
    const { client, call } = await connect(["simulation:run"], { file, replay, roadScenario });
    const raw = async (name: string) =>
      (await client.callTool({
        name: "read_run_file",
        arguments: { project_id: PROJECT, run_id: RUN, name },
      })) as {
        content: Loose[];
      };
    const omx = await raw("od.omx");
    expect(omx.content[1].resource.blob).toBe(Buffer.from("omx").toString("base64"));
    const rp = await raw("replay");
    expect(rp.content[1].resource.mimeType).toBe("application/gzip");
    const sc = await call("read_run_file", {
      project_id: PROJECT,
      run_id: RUN,
      name: "scenario",
      path: ["lines", 0],
    });
    expect(sc.json!.value).toEqual({ name: "B1" });
    const bad = await call("read_run_file", {
      project_id: PROJECT,
      run_id: RUN,
      name: "scenario",
      path: ["x"],
    });
    expect(bad.isError).toBe(true);
  });
});
