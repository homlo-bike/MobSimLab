import { z } from "zod";
import type { AccessService, DestinationInput } from "./access.service";
import { type AnalysisService, type DemandPoint, PRESETS } from "./analysis.service";
import DEFAULTS from "./defaults.json";
import { DESTINATION_CATEGORIES, DESTINATION_LIST_VERSION } from "./destinations";
import { demandPoints, type McpToolHost, scenarioId } from "./mcp.host";
import { clockS, lonLat } from "./scenario";
import { values } from "./values";

/** Tools that measure an agent scenario: stop spacing, walk coverage and gaps, catchments, stop suggestions, access to daily needs and journeys (ADR-0035). */

export interface AnalysisToolDeps {
  analysis: AnalysisService;
  access: AccessService;
}

/** Purpose: register the analysis tools, in the order agents see them in tools/list. */
export function registerAnalysisTools(h: McpToolHost, d: AnalysisToolDeps): void {
  const { server, run, doc } = h;
  const read = { readOnlyHint: true, openWorldHint: false } as const;
  const analysisRead = { readOnlyHint: true, openWorldHint: true } as const;

  // ---- Analysis -------------------------------------------------------------------------------
  server.registerTool(
    "measure_stop_spacing",
    {
      title: "Measure stop spacing",
      description:
        "Distance between consecutive stops along each line's route and on foot along the street network, with statistics, a histogram and segments flagged against the mode's guidance range (mode.stop_spacing_m).",
      inputSchema: {
        scenario_id: scenarioId,
        line_id: z.string().optional(),
        on_foot: z
          .boolean()
          .default(true)
          .describe("also measure the walking distance between neighbouring stops"),
      },
      annotations: analysisRead,
    },
    run("analysis:run", async (a: { scenario_id: string; line_id?: string; on_foot: boolean }) =>
      d.analysis.spacing(await doc(a.scenario_id), a.line_id, a.on_foot),
    ),
  );

  const coverageInput = {
    scenario_id: scenarioId,
    preset: z
      .enum(PRESETS)
      .default("walk_minutes")
      .describe(
        "walk_minutes: walk time to the nearest stop (headline, 15 min); sdg_11_2_1: 500 m bus/tram or 1000 m rail; catchment_by_mode: mode.catchment_m; frequent_only: walk_minutes counting only frequent stops",
      ),
    minutes: z
      .number()
      .min(1)
      .max(60)
      .optional()
      .describe(`default ${DEFAULTS.walk_rule_minutes} (analysis.walk_rule_minutes)`),
    period: z.enum(["peak", "off_peak"]).default("peak"),
    max_headway_min: z.number().min(1).max(120).optional().describe("frequent_only threshold"),
    step_free: z.boolean().default(false).describe("leave out steps (wheelchair, pram)"),
    demand_points: demandPoints,
  };
  type CoverageArgs = {
    scenario_id: string;
    preset: (typeof PRESETS)[number];
    minutes?: number;
    period: "peak" | "off_peak";
    max_headway_min?: number;
    step_free: boolean;
    demand_points?: DemandPoint[];
  };
  const coverageOpts = (a: CoverageArgs) => ({
    preset: a.preset,
    minutes: a.minutes,
    period: a.period,
    maxHeadwayMin: a.max_headway_min,
    stepFree: a.step_free,
    demand: a.demand_points,
  });

  server.registerTool(
    "coverage_report",
    {
      title: "Walk coverage report",
      description:
        "How much demand lies within the rule's walk of a stop, measured along the street network (never circles; a crow-flies figure is given for comparison). The headline is the 15-minute walk to the nearest stop or station.",
      inputSchema: {
        ...coverageInput,
        preset: z
          .enum([...PRESETS, "ptal"])
          .default("walk_minutes")
          .describe(
            "walk_minutes: walk time to the nearest stop (headline, 15 min); sdg_11_2_1: 500 m bus/tram or 1000 m rail; catchment_by_mode: mode.catchment_m; frequent_only: walk_minutes counting only frequent stops; ptal: TfL Public Transport Accessibility Level, bands 0 to 6b from walk to each line plus half its headway",
          ),
        list_points: z
          .number()
          .int()
          .min(0)
          .max(3000)
          .default(0)
          .describe("ptal: also return up to this many graded points as GeoJSON"),
      },
      annotations: analysisRead,
    },
    run(
      "analysis:run",
      async (
        a: Omit<CoverageArgs, "preset"> & { preset: CoverageArgs["preset"] | "ptal"; list_points: number },
      ) => {
        if (a.preset === "ptal")
          return d.access.ptal(await doc(a.scenario_id), {
            period: a.period,
            demand: a.demand_points,
            listPoints: a.list_points,
          });
        const { raw, ...r } = await d.analysis.coverage(
          await doc(a.scenario_id),
          coverageOpts({ ...a, preset: a.preset }),
        );
        void raw;
        return r;
      },
    ),
  );

  server.registerTool(
    "find_coverage_gaps",
    {
      title: "Find coverage gaps",
      description:
        "Uncovered places with the most demand, largest first, as GeoJSON points with the walk to the nearest stop.",
      inputSchema: { ...coverageInput, limit: z.number().int().min(1).max(200).default(25) },
      annotations: analysisRead,
    },
    run("analysis:run", async (a: CoverageArgs & { limit: number }) =>
      d.analysis.gaps(await doc(a.scenario_id), coverageOpts(a), a.limit),
    ),
  );

  server.registerTool(
    "walk_catchment",
    {
      title: "Walk catchment",
      description:
        "The street network within the walk limit of the stops, each street segment with the minutes to its nearest stop, as GeoJSON (capped at 3000 segments).",
      inputSchema: {
        scenario_id: scenarioId,
        minutes: z
          .number()
          .min(1)
          .max(30)
          .optional()
          .describe(
            `default ${DEFAULTS.walk_rule_minutes} (analysis.walk_rule_minutes), or the linked project's`,
          ),
        stop_ids: z.array(z.string()).max(500).optional(),
        step_free: z.boolean().default(false),
      },
      annotations: analysisRead,
    },
    run(
      "analysis:run",
      async (a: { scenario_id: string; minutes?: number; stop_ids?: string[]; step_free: boolean }) => {
        const sd = await doc(a.scenario_id);
        const gj = await d.analysis.catchment(sd, a.minutes ?? values().walk_rule_minutes, {
          stepFree: a.step_free,
          stopIds: a.stop_ids,
        });
        const n = gj.features.length;
        return {
          segments: n,
          truncated: n > 3000,
          geojson: { ...gj, features: gj.features.slice(0, 3000) },
        };
      },
    ),
  );

  server.registerTool(
    "suggest_stop_locations",
    {
      title: "Suggest stop locations",
      description:
        "Where k new stops along the scenario's routes would bring the most uncovered demand within the walk limit: the maximal covering location problem, solved exactly with HiGHS (mixed-integer programme) from a greedy start, within a time limit. Says whether the choice is proved optimal. Each suggestion is scored against the stop spacing design rule as Checks would find it once added (gaps to the stops either side against the mode's range, the linked project's own where set, shown as its rule setting wants). Deterministic, not AI.",
      inputSchema: {
        scenario_id: scenarioId,
        k: z.number().int().min(1).max(20).default(3),
        line_id: z.string().optional(),
        minutes: z.number().min(1).max(30).optional(),
        demand_points: demandPoints,
        exact: z
          .boolean()
          .default(true)
          .describe("solve exactly with HiGHS; false gives the quick greedy choice only"),
        time_limit_s: z
          .number()
          .min(1)
          .max(60)
          .default(10)
          .describe("longest time the exact solver may take"),
      },
      annotations: analysisRead,
    },
    run(
      "analysis:run",
      async (a: {
        scenario_id: string;
        k: number;
        line_id?: string;
        minutes?: number;
        demand_points?: DemandPoint[];
        exact: boolean;
        time_limit_s: number;
      }) => {
        const opts = { lineId: a.line_id, minutes: a.minutes, demand: a.demand_points };
        if (a.exact)
          return d.access.suggestStopsExact(await doc(a.scenario_id), a.k, {
            ...opts,
            timeLimitS: a.time_limit_s,
          });
        const { instance, suggestions_raw, context, ...r } = await d.analysis.suggestStops(
          await doc(a.scenario_id),
          a.k,
          opts,
        );
        void instance;
        void suggestions_raw;
        void context;
        return { ...r, solver: "greedy only (exact: false)" };
      },
    ),
  );

  server.registerTool(
    "accessibility_to_destinations",
    {
      title: "15-minute city: daily needs within reach",
      description: `How many food shops, primary schools, GPs or clinics, pharmacies, parks and workplaces each place reaches within N minutes (default 15) on foot, by bicycle, or on foot and the scenario's public transport. Reports the share of demand that reaches at least one of each category and the share that reaches every category, with the places missing the most. Destinations come from OpenStreetMap (list ${DESTINATION_LIST_VERSION}) unless you give your own.`,
      inputSchema: {
        scenario_id: scenarioId,
        mode: z
          .enum(["walk", "cycle", "walk_transit"])
          .default("walk")
          .describe("walk; cycle (analysis.cycle_speed_kmh); walk_transit: on foot and the scenario's lines"),
        minutes: z.number().min(1).max(60).optional().describe(`default ${DEFAULTS.walk_rule_minutes}`),
        categories: z
          .array(z.string())
          .max(20)
          .optional()
          .describe(
            `subset of ${DESTINATION_CATEGORIES.map((c) => c.id).join(", ")} (or of your own categories)`,
          ),
        destinations: z
          .array(
            z.object({
              category: z.string().min(1).max(40),
              lon: z.number(),
              lat: z.number(),
              name: z.string().max(200).optional(),
            }),
          )
          .max(20_000)
          .optional()
          .describe(
            "your own destinations instead of OpenStreetMap, e.g. jobs or services from a local register",
          ),
        demand_points: demandPoints,
        window: z
          .tuple([z.string().regex(/^\d{1,2}:\d{2}$/), z.string().regex(/^\d{1,2}:\d{2}$/)])
          .default(["07:00", "09:00"])
          .describe("walk_transit: departures from … to …, median over them"),
        step_min: z
          .number()
          .int()
          .min(1)
          .max(60)
          .default(10)
          .describe("walk_transit: minutes between departures"),
        list_gaps: z.number().int().min(0).max(200).default(25),
      },
      annotations: analysisRead,
    },
    run(
      "analysis:run",
      async (a: {
        scenario_id: string;
        mode: "walk" | "cycle" | "walk_transit";
        minutes?: number;
        categories?: string[];
        destinations?: DestinationInput[];
        demand_points?: DemandPoint[];
        window: [string, string];
        step_min: number;
        list_gaps: number;
      }) =>
        d.access.destinations(await doc(a.scenario_id), {
          mode: a.mode,
          minutes: a.minutes,
          categories: a.categories,
          destinations: a.destinations,
          demand: a.demand_points,
          window: [clockS(a.window[0]), clockS(a.window[1])],
          stepMin: a.step_min,
          listGaps: a.list_gaps,
        }),
    ),
  );

  server.registerTool(
    "plan_journey",
    {
      title: "Plan a journey",
      description:
        "Door-to-door journey A → B on the scenario's lines with the journey planner (walk, wait, ride, change). Lines run at their headways; rail running times come from the mode's speed and acceleration until published rail timetables exist.",
      inputSchema: {
        scenario_id: scenarioId,
        from: lonLat.describe("[lon, lat]"),
        to: lonLat.describe("[lon, lat]"),
        time: z
          .string()
          .regex(/^\d{1,2}:\d{2}$/)
          .default("08:00"),
        arrive_by: z.boolean().default(false),
      },
      annotations: read,
    },
    run(
      "analysis:run",
      async (a: {
        scenario_id: string;
        from: [number, number];
        to: [number, number];
        time: string;
        arrive_by: boolean;
      }) => ({
        journeys: await d.analysis.planJourney(
          await doc(a.scenario_id),
          a.from,
          a.to,
          clockS(a.time),
          a.arrive_by ? "arrive_by" : "depart_at",
        ),
        note: "Walks to and from stops are estimated as straight line × journey.walk_detour_factor.",
      }),
    ),
  );
}
