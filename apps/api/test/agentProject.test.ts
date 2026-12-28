import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { NotFoundException } from "@nestjs/common";
import { describe, expect, it, vi } from "vitest";
import {
  asProposed,
  buildMcpServer,
  INDENTED_MAX_CHARS,
  replyText,
  type ToolDeps,
} from "../src/agents/mcp.tools";
import type { AgentPrincipal } from "../src/agents/oauth.service";
import { MAX_RESULT_TEXT, outline, pick } from "../src/agents/project.tools";
import { MAX_FULL_RESULT_CHARS } from "../src/agents/run.tools";
import { wasmDir } from "../src/agents/wasm";

// Tool answers are JSON; the tests read into them freely.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Loose = any;

const PROJECT = "11111111-1111-4111-8111-111111111111";
const OTHER = "33333333-3333-4333-8333-333333333333";

const RAILWAY = {
  stations: [
    { id: "s1", name: "Central" },
    { id: "s2", name: "Harbour" },
  ],
  tracks: [{ id: "t1", from: "s1", to: "s2" }],
};

async function connect(
  scopes: AgentPrincipal["scopes"],
  over: { bigDoc?: unknown; listing?: boolean; noTables?: boolean; mslab?: unknown } = {},
) {
  const principal: AgentPrincipal = {
    userId: "u1",
    role: "user",
    connectionId: "c1",
    clientName: "Claude",
    clientId: "client",
    scopes,
  };
  const known = (id: string) => {
    if (id !== PROJECT) throw new NotFoundException("Project not found");
  };
  const projects = {
    list: vi.fn(async () => []),
    otherAgentProposals: vi.fn(async (_a: unknown, id: string) => {
      known(id);
      return [];
    }),
    get: vi.fn(async (_a: unknown, id: string) => {
      known(id);
      return {
        id,
        name: "Metro",
        description: "",
        areaName: "Damascus",
        modes: ["metro", "bus"],
        myRole: "editor",
        visibility: "private",
        owner: { id: "u1", displayName: "Ana" },
        memberCount: 2,
        createdAt: "2026-12-01T00:00:00.000Z",
        updatedAt: "2026-12-02T00:00:00.000Z",
        archivedAt: null,
      };
    }),
    drawingList: vi.fn(async (_a: unknown, id: string) => {
      known(id);
      return [
        {
          kind: "railway",
          schemaVersion: 1,
          version: 7,
          updatedAt: "2026-12-02T00:00:00.000Z",
          updatedBy: { id: "u1", displayName: "Ana" },
          bytes: 120,
        },
      ];
    }),
    drawings: vi.fn(async (_a: unknown, id: string, kind: string) => {
      known(id);
      if (kind !== "railway" && kind !== "preferences") return {};
      const doc = kind === "preferences" ? { values: {} } : (over.bigDoc ?? RAILWAY);
      return {
        [kind]: {
          kind,
          schemaVersion: 1,
          doc,
          version: 7,
          updatedAt: "2026-12-02T00:00:00.000Z",
          updatedBy: { id: "u1", displayName: "Ana" },
        },
      };
    }),
    valueHistory: vi.fn(async () => [
      {
        seq: 9,
        id: "mode.dwell_s",
        kind: "changed",
        before: { value: 20, reason: null },
        after: { value: 25, reason: "busy stations" },
        reason: "busy stations",
        at: "2026-12-02T00:00:00.000Z",
        by: { id: "u1", displayName: "Ana" },
      },
    ]),
    fileValueHistory: vi.fn(async () => [
      {
        n: 0,
        id: "mode.speed",
        kind: "changed",
        before: null,
        after: null,
        reason: null,
        at: "2026-11-01T00:00:00.000Z",
        byName: "Omar",
        fromFile: true,
      },
    ]),
  };
  const results = {
    list: vi.fn(async () => [
      { kind: "noise", inputs: "k1", computedAt: "2026-12-02T00:00:00.000Z", bytes: 50 },
    ]),
    get: vi.fn(async (_a: unknown, _id: string, kind: string) =>
      kind === "noise"
        ? {
            body: gzipSync(Buffer.from(JSON.stringify({ cells: [1, 2, 3], unit: "dB" }))),
            inputs: "k1",
            computedAt: new Date("2026-12-02T00:00:00.000Z"),
          }
        : kind === "stop-spacing"
          ? { body: gzipSync(Buffer.from("not json")), inputs: "", computedAt: new Date(0) }
          : kind === "benefit-access"
            ? { body: Buffer.from("not gzip"), inputs: "", computedAt: new Date(0) }
            : kind === "cost-quantities"
              ? { body: gzipSync(Buffer.alloc(MAX_RESULT_TEXT + 1, 32)), inputs: "", computedAt: new Date(0) }
              : null,
    ),
  };
  const contents = {
    contents: vi.fn(async () => [{ id: "design", bytes: 120, items: 1, at: null, sources: [] }]),
  };
  const plugins = {
    forProject: vi.fn(async () => [
      {
        id: "ferries",
        name: "Ferries",
        version: "1.0.0",
        enabled: false,
        bundled: true,
        contributes: { modes: ["ferry"], tools: [], parameters: 3, calculations: [], mapLayers: [] },
      },
    ]),
  };
  const costs = (id: string) => {
    known(id);
    return {
      estimate: {
        items: [
          {
            category: "at_grade",
            mode: "tram",
            line: null,
            label: "Track 1, double track",
            quantity: 2,
            unit: "km",
            rate: [1, 2, 3],
            amount: [2, 4, 6],
            param: "cost.civil.at_grade_per_km",
          },
        ],
        lines: [{ id: "rail:l1", name: "T1", mode: "tram", lengthKm: 2, fleet: 4 }],
        modes: ["tram"],
        notes: ["one note of the estimate"],
      },
      construction: [2, 4, 6],
      operating: [1, 2, 3],
      currency: "SYP",
      country: "SY",
      income: "LIC",
      rate: 1,
      prices: { currency: "SYP", ppp: 4, fx: 10, escalation: 1, year: 2023 },
      perIntl: 4,
      perUsd: 10,
      notes: ["one note of the build"],
    };
  };
  const fig = (k: number) => ({
    lines: 2 * k,
    railKm: 10 * k,
    trackKm: 20 * k,
    streetKm: 5,
    stations: 8 * k,
    stops: 12,
    tunnelKm: 0,
    bridgeKm: 1,
    fleet: 10 * k,
    inService: 8 * k,
    kmPerYear: 1_000_000 * k,
    capacityPerHour: 6000 * k,
    construction: 400_000_000 * k,
    operating: 20_000_000 * k,
  });
  const projectRuns = {
    scenarioComparison: vi.fn(async (_a: unknown, id: string) => {
      known(id);
      return {
        designs: [
          {
            id: "default",
            name: "Today",
            savedAt: null,
            kind: "scenario",
            base: true,
            figures: fig(1),
            riders: [800, 1000, 1200],
            demandRidership: true,
            coverage: { people: 40_000, jobs: 10_000 },
            source: {
              state: "up_to_date",
              run: {
                run_id: "r-today",
                finished_at: "2026-12-27T10:00:00.000Z",
                scenario: "Today",
                chosen_in_sim_lab: false,
                changed_since: [],
              },
              riders_from_run: true,
            },
          },
          {
            id: "s1",
            name: "Longer line",
            savedAt: null,
            kind: "scenario",
            base: false,
            figures: fig(1.5),
            riders: [1000, 1250.4, 1500],
            demandRidership: true,
            coverage: { people: 50_000, jobs: 10_000 },
            source: {
              state: "out_of_date",
              run: {
                run_id: "r-longer",
                finished_at: "2026-12-26T09:00:00.000Z",
                scenario: "Longer line",
                chosen_in_sim_lab: true,
                changed_since: ["railway"],
              },
              riders_from_run: true,
            },
          },
          {
            id: "s2",
            name: "2040",
            savedAt: null,
            kind: "scenario",
            base: false,
            figures: fig(1),
            riders: [800, 1000, 1200],
            demandRidership: false,
            coverage: { people: 40_000, jobs: 10_000 },
            source: { state: "missing", run: null, riders_from_run: false },
          },
          {
            id: "c1",
            name: "Old copy",
            savedAt: "2026-12-08T10:00:00Z",
            kind: "copy",
            base: false,
            figures: fig(1),
            riders: [800, 1000, 1200],
            demandRidership: false,
            coverage: { people: 40_000, jobs: 10_000 },
          },
        ],
        currency: "SYP",
        rate: 10,
        notes: ["Longer line: one note"],
      };
    }),
    mapView: vi.fn(async (_a: unknown, id: string) => {
      known(id);
      return { svg: '<svg xmlns="http://www.w3.org/2000/svg"><circle r="3"/></svg>', notes: [], counts: {} };
    }),
    schematicMap: vi.fn(async (_a: unknown, id: string, ask: { line: string | null; format: string }) => {
      known(id);
      return ask.format === "svg"
        ? { name: "p.svg", type: "image/svg+xml", data: "<svg/>", note: null }
        : { name: "p-t1.png", type: "image/png", data: new Uint8Array([0x89, 0x50]), note: null };
    }),
    timetableExport: vi.fn(async (_a: unknown, id: string, format: string, feed: unknown) => {
      known(id);
      return format === "csv"
        ? { name: "p-timetables.csv", type: "text/csv;charset=utf-8", data: "line,mode\n", note: null }
        : {
            name: "p-gtfs.zip",
            type: "application/zip",
            data: new TextEncoder().encode(JSON.stringify(feed)),
            note: "the rail lines could not be planned (x): they are left out",
          };
    }),
    demandZonesExport: vi.fn(async (_a: unknown, id: string) => {
      known(id);
      return { name: "zones.geojson", type: "application/geo+json", data: "{}", note: null };
    }),
    gisExport: vi.fn(async (_a: unknown, id: string, format: string) => {
      known(id);
      return format === "kml"
        ? { name: "p-network.kml", type: "application/vnd.google-earth.kml+xml", data: "<kml/>", note: null }
        : {
            name: "p-network.gpkg",
            type: "application/geopackage+sqlite3",
            data: new Uint8Array([1, 2, 3]),
            note: null,
          };
    }),
    alignmentExport: vi.fn(async (_a: unknown, id: string) => {
      known(id);
      return null;
    }),
    appraisalTables: vi.fn(async (_a: unknown, id: string) => {
      known(id);
      return {
        currency: "SYP",
        rows: [{ id: "total", scope: "total", enpv: [-5, 10, 25], bcr: [0.9, 1.2, 1.5] }],
        years: [{ year: 1 }],
        tornado: [{ name: "input.capex", low: 1, high: 2 }],
        switching: [],
        tests: [],
        draws: 200,
        mca: { criteria: [], lines: [] },
        whoGains: null,
        affordability: null,
        confidence: null,
        units: null,
        previousModes: null,
        base: "none",
        uncosted: [],
        notes: ["one note of the appraisal"],
      };
    }),
    fareTables: vi.fn(async (_a: unknown, id: string) => {
      known(id);
      return {
        structure: "flat",
        currency: "SYP",
        perIntl: 4,
        zones: 0,
        estimate: {
          rows: [{ id: "total", scope: "total", gross: [10, 20, 30], net: [8, 16, 24] }],
          years: [{ year: 1, net: [8, 16, 24] }],
          draws: 200,
        },
        demandRidership: true,
        ridershipRun: {
          run_id: "r1",
          finished_at: "2026-12-25T08:00:00.000Z",
          scenario: "2030 network",
          chosen_in_sim_lab: true,
        },
        notes: ["one note of the fares"],
      };
    }),
    costTables: vi.fn(async (_a: unknown, id: string) => costs(id)),
    fitReport: vi.fn(async (_a: unknown, id: string) => {
      known(id);
      const stats = (geh: number | null) => ({
        rows: [{ kind: "stop", id: "Central", observed: 240, modelled: geh === null ? null : 250, geh }],
        matched: geh === null ? 0 : 1,
        geh_under_5_share: geh === null ? null : 1,
        rmse_pct: null,
        r2: null,
      });
      return {
        has_run: true,
        geh_hours: 10,
        counts: stats(null),
        stations: stats(0.2),
        mode_shares: { transit: { observed: 0.3, modelled: 0.25 } },
        mean_car_km: { observed: null, modelled: 7.5 },
        notes: [],
        ridershipRun: { run_id: "r1", finished_at: null, scenario: "Base", chosen_in_sim_lab: false },
      };
    }),
    networkTables: vi.fn(async (_a: unknown, id: string) => {
      known(id);
      return {
        facts: [{ id: "rail:l1", name: "T1", mode: "tram", lengthKm: 2, fleet: 4, kmPerYear: 1000 }],
        quantities: { rail: [{ mode: "tram", trackKm: 2 }], street: [] },
        riders: { "rail:l1": [100, 200, 300] },
        energy: {
          lines: [{ id: "rail:l1", kwh: 5000 }],
          by_mode: { tram: { kwh: 5000 } },
          total: { kwh: 5000 },
        },
        grid: { kgPerKwh: 0.5, year: 2023 },
        benefits: {},
        notes: ["one note of the network"],
      };
    }),
    benefitTables: vi.fn(async (_a: unknown, id: string) => ({
      estimate: {
        rows: [
          {
            id: "rail:l1",
            scope: "line",
            name: "T1",
            mode: "tram",
            values: { ridership_daily: [100, 200, 300] },
          },
          {
            id: "total",
            scope: "total",
            name: "Total",
            mode: null,
            values: { ridership_daily: [100, 200, 300] },
          },
        ],
        notes: [{ key: "not.for.agents" }],
        draws: 200,
        stations: { "rail:l1": { Central: 120, Harbour: 80 } },
        gdpPerCapita: null,
      },
      riders: { "rail:l1": [100, 200, 300] },
      demandRidership: false,
      costs: costs(id),
      notes: ["one note of the benefits"],
    })),
  };
  const deps = {
    scenarios: {},
    analysis: {},
    access: {},
    project: {
      projects,
      results,
      contents,
      plugins,
      ...(over.noTables ? {} : { projectRuns }),
      ...(over.mslab ? { mslab: over.mslab } : {}),
    },
    instanceName: "Test",
    listing: over.listing ?? false,
  } as unknown as ToolDeps;
  const server = buildMcpServer(principal, deps);
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const client = new Client({ name: "test", version: "1" });
  await client.connect(b);
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = (await client.callTool({ name, arguments: args })) as {
      content: Loose[];
      isError?: boolean;
    };
    const text = r.content[0]?.text ?? "";
    return {
      isError: r.isError ?? false,
      content: r.content,
      text,
      json: r.isError ? null : (JSON.parse(text) as Record<string, Loose>),
    };
  };
  return { client, call, projects };
}

describe("project tools", () => {
  it("are listed only with the project:read permission", async () => {
    const { client } = await connect(["project:read"]);
    const names = (await client.listTools()).tools.map((t) => t.name);
    expect(names).toEqual(
      expect.arrayContaining([
        "get_project",
        "read_project_data",
        "read_project_result",
        "get_value_history",
        "get_assumptions_report",
        "get_cost_tables",
        "get_benefit_tables",
        "get_network_tables",
        "get_fare_tables",
        "get_appraisal",
        "export_network_gis",
        "export_rail_alignments",
        "export_timetables",
        "export_demand_zones",
        "export_schematic_map",
      ]),
    );
    const listing = await connect(["analysis:run"], { listing: true });
    const hidden = (await listing.client.listTools()).tools.map((t) => t.name);
    expect(hidden).not.toContain("get_project");
    const other = await connect(["analysis:run"]);
    expect((await other.call("get_project", { project_id: PROJECT })).text).toContain("project:read");
  });

  it("say what a project has saved", async () => {
    const { call } = await connect(["project:read"]);
    const r = await call("get_project", { project_id: PROJECT });
    expect(r.isError).toBe(false);
    expect(r.json!.project.name).toBe("Metro");
    expect(r.json!.saved_parts[0]).toMatchObject({ kind: "railway", version: 7, updated_by: "Ana" });
    expect(r.json!.parts_never_saved).toContain("street-lines");
    expect(r.json!.other_agents_proposals).toEqual([]);
    expect(r.json!.results[0].kind).toBe("noise");
    expect(r.json!.plugins[0]).toMatchObject({ id: "ferries", enabled: false });
  });

  it("refuse a project the user cannot read", async () => {
    const { call } = await connect(["project:read"]);
    const r = await call("get_project", { project_id: OTHER });
    expect(r.isError).toBe(true);
    expect(r.text).toContain("Project not found");
  });

  it("read a saved part, whole or in part", async () => {
    const { call } = await connect(["project:read"]);
    const whole = await call("read_project_data", { project_id: PROJECT, kind: "railway" });
    expect(whole.json!.value).toEqual(RAILWAY);
    expect(whole.json!.version).toBe(7);
    const part = await call("read_project_data", {
      project_id: PROJECT,
      kind: "railway",
      path: ["stations", 1, "name"],
    });
    expect(part.json!.value).toBe("Harbour");
    const missing = await call("read_project_data", { project_id: PROJECT, kind: "railway", path: ["nope"] });
    expect(missing.isError).toBe(true);
    expect(missing.text).toContain('nothing at ["nope"]: the document has the keys ');
    const pastEnd = await call("read_project_data", {
      project_id: PROJECT,
      kind: "railway",
      path: ["stations", 9],
    });
    expect(pastEnd.text).toContain('nothing at ["stations",9]: ["stations"] is a list of');
    const never = await call("read_project_data", { project_id: PROJECT, kind: "depots" });
    expect(never.json!.saved).toBe(false);
  });

  it("attach a large part as a file with its outline", async () => {
    const stations = Array.from({ length: 20_000 }, (_, i) => ({ id: `s${i}`, name: `Station number ${i}` }));
    const { call } = await connect(["project:read"], { bigDoc: { stations, tracks: [] } });
    const r = await call("read_project_data", { project_id: PROJECT, kind: "railway" });
    expect(r.json!.outline.stations.list_length).toBe(20_000);
    expect(r.content[1].type).toBe("resource");
    expect(r.content[1].resource.mimeType).toBe("application/json");
    expect(r.content[1].resource.text.length).toBeGreaterThan(MAX_FULL_RESULT_CHARS);
    expect(JSON.parse(r.content[1].resource.text).stations).toHaveLength(20_000);
  });

  it("read a long list in pieces", async () => {
    const stations = Array.from({ length: 20_000 }, (_, i) => ({ id: `s${i}`, name: `Station number ${i}` }));
    const { call } = await connect(["project:read"], { bigDoc: { stations, tracks: [] } });
    const first = await call("read_project_data", {
      project_id: PROJECT,
      kind: "railway",
      path: ["stations"],
      count: 1000,
    });
    expect(first.json).toMatchObject({ list_length: 20_000, from: 0, count: 1000, next_from: 1000 });
    expect(first.json!.value).toHaveLength(1000);
    expect(first.json!.value[0].id).toBe("s0");
    const last = await call("read_project_data", {
      project_id: PROJECT,
      kind: "railway",
      path: ["stations"],
      from: 19_990,
    });
    expect(last.json).toMatchObject({ from: 19_990, count: 10, next_from: null });
    expect(last.json!.value.at(-1).id).toBe("s19999");
    const past = await call("read_project_data", {
      project_id: PROJECT,
      kind: "railway",
      path: ["stations"],
      from: 30_000,
    });
    expect(past.json).toMatchObject({ count: 0, next_from: null, value: [] });
    const notList = await call("read_project_data", {
      project_id: PROJECT,
      kind: "railway",
      path: ["stations", 0],
      count: 5,
    });
    expect(notList.isError).toBe(true);
    expect(notList.text).toContain("not a list");
  });

  it("read a saved result", async () => {
    const { call } = await connect(["project:read"]);
    const r = await call("read_project_result", { project_id: PROJECT, kind: "noise" });
    expect(r.json!.value).toEqual({ cells: [1, 2, 3], unit: "dB" });
    expect(r.json!.inputs).toBe("k1");
    const none = await call("read_project_result", { project_id: PROJECT, kind: "walk-coverage" });
    expect(none.json!.saved).toBe(false);
    const bad = await call("read_project_result", { project_id: PROJECT, kind: "stop-spacing" });
    expect(bad.isError).toBe(true);
  });

  it("refuse a damaged or too large result", async () => {
    const { call } = await connect(["project:read"]);
    const damaged = await call("read_project_result", { project_id: PROJECT, kind: "benefit-access" });
    expect(damaged).toMatchObject({ isError: true, text: "the benefit-access result is damaged" });
    const large = await call("read_project_result", { project_id: PROJECT, kind: "cost-quantities" });
    expect(large).toMatchObject({
      isError: true,
      text: `the cost-quantities result is larger than ${MAX_RESULT_TEXT} bytes of JSON; open it in MobSimLab`,
    });
  });

  it("give the value history, with the file's history after the project's own", async () => {
    const { call } = await connect(["project:read"]);
    const r = await call("get_value_history", { project_id: PROJECT });
    expect(r.json!.changes.map((c: Loose) => c.value_id)).toEqual(["mode.dwell_s", "mode.speed"]);
    expect(r.json!.changes[1]).toMatchObject({ from_file: true, by: "Omar" });
    const page = await call("get_value_history", { project_id: PROJECT, limit: 1 });
    expect(page.json!.changes).toHaveLength(1);
    expect(page.json!.next_before).toBe(9);
  });
});

describe("Tables tab tools", () => {
  it("give the cost estimate worked out now, whole or in part", async () => {
    const { call } = await connect(["project:read"]);
    const r = await call("get_cost_tables", { project_id: PROJECT });
    expect(r.isError).toBe(false);
    expect(r.json!.value).toMatchObject({
      country: "SY",
      currency: "SYP",
      income_group: "LIC",
      construction: [2, 4, 6],
      operating_per_year: [1, 2, 3],
      per_intl: 4,
      per_usd: 10,
      modes: ["tram"],
      notes: ["one note of the build", "one note of the estimate"],
    });
    expect(r.json!.value.items[0].param).toBe("cost.civil.at_grade_per_km");
    const part = await call("get_cost_tables", { project_id: PROJECT, path: ["lines", 0, "fleet"] });
    expect(part.json!.value).toBe(4);
    const other = await call("get_cost_tables", { project_id: OTHER });
    expect(other.isError).toBe(true);
    expect(other.text).toContain("Project not found");
  });

  it("give the benefit estimate with each line's riders, whole or in part", async () => {
    const { call } = await connect(["project:read"]);
    const r = await call("get_benefit_tables", { project_id: PROJECT });
    expect(r.isError).toBe(false);
    expect(r.json!.value).toMatchObject({
      currency: "SYP",
      country: "SY",
      ridership_from: "the benefit formulas",
      ridership_run: null,
      draws: 200,
      riders_per_weekday: { "rail:l1": [100, 200, 300] },
      boardings_by_station: { "rail:l1": { Central: 120, Harbour: 80 } },
      notes: ["one note of the benefits"],
    });
    expect(r.json!.value.rows).toHaveLength(2);
    const part = await call("get_benefit_tables", { project_id: PROJECT, path: ["rows", 1, "values"] });
    expect(part.json!.value).toEqual({ ridership_daily: [100, 200, 300] });
    const other = await call("get_benefit_tables", { project_id: OTHER });
    expect(other.isError).toBe(true);
  });

  it("give the network tables with each line's facts, riders and energy", async () => {
    const { call } = await connect(["project:read"]);
    const r = await call("get_network_tables", { project_id: PROJECT });
    expect(r.isError).toBe(false);
    expect(r.json!.value).toMatchObject({
      lines: [{ id: "rail:l1", fleet: 4 }],
      infrastructure: { rail: [{ mode: "tram" }] },
      riders_per_weekday: { "rail:l1": [100, 200, 300] },
      energy: { total: { kwh: 5000 } },
      grid_kg_co2e_per_kwh: { kgPerKwh: 0.5, year: 2023 },
      ridership_from: "the benefit formulas",
      ridership_run: null,
      notes: ["one note of the network"],
    });
    expect(r.json!.value.benefits).toBeUndefined();
    const part = await call("get_network_tables", { project_id: PROJECT, path: ["energy", "total", "kwh"] });
    expect(part.json!.value).toBe(5000);
  });

  it("give the fare revenue table per line and year by year", async () => {
    const { call } = await connect(["project:read"]);
    const r = await call("get_fare_tables", { project_id: PROJECT });
    expect(r.isError).toBe(false);
    expect(r.json!.value).toMatchObject({
      structure: "flat",
      currency: "SYP",
      currency_per_2023_international_dollar: 4,
      tariff_zones: 0,
      rows: [{ id: "total", net: [8, 16, 24] }],
      years: [{ year: 1 }],
      draws: 200,
      // Where the riders come from: the run of a full simulation, as the Tables show it.
      ridership_from: "a full simulation's Ridership step",
      ridership_run: {
        run_id: "r1",
        finished_at: "2026-12-25T08:00:00.000Z",
        scenario: "2030 network",
        chosen_in_sim_lab: true,
      },
      notes: ["one note of the fares"],
    });
    const part = await call("get_fare_tables", { project_id: PROJECT, path: ["rows", 0, "gross", 1] });
    expect(part.json!.value).toBe(20);
  });

  it("give the appraisal per line with the cash flow and the tornado", async () => {
    const { call } = await connect(["project:read"]);
    const r = await call("get_appraisal", { project_id: PROJECT });
    expect(r.isError).toBe(false);
    expect(r.json!.value).toMatchObject({
      currency: "SYP",
      rows: [{ id: "total", enpv: [-5, 10, 25] }],
      cash_flow_by_year: [{ year: 1 }],
      tornado: [{ name: "input.capex" }],
      base_scenario_not_used_because: "none",
      notes: ["one note of the appraisal"],
    });
    const part = await call("get_appraisal", { project_id: PROJECT, path: ["rows", 0, "bcr", 1] });
    expect(part.json!.value).toBe(1.2);
  });

  it("give the fit report against what was observed, with the run it compares", async () => {
    const { call } = await connect(["project:read"]);
    const r = await call("get_fit_report", { project_id: PROJECT });
    expect(r.isError).toBe(false);
    expect(r.json!.value).toMatchObject({
      run: { run_id: "r1", scenario: "Base", chosen_in_sim_lab: false },
      geh_hours: 10,
      stations: { matched: 1, geh_under_5_share: 1, rows: [{ id: "Central", observed: 240, modelled: 250 }] },
      counts: { matched: 0 },
      mean_car_km: { modelled: 7.5 },
    });
    const part = await call("get_fit_report", { project_id: PROJECT, path: ["stations", "rows", 0, "geh"] });
    expect(part.json!.value).toBe(0.2);
    expect((await call("get_fit_report", { project_id: OTHER })).isError).toBe(true);
  });

  it("export the network for GIS as an attached file", async () => {
    const { call } = await connect(["project:read"]);
    const r = await call("export_network_gis", { project_id: PROJECT });
    expect(r.isError).toBe(false);
    expect(r.json).toEqual({
      file_name: "p-network.gpkg",
      media_type: "application/geopackage+sqlite3",
      bytes: 3,
    });
    expect(r.content[1].resource).toMatchObject({
      uri: `mobsimlab://projects/${PROJECT}/exports/network.gpkg`,
      blob: Buffer.from([1, 2, 3]).toString("base64"),
    });
    const kml = await call("export_network_gis", { project_id: PROJECT, format: "kml" });
    expect(kml.content[1].resource).toMatchObject({ text: "<kml/>" });
    const none = await call("export_rail_alignments", { project_id: PROJECT });
    expect(none.json).toMatchObject({ exported: false });
  });

  it("export the timetables as CSV or a GTFS feed, and the demand zones", async () => {
    const { call } = await connect(["project:read"]);
    const csv = await call("export_timetables", { project_id: PROJECT });
    expect(csv.json).toMatchObject({ file_name: "p-timetables.csv", bytes: 10 });
    expect(csv.content[1].resource).toMatchObject({ text: "line,mode\n" });
    const gtfs = await call("export_timetables", {
      project_id: PROJECT,
      format: "gtfs",
      agency_timezone: "Asia/Damascus",
    });
    expect(gtfs.json).toMatchObject({ file_name: "p-gtfs.zip", note: expect.stringContaining("left out") });
    const feed = JSON.parse(
      Buffer.from(gtfs.content[1].resource.blob as string, "base64").toString(),
    ) as Loose;
    expect(feed).toEqual({ agencyUrl: "https://mobsimlab.org", timezone: "Asia/Damascus" });
    const zones = await call("export_demand_zones", { project_id: PROJECT });
    expect(zones.json).toMatchObject({ file_name: "zones.geojson", media_type: "application/geo+json" });
  });

  it("save the project as a .mslab file with what the agent chose", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mslab-"));
    const path = join(dir, "p.mslab");
    writeFileSync(path, Buffer.from([0x50, 0x4b, 5, 6]));
    const done = vi.fn(async () => undefined);
    const exportFn = vi.fn(async () => ({ fileName: "Metro.mslab", bytes: 4, path, done }));
    const { call, client } = await connect(["project:read"], { mslab: { export: exportFn } });
    const r = await call("export_project_file", {
      project_id: PROJECT,
      runs: true,
      leave_out: ["elevation"],
    });
    expect(r.json).toEqual({
      file_name: "Metro.mslab",
      media_type: "application/vnd.mobsimlab.project+zip",
      bytes: 4,
    });
    expect(r.content[1].resource).toMatchObject({ blob: "UEsFBg==" });
    expect(exportFn).toHaveBeenCalledWith(
      expect.anything(),
      PROJECT,
      true,
      false,
      true,
      true,
      true,
      true,
      expect.objectContaining({ elevation: false, facts: true, osm: true }),
    );
    expect(done).toHaveBeenCalled();
    // Too large for an agent: refused, and the file is still removed.
    const big = vi.fn(async () => ({ fileName: "Metro.mslab", bytes: 30 * 1024 * 1024, path, done }));
    const other = await connect(["project:read"], { mslab: { export: big } });
    const refused = await other.call("export_project_file", { project_id: PROJECT });
    expect(refused.isError).toBe(true);
    expect(refused.text).toContain("leave out");
    expect(done).toHaveBeenCalledTimes(2);
    expect((await client.listTools()).tools.map((t) => t.name)).toContain("export_project_file");
    rmSync(dir, { recursive: true, force: true });
  });

  it("export the schematic network map or a line's strip map", async () => {
    const { call } = await connect(["project:read"]);
    const svg = await call("export_schematic_map", { project_id: PROJECT });
    expect(svg.json).toMatchObject({ file_name: "p.svg", media_type: "image/svg+xml" });
    expect(svg.content[1].resource).toMatchObject({
      uri: `mobsimlab://projects/${PROJECT}/exports/network-map.svg`,
      text: "<svg/>",
    });
    const png = await call("export_schematic_map", { project_id: PROJECT, line: "rail:t1", format: "png" });
    expect(png.content[1].resource).toMatchObject({ mimeType: "image/png", blob: "iVA=" });
    expect(png.json).toMatchObject({ file_name: "p-t1.png", bytes: 2 });
  });

  it("are not offered where the server cannot work them out", async () => {
    const { client } = await connect(["project:read"], { noTables: true });
    const names = (await client.listTools()).tools.map((t) => t.name);
    expect(names).toContain("get_project");
    expect(names).not.toContain("get_cost_tables");
    expect(names).not.toContain("get_benefit_tables");
    expect(names).not.toContain("get_network_tables");
    expect(names).not.toContain("get_fare_tables");
    expect(names).not.toContain("get_appraisal");
    expect(names).not.toContain("export_network_gis");
    expect(names).not.toContain("export_timetables");
    expect(names).not.toContain("compare_project_scenarios");
    expect(names).not.toContain("write_report");
  });
});

describe("agent extras: comparing scenarios and write-ups (ADR-0035, agent extras)", () => {
  it("compare the scenarios run against run in one table, with the change in percent and each run named", async () => {
    const { call } = await connect(["project:read"]);
    const r = await call("compare_project_scenarios", { project_id: PROJECT });
    expect(r.isError).toBe(false);
    expect(r.json!.currency).toBe("SYP");
    expect(r.json!.units.construction).toBe("SYP");
    expect(r.json!.units.operating).toBe("SYP a year");
    const [now, longer, later, copy] = r.json!.designs;
    // The base scenario is the one the others are compared with, and reads a run that is up to date.
    expect(now).toMatchObject({
      design: "Today",
      scenario_id: "default",
      base_scenario: true,
      riders_from: "run",
      run_source: {
        state: "up_to_date",
        run_id: "r-today",
        finished_at: "2026-12-27T10:00:00.000Z",
        chosen_in_sim_lab: false,
      },
    });
    expect(now.run_source.changed_since).toBeUndefined();
    expect(now.change_pct).toBeUndefined();
    expect(longer).toMatchObject({
      design: "Longer line",
      scenario_id: "s1",
      figures: { railKm: 15, construction: 600_000_000 },
      run_source: {
        state: "out_of_date",
        run_id: "r-longer",
        chosen_in_sim_lab: true,
        changed_since: ["railway"],
      },
    });
    expect(longer.base_scenario).toBeUndefined();
    // Unchanged figures are left out of the change.
    expect(longer.change_pct).toEqual(expect.objectContaining({ railKm: 50, fleet: 50 }));
    expect(longer.change_pct.stops).toBeUndefined();
    expect(longer.riders_per_weekday).toEqual({ low: 1000, medium: 1250, high: 1500 });
    expect(longer.within_walking_reach).toEqual({ people: 50_000, jobs: 10_000 });
    expect(longer.change_pct).toEqual(
      expect.objectContaining({ riders_medium: 25, people_within_reach: 25 }),
    );
    expect(longer.change_pct.jobs_within_reach).toBeUndefined();
    // A scenario without a run says so, and its riders come from the formulas.
    expect(later).toMatchObject({
      design: "2040",
      riders_from: "formulas",
      run_source: { state: "missing" },
    });
    expect(later.run_source.run_id).toBeUndefined();
    expect(later.run_source.note).toMatch(/Run it in Sim Lab/);
    // A copy saved before scenarios has no runs at all.
    expect(copy).toMatchObject({
      design: "Old copy",
      copy_saved_before_scenarios: "c1",
      saved_at: "2026-12-08T10:00:00Z",
      riders_from: "formulas",
    });
    expect(copy.run_source).toBeUndefined();
    expect(copy.scenario_id).toBeUndefined();
    expect(r.json!.notes).toEqual(["Longer line: one note"]);
  });

  it("write a report as one HTML file with escaped text, tables and maps inside", async () => {
    const { call } = await connect(["project:read"]);
    const r = await call("write_report", {
      project_id: PROJECT,
      title: "Tram <b>options</b>",
      summary: "The longer line carries more & costs more.",
      sections: [
        {
          heading: "Where",
          paragraphs: ["<script>alert(1)</script>"],
          map: { center: [36.3, 33.5], caption: "Centre" },
        },
        {
          heading: "Figures",
          table: {
            caption: "Designs",
            columns: ["Design", "Route km"],
            rows: [
              ["Current", 10],
              ["Longer", 15000],
            ],
          },
        },
      ],
    });
    expect(r.isError).toBe(false);
    expect(r.json).toMatchObject({ file_name: "Tram boptionsb.html", media_type: "text/html" });
    const html = r.content[1].resource.text as string;
    expect(html.startsWith("<!DOCTYPE html>")).toBe(true);
    expect(html).toContain("<title>Tram &lt;b&gt;options&lt;/b&gt;</title>");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).not.toContain("<script");
    expect(html).toContain("more &amp; costs more");
    expect(html).toContain('<td class="n">15,000</td>');
    expect(html).toContain('src="data:image/svg+xml;base64,');
    expect(html).toContain("<figcaption>Centre</figcaption>");
    expect(html).toContain("OpenStreetMap contributors");
    expect(html).toContain("Metro");
    const many = await call("write_report", {
      project_id: PROJECT,
      title: "Maps",
      sections: Array.from({ length: 9 }, (_, i) => ({ heading: `M${i}`, map: { center: [36.3, 33.5] } })),
    });
    expect(many.isError).toBe(true);
    expect(many.text).toContain("at most 8 maps");
    const noPlace = await call("write_report", {
      project_id: PROJECT,
      title: "Maps",
      sections: [{ heading: "M", map: {} }],
    });
    expect(noPlace.text).toContain("needs center");
  });
});

describe("pick and outline", () => {
  it("walk keys and positions", () => {
    expect(pick({ a: [{ b: 1 }] }, ["a", 0, "b"])).toBe(1);
    expect(() => pick({ a: [] }, ["a", 0])).toThrow('nothing at ["a",0]');
    expect(() => pick({ a: 1 }, ["toString"])).toThrow();
    expect(() => pick({ a: [1, 2] }, ["a", "b"])).toThrow(
      'nothing at ["a","b"]: ["a"] is a list of 2 items; give a position from 0 to 1, not a key',
    );
    expect(() => pick({ a: { b: 1 } }, ["a", 0])).toThrow('["a"] has the keys b; give a key, not a position');
    expect(() => pick({ a: 1 }, ["a", "b"])).toThrow('["a"] is a number, which has no parts');
  });

  it("size each key", () => {
    expect(outline({ a: [1, 2], b: "xy" })).toEqual({ a: { list_length: 2, chars: 5 }, b: { chars: 4 } });
    expect(outline([{ a: 1 }, 2])).toEqual({ list_length: 2, first_item_chars: 7 });
    expect(outline([])).toEqual({ list_length: 0, first_item_chars: 0 });
    expect(outline("long text")).toEqual({ chars: 11 });
  });

  it("say what is at a path that has no parts", () => {
    expect(() => pick({ a: {} }, ["a", "b"])).toThrow('nothing at ["a","b"]: ["a"] is an empty object');
    expect(() => pick({ a: null }, ["a", "b"])).toThrow('["a"] is null, which has no parts');
  });
});

const reportBuilt = () => existsSync(join(wasmDir(), "assumptions-report", "assumptions-report.mjs"));

// The bundle is built by `pnpm --filter @mobsimlab/web build:report` (CI builds it before the tests).
describe.skipIf(!reportBuilt())("the assumptions report for agents", () => {
  it("is the Preferences tab's report, filtered and paged", async () => {
    const { call } = await connect(["project:read"]);
    const r = await call("get_assumptions_report", { project_id: PROJECT, mode: "metro", limit: 5 });
    expect(r.isError).toBe(false);
    expect(r.json!.total_lines).toBeGreaterThan(100);
    expect(r.json!.lines).toHaveLength(5);
    expect(r.json!.lines.every((l: Loose) => l.mode === "metro")).toBe(true);
    expect(r.json!.next_offset).toBe(5);
    expect(r.json!.changed).toBe(0);
    expect(r.json!.groups).toContain("Modes");
    const line = r.json!.lines[0];
    expect(line).toMatchObject({ changed: false, reason: "" });
    expect(["cited", "documented", "educated-guess"]).toContain(line.basis);
    expect(r.json!.other_choices.default_turnouts[0].mode).toBe("metro");
    const changed = await call("get_assumptions_report", { project_id: PROJECT, changed_only: true });
    expect(changed.json!.lines).toEqual([]);
  });
});

describe("a write tool's answer when the agent proposes its changes", () => {
  const part = { projectId: PROJECT, kind: "street-lines", proposalId: "p1", version: 21, liveVersion: 20 };

  it("says proposed, with the proposal and the project's own version", () => {
    const v = asProposed({ kind: "street-lines", saved: true, version: 21, line: { id: "B7" } }, [
      part,
    ]) as Loose;
    expect(v).toMatchObject({
      saved: false,
      proposed: true,
      proposal_id: "p1",
      version: 21,
      line: { id: "B7" },
      proposed_parts: [{ kind: "street-lines", proposal_version: 21, live_version: 20 }],
    });
    expect(v.note).toContain("street-lines version 20");
  });

  it("is left alone when nothing was proposed or nothing was saved", () => {
    const saved = { saved: true, version: 3 };
    expect(asProposed(saved, [])).toBe(saved);
    const refused = { saved: false, note: "no" };
    expect(asProposed(refused, [part])).toBe(refused);
  });
});

describe("replyText", () => {
  it("indents a short answer and sends a long one without white space", () => {
    expect(replyText({ a: [1, 2] })).toBe('{\n "a": [\n  1,\n  2\n ]\n}');
    const points = Array.from({ length: 5000 }, (_, i) => [i, i]);
    const long = replyText({ points });
    expect(long).toBe(JSON.stringify({ points }));
    expect(JSON.stringify({ points }, null, 1).length).toBeGreaterThan(INDENTED_MAX_CHARS);
  });
});
