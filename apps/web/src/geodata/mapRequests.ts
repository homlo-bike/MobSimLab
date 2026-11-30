/**
 * Map data that may come live from OpenStreetMap (buildings, places, areas, the country at a point) can take
 * most of a minute to arrive or to fail when its server is busy. A browser makes six requests to a server at a
 * time (HTTP/1.1), so a page asking for many such tiles held every connection, and the saved results, the rail
 * engine and the terrain heights waited behind them (46 s on the Damascus network). At most
 * `MAX_MAP_REQUESTS` of them are under way at once; the others wait their turn.
 */

/** Map data requests under way at once: half of a browser's six connections to a server. */
export const MAX_MAP_REQUESTS = 3;

let running = 0;
const waiting: (() => void)[] = [];

/**
 * Purpose: make a map data request when fewer than `MAX_MAP_REQUESTS` are under way, else once one has ended;
 * requests are made in the order asked.
 * Inputs: the request. Output: its answer (or its failure).
 */
export async function limitMapData<T>(request: () => Promise<T>): Promise<T> {
  if (running >= MAX_MAP_REQUESTS) await new Promise<void>((go) => waiting.push(go));
  else running++;
  try {
    return await request();
  } finally {
    // The turn passes to the next one waiting, which keeps the count.
    const next = waiting.shift();
    if (next) next();
    else running--;
  }
}
