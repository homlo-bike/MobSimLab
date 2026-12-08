import { existsSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { Worker } from "node:worker_threads";
import { BadRequestException, Injectable, Optional, ServiceUnavailableException } from "@nestjs/common";
import { BenefitsService } from "../benefits/benefits.service";
import { AreaDetailService } from "../geodata/area-detail";
import { factKey, ProjectDataCache } from "../projects/data-cache";
import { type ProjectActor, ProjectsService } from "../projects/projects.service";
import { PluginsService } from "../plugins/plugins.service";
import { StreetNetworkService } from "../street-network/street-network.service";
import { wasmDir } from "../agents/wasm";
import { RunsService } from "./runs.service";

/**
 * The Simulator tab's runs as the page builds them, built on the server for agents (MCP `start_road_run`): the
 * build is the web app's own code (apps/web/src/server/projectRuns.ts), bundled for Node with the depot layout
 * engine into `<wasm dir>/project-runs` by `vite build -c vite.runs.config.ts`. Each build runs in a worker thread
 * of its own, so the seconds a large network takes do not hold other requests. The data the page asks the API
 * for over HTTP (country figures, population, the buildings and places of a tile) the thread asks this one for,
 * answered by the same services with the same project-kept figures, so an agent's run reads what the page reads.
 */

const BUNDLE = "project-runs.mjs";
const DEPOT = "depot_layout_wasm_bg.wasm";

/** Longest one build may take, data included, before its thread is stopped. */
const BUILD_TIMEOUT_MS = 5 * 60_000;

/** What a road run asks for (apps/web/src/server/projectRuns.ts `RoadRunAsk`). */
export interface RoadRunAsk {
  from_s: number;
  to_s: number;
  second?: { from_s: number; to_s: number };
  warmup_s: number;
  seed: number;
  conflicts: boolean;
  lines?: string[];
}

/** What the build gives back (apps/web/src/server/projectRuns.ts `RoadRunBuilt`). */
export interface RoadRunBuilt {
  params: {
    from_s: number;
    to_s: number;
    warmup_s: number;
    seed: number;
    second?: { from_s: number; to_s: number };
  };
  scenario: unknown;
  skipped: { index: number; name: string; problem: string }[];
  noDepot: { index: number; name: string }[];
  unknownLines: string[];
  dwellNote: string | null;
}

/** The page's data calls a build makes, by name. */
export type DataCall = (name: string, args: unknown[]) => Promise<unknown>;

type FromThread = { call: number; name: string; args: unknown[] } | { done: unknown } | { error: string };

/** The thread: loads the bundle and the engine, builds, and asks for data by message. */
const THREAD = `
const { parentPort, workerData } = require("node:worker_threads");
const { readFileSync } = require("node:fs");
let next = 1;
const asked = new Map();
parentPort.on("message", (m) => {
  const w = asked.get(m.call);
  if (!w) return;
  asked.delete(m.call);
  if (m.error !== undefined) w.reject(new Error(m.error));
  else w.resolve(m.value);
});
const call = (name) => (...args) =>
  new Promise((resolve, reject) => {
    const id = next++;
    asked.set(id, { resolve, reject });
    parentPort.postMessage({ call: id, name, args });
  });
const api = {
  indicators: call("indicators"),
  population: call("population"),
  buildingTile: call("buildingTile"),
  placeTile: call("placeTile"),
  osmAreas: call("osmAreas"),
};
(async () => {
  try {
    const m = await import(workerData.bundle);
    m.initEngines(readFileSync(workerData.depot));
    const done = await m[workerData.fn](...workerData.args, api);
    parentPort.postMessage({ done });
  } catch (e) {
    parentPort.postMessage({ error: e instanceof Error ? e.message : String(e) });
  }
})();
`;

/** Purpose: the folder with the bundle: `MOBSIMLAB_WASM_DIR/project-runs`, else apps/api/wasm/project-runs. */
export function projectRunsDir(): string {
  return join(wasmDir(), "project-runs");
}

/** Purpose: whether the bundle and its engine are there (tests ask). */
export function projectRunsBuilt(): boolean {
  return existsSync(join(projectRunsDir(), BUNDLE)) && existsSync(join(projectRunsDir(), DEPOT));
}

/**
 * Purpose: run one build function of the bundle in a thread of its own.
 * Inputs: the function's name, its arguments (structured-cloneable), and the data calls it may make.
 * Output: what it returns. Throws when the bundle is missing, the build failed or took too long.
 */
export function buildInThread<T>(fn: string, args: unknown[], data: DataCall): Promise<T> {
  const dir = projectRunsDir();
  const bundle = join(dir, BUNDLE);
  if (!existsSync(bundle))
    throw new ServiceUnavailableException(
      `the run build for agents is missing (${bundle}); build it with pnpm --filter @mobsimlab/web build:runs`,
    );
  const t = new Worker(THREAD, {
    eval: true,
    workerData: { bundle: pathToFileURL(bundle).href, depot: join(dir, DEPOT), fn, args },
  });
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const finish = (f: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      void t.terminate();
      f();
    };
    const timer = setTimeout(
      () => finish(() => reject(new Error("building the run took too long and was stopped"))),
      BUILD_TIMEOUT_MS,
    );
    t.on("message", (m: FromThread) => {
      if ("call" in m)
        data(m.name, m.args).then(
          (value) => t.postMessage({ call: m.call, value }),
          (e: unknown) => t.postMessage({ call: m.call, error: e instanceof Error ? e.message : String(e) }),
        );
      else if ("done" in m) finish(() => resolve(m.done as T));
      else finish(() => reject(new Error(m.error)));
    });
    t.on("error", (e) => finish(() => reject(e)));
    t.on("exit", () => finish(() => reject(new Error("the run build stopped"))));
  });
}

/** Drawing kinds a road run reads. */
const ROAD_DOCS = [
  "street-lines",
  "depots",
  "street-setups",
  "junction-setups",
  "preferences",
  "fleet",
  "rail-timetable",
  "plugin-lines",
  "regions",
  "benefits",
  "costs",
  "demand",
] as const;

/** Builds the page's runs of a project on the server, for agents. */
@Injectable()
export class ProjectRunsService {
  constructor(
    private readonly projects: ProjectsService,
    private readonly runs: RunsService,
    private readonly benefits: BenefitsService,
    private readonly streets: StreetNetworkService,
    private readonly plugins: PluginsService,
    @Optional() private readonly kept?: ProjectDataCache,
    @Optional() private readonly details?: AreaDetailService,
  ) {}

  /**
   * Purpose: the page's data calls for one project, answered as the API's routes answer the page: country
   * figures kept with the project, WorldPop population, and the buildings and places of a tile from the project's
   * import (none for a tile held at main roads only).
   */
  private data(projectId: string): DataCall {
    return async (name, args) => {
      switch (name) {
        case "indicators": {
          const code = String(args[0]);
          const live = () => this.benefits.indicators(code);
          if (!this.kept) return live();
          const r = await this.kept.through(projectId, "facts", factKey.benefitIndicators(code), async () =>
            JSON.stringify(await live()),
          );
          return JSON.parse(r.body);
        }
        case "population":
          return this.benefits.population(args[0] as { id: string; ring: [number, number][] }[]);
        case "buildingTile":
        case "placeTile": {
          const [x, y] = [Number(args[0]), Number(args[1])];
          const building = name === "buildingTile";
          if (await this.details?.isMain(projectId, x, y)) return [];
          const text = building
            ? await this.streets.buildingTile(x, y, projectId, () => undefined)
            : await this.streets.placeTile(x, y, projectId, () => undefined);
          const body = JSON.parse(text) as { buildings?: unknown[]; places?: unknown[] };
          return (building ? body.buildings : body.places) ?? [];
        }
        case "osmAreas": {
          const [lon, lat] = args[0] as [number, number];
          const live = () => this.benefits.areasAt(lon, lat, false);
          if (!this.kept) return live();
          const r = await this.kept.through(projectId, "facts", factKey.osmAreas(lon, lat, false), async () =>
            JSON.stringify(await live()),
          );
          return JSON.parse(r.body);
        }
        default:
          throw new Error(`no data call ${name}`);
      }
    };
  }

  /**
   * Purpose: a road run of the project, built as the Simulator tab's Run button builds it (its street lines,
   * depots, street and junction setups, and dwells from passengers), ready for `RunsService.start`.
   * Inputs: the caller (must be able to read the project), the project and what to run.
   * Throws: the projects service's refusal; 400 when the build failed; 503 when the bundle is missing.
   */
  async roadRun(actor: ProjectActor, projectId: string, ask: RoadRunAsk): Promise<RoadRunBuilt> {
    const all = await this.projects.drawings(actor, projectId);
    const docs = Object.fromEntries(ROAD_DOCS.map((k) => [k, all[k]?.doc ?? null]));
    const plugins = await this.plugins.forProject(actor, projectId);
    const ridershipRun = (docs.demand as { ridershipRun?: string | null } | null)?.ridershipRun ?? null;
    let demand: { id: string; finishedAt: string | null; status: string; result: unknown } | null = null;
    if (ridershipRun)
      try {
        const r = await this.runs.get(actor, projectId, ridershipRun);
        demand = { id: r.id, finishedAt: r.finishedAt, status: r.status, result: r.result };
      } catch {
        // A demand run deleted since it was picked: the page leaves it out too.
        demand = null;
      }
    try {
      return await buildInThread<RoadRunBuilt>("roadRun", [docs, plugins, demand, ask], this.data(projectId));
    } catch (e) {
      if (e instanceof ServiceUnavailableException) throw e;
      throw new BadRequestException(
        `the road run could not be built: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }
}
