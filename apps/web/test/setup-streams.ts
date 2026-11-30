import * as web from "node:stream/web";

/**
 * The tests share one browser environment per worker thread (`pool: "vmThreads"`, which runs the suite in about
 * half the time). That environment lacks the web streams every browser has, so they are taken from Node here.
 */
for (const name of [
  "ReadableStream",
  "WritableStream",
  "TransformStream",
  "CompressionStream",
  "DecompressionStream",
] as const) {
  const scope = globalThis as Record<string, unknown>;
  if (scope[name] === undefined) scope[name] = web[name];
}
