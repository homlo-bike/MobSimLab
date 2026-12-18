/**
 * The part of a railway's build that the pinned layers draw (workspace/PinnedLayers.tsx), cut out where the build
 * runs (railBuild.worker.ts), so only that part crosses to the page.
 */
import type { RailView } from "./types";

/** What the pinned layers use of a built track. */
export type TrackLines = Pick<RailView["tracks"][number], "id" | "length_m" | "centre" | "lines">;

/** The built stations and tracks' lines (a whole view has them too). */
export interface PinsView {
  stations: RailView["stations"];
  tracks: TrackLines[];
}

/**
 * Purpose: of a quick build in parts (the view's text before and after its layers, then the layers), the stations
 * and each track's id, length, centre line and lines of track, as JSON text: what the pinned layers draw
 * (workspace/PinnedLayers.tsx). The whole view of a national network is tens of MB; this is a small part of it.
 */
export function pinsOf(parts: string[]): string {
  const v = JSON.parse(`${parts[0]}{}${parts[1]}`) as {
    stations?: unknown[];
    tracks?: { id: number; length_m: number; centre: unknown; lines?: unknown }[];
  };
  return JSON.stringify({
    stations: v.stations ?? [],
    tracks: (v.tracks ?? []).map((t) => ({
      id: t.id,
      length_m: t.length_m,
      centre: t.centre,
      ...(t.lines === undefined ? {} : { lines: t.lines }),
    })),
  });
}
