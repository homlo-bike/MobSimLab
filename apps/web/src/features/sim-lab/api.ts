/**
 * The project's simulations of the Sim Lab on the server (apps/api/src/simulation/sim-lab.ts): list, start,
 * follow, pause, resume, stop, run again, delete, and the saved parts of a simulation's replay.
 */
import { get, send } from "../../session/api";
import type { CalendarPlan } from "../calendar-run/model";
import type { CalendarResult } from "../calendar-run/api";
import type { RunResult, RunStatus as CapacityStatus, ServerNetwork } from "../capacity/server";
import type { RoadResult, RoadScenario } from "../road-sim/types";
import type { DwellPlan } from "./archive";
import type { FerryResult, FerryRunLine } from "./ferries";

/** A simulation can also wait, paused, between two of its steps. */
export type RunStatus = CapacityStatus | "paused";

/** A period of the day or a street peak; its id names the replay part of a street peak (`road-<id>`). */
export interface SimWindow {
  id: string;
  from_s: number;
  to_s: number;
}

/** What a simulation runs and checks (apps/api/src/simulation/sim-lab.ts `simulationSettings`). */
export interface SimulationSettings {
  scope: { kind: "full" } | { kind: "period"; from_s: number; to_s: number };
  checks: { max_capacity: boolean; ridership: boolean; street_peaks: boolean; conflicts: boolean };
  periods: SimWindow[];
  street_peaks: SimWindow[];
  /** The ferry lines, run as their timetables in every period (./ferries.ts). */
  ferries?: FerryRunLine[];
  frame_s?: number;
  road?: { warmup_s?: number; seed?: number; step_s?: number };
}

/** One step of a simulation (worker/src/mobsim_worker/jobs/simulation.py `steps_of`). */
export interface SimStep {
  key: string;
  kind: "ridership" | "calendar" | "movement" | "capacity" | "road" | "ferry";
  day_type?: string;
  period?: string;
  peak?: string;
  from_s?: number;
  to_s?: number;
}

/** What the worker is doing now. */
export interface SimProgress {
  step: SimStep["kind"];
  key: string;
  n: number;
  total: number;
  done?: boolean;
}

/** What a simulation found so far. */
export interface SimResult {
  steps: SimStep[];
  steps_done: string[];
  calendar: CalendarResult | null;
  capacity: Record<string, RunResult>;
  road: Record<string, RoadResult>;
  /** The ferry lines' runs per period (absent in a simulation saved before ferries ran). */
  ferry?: Record<string, FerryResult>;
  parts: string[];
  checks: SimulationSettings["checks"];
  verdict: string | null;
  /** The demand model's run of the Ridership step (worker/src/mobsim_worker/demand/model.py), when it ran. */
  ridership?: SimRidership | null;
  /** Why the Ridership step did not run, when the check was on but the demand model could not be set up. */
  ridership_note?: string;
  /** The step that failed, in a failed simulation: the steps done before it are kept, and Resume runs it again. */
  failed_step?: string;
  /** Seconds each finished step took (absent in a simulation saved before steps were timed). */
  timings?: Record<string, number>;
}

/** What the Ridership step found: the day's trips, all and by mode. */
export interface SimRidership {
  zones_count: number;
  totals: { trips: number; by_mode: Record<"car" | "transit" | "walk" | "cycle", number> };
  quick?: { zones_given: number; zones: number };
}

/** The project scenario (stage) a simulation ran, as it was when the simulation started; never changed. */
export interface RunTag {
  id: string;
  name: string;
}

/** One saved simulation in the project's list. */
export interface Simulation {
  id: string;
  kind: "simulation";
  status: RunStatus;
  simulation: SimulationSettings;
  /**
   * The scenario chosen under Map layers when it started; null (or absent) for a simulation started before runs
   * had tags.
   */
  tag?: RunTag | null;
  plan: CalendarPlan;
  verdict: string | null;
  error: string | null;
  cancelRequested: boolean;
  pauseRequested: boolean;
  createdBy: { id: string; displayName: string | null } | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
}

export interface SimulationDetail extends Simulation {
  progress: SimProgress | null;
  result: SimResult | null;
}

/** What a new simulation sends: the rail network, its settings and plan, what to run, and the street lines. */
export interface NewSimulation {
  network: ServerNetwork | null;
  params: Record<string, unknown>;
  plan: CalendarPlan;
  simulation: SimulationSettings;
  scenario: RoadScenario | null;
  /** The scenario chosen under Map layers: the simulation keeps it as its tag. */
  tag: RunTag | null;
  /** With Ridership on: what the server works each station's dwell out from with the simulation's riders. */
  dwellPlan?: DwellPlan;
}

export interface SimulationsApi {
  list(): Promise<Simulation[]>;
  get(id: string): Promise<SimulationDetail>;
  start(s: NewSimulation): Promise<SimulationDetail>;
  pause(id: string): Promise<SimulationDetail>;
  resume(id: string): Promise<SimulationDetail>;
  cancel(id: string): Promise<SimulationDetail>;
  rerun(id: string): Promise<SimulationDetail>;
  remove(id: string): Promise<void>;
  /** A saved part of the replay: `movement-<day type>`, `movement-test` or `road-<peak>`. */
  part<T = unknown>(id: string, part: string): Promise<T>;
  /** The track layout (rail topology JSON) the simulation ran on, as saved with it; null when it has none. */
  topology(id: string): Promise<string | null>;
  /** The run record: what went into the simulation (app version, drawings, settings, assumptions), as JSON. */
  record(id: string): Promise<unknown>;
}

/** Purpose: the simulations of one project, through the session cookie and CSRF token. */
export function projectSimulations(projectId: string, csrf: string): SimulationsApi {
  const base = `/api/projects/${encodeURIComponent(projectId)}/simulation-runs`;
  const one = (id: string) => `${base}/${encodeURIComponent(id)}`;
  const act = async (id: string, what: string) =>
    (await send<{ run: SimulationDetail }>("POST", `${one(id)}/${what}`, csrf, {})).run;
  return {
    list: async () =>
      ((await get<{ runs?: { kind: string }[] }>(base)).runs ?? []).filter(
        (r): r is Simulation => r.kind === "simulation",
      ),
    get: async (id) => (await get<{ run: SimulationDetail }>(one(id))).run,
    start: async (s) =>
      (await send<{ run: SimulationDetail }>("POST", base, csrf, { kind: "simulation", ...s })).run,
    pause: (id) => act(id, "pause"),
    resume: (id) => act(id, "resume"),
    cancel: (id) => act(id, "cancel"),
    rerun: (id) => act(id, "rerun"),
    remove: async (id) => {
      await send<{ ok: true }>("DELETE", one(id), csrf);
    },
    // Sent gzipped with Content-Encoding: the browser unpacks it.
    part: (id, part) => get(`${one(id)}/parts/${encodeURIComponent(part)}`),
    // As text: the replay engine takes the layout as the same JSON text the railway build makes.
    topology: async (id) => {
      const res = await fetch(`${one(id)}/topology`, { credentials: "same-origin" });
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`GET ${one(id)}/topology: ${res.status}`);
      return res.text();
    },
    record: (id) => get(`${one(id)}/record`),
  };
}

/** Purpose: whether a full simulation of the years has finished, which the Journey view needs. */
export const hasFullSimulation = (list: readonly Simulation[]) =>
  list.some((r) => r.status === "done" && r.simulation.scope.kind === "full");

/** The part a simulation's Ridership step saves its demand model result in (worker `RIDERSHIP_PART`). */
export const RIDERSHIP_PART = "ridership-result";

/**
 * Purpose: the finished full simulations of a scenario that were asked for riders, newest first: the scenario's
 * ridership is the first of them whose Ridership step saved its result (a one-period test's quick estimate never
 * counts, nor does a simulation of another scenario or one from before runs had tags). The server's
 * `RunsService.latestRidership` takes the same for the base scenario.
 * Inputs: the saved simulations and the scenario shown.
 */
export const riderSimulations = (list: readonly Simulation[], scenario: string) =>
  list
    .filter(
      (r) =>
        r.status === "done" &&
        r.simulation.scope.kind === "full" &&
        r.simulation.checks.ridership &&
        r.tag?.id === scenario,
    )
    .sort((a, b) => (b.finishedAt ?? "").localeCompare(a.finishedAt ?? ""));

/** Whether a simulation is queued, running or paused (it can still go on). */
export const isGoing = (r: { status: RunStatus }) =>
  r.status === "queued" || r.status === "running" || r.status === "paused";
