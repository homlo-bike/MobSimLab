/**
 * The parts of a railway's build that the pinned layers (workspace/PinnedLayers.tsx) and the railway's backdrop on
 * other tools (workspace/OtherModesLayer.tsx) draw, cut out where the build runs (railBuild.worker.ts), so only
 * those parts cross to the page.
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

/**
 * Purpose: of a quick build in parts, the layers named (a JSON list of names) as JSON text
 * `{ name: FeatureCollection }`; a layer the build does not have is left out.
 */
export function layersOf(parts: string[], names: string): string {
  const want = new Set(JSON.parse(names) as string[]);
  const out: string[] = [];
  for (let i = 2; i + 1 < parts.length; i += 2) {
    const name = parts[i]!;
    if (!want.has(name)) continue;
    // One feature per line (JSON text has no line breaks).
    const text = parts[i + 1]!;
    out.push(
      `${JSON.stringify(name)}:{"type":"FeatureCollection","features":[${text ? text.split("\n").join(",") : ""}]}`,
    );
  }
  return `{${out.join(",")}}`;
}
