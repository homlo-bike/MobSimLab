import { timeEngine } from "../logging/timing";
import { type EngineMsg, errorWithMsg } from "../i18n/engine";
import type { WorkerLike } from "./serverWorker";

/**
 * Calls to an engine that lives in a Web Worker, so the page keeps painting and answering input while it works.
 * Each call is one message `{id, method, args}`; the worker answers `{id, out}` or `{id, error, msg}` in the
 * order the calls arrived (see `answerCalls`). Ending the calls ends the worker and fails those still waiting.
 */

/** A call as the worker receives it. */
export interface AwayMessage {
  id: number;
  method: string;
  args: unknown[];
}

type Answer = { id: number } & ({ out: unknown } | { error: string; msg?: EngineMsg });

/** Sends calls to a worker and ends it. */
export interface AwayCalls {
  /** Purpose: run one method in the worker. Output: its answer. Rejects with the engine's error. */
  call<T>(method: string, ...args: unknown[]): Promise<T>;
  /** Purpose: end the worker; calls still waiting fail. */
  end(): void;
}

/** Purpose: whether engines can run away from the page here (not in tests or very old browsers). */
export const canRunAway = () => typeof Worker !== "undefined";

/**
 * Purpose: the calls of a worker. Inputs: the worker (already started), what stopped means in words, for the
 * error of calls that were waiting, and the engine's name for the timing log (logging/timing.ts).
 * Side effects: takes over the worker's `onmessage` and `onerror`; every call is timed.
 */
export function awayCalls(worker: WorkerLike, stoppedText: string, engine = "engine"): AwayCalls {
  let next = 0;
  let ended = false;
  const waiting = new Map<number, { resolve: (out: unknown) => void; reject: (e: Error) => void }>();
  const fail = (e: Error) => {
    const all = [...waiting.values()];
    waiting.clear();
    for (const w of all) w.reject(e);
  };
  worker.onmessage = (e: MessageEvent<Answer>) => {
    const w = waiting.get(e.data.id);
    if (!w) return;
    waiting.delete(e.data.id);
    if ("error" in e.data) w.reject(errorWithMsg(e.data.error, e.data.msg));
    else w.resolve(e.data.out);
  };
  // Once the engine stopped (the connection to the server was lost, the server restarted, it was idle too long),
  // a later call fails at once: posted to an engine that is gone, it waited for an answer that never comes.
  let stopped: Error | null = null;
  worker.onerror = (e) => {
    stopped = new Error(e.message || stoppedText);
    fail(stopped);
  };
  return {
    call: <T>(method: string, ...args: unknown[]) =>
      timeEngine(
        engine,
        method,
        new Promise<T>((resolve, reject) => {
          if (ended) return reject(new Error(stoppedText));
          if (stopped) return reject(stopped);
          const id = next++;
          waiting.set(id, { resolve: resolve as (out: unknown) => void, reject });
          worker.postMessage({ id, method, args } satisfies AwayMessage);
        }),
      ),
    end: () => {
      if (ended) return;
      ended = true;
      worker.terminate();
      fail(new Error(stoppedText));
    },
  };
}

/**
 * Purpose: the worker's side: answer each call with `run`'s result, one after the other in the order they
 * arrived. An engine error carries its message (engine_msg::js_error), so the page can show it in its language.
 * Inputs: the worker's global scope and what runs a call.
 */
export function answerCalls(
  scope: { onmessage: ((e: MessageEvent<AwayMessage>) => void) | null; postMessage(m: unknown): void },
  run: (method: string, args: unknown[]) => unknown,
): void {
  let queue: Promise<unknown> = Promise.resolve();
  scope.onmessage = (e) => {
    const { id, method, args } = e.data;
    queue = queue.then(async () => {
      try {
        scope.postMessage({ id, out: await run(method, args) });
      } catch (err) {
        const msg = err instanceof Error ? (err as Error & { msg?: unknown }).msg : undefined;
        scope.postMessage({ id, error: err instanceof Error ? err.message : String(err), msg });
      }
    });
  };
}
