import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { AgentValues } from "../agents/values";

/**
 * Line design runs (ADR-0049): what a planner or an agent asks for, the settings the worker gets
 * (worker/src/mobsim_worker/linedesign/design.py `Settings`), and the street lines and scenarios made from an
 * option of the result.
 */

/** Street modes lines can be designed for. */
export const DESIGN_MODES = ["bus", "brt", "trolleybus", "intercity_bus"] as const;
export type DesignMode = (typeof DESIGN_MODES)[number];

/** Headways offered when the planner gives none, minutes. */
export const DEFAULT_HEADWAYS_MIN = [5, 7.5, 10, 15, 20, 30];

/**
 * The street lines' default service day (apps/web `DEFAULT_TIMING` and the journey planner's peaks): 05:00 to
 * 24:30, peaks 07:00–09:00 and 16:00–19:00, off peak every twice the peak headway. The worker prices a line's
 * vehicle-hours with them, as the cost tables price a saved line with the same timing.
 */
export const SERVICE_DAY = { firstMin: 300, lastMin: 1470, peakHours: 5, offPeakFactor: 2 } as const;

const weight = z.number().finite().min(0).max(100);

/** What the form or an agent sends. The worker checks the same limits again. */
export const lineDesignParams = z
  .strictObject({
    demandRunId: z
      .uuid()
      .describe(
        "a finished demand run, or full simulation with its Ridership step, of this project, whose trips the lines serve",
      ),
    mode: z.enum(DESIGN_MODES).default("bus").describe("the street mode of the new lines"),
    keepExisting: z
      .boolean()
      .default(true)
      .describe(
        "true: keep the project's street lines and add new ones; false: design the street lines from scratch",
      ),
    fleetLimit: z
      .number()
      .int()
      .min(1)
      .max(5000)
      .nullable()
      .default(null)
      .describe("most vehicles of the new lines in service at the busiest time; null for no limit"),
    costLimit: z
      .number()
      .finite()
      .min(1)
      .max(1e13)
      .nullable()
      .default(null)
      .describe("most operating cost a year of the new lines, in the project's currency; null for no limit"),
    headwaysMin: z
      .array(z.number().finite().min(1).max(240))
      .min(1)
      .max(12)
      .default(DEFAULT_HEADWAYS_MIN)
      .describe("the peak headways a line may have, minutes; off peak every twice as long"),
    weights: z
      .strictObject({
        time: weight.default(1),
        transfers: weight.default(1),
        coverage: weight.default(1),
        cost: weight.default(1),
      })
      .default({ time: 1, transfers: 1, coverage: 1, cost: 1 })
      .describe(
        "how much each score counts: journey time, changes, coverage (trip ends near a stop) and operating cost",
      ),
    options: z.number().int().min(1).max(10).default(5).describe("how many of the best options to keep"),
    maxLines: z.number().int().min(1).max(40).default(12).describe("most new lines in one option"),
    seed: z.number().int().min(0).max(2_147_483_647).default(1).describe("seed of the random search"),
  })
  .refine((p) => p.fleetLimit !== null || p.costLimit !== null, {
    message: "give a fleet limit, an operating cost limit or both",
  })
  .refine((p) => p.weights.time + p.weights.transfers + p.weights.coverage + p.weights.cost > 0, {
    message: "at least one of the weights must be above 0",
  });

export type LineDesignParams = z.infer<typeof lineDesignParams>;

/**
 * Purpose: the worker's settings of a line design: the planner's, and the mode's and project's values.
 * Inputs: the parameters and the values (the library's with the project's own, agents/values.ts `projectValues`).
 * Output: the `lineDesign` settings the worker reads (snake case, as worker `Settings.of`).
 */
export function workerSettings(p: LineDesignParams, v: AgentValues): Record<string, unknown> {
  const m = v.modes[p.mode];
  return {
    demand_run_id: p.demandRunId,
    mode: p.mode,
    keep_existing: p.keepExisting,
    fleet_limit: p.fleetLimit,
    cost_limit: p.costLimit,
    headways_min: [...new Set(p.headwaysMin)].sort((a, b) => a - b),
    weights: p.weights,
    options: p.options,
    max_lines: p.maxLines,
    seed: p.seed,
    values: {
      dwell_s: m.dwell_s,
      layover_min: m.layover_min,
      max_speed_kmh: m.max_speed_kmh,
      catchment_m: m.catchment_m,
      stop_spacing_m: m.stop_spacing_m[1],
      spare_share: m.spare_share,
      opex_vehicle_hour_usd: m.opex_vehicle_hour,
      overhead_share: v.opex_overhead_share,
      days_per_year: v.days_per_year,
      service_hours: (SERVICE_DAY.lastMin - SERVICE_DAY.firstMin) / 60,
      peak_hours: SERVICE_DAY.peakHours,
      off_peak_factor: SERVICE_DAY.offPeakFactor,
      directness_max: v.directness_warn_ratio,
    },
  };
}

/** One line of an option (worker `line_out`). */
export interface DesignedLine {
  id: string;
  candidate: number;
  stops: [number, number][];
  headway_min: number;
  off_peak_headway_min: number;
  length_km: number;
  run_min: number;
  cycle_min: number;
  vehicles: number;
  vehicle_hours_day: number;
  operating_cost_year: number;
  trips_between_ends: number;
}

/** One option of a line design's result (worker `option_out`). */
export interface DesignOption {
  rank: number;
  score: number;
  parts: Record<"time" | "transfers" | "coverage" | "cost", number>;
  metrics: Record<string, number>;
  lines: DesignedLine[];
}

/** A line design's result (worker `run_design`). */
export interface LineDesignResult {
  version: 1;
  currency: string;
  mode: DesignMode;
  keep_existing: boolean;
  /** Car and public transport trips of the whole day the design is scored on. */
  trips: number;
  /** The same by period of the demand model (am, md, pm, ev, nt). */
  trips_by_period: Record<string, number>;
  candidates: number;
  evaluated: number;
  reference: Record<string, number> | null;
  options: DesignOption[];
  notes: string[];
  demand_run_id?: string;
}

/** Purpose: whether a stored result is a line design's, with options to save. */
export function isDesignResult(r: unknown): r is LineDesignResult {
  const x = r as Partial<LineDesignResult> | null;
  return !!x && x.version === 1 && Array.isArray(x.options) && typeof x.mode === "string";
}

/** Colours street lines take in turn (apps/web `STREET_LINE_COLORS`, which must agree). */
export const STREET_LINE_COLORS = [
  "#b91c1c",
  "#1d4ed8",
  "#15803d",
  "#7e22ce",
  "#c2410c",
  "#0e7490",
  "#a16207",
  "#be185d",
  "#4d7c0f",
  "#475569",
] as const;

/** Purpose: the first colour no line uses yet, in turn once all are used (apps/web `nextLineColor`). */
export function nextLineColor(used: readonly (string | null | undefined)[]): string {
  const taken = new Set(used.filter((c): c is string => !!c).map((c) => c.toLowerCase()));
  return (
    STREET_LINE_COLORS.find((c) => !taken.has(c)) ??
    STREET_LINE_COLORS[used.length % STREET_LINE_COLORS.length]!
  );
}

/** The street router's view of a line with no route yet (apps/web `NO_ROUTE`). */
export const NO_ROUTE = {
  points: [],
  legs: [],
  directions: [],
  station_groups: [],
  depot: null,
  depot_trips: [],
  issues: [],
  length_m: 0,
  time_s: 0,
  level_crossings: [],
  crossing_wait_s: 0,
};

/** What a saved street line needs besides the designed line: the router's defaults and the mode's times. */
export interface LineDefaults {
  profile: Record<string, unknown>;
  rules: Record<string, unknown>;
  dwellS: number;
  layoverMin: number;
}

/**
 * Purpose: a designed line as a street line of the project (apps/web `SavedStreetLine`): its stops, end stops at
 * both ends, the mode's typical vehicle and the router's rules, the option's headways and the default service
 * day, and the route the router found (`view`, or none). It keeps no route fingerprint, so the street line tool
 * routes it again with the project's street setups, delays and depots when it is opened; its depot is chosen
 * automatically.
 */
export function savedLine(
  l: DesignedLine,
  name: string,
  color: string,
  d: LineDefaults,
  view: unknown,
): Record<string, unknown> {
  return {
    id: randomUUID(),
    name,
    color,
    profile: d.profile,
    vehicle: null,
    rules: d.rules,
    timing: {
      headwayMin: l.headway_min,
      offPeakHeadwayMin: l.off_peak_headway_min,
      dwellS: d.dwellS,
      layoverMin: d.layoverMin,
      firstMin: SERVICE_DAY.firstMin,
      lastMin: SERVICE_DAY.lastMin,
    },
    points: l.stops.map((p, i) => ({
      lonlat: p,
      kind: i === 0 || i === l.stops.length - 1 ? "end_stop" : "stop",
      name: null,
    })),
    depot: null,
    depotAuto: true,
    depotStops: {},
    view: view ?? NO_ROUTE,
  };
}

/** Purpose: a line's name from the street names the router gave its end stops; null when it gave none. */
export function endsName(view: unknown): string | null {
  const pts = (view as { points?: { name?: unknown }[] } | null)?.points ?? [];
  const first = pts[0]?.name;
  const last = pts[pts.length - 1]?.name;
  if (typeof first !== "string" || typeof last !== "string" || !first.trim() || !last.trim()) return null;
  return first === last ? first.slice(0, 120) : `${first} – ${last}`.slice(0, 120);
}

/** Purpose: a new Tables tab scenario (apps/web `Scenario`) holding a copy of the railway and street lines. */
export function newScenario(name: string, railway: unknown, lines: unknown[]): Record<string, unknown> {
  return {
    id: randomUUID(),
    name: name.trim().slice(0, 120) || "Line design",
    savedAt: new Date().toISOString(),
    railway: railway ?? null,
    streetLines: { lines },
  };
}
