import { HttpException } from "@nestjs/common";

/** The caller hung up while its work waited for a turn. */
export class TurnAbortedError extends Error {}

/** One piece of work waiting for its turn. */
interface Waiting {
  who: string;
  start: () => void;
}

/** How much runs and waits at once. */
export interface TurnLimits {
  /** Most tasks running at once, everyone's together. */
  atOnce: number;
  /** Most tasks of one caller running at once. */
  perCaller: number;
  /** Most tasks of one caller waiting; one more is refused with 429. */
  waitingPerCaller: number;
  /** Most tasks waiting, everyone's together; one more is refused with 429. */
  waiting: number;
}

/**
 * Turns for heavy work that people start with a request (a thread of its own each): only a few run at once, for the
 * server and for each caller, the others wait in the order they came, and what waits is bounded too. A caller at
 * its own limit does not hold up the callers behind it.
 */
export class CallerTurns {
  private readonly running = new Map<string, number>();
  private total = 0;
  private readonly queue: Waiting[] = [];

  constructor(
    private readonly limits: TurnLimits,
    /** What a caller is told when too much waits already. */
    private readonly refusal: string,
  ) {}

  /**
   * Purpose: run `task` for the caller `who` once it has a turn. `stop`, aborted while the task waits, takes it out
   * of the queue. Output: what the task returns. Throws HttpException 429 when too much waits already, and
   * TurnAbortedError when it was stopped before its turn.
   */
  async run<T>(who: string, task: () => Promise<T>, stop?: AbortSignal): Promise<T> {
    if (stop?.aborted) throw new TurnAbortedError("stopped before its turn");
    if (this.free(who)) this.take(who);
    else await this.wait(who, stop);
    try {
      return await task();
    } finally {
      const left = this.running.get(who)! - 1;
      if (left) this.running.set(who, left);
      else this.running.delete(who);
      this.total--;
      this.next();
    }
  }

  private free(who: string): boolean {
    return this.total < this.limits.atOnce && (this.running.get(who) ?? 0) < this.limits.perCaller;
  }

  private take(who: string): void {
    this.total++;
    this.running.set(who, (this.running.get(who) ?? 0) + 1);
  }

  private wait(who: string, stop?: AbortSignal): Promise<void> {
    const mine = this.queue.filter((w) => w.who === who).length;
    if (mine >= this.limits.waitingPerCaller || this.queue.length >= this.limits.waiting)
      throw new HttpException(this.refusal, 429);
    return new Promise<void>((resolve, reject) => {
      const leave = () => {
        this.queue.splice(this.queue.indexOf(entry), 1);
        reject(new TurnAbortedError("stopped before its turn"));
      };
      const entry: Waiting = {
        who,
        start: () => {
          stop?.removeEventListener("abort", leave);
          resolve();
        },
      };
      this.queue.push(entry);
      stop?.addEventListener("abort", leave, { once: true });
    });
  }

  /** Purpose: start what may run now, oldest first; the turn is taken here, so nothing can slip in between. */
  private next(): void {
    for (let i = 0; i < this.queue.length && this.total < this.limits.atOnce;) {
      const w = this.queue[i]!;
      if (!this.free(w.who)) {
        i++;
        continue;
      }
      this.queue.splice(i, 1);
      this.take(w.who);
      w.start();
    }
  }
}
