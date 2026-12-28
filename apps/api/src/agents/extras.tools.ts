import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { NotFoundException } from "@nestjs/common";
import type { InstanceRole, RunStatus } from "../db/database";
import type { ProjectActor, ProjectsService } from "../projects/projects.service";
import type { ProjectRunsService } from "../simulation/project-runs";
import type { ScenarioRunSource } from "../simulation/project-runs/tables";
import type { RunsService } from "../simulation/runs.service";
import { agentCall } from "./agent-call";
import { AgentRefusal } from "./raw";
import type { Scope } from "./oauth";
import { exported } from "./project.tools";
import { brief, summariseResult } from "./run.tools";
import { fitBox } from "./view.tools";

/**
 * Tools of the agent extras (ADR-0035, agent extras): waiting for runs instead of polling them, the Tables tab's
 * scenario comparison in one call, and write-ups as a file with maps and tables.
 */

export interface ExtraToolDeps {
  runs?: RunsService;
  /** The Tables tab's calculations and the map pictures made on the server; absent: those tools are not offered. */
  projectRuns?: ProjectRunsService;
  projects?: ProjectsService;
}

/** The figures of the scenario comparison with their units, in the Tables tab's order. */
export const COMPARED: readonly { key: string; unit: string }[] = [
  { key: "lines", unit: "lines" },
  { key: "railKm", unit: "km" },
  { key: "trackKm", unit: "km" },
  { key: "streetKm", unit: "km" },
  { key: "stations", unit: "stations" },
  { key: "stops", unit: "stops" },
  { key: "tunnelKm", unit: "km" },
  { key: "bridgeKm", unit: "km" },
  { key: "fleet", unit: "vehicles" },
  { key: "inService", unit: "vehicles" },
  { key: "kmPerYear", unit: "vehicle-km a year" },
  { key: "capacityPerHour", unit: "places an hour" },
  { key: "construction", unit: "currency" },
  { key: "operating", unit: "currency a year" },
];

/** Purpose: a figure's change from the current design in percent, rounded; null when equal or the base is 0. */
export function changePct(v: number, base: number): number | null {
  if (Math.abs(v - base) < 1e-9 || base === 0) return null;
  return Math.round(((v - base) / Math.abs(base)) * 1000) / 10;
}

/**
 * Purpose: a scenario's run as compare_project_scenarios gives it: the full simulation it reads (its id, when it
 * finished, whether it was chosen in Sim Lab) and whether it is up to date, out of date (with what changed since)
 * or missing. Pure.
 */
export function runSource(s: ScenarioRunSource | undefined): Record<string, unknown> {
  if (!s || s.state === "missing" || !s.run)
    return {
      state: "missing",
      note: "the scenario has no full simulation with its Ridership step; Run it in Sim Lab",
    };
  return {
    state: s.state,
    run_id: s.run.run_id,
    finished_at: s.run.finished_at,
    chosen_in_sim_lab: s.run.chosen_in_sim_lab,
    ...(s.state === "out_of_date" ? { changed_since: s.run.changed_since } : {}),
    ...(s.riders_from_run ? {} : { note: "the run's riders were not read: the design has no service" }),
  };
}

/** Most sections, maps and table rows of one write-up. */
export const REPORT_LIMITS = { sections: 40, maps: 8, rows: 300, columns: 20 } as const;

/** Purpose: text made safe to put in HTML. */
export function escapeHtml(v: unknown): string {
  return String(v ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** One section of a write-up, as the agent gives it. */
export interface ReportSection {
  heading: string;
  paragraphs?: string[];
  table?: { caption?: string; columns: string[]; rows: (string | number | null)[][] };
  map?: {
    center?: [number, number];
    radius_m?: number;
    bbox?: [number, number, number, number];
    labels: boolean;
    marks?: { at: [number, number]; label?: string }[];
    caption?: string;
  };
}

/**
 * Purpose: the write-up as one HTML file that opens in any browser and prints to PDF: the title, a summary,
 * the sections (text, tables, and maps as pictures inside the file) and the sources. Everything the agent wrote
 * is escaped; each map is an SVG picture in an <img>, so nothing in it can run.
 * Inputs: the title, the summary, the sections, the pictures by section index, the project's name, the time.
 * Output: the HTML text.
 */
export function reportHtml(
  title: string,
  summary: string | undefined,
  sections: ReportSection[],
  maps: Map<number, string>,
  projectName: string,
  madeAt: Date,
): string {
  const body = sections
    .map((s, i) => {
      const out = [`<section><h2>${escapeHtml(s.heading)}</h2>`];
      for (const p of s.paragraphs ?? []) out.push(`<p>${escapeHtml(p)}</p>`);
      const svg = maps.get(i);
      if (svg)
        out.push(
          `<figure><img alt="${escapeHtml(s.map?.caption ?? s.heading)}" src="data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}">` +
            (s.map?.caption ? `<figcaption>${escapeHtml(s.map.caption)}</figcaption>` : "") +
            `</figure>`,
        );
      if (s.table) {
        const num = (v: unknown) => typeof v === "number";
        out.push(
          `<table>${s.table.caption ? `<caption>${escapeHtml(s.table.caption)}</caption>` : ""}<thead><tr>` +
            s.table.columns.map((c) => `<th>${escapeHtml(c)}</th>`).join("") +
            `</tr></thead><tbody>` +
            s.table.rows
              .map(
                (r) =>
                  `<tr>${r.map((c) => `<td${num(c) ? ' class="n"' : ""}>${escapeHtml(num(c) ? (c as number).toLocaleString("en") : c)}</td>`).join("")}</tr>`,
              )
              .join("") +
            `</tbody></table>`,
        );
      }
      out.push(`</section>`);
      return out.join("\n");
    })
    .join("\n");
  const sources = maps.size
    ? `<p>Maps: streets © OpenStreetMap contributors, available under the Open Database License (ODbL).</p>`
    : "";
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
body{font-family:system-ui,sans-serif;max-width:52rem;margin:2rem auto;padding:0 1rem;color:#1e293b;line-height:1.5}
h1{font-size:1.75rem;margin-bottom:.25rem}h2{font-size:1.25rem;margin-top:2rem;border-bottom:1px solid #e2e8f0}
.meta{color:#64748b;font-size:.9rem}.summary{font-size:1.05rem;background:#f8fafc;border-left:4px solid #6366f1;padding:.5rem 1rem}
figure{margin:1rem 0}figure img{width:100%;height:auto;border:1px solid #e2e8f0}figcaption{color:#475569;font-size:.9rem}
table{border-collapse:collapse;width:100%;margin:1rem 0;font-size:.9rem}caption{text-align:left;font-weight:600;padding:.25rem 0}
th,td{border:1px solid #e2e8f0;padding:.25rem .5rem;text-align:left;vertical-align:top}th{background:#f1f5f9}td.n{text-align:right;font-variant-numeric:tabular-nums}
footer{margin-top:3rem;color:#64748b;font-size:.85rem;border-top:1px solid #e2e8f0}
@media print{body{margin:0;max-width:none}section{break-inside:avoid-page}}
</style>
</head>
<body>
<h1>${escapeHtml(title)}</h1>
<p class="meta">${escapeHtml(projectName)} · ${escapeHtml(madeAt.toISOString().slice(0, 16).replace("T", " "))} UTC</p>
${summary ? `<p class="summary">${escapeHtml(summary)}</p>` : ""}
${body}
<footer>
<p>Made in MobSimLab from the project's saved data.</p>
${sources}
</footer>
</body>
</html>
`;
}

/** What the tools need from the MCP server: the agent, and the scope-checking wrapper of mcp.tools.ts. */
export interface ExtraToolHost {
  server: McpServer;
  userId: string;
  role: InstanceRole;
  connectionId: string;
  clientName: string;
  requestId: string | null;
  run: <A>(
    scope: Scope | readonly Scope[],
    fn: (args: A) => Promise<unknown>,
  ) => (args: A) => Promise<CallToolResult>;
}

/** Default and longest wait of one wait_for_run call, seconds. Many MCP clients give up on a call after 60 s. */
export const WAIT_DEFAULT_S = 50;
export const WAIT_MAX_S = 600;
/** How often a waiting call looks at the runs, ms (tests shorten it). */
export const waitPoll = { everyMs: 3000 };

const ENDED: readonly RunStatus[] = ["done", "failed", "cancelled"];
const projectId = z.uuid().describe("project id from list_projects");

/** Purpose: wait `ms`, or less when the agent hangs up. */
export function pause(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve();
    const t = setTimeout(done, ms);
    function done() {
      clearTimeout(t);
      signal?.removeEventListener("abort", done);
      resolve();
    }
    signal?.addEventListener("abort", done, { once: true });
  });
}

/** Purpose: register the extras' tools on the agent's MCP server. */
export function registerExtraTools(h: ExtraToolHost, d: ExtraToolDeps): void {
  const { server, run } = h;
  const actor: ProjectActor = { userId: h.userId, role: h.role, ipHash: null, requestId: h.requestId };
  const runs = d.runs;

  if (runs)
    server.registerTool(
      "wait_for_run",
      {
        title: "Wait for runs to finish",
        description:
          "Waits until runs of a project finish (done, failed or cancelled) and then answers with each run's " +
          "status and result summary, as get_run_status gives it, so the agent need not ask again and again. With " +
          "until all (default) it waits for every run, with any for the first one. It answers after timeout_s " +
          `seconds at the latest (default ${WAIT_DEFAULT_S}, at most ${WAIT_MAX_S}) with where each run stands; ` +
          "then call it again. Many apps end a tool call after about a minute, so keep timeout_s under 60 unless " +
          "yours waits longer.",
        inputSchema: {
          project_id: projectId,
          run_ids: z
            .array(z.uuid())
            .min(1)
            .max(20)
            .describe("run ids from start_run, run_sweep, start_road_run, start_demand_run or list_runs"),
          until: z.enum(["all", "any"]).default("all"),
          timeout_s: z.number().int().min(1).max(WAIT_MAX_S).default(WAIT_DEFAULT_S),
        },
        annotations: { readOnlyHint: true, openWorldHint: false },
      },
      run(
        "simulation:run",
        async (a: { project_id: string; run_ids: string[]; until: "all" | "any"; timeout_s: number }) => {
          const ids = [...new Set(a.run_ids)];
          const signal = agentCall()?.signal;
          const deadline = Date.now() + a.timeout_s * 1000;
          const started = Date.now();
          let now = await runs.statuses(actor, a.project_id, ids);
          const missing = ids.filter((id) => !now.some((r) => r.id === id));
          if (missing.length)
            throw new NotFoundException(`no such run in this project: ${missing.join(", ")}`);
          const ended = () => now.filter((r) => ENDED.includes(r.status));
          const settled = () => (a.until === "any" ? ended().length > 0 : ended().length === now.length);
          while (!settled() && Date.now() < deadline && !signal?.aborted) {
            await pause(Math.min(waitPoll.everyMs, Math.max(0, deadline - Date.now())), signal);
            now = await runs.statuses(actor, a.project_id, ids);
          }
          const out = await Promise.all(
            now.map(async (r) =>
              ENDED.includes(r.status)
                ? (async () => {
                    const full = await runs.get(actor, a.project_id, r.id);
                    return { run: brief(full), result: summariseResult(full) };
                  })()
                : { run: brief(r), progress: r.progress },
            ),
          );
          return {
            finished: settled(),
            waited_s: Math.round((Date.now() - started) / 100) / 10,
            runs: out,
            ...(settled()
              ? {}
              : {
                  note:
                    a.until === "any"
                      ? "no run has finished yet; call wait_for_run again to keep waiting"
                      : `${ended().length} of ${now.length} runs have finished; call wait_for_run again to keep waiting`,
                }),
          };
        },
      ),
    );

  const tables = d.projectRuns;
  const projects = d.projects;
  if (tables && projects) {
    server.registerTool(
      "compare_project_scenarios",
      {
        title: "Compare the project's scenarios",
        description:
          "The Tables tab's Compare scenarios table in one call: each of the project's scenarios (the objects " +
          "that belong to it, as the page's columns) and each copy of the design saved in the Tables tab before " +
          "scenarios, side by side, worked out now as the page works it out: lines, route km of rail and street " +
          "lines, track km, stations, stops, km in tunnel and on bridges, fleet with spares, vehicles in service, " +
          "vehicle-km a year, places an hour, and the medium construction and yearly operating cost at the cost " +
          "library's prices, in the project's currency; and, from the benefit tables, weekday riders of all lines " +
          "(low, medium, high) and the people and jobs within walking reach of the stations and stops (each mode's " +
          "catchment, mode.catchment_m). Scenarios are compared run against run: each scenario's riders are those " +
          "of the full simulation it reads (the one chosen in Sim Lab as its source, else the newest with its " +
          "Ridership step), and its run_source names that run (run_id, finished_at, chosen_in_sim_lab) and says " +
          "whether it is up_to_date, out_of_date (with the saved parts changed since it started, changed_since; " +
          "a change to any scenario's objects counts), unknown (a run from before runs kept their record) or " +
          "missing (no such run: Run the scenario in Sim Lab). riders_from says whether riders came from the run " +
          "or from the benefit tables' formulas, which give them for a scenario without a run and for a copy, " +
          "which has no runs. Each design's figures come with their change in percent from the base scenario's. " +
          "Every railway is built with its terrain heights and the benefit tables run once per design, so this " +
          "takes a few minutes, longer with many scenarios.",
        inputSchema: { project_id: projectId },
        annotations: { readOnlyHint: true, openWorldHint: true },
      },
      run("project:read", async (a: { project_id: string }) => {
        const c = await tables.scenarioComparison(actor, a.project_id);
        const ref = c.designs.find((x) => x.base) ?? c.designs[0]!;
        const base = ref.figures;
        const round = (v: number) => Math.round(v * 100) / 100;
        return {
          currency: c.currency,
          units: Object.fromEntries(COMPARED.map((f) => [f.key, f.unit.replace("currency", c.currency)])),
          designs: c.designs.map((dsg) => ({
            design: dsg.name,
            ...(dsg.kind === "scenario"
              ? { scenario_id: dsg.id, ...(dsg.base ? { base_scenario: true } : {}) }
              : { copy_saved_before_scenarios: dsg.id, saved_at: dsg.savedAt }),
            ...(dsg.kind === "scenario" ? { run_source: runSource(dsg.source) } : {}),
            riders_from: dsg.demandRidership ? "run" : "formulas",
            figures: Object.fromEntries(COMPARED.map((f) => [f.key, round(dsg.figures[f.key] ?? 0)])),
            riders_per_weekday: dsg.riders
              ? {
                  low: Math.round(dsg.riders[0]),
                  medium: Math.round(dsg.riders[1]),
                  high: Math.round(dsg.riders[2]),
                }
              : null,
            within_walking_reach: dsg.coverage
              ? { people: Math.round(dsg.coverage.people), jobs: Math.round(dsg.coverage.jobs) }
              : null,
            ...(dsg === ref
              ? {}
              : {
                  change_pct: Object.fromEntries(
                    [
                      ...COMPARED.map((f) => [f.key, dsg.figures[f.key] ?? 0, base[f.key] ?? 0] as const),
                      ["riders_medium", dsg.riders?.[1] ?? 0, ref.riders?.[1] ?? 0] as const,
                      ["people_within_reach", dsg.coverage?.people ?? 0, ref.coverage?.people ?? 0] as const,
                      ["jobs_within_reach", dsg.coverage?.jobs ?? 0, ref.coverage?.jobs ?? 0] as const,
                    ].flatMap(([k, v, b]) => {
                      const p = changePct(v, b);
                      return p === null ? [] : [[k, p]];
                    }),
                  ),
                }),
          })),
          ...(c.designs.length === 1
            ? { note: "the project has one scenario and no saved copies; only it is shown" }
            : {}),
          ...(c.notes.length ? { notes: c.notes } : {}),
        };
      }),
    );

    const cell = z.union([z.string().max(500), z.number(), z.null()]);
    const lonLat = z.tuple([z.number().min(-180).max(180), z.number().min(-85).max(85)]);
    server.registerTool(
      "write_report",
      {
        title: "Write a report file",
        description:
          "Makes a short write-up as one HTML file that opens in any browser and prints to PDF, and gives it back " +
          "attached: a title, a summary, and sections with paragraphs, a table and a map of the project. Maps are " +
          "drawn as view_map draws them (the project's lines, stops, stations, tracks and depots, the streets from " +
          "OpenStreetMap and numbered marks), from a centre and radius or a bbox, and put inside the file. Fill " +
          "tables with figures from the other tools (get_network_tables, compare_project_scenarios, " +
          "get_appraisal, coverage_report and so on); write in plain text, one paragraph per item. " +
          `At most ${REPORT_LIMITS.sections} sections, ${REPORT_LIMITS.maps} maps, ${REPORT_LIMITS.rows} rows and ` +
          `${REPORT_LIMITS.columns} columns a table. Give the file to the person; it is not saved in MobSimLab.`,
        inputSchema: {
          project_id: projectId,
          title: z.string().trim().min(1).max(200),
          summary: z.string().trim().max(3000).optional().describe("the key findings, shown first"),
          sections: z
            .array(
              z.object({
                heading: z.string().trim().min(1).max(200),
                paragraphs: z.array(z.string().max(5000)).max(30).optional(),
                table: z
                  .object({
                    caption: z.string().max(300).optional(),
                    columns: z.array(z.string().max(200)).min(1).max(REPORT_LIMITS.columns),
                    rows: z.array(z.array(cell).max(REPORT_LIMITS.columns)).max(REPORT_LIMITS.rows),
                  })
                  .optional(),
                map: z
                  .object({
                    center: lonLat.optional(),
                    radius_m: z.number().min(25).max(20_000).optional(),
                    bbox: z.tuple([z.number(), z.number(), z.number(), z.number()]).optional(),
                    labels: z.boolean().default(true),
                    marks: z
                      .array(z.object({ at: lonLat, label: z.string().trim().max(60).optional() }))
                      .max(50)
                      .optional(),
                    caption: z.string().max(300).optional(),
                  })
                  .optional(),
              }),
            )
            .min(1)
            .max(REPORT_LIMITS.sections),
          file_name: z
            .string()
            .regex(/^[\w .-]{1,80}$/)
            .optional()
            .describe("without .html; default from the title"),
        },
        annotations: { readOnlyHint: true, openWorldHint: true },
      },
      run(
        "project:read",
        async (a: {
          project_id: string;
          title: string;
          summary?: string;
          sections: ReportSection[];
          file_name?: string;
        }) => {
          const withMaps = a.sections.flatMap((s, i) => (s.map ? [i] : []));
          if (withMaps.length > REPORT_LIMITS.maps)
            throw new AgentRefusal(
              `a report has at most ${REPORT_LIMITS.maps} maps; it has ${withMaps.length}`,
            );
          for (const i of withMaps)
            if (!a.sections[i]!.map!.center && !a.sections[i]!.map!.bbox)
              throw new AgentRefusal(`the map of section ${i + 1} needs center (with radius_m) or bbox`);
          const project = (await projects.get(actor, a.project_id)).name;
          const maps = new Map<number, string>();
          const notes: string[] = [];
          for (const i of withMaps) {
            const m = a.sections[i]!.map!;
            const [width, height] = [960, 640];
            const view = await tables.mapView(actor, a.project_id, {
              bbox: fitBox(m, width, height),
              width,
              height,
              streets: true,
              aerial: false,
              scenario: null,
              labels: m.labels,
              ...(m.marks ? { marks: m.marks } : {}),
            });
            maps.set(i, view.svg);
            notes.push(...view.notes.map((n) => `map of section ${i + 1}: ${n}`));
          }
          const html = reportHtml(a.title, a.summary, a.sections, maps, project, new Date());
          const name = `${
            (a.file_name ?? a.title)
              .replace(/[^\w .-]+/g, "")
              .trim()
              .slice(0, 80) || "report"
          }.html`;
          return exported(
            `mobsimlab://projects/${a.project_id}/reports/${encodeURIComponent(name)}`,
            {
              name,
              type: "text/html",
              data: html,
              note: [
                `${a.sections.length} sections, ${maps.size} maps; open it in a browser, or print it to PDF`,
                ...notes,
              ].join("; "),
            },
            "",
          );
        },
      ),
    );
  }
}
