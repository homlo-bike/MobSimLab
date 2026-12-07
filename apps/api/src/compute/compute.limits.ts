import { readFileSync } from "node:fs";
import { totalmem } from "node:os";

/**
 * How many engine threads the server runs at once, and how much memory each may take, from the memory the API
 * has. Every engine thread may grow to its heap limit: four railway publications of the Syria N1 network and a
 * train test, each allowed 4 GB, had the API killed at its container's 8 GB limit (Webtop, 7 Dec). Engines
 * beyond the slots wait their turn (compute.gateway.ts).
 */

const MB = 1024 * 1024;
/** Memory kept for the API itself and Node's own use outside the engines' heaps, MB. */
export const RESERVE_MB = 1536;
/** Memory one engine is planned with, MB: a city's railway or walk network takes a few hundred, N1 more. */
export const ENGINE_MB = 2048;
/** Most heap one engine may grow to, MB. */
export const MAX_HEAP_MB = 4096;

/** Purpose: the memory the API may use: its cgroup's limit (a container), else the machine's, bytes. */
export function memoryBytes(read: (path: string) => string = (p) => readFileSync(p, "utf8")): number {
  const total = totalmem();
  for (const path of ["/sys/fs/cgroup/memory.max", "/sys/fs/cgroup/memory/memory.limit_in_bytes"]) {
    try {
      const v = Number(read(path).trim());
      // "max" (no limit) is NaN; cgroup v1 says "no limit" with a huge number.
      if (Number.isFinite(v) && v > 0 && v < total) return v;
    } catch {
      // Not in a container, or no such cgroup version.
    }
  }
  return total;
}

export interface ComputeLimits {
  /** Engine threads that run at once, for all pages together. */
  slots: number;
  /** Most heap one engine thread may use, MB. */
  heapMb: number;
}

/**
 * Purpose: the engine slots and heap per engine for this server.
 * Inputs: the API's memory, bytes, and `MOBSIMLAB_COMPUTE_THREADS` (a whole number) to set the slots.
 * Output: at least one slot; the heaps of all slots together fit the memory left after `RESERVE_MB`.
 */
export function computeLimits(memory = memoryBytes(), env: NodeJS.ProcessEnv = process.env): ComputeLimits {
  const free = Math.max(ENGINE_MB, Math.floor(memory / MB) - RESERVE_MB);
  const asked = Number(env.MOBSIMLAB_COMPUTE_THREADS);
  const slots = Number.isInteger(asked) && asked > 0 ? asked : Math.max(1, Math.floor(free / ENGINE_MB));
  const heapMb = Math.max(256, Math.min(MAX_HEAP_MB, Math.floor(free / slots)));
  return { slots, heapMb };
}
