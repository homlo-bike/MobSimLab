import { withApiMsg } from "../i18n/engine";
/** One place found by the API's place search (apps/api/src/places). */
export interface Place {
  name: string;
  /** Street, city, region and country, joined with ", ". */
  context: string;
  kind: string;
  lonLat: [number, number];
  /** [west, south, east, north] for areas; null for points. */
  bbox: [number, number, number, number] | null;
}

/**
 * Purpose: places matching a text, best first, from OpenStreetMap through the API's geocoder.
 * Inputs: the text, the reader's language, the map centre (nearer places first), a signal to drop it, and whether
 * the search is for an area (towns and regions first).
 */
export async function searchPlaces(
  q: string,
  opts: { lang?: string; near?: [number, number]; signal?: AbortSignal; areas?: boolean } = {},
): Promise<Place[]> {
  const params = new URLSearchParams({ q: q.trim() });
  if (opts.lang) params.set("lang", opts.lang);
  if (opts.near) {
    params.set("lon", opts.near[0].toFixed(4));
    params.set("lat", opts.near[1].toFixed(4));
  }
  // For an area to work on: towns and regions before streets of the same name.
  if (opts.areas) params.set("areas", "1");
  const res = await fetch(`/api/places/search?${params}`, { signal: opts.signal });
  if (!res.ok) {
    const j = (await res.json().catch(() => null)) as { message?: string } | null;
    throw withApiMsg(new Error(j?.message || `the server answered ${res.status}`), j);
  }
  return ((await res.json()) as { places?: Place[] }).places ?? [];
}
