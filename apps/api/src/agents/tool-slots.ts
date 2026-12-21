import { AsyncLocalStorage } from "node:async_hooks";

/**
 * How many agent tool calls the API runs at once, for every agent together. Each call may read the database many
 * times and build a railway on the API's own thread, so a few agents at work could take every database connection
 * and the API's time, and the pages people have open waited behind them (Webtop, 18 Dec: one join_rail_track_ends
 * call ran 195 s with 517 queries, and the page did not load). Calls above the limit wait their turn, oldest first.
 */
export const AGENT_TOOL_SLOTS = 2;

/** Tools that mostly wait (for runs to finish, for chat messages) and so take no turn. */
export const WAITING_TOOLS = new Set(["wait_for_run", "read_chat_messages"]);

/** One line of calls that run at most `size` at a time. */
export class ToolSlots {
  private running = 0;
  private readonly queue: Array<() => void> = [];
  /** Whether the call running here holds a slot now. */
  private readonly held = new AsyncLocalStorage<{ held: boolean }>();

  constructor(private readonly size = AGENT_TOOL_SLOTS) {}

  /** Purpose: run `fn` when a slot is free. Output: its answer. */
  async run<T>(fn: () => Promise<T>): Promise<T> {
    await this.take();
    const mine = { held: true };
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
   * Outside a call that holds a slot, `fn` just runs. Output: its answer.
   */
  async outside<T>(fn: () => Promise<T>): Promise<T> {
    const mine = this.held.getStore();
    if (!mine?.held) return fn();
    mine.held = false;
    this.give();
    try {
      return await fn();
    } finally {
      await this.take();
      mine.held = true;
    }
  }

  private async take(): Promise<void> {
    if (this.running >= this.size) await new Promise<void>((go) => this.queue.push(go));
    else this.running++;
  }

  private give(): void {
    const next = this.queue.shift();
    if (next) next();
    else this.running--;
  }

  /** Purpose: how many calls wait for a slot, for the logs. */
  get waiting(): number {
    return this.queue.length;
  }
}

/** The instance's line of agent tool calls. */
export const agentToolSlots = new ToolSlots();
