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

  constructor(private readonly size = AGENT_TOOL_SLOTS) {}

  /** Purpose: run `fn` when a slot is free. Output: its answer. */
  async run<T>(fn: () => Promise<T>): Promise<T> {
    if (this.running >= this.size) await new Promise<void>((go) => this.queue.push(go));
    else this.running++;
    try {
      return await fn();
    } finally {
      const next = this.queue.shift();
      if (next) next();
      else this.running--;
    }
  }

  /** Purpose: how many calls wait for a slot, for the logs. */
  get waiting(): number {
    return this.queue.length;
  }
}

/** The instance's line of agent tool calls. */
export const agentToolSlots = new ToolSlots();
