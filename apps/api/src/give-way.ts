/** How long a long loop on the API's one thread runs before it lets waiting requests through (ms). */
export const SLICE_MS = 20;

/**
 * Purpose: a pause for long loops on the API's one thread, such as a population import's grid of millions of
 * cells. Awaited often (every row, say), it lets requests and database answers through once `ms` has passed since
 * the last time, and costs almost nothing otherwise. Without it, a WorldPop import of a large area held the thread
 * for about 10 s at a time, and every request waited (Webtop, 23 Dec 2026: simple lookups 7 to 11 s, MCP calls up
 * to 27 s, while Postgres sat idle).
 */
export function giveWay(ms = SLICE_MS): () => Promise<void> {
  let since = performance.now();
  return async () => {
    if (performance.now() - since < ms) return;
    await new Promise<void>((r) => setImmediate(r));
    since = performance.now();
  };
}
