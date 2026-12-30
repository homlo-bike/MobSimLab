import { createHash } from "node:crypto";
import { Worker } from "node:worker_threads";
import { CallerTurns, TurnAbortedError } from "../caller-turns";
import { LOAD_MODULE, threadModule } from "../thread-module";
import type { ClashFeature, ClashItem, ClashTiles } from "./building-clashes";

/**
 * "Buildings near infrastructure" worked out off the API's main thread (Syria test, 15 Dec 2026: a whole railway
 * of about 950 km reads up to MAX_TILES building tiles; parsing and checking them on the main thread held every
 * other request for a minute and more, and the page's tabs sent the same check five or six times at once).
 *
 * Each check runs in a worker thread of its own, which works out the building tiles to read and is then fed them one
 * by one as they are read. Only CLASH_TURNS checks run at once, each with at most THREAD_HEAP_MB of heap. Identical
 * checks (same project, items and distance) asked while one runs share it, and its answer is kept for a while, so
 * reloading the page or opening another tab does not work it out again. When every caller of a check has hung up,
 * it stops: no more tiles are read and its thread ends.
 */

/** The answer to one check. */
export interface ClashAnswer {
  type: "FeatureCollection";
  features: ClashFeature[];
  truncated: boolean;
}

/** Longest one check may take in its thread before it is stopped. */
const CHECK_TIMEOUT_MS = 5 * 60_000;
/** How long an answer is given again for the same check (the buildings under it seldom change). */
export const ANSWER_TTL_MS = 10 * 60_000;
/** Answers kept at most (a few railway versions of a few projects). */
const ANSWERS_KEPT = 16;

/** Heap one check's thread may use, MB: long lines near MAX_PIECES were checked within 256 MB. */
export const THREAD_HEAP_MB = 512;
/** Checks at once for the server and for each caller, and how many may wait. */
export const CLASH_TURNS = { atOnce: 2, perCaller: 1, waitingPerCaller: 8, waiting: 50 };

/** The check was stopped: every caller hung up, or it took too long. */
export class ClashStoppedError extends Error {}
/** The check needed more memory than its thread may use. */
export class ClashTooLargeError extends Error {}

/**
 * The thread: loads building-clashes, answers `{tiles}` (the tiles to read), checks each tile's buildings as they
 * come (`{tile}`, the tile's JSON), and answers `{done}` after `{end}`.
 */
const THREAD = `
const { parentPort, workerData } = require("node:worker_threads");
${LOAD_MODULE}
const fail = (e) => parentPort.postMessage({ error: e instanceof Error ? e.message : String(e) });
let check = null;
const waiting = [];
const handle = (m) => {
  try {
    if (m.tile !== undefined) check.add(JSON.parse(m.tile).buildings);
    else if (m.end) parentPort.postMessage({ done: check.result() });
  } catch (e) {
    fail(e);
  }
};
parentPort.on("message", (m) => (check ? handle(m) : waiting.push(m)));
load(workerData.module).then(
  (mod) => {
    check = mod.clashCollector(workerData.items, workerData.near);
    parentPort.postMessage({ tiles: check.tiles() });
    for (const m of waiting.splice(0)) handle(m);
  },
).catch(fail);
`;

/** One check in its thread, as the controller feeds it. */
export interface ClashThread {
  /** The building tiles to read, worked out in the thread. */
  tiles(): Promise<ClashTiles>;
  /** Why the thread ended before its answer (out of memory, too long, stopped); null while it works. */
  failure(): Error | null;
  /** Hands the thread one building tile's JSON `{buildings}`. */
  add(tileJson: string): void;
  /** The buildings that meet the items, once every tile was added. */
  finish(): Promise<{ type: "FeatureCollection"; features: ClashFeature[] }>;
  /** Ends the thread; a `tiles` or `finish` still waiting fails. */
  stop(): void;
}

/**
 * Purpose: start one check in a thread of its own.
 * Inputs: the items, the near distance in metres and the heap the thread may use. Output: the thread. Side effects:
 * the thread runs until `finish` answered, `stop`, or CHECK_TIMEOUT_MS; past its heap it fails with
 * ClashTooLargeError.
 */
export function startClashThread(
  items: readonly ClashItem[],
  near_m: number,
  heapMb = THREAD_HEAP_MB,
): ClashThread {
  const t = new Worker(THREAD, {
    eval: true,
    workerData: { module: threadModule(__dirname, "building-clashes"), items, near: near_m },
    resourceLimits: { maxOldGenerationSizeMb: heapMb },
  });
  // A check never keeps the process alive on its own.
  t.unref();
  let ended = false;
  let answer: ((v: { type: "FeatureCollection"; features: ClashFeature[] }) => void) | null = null;
  let refuse: ((e: Error) => void) | null = null;
  let giveTiles!: (v: ClashTiles) => void;
  let refuseTiles!: (e: Error) => void;
  const tiles = new Promise<ClashTiles>((resolve, reject) => {
    giveTiles = resolve;
    refuseTiles = reject;
  });
  // Nobody may be waiting for the tiles when the thread ends.
  tiles.catch(() => undefined);
  let failure: Error | null = null;
  const end = (e: Error | null) => {
    if (ended) return;
    ended = true;
    clearTimeout(timer);
    void t.terminate();
    failure = e ?? new ClashStoppedError("the building check was stopped");
    refuseTiles(failure);
    refuse?.(failure);
  };
  const timer = setTimeout(
    () => end(new ClashStoppedError("the building check took too long and was stopped")),
    CHECK_TIMEOUT_MS,
  );
  timer.unref();
  type Answer = {
    tiles?: ClashTiles;
    done?: { type: "FeatureCollection"; features: ClashFeature[] };
    error?: string;
  };
  t.on("message", (m: Answer) => {
    if (m.tiles) giveTiles(m.tiles);
    else if (m.done) {
      const ok = answer;
      answer = null;
      refuse = null;
      end(null);
      ok?.(m.done);
    } else end(new Error(m.error ?? "the building check failed"));
  });
  t.on("error", (e: NodeJS.ErrnoException) =>
    end(
      e.code === "ERR_WORKER_OUT_OF_MEMORY"
        ? new ClashTooLargeError("the building check needed too much memory")
        : e,
    ),
  );
  t.on("exit", () => end(new Error("the building check stopped")));
  return {
    tiles: () => tiles,
    failure: () => failure,
    add: (tileJson) => {
      if (!ended) t.postMessage({ tile: tileJson });
    },
    finish: () =>
      new Promise((resolve, reject) => {
        if (ended) return reject(failure ?? new ClashStoppedError("the building check was stopped"));
        answer = resolve;
        refuse = reject;
        t.postMessage({ end: true });
      }),
    stop: () => end(null),
  };
}

/** Purpose: the key of a check: the project and a hash of what is checked. */
export function clashKey(projectId: string | undefined, items: readonly ClashItem[], near_m: number): string {
  const h = createHash("sha256")
    .update(JSON.stringify([items, near_m]))
    .digest("base64url");
  return `${projectId ?? ""}:${h}`;
}

/** A check under way and how many callers wait for it. */
interface Running {
  answer: Promise<ClashAnswer>;
  stop: AbortController;
  callers: number;
}

/** The checks under way and the answers kept, by key (one per API process). */
export class ClashRuns {
  private readonly running = new Map<string, Running>();
  private readonly kept = new Map<string, { at: number; answer: ClashAnswer }>();
  private readonly turns = new CallerTurns(
    CLASH_TURNS,
    "Too many checks of the buildings near infrastructure are waiting. Try again in a few minutes.",
  );

  constructor(private readonly now: () => number = Date.now) {}

  /**
   * Purpose: the answer for a check: kept, joined while it runs, or worked out by `work`.
   * Inputs: the key (clashKey), the work (told by its signal when to stop), the caller's signal (aborted when
   * it hangs up), and who asks: `work` starts once that person has a turn (CLASH_TURNS). Output: the answer;
   * ClashStoppedError for a caller that hung up, HttpException 429 when too many checks wait.
   * Side effects: `work` is stopped once every caller waiting for it hung up; a good answer is kept ANSWER_TTL_MS.
   */
  get(
    key: string,
    work: (stop: AbortSignal) => Promise<ClashAnswer>,
    caller?: AbortSignal,
    who = "",
  ): Promise<ClashAnswer> {
    const hit = this.kept.get(key);
    if (hit && this.now() - hit.at < ANSWER_TTL_MS) return Promise.resolve(hit.answer);
    if (hit) this.kept.delete(key);
    let run = this.running.get(key);
    if (!run) {
      const stop = new AbortController();
      const answer = this.turns
        .run(who, () => work(stop.signal), stop.signal)
        .then(
          (a) => {
            if (this.running.get(key) === run) this.running.delete(key);
            this.keep(key, a);
            return a;
          },
          (e: unknown) => {
            if (this.running.get(key) === run) this.running.delete(key);
            if (e instanceof TurnAbortedError) throw new ClashStoppedError("the building check was stopped");
            throw e;
          },
        );
      // Callers that hung up do not wait for the answer: a failure must not go unhandled.
      answer.catch(() => undefined);
      run = { answer, stop, callers: 0 };
      this.running.set(key, run);
    }
    const r = run;
    r.callers++;
    if (!caller) return r.answer;
    return new Promise<ClashAnswer>((resolve, reject) => {
      const leave = () => {
        r.callers--;
        reject(new ClashStoppedError("the caller hung up"));
        if (r.callers > 0) return;
        // Nobody waits any more: stop reading tiles and end the thread.
        if (this.running.get(key) === r) this.running.delete(key);
        r.stop.abort();
      };
      if (caller.aborted) return leave();
      caller.addEventListener("abort", leave, { once: true });
      r.answer.then(
        (a) => {
          caller.removeEventListener("abort", leave);
          resolve(a);
        },
        (e: unknown) => {
          caller.removeEventListener("abort", leave);
          reject(e instanceof Error ? e : new Error(String(e)));
        },
      );
    });
  }

  /** Purpose: forget the answers kept for a project (its OpenStreetMap import changed). */
  forgetProject(projectId: string): void {
    for (const k of [...this.kept.keys()]) if (k.startsWith(`${projectId}:`)) this.kept.delete(k);
  }

  private keep(key: string, answer: ClashAnswer): void {
    this.kept.delete(key);
    this.kept.set(key, { at: this.now(), answer });
    while (this.kept.size > ANSWERS_KEPT) this.kept.delete(this.kept.keys().next().value as string);
  }
}
