import { type AwayCalls, awayCalls } from "./awayCalls";
import { startEngine } from "./serverWorker";

/**
 * The calculations that take one call of an engine (energy, depot layout, GTFS, cargo bike, the mode kits), run on
 * the server (server/engines.worker.ts) through one engine the page keeps open. When that engine stops (the
 * connection was lost, it was idle too long, or a call broke it), the next call starts another.
 */

let calls: AwayCalls | null = null;

/** What stopped means, for the calls that were waiting. */
const STOPPED = "the calculation on the server stopped";

/**
 * Purpose: run one engine call on the server.
 * Inputs: `"<engine>.<function>"` and its arguments (JSON texts). Output: the engine's answer (a JSON text).
 */
export function serverCall(method: string, ...args: unknown[]): Promise<string> {
  if (!calls) {
    const worker = startEngine(
      "engines",
      () => new Worker(new URL("../server/engines.worker.ts", import.meta.url), { type: "module" }),
    );
    const c = awayCalls(worker, STOPPED, "engines");
    // The engine is gone (the connection was lost, or it was idle too long): the next call starts another.
    const failed = worker.onerror;
    worker.onerror = (e) => {
      if (calls === c) calls = null;
      failed?.(e);
      // A worker of the page is still there after its error; the server's engine is gone already.
      c.end();
    };
    calls = c;
  }
  return calls.call<string>(method, ...args);
}

/** Purpose: run one engine call on the server and read its JSON answer. */
export async function serverJson<T>(method: string, ...args: unknown[]): Promise<T> {
  return JSON.parse(await serverCall(method, ...args)) as T;
}
