import { ResourceTemplate } from "@modelcontextprotocol/server";
import { z } from "zod";
import { type AnalysisService, type DemandPoint } from "./analysis.service";
import DEFAULTS from "./defaults.json";
import { exportGtfs } from "./gtfs-export";
import { KPI_CATALOGUE_VERSION, KPIS } from "./kpis";
import { demandPoints, type McpToolHost, scenarioId, ToolRefusal } from "./mcp.host";
import type { Scope } from "./oauth";
import { Raw } from "./raw";
import { changeSchema, clockS, lonLat } from "./scenario";
import type { ScenariosService } from "./scenarios.service";

/**
 * Benchmarking agent scenarios on the KPI catalogue and exporting one as GTFS, with the resources (KPI catalogue,
 * assumptions, change commands, scenarios) and prompts that go with them (ADR-0035).
 */

export interface BenchmarkToolDeps {
  scenarios: ScenariosService;
  analysis: AnalysisService;
  /** Origin of this instance, the default agency URL of a GTFS export. */
  instanceUrl?: string;
  /** The connection's scopes: the scenario resources need project:read. */
  scopes: readonly Scope[];
}

/** Purpose: register the benchmark and GTFS export tools, the resources and the prompts, in today's order. */
export function registerBenchmarkTools(h: McpToolHost, d: BenchmarkToolDeps): void {
  const { server, run, scenario } = h;
  const read = { readOnlyHint: true, openWorldHint: false } as const;
  const analysisRead = { readOnlyHint: true, openWorldHint: true } as const;

  server.registerTool(
    "benchmark_scenarios",
    {
      title: "Benchmark scenarios",
      description:
        "One table of KPIs (from the KPI catalogue) for each scenario: size, peak vehicles, fleet, vehicle-km and -hours, median stop spacing, 15-minute walk coverage, SDG 11.2.1 and, with od_pairs, median journey time. Results are deterministic: the same scenarios give the same numbers.",
      inputSchema: z.object({
        scenario_ids: z.array(scenarioId).min(1).max(8),
        od_pairs: z
          .array(z.tuple([lonLat, lonLat]))
          .max(50)
          .optional()
          .describe("[[from], [to]] pairs for journey times"),
        depart_at: z
          .string()
          .regex(/^\d{1,2}:\d{2}$/)
          .default("08:00"),
        demand_points: demandPoints,
      }),
      annotations: analysisRead,
    },
    run(
      "analysis:run",
      async (a: {
        scenario_ids: string[];
        od_pairs?: [[number, number], [number, number]][];
        depart_at: string;
        demand_points?: DemandPoint[];
      }) => {
        const rows = [];
        for (const id of a.scenario_ids) {
          // Each scenario with its own project's values (or the library's).
          const s = await scenario(id, "benchmark_scenarios");
          rows.push({
            scenario: { id: s.id, name: s.name, version: s.version, project_id: s.doc.project_id ?? null },
            ...(await d.analysis.benchmark(s.doc, {
              odPairs: a.od_pairs,
              departS: clockS(a.depart_at),
              demand: a.demand_points,
            })),
          });
        }
        return {
          kpi_catalogue: KPI_CATALOGUE_VERSION,
          kpis: KPIS.map((k) => ({ id: k.id, unit: k.unit, better: k.better })),
          rows,
        };
      },
    ),
  );

  // ---- Export ---------------------------------------------------------------------------------
  const ymd = /^\d{8}$/;
  server.registerTool(
    "export_gtfs",
    {
      title: "Export as GTFS",
      description:
        "The scenario's stops and lines as a GTFS Schedule feed (zip): agency, stops, routes, a weekday calendar, trips with frequencies, stop_times and feed_info, from the same timetable plan_journey rides. Returns the zip as an embedded file and the row count of each file.",
      inputSchema: z.object({
        scenario_id: scenarioId,
        agency_timezone: z
          .string()
          .min(1)
          .max(64)
          .regex(/^[A-Za-z_]+(\/[A-Za-z0-9_+-]+)*$/)
          .describe("IANA time zone of the service area, e.g. Europe/Berlin"),
        agency_name: z.string().min(1).max(200).optional().describe("default: the scenario name"),
        agency_url: z
          .url({ protocol: /^https?$/ })
          .optional()
          .describe("default: this MobSimLab instance"),
        lang: z.string().min(2).max(12).default("en"),
        start_date: z.string().regex(ymd).optional().describe("YYYYMMDD, default today"),
        end_date: z.string().regex(ymd).optional().describe("YYYYMMDD, default one year after the start"),
        include_text: z
          .boolean()
          .default(false)
          .describe("also return the text of each file (for small scenarios)"),
      }),
      annotations: read,
    },
    run(
      "project:read",
      async (a: {
        scenario_id: string;
        agency_timezone: string;
        agency_name?: string;
        agency_url?: string;
        lang: string;
        start_date?: string;
        end_date?: string;
        include_text: boolean;
      }) => {
        const s = await scenario(a.scenario_id, "export_gtfs");
        const day = (t: Date) => t.toISOString().slice(0, 10).replaceAll("-", "");
        const start = a.start_date ?? day(new Date());
        const startT = Date.UTC(+start.slice(0, 4), +start.slice(4, 6) - 1, +start.slice(6, 8));
        const end = a.end_date ?? day(new Date(startT + 365 * 86_400_000));
        if (end < start) throw new ToolRefusal("end_date is before start_date");
        const feed = exportGtfs(s.doc, d.analysis, {
          agencyName: a.agency_name ?? s.name,
          agencyUrl: a.agency_url ?? d.instanceUrl ?? "https://mobsimlab.org",
          timezone: a.agency_timezone,
          lang: a.lang,
          startDate: start,
          endDate: end,
        });
        const name = `${s.name.replace(/[^A-Za-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "") || "scenario"}-gtfs.zip`;
        const summary = {
          file_name: name,
          bytes: feed.zip.length,
          rows: feed.rows,
          service: `weekdays ${start}–${end}, lines at their headways (frequencies.txt)`,
          note: "Generated by MobSimLab from an agent scenario; not checked with the MobilityData GTFS Validator.",
          ...(a.include_text ? { files: feed.files } : {}),
        };
        return new Raw([
          { type: "text", text: JSON.stringify(summary, null, 1) },
          {
            type: "resource",
            resource: {
              uri: `mobsimlab://scenarios/${s.id}/gtfs.zip`,
              mimeType: "application/zip",
              blob: feed.zip.toString("base64"),
            },
          },
        ]);
      },
    ),
  );

  // ---- Resources ------------------------------------------------------------------------------
  server.registerResource(
    "kpi-catalogue",
    "mobsimlab://kpis",
    {
      title: "KPI catalogue",
      description: "Every benchmark figure with unit, formula and source",
      mimeType: "application/json",
    },
    async (uri) => ({
      contents: [
        {
          uri: uri.href,
          mimeType: "application/json",
          text: JSON.stringify({ version: KPI_CATALOGUE_VERSION, kpis: KPIS }),
        },
      ],
    }),
  );
  server.registerResource(
    "assumptions",
    "mobsimlab://assumptions/agent-defaults",
    {
      title: "Assumptions",
      description: "Defaults the analyses use, with assumption-library keys",
      mimeType: "application/json",
    },
    async (uri) => ({
      contents: [{ uri: uri.href, mimeType: "application/json", text: JSON.stringify(DEFAULTS) }],
    }),
  );
  server.registerResource(
    "change-schema",
    "mobsimlab://schemas/changes",
    {
      title: "Change commands",
      description: "JSON Schema of the apply_changes commands",
      mimeType: "application/schema+json",
    },
    async (uri) => ({
      contents: [
        {
          uri: uri.href,
          mimeType: "application/schema+json",
          text: JSON.stringify(z.toJSONSchema(changeSchema)),
        },
      ],
    }),
  );
  if (d.scopes.includes("project:read"))
    server.registerResource(
      "scenario",
      new ResourceTemplate("mobsimlab://scenarios/{id}", {
        list: async () => ({
          resources: (await d.scenarios.list(h.userId)).map((s) => ({
            uri: `mobsimlab://scenarios/${s.id}`,
            name: s.name,
            mimeType: "application/json",
          })),
        }),
      }),
      { title: "Scenario", description: "A scenario document", mimeType: "application/json" },
      async (uri, { id }) => {
        const s = await d.scenarios.get(h.userId, String(id));
        return { contents: [{ uri: uri.href, mimeType: "application/json", text: JSON.stringify(s.doc) }] };
      },
    );

  // ---- Prompts --------------------------------------------------------------------------------
  server.registerPrompt(
    "benchmark_scenarios",
    {
      title: "Benchmark these scenarios",
      description: "Compare scenarios on the KPI catalogue and explain the trade-offs",
      argsSchema: z.object({ scenario_ids: z.string().describe("comma-separated scenario ids") }),
    },
    ({ scenario_ids }) => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text:
              `Run benchmark_scenarios on ${scenario_ids}. Present one table, KPI by scenario, with units. Say which ` +
              "scenario is better on each KPI using the catalogue's direction, quote the basis of the coverage figures, " +
              "and name the trade-offs (for example coverage against peak vehicles).",
          },
        },
      ],
    }),
  );
  server.registerPrompt(
    "check_walk_coverage",
    {
      title: "Check walk coverage and stop spacing",
      description: "Report the 15-minute walk coverage, SDG 11.2.1 and stop spacing of a scenario",
      argsSchema: z.object({ scenario_id: z.string() }),
    },
    ({ scenario_id }) => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text:
              `For scenario ${scenario_id}: run coverage_report (walk_minutes, then sdg_11_2_1), measure_stop_spacing and ` +
              "find_coverage_gaps. Lead with the 15-minute walk coverage and its basis sentence, list lines with stops " +
              "too close or too far apart, and show the five largest gaps.",
          },
        },
      ],
    }),
  );
  server.registerPrompt(
    "reach_coverage_target",
    {
      title: "Find the cheapest change that reaches a coverage target",
      description:
        "Add or move stops until the 15-minute walk coverage reaches a target, in a copy of the scenario",
      argsSchema: z.object({ scenario_id: z.string(), target_pct: z.string().describe("e.g. 90") }),
    },
    ({ scenario_id, target_pct }) => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text:
              `Copy scenario ${scenario_id} with create_scenario (parent_scenario_id). Then repeat: coverage_report, ` +
              `suggest_stop_locations with k = 1, apply the suggestion, until the 15-minute walk coverage reaches ${target_pct} % ` +
              "or no suggestion gains anything. Keep stop spacing inside the guidance range. Finish with benchmark_scenarios " +
              "on the original and the copy, and list every stop you added.",
          },
        },
      ],
    }),
  );
}
