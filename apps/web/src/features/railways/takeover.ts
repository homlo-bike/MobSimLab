/**
 * Taking existing railways from OpenStreetMap over as project tracks: the lines the engine found
 * (`RailEngine.takeoverLines`) become ordinary tracks, each with the OSM ways it came from, so the OSM background
 * is no longer drawn or joined under it, and a record of what OSM said and what the mode fills in.
 */
import { nextId } from "./doc";
import type { Network, OsmChange, Power, RailMode, TakenTrack, TakeoverLine, Track } from "./types";

/** OSM statuses, in the order the filter shows them. */
export const TAKEOVER_STATUSES = ["active", "construction", "disused", "abandoned", "preserved"] as const;

/** OSM railway kinds the filter offers, in its order. */
export const TAKEOVER_KINDS = ["rail", "narrow_gauge", "light_rail", "tram", "subway"] as const;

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
 * (YYYY-MM-DD), and the project's OSM import they come from (null: not known). Output: the new drawing and the new
 * tracks' ids. Each line becomes one track between free ends with its fitted corners and radii, single or double,
 * its power from OSM, sidings and yards as storage tracks; it keeps its OSM ways, nodes, status, what was guessed,
 * how far the fit lies from OSM, and the marks of its ways and their neighbours for a later OSM import.
 */
export function takeOver(
  doc: Network,
  lines: readonly TakeoverLine[],
  mode: RailMode | null,
  today: string,
  osmImport: string | null = null,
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
        ...(l.marks?.length === l.ways.length ? { marks: l.marks } : {}),
        ...(l.neighbours ? { neighbours: l.neighbours } : {}),
        ...(osmImport ? { osm_import: osmImport } : {}),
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

/** Purpose: the drawing's taken-over tracks, as the change list compares them with a new OSM import. */
export function takenTracks(doc: Network): TakenTrack[] {
  return doc.tracks.flatMap((t) =>
    t.osm_source && t.osm_ways?.length
      ? [
          {
            track: t.id,
            ways: t.osm_ways,
            nodes: t.osm_source.nodes,
            status: t.osm_source.status,
            maxspeed_kmh: t.osm_source.maxspeed_kmh ?? null,
            gauge_mm: t.osm_source.gauge_mm ?? null,
            ...(t.osm_source.marks ? { marks: t.osm_source.marks } : {}),
            ...(t.osm_source.neighbours ? { neighbours: t.osm_source.neighbours } : {}),
          },
        ]
      : [],
  );
}

/**
 * Purpose: whether the project's OSM import was refreshed since a track was taken over or last checked, so the
 * change list should compare them. False while the import is not known.
 */
export function importRefreshed(doc: Network, osmImport: string | null): boolean {
  return (
    osmImport !== null &&
    doc.tracks.some(
      (t) => t.osm_source && t.osm_ways?.length && (t.osm_source.osm_import ?? null) !== osmImport,
    )
  );
}

/**
 * Purpose: the planner has checked the changes OSM made under some taken-over tracks: from now on they are
 * compared with the import as it is now (the marks, neighbours, status, speed and gauge OSM gives now). Nothing
 * else of the tracks changes. Inputs: the drawing, the changes checked, the current import, and whether every
 * taken-over track counts as checked (also those without a change). Output: the new drawing.
 */
export function markChecked(
  doc: Network,
  changes: readonly OsmChange[],
  osmImport: string,
  every = false,
): Network {
  const by = new Map(changes.map((c) => [c.track, c]));
  return {
    ...doc,
    tracks: doc.tracks.map((t) => {
      const c = by.get(t.id);
      if (!t.osm_source) return t;
      if (!c) return every ? { ...t, osm_source: { ...t.osm_source, osm_import: osmImport } } : t;
      return {
        ...t,
        osm_source: {
          ...t.osm_source,
          ...(c.now.status !== undefined ? { status: c.now.status } : {}),
          ...(c.now.maxspeed_kmh !== undefined ? { maxspeed_kmh: c.now.maxspeed_kmh } : {}),
          ...(c.now.gauge_mm !== undefined ? { gauge_mm: c.now.gauge_mm } : {}),
          marks: c.seen.marks,
          neighbours: c.seen.neighbours,
          osm_import: osmImport,
        },
      };
    }),
  };
}

/** The OSM XML of the project's railways, read once per project, import and page; only the latest is kept. */
let railArea: { key: string; xml: Promise<string | null> } | null = null;

/**
 * Purpose: every railway of the project's OSM import as OSM XML (null without an import), read once per key
 * (the project and its import) and kept for the page, since reading a national network takes a moment.
 */
export function railAreaXml(key: string, fetchArea: () => Promise<string | null>): Promise<string | null> {
  if (railArea?.key !== key) {
    const xml = fetchArea();
    const kept = { key, xml };
    xml.catch(() => {
      if (railArea === kept) railArea = null;
    });
    railArea = kept;
  }
  return railArea.xml;
}
