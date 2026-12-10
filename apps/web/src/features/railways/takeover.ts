/**
 * Taking existing railways from OpenStreetMap over as project tracks: the lines the engine found
 * (`RailEngine.takeoverLines`) become ordinary tracks, each with the OSM ways it came from, so the OSM background
 * is no longer drawn or joined under it, and a record of what OSM said and what the mode fills in.
 */
import { nextId } from "./doc";
import type { Network, Power, RailMode, TakeoverLine, Track } from "./types";

/** OSM statuses, in the order the filter shows them. */
export const TAKEOVER_STATUSES = ["active", "construction", "disused", "abandoned", "preserved"] as const;

/** Purpose: a line's identity across runs of the engine: its first OSM way. */
export const lineKey = (l: TakeoverLine): number => l.ways[0] ?? 0;

/** Purpose: the track power OSM's `electrified` gives; "auto" (the mode's) when OSM does not say. */
export function powerOf(electrified: string): Power {
  if (electrified === "contact_line") return "overhead";
  if (electrified === "rail" || electrified === "4th_rail") return "third_rail";
  if (electrified === "no") return "none";
  return "auto";
}

/** Purpose: the OSM ways the drawing's tracks were taken over from. */
export function takenWays(doc: Network): Set<number> {
  return new Set(doc.tracks.flatMap((t) => t.osm_ways ?? []));
}

/**
 * Purpose: add existing lines to a drawing as tracks.
 * Inputs: the drawing, the lines, the mode for all of them (null: each line's mode proposed from OSM) and the day
 * (YYYY-MM-DD). Output: the new drawing and the new tracks' ids. Each line becomes one track between free ends
 * with its fitted corners and radii, single or double, its power from OSM, sidings and yards as storage tracks;
 * it keeps its OSM ways, nodes, status, what was guessed and how far the fit lies from OSM.
 */
export function takeOver(
  doc: Network,
  lines: readonly TakeoverLine[],
  mode: RailMode | null,
  today: string,
): { doc: Network; ids: number[] } {
  let id = nextId(doc);
  const tracks: Track[] = lines.map((l) => {
    const m = mode ?? l.mode;
    return {
      id: id++,
      name: l.name.slice(0, 120),
      start: { type: "free", x: l.start[0], y: l.start[1] },
      end: { type: "free", x: l.end[0], y: l.end[1] },
      points: l.corners.map((c) => ({
        x: c.x,
        y: c.y,
        ...(c.radius_m > 0 ? { radius_m: Math.round(c.radius_m) } : {}),
        ...(c.level ? { level: c.level } : {}),
      })),
      tracks: l.tracks,
      level: l.level,
      power: powerOf(l.electrified),
      use: l.service === "siding" || l.service === "yard" ? "storage" : "running",
      bed: "auto",
      lead_start_m: 30,
      lead_end_m: 30,
      ...(m !== doc.mode ? { mode: m } : {}),
      existing_track: "keep",
      osm_ways: l.ways,
      osm_source: {
        nodes: l.nodes,
        taken: today,
        status: l.status,
        guessed: l.guessed,
        max_offset_m: Math.round(l.max_offset_m * 10) / 10,
        maxspeed_kmh: l.maxspeed_kmh,
        gauge_mm: l.gauge_mm,
      },
    };
  });
  return { doc: { ...doc, tracks: [...doc.tracks, ...tracks] }, ids: tracks.map((t) => t.id) };
}

/** What a selection of lines holds and how much of it OSM tags, for the preview. */
export interface TakeoverSummary {
  lines: number;
  km: number;
  double: number;
  /** Share of the length with a speed, gauge and power from OSM, 0 to 1. */
  speed: number;
  gauge: number;
  power: number;
  /** Largest distance from OSM to a fitted alignment, m. */
  maxOffset: number;
}

/** Purpose: sum up a selection of lines for the preview. */
export function summary(lines: readonly TakeoverLine[]): TakeoverSummary {
  const len = lines.reduce((s, l) => s + l.length_m, 0);
  const share = (what: string) =>
    len > 0 ? lines.filter((l) => !l.guessed.includes(what)).reduce((s, l) => s + l.length_m, 0) / len : 0;
  return {
    lines: lines.length,
    km: len / 1000,
    double: lines.filter((l) => l.tracks === 2).length,
    speed: share("speed"),
    gauge: share("gauge"),
    power: share("power"),
    maxOffset: lines.reduce((m, l) => Math.max(m, l.max_offset_m), 0),
  };
}
