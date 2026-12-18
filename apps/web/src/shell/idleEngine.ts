import { type AwayCalls, awayCalls } from "./awayCalls";
import { type ComputeWorkerName, startEngine } from "./serverWorker";

/** How long an engine is kept open after an answer, for the next change, ms. */
export const IDLE_END_MS = 20_000;

/**
 * Purpose: calls to an engine of its own (in the server's engines, or in a worker of the page in the static viewer),
 * started on the first call and ended `IDLE_END_MS` after the last answer: a page may keep only a few engines open
 * on the server, and the others need the places. When the engine stopped (the connection was lost) or was ended,
 * the next call starts another.
 * Inputs: the engine's name, the worker of the page that runs the same code, what stopped means in words, and the
 * name in the timing log. Output: the call function (see `AwayCalls.call`).
 */
export function idleEngine(
  name: ComputeWorkerName,
  local: () => Worker,
  stoppedText: string,
  label: string,
): <T>(method: string, ...args: unknown[]) => Promise<T> {
  let calls: AwayCalls | null = null;
  let idle: ReturnType<typeof setTimeout> | null = null;
  // Calls under way: the engine is not ended while one is.
  let under = 0;
  return <T>(method: string, ...args: unknown[]): Promise<T> => {
    if (!calls) {
      const worker = startEngine(name, local);
      const c = awayCalls(worker, stoppedText, label);
      const failed = worker.onerror;
      worker.onerror = (e) => {
        if (calls === c) calls = null;
        failed?.(e);
      };
      calls = c;
    }
    if (idle) clearTimeout(idle);
    idle = null;
    const c = calls;
    under++;
    const later = () => {
      if (--under > 0) return;
      idle = setTimeout(() => {
        if (calls !== c) return;
        calls = null;
        c.end();
      }, IDLE_END_MS);
    };
    return c.call<T>(method, ...args).then(
      (out) => {
        later();
        return out;
      },
      (e: unknown) => {
        later();
        throw e;
      },
    );
  };
}
