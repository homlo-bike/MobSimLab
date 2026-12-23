import { existsSync } from "node:fs";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { format, resolveConfig } from "prettier";
import { describe, expect, it, vi } from "vitest";
import { OTHER_PROJECT } from "../src/agents/agent-call";
import { AnalysisService } from "../src/agents/analysis.service";
import DEFAULTS from "../src/agents/defaults.json";
import { KPI_CATALOGUE_VERSION } from "../src/agents/kpis";
import { buildMcpServer, type ToolDeps } from "../src/agents/mcp.tools";
import type { AgentPrincipal } from "../src/agents/oauth.service";
import { SCOPE_IDS, type Scope } from "../src/agents/oauth";
import type { ScenarioDoc } from "../src/agents/scenario";
import { ScenarioError, type ScenarioRow } from "../src/agents/scenarios.service";
import { wasmDir } from "../src/agents/wasm";

/**
 * Safety net for splitting the agent tool files (refactor lane C): the whole MCP contract every agent sees, and
 * the answers of the tools written inline in buildMcpServer. A move that changes a tool's name, schema, text,
 * annotations, order in tools/list or answer fails here.
 */

// Tool answers are JSON; the tests read into them freely.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Loose = any;

const PROJECT = "11111111-1111-4111-8111-111111111111";
const OTHER_PROJECT_ID = "33333333-3333-4333-8333-333333333333";
const S1 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const S2 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const MISSING = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

/** Something that is every dependency at once: any property, any call. Enough to register every tool. */
const anything = (): Loose =>
  new Proxy(function () {}, {
    get: (_t, k) => (k === "then" ? undefined : anything()),
    apply: () => anything(),
  });

/** Every group's dependencies, so every tool of every group file is registered. */
function everyDep(): ToolDeps {
  const a = anything;
  return {
    scenarios: a(),
    analysis: a(),
    access: a(),
    simulation: { runs: a(), projects: a(), drawn: a(), designs: a(), projectRuns: a() },
    plugins: { plugins: a(), code: a() },
    project: { projects: a(), results: a(), contents: a(), plugins: a(), projectRuns: a(), mslab: a() },
    imports: {
      geodata: a(),
      layers: a(),
      projectRuns: a(),
      regions: a(),
      files: a(),
      projects: a(),
    },
    manage: {
      projects: a(),
      area: a(),
      comments: a(),
      mslab: a(),
      files: a(),
      live: a(),
      chat: a(),
    },
    view: { projectRuns: a(), basemaps: a() },
    instanceName: "Test",
  } as unknown as ToolDeps;
}

function principal(scopes: readonly Scope[], over: Partial<AgentPrincipal> = {}): AgentPrincipal {
  return {
    userId: "u1",
    role: "user",
    connectionId: "c1",
    clientName: "Claude",
    clientId: "client",
    scopes: [...scopes],
    ...over,
  };
}

async function open(p: AgentPrincipal, d: ToolDeps) {
  const server = buildMcpServer(p, d);
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const client = new Client({ name: "test", version: "1" });
  await client.connect(b);
  return client;
}

/** Purpose: a value as JSON written the way the repository's Prettier writes .json files, for a file snapshot. */
const asJson = async (v: unknown) =>
  format(JSON.stringify(v), { ...(await resolveConfig(__filename)), parser: "json" });

const names = async (c: Client) => (await c.listTools()).tools.map((t) => t.name);

describe("the agent tool contract", () => {
  it("lists every tool, resource and prompt exactly as before", async () => {
    const c = await open(principal(SCOPE_IDS), everyDep());
    const contract = {
      instructions: c.getInstructions(),
      tools: (await c.listTools()).tools,
      resources: (await c.listResources()).resources,
      resource_templates: (await c.listResourceTemplates()).resourceTemplates,
      prompts: (await c.listPrompts()).prompts,
    };
    expect(contract.tools.length).toBeGreaterThan(150);
    await expect(await asJson(contract)).toMatchFileSnapshot("./__snapshots__/agent-tools-contract.json");
  });

  it("shows each permission the same tools, and an account or projects session the same tools", async () => {
    const seen: Record<string, string[]> = {};
    for (const s of SCOPE_IDS)
      seen[`listing with ${s}`] = await names(await open(principal([s]), { ...everyDep(), listing: true }));
    seen["account session"] = await names(
      await open(principal(SCOPE_IDS, { sessionProjects: null }), everyDep()),
    );
    seen["projects session"] = await names(
      await open(principal(SCOPE_IDS, { sessionProjects: [PROJECT] }), everyDep()),
    );
    await expect(await asJson(seen)).toMatchFileSnapshot("./__snapshots__/agent-tools-visible.json");
  });

  it("gives the prompts' text as before", async () => {
    const c = await open(principal(SCOPE_IDS), everyDep());
    const texts: Record<string, unknown> = {};
    for (const p of (await c.listPrompts()).prompts) {
      const args = Object.fromEntries((p.arguments ?? []).map((a) => [a.name, `<${a.name}>`]));
      texts[p.name] = (await c.getPrompt({ name: p.name, arguments: args })).messages;
    }
    const resources: Record<string, unknown> = {};
    for (const r of (await c.listResources()).resources)
      resources[r.uri] = JSON.parse(
        ((await c.readResource({ uri: r.uri })).contents[0] as { text: string }).text,
      );
    expect(Object.keys(texts).length).toBeGreaterThan(0);
    await expect(await asJson({ prompts: texts, resources })).toMatchFileSnapshot(
      "./__snapshots__/agent-prompts-resources.json",
    );
  });
});

// ---- The 17 tools written inline in buildMcpServer --------------------------------------------------

/** Three bus stops 300 m apart on one street, one line through them, routed. */
function busDoc(project_id?: string): ScenarioDoc {
  return {
    stops: [
      { id: "a", name: "Alpha", lon: 7.0, lat: 50.0 },
      { id: "b", name: "Bravo", lon: 7.0042, lat: 50.0 },
      { id: "c", name: "Charlie", lon: 7.0084, lat: 50.0 },
    ],
    lines: [
      {
        id: "l1",
        name: "Line 1",
        mode: "bus",
        stop_ids: ["a", "b", "c"],
        headway_min: { peak: 10, off_peak: 20 },
      },
    ],
    routed: {
      l1: {
        input: "h",
        source: "street-router",
        directions: [
          {
            stop_ids: ["a", "b", "c"],
            coords: [
              [7.0, 50.0],
              [7.0042, 50.0],
              [7.0084, 50.0],
            ],
            length_m: 600,
            run_s: [0, 70, 70],
          },
          {
            stop_ids: ["c", "b", "a"],
            coords: [
              [7.0084, 50.0],
              [7.0042, 50.0],
              [7.0, 50.0],
            ],
            length_m: 600,
            run_s: [0, 70, 70],
          },
        ],
        issues: [],
      },
    },
    ...(project_id ? { project_id } : {}),
  };
}

function row(id: string, name: string, doc: ScenarioDoc, over: Partial<ScenarioRow> = {}): ScenarioRow {
  return {
    id,
    name,
    description: `About ${name}`,
    origin: "agent",
    client_name: "Claude",
    connection_id: "c1",
    parent_id: null,
    version: 3,
    doc,
    created_at: new Date("2026-12-01T00:00:00.000Z"),
    updated_at: new Date("2026-12-02T00:00:00.000Z"),
    ...over,
  };
}

/** Fake scenario, analysis and access services that record what reaches them and give fixed answers. */
function fakes() {
  const rows = new Map<string, ScenarioRow>([
    [S1, row(S1, "Base", busDoc(PROJECT))],
    [
      S2,
      row(S2, "Variant", { ...busDoc(), stops: busDoc().stops.slice(0, 2) }, { parent_id: S1, version: 5 }),
    ],
  ]);
  const get = (id: string) => {
    const r = rows.get(id);
    if (!r) throw new ScenarioError("Scenario not found", 404);
    return r;
  };
  const scenarios = {
    list: vi.fn(async () => [...rows.values()]),
    get: vi.fn(async (_u: string, id: string) => get(id)),
    withProject: vi.fn(async (_a: unknown, r: ScenarioRow) => r.doc),
    create: vi.fn(async (_a: unknown, name: string, description: string, parent?: string, project?: string) =>
      row(
        "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
        name,
        {
          ...(parent ? get(parent).doc : { stops: [], lines: [], routed: {} }),
          ...(project ? { project_id: project } : {}),
        },
        { description, version: 1 },
      ),
    ),
    apply: vi.fn(async (_a: unknown, id: string, _changes: unknown, expected?: number) => {
      if (expected !== undefined && expected !== get(id).version)
        throw new ScenarioError("The scenario moved on: version 3", 409);
      return { ...get(id), version: get(id).version + 1 };
    }),
    remove: vi.fn(async (_a: unknown, id: string) => void get(id)),
  };
  const analysis = {
    spacing: vi.fn(async () => ({ spacing: "measured" })),
    coverage: vi.fn(async () => ({ raw: { left: "out" }, covered_share: 0.5 })),
    gaps: vi.fn(async () => ({ gaps: ["g1"] })),
    catchment: vi.fn(async (_d: unknown, minutes: number) => ({
      type: "FeatureCollection",
      features: Array.from({ length: minutes > 20 ? 3002 : 2 }, (_, i) => ({ id: i })),
    })),
    suggestStops: vi.fn(async () => ({
      instance: 1,
      suggestions_raw: 2,
      context: 3,
      suggestions: ["s"],
    })),
    planJourney: vi.fn(async () => [{ legs: 2 }]),
    benchmark: vi.fn(async (d: ScenarioDoc) => ({ stops: d.stops.length })),
    timetable: (d: ScenarioDoc) => new AnalysisService({} as never).timetable(d),
  };
  const access = {
    ptal: vi.fn(async () => ({ ptal: "1a" })),
    suggestStopsExact: vi.fn(async () => ({ solver: "exact" })),
    destinations: vi.fn(async () => ({ reached: 0.7 })),
  };
  const deps = {
    scenarios,
    analysis,
    access,
    instanceName: "Test",
    instanceUrl: "https://mobsimlab.test",
  } as unknown as ToolDeps;
  return { deps, scenarios, analysis, access };
}

async function connect(scopes: readonly Scope[] = SCOPE_IDS, over: Partial<AgentPrincipal> = {}) {
  const f = fakes();
  const client = await open(principal(scopes, over), f.deps);
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = (await client.callTool({ name, arguments: args })) as { content: Loose[]; isError?: boolean };
    const text: string = r.content[0]?.text ?? "";
    return {
      isError: r.isError ?? false,
      content: r.content,
      text,
      json: r.isError ? null : JSON.parse(text),
    };
  };
  return { ...f, client, call };
}

/** The actor the scenario service gets for a tool. */
const actorOf = (tool: string) => ({
  userId: "u1",
  connectionId: "c1",
  clientName: "Claude",
  tool,
  requestId: null,
  role: "user",
});

describe("the scenario tools", () => {
  it("list the scenarios with who made them", async () => {
    const { call } = await connect();
    const r = await call("list_scenarios");
    expect(r.json).toEqual({
      scenarios: [
        {
          id: S1,
          name: "Base",
          description: "About Base",
          origin: "agent",
          made_by: "Claude",
          parent_id: null,
          version: 3,
          updated_at: "2026-12-02T00:00:00.000Z",
        },
        {
          id: S2,
          name: "Variant",
          description: "About Variant",
          origin: "agent",
          made_by: "Claude",
          parent_id: S1,
          version: 5,
          updated_at: "2026-12-02T00:00:00.000Z",
        },
      ],
    });
  });

  it("give a scenario short or in full", async () => {
    const { call } = await connect();
    const short = await call("get_scenario", { scenario_id: S1 });
    expect(short.json).toMatchObject({ id: S1, name: "Base", version: 3, project_id: PROJECT });
    expect(short.json.stops).toEqual(busDoc().stops);
    expect(short.json.lines).toBeUndefined();
    expect(short.json.summary).toBeDefined();
    const full = await call("get_scenario", { scenario_id: S1, full: true });
    expect(full.json.lines).toEqual(busDoc().lines);
    expect(full.json.routed).toEqual(busDoc().routed);
    expect((await call("get_scenario", { scenario_id: S2 })).json.project_id).toBeNull();
    expect((await call("get_assumptions", { scenario_id: S2 })).json.project_id).toBeNull();
    const missing = await call("get_scenario", { scenario_id: MISSING });
    expect(missing).toMatchObject({ isError: true, text: "Scenario not found" });
  });

  it("give the assumptions of the library or of a scenario", async () => {
    const { call, scenarios } = await connect();
    expect((await call("get_assumptions")).json).toEqual(DEFAULTS);
    const r = await call("get_assumptions", { scenario_id: S1 });
    expect(r.json).toEqual({ project_id: PROJECT, ...DEFAULTS });
    expect(scenarios.withProject).toHaveBeenCalledWith(actorOf("get_assumptions"), expect.anything());
  });

  it("create a scenario, empty or as a copy", async () => {
    const { call, scenarios } = await connect();
    const r = await call("create_scenario", { name: " New ", parent_scenario_id: S1, project_id: PROJECT });
    expect(scenarios.create).toHaveBeenCalledWith(actorOf("create_scenario"), "New", "", S1, PROJECT);
    expect(r.json).toMatchObject({
      id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
      version: 1,
      project_id: PROJECT,
    });
    expect(r.json.summary).toBeDefined();
    const empty = await call("create_scenario", { name: "Empty" });
    expect(empty.json.project_id).toBeNull();
    const reader = await connect(["project:read"]);
    expect((await reader.call("create_scenario", { name: "X" })).text).toBe(
      "this connection lacks the scenario:write permission; reconnect to grant it",
    );
  });

  it("apply changes and give back the findings", async () => {
    const { call, scenarios } = await connect();
    const changes = [{ op: "rename_stop", stop_id: "a", name: "Alpha Square" }];
    const r = await call("apply_changes", { scenario_id: S1, changes, expected_version: 3 });
    expect(scenarios.apply).toHaveBeenCalledWith(actorOf("apply_changes"), S1, changes, 3);
    expect(r.json.version).toBe(4);
    expect(Object.keys(r.json)).toEqual(["version", "summary", "findings"]);
    const stale = await call("apply_changes", { scenario_id: S1, changes, expected_version: 1 });
    expect(stale).toMatchObject({ isError: true, text: "The scenario moved on: version 3" });
  });

  it("validate and compare scenarios", async () => {
    const { call } = await connect();
    const v = await call("validate_scenario", { scenario_id: S2 });
    expect(Array.isArray(v.json.findings)).toBe(true);
    const d = await call("diff_scenarios", { a: S1, b: S2 });
    expect(d.json).toEqual({
      stops_added: [],
      stops_removed: ["c"],
      stops_changed: [],
      lines_added: [],
      lines_removed: [],
      lines_changed: [],
    });
  });

  it("delete an agent scenario", async () => {
    const { call, scenarios } = await connect();
    expect((await call("delete_agent_scenario", { scenario_id: S2 })).json).toEqual({ deleted: S2 });
    expect(scenarios.remove).toHaveBeenCalledWith(actorOf("delete_agent_scenario"), S2);
  });

  it("are held to the session's projects", async () => {
    const { call } = await connect(SCOPE_IDS, { sessionProjects: [PROJECT] });
    const r = await call("create_scenario", { name: "Elsewhere", project_id: OTHER_PROJECT_ID });
    expect(r).toMatchObject({ isError: true, text: OTHER_PROJECT });
  });
});

describe("the analysis tools", () => {
  it("measure stop spacing", async () => {
    const { call, analysis } = await connect();
    const r = await call("measure_stop_spacing", { scenario_id: S1, line_id: "l1" });
    expect(r.json).toEqual({ spacing: "measured" });
    expect(analysis.spacing).toHaveBeenCalledWith(busDoc(PROJECT), "l1", true);
    const reader = await connect(["project:read"]);
    expect((await reader.call("measure_stop_spacing", { scenario_id: S1 })).text).toBe(
      "this connection lacks the analysis:run permission; reconnect to grant it",
    );
  });

  it("report coverage, or PTAL", async () => {
    const { call, analysis, access } = await connect();
    const demand = [{ lon: 7.001, lat: 50.0, weight: 4 }];
    const r = await call("coverage_report", {
      scenario_id: S1,
      minutes: 10,
      max_headway_min: 12,
      step_free: true,
      demand_points: demand,
    });
    expect(r.json).toEqual({ covered_share: 0.5 });
    expect(analysis.coverage).toHaveBeenCalledWith(busDoc(PROJECT), {
      preset: "walk_minutes",
      minutes: 10,
      period: "peak",
      maxHeadwayMin: 12,
      stepFree: true,
      demand,
    });
    const p = await call("coverage_report", {
      scenario_id: S1,
      preset: "ptal",
      period: "off_peak",
      list_points: 5,
    });
    expect(p.json).toEqual({ ptal: "1a" });
    expect(access.ptal).toHaveBeenCalledWith(busDoc(PROJECT), {
      period: "off_peak",
      demand: undefined,
      listPoints: 5,
    });
  });

  it("find coverage gaps", async () => {
    const { call, analysis } = await connect();
    const r = await call("find_coverage_gaps", { scenario_id: S1, preset: "sdg_11_2_1", limit: 7 });
    expect(r.json).toEqual({ gaps: ["g1"] });
    expect(analysis.gaps).toHaveBeenCalledWith(
      busDoc(PROJECT),
      {
        preset: "sdg_11_2_1",
        minutes: undefined,
        period: "peak",
        maxHeadwayMin: undefined,
        stepFree: false,
        demand: undefined,
      },
      7,
    );
  });

  it("give the walk catchment, capped at 3000 segments", async () => {
    const { call, analysis } = await connect();
    const r = await call("walk_catchment", { scenario_id: S1, stop_ids: ["a"] });
    expect(r.json).toEqual({
      segments: 2,
      truncated: false,
      geojson: { type: "FeatureCollection", features: [{ id: 0 }, { id: 1 }] },
    });
    expect(analysis.catchment).toHaveBeenCalledWith(busDoc(PROJECT), DEFAULTS.walk_rule_minutes, {
      stepFree: false,
      stopIds: ["a"],
    });
    const big = await call("walk_catchment", { scenario_id: S1, minutes: 25, step_free: true });
    expect(big.json.segments).toBe(3002);
    expect(big.json.truncated).toBe(true);
    expect(big.json.geojson.features).toHaveLength(3000);
  });

  it("suggest stop locations, exactly or greedily", async () => {
    const { call, analysis, access } = await connect();
    const exact = await call("suggest_stop_locations", {
      scenario_id: S1,
      k: 2,
      line_id: "l1",
      time_limit_s: 5,
    });
    expect(exact.json).toEqual({ solver: "exact" });
    expect(access.suggestStopsExact).toHaveBeenCalledWith(busDoc(PROJECT), 2, {
      lineId: "l1",
      minutes: undefined,
      demand: undefined,
      timeLimitS: 5,
    });
    const greedy = await call("suggest_stop_locations", { scenario_id: S1, exact: false, minutes: 8 });
    expect(greedy.json).toEqual({ suggestions: ["s"], solver: "greedy only (exact: false)" });
    expect(analysis.suggestStops).toHaveBeenCalledWith(busDoc(PROJECT), 3, {
      lineId: undefined,
      minutes: 8,
      demand: undefined,
    });
  });

  it("measure access to destinations", async () => {
    const { call, access } = await connect();
    const destinations = [{ category: "food_shop", lon: 7.002, lat: 50.0, name: "Shop" }];
    const r = await call("accessibility_to_destinations", {
      scenario_id: S1,
      mode: "walk_transit",
      categories: ["food_shop"],
      destinations,
      window: ["7:30", "08:30"],
      step_min: 15,
    });
    expect(r.json).toEqual({ reached: 0.7 });
    expect(access.destinations).toHaveBeenCalledWith(busDoc(PROJECT), {
      mode: "walk_transit",
      minutes: undefined,
      categories: ["food_shop"],
      destinations,
      demand: undefined,
      window: [27_000, 30_600],
      stepMin: 15,
      listGaps: 25,
    });
  });

  it("plan a journey", async () => {
    const { call, analysis } = await connect();
    const r = await call("plan_journey", {
      scenario_id: S1,
      from: [7.0, 50.0],
      to: [7.0084, 50.0],
      arrive_by: true,
    });
    expect(r.json).toEqual({
      journeys: [{ legs: 2 }],
      note: "Walks to and from stops are estimated as straight line × journey.walk_detour_factor.",
    });
    expect(analysis.planJourney).toHaveBeenCalledWith(
      busDoc(PROJECT),
      [7.0, 50.0],
      [7.0084, 50.0],
      28_800,
      "arrive_by",
    );
  });

  it("benchmark scenarios on the KPI catalogue", async () => {
    const { call, analysis, scenarios } = await connect();
    const r = await call("benchmark_scenarios", {
      scenario_ids: [S1, S2],
      od_pairs: [
        [
          [7.0, 50.0],
          [7.0084, 50.0],
        ],
      ],
      depart_at: "07:15",
    });
    expect(r.json.kpi_catalogue).toBe(KPI_CATALOGUE_VERSION);
    expect(r.json.kpis.length).toBeGreaterThan(0);
    expect(r.json.rows).toEqual([
      { scenario: { id: S1, name: "Base", version: 3, project_id: PROJECT }, stops: 3 },
      { scenario: { id: S2, name: "Variant", version: 5, project_id: null }, stops: 2 },
    ]);
    expect(analysis.benchmark).toHaveBeenCalledWith(busDoc(PROJECT), {
      odPairs: [
        [
          [7.0, 50.0],
          [7.0084, 50.0],
        ],
      ],
      departS: 26_100,
      demand: undefined,
    });
    expect(scenarios.withProject).toHaveBeenCalledWith(actorOf("benchmark_scenarios"), expect.anything());
  });
});

const GTFS_BUILT = existsSync(join(wasmDir(), "gtfs"));

describe("export_gtfs", () => {
  it("refuses an end before the start", async () => {
    const { call } = await connect();
    const r = await call("export_gtfs", {
      scenario_id: S1,
      agency_timezone: "Europe/Berlin",
      start_date: "20270301",
      end_date: "20270201",
    });
    expect(r).toMatchObject({ isError: true, text: "end_date is before start_date" });
  });

  it.skipIf(!GTFS_BUILT)("gives the feed as a zip with its row counts", async () => {
    // feed_info.txt's feed_version is the time of the export.
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-22T12:00:00.000Z") });
    const { call } = await connect();
    const r = await call("export_gtfs", {
      scenario_id: S1,
      agency_timezone: "Europe/Berlin",
      start_date: "20270101",
      end_date: "20271231",
      include_text: true,
    });
    expect(r.isError).toBe(false);
    expect(r.content).toHaveLength(2);
    expect(r.content[1]).toMatchObject({
      type: "resource",
      resource: { uri: `mobsimlab://scenarios/${S1}/gtfs.zip`, mimeType: "application/zip" },
    });
    const summary = JSON.parse(r.text);
    expect(summary).toMatchObject({
      file_name: "Base-gtfs.zip",
      service: "weekdays 20270101–20271231, lines at their headways (frequencies.txt)",
      note: "Generated by MobSimLab from an agent scenario; not checked with the MobilityData GTFS Validator.",
    });
    expect(summary.bytes).toBe(Buffer.from(r.content[1].resource.blob, "base64").length);
    await expect(await asJson({ rows: summary.rows, files: summary.files })).toMatchFileSnapshot(
      "./__snapshots__/agent-export-gtfs.json",
    );
    vi.useRealTimers();
  });

  it.skipIf(!GTFS_BUILT)(
    "runs a year from today by default, for the scenario's agency on this instance",
    async () => {
      vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-22T12:00:00.000Z") });
      const { call } = await connect();
      const r = await call("export_gtfs", {
        scenario_id: S2,
        agency_timezone: "Asia/Damascus",
        include_text: true,
      });
      vi.useRealTimers();
      const summary = JSON.parse(r.text);
      expect(summary.file_name).toBe("Variant-gtfs.zip");
      expect(summary.service).toBe("weekdays 20261222–20271222, lines at their headways (frequencies.txt)");
      expect(summary.files["agency.txt"]).toContain(
        "mobsimlab,Variant,https://mobsimlab.test,Asia/Damascus,en",
      );
      const named = await (
        await connect()
      ).call("export_gtfs", {
        scenario_id: S1,
        agency_timezone: "Europe/Berlin",
        agency_name: "Verkehrsbetrieb",
        agency_url: "https://vb.example",
        lang: "de",
        start_date: "20270101",
        include_text: true,
      });
      const named_summary = JSON.parse(named.text);
      expect(named_summary.service).toBe(
        "weekdays 20270101–20280101, lines at their headways (frequencies.txt)",
      );
      expect(named_summary.files["agency.txt"]).toContain(
        "mobsimlab,Verkehrsbetrieb,https://vb.example,Europe/Berlin,de",
      );
    },
  );
});

describe("the scenario resources", () => {
  it("list and read the scenarios with project:read", async () => {
    const { client } = await connect();
    const listed = (await client.listResources()).resources.filter((r) =>
      r.uri.startsWith("mobsimlab://scenarios/"),
    );
    expect(listed).toEqual([
      {
        uri: `mobsimlab://scenarios/${S1}`,
        name: "Base",
        title: "Scenario",
        description: "A scenario document",
        mimeType: "application/json",
      },
      {
        uri: `mobsimlab://scenarios/${S2}`,
        name: "Variant",
        title: "Scenario",
        description: "A scenario document",
        mimeType: "application/json",
      },
    ]);
    const read = await client.readResource({ uri: `mobsimlab://scenarios/${S1}` });
    expect(read.contents).toEqual([
      {
        uri: `mobsimlab://scenarios/${S1}`,
        mimeType: "application/json",
        text: JSON.stringify(busDoc(PROJECT)),
      },
    ]);
    const without = await connect(["analysis:run"]);
    expect((await without.client.listResourceTemplates()).resourceTemplates).toEqual([]);
  });
});
