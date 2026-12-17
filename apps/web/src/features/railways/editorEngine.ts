/**
 * The railway editor's engine. It runs in a Web Worker (railEdit.worker.ts), so the page never waits for a
 * build: building a national network took seconds on every edit and minutes when the page opened, with the
 * page frozen meanwhile. Every call is answered later; calls are run in the order they were made.
 */
import { type EngineMsg, errorWithMsg } from "../../i18n/engine";
import { hashText } from "../../projects/inputKey";
import { answersReady, recallAnswer, rememberAnswer } from "../../projects/keptAnswers";
import type { StreetSetup } from "../street-setup/types";
import { publishToken, terrainToken } from "./designerCache";
import { type LayerPatch, RailLayers } from "./editorLayers";
import { ENGINE_VERSION, initWasm, loadRailEngine, publishInWorker } from "./engine";
import type { BuildAnswer, EditAnswer, EditCall } from "./railEdit.worker";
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
   * full build follows); a build that `must` run is always full. Its view says so (`quick`).
   */
  build(doc: Network, draft: number | null, must?: boolean, quick?: boolean): Promise<RailView | null>;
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
}

export type RailEditorEngineLoader = () => Promise<RailEditorEngine>;

/**
 * Purpose: the editor's engine in a Web Worker. Without workers (tests, very old browsers) it runs in the
 * page (`editorEngineInPage`).
 * Side effects: loads the WebAssembly module; starts a worker, ended by `dispose`.
 */
export const loadEditorEngine: RailEditorEngineLoader = async () => {
  if (typeof Worker === "undefined") return editorEngineInPage(await loadRailEngine());
  const [wasm] = await Promise.all([initWasm(), answersReady()]);
  const worker = new Worker(new URL("./railEdit.worker.ts", import.meta.url), { type: "module" });
  const layers = new RailLayers();
  let nextId = 0;
  const waiting = new Map<number, { resolve: (a: EditAnswer) => void; reject: (e: Error) => void }>();
  const fail = (e: Error) => {
    for (const w of waiting.values()) w.reject(e);
    waiting.clear();
  };
  worker.onmessage = (e: MessageEvent<EditAnswer>) => {
    const w = waiting.get(e.data.id);
    waiting.delete(e.data.id);
    w?.resolve(e.data);
  };
  worker.onerror = (e) => fail(new Error(e.message || "the rail engine stopped"));

  /** A build asked for while another is running: it starts when that one is done, unless a newer one comes. */
  let held: {
    doc: string;
    draft: number;
    quick: boolean;
    done: (v: Promise<RailView | null>) => void;
  } | null = null;
  /**
   * The last build sent, by what it was built from: the same drawing on the same inputs is not built twice in a
   * row. Compared as text, not by a fingerprint: hashing the whole drawing on every drag step cost the page time.
   */
  let sent: { what: string; view: Promise<RailView | null> } | null = null;
  /** Builds sent and not answered yet. */
  let building = 0;
  /** The page's layers follow the builds in their order. */
  let drawn: Promise<unknown> = Promise.resolve();
  /** Fingerprints as `CachedDesigner` makes them, so a publication is found by the build it was planned on. */
  let inputs = hashText(`engine\u0000${ENGINE_VERSION}`);
  let built = "";
  /** Railway tiles in the engine: without any there is nothing to snap to. */
  let railTiles = 0;

  const post = (call: EditCall) =>
    new Promise<EditAnswer>((resolve, reject) => {
      const id = nextId++;
      waiting.set(id, { resolve, reject });
      worker.postMessage({ id, ...call });
    });
  const buildText = (doc: string, draft: number, quick: boolean) =>
    `${inputs}\u0000build${quick ? "-quick" : ""}\u0000${draft}\u0000${doc}`;
  const sendBuild = (doc: string, draft: number, quick = false): Promise<RailView | null> => {
    const what = buildText(doc, draft, quick);
    building++;
    const answered = post({ method: "build", args: [doc, draft, quick] })
      .then((a) => {
        // The engine's last build from now on, also for what is asked before the page has drawn it. A quick
        // build is no build a publication is kept for.
        if (!("error" in a)) built = quick ? "" : hashText(what);
        return a;
      })
      .finally(() => {
        building--;
        // The build that waited for this one starts now.
        if (!building) sendHeld();
      });
    const view = Promise.all([answered, drawn]).then(async ([a]) => {
      if ("error" in a) throw errorWithMsg(a.error, a.msg as EngineMsg | undefined);
      const b = (a as { built: BuildAnswer }).built;
      await layers.apply(b.patches);
      return { ...(JSON.parse(b.rest) as RailView), layers: layers.all(), ...(quick ? { quick } : {}) };
    });
    drawn = view.catch(() => undefined);
    sent = { what, view };
    return view;
  };
  function sendHeld() {
    const h = held;
    held = null;
    if (h) h.done(sendBuild(h.doc, h.draft, h.quick));
  }
  /**
   * Any other call runs after the builds asked for before it. A question about what is under the pointer
   * (`pointer`) does not make a build that waits start: while something is dragged, each position asks one,
   * and only the latest position needs building.
   */
  const call = async (c: Exclude<EditCall, { method: "build" }>, pointer = false): Promise<string> => {
    if (!pointer) sendHeld();
    const a = await post(c);
    if ("error" in a) throw errorWithMsg(a.error, a.msg as EngineMsg | undefined);
    return (a as { out: string }).out;
  };
  /** A change of what the engine builds on: sent in order; a failure shows with the next build. */
  const change = (token: string, c: Exclude<EditCall, { method: "build" }>) => {
    inputs = hashText(`${inputs}\u0000${token}`);
    return call(c);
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
    build: (doc, draft, must, quickAsked) => {
      const d = JSON.stringify(doc);
      const quick = !must && !!quickAsked;
      // One click can ask for the same build twice (the drawing and what is shown of it change in turn). A quick
      // build of the drawing just built in full is that full build.
      if (
        !held &&
        sent &&
        (sent.what === buildText(d, draft ?? 0, quick) ||
          (quick && sent.what === buildText(d, draft ?? 0, false)))
      )
        return sent.view;
      if (must || !building) {
        sendHeld();
        return sendBuild(d, draft ?? 0, quick);
      }
      // Only the latest of the builds that wait is built.
      held?.done(Promise.resolve(null));
      return new Promise((done) => (held = { doc: d, draft: draft ?? 0, quick, done }));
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
    terrainTilePoints: (x, y) => JSON.parse(wasm.RailDesigner.terrain_tile_points(x, y)) as LonLat[],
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
      worker.terminate();
      held?.done(Promise.resolve(null));
      held = null;
      fail(new Error("the rail engine was closed"));
    },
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

/** The engine kept for this project, taken (null when there is none; one of another project is closed). */
export function takeKeptEngine(key: string): { engine: RailEditorEngine; tiles: LoadedTiles } | null {
  if (keptEngine?.key !== key) {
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
