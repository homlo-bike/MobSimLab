/**
 * The project's line designs on the server (ADR-0049, apps/api/src/simulation/line-design.ts): street lines and
 * headways designed from a finished demand run, listed, started, followed, stopped and saved as scenarios.
 */
import { get, send } from "../../session/api";
import type { RunStatus } from "../capacity/server";
import type { Mode } from "../street-lines/types";

/** Peak headways offered when the planner gives none, minutes (apps/api `DEFAULT_HEADWAYS_MIN`). */
export const DEFAULT_HEADWAYS_MIN = [5, 7.5, 10, 15, 20, 30];

export type Weights = { time: number; transfers: number; coverage: number; cost: number };

/** What the form sends (apps/api `lineDesignParams`). */
export interface LineDesignParams {
  demandRunId: string;
  mode: Mode;
  keepExisting: boolean;
  /** Vehicles of the new lines in service at the busiest time; null for no limit. */
  fleetLimit: number | null;
  /** Operating cost a year of the new lines, in the project's currency; null for no limit. */
  costLimit: number | null;
  headwaysMin: number[];
  weights: Weights;
  options: number;
  maxLines: number;
  seed?: number;
}

/** One designed line (worker `line_out`). */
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

/** What a set of lines achieves (worker `Metrics.shown`). */
export interface DesignMetrics {
  journey_min: number;
  transfers_per_transit_trip: number;
  transit_share_pct: number;
  coverage_pct: number;
  operating_cost_year: number;
  fleet: number;
  fleet_with_spares: number;
  vehicle_hours_day: number;
  route_km: number;
}

export interface DesignOption {
  rank: number;
  /** Weighted score, 0 (best) to 1. */
  score: number;
  parts: Weights;
  metrics: DesignMetrics;
  lines: DesignedLine[];
}

/** A line design's result (worker `run_design`). */
export interface LineDesignResult {
  version: 1;
  currency: string;
  mode: Mode;
  keep_existing: boolean;
  /** Car and public transport trips of the whole day the design is scored on. */
  trips: number;
  /** The same by period of the demand model (am, md, pm, ev, nt). */
  trips_by_period: Record<string, number>;
  candidates: number;
  evaluated?: number;
  reference: DesignMetrics | null;
  options?: DesignOption[];
  notes: string[];
}

/** What the worker says while a design runs. */
export interface DesignStep {
  step?: string;
  done?: number;
  of?: number;
}

/** One saved line design in the project's list. */
export interface LineDesignRun {
  id: string;
  kind: "line_design";
  status: RunStatus;
  network: { kind: "line_design"; demandRunId: string };
  lineDesignParams?: LineDesignParams;
  error: string | null;
  cancelRequested: boolean;
  createdBy: { id: string; displayName: string | null } | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
}

export interface LineDesignRunDetail extends LineDesignRun {
  progress: DesignStep | null;
  result: LineDesignResult | null;
}

/** Scenarios saved from options (apps/api `SavedOptions`). */
export interface SavedOptions {
  scenarios: { id: string; name: string; option: number; lines: number; unrouted: number }[];
  version: number;
}

/** The run a line design takes its trips from: the latest full simulation that kept them, else a demand run. */
export interface DesignBasis {
  id: string;
  kind: "simulation" | "demand";
  finishedAt: string | null;
}

export interface LineDesignApi {
  /** The run a new design takes its trips from; null when there is none. */
  basis(): Promise<DesignBasis | null>;
  list(): Promise<LineDesignRun[]>;
  get(id: string): Promise<LineDesignRunDetail>;
  start(params: LineDesignParams): Promise<LineDesignRunDetail>;
  cancel(id: string): Promise<LineDesignRunDetail>;
  remove(id: string): Promise<void>;
  /** Save options (by rank) as Tables tab scenarios, with a name for each. */
  save(id: string, options: number[], names?: string[]): Promise<SavedOptions>;
}

/** Purpose: the line designs of one project, through the session cookie and CSRF token. */
export function projectLineDesigns(projectId: string, csrf: string): LineDesignApi {
  const base = `/api/projects/${encodeURIComponent(projectId)}/simulation-runs`;
  const one = (id: string) => `${base}/${encodeURIComponent(id)}`;
  return {
    basis: async () => (await get<{ basis: DesignBasis | null }>(`${base}/line-design/basis`)).basis,
    list: async () =>
      ((await get<{ runs?: { kind: string }[] }>(base)).runs ?? []).filter(
        (r): r is LineDesignRun => r.kind === "line_design",
      ),
    get: async (id) => (await get<{ run: LineDesignRunDetail }>(one(id))).run,
    start: async (params) =>
      (await send<{ run: LineDesignRunDetail }>("POST", base, csrf, { kind: "line_design", params })).run,
    cancel: async (id) =>
      (await send<{ run: LineDesignRunDetail }>("POST", `${one(id)}/cancel`, csrf, {})).run,
    remove: async (id) => {
      await send<{ ok: true }>("DELETE", one(id), csrf);
    },
    save: async (id, options, names) =>
      send<SavedOptions>("POST", `${one(id)}/line-design/save`, csrf, {
        options,
        ...(names ? { names } : {}),
      }),
  };
}

/**
 * Purpose: read the headways field: minutes separated by commas, semicolons or spaces, each from 1 to 240.
 * Output: the headways sorted without repeats, or null when one is not a number in range or there are none.
 */
export function parseHeadways(text: string): number[] | null {
  const parts = text
    .split(/[,;\s]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (!parts.length || parts.length > 12) return null;
  const out: number[] = [];
  for (const p of parts) {
    const v = Number(p);
    if (!Number.isFinite(v) || v < 1 || v > 240) return null;
    out.push(v);
  }
  return [...new Set(out)].sort((a, b) => a - b);
}

/** Purpose: whether a run is still queued or running. */
export function isOpen(r: { status: RunStatus }): boolean {
  return r.status === "queued" || r.status === "running";
}
