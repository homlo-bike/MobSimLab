import { existsSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { Worker } from "node:worker_threads";
import { BadRequestException, Injectable, Optional, ServiceUnavailableException } from "@nestjs/common";
import { AreaDetailService } from "../geodata/area-detail";
import { StreetNetworkService } from "../street-network/street-network.service";
import { type ProjectActor, ProjectsService } from "../projects/projects.service";
import { TerrainService } from "../terrain/terrain.service";
import { wasmDir } from "../agents/wasm";

/**
 * A project's drawn railway as the Simulator tab's capacity run loads it, built on the server (MCP `start_run`
 * with network kind "project", Syria test B080).
 *
 * The build is the web app's own code (apps/web/src/server/drawnNetwork.ts), bundled for Node with the rail engine
 * into `<wasm dir>/drawn-network` by `vite build -c vite.server.config.ts`. It runs in a worker thread of its own
 * for each build, so the seconds a large railway takes do not hold other requests; the thread asks this one for
 * terrain heights, which come from the project's terrain source as the browser's do, and for the street tiles under
 * the railway, so its topology has the level crossings the railway tool finds.
 */

/** The bundle and the engine next to it. */
const BUNDLE = "drawn-network.mjs";
const ENGINE = "rail_design_wasm_bg.wasm";

/** Longest one build may take, heights included, before its thread is stopped. */
const BUILD_TIMEOUT_MS = 5 * 60_000;

/** Heights read in one call of the terrain service (as the terrain endpoint takes at most). */
const HEIGHTS_PER_CALL = 20_000;

/** Why the drawing cannot be tested, as the Simulator tab says it. */
const PROBLEMS: Record<string, string> = {
  noTrack: "the project has no railway drawing",
  noLines: "the project's railway has no service line ready to run (each needs two stations and a train)",
  errors: "the project's railway drawing has errors; fix the errors its Checks list first",
};

/** What a capacity run needs from the drawing. */
export interface DrawnNetwork {
  topology: string;
  lines: string;
  /** The lines the timetable planner cannot run, each with why. */
  cannotRun: string[];
  /** The run settings the project sets (Project preferences → All parameters). */
  settings: Record<string, unknown>;
  /** What the build left out, such as level crossings where some streets did not load. */
  notes?: string[];
}

type FromThread =
  | { heights: number; points: [number, number][] }
  | { tile: number; x: number; y: number }
  | {
      done:
        | {
            topology: string;
            lines: string;
            cannotRun: string[];
            settings: Record<string, unknown>;
            notes?: string[];
          }
        | { problem: string };
    }
  | { error: string };

/** The thread: loads the bundle and the engine, builds, and asks for heights by message. */
const THREAD = `
const { parentPort, workerData } = require("node:worker_threads");
const { readFileSync } = require("node:fs");
let next = 1;
const asked = new Map();
parentPort.on("message", (m) => {
  const id = m.heights ?? m.tile;
  const w = asked.get(id);
  if (!w) return;
  asked.delete(id);
  if (m.error !== undefined) w.reject(new Error(m.error));
  else w.resolve(m.values);
});
const heights = (points) =>
  new Promise((resolve, reject) => {
    const id = next++;
    asked.set(id, { resolve, reject });
    parentPort.postMessage({ heights: id, points });
  });
const streetTile = workerData.streets
  ? (x, y) =>
      new Promise((resolve, reject) => {
        const id = next++;
        asked.set(id, { resolve, reject });
        parentPort.postMessage({ tile: id, x, y });
      })
  : undefined;
(async () => {
  try {
    const m = await import(workerData.bundle);
    m.initEngine(readFileSync(workerData.engine));
    const done = await m.projectNetwork(
      workerData.railway,
      workerData.preferences,
      workerData.fleet,
      heights,
      streetTile,
    );
    parentPort.postMessage({ done });
  } catch (e) {
    parentPort.postMessage({ error: e instanceof Error ? e.message : String(e) });
  }
})();
`;

/** Purpose: the folder with the bundle: `MOBSIMLAB_WASM_DIR/drawn-network`, else apps/api/wasm/drawn-network. */
export function drawnNetworkDir(): string {
  return join(wasmDir(), "drawn-network");
}

/**
 * Purpose: build a railway drawing in a thread of its own.
 * Inputs: the project's railway, preferences and fleet documents; `heights` gives ground heights at points;
 * `streetTile`, when given, the OSM XML of a street tile at zoom 14, for the level crossings.
 * Output: the network, or `{ problem }` (noTrack, noLines, errors). Throws when the bundle is missing, the build
 * failed (terrain heights that did not load among them) or took too long.
 */
export function buildDrawnNetwork(
  docs: { railway: unknown; preferences: unknown; fleet: unknown },
  heights: (points: [number, number][]) => Promise<(number | null)[]>,
  streetTile?: (x: number, y: number) => Promise<string>,
): Promise<DrawnNetwork | { problem: string }> {
  const dir = drawnNetworkDir();
  const bundle = join(dir, BUNDLE);
  if (!existsSync(bundle))
    throw new ServiceUnavailableException(
      `the railway build for runs is missing (${bundle}); build it with pnpm --filter @mobsimlab/web build:server`,
    );
  const t = new Worker(THREAD, {
    eval: true,
    workerData: {
      bundle: pathToFileURL(bundle).href,
      engine: join(dir, ENGINE),
      railway: docs.railway ?? null,
      preferences: docs.preferences ?? null,
      fleet: docs.fleet ?? null,
      streets: streetTile !== undefined,
    },
  });
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (f: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      void t.terminate();
      f();
    };
    const timer = setTimeout(
      () => finish(() => reject(new Error("building the project's railway took too long and was stopped"))),
      BUILD_TIMEOUT_MS,
    );
    t.on("message", (m: FromThread) => {
      if ("heights" in m)
        heights(m.points).then(
          (values) => t.postMessage({ heights: m.heights, values }),
          (e: unknown) =>
            t.postMessage({ heights: m.heights, error: e instanceof Error ? e.message : String(e) }),
        );
      else if ("tile" in m)
        streetTile!(m.x, m.y).then(
          (values) => t.postMessage({ tile: m.tile, values }),
          (e: unknown) => t.postMessage({ tile: m.tile, error: e instanceof Error ? e.message : String(e) }),
        );
      else if ("done" in m) finish(() => resolve(m.done));
      else finish(() => reject(new Error(m.error)));
    });
    t.on("error", (e) => finish(() => reject(e)));
    t.on("exit", () => finish(() => reject(new Error("the railway build stopped"))));
  });
}

/** Builds a project's drawn railway for a capacity run, as the Simulator tab does. */
@Injectable()
export class DrawnNetworkService {
  constructor(
    private readonly projects: ProjectsService,
    private readonly terrain: TerrainService,
    @Optional() private readonly streets?: StreetNetworkService,
    @Optional() private readonly details?: AreaDetailService,
  ) {}

  /**
   * Purpose: the project's drawn railway and service lines for a capacity run, built with its terrain heights,
   * design rules, own vehicles and running values, and with the streets under it for its level crossings.
   * Throws: the projects service's refusal when the caller may not read the project; 400 when the drawing cannot
   * be tested (nothing drawn, no line ready, errors in it) or its heights did not load.
   */
  async build(actor: ProjectActor, projectId: string): Promise<DrawnNetwork> {
    const d = await this.projects.drawings(actor, projectId);
    const heights = async (points: [number, number][]) => {
      const out: (number | null)[] = [];
      for (let i = 0; i < points.length; i += HEIGHTS_PER_CALL)
        out.push(...(await this.terrain.points(points.slice(i, i + HEIGHTS_PER_CALL), projectId)));
      return out;
    };
    // The street tiles the street line tool reads, as the project-runs thread answers them.
    const streets = this.streets;
    const streetTile = streets
      ? async (x: number, y: number) => {
          const main = (await this.details?.isMain(projectId, x, y)) ?? false;
          return streets.tile(x, y, projectId, undefined, main);
        }
      : undefined;
    let r: DrawnNetwork | { problem: string };
    try {
      r = await buildDrawnNetwork(
        { railway: d.railway?.doc, preferences: d.preferences?.doc, fleet: d.fleet?.doc },
        heights,
        streetTile,
      );
    } catch (e) {
      if (e instanceof ServiceUnavailableException) throw e;
      throw new BadRequestException(
        `the project's railway could not be built: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
    if ("problem" in r) throw new BadRequestException(PROBLEMS[r.problem] ?? r.problem);
    return r;
  }
}

/** Purpose: whether the bundle and its engine are there (tests ask). */
export function drawnNetworkBuilt(): boolean {
  return existsSync(join(drawnNetworkDir(), BUNDLE)) && existsSync(join(drawnNetworkDir(), ENGINE));
}
