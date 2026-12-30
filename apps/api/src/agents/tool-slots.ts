import { AsyncLocalStorage } from "node:async_hooks";

/**
 * How many agent tool calls the API runs at once in the main line (every tool but the quick reads), for every agent together. Each call may read
 * the database many times and build a railway on the API's own thread, so a few agents at work could take every
 * database connection and the API's time, and the pages people have open waited behind them (Webtop, 18 Dec: one
 * join_rail_track_ends call ran 195 s with 517 queries, and the page did not load). Calls above the limit wait.
 */
export const AGENT_TOOL_SLOTS = 2;

/**
 * How many quick reads (QUICK_READS) run at once, in a line of their own: a quick read no longer waits behind
 * another agent's build (Webtop, 23 Dec: with eight agents, get_project took 2.9 s on average and up to minutes).
 */
export const AGENT_READ_SLOTS = 3;

/**
 * Read-only tools that only read a few database rows: they take the quick line. Read-only is not enough: exports,
 * analyses, maps and anything that runs the project runs bundle can take as long as a build, so they stay in the
 * main line and its two slots. A name here must be a read-only tool (test/tool-slots.test.ts checks).
 */
export const QUICK_READS: ReadonlySet<string> = new Set([
  "get_project",
  "get_project_area",
  "get_map_data_status",
  "get_run_status",
  "get_scenario",
  "get_assumptions",
  "get_value_history",
  "list_comments",
  "list_new_comments",
  "list_plugin_calculations",
  "list_population_layers",
  "list_project_plugins",
  "list_projects",
  "list_run_files",
  "list_runs",
  "list_scenarios",
  "read_project_data",
  "read_story",
  "read_other_project_layers",
]);

/**
 * Most calls one agent connection may have waiting in a line. An agent that times out and calls again had every
 * call it gave up on still run before its new ones (code review 2026-12-30, L1).
 */
export const MAX_WAITING_CALLS = 16;

/** Tools that mostly wait (for runs, for chat messages, for railway changes) and so take no turn. */
export const WAITING_TOOLS = new Set(["wait_for_run", "read_chat_messages", "wait_for_railway_change"]);

/** A call refused because its caller already has as many waiting as it may. */
export class SlotsFullError extends Error {
  constructor(waiting: number) {
    super(
      `${waiting} of your calls already wait for their turn; nothing was done. Wait for their answers, then call again`,
    );
  }
}

/** A waiting call: `go` starts it. */
interface Waiting {
  go: () => void;
}

/**
 * One line of calls that run at most `size` at a time. Waiting calls take turns by caller (an agent connection):
 * each caller's calls go in its own order, and the callers in turn, so one agent that sends many calls at once does
 * not make the others wait behind all of them. `perCaller` is the most of one caller's calls that run at once, and
 * `maxWaiting` the most that wait; one more is refused with {@link SlotsFullError}.
 */
export class ToolSlots {
  private running = 0;
  /** Each caller's waiting calls, oldest first; the map's order is the callers' turn order. */
  private readonly queues = new Map<string, Waiting[]>();
  /** How many of each caller's calls run now. */
  private readonly byCaller = new Map<string, number>();
  /** Whether the call running here holds a slot now, and whose call it is. */
  private readonly held = new AsyncLocalStorage<{ held: boolean; who: string }>();

  constructor(
    private readonly size = AGENT_TOOL_SLOTS,
    private readonly limits: { perCaller?: number; maxWaiting?: number } = {},
  ) {}

  /**
   * Purpose: run `fn` for caller `who` when a slot is free and it is that caller's turn. Inputs: `signal`, aborted
   * when the caller hangs up: a call still waiting then leaves the line and is never run. Output: its answer.
   * Throws: SlotsFullError when too many of the caller's calls wait, and the signal's reason after a hang-up.
   */
  async run<T>(fn: () => Promise<T>, who = "", signal?: AbortSignal): Promise<T> {
    signal?.throwIfAborted();
    if (!this.free(who) && (this.queues.get(who)?.length ?? 0) >= (this.limits.maxWaiting ?? Infinity))
      throw new SlotsFullError(this.limits.maxWaiting!);
    await this.take(who, signal);
    const mine = { held: true, who };
    try {
      return await this.held.run(mine, fn);
    } finally {
      if (mine.held) this.give(who);
    }
  }

  /**
   * Purpose: run `fn`, a wait that uses neither the database nor the API's time (a download of a link), without
   * holding the slot of the call it runs in, and take a slot again after it. A link import held one of the
   * instance's two slots for up to 15 minutes, and every other agent waited (code review 2026-12-21, M8).
   * Outside a call that holds a slot of this line, `fn` just runs. Output: its answer.
   */
  async outside<T>(fn: () => Promise<T>): Promise<T> {
    const mine = this.held.getStore();
    if (!mine?.held) return fn();
    mine.held = false;
    this.give(mine.who);
    try {
      return await fn();
    } finally {
      await this.take(mine.who);
      mine.held = true;
    }
  }

  /** Purpose: whether a call of this caller may run now. */
  private free(who: string): boolean {
    return this.running < this.size && (this.byCaller.get(who) ?? 0) < (this.limits.perCaller ?? Infinity);
  }

  private started(who: string): void {
    this.running++;
    this.byCaller.set(who, (this.byCaller.get(who) ?? 0) + 1);
  }

  private async take(who: string, signal?: AbortSignal): Promise<void> {
    if (this.free(who)) return this.started(who);
    await new Promise<void>((go, gone) => {
      const w: Waiting = {
        go: () => {
          signal?.removeEventListener("abort", hangUp);
          go();
        },
      };
      const hangUp = () => {
        const q = this.queues.get(who)?.filter((x) => x !== w) ?? [];
        if (q.length) this.queues.set(who, q);
        else this.queues.delete(who);
        gone(signal!.reason as Error);
      };
      signal?.addEventListener("abort", hangUp, { once: true });
      const q = this.queues.get(who);
      if (q) q.push(w);
      else this.queues.set(who, [w]);
    });
  }

  /**
   * Purpose: free a slot of caller `who` and hand it to the next caller in turn that may run another call, who then
   * goes to the back of the turn order.
   */
  private give(who: string): void {
    this.running--;
    const left = this.byCaller.get(who)! - 1;
    if (left) this.byCaller.set(who, left);
    else this.byCaller.delete(who);
    for (const [next, q] of this.queues) {
      if (!this.free(next)) continue;
      const w = q.shift()!;
      this.queues.delete(next);
      if (q.length) this.queues.set(next, q);
      this.started(next);
      w.go();
      return;
    }
  }

  /** Purpose: how many calls wait for a slot, for the logs. */
  get waiting(): number {
    let n = 0;
    for (const q of this.queues.values()) n += q.length;
    return n;
  }
}

/** The instance's main line of agent tool calls: every tool but the quick reads. */
export const agentToolSlots = new ToolSlots(AGENT_TOOL_SLOTS, { maxWaiting: MAX_WAITING_CALLS });

/** The instance's line of quick reads (QUICK_READS). */
export const agentReadSlots = new ToolSlots(AGENT_READ_SLOTS, { maxWaiting: MAX_WAITING_CALLS });
