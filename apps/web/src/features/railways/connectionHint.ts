import type { ConnectionView } from "./types";

/** The station tracks the next click joins, named beside the pointer. */
export interface TrackHint {
  lonlat: [number, number];
  /** The station's name; empty when it has none. */
  station: string;
  /** The station tracks of the connection point, counted from 1. */
  tracks: number[];
}

/**
 * Purpose: what to name beside the pointer while a track is drawn: the station tracks of the connection point
 * the next click takes, when more than one connection point is one target on screen (zoomed out, a station
 * end's points lie on top of each other and the highlight alone does not tell them apart).
 * Inputs: the connection point the click takes (null: none), how many connection points are under the pointer,
 * and the stations' names by id.
 * Output: the hint, or null when the point is not a station's or stands alone under the pointer.
 */
export function trackHint(
  taken: ConnectionView | null,
  under: number,
  stationName: (id: number) => string,
): TrackHint | null {
  if (!taken || under < 2 || taken.anchor.type !== "station") return null;
  return {
    lonlat: [taken.lonlat[0], taken.lonlat[1]],
    station: stationName(taken.anchor.station),
    tracks: [...taken.anchor.tracks].sort((a, b) => a - b).map((i) => i + 1),
  };
}

/** Purpose: tell two hints apart, so the label is only redrawn when it changes. */
export function hintKey(h: TrackHint | null): string {
  return h ? `${h.station}|${h.tracks.join()}|${h.lonlat.join()}` : "";
}
