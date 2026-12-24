/** Moving the map onto parts of the railway: the same moves for comments, checks, service lines and the drawing. */
import type { Map as MapLibreMap } from "maplibre-gl";
import { pointAlong } from "./RailNetworkSections";
import type { LonLat, RailView } from "./types";

/** How far the map zooms in, at least, when it moves onto one place. */
const NEAR_ZOOM = 16;

/** Purpose: move the map onto a place, zooming in to street level unless it is closer already. */
export function flyNear(map: MapLibreMap, place: LonLat): void {
  map.easeTo({ center: place, zoom: Math.max(map.getZoom(), NEAR_ZOOM) });
}

/** Purpose: fit the map to a box (west, south, east, north) with the given options. */
export function fitBox(
  map: MapLibreMap,
  b: readonly [number, number, number, number],
  options: Parameters<MapLibreMap["fitBounds"]>[1],
): void {
  map.fitBounds(
    [
      [b[0], b[1]],
      [b[2], b[3]],
    ],
    options,
  );
}

/** Purpose: the middle point of a track's centre line, where the map shows the track. */
export function middleOf(track: { centre: LonLat[] }): LonLat | undefined {
  return track.centre[Math.floor(track.centre.length / 2)];
}

/**
 * Purpose: where on the map a check about an element is shown when it has no place of its own: the station, the
 * middle of the track, or the start of the switch on its track (a check of trips held up at a switch).
 * Inputs: the drawing's view and the element's id. Output: the place; null when the element has none in the view.
 */
export function placeOfElement(view: RailView, ref: number): LonLat | null {
  const st = view.stations.find((x) => x.id === ref);
  if (st) return st.lonlat;
  const track = view.tracks.find((x) => x.id === ref);
  if (track) return middleOf(track) ?? null;
  const sw = view.switches.find((x) => x.id === ref);
  if (!sw) return null;
  return pointAlong(view.tracks.find((x) => x.id === sw.track)?.centre ?? [], sw.s0);
}
