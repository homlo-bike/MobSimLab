/**
 * The railway editor's engine. It runs in a Web Worker (railEdit.worker.ts), so the page never waits for a
 * build: building a national network took seconds on every edit and minutes when the page opened, with the
 * page frozen meanwhile. Every call is answered later; calls are run in the order they were made.
 */
import { wasmTilePoints } from "./tilePoints";
import { type EngineMsg, errorWithMsg } from "../../i18n/engine";
import { hashText } from "../../projects/inputKey";
import { answersReady, recallAnswer, rememberAnswer } from "../../projects/keptAnswers";
import type { StreetSetup } from "../street-setup/types";
import { publishToken, terrainToken } from "./designerCache";
import { type LayerPatch, RailLayers } from "./editorLayers";
import { ENGINE_VERSION, initWasm, loadRailEngine, publishInWorker } from "./engine";
import { timeEngine } from "../../logging/timing";
import { RestState } from "./editorRest";
import { changedParts, partOf } from "./partBuild";
import {
  CHECK_LAYERS,
  type BuildAnswer,
  type BuildLayers,
  type EditAnswer,
  type EditCall,
} from "./railEdit.worker";
import {
  LAYER_NAMES,
  type AlignmentFormat,
  type EngineServiceLine,
  type ExistingSnap,
  type LonLat,
  type Network,
  type NetworkFinding,
  type PublishOptions,
  type RailEngine,
  type RailView,
  type ServicePublication,
  type SignalAt,
  type SwitchChoice,
  type TrackHit,
  type OsmChange,
  type TakenTrack,
  TakeoverFilter,
  TakeoverLine,
  TakeoverPlan,
} from "./types";

/** The engine of the railway editor: what `RailEngine` does, asked for and answered later. */
export interface RailEditorEngine {
  /** The map layers of the last build the page has seen, feature by feature (drawn by `drawRail`). */
  readonly layers: RailLayers;
  /**
   * Builds the drawing; `draft` is the id of a track still being drawn. Resolves with the view, or with null
   * when a newer build was asked for before this one started (while the cursor moves with a track being drawn,
   * only the latest position is built). `must` builds it in any case (before a timetable is planned on it).
   * `quick` builds the geometry only, without the checks (while something is dragged or a track is drawn: a
   * full build follows); a build that `must` run is always full. Its view says so (`quick`). `part` (with
   * `quick`, while a track is drawn or something is dragged) builds only the tracks and stations the edit moves
   * since the build before when it can (partBuild.ts); the rest of the view stays that of the build before.
   */
  build(
    doc: Network,
    draft: number | null,
    must?: boolean,
    quick?: boolean,
    part?: boolean,
  ): Promise<RailView | null>;
  nearestTrack(at: LonLat, maxM: number): Promise<TrackHit | null>;
  /** Chainage on a track nearest to a position (NaN when the track is unknown). */
  chainage(track: number, at: LonLat): Promise<number>;
  existingSnap(at: LonLat, maxM: number): Promise<ExistingSnap | null>;
  /** The existing railways held, as lines to take over as tracks (`RailEngine.takeoverLines`). */
  takeoverLines(
    origin: LonLat,
    area: readonly (readonly LonLat[])[],
    filter: TakeoverFilter,
  ): Promise<TakeoverLine[]>;
  /** The stations, switches and tracks a take-over of these lines makes (`RailEngine.takeoverPlan`). */
  takeoverPlan(origin: LonLat, lines: readonly TakeoverLine[]): Promise<TakeoverPlan>;
  /** What changed in OSM under taken-over tracks (`RailEngine.takeoverChanges`). */
  takeoverChanges(xml: string, tracks: readonly TakenTrack[], taken: readonly number[]): Promise<OsmChange[]>;
  signalAnchor(at: LonLat, maxM: number): Promise<SignalAt | null>;
  /** Whether trains can run from one station to another on the last build; rejects on errors. */
  reachable(
    from: number,
    to: number,
  ): Promise<{ ok: boolean; reason: string | null; reason_msg?: EngineMsg | null }>;
  /** The network check of a day's service lines on the last build, before planning; rejects on errors. */
  networkCheck(lines: EngineServiceLine[]): Promise<NetworkFinding[]>;
  /** Track topology of the last build (contracts/rail-topology.schema.json). */
  topology(): Promise<unknown>;
  /** Terrain tiles the last build needs and that are not loaded yet, as [x, y]. */
  missingTerrainTiles(): Promise<[number, number][]>;
  /** The last build's alignments as LandXML 1.2 or IFC 4.3 text (`RailEngine.exportAlignments`). */
  exportAlignments(
    format: AlignmentFormat,
    project: string,
    fileName: string,
    stamp: string,
  ): Promise<string>;
  /** Degrees to local metres around an origin (answered at once). */
  toLocal(origin: LonLat, at: LonLat): [number, number];
  /** The grid points of a terrain tile (answered at once). */
  terrainTilePoints(x: number, y: number): LonLat[];
  /** Adds one OSM XML street tile; rejects when it cannot be read. */
  addStreetTile(xml: string): Promise<void>;
  /** Adds one OSM XML railway tile; rejects when it cannot be read. */
  addRailTile(xml: string): Promise<void>;
  clearStreets(): void;
  clearRails(): void;
  addTerrainTile(x: number, y: number, heights: (number | null)[]): void;
  setStreetSetups(setups: readonly StreetSetup[]): void;
  setValues(values: Record<string, number | string>): void;
  setSwitchChoice(choice: SwitchChoice): void;
  /** Plans a day's service lines on the last build, in a worker of its own where there are workers. */
  publishLines(
    lines: EngineServiceLine[],
    serviceId: string,
    options?: PublishOptions,
  ): Promise<ServicePublication>;
  dispose(): void;
  /** Whether the engine stopped (the server's engine ended with the connection): its calls fail at once. */
  stopped?(): boolean;
}

export type RailEditorEngineLoader = () => Promise<RailEditorEngine>;

/** Numbers of the calls to the workers, unique across the editor's two workers. */
let nextCallId = 0;

/**
 * Calls the editor's geometry worker answers: what is under the pointer, on the geometry of the last edit. The snap
 * to an existing railway too: in the checks worker it waited behind the whole network's checks, seconds per pointer
 * move on a national drawing (Syria, SYR-2).
 */
const GEOMETRY_CALLS: ReadonlySet<EditCall["method"]> = new Set([
  "nearest_track",
  "chainage",
  "signal_anchor",
  "existing_snap",
]);

/**
 * Settings both workers build on: the streets bend tram curves at corners, the rest shape every build. The existing
 * railways are held by both, so the geometry worker answers the snap to them.
 */
const SHARED_CALLS: ReadonlySet<EditCall["method"]> = new Set([
  "add_street_tile",
  "clear_streets",
  "add_rail_tile",
  "clear_rails",
  "set_street_setups",
  "set_values",
  "set_switch_choice",
  "add_terrain_tile",
]);

/** A build waiting for the one running in its worker. */
interface Held {
  what: string;
  doc: string;
  draft: number;
  quick: boolean;
  /** The drawing, for a build of only the part an edit moves (`part`). */
  net: Network;
  part: boolean;
  view: Promise<RailView | null>;
  done: (v: Promise<RailView | null>) => void;
}

/** One of the editor's workers, with the build it holds back and the last one it was sent. */
interface Lane {
  worker: Worker;
  /** Which layers its builds send (railEdit.worker.ts `BuildLayers`). */
  layers: BuildLayers;
  held: Held | null;
  /**
   * The last build sent, by what it was built from: the same drawing on the same inputs is not built twice in a
   * row. Compared as text, not by a fingerprint: hashing the whole drawing on every drag step cost the page time.
   */
  sent: { what: string; view: Promise<RailView | null> } | null;
  /** Builds sent and not answered yet. */
  building: number;
  /** The page's layers follow the worker's builds in their order. */
  drawn: Promise<unknown>;
  /** The view without its layers of the build before, whose unchanged pieces are not parsed again (editorRest.ts). */
  rest: RestState;
  /** The drawing of the last build sent, whole or in part, and on what inputs: a part build is of what changed since. */
  shape: { net: Network; inputs: string } | null;
  /** The view without its layers of the last whole build, which a part build keeps. */
  lastRest: Record<string, unknown> | null;
  /**
   * Counts the times the page could not apply an answer and started this worker's layers and view anew: an
   * answer to a build sent before then is not applied (see `startAnew`).
   */
  epoch: number;
}

/**
 * Purpose: the editor's engine in two Web Workers. One builds the geometry of each edit (a quick build) and
 * answers what is under the pointer; the other builds in full, for the checks, signals and level crossings and
 * every question about the whole network. A click, and the map following an edit, never wait for the checks of
 * the edit before (Homlo: placing a turnout or crossover was slow on a large drawing). Each worker sends the
 * layers only it makes, so the page's layers stay one set. Without workers (tests, very old browsers) it runs
 * in the page (`editorEngineInPage`).
 * Side effects: loads the WebAssembly module; starts two workers, ended by `dispose`.
 */
export const loadEditorEngine: RailEditorEngineLoader = async () => {
  if (typeof Worker === "undefined") return editorEngineInPage(await loadRailEngine());
  const [wasm] = await Promise.all([initWasm(), answersReady()]);
  const layers = new RailLayers();
  const waiting = new Map<number, { resolve: (a: EditAnswer) => void; reject: (e: Error) => void }>();
  // Once an engine stopped (the connection to the server was lost, the server restarted, it was idle too long),
  // later calls fail at once: posted to an engine that is gone, they waited for an answer that never comes.
  let stopped: Error | null = null;
  const fail = (e: Error) => {
    stopped ??= e;
    for (const w of waiting.values()) w.reject(e);
    waiting.clear();
  };
  const start = (kind: BuildLayers): Lane => {
    const worker = new Worker(new URL("./railEdit.worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = (e: MessageEvent<EditAnswer>) => {
      const w = waiting.get(e.data.id);
      if (!w) return;
      waiting.delete(e.data.id);
      w.resolve(e.data);
    };
    worker.onerror = (e) => fail(new Error(e.message || "the rail engine stopped"));
    return {
      worker,
      layers: kind,
      held: null,
      sent: null,
      building: 0,
      drawn: Promise.resolve(),
      rest: new RestState(),
      shape: null,
      lastRest: null,
      epoch: 0,
    };
  };
  const geometry = start("geometry");
  const checks = start("checks");

  /** Fingerprints as `CachedDesigner` makes them, so a publication is found by the build it was planned on. */
  let inputs = hashText(`engine\u0000${ENGINE_VERSION}`);
  let built = "";
  /** Railway tiles in the engine: without any there is nothing to snap to. */
  let railTiles = 0;

  const post = (lane: Lane, call: EditCall) =>
    timeEngine(
      `railEditor.${lane.layers}`,
      call.method,
      new Promise<EditAnswer>((resolve, reject) => {
        if (stopped) return reject(stopped);
        const id = nextCallId++;
        waiting.set(id, { resolve, reject });
        lane.worker.postMessage({ id, ...call });
      }),
    );
  const buildText = (doc: string, draft: number, quick: boolean, part = false) =>
    `${inputs}\u0000build${quick ? "-quick" : ""}${part ? "-part" : ""}\u0000${draft}\u0000${doc}`;
  /** Purpose: a quick build of only the part of the drawing an edit moved since the build before, if it can be. */
  /**
   * Purpose: after a build that failed, the next build is whole: what the worker drew of it is not known. Set
   * before a build held behind it is sent.
   */
  const failedWhole = (lane: Lane) => (a: EditAnswer) => {
    if ("error" in a) lane.shape = null;
    return a;
  };
  /**
   * Purpose: after the page could not apply an answer, start this worker's part anew. The engine answers each
   * build with what changed since the answer before (`RailDesigner.build_patch`), so later answers would be
   * applied on the wrong base and the map stay wrong until a reload. The engine forgets what it sent, the page
   * drops the worker's layers and view, and answers to builds sent before are not applied: the next build comes
   * whole.
   */
  const startAnew = async (lane: Lane) => {
    lane.epoch++;
    lane.rest = new RestState();
    lane.lastRest = null;
    lane.shape = null;
    lane.sent = null;
    quiet(post(lane, { method: "forget_sent", args: [lane.layers] }));
    const own = (name: string) =>
      lane.layers === "all" || (lane.layers === "checks") === CHECK_LAYERS.has(name);
    await layers.apply(
      LAYER_NAMES.filter(own).map((layer) => ({ layer, reset: true, remove: [], ids: [], add: [] })),
    );
  };
  /** Purpose: apply an answer, starting the worker's part anew when it cannot be applied (`startAnew`). */
  const applied = async <T>(lane: Lane, apply: () => Promise<T>): Promise<T> => {
    try {
      return await apply();
    } catch (err) {
      await startAnew(lane);
      throw err;
    }
  };
  const sendPart = (
    lane: Lane,
    net: Network,
    draft: number,
    what: string,
  ): Promise<RailView | null> | null => {
    // Streets, terrain or settings changed since: they may move anything, so the whole network is built.
    const changed =
      lane.shape && lane.lastRest && lane.shape.inputs === inputs ? changedParts(lane.shape.net, net) : null;
    const part = changed && (changed.tracks.length || changed.stations.length) ? partOf(net, changed) : null;
    if (!part) return null;
    lane.shape = { net, inputs };
    lane.building++;
    const answered = post(lane, {
      method: "build_part",
      args: [JSON.stringify(part.doc), draft, part.refs, lane.layers],
    })
      .then(failedWhole(lane))
      .finally(() => {
        lane.building--;
        if (!lane.building) sendHeld(lane);
      });
    const epoch = lane.epoch;
    const view = Promise.all([answered, lane.drawn]).then(async ([a]) => {
      if ("error" in a) throw errorWithMsg(a.error, a.msg as EngineMsg | undefined);
      // Sent before the worker's part was started anew: answered on what the page no longer has.
      if (lane.epoch !== epoch) return null;
      await applied(lane, () => layers.apply((a as { part: LayerPatch[] }).part));
      // The rest of the view is that of the last whole build, also of one answered after this part was sent.
      return { ...(lane.lastRest as unknown as RailView), layers: layers.all(), quick: true };
    });
    lane.drawn = view.catch(() => undefined);
    lane.sent = { what, view };
    return view;
  };
  const sendBuild = (
    lane: Lane,
    doc: string,
    draft: number,
    quick: boolean,
    net?: Network,
    part = false,
  ): Promise<RailView | null> => {
    const what = buildText(doc, draft, quick, part);
    const inPart = part && quick && net ? sendPart(lane, net, draft, what) : null;
    if (inPart) return inPart;
    lane.shape = net ? { net, inputs } : null;
    lane.building++;
    const answered = post(lane, { method: "build", args: [doc, draft, quick, lane.layers] })
      .then((a) => {
        // The engine's last full build from now on, also for what is asked before the page has drawn it. A
        // quick build is no build a publication is kept for.
        if (!("error" in a) && !quick) built = hashText(what);
        return failedWhole(lane)(a);
      })
      .finally(() => {
        lane.building--;
        // The build that waited for this one starts now.
        if (!lane.building) sendHeld(lane);
      });
    const epoch = lane.epoch;
    const view = Promise.all([answered, lane.drawn]).then(async ([a]) => {
      if ("error" in a) throw errorWithMsg(a.error, a.msg as EngineMsg | undefined);
      // Sent before the worker's part was started anew: answered on what the page no longer has.
      if (lane.epoch !== epoch) return null;
      const b = (a as { built: BuildAnswer }).built;
      const restOut = await applied(lane, async () => {
        await layers.apply(b.patches);
        return lane.rest.apply(b.rest);
      });
      lane.lastRest = restOut;
      const rest = restOut as unknown as RailView;
      return { ...rest, layers: layers.all(), ...(quick ? { quick } : {}) };
    });
    lane.drawn = view.catch(() => undefined);
    lane.sent = { what, view };
    return view;
  };
  function sendHeld(lane: Lane) {
    const h = lane.held;
    lane.held = null;
    if (h) h.done(sendBuild(lane, h.doc, h.draft, h.quick, h.net, h.part));
  }
  /** Purpose: a build in one worker: at once when it is idle or the build must run, else held as the latest. */
  const buildIn = (
    lane: Lane,
    doc: string,
    draft: number,
    quick: boolean,
    must: boolean,
    net?: Network,
    part = false,
  ) => {
    const what = buildText(doc, draft, quick, part);
    // One click can ask for the same build twice (the drawing and what is shown of it change in turn).
    if (lane.held?.what === what) return lane.held.view;
    if (!lane.held && lane.sent?.what === what) return lane.sent.view;
    if (must || !lane.building) {
      sendHeld(lane);
      return sendBuild(lane, doc, draft, quick, net, part);
    }
    // Only the latest of the builds that wait is built.
    lane.held?.done(Promise.resolve(null));
    let done: Held["done"] = () => undefined;
    const view = new Promise<RailView | null>((r) => (done = r));
    lane.held = { what, doc, draft, quick, net: net!, part, view, done };
    return view;
  };
  /**
   * Any other call runs after the builds asked for before it in its worker. A question about what is under the
   * pointer (`pointer`) does not make a build that waits start: while something is dragged, each position asks
   * one, and only the latest position needs building.
   */
  const call = async (c: Exclude<EditCall, { method: "build" }>, pointer = false): Promise<string> => {
    const lane = GEOMETRY_CALLS.has(c.method) ? geometry : checks;
    if (!pointer) sendHeld(lane);
    const a = await post(lane, c);
    if ("error" in a) throw errorWithMsg(a.error, a.msg as EngineMsg | undefined);
    return (a as { out: string }).out;
  };
  /** A change of what the engine builds on: sent in order, to both workers where both build on it. */
  const change = async (token: string, c: Exclude<EditCall, { method: "build" }>) => {
    inputs = hashText(`${inputs}\u0000${token}`);
    const lanes = SHARED_CALLS.has(c.method) ? [geometry, checks] : [checks];
    const answers = await Promise.all(lanes.map((lane) => post(lane, c)));
    for (const a of answers) if ("error" in a) throw errorWithMsg(a.error, a.msg as EngineMsg | undefined);
    return "";
  };
  const quiet = (p: Promise<unknown>) => void p.catch(() => undefined);
  /**
   * What was set last, by kind: the same settings set again change nothing, so an editor that takes this engine
   * over from one just closed builds nothing again.
   */
  const lastSet = new Map<string, string>();
  const setOnce = (
    kind: "setups" | "values" | "switches",
    method: "set_street_setups" | "set_values" | "set_switch_choice",
    j: string,
  ) => {
    if (lastSet.get(kind) === j) return;
    lastSet.set(kind, j);
    quiet(change(`${kind}\u0000${j}`, { method, args: [j] }));
  };
  const planning = new Set<() => void>();

  return {
    layers,
    build: async (doc, draft, must, quickAsked, part) => {
      const d = JSON.stringify(doc);
      const quick = !must && !!quickAsked;
      // The geometry of every build comes from the geometry worker; a full build adds the checks.
      const shape = buildIn(geometry, d, draft ?? 0, true, !!must, doc, quick && !!part);
      if (quick) return shape;
      const [, full] = await Promise.all([shape, buildIn(checks, d, draft ?? 0, false, !!must)]);
      return full && { ...full, layers: layers.all() };
    },
    nearestTrack: async ([lon, lat], maxM) =>
      JSON.parse(await call({ method: "nearest_track", args: [lon, lat, maxM] }, true)) as TrackHit | null,
    chainage: async (track, [lon, lat]) =>
      (JSON.parse(await call({ method: "chainage", args: [track, lon, lat] }, true)) as number | null) ?? NaN,
    existingSnap: async ([lon, lat], maxM) =>
      railTiles
        ? (JSON.parse(
            await call({ method: "existing_snap", args: [lon, lat, maxM] }, true),
          ) as ExistingSnap | null)
        : null,
    takeoverLines: async ([lon, lat], area, filter) =>
      JSON.parse(
        await call(
          { method: "takeover_lines", args: [lon, lat, JSON.stringify(area), JSON.stringify(filter)] },
          true,
        ),
      ) as TakeoverLine[],
    takeoverPlan: async ([lon, lat], lines) =>
      JSON.parse(
        await call({ method: "takeover_plan", args: [lon, lat, JSON.stringify(lines)] }, true),
      ) as TakeoverPlan,
    takeoverChanges: async (xml, tracks, taken) =>
      JSON.parse(
        await call({
          method: "takeover_changes",
          args: [xml, JSON.stringify(tracks), JSON.stringify(taken)],
        }),
      ) as OsmChange[],
    signalAnchor: async ([lon, lat], maxM) =>
      JSON.parse(await call({ method: "signal_anchor", args: [lon, lat, maxM] }, true)) as SignalAt | null,
    reachable: async (from, to) => JSON.parse(await call({ method: "reachable", args: [from, to] })),
    networkCheck: async (lines) =>
      JSON.parse(await call({ method: "network_check", args: [JSON.stringify(lines)] })) as NetworkFinding[],
    topology: async () => JSON.parse(await call({ method: "topology", args: [] })) as unknown,
    missingTerrainTiles: async () =>
      JSON.parse(await call({ method: "missing_terrain_tiles", args: [] })) as [number, number][],
    exportAlignments: (format, project, fileName, stamp) =>
      call({ method: "export_alignments", args: [format, project, fileName, stamp] }),
    toLocal: ([olon, olat], [lon, lat]) => {
      const v = wasm.RailDesigner.to_local(olon, olat, lon, lat);
      return [v[0]!, v[1]!];
    },
    terrainTilePoints: (x, y) => wasmTilePoints(x, y, (a, b) => wasm.RailDesigner.terrain_tile_points(a, b)),
    addStreetTile: async (xml) => {
      await change(`street\u0000${hashText(xml)}`, { method: "add_street_tile", args: [xml] });
    },
    addRailTile: async (xml) => {
      railTiles++;
      await change(`rail\u0000${hashText(xml)}`, { method: "add_rail_tile", args: [xml] });
    },
    clearStreets: () => quiet(change("clear-streets", { method: "clear_streets", args: [] })),
    clearRails: () => {
      railTiles = 0;
      quiet(change("clear-rails", { method: "clear_rails", args: [] }));
    },
    addTerrainTile: (x, y, heights) => {
      const h = JSON.stringify(heights);
      quiet(change(terrainToken(x, y, h), { method: "add_terrain_tile", args: [x, y, h] }));
    },
    setStreetSetups: (s) => setOnce("setups", "set_street_setups", JSON.stringify(s)),
    setValues: (v) => setOnce("values", "set_values", JSON.stringify(v)),
    setSwitchChoice: (s) => setOnce("switches", "set_switch_choice", JSON.stringify(s)),
    publishLines: async (lines, serviceId, options) => {
      const l = JSON.stringify(lines);
      const o = options ? JSON.stringify(options) : undefined;
      // The topology is of the last build asked for: the publication is kept for that build.
      const topology = await call({ method: "topology", args: [] });
      const key = built ? hashText(`${built}\u0000${publishToken(l, serviceId, o)}`) : null;
      const kept = key === null ? undefined : recallAnswer(key);
      if (kept !== undefined) return JSON.parse(kept) as ServicePublication;
      const out = await publishInWorker(topology, l, serviceId, o ?? "", planning);
      if (key !== null) rememberAnswer(key, out);
      return JSON.parse(out) as ServicePublication;
    },
    dispose: () => {
      for (const stop of [...planning]) stop();
      planning.clear();
      for (const lane of [geometry, checks]) {
        lane.worker.terminate();
        lane.held?.done(Promise.resolve(null));
        lane.held = null;
      }
      fail(new Error("the rail engine was closed"));
    },
    stopped: () => stopped !== null,
  };
};

/**
 * Purpose: an engine that runs in the page as the editor's engine (tests, and browsers without workers): the
 * same calls, each answered once the page's current work is done.
 * Input: the engine; it is closed with the editor's.
 */
/** The tiles in an engine, and whether existing railways were loaded with them. */
export interface LoadedTiles {
  keys: Set<string>;
  rails: boolean | null;
}

/** How long the engine of a closed editor is kept for the next editor of the same drawing. */
const KEEP_ENGINE_MS = 60_000;
let keptEngine: {
  key: string;
  engine: RailEditorEngine;
  tiles: LoadedTiles;
  timer: ReturnType<typeof setTimeout>;
} | null = null;

function dropKeptEngine() {
  if (!keptEngine) return;
  clearTimeout(keptEngine.timer);
  keptEngine.engine.dispose();
  keptEngine = null;
}

/**
 * Purpose: keep the engine of an editor that closes, with the tiles loaded into it, for the editor that opens
 * next on the same project. Choosing a scenario, undo and redo open the editor again; a new engine loaded the
 * streets, railways and terrain again and built the drawing several times over (Homlo: switching scenarios was
 * too slow). An engine kept before is closed; this one is closed after a minute unless taken.
 */
export function keepEngine(key: string, engine: RailEditorEngine, tiles: LoadedTiles) {
  dropKeptEngine();
  keptEngine = { key, engine, tiles, timer: setTimeout(dropKeptEngine, KEEP_ENGINE_MS) };
}

/**
 * The engine kept for this project, taken (null when there is none or it stopped; one of another project, or one
 * that stopped, is closed).
 */
export function takeKeptEngine(key: string): { engine: RailEditorEngine; tiles: LoadedTiles } | null {
  // An engine that stopped while kept (the connection to the server was lost) answers nothing: a new one loads.
  if (keptEngine?.key !== key || keptEngine.engine.stopped?.()) {
    dropKeptEngine();
    return null;
  }
  clearTimeout(keptEngine.timer);
  const { engine, tiles } = keptEngine;
  keptEngine = null;
  return { engine, tiles };
}

export function editorEngineInPage(e: RailEngine): RailEditorEngine {
  const layers = new RailLayers();
  let nextId = 1;
  const soon = async <T>(f: () => T): Promise<T> => f();
  return {
    layers,
    build: async (doc, draft) => {
      const view = e.build(doc, draft);
      // Every feature anew: comparing them is the worker's work, for drawings too large to build here.
      const patches: LayerPatch[] = LAYER_NAMES.map((layer) => {
        const add = view.layers[layer]?.features ?? [];
        return { layer, reset: true, remove: [], ids: add.map(() => nextId++), add };
      });
      await layers.apply(patches);
      return { ...view, layers: layers.all() };
    },
    nearestTrack: (at, maxM) => soon(() => e.nearestTrack(at, maxM)),
    chainage: (track, at) => soon(() => e.chainage(track, at)),
    existingSnap: (at, maxM) => soon(() => e.existingSnap(at, maxM)),
    takeoverLines: (origin, area, filter) => soon(() => e.takeoverLines?.(origin, area, filter) ?? []),
    takeoverPlan: (origin, lines) =>
      soon(
        () =>
          e.takeoverPlan?.(origin, lines) ?? {
            tracks: [],
            stations: [],
            switches: [],
            slips: [],
            stations_left_out: [],
          },
      ),
    takeoverChanges: (xml, tracks, taken) => soon(() => e.takeoverChanges?.(xml, tracks, taken) ?? []),
    signalAnchor: (at, maxM) => soon(() => e.signalAnchor(at, maxM)),
    reachable: (from, to) => soon(() => e.reachable(from, to)),
    networkCheck: (lines) => soon(() => e.networkCheck?.(lines) ?? []),
    topology: () => soon(() => e.topology()),
    missingTerrainTiles: () => soon(() => e.missingTerrainTiles?.() ?? []),
    exportAlignments: (format, project, fileName, stamp) =>
      soon(() => {
        if (!e.exportAlignments) throw new Error("this engine cannot export alignments");
        return e.exportAlignments(format, project, fileName, stamp);
      }),
    toLocal: (origin, at) => e.toLocal(origin, at),
    terrainTilePoints: (x, y) => e.terrainTilePoints?.(x, y) ?? [],
    addStreetTile: (xml) => soon(() => void e.addStreetTile(xml)),
    addRailTile: (xml) => soon(() => void e.addRailTile(xml)),
    clearStreets: () => e.clearStreets(),
    clearRails: () => e.clearRails(),
    addTerrainTile: (x, y, heights) => e.addTerrainTile?.(x, y, heights),
    setStreetSetups: (s) => e.setStreetSetups(s),
    setValues: (v) => e.setValues?.(v),
    setSwitchChoice: (s) => e.setSwitchChoice?.(s),
    publishLines: (lines, serviceId, options) =>
      e.publishLinesInWorker
        ? e.publishLinesInWorker(lines, serviceId, options)
        : soon(() => e.publishLines(lines, serviceId, options)),
    dispose: () => e.dispose(),
  };
}
