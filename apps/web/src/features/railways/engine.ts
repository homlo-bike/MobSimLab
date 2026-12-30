import { startEngine, type WorkerLike } from "../../shell/serverWorker";
import { wasmTilePoints } from "./tilePoints";
import { tNow } from "../../i18n/i18n";
import { type EngineMsg, errorWithMsg } from "../../i18n/engine";
import type { TileFetcher } from "../street-lines/types";
import type { PinsView } from "./pinsView";
import type {
  EngineServiceLine,
  FeatureCollection,
  LayerName,
  LonLat,
  Network,
  PublishOptions,
  RailEngine,
  RailEngineLoader,
  RailView,
  ServicePublication,
  OsmChange,
  TakeoverLine,
  TakeoverPlan,
  TrackLines,
} from "./types";
import { fetchTileWithRetry } from "../../geodata/tileFetch";
import { withProject } from "../../geodata/projectData";
import { CalculationCancelled } from "../../projects/cancelled";
import { hashText } from "../../projects/inputKey";
import { timeEngine } from "../../logging/timing";
import { type AwayCall, CachedDesigner, CachedDesignerAway, terrainValuesToken } from "./designerCache";
import { answersReady, codeVersion } from "../../projects/keptAnswers";
import { projectRailRules } from "./projectRules";

/**
 * The engine's version in the fingerprint of its kept answers: its WebAssembly file and this wrapper, which a
 * production build names by their content.
 */
export const ENGINE_VERSION = codeVersion(
  `${new URL("../../wasm/rail-design/rail_design_wasm_bg.wasm", import.meta.url).href} ${import.meta.url}`,
);

let wasmModule: Promise<typeof import("../../wasm/rail-design/rail_design_wasm.js")> | null = null;

/** Purpose: load and instantiate the WebAssembly module once (React mounts effects twice in development). */
export function initWasm() {
  wasmModule ??= import("../../wasm/rail-design/rail_design_wasm.js").then(async (wasm) => {
    await wasm.default();
    return wasm;
  });
  return wasmModule;
}

/**
 * Purpose: start loading what every railway calculation waits for first (the engine's WebAssembly module and
 * the project's saved answers) as soon as a project opens, ahead of the map data its tabs ask for: a browser
 * makes six requests to a server at a time, and the engine waited behind map tiles on the Damascus network.
 * A load that fails is tried again by the calculation that needs it. Side effects: two requests.
 */
export function preloadRailEngine(): void {
  // Tests load the module from disk themselves.
  if (import.meta.env.MODE === "test") return;
  void answersReady();
  initWasm().catch(() => {
    wasmModule = null;
  });
}

/**
 * Purpose: wait for the browser's next task, so it can paint and answer input between long engine steps
 * (building and publishing a large railway takes a second or more each; the Tables tab froze on the
 * Damascus network, bug 21).
 */
export const nextTask = () => new Promise<void>((r) => setTimeout(r, 0));

/**
 * Purpose: load the rail-design WebAssembly module and create an engine.
 * Output: the engine; every edit sends the whole document to `build`.
 * Dependencies: apps/web/src/wasm/rail-design, built by tools/wasm/build-rail-design.sh.
 */
export const loadRailEngine: RailEngineLoader = () => startRailEngine(true);

/**
 * Purpose: {@link loadRailEngine} for a caller that reads a build's lists and findings and draws no map (the
 * server's railway changes for agents): its builds give only the map layers of the checks. Each build of the
 * Syria railway made and read about 50 MB of map layers no one used, seconds a build (SYR-B10).
 */
export const loadRailEngineUnmapped: RailEngineLoader = () => startRailEngine(false);

/** Purpose: {@link loadRailEngine}, with every map layer (`mapped`) or only those of the checks. */
async function startRailEngine(mapped: boolean): Promise<RailEngine> {
  const [wasm] = await Promise.all([initWasm(), answersReady()]);
  const c = new CachedDesigner(new wasm.RailDesigner(), ENGINE_VERSION);
  // Calls that read the last build run once the engine has caught up with the answers kept from memory.
  const d = () => c.catchUp();
  const engine: RailEngine = {
    build: (doc, draft) => JSON.parse(c.build(JSON.stringify(doc), draft ?? 0, !mapped)) as RailView,
    buildLines: (doc) => JSON.parse(c.buildLines(JSON.stringify(doc))) as TrackLines,
    nearestTrack: ([lon, lat], maxM) => JSON.parse(d().nearest_track(lon, lat, maxM)),
    nearestAbandoned: ([lon, lat], maxM) => JSON.parse(d().nearest_abandoned(lon, lat, maxM)),
    chainage: (track, [lon, lat]) => d().chainage(track, lon, lat),
    toLocal: ([olon, olat], [lon, lat]) => {
      const v = wasm.RailDesigner.to_local(olon, olat, lon, lat);
      return [v[0]!, v[1]!];
    },
    defaultParams: (mode) => JSON.parse(wasm.RailDesigner.default_params(mode)),
    sample: (mode, [lon, lat]) => JSON.parse(wasm.RailDesigner.sample(mode, lon, lat)),
    topology: () => JSON.parse(d().topology()),
    addStreetTile: (xml) => {
      // The count is wanted now, so the engine catches up first.
      c.catchUp();
      let n = 0;
      c.change(`street\u0000${hashText(xml)}`, (e) => (n = e.add_street_tile(xml)));
      return n;
    },
    clearStreets: () => c.change("clear-streets", (e) => e.clear_streets()),
    addRailTile: (xml) => {
      // The count is wanted now, so the engine catches up first.
      c.catchUp();
      let n = 0;
      c.change(`rail\u0000${hashText(xml)}`, (e) => (n = e.add_rail_tile(xml)));
      return n;
    },
    clearRails: () => c.change("clear-rails", (e) => e.clear_rails()),
    missingTerrainTiles: () => JSON.parse(c.missingTerrainTiles()),
    terrainTilePoints: (x, y) => wasmTilePoints(x, y, (a, b) => wasm.RailDesigner.terrain_tile_points(a, b)),
    addTerrainTile: (x, y, heights) => {
      // As numbers (NaN without data), not JSON text: thousands of tiles on each server change (SYR-B10).
      const h = heights instanceof Float64Array ? heights : Float64Array.from(heights, (v) => v ?? NaN);
      c.change(terrainValuesToken(x, y, h), (e) => e.add_terrain_tile_values(x, y, h));
    },
    existingSnap: ([lon, lat], maxM) => JSON.parse(d().existing_snap(lon, lat, maxM)),
    takeoverLines: ([lon, lat], area, filter) =>
      JSON.parse(
        d().takeover_lines(lon, lat, JSON.stringify(area), JSON.stringify(filter)),
      ) as TakeoverLine[],
    takeoverPlan: ([lon, lat], lines) =>
      JSON.parse(d().takeover_plan(lon, lat, JSON.stringify(lines))) as TakeoverPlan,
    takeoverChanges: (xml, tracks, taken) =>
      JSON.parse(
        wasm.RailDesigner.takeover_changes(xml, JSON.stringify(tracks), JSON.stringify(taken)),
      ) as OsmChange[],
    setStreetSetups: (s) => {
      const j = JSON.stringify(s);
      c.change(`setups\u0000${j}`, (e) => e.set_street_setups(j));
    },
    setValues: (v) => {
      const j = JSON.stringify(v);
      c.change(`values\u0000${j}`, (e) => e.set_values(j));
    },
    setSwitchChoice: (s) => {
      const j = JSON.stringify(s);
      c.change(`switches\u0000${j}`, (e) => e.set_switch_choice(j));
    },
    generateSignals: () => JSON.parse(d().generate_signals()),
    signalAnchor: ([lon, lat], maxM) => JSON.parse(d().signal_anchor(lon, lat, maxM)),
    reachable: (from, to) => JSON.parse(d().reachable(from, to)),
    networkCheck: (lines) => JSON.parse(d().network_check(JSON.stringify(lines))),
    exportAlignments: (format, project, fileName, stamp) =>
      d().export_alignments(format, project, fileName, stamp),
    readLandXml: (xml, origin) => JSON.parse(wasm.RailDesigner.read_landxml(xml, JSON.stringify(origin))),
    cornerMoves: (ask) => JSON.parse(d().corner_moves(JSON.stringify(ask))),
    publishLines: (lines, serviceId, options) =>
      JSON.parse(
        c.publishLines(JSON.stringify(lines), serviceId, options ? JSON.stringify(options) : undefined),
      ),
    dispose: () => c.engine.free(),
  };
  // Built with the project's design rules, as the editor's Checks are (Syria test, bug 49).
  const rules = projectRailRules();
  if (Object.keys(rules.values).length) engine.setValues!(rules.values);
  if (rules.switchChoice) engine.setSwitchChoice!(rules.switchChoice);
  if (typeof Worker !== "undefined")
    engine.publishLinesInWorker = async (lines, serviceId, options) =>
      JSON.parse(
        await c.publishLinesAway(
          JSON.stringify(lines),
          serviceId,
          options ? JSON.stringify(options) : undefined,
          (topology) =>
            publishInWorker(
              topology,
              JSON.stringify(lines),
              serviceId,
              options ? JSON.stringify(options) : "",
            ),
        ),
      );
  return engine;
}

/**
 * Purpose: plan and publish one day type's service lines in a Web Worker (railPublish.worker.ts), so the page
 * keeps painting and answering input while the planner runs.
 * Inputs: the topology, lines and options as JSON text ("" for the default options), the day type.
 * Output: the publication as JSON text; rejects with the engine's error.
 * Side effects: starts a worker and ends it when it has answered.
 */
function publishInWorkerOnce(
  topology: string,
  lines: string,
  serviceId: string,
  options: string,
  stops?: Set<() => void>,
): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    // On the server (shell/serverWorker.ts); in the page only in the static viewer.
    const worker = startEngine(
      "rail-publish",
      () => new Worker(new URL("./railPublish.worker.ts", import.meta.url), { type: "module" }),
    );
    // The engine that asked may be closed meanwhile (a cancelled calculation): the planner ends with it.
    const stop = () => {
      worker.terminate();
      reject(new CalculationCancelled("the rail planner was stopped"));
    };
    stops?.add(stop);
    worker.onmessage = (e: MessageEvent<{ out: string } | { error: string; msg?: EngineMsg }>) => {
      stops?.delete(stop);
      worker.terminate();
      if ("error" in e.data) reject(errorWithMsg(e.data.error, e.data.msg));
      else resolve(e.data.out);
    };
    worker.onerror = (e) => {
      stops?.delete(stop);
      worker.terminate();
      reject(new Error(e.message || "the rail planner stopped"));
    };
    worker.postMessage({ topology, lines, serviceId, options });
  });
}

/** Purpose: whether an error is the engine stopping on a fault of its own (a WebAssembly trap), not a finding. */
function isEngineFault(e: unknown): boolean {
  return e instanceof Error && /^unreachable|RuntimeError|unreachable executed/i.test(e.message);
}

/**
 * Purpose: plan and publish a day's service lines on a topology in a worker (see `publishInWorkerOnce`). When the
 * planner stops on a fault of its own, which said only "unreachable" (Syria test, bug 50), each line is planned
 * alone, and the first line that fails is planned leg by leg, so the error names the line and the leg.
 * Output: the publication as JSON text. Throws the planner's error, or one naming the line and leg at fault.
 * Side effects: starts a worker per plan; after a fault, one per line and per leg of the failing line.
 */
export async function publishInWorker(
  topology: string,
  lines: string,
  serviceId: string,
  options: string,
  stops?: Set<() => void>,
): Promise<string> {
  try {
    return await publishInWorkerOnce(topology, lines, serviceId, options, stops);
  } catch (e) {
    if (!isEngineFault(e)) throw e;
    const all = JSON.parse(lines) as EngineServiceLine[];
    const fails = async (ls: EngineServiceLine[]) => {
      try {
        await publishInWorkerOnce(topology, JSON.stringify(ls), serviceId, options, stops);
        return false;
      } catch (err) {
        return isEngineFault(err);
      }
    };
    const names = stationNames(topology);
    const name = (id: string) => names.get(id) ?? id;
    for (const line of all) {
      if (!(await fails([line]))) continue;
      for (let i = 0; i + 1 < line.stations.length; i++)
        if (await fails([{ ...line, stations: line.stations.slice(i, i + 2) }]))
          throw new Error(
            tNow("rail.publishFaultLeg", {
              line: line.name,
              from: name(line.stations[i]!),
              to: name(line.stations[i + 1]!),
            }),
            { cause: e },
          );
      throw new Error(tNow("rail.publishFaultLine", { line: line.name }), { cause: e });
    }
    throw new Error(tNow("rail.publishFault"), { cause: e });
  }
}

/** Purpose: station names by the planner's station ids (`st<id>`), from a topology's platform edges. */
function stationNames(topology: string): Map<string, string> {
  const out = new Map<string, string>();
  try {
    const t = JSON.parse(topology) as { platform_edges?: { station: number; station_name: string }[] };
    for (const e of t.platform_edges ?? []) out.set(`st${e.station}`, e.station_name);
  } catch {
    // Without names the ids are said.
  }
  return out;
}

/** A railway engine in a Web Worker, for building with terrain and planning a day's service (railAway.ts). */
export interface RailEngineAway {
  build(doc: unknown): Promise<RailView>;
  /** The stations and the tracks' lines of a quick build (no checks, layers or terrain): what pinned layers draw. */
  buildPins(doc: unknown): Promise<PinsView>;
  /** Some layers of a quick build (no checks or terrain), by name: what a backdrop draws. */
  buildLayers(doc: unknown, layers: readonly LayerName[]): Promise<Partial<RailView["layers"]>>;
  missingTerrainTiles(): Promise<[number, number][]>;
  terrainTilePoints(x: number, y: number): LonLat[];
  addTerrainTile(x: number, y: number, heights: (number | null)[]): void;
  /** Track topology of the last build, as JSON text (contracts/rail-topology.schema.json). */
  topology(): Promise<string>;
  /** Plans a day's service in a worker of its own, so several day types are planned at once. */
  publishLines(
    lines: EngineServiceLine[],
    serviceId: string,
    options?: PublishOptions,
  ): Promise<ServicePublication>;
  /** Ends the worker, if one was started. */
  dispose(): void;
}

/** Purpose: whether railways can be built away from the page here (not in tests or very old browsers). */
export const canBuildAway = () => typeof Worker !== "undefined";

/**
 * Purpose: an engine that builds and plans in a Web Worker (railBuild.worker.ts), so the page keeps painting
 * and answering input meanwhile (building and planning the Damascus network held the page for half a minute).
 * Its answers are kept as the page's own engine keeps them. The worker starts with the first call that has no
 * kept answer. Side effects: loads the WebAssembly module and the project's saved answers; may start a worker.
 */
export async function loadRailEngineAway(): Promise<RailEngineAway> {
  const [wasm] = await Promise.all([initWasm(), answersReady()]);
  let worker: WorkerLike | null = null;
  // Closed (`dispose`): a call still to come is refused, not answered by a new worker that was never told the
  // project's rules or the build, which let a cancelled calculation go on and finish (review of #1131).
  let closed = false;
  let next = 0;
  const waiting = new Map<number, { resolve: (out: string) => void; reject: (e: Error) => void }>();
  const fail = (e: Error) => {
    for (const w of waiting.values()) w.reject(e);
    waiting.clear();
  };
  const run = (call: AwayCall) =>
    timeEngine(
      "railBuild",
      call.method,
      new Promise<string>((resolve, reject) => {
        if (closed) return reject(new CalculationCancelled("the rail engine was closed"));
        if (!worker) {
          // On the server (shell/serverWorker.ts); in the page only in the static viewer.
          worker = startEngine(
            "rail-build",
            () => new Worker(new URL("./railBuild.worker.ts", import.meta.url), { type: "module" }),
          );
          worker.onmessage = (
            e: MessageEvent<{ id: number } & ({ out: string } | { error: string; msg?: EngineMsg })>,
          ) => {
            const w = waiting.get(e.data.id);
            if (!w) return;
            waiting.delete(e.data.id);
            if ("error" in e.data) w.reject(errorWithMsg(e.data.error, e.data.msg));
            else w.resolve(e.data.out);
          };
          // The engine stopped (the connection was lost, the server restarted, or it was idle too long): the next
          // call starts another, told the settings and the build again, instead of waiting for an answer that
          // never comes (B108).
          const stopped = worker;
          worker.onerror = (e) => {
            if (worker === stopped) worker = null;
            c.reset();
            fail(new Error(e.message || "the rail engine stopped"));
          };
        }
        const id = next++;
        waiting.set(id, { resolve, reject });
        worker.postMessage({ id, ...call });
      }),
    );
  const c = new CachedDesignerAway(run, ENGINE_VERSION);
  // Built with the project's design rules, as the editor's Checks are (Syria test, bug 49).
  const rules = projectRailRules();
  if (Object.keys(rules.values).length) {
    const j = JSON.stringify(rules.values);
    c.change(`values\u0000${j}`, { method: "set_values", args: [j] });
  }
  if (rules.switchChoice) {
    const j = JSON.stringify(rules.switchChoice);
    c.change(`switches\u0000${j}`, { method: "set_switch_choice", args: [j] });
  }
  /** Ends the planner workers under way. */
  const planners = new Set<() => void>();
  /** Plans under way: the same day asked for again meanwhile is the same plan. */
  const planning = new Map<string, Promise<ServicePublication>>();
  return {
    build: async (doc) => JSON.parse(await c.build(JSON.stringify(doc), 0)) as RailView,
    buildPins: async (doc) => JSON.parse(await c.buildPins(JSON.stringify(doc))) as PinsView,
    buildLayers: async (doc, layers) =>
      JSON.parse(await c.buildLayers(JSON.stringify(doc), JSON.stringify(layers))) as Partial<
        RailView["layers"]
      >,
    missingTerrainTiles: async () => JSON.parse(await c.missingTerrainTiles()) as [number, number][],
    terrainTilePoints: (x, y) => wasmTilePoints(x, y, (a, b) => wasm.RailDesigner.terrain_tile_points(a, b)),
    addTerrainTile: (x, y, heights) => c.addTerrainTile(x, y, JSON.stringify(heights)),
    topology: () => c.topology(),
    publishLines: (lines, serviceId, options) => {
      if (closed) return Promise.reject(new CalculationCancelled("the rail engine was closed"));
      const l = JSON.stringify(lines);
      const o = options ? JSON.stringify(options) : undefined;
      const key = `${serviceId}\u0000${o ?? ""}\u0000${l}`;
      let p = planning.get(key);
      if (!p) {
        p = c
          .publishLines(l, serviceId, o, (topology) =>
            publishInWorker(topology, l, serviceId, o ?? "", planners),
          )
          .then((out) => JSON.parse(out) as ServicePublication);
        planning.set(key, p);
        const forget = () => planning.delete(key);
        p.then(forget, forget);
      }
      return p;
    },
    dispose: () => {
      closed = true;
      for (const stop of [...planners]) stop();
      planners.clear();
      worker?.terminate();
      worker = null;
      fail(new CalculationCancelled("the rail engine was closed"));
    },
  };
}

/**
 * Purpose: fetch the overview of existing railways in a box (`[west, south, east, north]`) from the project's import,
 * as GeoJSON lines; empty when the project has no import there.
 */
export const fetchRailOverview = async (b: [number, number, number, number]): Promise<FeatureCollection> => {
  const res = await fetch(
    withProject(`/api/street-network/rail-overview?bbox=${b.map((v) => v.toFixed(4)).join(",")}`),
  );
  if (!res.ok) throw new Error(tNow("rail.osmUnavailable"));
  return (await res.json()) as FeatureCollection;
};

/**
 * Purpose: fetch every railway of the project's OpenStreetMap import as OSM XML, to take existing railways over;
 * without an import, read live for the project area or, for a project without an area yet, for the map view `view`.
 * Null when there is nothing to read them for (or in the static viewer).
 */
export const fetchRailArea = async (view?: [number, number, number, number]): Promise<string | null> => {
  const bbox = view ? `?bbox=${view.map((v) => v.toFixed(2)).join(",")}` : "";
  const res = await fetch(withProject(`/api/street-network/rail-area${bbox}`));
  if (res.status === 204 || res.status === 404) return null;
  if (!res.ok) throw new Error(tNow("rail.osmUnavailable"));
  return res.text();
};

/**
 * Purpose: fetch one railway tile from the API (existing OSM railways, cached server-side). Takes its turn with the
 * page's other map data and tries again when OpenStreetMap or the server is busy, as the street tiles do: asked all
 * at once, a screen of rail tiles outside the project's import went over the person's limit of map requests
 * waiting (429) and each busy answer failed its tile (Syria, 22 Dec: about a third of them, 59 refused and 98 failed).
 */
export const fetchRailTile: TileFetcher = async (x, y) => {
  const res = await fetchTileWithRetry(withProject(`/api/street-network/rail-tiles/14/${x}/${y}`));
  if (res.status === 401) throw new Error(tNow("rail.osmUnauthorised"));
  if (!res.ok)
    throw new Error(res.status === 400 ? tNow("rail.osmInvalidTile") : tNow("rail.osmUnavailable"));
  return res.text();
};

/** Builds under way in a worker, by document: the same railway asked for by several panels at once is one build. */
const viewsBuilding = new Map<string, Promise<RailView>>();

/**
 * Purpose: the railway as the engine builds it without terrain, for panels that only draw or read the built
 * stations and tracks. Built in a Web Worker where there is one, so a large railway does not hold the page
 * (Syria, 30 tracks: about a second each time a panel opened); a given `loadRail` (tests) builds in the page.
 * Side effects: loads the WebAssembly module; may start and end a worker.
 */
export async function buildRailView(
  doc: Network,
  loadRail: RailEngineLoader = loadRailEngine,
): Promise<RailView> {
  if (loadRail !== loadRailEngine || !canBuildAway()) {
    const e = await loadRail();
    try {
      return e.build(doc, null);
    } finally {
      e.dispose();
    }
  }
  const key = JSON.stringify(doc);
  let p = viewsBuilding.get(key);
  if (!p) {
    p = (async () => {
      const e = await loadRailEngineAway();
      try {
        return await e.build(doc);
      } finally {
        e.dispose();
      }
    })().finally(() => viewsBuilding.delete(key));
    viewsBuilding.set(key, p);
  }
  return p;
}

/** Light builds under way in a worker, by layers and document: several panels asking at once share one. */
const layersBuilding = new Map<string, Promise<Partial<RailView["layers"]>>>();

/**
 * Purpose: some layers of the railway as the engine builds its geometry, for a backdrop that only draws them: a
 * quick build away from the page that sends back only these layers. A whole build with its checks sent the whole
 * view (tens of MB for Syria) to the page, which held it for over a second, and the tracks showed 14 s after the
 * project opened (18 Dec). A given `loadRail` (tests) builds in the page.
 * Side effects: loads the WebAssembly module; may start and end a worker.
 */
export async function buildRailLayers(
  doc: Network,
  layers: readonly LayerName[],
  loadRail: RailEngineLoader = loadRailEngine,
): Promise<Partial<RailView["layers"]>> {
  if (loadRail !== loadRailEngine || !canBuildAway()) {
    const e = await loadRail();
    try {
      const v = e.build(doc, null);
      return Object.fromEntries(layers.filter((n) => v.layers[n]).map((n) => [n, v.layers[n]]));
    } finally {
      e.dispose();
    }
  }
  const key = `${JSON.stringify(layers)}\u0000${JSON.stringify(doc)}`;
  let p = layersBuilding.get(key);
  if (!p) {
    p = (async () => {
      const e = await loadRailEngineAway();
      try {
        return await e.buildLayers(doc, layers);
      } finally {
        e.dispose();
      }
    })().finally(() => layersBuilding.delete(key));
    layersBuilding.set(key, p);
  }
  return p;
}
