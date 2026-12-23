import { AsyncLocalStorage } from "node:async_hooks";

/**
 * How many agent tool calls that change things the API runs at once, for every agent together. Each call may read
 * the database many times and build a railway on the API's own thread, so a few agents at work could take every
 * database connection and the API's time, and the pages people have open waited behind them (Webtop, 18 Dec: one
 * join_rail_track_ends call ran 195 s with 517 queries, and the page did not load). Calls above the limit wait.
 */
export const AGENT_TOOL_SLOTS = 2;

/**
 * How many read-only agent tool calls run at once, in a line of their own: a quick read no longer waits behind
 * another agent's build (Webtop, 23 Dec: with eight agents, get_project took 2.9 s on average and up to minutes).
 */
export const AGENT_READ_SLOTS = 3;

/** Tools that mostly wait (for runs, for chat messages) and so take no turn. */
export const WAITING_TOOLS = new Set(["wait_for_run", "read_chat_messages"]);

/**
 * One line of calls that run at most `size` at a time. Waiting calls take turns by caller (an agent connection):
 * each caller's calls go in its own order, and the callers in turn, so one agent that sends many calls at once does
 * not make the others wait behind all of them.
 */
export class ToolSlots {
  private running = 0;
  /** Each caller's waiting calls, oldest first; the map's order is the callers' turn order. */
  private readonly queues = new Map<string, Array<() => void>>();
  /** Whether the call running here holds a slot now, and whose call it is. */
  private readonly held = new AsyncLocalStorage<{ held: boolean; who: string }>();

  constructor(private readonly size = AGENT_TOOL_SLOTS) {}

  /** Purpose: run `fn` for caller `who` when a slot is free and it is that caller's turn. Output: its answer. */
  async run<T>(fn: () => Promise<T>, who = ""): Promise<T> {
    await this.take(who);
    const mine = { held: true, who };
    try {
      return await this.held.run(mine, fn);
    } finally {
      if (mine.held) this.give();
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
    this.give();
    try {
      return await fn();
    } finally {
      await this.take(mine.who);
      mine.held = true;
    }
  }

  private async take(who: string): Promise<void> {
    if (this.running < this.size) {
      this.running++;
      return;
    }
    await new Promise<void>((go) => {
      const q = this.queues.get(who);
      if (q) q.push(go);
      else this.queues.set(who, [go]);
    });
  }

  /** Purpose: hand the freed slot to the next caller in turn, who then goes to the back of the turn order. */
  private give(): void {
    const first = this.queues.entries().next();
    if (first.done) {
      this.running--;
      return;
    }
    const [who, q] = first.value;
    const go = q.shift()!;
    this.queues.delete(who);
    if (q.length) this.queues.set(who, q);
    go();
  }

  /** Purpose: how many calls wait for a slot, for the logs. */
  get waiting(): number {
    let n = 0;
    for (const q of this.queues.values()) n += q.length;
    return n;
  }
}

/** The instance's line of agent tool calls that change things. */
export const agentToolSlots = new ToolSlots();

/** The instance's line of read-only agent tool calls. */
export const agentReadSlots = new ToolSlots(AGENT_READ_SLOTS);
