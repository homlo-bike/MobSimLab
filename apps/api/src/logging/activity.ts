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
 * Purpose: note that something starts, such as "GET /api/projects/:id" or "population import <id>".
 * Output: the function that notes its end; calling it again does nothing.
 */
export function begin(label: string): () => void {
  const id = nextId++;
  active.set(id, { label, since: performance.now() });
  return () => void active.delete(id);
}

/** Purpose: what is under way now, the longest-running first, at most `limit`, with how long each has run (ms). */
export function underWay(limit = 10): { label: string; forMs: number }[] {
  const now = performance.now();
  return [...active.values()]
    .sort((a, b) => a.since - b.since)
    .slice(0, limit)
    .map((a) => ({ label: a.label, forMs: Math.round(now - a.since) }));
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
