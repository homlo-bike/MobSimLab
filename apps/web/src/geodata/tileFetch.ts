/**
 * Street and walk tiles come from OpenStreetMap through the API (Overpass, cached server-side). Overpass is busy at
 * times and answers 429 or 5xx for a moment; one such tile used to fail the whole calculation (a cargo bike trip
 * of 7 tiles failed on "walk tile …: 502").
 */

import { limitMapData } from "./mapRequests";
import { noteSource } from "./projectData";

/** Waits before each new try of a tile the server could not get yet, ms. */
const RETRY_MS = [1_000, 3_000, 8_000];
/**
 * Waits before each new try of a tile the API refused because the person already has many map requests waiting
 * (429), ms: those wait for OpenStreetMap one at a time, up to 40 s each, so the short waits above ran out within
 * 12 s and the street line editor said the streets were unavailable (B109 retest: 13 refusals for W1 while the
 * demand model's zone estimate in another tab still had requests waiting).
 */
const BUSY_RETRY_MS = [2_000, 5_000, 10_000, 20_000, 30_000, 30_000, 30_000];

/**
 * Purpose: GET a tile, trying again after a short wait when the server or OpenStreetMap is busy (429, 502,
 * 504) or the network dropped; any other answer comes back at once. Tiles take their turn with the page's other
 * map data requests (`limitMapData`); a tile waiting to try again gives its turn to the next.
 * Inputs: the URL, fetch options, and (tests) the fetch and wait to use.
 */
export async function fetchTileWithRetry(
  url: string,
  init: RequestInit = {},
  fetchImpl: typeof fetch = (...a) => fetch(...a),
  wait: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
): Promise<Response> {
  let failed = 0;
  let busy = 0;
  for (;;) {
    const last = failed >= RETRY_MS.length;
    try {
      // At most a few tiles are asked at once, as other map data (B109: the editor asked for dozens at once, the
      // API refused those over a person's limit with 429, and the tries ran out before the server was free).
      const res = await limitMapData(() => fetchImpl(url, init));
      if (res.status === 429 && busy < BUSY_RETRY_MS.length) {
        await wait(BUSY_RETRY_MS[busy++]!);
        init.signal?.throwIfAborted();
        continue;
      }
      // 503: the API cannot reach OpenStreetMap at all; trying again would only keep the tool waiting.
      if (last || ![502, 504].includes(res.status)) {
        noteSource(res);
        return res;
      }
    } catch (err) {
      // A cancelled request (its signal aborted) is not tried again.
      if (last || init.signal?.aborted) throw err;
    }
    await wait(RETRY_MS[failed++]!);
    init.signal?.throwIfAborted();
  }
}
