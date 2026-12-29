/**
 * Taking existing railways from OpenStreetMap over as project tracks: the lines the engine found
 * (`RailEngine.takeoverLines`) become ordinary tracks, each with the OSM ways it came from, so the OSM background
 * is no longer drawn or joined under it, and a record of what OSM said and what the mode fills in. With stations
 * and switches, the engine's plan (`RailEngine.takeoverPlan`) also gives the stations and switches OSM has on
 * them, and the tracks are cut at the stations and start at the switches.
 */
import { fallbackStationName, nextId } from "./doc";
import type {
  Anchor,
  Network,
  OsmChange,
  Power,
  RailMode,
  RailView,
  Slip,
  Station,
  Switch,
  TakenTrack,
  TakeoverEnd,
  TakeoverLine,
  TakeoverPlan,
  Track,
  TurnoutOption,
} from "./types";

/** OSM statuses, in the order the filter shows them. */
export const TAKEOVER_STATUSES = ["active", "construction", "disused", "abandoned", "preserved"] as const;

/** OSM railway kinds the filter offers, in its order. */
export const TAKEOVER_KINDS = ["rail", "narrow_gauge", "light_rail", "tram", "subway"] as const;

/**
 * Purpose: a line's identity across runs of the engine (the same OSM data gives the same key). One OSM way cut at
 * junctions gives several lines that start with the same way, so the key comes from the line's first way and its
 * first and last OSM edges, which no other line shares: a whole number below 2^53.
 */
export function lineKey(l: TakeoverLine): number {
  const n = l.nodes;
  const text = `${l.ways[0] ?? 0}:${n[0] ?? 0}:${n[1] ?? 0}:${n[n.length - 2] ?? 0}:${n[n.length - 1] ?? 0}`;
  // cyrb53: two 32-bit FNV-like halves folded into 53 bits.
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return 4294967296 * (2097151 & h2) + (h1 >>> 0);
}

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

/** Purpose: an OSM edge between two nodes, either way round. */
const edge = (a: number, b: number) => (a < b ? `${a}-${b}` : `${b}-${a}`);

/**
 * Purpose: whether lines on offer are taken over already. A line is taken when a track has any of its OSM edges
 * (node to node): one OSM way cut at junctions gives several lines, and taking one must not hide the others. A
 * track without its OSM nodes counts its whole ways as taken. Input: the drawing. Output: the test for a line.
 */
export function takenTest(doc: Network): (l: TakeoverLine) => boolean {
  const edges = new Set<string>();
  const ways = new Set<number>();
  for (const t of doc.tracks) {
    const n = t.osm_source?.nodes;
    if (n && n.length >= 2) for (let i = 0; i + 1 < n.length; i++) edges.add(edge(n[i]!, n[i + 1]!));
    else for (const w of t.osm_ways ?? []) ways.add(w);
  }
  const has = (n: readonly number[] | undefined) => {
    if (!n) return false;
    for (let i = 0; i + 1 < n.length; i++) if (edges.has(edge(n[i]!, n[i + 1]!))) return true;
    return false;
  };
  return (l) => l.ways.some((w) => ways.has(w)) || has(l.nodes) || has(l.nodes_other);
}

/** Purpose: a line's track as taken over (id, ends, corners, level and nodes still to be set by the caller). */
function lineTrack(
  l: TakeoverLine,
  m: RailMode,
  doc: Network,
  today: string,
  osmImport: string | null,
): Omit<Track, "id"> {
  return {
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
    // An abandoned railway comes in as abandoned track: drawn, with no trains, checks or cost.
    existing_track: l.status === "abandoned" ? "abandoned" : "keep",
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
}

/**
 * Purpose: add existing lines to a drawing as tracks.
 * Inputs: the drawing, the lines, the mode for all of them (null: each line's mode proposed from OSM) and the day
 * (YYYY-MM-DD), and the project's OSM import they come from (null: not known). Output: the new drawing and the new
 * tracks' ids. Each line becomes one track between free ends with its fitted corners and radii, single or double,
 * its power from OSM, sidings and yards as storage tracks, abandoned lines as abandoned track; it keeps its OSM ways, nodes, status, what was guessed,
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
  const tracks: Track[] = lines.map((l) => ({
    id: id++,
    ...lineTrack(l, mode ?? l.mode, doc, today, osmImport),
  }));
  return { doc: { ...doc, tracks: [...doc.tracks, ...tracks] }, ids: tracks.map((t) => t.id) };
}

/** What a take-over with stations and switches made, for the planner's note. */
export interface TakeoverMade {
  stations: number;
  switches: number;
  /** Names (or OSM node ids) of the stations left out for want of room between switches. */
  leftOut: string[];
}

/**
 * Purpose: add existing lines to a drawing as tracks with the stations and switches OSM has on them.
 * Inputs: the drawing, the lines, the engine's plan for them (`RailEngine.takeoverPlan`), the mode for all (null:
 * each line's own), the day (YYYY-MM-DD), the project's OSM import they come from (null: not known), and the
 * project's turnout for a mode (null: the plan's, the mode's default) and the mode's catalogue of turnouts. Output: the new drawing, the new tracks' ids and what was made. Each planned track is its line's
 * track ({@link takeOver}) with the plan's ends, corners, level and nodes; stations are named from OSM (or given a
 * free name), count as existing structures and carry the line's mode; switches sit on the planned tracks, and the
 * two turnouts of an OSM three-way switch are marked for the planner to check. Where OSM's switches lie closer
 * together than the turnout is long, a shorter turnout of the catalogue that fits is used ({@link fitTurnouts}).
 */
export function takeOverWithPlan(
  doc: Network,
  lines: readonly TakeoverLine[],
  plan: TakeoverPlan,
  mode: RailMode | null,
  today: string,
  osmImport: string | null = null,
  turnoutFor: (m: RailMode) => string | null = () => null,
  turnoutsFor: (m: RailMode) => readonly TurnoutOption[] = () => [],
): { doc: Network; ids: number[]; made: TakeoverMade } {
  let id = nextId(doc);
  const names: string[] = [];
  const stations: Station[] = plan.stations.map((s) => {
    const name = (s.name || fallbackStationName(doc, names)).slice(0, 120);
    names.push(name);
    const m = mode ?? s.mode;
    return {
      id: id++,
      name,
      x: s.x,
      y: s.y,
      rotation_deg: Math.round(s.rotation_deg * 100) / 100,
      level: s.level,
      side_platforms: s.side_platforms,
      island_platforms: s.island_platforms,
      platform_length_m: s.platform_length_m,
      ...(m !== doc.mode ? { mode: m } : {}),
      existing: true,
    };
  });
  const trackIds = plan.tracks.map(() => id++);
  const switchIds = plan.switches.map(() => id++);
  const anchor = (e: TakeoverEnd): Anchor =>
    e.type === "free"
      ? { type: "free", x: e.x, y: e.y }
      : e.type === "station"
        ? { type: "station", station: stations[e.station]!.id, end: e.end, tracks: e.tracks }
        : { type: "switch", switch: switchIds[e.switch]!, leg: 0 };
  const tracks: Track[] = plan.tracks.flatMap((p, i) => {
    const l = lines[p.line];
    if (!l) return [];
    const t = lineTrack(l, mode ?? l.mode, doc, today, osmImport);
    return [
      {
        ...t,
        id: trackIds[i]!,
        start: anchor(p.start),
        end: anchor(p.end),
        points: p.corners.map((c) => ({
          x: c.x,
          y: c.y,
          ...(c.radius_m > 0 ? { radius_m: Math.round(c.radius_m) } : {}),
          ...(c.level ? { level: c.level } : {}),
        })),
        level: p.level,
        osm_source: { ...t.osm_source!, nodes: p.nodes.length ? p.nodes : l.nodes },
      },
    ];
  });
  const switches: Switch[] = plan.switches.map((w, i) => {
    const on = plan.tracks[w.track];
    const l = on ? lines[on.line] : undefined;
    return {
      id: switchIds[i]!,
      kind: w.kind,
      track: trackIds[w.track]!,
      s: Math.max(0, Math.round(w.s * 10) / 10),
      element: turnoutFor(mode ?? l?.mode ?? doc.mode) ?? w.element,
      side: w.side,
      direction: w.direction,
      flip: w.flip,
      ...(w.three_way ? { osm_three_way: true } : {}),
    };
  });
  const modeOf = new Map(
    plan.switches.map((w, i) => {
      const on = plan.tracks[w.track];
      return [switchIds[i]!, mode ?? (on ? lines[on.line]?.mode : undefined) ?? doc.mode] as const;
    }),
  );
  const fitted = fitTurnouts(switches, (w) => turnoutsFor(modeOf.get(w.id) ?? doc.mode));
  return {
    doc: {
      ...doc,
      stations: [...doc.stations, ...stations],
      tracks: [...doc.tracks, ...tracks],
      switches: [...doc.switches, ...fitted],
    },
    ids: tracks.map((t) => t.id),
    made: { stations: stations.length, switches: switches.length, leftOut: plan.stations_left_out },
  };
}

/** Purpose: where a turnout lies along its track (m): from its start to its end, the way it faces. */
const turnoutSpan = (w: Switch, length: number): [number, number] =>
  w.direction < 0 ? [w.s - length, w.s] : [w.s, w.s + length];

/**
 * Purpose: turnouts that fit between OSM's switches. OSM places every switch where it is, often 10 to 30 m apart
 * in a station throat or yard, where a main-line turnout (33 m) overlapped its neighbour: 16 "Two switches
 * overlap" after taking Damascus Qadam over (O24).
 * Inputs: the switches as planned, the turnout catalogue of each one's mode, and the ids of the switches that may
 * change (absent: all). Output: the switches, each turnout that may change and overlaps a neighbour on its track
 * with the longest turnout of the catalogue that overlaps none (the shortest when none fits); the rest as they
 * were. A switch that may not change still counts as a neighbour: the planner's own choice of turnout is kept even
 * where it overlaps (SYR-B9: a take-over swapped a planner's long turnout elsewhere for a short one).
 */
export function fitTurnouts(
  switches: readonly Switch[],
  catalogue: (w: Switch) => readonly TurnoutOption[],
  only: ReadonlySet<number> | null = null,
): Switch[] {
  const out = switches.map((w) => ({ ...w }));
  const lengthOf = (w: Switch) => catalogue(w).find((o) => o.id === w.element)?.total_length_m ?? 0;
  const overlaps = (w: Switch, length: number) => {
    const [a, b] = turnoutSpan(w, length);
    return out.some((o) => {
      if (o === w || o.track !== w.track) return false;
      const [c, d] = turnoutSpan(o, lengthOf(o));
      return a < d - 0.05 && c < b - 0.05;
    });
  };
  for (const w of out) {
    if (w.kind !== "turnout" || (only && !only.has(w.id)) || !overlaps(w, lengthOf(w))) continue;
    const options = catalogue(w)
      .filter((o) => o.total_length_m != null && o.total_length_m > 0)
      .sort((x, y) => y.total_length_m! - x.total_length_m!);
    const fit = options.find((o) => !overlaps(w, o.total_length_m!)) ?? options[options.length - 1];
    if (fit) w.element = fit.id;
  }
  return out;
}

/**
 * Purpose: the slips OSM tags at diamond crossings, once a build has found the crossings: each goes into the
 * diamond within 15 m of its node where both tracks are single, with the catalogue's single or double slip for the
 * crossing's mode (else the first of that kind). Output: the slips to add (none for crossings that have one).
 */
export function slipsAt(
  view: Pick<RailView, "crossings" | "slip_elements" | "slips">,
  pending: readonly TakeoverPlan["slips"][number][],
): Slip[] {
  const out: Slip[] = [];
  const used = new Set(view.slips.map((s) => s.crossing));
  for (const p of pending) {
    const kx = 111_320 * Math.cos((p.lonlat[1] * Math.PI) / 180);
    const near = view.crossings
      .filter((c) => c.kind === "diamond" && c.single_tracks && !used.has(c.id))
      .map((c) => ({
        c,
        d: Math.hypot((c.lonlat[0] - p.lonlat[0]) * kx, (c.lonlat[1] - p.lonlat[1]) * 110_574),
      }))
      .filter((x) => x.d <= 15)
      .sort((a, b) => a.d - b.d)[0];
    if (!near) continue;
    const kind = p.double ? "double_slip" : "single_slip";
    const of = view.slip_elements.filter((e) => e.element === kind);
    const el = of.find((e) => e.typical_modes.includes(near.c.modes[0])) ?? of[0];
    if (!el) continue;
    used.add(near.c.id);
    out.push({ crossing: near.c.id, element: el.id, ...(p.double ? {} : { side: 0 }) });
  }
  return out;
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
