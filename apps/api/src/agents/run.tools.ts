import type { McpServer, CallToolResult } from "@modelcontextprotocol/server";
import { agentAccess, agentSession } from "./agent-call";
import { z } from "zod";
import type { InstanceRole } from "../db/database";
import type { ProjectActor, ProjectsService } from "../projects/projects.service";
import {
  capacityParams,
  type CapacitySettings,
  SWEEP_METRIC_IDS,
  SWEEP_METRICS,
  SWEEP_PARAM_IDS,
  type SweepDesign,
  sweepDesign,
  type SweepMetric,
  variantCount,
} from "../simulation/params";
import type { DrawnNetworkService } from "../simulation/drawn-network";
import type { AgentVia, RunDetail, RunNetwork, RunsService, RunSummary } from "../simulation/runs.service";
import {
  DEFAULT_HEADWAYS_MIN,
  DESIGN_MODES,
  isDesignResult,
  type LineDesignParams,
} from "../simulation/line-design";
import type { LineDesignService } from "../simulation/line-design.service";
import type { ProjectRunsService } from "../simulation/project-runs";
import { calendarParams, calendarPlan } from "../simulation/calendar";
import { demandBody } from "../simulation/runs.controller";
import { roadParams, roadScenario } from "../simulation/road";
import type { Scope } from "./oauth";
import { AgentRefusal, Raw } from "./raw";
import { deliver, exported, pick } from "./project.tools";

/**
 * Agent tools for simulation runs on the background worker (ADR-0035 §7, phase C): the rail capacity run of
 * the simulator tab, and sweeps of its settings. They act on the project's saved runs, the same ones planners
 * see in the simulator tab, with the user's project role: every member reads runs, Owners and Editors start
 * and stop them. Each agent connection may have `AGENT_MAX_OPEN_RUNS` runs queued or running at once.
 */

/** Most runs one agent connection may have queued or running at once (ADR-0035 §7 "Budgets"). */
export const AGENT_MAX_OPEN_RUNS = 2;

/** Largest run file attached for an agent, bytes. */
export const MAX_RUN_FILE_BYTES = 20 * 1024 * 1024;

/** Largest full result returned to an agent, in characters of JSON; larger results come back summarised. */
export const MAX_FULL_RESULT_CHARS = 400_000;

export interface RunToolDeps {
  runs: RunsService;
  projects: ProjectsService;
  drawn: DrawnNetworkService;
  designs: LineDesignService;
  /** The page's own run builders on the server (road runs; absent in tests that do not use them). */
  projectRuns?: ProjectRunsService;
}

/** What the tools need from the MCP server: the agent, and the scope-checking wrapper of mcp.tools.ts. */
export interface RunToolHost {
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

const projectId = z.uuid().describe("project id from list_projects");
const runId = z.uuid().describe("run id from start_run, run_sweep, design_line_network or list_runs");
const text = z
  .string()
  .min(2)
  .max(8 * 1024 * 1024);
const fileName = z.string().trim().min(1).max(200);

const network = z
  .discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("example") }),
    z.strictObject({
      kind: z.literal("files"),
      topology: text.describe(
        "a track topology in the format of contracts/rail-topology.schema.json (JSON text)",
      ),
      topology_name: fileName,
      lines: text.describe("the lines file (JSON text)"),
      lines_name: fileName,
    }),
    z.strictObject({
      kind: z.literal("run"),
      run_id: z.uuid().describe("a saved run of the same project whose network and lines to use"),
    }),
    z
      .strictObject({ kind: z.literal("project") })
      .describe(
        "the project's own drawn railway and its service lines, built with its terrain, design rules, vehicles and values as the simulator tab builds them",
      ),
  ])
  .describe(
    "the railway to run: the project's own drawing, the example metro, a track topology with a lines file, or the network of a saved run of this project",
  );

const params = capacityParams.describe(
  "capacity run settings: the period from_s–to_s (s from the start of the service day) and optional settings; missing settings take the assumption-library defaults",
);

/** Purpose: the runs service's network from the tool's input (the project's drawing is built in `withNetwork`). */
function toNetwork(n: Exclude<z.infer<typeof network>, { kind: "project" }>): RunNetwork {
  if (n.kind === "files")
    return {
      kind: "files",
      topology: n.topology,
      topologyName: n.topology_name,
      lines: n.lines,
      linesName: n.lines_name,
    };
  if (n.kind === "run") return { kind: "run", runId: n.run_id };
  return n;
}

/** Name of the project's drawing as a saved run shows its topology and lines. */
export const PROJECT_DRAWING_NAME = "Project railway drawing";

/**
 * Purpose: a capacity run's settings over the project's own (Project preferences → All parameters), as the
 * simulator tab merges them: the tool's settings win, a signalling setting one by one.
 */
export function overProject(project: Record<string, unknown>, own: CapacitySettings): CapacitySettings {
  const sig = { ...(project.signalling as object | undefined), ...own.signalling };
  return {
    ...(project as Partial<CapacitySettings>),
    ...own,
    ...(Object.keys(sig).length ? { signalling: sig } : {}),
  } as CapacitySettings;
}

/** Purpose: one run as the agent sees it in a list. */
export function brief(r: RunSummary) {
  return {
    id: r.id,
    kind: r.kind,
    status: r.status,
    network: r.network,
    params: r.params,
    ...(r.kind === "capacity" ? { sweep_headways: r.sweep, verdict: r.verdict } : {}),
    ...(r.design
      ? { design: r.design.design, variants: variantCount(r.design), objectives: r.objectives }
      : {}),
    ...(r.lineDesignParams ? { line_design: r.lineDesignParams } : {}),
    error: r.error,
    cancel_requested: r.cancelRequested,
    started_by: r.agent ? `agent: ${r.agent}` : (r.createdBy?.displayName ?? null),
    created_at: r.createdAt,
    started_at: r.startedAt,
    finished_at: r.finishedAt,
  };
}

interface Point {
  headway_s: number;
  per_hour: number;
  unplaced: number;
  consumption: number;
  punctuality: number;
  disturbed_punctuality: number;
  knock_on_s: number;
  residual_delay_s: number;
  stable: boolean;
  problems: string[];
  verdict: string;
}
interface CapacityResult {
  notes?: string[];
  run?: { verdict: string; fleet: unknown; issues: string[] } | null;
  lines?: { info: { id: string; name: string }; planned: Point; sweep: Point[]; sweeping: boolean }[];
}
interface SweepVariant {
  i: number;
  params: Record<string, number>;
  verdict: string | null;
  metrics: Partial<Record<SweepMetric, number>>;
  error?: string;
}
interface SweepResult {
  total?: number;
  variants?: SweepVariant[];
  pareto?: number[];
}

const point = (x: Point) => ({
  headway_s: x.headway_s,
  per_hour: x.per_hour,
  verdict: x.verdict,
  consumption: x.consumption,
  punctuality: x.punctuality,
  disturbed_punctuality: x.disturbed_punctuality,
  knock_on_s: x.knock_on_s,
  residual_delay_s: x.residual_delay_s,
  unplaced: x.unplaced,
  stable: x.stable,
  problems: x.problems,
});

/**
 * Purpose: the part of a run's result an agent needs to decide: for a capacity run the verdict, fleet and the
 * key figures of each line; for a sweep the Pareto front and the best variant for each objective.
 */
export function summariseResult(r: RunDetail): unknown {
  if (r.result == null) return null;
  if (r.kind === "line_design") {
    const x = r.result;
    if (!isDesignResult(x)) return x;
    return {
      currency: x.currency,
      mode: x.mode,
      keep_existing: x.keep_existing,
      trips_a_day: x.trips,
      trips_by_period: x.trips_by_period,
      candidate_lines: x.candidates,
      designs_scored: x.evaluated,
      starting_network: x.reference,
      notes: x.notes,
      options: x.options.map((o) => ({
        rank: o.rank,
        score: o.score,
        score_parts: o.parts,
        metrics: o.metrics,
        lines: o.lines.map((l) => ({
          id: l.id,
          stops: l.stops.length,
          first_stop: l.stops[0],
          last_stop: l.stops[l.stops.length - 1],
          headway_min: l.headway_min,
          length_km: l.length_km,
          vehicles: l.vehicles,
          operating_cost_year: l.operating_cost_year,
        })),
      })),
      next: "Save the options you want as Tables tab scenarios with save_line_design_options; get detail 'full' for every stop of every line.",
    };
  }
  if (r.kind !== "capacity" && r.kind !== "sweep") return r.result;
  if (r.kind === "capacity") {
    const c = r.result as CapacityResult;
    return {
      verdict: c.run?.verdict ?? null,
      fleet: c.run?.fleet ?? null,
      issues: c.run?.issues ?? [],
      notes: c.notes ?? [],
      lines: (c.lines ?? []).map((l) => ({
        id: l.info.id,
        name: l.info.name,
        planned: point(l.planned),
        ...(r.sweep
          ? {
              headway_sweep: l.sweep.map((x) => ({
                headway_s: x.headway_s,
                per_hour: x.per_hour,
                verdict: x.verdict,
                consumption: x.consumption,
              })),
            }
          : {}),
      })),
    };
  }
  const s = r.result as SweepResult;
  const variants = s.variants ?? [];
  const ok = variants.filter((v) => !v.error);
  const best = Object.fromEntries(
    (r.objectives ?? []).map((o) => {
      let top: SweepVariant | null = null;
      for (const v of ok) {
        const x = v.metrics[o.metric];
        if (x === undefined) continue;
        const t = top?.metrics[o.metric];
        if (t === undefined || (o.better === "lower" ? x < t : x > t)) top = v;
      }
      return [o.metric, top?.i ?? null];
    }),
  );
  const pareto = new Set(s.pareto ?? []);
  return {
    variants_done: variants.length,
    variants_total: s.total ?? null,
    variants_failed: variants.length - ok.length,
    objectives: r.objectives,
    best_variant_per_objective: best,
    pareto_front: variants.filter((v) => pareto.has(v.i)),
  };
}

/** Purpose: register the run and sweep tools on the agent's MCP server. */
export function registerRunTools(h: RunToolHost, d: RunToolDeps): void {
  const { server, run } = h;
  const actor: ProjectActor = { userId: h.userId, role: h.role, ipHash: null, requestId: h.requestId };
  const via = (tool: string): AgentVia => ({
    connectionId: h.connectionId,
    clientName: h.clientName,
    tool,
    maxOpen: AGENT_MAX_OPEN_RUNS,
  });
  const read = { readOnlyHint: true, openWorldHint: false } as const;
  const write = { readOnlyHint: false, destructiveHint: false, openWorldHint: false } as const;
  /**
   * The runs service's network and settings: for the project's own drawing, built now (it waits for the build,
   * a few seconds for a large railway) with the project's run settings under the tool's.
   */
  const withNetwork = async (
    projectId: string,
    n: z.infer<typeof network>,
    params: CapacitySettings,
  ): Promise<{ network: RunNetwork; params: CapacitySettings; cannotRun: string[]; notes?: string[] }> => {
    if (n.kind !== "project") return { network: toNetwork(n), params, cannotRun: [] };
    const b = await d.drawn.build(actor, projectId);
    return {
      network: {
        kind: "files",
        topology: b.topology,
        topologyName: PROJECT_DRAWING_NAME,
        lines: b.lines,
        linesName: PROJECT_DRAWING_NAME,
      },
      params: overProject(b.settings, params),
      cannotRun: b.cannotRun,
      ...(b.notes?.length ? { notes: b.notes } : {}),
    };
  };
  const started = (r: RunDetail, cannotRun: string[] = []) => ({
    run: brief(r),
    ...(cannotRun.length ? { lines_that_cannot_run: cannotRun } : {}),
    next: "The run is queued on the background worker. Call get_run_status with this run id to follow it; it is also listed under Saved runs in the project's simulator tab.",
  });

  server.registerTool(
    "list_projects",
    {
      title: "List projects",
      description:
        "The projects the user is a member of, with the user's role and what this connection may do there (agent_access: write; propose, where changes to saved parts go to a proposal the person reviews; or read) (which archived: their archived projects; which public: public projects they are not a member of, read-only). Read a project's saved data with get_project and read_project_data. Simulation runs belong to a project: every member sees them, Owners and Editors start and stop them.",
      inputSchema: z.object({
        which: z.enum(["mine", "archived", "public"]).optional().describe("default mine"),
      }),
      annotations: read,
    },
    run(["project:read", "simulation:run"], async (a: { which?: "mine" | "archived" | "public" }) => ({
      projects: (a.which === "public"
        ? await d.projects.listPublic(actor)
        : await d.projects.list(actor, a.which === "archived")
      ).map((x) => ({
        id: x.id,
        name: x.name,
        description: x.description,
        area: x.areaName,
        modes: x.modes,
        my_role: x.myRole,
        // What the person allowed this connection in the project (Connected agents): write, propose (changes to
        // saved parts go to a proposal the person accepts) or read.
        agent_access: agentAccess(x.id) ?? "write",
        can_start_runs: (x.myRole === "owner" || x.myRole === "editor") && agentAccess(x.id) !== "read",
        updated_at: x.updatedAt,
      })),
      // An account session keeps only its account tools, whatever projects its person gives it later: say so here,
      // where the agent sees the projects, instead of leaving it to find get_project "not found".
      ...(agentSession() === null
        ? {
            note:
              "This connection is an account session: it can list, create, copy and open project files only. " +
              "get_project and the tools that read or change a project are not available to it, also for the " +
              "projects listed here and those its person gives it in its settings. To work in a project, ask your " +
              "person for a connection made for that project.",
          }
        : {}),
    })),
  );

  server.registerTool(
    "list_runs",
    {
      title: "List simulation runs",
      description:
        "The project's saved runs (rail capacity runs, settings sweeps, demand model runs, line designs, road and calendar runs), newest first, with kind, status and who started them.",
      inputSchema: z.object({ project_id: projectId }),
      annotations: read,
    },
    run("simulation:run", async ({ project_id }: { project_id: string }) => ({
      runs: (await d.runs.list(actor, project_id)).map(brief),
    })),
  );

  server.registerTool(
    "start_run",
    {
      title: "Start a rail capacity run",
      description:
        "Runs the simulator tab's rail capacity run on the background worker and saves it with the project: plans the period's timetable on the track, runs it, and tests stability with random primary delays (UIC 406 capacity consumption, punctuality, knock-on delays, fleet). With sweep_headways it also tries other headways for every line. Returns at once; follow it with get_run_status.",
      inputSchema: z.object({
        project_id: projectId,
        network,
        params,
        sweep_headways: z
          .boolean()
          .default(false)
          .describe("also try other headways for every line, as the simulator tab's sweep does"),
      }),
      annotations: write,
    },
    run(
      "simulation:run",
      async (a: {
        project_id: string;
        network: z.infer<typeof network>;
        params: CapacitySettings;
        sweep_headways: boolean;
      }) => {
        const w = await withNetwork(a.project_id, a.network, a.params);
        return {
          ...started(
            await d.runs.start(
              actor,
              a.project_id,
              { kind: "capacity", network: w.network, params: w.params, sweep: a.sweep_headways },
              via("start_run"),
            ),
            w.cannotRun,
          ),
          ...(w.notes ? { notes: w.notes } : {}),
        };
      },
    ),
  );

  // The Simulator tab's road run's periods (features/road-sim/RoadSimulation.tsx).
  const H = 3600;
  const ROAD_PERIODS = {
    am: { from_s: 7 * H, to_s: 9 * H },
    midday: { from_s: 11 * H, to_s: 13 * H },
    pm: { from_s: 16 * H, to_s: 18 * H },
    evening: { from_s: 20 * H, to_s: 22 * H },
    peaks: { from_s: 7 * H, to_s: 9 * H, second: { from_s: 16 * H, to_s: 18 * H } },
  } as const;
  if (d.projectRuns) {
    const builder = d.projectRuns;
    server.registerTool(
      "start_road_run",
      {
        title: "Start a road run",
        description:
          "Runs the simulator tab's road run on the background worker and saves it with the project: the project's " +
          "street lines with their depots, among the background traffic of the GIS tab's street and junction setups, " +
          "in SUMO, for one period or both peaks. The run is built from the project as saved, exactly as the " +
          "simulator tab's Run button builds it: depot layouts checked, the cars' emission class, and each line's " +
          "dwells from passengers (the Tables tab's ridership estimate, the riders of the base scenario's latest full " +
          "simulation, and the planner's own boardings). Returns at once with the lines left out and why; follow it with get_run_status " +
          "(its result has each line's measures, the junction capacity report and, with count_conflicts, conflicts).",
        inputSchema: z.object({
          project_id: projectId,
          period: z
            .enum(["am", "midday", "pm", "evening", "peaks", "custom"])
            .default("am")
            .describe(
              "am 07–09, midday 11–13, pm 16–18, evening 20–22, peaks (07–09 and 16–18 in one run), or custom with from_s and to_s",
            ),
          from_s: z
            .number()
            .min(0)
            .max(48 * H)
            .optional()
            .describe("custom period start, s after midnight"),
          to_s: z
            .number()
            .min(0)
            .max(48 * H)
            .optional()
            .describe("custom period end, s after midnight"),
          warmup_min: z
            .number()
            .min(0)
            .max(120)
            .default(30)
            .describe("service simulated before the period, so the lines are full when it starts"),
          seed: z.number().int().min(0).max(2_147_483_647).default(1),
          count_conflicts: z
            .boolean()
            .default(false)
            .describe("also count the conflicts between vehicles (the run is slower)"),
          lines: z
            .array(z.string().min(1).max(200))
            .max(500)
            .optional()
            .describe(
              "only these street lines, by id (read_project_data kind street-lines; `#<index>` for a line saved without an id); without it, every line",
            ),
        }),
        annotations: write,
      },
      run(
        "simulation:run",
        async (a: {
          project_id: string;
          period: keyof typeof ROAD_PERIODS | "custom";
          from_s?: number;
          to_s?: number;
          warmup_min: number;
          seed: number;
          count_conflicts: boolean;
          lines?: string[];
        }) => {
          let window: { from_s: number; to_s: number; second?: { from_s: number; to_s: number } };
          if (a.period === "custom") {
            if (a.from_s === undefined || a.to_s === undefined)
              throw new AgentRefusal("a custom period needs from_s and to_s");
            window = { from_s: a.from_s, to_s: a.to_s };
          } else window = ROAD_PERIODS[a.period];
          // Started only where the user may: refused before the build for a Viewer.
          await d.projects.authorize(actor, a.project_id, "edit");
          const built = await builder.roadRun(actor, a.project_id, {
            ...window,
            warmup_s: Math.round(a.warmup_min * 60),
            seed: a.seed,
            conflicts: a.count_conflicts,
            ...(a.lines ? { lines: a.lines } : {}),
          });
          if (a.lines && built.unknownLines.length)
            throw new AgentRefusal(`the project has no street line ${built.unknownLines.join(", ")}`);
          const params = roadParams.safeParse(built.params);
          if (!params.success) throw new AgentRefusal(params.error.issues.map((i) => i.message).join("; "));
          const scenario = roadScenario.safeParse(built.scenario);
          if (!scenario.success)
            throw new AgentRefusal(
              built.skipped.length && !(built.scenario as { lines?: unknown[] }).lines?.length
                ? `no street line can run: ${built.skipped.map((x) => `${x.name} (${x.problem})`).join("; ")}`
                : `the road run is not valid: ${scenario.error.issues
                    .slice(0, 5)
                    .map((i) => `${i.path.join(".")}: ${i.message}`)
                    .join("; ")}`,
            );
          const r = await d.runs.start(
            actor,
            a.project_id,
            { kind: "road", params: params.data, scenario: scenario.data },
            via("start_road_run"),
          );
          return {
            ...started(r),
            ...(built.skipped.length ? { lines_left_out: built.skipped } : {}),
            ...(built.noDepot.length ? { lines_without_a_depot: built.noDepot } : {}),
            ...(built.dwellNote || built.crossingsNote
              ? { note: [built.dwellNote, built.crossingsNote].filter(Boolean).join("; ") }
              : {}),
          };
        },
      ),
    );

    const day = z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .describe("YYYY-MM-DD");
    server.registerTool(
      "start_calendar_run",
      {
        title: "Start a calendar run",
        description:
          "Start a calendar run of a project (Simulator tab, Calendar run; Owners and Editors), built as the page " +
          "builds it from the project's saved data: the Tables tab's day figures (vehicle-km and hours, passengers " +
          "from each line's riders, energy, operating cost) are worked out now, each day type's rail service is run " +
          "on the worker over its service day, and the figures are counted over the project calendar's days, with " +
          "the weather of the project's climate. mode years: the simulation years of Project preferences; date: one " +
          "date; days: every date from `from` to `to` (at most 366). Building takes up to a few minutes on a large " +
          "network. Returns the run id; follow it with get_run_status.",
        inputSchema: z.object({
          project_id: projectId,
          mode: z.enum(["years", "date", "days"]).default("years"),
          date: day.optional().describe("the date of a one-date run (mode date); default today"),
          from: day.optional().describe("first date of a row of dates (mode days); default today"),
          to: day.optional().describe("last date of a row of dates (mode days); default a week after today"),
        }),
        annotations: write,
      },
      run(
        "simulation:run",
        async (a: {
          project_id: string;
          mode: "years" | "date" | "days";
          date?: string;
          from?: string;
          to?: string;
        }) => {
          await d.projects.authorize(actor, a.project_id, "edit");
          const built = await builder.calendarRun(actor, a.project_id, {
            mode: a.mode,
            ...(a.date ? { date: a.date } : {}),
            ...(a.from ? { from: a.from } : {}),
            ...(a.to ? { to: a.to } : {}),
          });
          if (built.problem) throw new AgentRefusal(`the calendar run cannot start: ${built.problem}`);
          const plan = calendarPlan.safeParse(built.plan);
          const params = calendarParams.safeParse(built.params);
          if (!plan.success || !params.success)
            throw new AgentRefusal(
              `the calendar run is not valid: ${[
                ...(plan.error?.issues ?? []),
                ...(params.error?.issues ?? []),
              ]
                .slice(0, 5)
                .map((i) => `${i.path.join(".")}: ${i.message}`)
                .join("; ")}`,
            );
          const r = await d.runs.start(
            actor,
            a.project_id,
            { kind: "calendar", network: built.network, params: params.data, plan: plan.data },
            via("start_calendar_run"),
          );
          return {
            ...started(r, built.cannotRun),
            ...(built.missing.length ? { figures_left_empty: built.missing } : {}),
            ...(built.network ? {} : { rail: "the project has no rail service to run: street figures only" }),
            ...(built.notes.length ? { notes: built.notes } : {}),
          };
        },
      ),
    );

    server.registerTool(
      "start_demand_run",
      {
        title: "Start a demand run",
        description:
          "Start a run of the project's four-step demand model on its own (Owners and Editors), built as the " +
          "Ridership step of Run simulation builds it from the project's saved data: the model area's zones (automatic hexagons " +
          "round the lines, or the project's own zones) with their people, jobs and students from WorldPop and " +
          "OpenStreetMap buildings and places and the GIS tab's regions, the network's lines with their capacities " +
          "and step-free stops, the country's figures in the project's currency, the street setups, the shared-bike " +
          "feed and the observed figures to calibrate to. Refused as the page refuses it (no lines, no zones, zones " +
          "where nobody lives, no country figures, too large an area). Returns the run id; follow it with " +
          "get_run_status. A finished run is for reference, readable under Saved runs in the Demand section: the " +
          "project's ridership comes from the Ridership step of the base scenario's latest full simulation.",
        inputSchema: z.object({ project_id: projectId }),
        annotations: write,
      },
      run("simulation:run", async (a: { project_id: string }) => {
        await d.projects.authorize(actor, a.project_id, "edit");
        const built = await builder.demandRun(actor, a.project_id);
        if (built.problem) throw new AgentRefusal(`the demand run cannot start: ${built.problem}`);
        const body = demandBody.safeParse({
          kind: "demand",
          bundle: built.bundle,
          values: built.values,
          summary: built.summary,
          ...(built.gbfsUrl ? { gbfsUrl: built.gbfsUrl } : {}),
          ...(built.observed ? { observed: built.observed } : {}),
        });
        if (!body.success)
          throw new AgentRefusal(
            `the demand run is not valid: ${body.error.issues
              .slice(0, 5)
              .map((i) => `${i.path.join(".")}: ${i.message}`)
              .join("; ")}`,
          );
        const r = await d.runs.start(actor, a.project_id, body.data, via("start_demand_run"));
        return {
          ...started(r),
          size: built.summary,
          ...(built.notes.length ? { notes: built.notes } : {}),
        };
      }),
    );
  }

  server.registerTool(
    "list_run_files",
    {
      title: "List a run's files",
      description:
        "What a saved run keeps besides its result: its files (a demand run's trip matrix od.omx and the like), the " +
        "replay of a road run (the vehicles' positions the simulator tab plays back) and the scenario a road run ran. " +
        "Read one with read_run_file.",
      inputSchema: z.object({ project_id: projectId, run_id: runId }),
      annotations: read,
    },
    run("simulation:run", async (a: { project_id: string; run_id: string }) => {
      const f = await d.runs.fileList(actor, a.project_id, a.run_id);
      return {
        files: f.files.map((x) => ({ name: x.name, media_type: x.mediaType, bytes: x.bytes })),
        replay: f.replayBytes === null ? null : { name: "replay", bytes_compressed: f.replayBytes },
        scenario: f.scenarioBytes === null ? null : { name: "scenario", bytes: f.scenarioBytes },
      };
    }),
  );

  server.registerTool(
    "read_run_file",
    {
      title: "Read a run's file",
      description:
        `One file of a saved run (list_run_files), attached as a file: a file by its name, "replay" for a road run's ` +
        `replay (gzip-compressed JSON, as the simulator tab plays it back) or "scenario" for the scenario a road run ` +
        `ran (JSON; with path, one piece of it). At most ${MAX_RUN_FILE_BYTES / 1024 / 1024} MB.`,
      inputSchema: z.object({
        project_id: projectId,
        run_id: runId,
        name: z
          .string()
          .regex(/^[a-z0-9][a-z0-9._-]{0,63}$/)
          .describe('a file name from list_run_files, "replay" or "scenario"'),
        path: z
          .array(z.union([z.string().max(200), z.number().int().min(0)]))
          .max(20)
          .optional()
          .describe("for the scenario: keys and list positions to read only part of it"),
      }),
      annotations: read,
    },
    run(
      "simulation:run",
      async (a: { project_id: string; run_id: string; name: string; path?: (string | number)[] }) => {
        const uri = `mobsimlab://projects/${a.project_id}/runs/${a.run_id}/${a.name}`;
        if (a.name === "scenario") {
          const text = await d.runs.roadScenario(actor, a.project_id, a.run_id);
          const value = pick(JSON.parse(text), a.path);
          return deliver(
            `${uri}.json`,
            { run_id: a.run_id, name: "scenario", ...(a.path ? { path: a.path } : {}) },
            value,
          );
        }
        const f =
          a.name === "replay"
            ? {
                name: "replay.json.gz",
                mediaType: "application/gzip",
                content: await d.runs.replay(actor, a.project_id, a.run_id),
              }
            : await d.runs.file(actor, a.project_id, a.run_id, a.name);
        if (f.content.length > MAX_RUN_FILE_BYTES)
          throw new AgentRefusal(
            `${f.name} is ${f.content.length} bytes, more than an agent can take (${MAX_RUN_FILE_BYTES}); download it in MobSimLab`,
          );
        return new Raw([
          {
            type: "text",
            text: JSON.stringify({
              run_id: a.run_id,
              name: f.name,
              media_type: f.mediaType,
              bytes: f.content.length,
            }),
          },
          { type: "resource", resource: { uri, mimeType: f.mediaType, blob: f.content.toString("base64") } },
        ]);
      },
    ),
  );

  if (d.projectRuns) {
    const builds = d.projectRuns;
    server.registerTool(
      "export_road_run_parquet",
      {
        title: "Download a road run's Parquet tables",
        description:
          "A finished road run's results as the Simulator tab downloads them: a zip of Parquet tables (lines, events, " +
          "hotspots, junctions and the counts fit, and with the run's replay the vehicles' trajectories and stop " +
          `times), attached as a file. At most ${MAX_RUN_FILE_BYTES / 1024 / 1024} MB.`,
        inputSchema: z.object({ project_id: projectId, run_id: runId }),
        annotations: read,
      },
      run("simulation:run", async (a: { project_id: string; run_id: string }) => {
        const f = await builds.roadParquet(actor, a.project_id, a.run_id);
        const bytes = typeof f.data === "string" ? Buffer.byteLength(f.data) : f.data.length;
        if (bytes > MAX_RUN_FILE_BYTES)
          throw new AgentRefusal(
            `${f.name} is ${bytes} bytes, more than an agent can take (${MAX_RUN_FILE_BYTES}); download it in MobSimLab`,
          );
        return exported(`mobsimlab://projects/${a.project_id}/runs/${a.run_id}/${f.name}`, f, "");
      }),
    );
  }

  server.registerTool(
    "run_sweep",
    {
      title: "Sweep capacity run settings",
      description:
        `Runs the rail capacity run once per variant of its settings, in one job on the background worker, and returns the Pareto front over the objectives. Vary settings over a full grid of values, or over ranges with a Latin hypercube (seeded, so the same sweep gives the same variants). At most 200 variants. Settings: ${SWEEP_PARAM_IDS.join(", ")}. Objectives: ` +
        SWEEP_METRIC_IDS.map(
          (m) => `${m} (${SWEEP_METRICS[m].better} is better: ${SWEEP_METRICS[m].meaning})`,
        ).join("; ") +
        ". Returns at once; follow it with get_run_status.",
      inputSchema: z.object({
        project_id: projectId,
        network,
        params: params.describe(
          "settings every variant shares, including the period; the design overrides the ones it varies",
        ),
        design: sweepDesign.describe(
          "{design:'grid', parameters:[{name, values}]} or {design:'latin_hypercube', parameters:[{name, min, max}], samples, seed}",
        ),
        objectives: z
          .array(z.enum(SWEEP_METRIC_IDS))
          .min(1)
          .max(3)
          .default(["verdict_rank", "min_disturbed_punctuality"])
          .describe("the measures the Pareto front is taken over"),
      }),
      annotations: write,
    },
    run(
      "simulation:run",
      async (a: {
        project_id: string;
        network: z.infer<typeof network>;
        params: CapacitySettings;
        design: SweepDesign;
        objectives: SweepMetric[];
      }) => {
        const varied = new Set(a.design.parameters.map((x) => x.name));
        const objectives = [...new Set(a.objectives)].map((m) => ({
          metric: m,
          better: SWEEP_METRICS[m].better,
        }));
        const w = await withNetwork(a.project_id, a.network, a.params);
        const r = await d.runs.start(
          actor,
          a.project_id,
          { kind: "sweep", network: w.network, params: w.params, design: a.design, objectives },
          via("run_sweep"),
        );
        return {
          ...started(r, w.cannotRun),
          ...(w.notes ? { notes: w.notes } : {}),
          variants: variantCount(a.design),
          varied: [...varied],
        };
      },
    ),
  );

  const weight = z.number().finite().min(0).max(100);
  server.registerTool(
    "design_line_network",
    {
      title: "Design street lines and headways",
      description:
        "Designs bus-type street lines and their headways automatically from the demand model trips of a finished full simulation with its Ridership step, or of a finished demand run, of the project (Tables tab → Demand → Design lines): candidate lines on the streets between the zones with the most car and public transport trips of the day, then a seeded genetic search for the sets of lines and headways that score best within a fleet limit (vehicles in service at the busiest time) and/or an operating cost limit a year. Each set is scored over the whole day (peak headways in the morning and evening peaks, off-peak headways in the other periods) on journey time, changes, coverage (trip ends within the walk to a stop) and operating cost, each from 0 (best) to 1, weighted as given. Runs on the background worker and keeps the best options; follow it with get_run_status, then save options with save_line_design_options. Returns at once.",
      inputSchema: z.object({
        project_id: projectId,
        demand_run_id: z
          .uuid()
          .describe(
            "a finished full simulation with its Ridership step (list_runs, kind 'simulation'), or demand run, of this project",
          ),
        mode: z.enum(DESIGN_MODES).default("bus"),
        keep_existing: z
          .boolean()
          .default(true)
          .describe("true: keep the project's street lines and add new ones; false: design from scratch"),
        fleet_limit: z.number().int().min(1).max(5000).nullable().default(null),
        cost_limit: z
          .number()
          .finite()
          .min(1)
          .max(1e13)
          .nullable()
          .default(null)
          .describe("operating cost a year of the new lines, project currency"),
        headways_min: z
          .array(z.number().finite().min(1).max(240))
          .min(1)
          .max(12)
          .default(DEFAULT_HEADWAYS_MIN)
          .describe("peak headways a line may have, minutes; off peak every twice as long"),
        weights: z
          .strictObject({
            time: weight.default(1),
            transfers: weight.default(1),
            coverage: weight.default(1),
            cost: weight.default(1),
          })
          .default({ time: 1, transfers: 1, coverage: 1, cost: 1 }),
        options: z.number().int().min(1).max(10).default(5),
        max_lines: z.number().int().min(1).max(40).default(12),
        seed: z.number().int().min(0).max(2_147_483_647).default(1),
      }),
      annotations: write,
    },
    run(
      "simulation:run",
      async (a: {
        project_id: string;
        demand_run_id: string;
        mode: LineDesignParams["mode"];
        keep_existing: boolean;
        fleet_limit: number | null;
        cost_limit: number | null;
        headways_min: number[];
        weights: LineDesignParams["weights"];
        options: number;
        max_lines: number;
        seed: number;
      }) => {
        if (a.fleet_limit === null && a.cost_limit === null)
          throw new Error("give fleet_limit, cost_limit or both");
        if (a.weights.time + a.weights.transfers + a.weights.coverage + a.weights.cost <= 0)
          throw new Error("at least one of the weights must be above 0");
        const params: LineDesignParams = {
          demandRunId: a.demand_run_id,
          mode: a.mode,
          keepExisting: a.keep_existing,
          fleetLimit: a.fleet_limit,
          costLimit: a.cost_limit,
          headwaysMin: a.headways_min,
          weights: a.weights,
          options: a.options,
          maxLines: a.max_lines,
          seed: a.seed,
        };
        return started(
          await d.runs.start(
            actor,
            a.project_id,
            { kind: "line_design", params },
            via("design_line_network"),
          ),
        );
      },
    ),
  );

  server.registerTool(
    "save_line_design_options",
    {
      title: "Save line design options as scenarios",
      description:
        "Saves options of a finished line design (design_line_network) as Tables tab scenarios of the project, as the Save as scenario button does: each option becomes a copy of the project's railway and street lines with the option's lines added (or, for a design from scratch, in place of the street lines), routed on the streets. The project keeps at most 20 scenarios.",
      inputSchema: z.object({
        project_id: projectId,
        run_id: runId,
        options: z.array(z.number().int().min(1).max(10)).min(1).max(10).describe("option ranks, 1 = best"),
        names: z
          .array(z.string().max(120))
          .max(10)
          .optional()
          .describe("a name for each scenario, in the order of options"),
      }),
      annotations: write,
    },
    // It saves the project's scenarios, so it needs leave to change the project, and it acts as the agent: an
    // agent that proposes its changes puts the scenarios into its proposal, and its session can undo them.
    run(
      "project:write",
      async (a: { project_id: string; run_id: string; options: number[]; names?: string[] }) =>
        d.designs.saveOptions(
          {
            ...actor,
            agent: { connectionId: h.connectionId, client: h.clientName, tool: "save_line_design_options" },
          },
          a.project_id,
          a.run_id,
          a.options,
          a.names,
        ),
    ),
  );

  server.registerTool(
    "get_run_status",
    {
      title: "Get a run's status and result",
      description:
        "Status and progress of a saved run, and its result: summary gives the verdict, fleet and key figures per line (capacity run), the Pareto front (sweep) or the scored options with their lines (line design); full gives the whole result when it is small enough.",
      inputSchema: z.object({
        project_id: projectId,
        run_id: runId,
        detail: z.enum(["summary", "full"]).default("summary"),
      }),
      annotations: read,
    },
    run("simulation:run", async (a: { project_id: string; run_id: string; detail: "summary" | "full" }) => {
      const r = await d.runs.get(actor, a.project_id, a.run_id);
      const out = { run: brief(r), progress: r.progress, result: summariseResult(r) };
      if (a.detail === "full" && r.result != null) {
        const full = JSON.stringify(r.result);
        if (full.length <= MAX_FULL_RESULT_CHARS) return { ...out, full_result: r.result };
        return {
          ...out,
          note: `the full result is ${full.length} characters, above the ${MAX_FULL_RESULT_CHARS} returned to agents; the summary is shown, and the whole result is in the project's simulator tab`,
        };
      }
      return out;
    }),
  );

  server.registerTool(
    "cancel_run",
    {
      title: "Stop a run",
      description:
        "Stops a queued or running run. A running one stops after the step it is on and keeps what it found.",
      inputSchema: z.object({ project_id: projectId, run_id: runId }),
      annotations: write,
    },
    run("simulation:run", async (a: { project_id: string; run_id: string }) => ({
      run: brief(await d.runs.cancel(actor, a.project_id, a.run_id, via("cancel_run"))),
    })),
  );

  server.registerTool(
    "rerun",
    {
      title: "Run a saved run again",
      description:
        "Runs a finished, failed or stopped run again with the same network and settings; its result is replaced in place.",
      inputSchema: z.object({ project_id: projectId, run_id: runId }),
      annotations: { ...write, destructiveHint: true },
    },
    run("simulation:run", async (a: { project_id: string; run_id: string }) =>
      started(await d.runs.rerun(actor, a.project_id, a.run_id, via("rerun"))),
    ),
  );
}
