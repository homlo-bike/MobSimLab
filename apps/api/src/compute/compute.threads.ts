import { existsSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { Worker } from "node:worker_threads";
import { wasmDir } from "../agents/wasm";

/**
 * The page's engines on the server (Homlo, 2 Dec 2026: every calculation runs on the server; the page only shows
 * and plays back). Each engine is the web app's own Web Worker module (apps/web/src/server/computeWorkers.ts),
 * bundled for Node with the engines' WebAssembly files into `<wasm dir>/compute` by
 * `vite build -c vite.compute.config.ts`. One thread runs one engine for one page; inside it, `self` behaves as a
 * Web Worker's global does, so the module answers the page's messages unchanged.
 */

/** The bundle's entry. */
const BUNDLE = "compute.mjs";

/** Most memory one engine thread may use by default, MB (a city's walk network or railway takes a few hundred). */
export const THREAD_HEAP_MB = 4096;

/**
 * The thread: makes `self` like a Web Worker's global, lets the WebAssembly glue read its `.wasm` file next to the
 * bundle (it asks with `fetch` for a file: URL, as in the browser it asks for a URL of the site), refuses every
 * other fetch, loads the engine, and passes messages both ways, typed arrays wrapped with their type.
 */
const THREAD = `
const { parentPort, workerData } = require("node:worker_threads");
const { readFile } = require("node:fs/promises");
const { fileURLToPath } = require("node:url");
globalThis.fetch = async (input) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : String(input && input.url);
  if (!url.startsWith("file:")) throw new Error("an engine on the server cannot reach the network");
  const bytes = await readFile(fileURLToPath(url));
  return new Response(bytes, { headers: { "Content-Type": url.endsWith(".wasm") ? "application/wasm" : "application/octet-stream" } });
};
let wire = null;
const waiting = [];
globalThis.self = globalThis;
globalThis.onmessage = null;
globalThis.postMessage = (data) => parentPort.postMessage(wire ? wire.encodeMessage(data) : data);
globalThis.close = () => process.exit(0);
const deliver = (data) => {
  const f = globalThis.onmessage;
  if (typeof f === "function") Promise.resolve(f({ data: wire.decodeMessage(data) })).catch(fail);
};
const fail = (e) => parentPort.postMessage({ $engineFailed: e instanceof Error ? e.message : String(e) });
parentPort.on("message", (data) => (wire ? deliver(data) : waiting.push(data)));
process.on("unhandledRejection", fail);
(async () => {
  try {
    const m = await import(workerData.bundle);
    await m.loadWorker(workerData.worker);
    wire = m;
    for (const d of waiting.splice(0)) deliver(d);
  } catch (e) {
    fail(e);
  }
})();
`;

/** The engines bundle is missing: the web app's compute build did not run. */
export class ComputeMissingError extends Error {}

/** Purpose: the folder with the bundle: `MOBSIMLAB_WASM_DIR/compute`, else apps/api/wasm/compute. */
export function computeDir(): string {
  return join(wasmDir(), "compute");
}

/** One engine thread, as the gateway uses it. */
export interface EngineThread {
  send(data: unknown): void;
  end(): void;
}

/**
 * Purpose: start one engine in a thread of its own.
 * Inputs: the engine's name (checked against the bundle's list in the thread), what to do with each of its
 * messages, what to do when it fails or stops (with why), and the most heap it may use (compute.limits.ts).
 * Output: the thread. Throws ComputeMissingError when the bundle was not built.
 */
export function startEngineThread(
  worker: string,
  onMessage: (data: unknown) => void,
  onFail: (message: string) => void,
  dir = computeDir(),
  heapMb = THREAD_HEAP_MB,
): EngineThread {
  const bundle = join(dir, BUNDLE);
  if (!existsSync(bundle))
    throw new ComputeMissingError(
      `the engines for calculations on the server are missing (${bundle}); build them with pnpm --filter @mobsimlab/web build:compute`,
    );
  const t = new Worker(THREAD, {
    eval: true,
    workerData: { bundle: pathToFileURL(bundle).href, worker },
    resourceLimits: { maxOldGenerationSizeMb: heapMb },
    // An engine has no business with the API's secrets.
    env: {},
  });
  let ended = false;
  const stop = (why: string) => {
    if (ended) return;
    ended = true;
    void t.terminate();
    onFail(why);
  };
  t.on("message", (m: unknown) => {
    if (ended) return;
    if (m && typeof m === "object" && "$engineFailed" in m)
      stop(String((m as { $engineFailed: unknown }).$engineFailed));
    else onMessage(m);
  });
  t.on("error", (e) =>
    stop(
      /memory/i.test(e.message)
        ? `the calculation needed more memory than the server gives one engine (${heapMb} MB)`
        : e.message,
    ),
  );
  t.on("exit", (code) => stop(code === 0 ? "the engine stopped" : `the engine stopped (${code})`));
  return {
    send: (data) => {
      if (!ended) t.postMessage(data);
    },
    end: () => {
      if (ended) return;
      ended = true;
      void t.terminate();
    },
  };
}
