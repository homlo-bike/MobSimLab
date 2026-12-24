import { outsideRequest } from "./context";

/**
 * What the API is doing now: requests, agent tool calls and background jobs, each from when it starts until it
 * ends. When the API's thread was blocked, the timing log names what was under way (timing.ts `watchBlocks`), so
 * the cause of a stall can be read from the log alone (Webtop, 23 Dec: the stall's cause needed a CPU profile).
 */

interface Activity {
  label: string;
  since: number;
}

const active = new Map<number, Activity>();
let nextId = 0;

/**
 * What ended in the last few seconds, oldest first. A request or tool call that blocks the thread usually ends
 * before the block is noticed (the watch's timer fires only after it), so the block's report reads these too.
 */
const ended: { label: string; since: number; end: number }[] = [];
const ENDED_KEPT_MS = 10_000;
const ENDED_KEPT = 200;

/**
 * Purpose: note that something starts, such as "GET /api/projects/:id" or "population import <id>".
 * Output: the function that notes its end; calling it again does nothing.
 */
export function begin(label: string): () => void {
  const id = nextId++;
  active.set(id, { label, since: performance.now() });
  return () => {
    const a = active.get(id);
    if (!a) return;
    active.delete(id);
    const end = performance.now();
    ended.push({ ...a, end });
    while (ended.length > ENDED_KEPT || (ended.length && ended[0]!.end < end - ENDED_KEPT_MS)) ended.shift();
  };
}

/**
 * Purpose: what is under way now, the longest-running first, at most `limit`, with how long each has run (ms).
 * With `since` (a performance.now() time), also what ended at or after it, marked `ended: true`: what was under
 * way during a block that is over now.
 */
export function underWay(limit = 10, since?: number): { label: string; forMs: number; ended?: true }[] {
  const now = performance.now();
  const running = [...active.values()].map((a) => ({ label: a.label, since: a.since, forMs: now - a.since }));
  const done =
    since === undefined
      ? []
      : ended
          .filter((a) => a.end >= since)
          .map((a) => ({ label: a.label, since: a.since, forMs: a.end - a.since, ended: true as const }));
  return [...done, ...running]
    .sort((a, b) => a.since - b.since)
    .slice(0, limit)
    .map(({ label, forMs, ...a }) => ({
      label,
      forMs: Math.round(forMs),
      ...("ended" in a ? { ended: true } : {}),
    }));
}

/** Purpose: how many things are under way now. */
export function underWayCount(): number {
  return active.size;
}

/**
 * Purpose: run a background job (an import, a count) outside the request that started it, noted as under way
 * until it ends. Outside the request, its database time is not counted as the request's (an agent call that
 * started an import showed thousands of queries and 600 s of database time), and its log lines do not carry the
 * request's ID. Output: what `f` gives.
 */
export function inBackground<T>(label: string, f: () => Promise<T>): Promise<T> {
  return outsideRequest(() => {
    const end = begin(label);
    let p: Promise<T>;
    try {
      p = f();
    } catch (e) {
      end();
      return Promise.reject(e as Error);
    }
    return p.finally(end);
  });
}
