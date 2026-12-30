import { hashText } from "../../projects/inputKey";
import {
  forgetAnswers,
  recallAnswer as recall,
  rememberAnswer as remember,
} from "../../projects/keptAnswers";

/**
 * The calls of the rail-design WebAssembly engine (`RailDesigner`) whose answers are kept, and those that
 * change what it builds. Answers are JSON text.
 */
export interface Designer {
  build(doc: string, draft: number): string;
  /** `build` with only the map layers of the checks (the engine's `build_checks`). */
  build_checks?(doc: string, draft: number): string;
  /** The geometry only, kept as the last build; where the tracks lie (the engine's `build_lines`). */
  build_lines?(doc: string): string;
  publish_lines(lines: string, serviceId: string): string;
  publish_lines_with(lines: string, serviceId: string, options: string): string;
  missing_terrain_tiles(): string;
  topology(): string;
}

/** Purpose: what a publication's kept answer is found by, besides the build it was planned on. */
export function publishToken(lines: string, serviceId: string, options?: string) {
  return `publish\u0000${serviceId}\u0000${options ?? ""}\u0000${lines}`;
}

/**
 * Purpose: a publication planned for day type `from` as one for day type `to`, when both days have the same lines
 * and options: the planner uses the day type only as the trips' service id (rail_plan journeys.rs), so only that
 * differs. Day types with the same service (the Syria test's four) are then planned once (publishing took 2.5 min).
 */
export function publicationForDay(out: string, from: string, to: string): string {
  if (from === to) return out;
  const p = JSON.parse(out) as { timetable?: { trips?: { service_id?: string }[] } };
  for (const t of p.timetable?.trips ?? []) if (t.service_id === from) t.service_id = to;
  return JSON.stringify(p);
}

/** At most this many plans are kept for other day types. */
const MAX_SHARED_PLANS = 8;
/** Plans under way or done on this page, by build, options and lines, whatever the day type. */
const plans = new Map<string, Promise<{ serviceId: string; out: string }>>();
/**
 * Plans made on this page's own engine (`CachedDesigner.publishLines`), by build, options and lines whatever the
 * day type: the day type planned and the kept answer's key. The answer itself stays with the kept answers.
 */
const syncPlans = new Map<string, { serviceId: string; key: string }>();

/**
 * Purpose: plan a day's lines once for every day type that has the same ones: a day type asked for while another
 * with the same build, lines and options is planned, or after it was, gets that plan with its own service id.
 * Inputs: the build's fingerprint ("" before a build: nothing is shared), the lines, day type and options, and
 * `plan`, which plans them. Output: the publication's JSON. Side effects: keeps the plans for the page.
 */
async function sharedPlan(
  built: string,
  lines: string,
  serviceId: string,
  options: string | undefined,
  plan: () => Promise<string>,
): Promise<string> {
  if (!built) return plan();
  const key = hashText(`${built}\u0000${publishToken(lines, "", options)}`);
  let p = plans.get(key);
  if (!p) {
    p = plan().then((out) => ({ serviceId, out }));
    plans.set(key, p);
    // The newest few: a plan is megabytes, and the kept answers hold them anyway.
    for (const k of plans.keys()) if (plans.size > MAX_SHARED_PLANS) plans.delete(k);
    // A plan that failed is tried again next time.
    p.catch(() => plans.delete(key));
  }
  const got = await p;
  return publicationForDay(got.out, got.serviceId, serviceId);
}

/** Purpose: what adding a terrain tile is known by in an engine's fingerprint (heights as JSON text). */
export function terrainToken(x: number, y: number, heights: string) {
  return `terrain\u0000${x}\u0000${y}\u0000${heights}`;
}

/**
 * Purpose: what adding a terrain tile given as numbers is known by in an engine's fingerprint: the fingerprint of
 * the numbers' bits, not of their JSON text, which took seconds to write and hash for the thousands of tiles of a
 * national railway on every server change (SYR-B10).
 */
export function terrainValuesToken(x: number, y: number, heights: Float64Array) {
  const w = new Uint32Array(heights.buffer, heights.byteOffset, heights.length * 2);
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < w.length; i++) {
    h1 = Math.imul(h1 ^ w[i]!, 0x01000193);
    h2 = Math.imul(h2 ^ w[i]!, 0x5bd1e995);
    h2 ^= h2 >>> 15;
  }
  const hex = (n: number) => (n >>> 0).toString(16).padStart(8, "0");
  return `terrain-values\u0000${x}\u0000${y}\u0000${heights.length}\u0000${hex(h1)}${hex(h2)}`;
}

/** Purpose: forget every kept answer (tests). */
export function forgetDesignerAnswers() {
  forgetAnswers();
  plans.clear();
  syncPlans.clear();
}

/**
 * Purpose: one engine's calls, answering a build, a publication or the missing terrain tiles from the answers
 * kept for the page when the engine got exactly the same inputs before. A build depends on the document and
 * on what the engine was given (tiles, settings) in order; a publication and the missing tiles depend on the
 * last build only (the engine's `publish_lines` and `missing_terrain_tiles` do not change it). Building and
 * publishing a large railway take seconds each, and the Schematic, the Tables and their parts each build and
 * publish the same railway (the Damascus network took 30–60 s to become usable).
 * A build answered from memory is not run until the engine is asked something it has no kept answer for:
 * then the skipped calls are run in their order first, so the engine is in the state it would have been in.
 * The answers are kept with the open project too (projects/keptAnswers.ts), so a page opened again reads them
 * back instead of building and publishing again; `version` names the engine, so another engine works them out
 * again.
 * Side effects: keeps answers in memory for the page and saves them with the open project.
 */
export class CachedDesigner<D extends Designer> {
  /** Fingerprint of the engine and the calls so far that change what a build gives (tiles, settings). */
  private inputs: string;
  /** Fingerprint of the last build ("" before the first). */
  private built = "";
  /** Calls skipped (builds answered from memory, and changes after them), in order. */
  private behind: (() => void)[] = [];

  constructor(
    readonly engine: D,
    version = "",
  ) {
    this.inputs = hashText(`engine\u0000${version}`);
  }

  /** Purpose: run the skipped calls, so the engine is where its callers think it is. */
  catchUp(): D {
    const calls = this.behind;
    this.behind = [];
    for (const c of calls) c();
    return this.engine;
  }

  /** Purpose: a call that changes what the engine builds (tiles, settings): run in order, remembered. */
  change(token: string, run: (d: D) => void) {
    this.inputs = hashText(`${this.inputs}\u0000${token}`);
    if (this.behind.length) this.behind.push(() => run(this.engine));
    else run(this.engine);
  }

  /**
   * Purpose: build, or answer from the kept answers. With `checksOnly`, the view has only the map layers of the
   * checks (the engine's `build_checks`), for a caller that draws no map; its answers are kept apart.
   */
  build(doc: string, draft: number, checksOnly = false): string {
    const lean = checksOnly && !!this.engine.build_checks;
    const run = (d: D) => (lean ? d.build_checks!(doc, draft) : d.build(doc, draft));
    const kind = lean ? "build-checks" : "build";
    const key = hashText(`${this.inputs}\u0000${kind}\u0000${draft}\u0000${doc}`);
    const v = recall(key);
    if (v !== undefined) {
      this.behind.push(() => run(this.engine));
      this.built = key;
      return v;
    }
    const out = run(this.catchUp());
    this.built = key;
    remember(key, out);
    return out;
  }

  /**
   * Purpose: build only the geometry (the engine's `build_lines`), always on the engine: it is quick, and what is
   * asked of it next (the missing terrain tiles) is answered for this build.
   */
  buildLines(doc: string): string {
    const out = this.catchUp().build_lines!(doc);
    this.built = hashText(`${this.inputs}\u0000build-lines\u0000${doc}`);
    return out;
  }

  /** Purpose: an answer that depends on the last build only. */
  private fromBuild(token: string, run: (d: D) => string): string {
    const key = hashText(`${this.built}\u0000${token}`);
    const v = this.built ? recall(key) : undefined;
    if (v !== undefined) return v;
    const out = run(this.catchUp());
    if (this.built) remember(key, out);
    return out;
  }

  publishLines(lines: string, serviceId: string, options?: string): string {
    // A day type with the same lines and options as one planned on this build gets that plan with its own
    // service id, as `sharedPlan` does for the page's worker: the server planned the Syria N1 weekday's
    // service again for Saturday, Sunday and the holiday, 25 s each (tools/sim-benchmark).
    const same = this.built ? hashText(`${this.built}\u0000${publishToken(lines, "", options)}`) : "";
    const planned = same ? syncPlans.get(same) : undefined;
    if (planned && planned.serviceId !== serviceId) {
      const v = recall(planned.key);
      if (v !== undefined) {
        const out = publicationForDay(v, planned.serviceId, serviceId);
        remember(hashText(`${this.built}\u0000${publishToken(lines, serviceId, options)}`), out);
        return out;
      }
    }
    const out = this.fromBuild(publishToken(lines, serviceId, options), (d) =>
      options === undefined
        ? d.publish_lines(lines, serviceId)
        : d.publish_lines_with(lines, serviceId, options),
    );
    if (same) {
      syncPlans.delete(same);
      syncPlans.set(same, {
        serviceId,
        key: hashText(`${this.built}\u0000${publishToken(lines, serviceId, options)}`),
      });
      for (const k of syncPlans.keys()) if (syncPlans.size > MAX_SHARED_PLANS) syncPlans.delete(k);
    }
    return out;
  }

  /**
   * Purpose: `publishLines` planned elsewhere (a Web Worker) on the last build's topology, so the page stays
   * responsive while it plans. The answer is kept as one from the engine is, for the same build and inputs.
   * Inputs: the lines, day type and options as for `publishLines`, and the planner, given the topology.
   */
  async publishLinesAway(
    lines: string,
    serviceId: string,
    options: string | undefined,
    plan: (topology: string) => Promise<string>,
  ): Promise<string> {
    const built = this.built;
    const key = hashText(`${built}\u0000${publishToken(lines, serviceId, options)}`);
    const v = built ? recall(key) : undefined;
    if (v !== undefined) return v;
    const out = await sharedPlan(built, lines, serviceId, options, () => plan(this.catchUp().topology()));
    if (built) remember(key, out);
    return out;
  }

  missingTerrainTiles(): string {
    return this.fromBuild("missing-terrain", (d) => d.missing_terrain_tiles());
  }
}

/** The engine calls a railway is built and planned with away from the page (railBuild.worker.ts). */
export type AwayCall =
  | { method: "build"; args: [doc: string, draft: number] }
  | { method: "build_pins"; args: [doc: string] }
  | { method: "build_layers"; args: [doc: string, layers: string] }
  | { method: "add_terrain_tile"; args: [x: number, y: number, heights: string] }
  | { method: "missing_terrain_tiles"; args: [] }
  | { method: "publish_lines"; args: [lines: string, serviceId: string] }
  | { method: "publish_lines_with"; args: [lines: string, serviceId: string, options: string] }
  | { method: "topology"; args: [] }
  | { method: "set_values"; args: [values: string] }
  | { method: "set_switch_choice"; args: [choice: string] };

/**
 * Purpose: {@link CachedDesigner} for an engine that runs elsewhere (a Web Worker), so building and planning a
 * large railway do not hold the page. The answers are kept and found by the same fingerprints, so either one
 * reads what the other worked out. Every call waits until the engine is asked something it has no kept answer
 * for; a railway whose answers are all kept never starts the engine.
 * Inputs: `run` sends a call to the engine and resolves with its answer (calls are answered in order);
 * `version` names the engine as for `CachedDesigner`.
 * Side effects: keeps answers in memory for the page and saves them with the open project.
 */
export class CachedDesignerAway {
  private inputs: string;
  private built = "";
  private behind: AwayCall[] = [];
  /** The skipped calls sent so far have all been answered when this resolves. */
  private caught: Promise<void> = Promise.resolve();
  /** The topology of a build, asked for once. */
  private topo: { built: string; value: Promise<string> } | null = null;
  /** Every setting and terrain tile sent, in order, and the last build: what a new engine is told again. */
  private history: AwayCall[] = [];
  private lastBuild: AwayCall | null = null;
  /** The engine makes light builds only (`light`). */
  private lightOnly = false;

  constructor(
    private readonly run: (call: AwayCall) => Promise<string>,
    version = "",
  ) {
    this.inputs = hashText(`engine\u0000${version}`);
  }

  /** Purpose: run the calls skipped so far, in order (also when several answers are asked for at once). */
  private catchUp(): Promise<void> {
    const calls = this.behind;
    this.behind = [];
    if (calls.length)
      this.caught = this.caught.then(async () => {
        for (const c of calls) await this.run(c);
      });
    return this.caught;
  }

  /** Purpose: a call that changes what the engine builds (settings): run in order, remembered. */
  change(token: string, call: AwayCall) {
    this.inputs = hashText(`${this.inputs}\u0000${token}`);
    this.behind.push(call);
    this.history.push(call);
  }

  /** Purpose: add a terrain tile (heights as JSON text); the next build has its gradients. */
  addTerrainTile(x: number, y: number, heights: string) {
    this.inputs = hashText(`${this.inputs}\u0000${terrainToken(x, y, heights)}`);
    const call: AwayCall = { method: "add_terrain_tile", args: [x, y, heights] };
    this.behind.push(call);
    this.history.push(call);
  }

  /**
   * Purpose: the engine was started again (the one before stopped: the connection to the server was lost, the
   * server restarted, or it was idle too long). The new one knows nothing yet: the settings, terrain tiles and
   * last build are sent again before the next call, instead of that call running on an empty engine (B108).
   */
  reset() {
    this.behind = [...this.history, ...(this.lastBuild ? [this.lastBuild] : [])];
    this.caught = Promise.resolve();
    this.topo = null;
  }

  async build(doc: string, draft: number): Promise<string> {
    this.wholeViews();
    const key = hashText(`${this.inputs}\u0000build\u0000${draft}\u0000${doc}`);
    const call: AwayCall = { method: "build", args: [doc, draft] };
    this.lastBuild = call;
    const v = recall(key);
    if (v !== undefined) {
      this.behind.push(call);
      this.built = key;
      return v;
    }
    await this.catchUp();
    const out = await this.run(call);
    this.built = key;
    remember(key, out);
    return out;
  }

  /**
   * Purpose: the stations and the tracks' lines of a quick build of the document, as JSON text (see `pinsOf` in
   * pinsView.ts): what the pinned layers draw. See `light`.
   */
  buildPins(doc: string): Promise<string> {
    return this.light(`pins\u0000${doc}`, { method: "build_pins", args: [doc] });
  }

  /**
   * Purpose: some layers of a quick build of the document (`layers`: their names as a JSON list), as JSON text
   * `{ name: FeatureCollection }` (see `layersOf` in pinsView.ts): what a backdrop draws. See `light`.
   */
  buildLayers(doc: string, layers: string): Promise<string> {
    return this.light(`layers\u0000${layers}\u0000${doc}`, { method: "build_layers", args: [doc, layers] });
  }

  /**
   * Purpose: a light build's answer (a part of a quick build), kept as other answers are, by its token. An engine
   * either makes light builds or builds whole views: nothing else is worked out on a light build, so an engine
   * that has made one refuses the other calls, and the other way round.
   */
  private light(token: string, call: AwayCall): Promise<string> {
    if (this.lastBuild)
      return Promise.reject(new Error("this rail engine builds whole views, not light builds"));
    this.lightOnly = true;
    const key = hashText(`${this.inputs}\u0000${token}`);
    const v = recall(key);
    if (v !== undefined) return Promise.resolve(v);
    const before = this.catchUp();
    const out = before.then(() => this.run(call));
    // In the engine's order of calls: whatever is asked after this waits for it. Its own failure does not stop
    // them; a failure of the calls before it (settings, tiles) still does.
    this.caught = before.then(() =>
      out.then(
        () => undefined,
        () => undefined,
      ),
    );
    // The caller hears of a failure of the calls before it through `out`; the kept chain is only awaited by a later
    // call, which may never come, so its failure is not left as an unhandled rejection (phone crash, 23 Dec 2026).
    this.caught.catch(() => undefined);
    return out.then((text) => {
      remember(key, text);
      return text;
    });
  }

  /** Purpose: refuse a call on a whole view on an engine that makes light builds (see `light`). */
  private wholeViews(): void {
    if (this.lightOnly) throw new Error("this rail engine makes light builds only");
  }

  private async fromBuild(token: string, call: AwayCall): Promise<string> {
    this.wholeViews();
    const built = this.built;
    const key = hashText(`${built}\u0000${token}`);
    const v = built ? recall(key) : undefined;
    if (v !== undefined) return v;
    await this.catchUp();
    const out = await this.run(call);
    if (built) remember(key, out);
    return out;
  }

  /** Purpose: the topology of the last build (asked of the engine once per build; not kept). */
  topology(): Promise<string> {
    try {
      this.wholeViews();
    } catch (e) {
      return Promise.reject(e as Error);
    }
    if (this.topo?.built !== this.built) {
      const value = this.catchUp().then(() => this.run({ method: "topology", args: [] }));
      this.topo = { built: this.built, value };
    }
    return this.topo.value;
  }

  /**
   * Purpose: plan and publish a day's service lines on the last build.
   * Inputs: the lines, day type and options as for `CachedDesigner.publishLines`; `plan`, when given, plans on
   * the build's topology elsewhere (a worker of its own, so several day types are planned at once).
   */
  async publishLines(
    lines: string,
    serviceId: string,
    options?: string,
    plan?: (topology: string) => Promise<string>,
  ): Promise<string> {
    const token = publishToken(lines, serviceId, options);
    if (!plan)
      return this.fromBuild(
        token,
        options === undefined
          ? { method: "publish_lines", args: [lines, serviceId] }
          : { method: "publish_lines_with", args: [lines, serviceId, options] },
      );
    const built = this.built;
    const key = hashText(`${built}\u0000${token}`);
    const v = built ? recall(key) : undefined;
    if (v !== undefined) return v;
    const out = await sharedPlan(built, lines, serviceId, options, async () => plan(await this.topology()));
    if (built) remember(key, out);
    return out;
  }

  missingTerrainTiles(): Promise<string> {
    return this.fromBuild("missing-terrain", { method: "missing_terrain_tiles", args: [] });
  }
}
