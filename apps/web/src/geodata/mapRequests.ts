/**
 * Map data that may come live from OpenStreetMap (buildings, places, areas, the country at a point) can take
 * most of a minute to arrive or to fail when its server is busy. A browser makes six requests to a server at a
 * time (HTTP/1.1), so a page asking for many such tiles held every connection, and the saved results, the rail
 * engine and the terrain heights waited behind them (46 s on the Damascus network). At most
 * `MAX_MAP_REQUESTS` of them are under way at once; the others wait their turn.
 */

import { useSyncExternalStore } from "react";

/** Map data requests under way at once: half of a browser's six connections to a server. */
export const MAX_MAP_REQUESTS = 3;

/** A map data request under way for longer than this counts as waiting, ms. */
const SLOW_AFTER_MS = 5_000;

let running = 0;
/** Requests under way for longer than `SLOW_AFTER_MS`. */
let slow = 0;
const listeners = new Set<() => void>();
function setSlow(n: number) {
  slow = n;
  listeners.forEach((f) => f());
}

/** Purpose: whether the page is waiting for map data: a request has been under way for some seconds. */
export function useMapDataWaiting(): boolean {
  return useSyncExternalStore(
    (f) => {
      listeners.add(f);
      return () => listeners.delete(f);
    },
    () => slow > 0,
  );
}
const waiting: (() => void)[] = [];

/**
 * Purpose: make a map data request when fewer than `MAX_MAP_REQUESTS` are under way, else once one has ended;
 * requests are made in the order asked.
 * Inputs: the request. Output: its answer (or its failure).
 */
export async function limitMapData<T>(request: () => Promise<T>): Promise<T> {
  if (running >= MAX_MAP_REQUESTS) await new Promise<void>((go) => waiting.push(go));
  else running++;
  // Under way for a while: the page says it is waiting for map data.
  let isSlow = false;
  const timer = setTimeout(() => {
    isSlow = true;
    setSlow(slow + 1);
  }, SLOW_AFTER_MS);
  try {
    return await request();
  } finally {
    clearTimeout(timer);
    if (isSlow) setSlow(slow - 1);
    // The turn passes to the next one waiting, which keeps the count.
    const next = waiting.shift();
    if (next) next();
    else running--;
  }
}
