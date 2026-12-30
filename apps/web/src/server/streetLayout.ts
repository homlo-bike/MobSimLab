/**
 * The GIS tab's street setup, for an agent: the streets and junctions of an area as the editor sees them (what
 * OpenStreetMap says: class, lanes, one-way, speed, bridges, tunnels, layers, roundabouts, traffic control), with
 * the project's setups applied, and the editor's changes to a street (lanes, one-way, bus and bike lanes, tram, a
 * custom cross section, peak traffic) or a junction (control, main road, crossings, people walking, signal
 * priority). The streets come from the street-routing engine's `street_infos` and the junctions and lanes from the
 * street geometry engine (osm2streets), as in the editor.
 */
import { tileSpan, tileX, tileY } from "../features/street-lines/tiles";
import { DEFAULT_ID, onePerPlace } from "../features/scenarios/model";
import { loadStreetInfos } from "../features/street-lines/engine";
import type { LonLat } from "../features/street-lines/types";
import type { JunctionGeometry, LaneGeometry, LaneProfile } from "../features/street-setup/lanes";
import {
  controlOf,
  effective,
  isEmpty,
  junctionSetupOf,
  MAX_PEAK_CARS,
  priorityCrossingsOf,
  setJunction,
  upsert,
  verdicts,
  type JunctionPatch,
} from "../features/street-setup/model";
import {
  MAX_WIDTH,
  MIN_WIDTH,
  ROAD_USERS,
  SECTION_KINDS,
  STYLES,
  template,
  TEMPLATES,
  totalWidth,
  type TemplateId,
} from "../features/street-setup/sections";
import type {
  JunctionControl,
  JunctionSetup,
  Section,
  StreetInfo,
  StreetSetup,
  TramShare,
} from "../features/street-setup/types";
import { StreetGeometry } from "../wasm/street-geometry/street_geometry_wasm.js";

/** Most street tiles (zoom 14, about 2.4 km across) one read or change loads. */
export const MAX_LAYOUT_TILES = 16;
/** Most streets and junctions given back by one read. */
export const MAX_LISTED = 1500;

/** The street tiles an agent's read or change loads. */
export interface StreetTileSource {
  streetTile(x: number, y: number): Promise<string>;
}

/** What an agent asks of the street setup. */
export type StreetLayoutAsk =
  | { action: "read"; bbox: [number, number, number, number]; include_lanes?: boolean }
  | ({
      action: "set_street";
      way: number;
      at: LonLat;
      template?: TemplateId;
      reset?: boolean;
    } & Omit<Partial<StreetSetup>, "way" | "name" | "at">)
  | ({ action: "set_junction"; at: LonLat; reset?: boolean } & JunctionPatch);

/** One street as the agent reads it. */
export interface StreetRead {
  way: number;
  name: string;
  class: string;
  main_road: boolean;
  /** What OpenStreetMap says. */
  osm: {
    oneway: boolean;
    lanes: number | null;
    width_m: number | null;
    maxspeed_kmh: number | null;
    bus_lane: boolean;
    bike_lane: boolean;
    tram: boolean;
  };
  bridge: boolean;
  tunnel: boolean;
  layer: number;
  roundabout: boolean;
  length_m: number;
  /** A point on the street, to name it in a change. */
  at: LonLat;
  /** The project's setup of the street, when it has one. */
  setup: StreetSetup | null;
  /** The street as the engines take it: the setup's values, else OpenStreetMap's. */
  effective: {
    oneway: boolean;
    traffic_lanes: number;
    bus_lane: boolean;
    bike_lane: boolean;
    separated: boolean;
    tram: TramShare | null;
    cars_morning_peak: number;
    cars_evening_peak: number;
  };
  /** The editor's notes on buses, trams, cyclists and cars, for streets with a setup. */
  verdicts?: { level: string; who: string; text: string }[];
  /** The lanes left to right looking along the way (`include_lanes`). */
  lanes?: { kind: string; dir: string; width_m: number }[];
}

/** One junction as the agent reads it. */
export interface JunctionRead {
  nodes: number[];
  ways: number[];
  /** Streets meeting there by name. */
  streets: string[];
  at: LonLat;
  /** At least three roads meet: it may have traffic control. */
  crossing: boolean;
  structure: string;
  roundabout: boolean;
  osm_control: JunctionControl;
  osm_zebra: boolean;
  control: JunctionControl;
  priority_crossings: boolean;
  setup: JunctionSetup | null;
}

/** What a read gives. */
export interface StreetLayoutRead {
  streets: StreetRead[];
  junctions: JunctionRead[];
  driving_side: "right" | "left";
  /** Set when more were in the area than listed. */
  truncated: boolean;
}

/** What a change gives: the document to save, and the street or junction as it is now. */
export interface StreetLayoutChange {
  target: "street-setups" | "junction-setups";
  doc: StreetSetup[] | JunctionSetup[];
  street?: StreetRead;
  junction?: JunctionRead;
}

const round = (v: number, d = 1) => Math.round(v * 10 ** d) / 10 ** d;

/** Purpose: metres between two points (equirectangular; fine at street scale). */
function metres(a: LonLat, b: LonLat): number {
  const k = Math.cos((((a[1] + b[1]) / 2) * Math.PI) / 180);
  return Math.hypot((b[0] - a[0]) * k, b[1] - a[1]) * 111_320;
}

/** Purpose: the zoom-14 street tiles covering a box, refused past `MAX_LAYOUT_TILES`. */
export function tilesOf([w, s, e, n]: [number, number, number, number]): [number, number][] {
  if (!(w < e && s < n))
    throw new Error("bbox must be [west, south, east, north] with west < east and south < north");
  const {
    range: [x0, x1, y0, y1],
    count,
  } = tileSpan([w, s, e, n]);
  if (count > MAX_LAYOUT_TILES)
    throw new Error(
      `the area covers ${count} street tiles, more than the ${MAX_LAYOUT_TILES} one read loads (about 4 × 4 km at mid latitudes); read it in smaller boxes`,
    );
  const out: [number, number][] = [];
  for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) out.push([x, y]);
  return out;
}

/** Purpose: the ways OpenStreetMap tags as a roundabout or circular junction, from a tile's XML. */
function roundabouts(xml: string): Set<number> {
  const out = new Set<number>();
  for (const m of xml.matchAll(/<way id="(\d+)"[^>]*>([\s\S]*?)<\/way>/g))
    if (/<tag k="junction" v="(roundabout|circular|mini_roundabout)"\s*\/>/.test(m[2]!))
      out.add(Number(m[1]));
  return out;
}

/** Purpose: the middle of a flat ring `[lon, lat, …]`. */
export function middle(ring: readonly number[]): LonLat {
  let x = 0;
  let y = 0;
  const n = Math.max(1, ring.length / 2);
  for (let i = 0; i + 1 < ring.length; i += 2) {
    x += ring[i]!;
    y += ring[i + 1]!;
  }
  return [round(x / n, 7), round(y / n, 7)];
}

/** Everything a read or change loads: the tiles' streets, lanes and junctions with the setups applied. */
export interface Loaded {
  infos: Map<number, StreetInfo>;
  rounds: Set<number>;
  geometry: LaneGeometry | null;
}

/** Purpose: load the street tiles and build what the editor shows from them. */
export async function load(
  tiles: [number, number][],
  setups: readonly StreetSetup[],
  side: "right" | "left",
  api: StreetTileSource,
): Promise<Loaded> {
  const xml: string[] = [];
  let next = 0;
  const worker = async () => {
    while (next < tiles.length) {
      const [x, y] = tiles[next++]!;
      xml.push(await api.streetTile(x, y));
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, tiles.length) }, worker));
  const parse = await loadStreetInfos();
  const infos = new Map<number, StreetInfo>();
  const rounds = new Set<number>();
  for (const t of xml) {
    for (const i of parse(t)) if (!infos.has(i.way)) infos.set(i.way, i);
    for (const w of roundabouts(t)) rounds.add(w);
  }
  const g = new StreetGeometry();
  try {
    for (const t of xml) g.add_osm(t);
    const geometry = g.ready() ? (JSON.parse(g.build(JSON.stringify(setups), side)) as LaneGeometry) : null;
    return { infos, rounds, geometry };
  } finally {
    g.free();
  }
}

/** Purpose: a street as the agent reads it. */
function streetOf(info: StreetInfo, l: Loaded, setups: readonly StreetSetup[], lanes: boolean): StreetRead {
  const setup = setups.find((s) => s.way === info.way) ?? null;
  const e = effective(info, setup ?? undefined);
  const len = info.coords.slice(1).reduce((a, c, i) => a + metres(info.coords[i]!, c), 0);
  const mid = info.coords[Math.floor(info.coords.length / 2)] ?? info.coords[0]!;
  const out: StreetRead = {
    way: info.way,
    name: info.name,
    class: info.class,
    main_road: info.main_road,
    osm: {
      oneway: info.oneway,
      lanes: info.lanes,
      width_m: info.width_m,
      maxspeed_kmh: info.maxspeed_kmh,
      bus_lane: info.bus_lane,
      bike_lane: info.bike_lane,
      tram: info.tram,
    },
    bridge: info.bridge ?? false,
    tunnel: info.tunnel ?? false,
    layer: info.layer ?? 0,
    roundabout: l.rounds.has(info.way),
    length_m: Math.round(len),
    at: [round(mid[0], 7), round(mid[1], 7)],
    setup,
    effective: {
      oneway: e.oneway,
      traffic_lanes: e.trafficLanes,
      bus_lane: e.busLane,
      bike_lane: e.bikeLane,
      separated: e.separated,
      tram: e.tram,
      cars_morning_peak: e.carsMorningPeak,
      cars_evening_peak: e.carsEveningPeak,
    },
  };
  if (setup) out.verdicts = verdicts(info, e).map((v) => ({ level: v.level, who: v.who, text: v.text }));
  if (lanes) {
    const road = l.geometry?.roads.find((r) => r.way === info.way);
    if (road)
      out.lanes = road.lanes.map((x: LaneProfile) => ({ kind: x.kind, dir: x.dir, width_m: round(x.width) }));
  }
  return out;
}

/** Purpose: a junction as the agent reads it. */
function junctionOf(j: JunctionGeometry, l: Loaded, setups: readonly JunctionSetup[]): JunctionRead {
  const setup = junctionSetupOf(setups, j.nodes) ?? null;
  const osm: JunctionControl = j.osm_control ?? (j.signals ? "signals" : "none");
  const names = [...new Set(j.ways.map((w) => l.infos.get(w)?.name ?? "").filter(Boolean))];
  return {
    nodes: j.nodes,
    ways: j.ways,
    streets: names,
    at: middle(j.ring),
    crossing: j.crossing,
    structure: j.structure ?? "ground",
    roundabout: j.ways.some((w) => l.rounds.has(w)),
    osm_control: osm,
    osm_zebra: j.osm_zebra ?? false,
    control: controlOf(setup ?? undefined, osm),
    priority_crossings: priorityCrossingsOf(setup ?? undefined, j.osm_zebra ?? false),
    setup,
  };
}

/** Purpose: the junction nearest a point (within 60 m), with traffic control possible. */
export function nearestJunction(l: Loaded, at: LonLat): JunctionGeometry {
  let best: JunctionGeometry | null = null;
  let d = Infinity;
  for (const j of l.geometry?.junctions ?? []) {
    if (!j.crossing) continue;
    const m = metres(middle(j.ring), at);
    if (m < d) [best, d] = [j, m];
  }
  if (!best || d > 60)
    throw new Error(
      "no junction where three or more roads meet within 60 m of at: give a point at the junction",
    );
  return best;
}

/** Purpose: check a custom cross section as the section editor allows it. */
function checkSections(sections: readonly Section[]): Section[] {
  if (!sections.length) throw new Error("a cross section needs at least one section");
  if (sections.length > 30) throw new Error("a cross section has at most 30 sections");
  return sections.map((s, i) => {
    const where = `section ${i + 1}`;
    if (!SECTION_KINDS.includes(s.kind))
      throw new Error(`${where}: kind must be one of ${SECTION_KINDS.join(", ")}`);
    if (!(s.width >= MIN_WIDTH && s.width <= MAX_WIDTH))
      throw new Error(`${where}: width must be ${MIN_WIDTH} to ${MAX_WIDTH} m`);
    const out: Section = { kind: s.kind, width: round(s.width, 2) };
    if (s.kind === "lane") {
      const users = [...new Set(s.users ?? [])];
      if (!users.length || users.some((u) => !ROAD_USERS.includes(u)))
        throw new Error(`${where}: a lane needs users from ${ROAD_USERS.join(", ")}`);
      out.users = users;
      out.dir = s.dir ?? null;
    } else if (s.style != null) {
      const styles = STYLES[s.kind] ?? [];
      if (!styles.includes(s.style))
        throw new Error(`${where}: style must be one of ${styles.join(", ") || "none for this kind"}`);
      out.style = s.style;
    }
    return out;
  });
}

/**
 * Purpose: read the streets and junctions in a box as the street setup editor shows them.
 * Output: the streets (named roads and the rest the editor lists) and the junctions, at most `MAX_LISTED` each.
 */
export async function readLayout(
  ask: Extract<StreetLayoutAsk, { action: "read" }>,
  setups: readonly StreetSetup[],
  junctions: readonly JunctionSetup[],
  side: "right" | "left",
  api: StreetTileSource,
): Promise<StreetLayoutRead> {
  const l = await load(tilesOf(ask.bbox), setups, side, api);
  const [w, s, e, n] = ask.bbox;
  const inside = ([x, y]: LonLat) => x >= w && x <= e && y >= s && y <= n;
  const streets = [...l.infos.values()].filter((i) => i.coords.some(inside));
  const js = (l.geometry?.junctions ?? []).filter((j) => inside(middle(j.ring)));
  return {
    streets: streets.slice(0, MAX_LISTED).map((i) => streetOf(i, l, setups, ask.include_lanes ?? false)),
    junctions: js.slice(0, MAX_LISTED).map((j) => junctionOf(j, l, junctions)),
    driving_side: side,
    truncated: streets.length > MAX_LISTED || js.length > MAX_LISTED,
  };
}

/**
 * Purpose: change a street's or a junction's setup as the editor does. Output: the whole setups document to save,
 * and the street or junction as it is now. Where scenarios set up the same street or junction apart, the base
 * scenario's setup is changed. Throws with a message for the agent.
 */
export async function changeLayout(
  ask: Exclude<StreetLayoutAsk, { action: "read" }>,
  allSetups: readonly StreetSetup[],
  allJunctions: readonly JunctionSetup[],
  side: "right" | "left",
  api: StreetTileSource,
  base: string = DEFAULT_ID,
): Promise<StreetLayoutChange> {
  // One setup per street and junction, as the read shows them; the other scenarios' own are saved as they were.
  const setups = onePerPlace("street-setups", allSetups, base);
  const junctions = onePerPlace("junction-setups", allJunctions, base);
  const withOthers = <T>(doc: T[], all: readonly T[], used: readonly T[]): T[] => {
    if (all === used) return doc;
    const kept = new Set(used);
    return [...doc, ...all.filter((x) => !kept.has(x))];
  };
  const [x, y] = [tileX(ask.at[0]), tileY(ask.at[1])];
  const tiles: [number, number][] = [];
  for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) tiles.push([x + dx, y + dy]);
  if (ask.action === "set_street") {
    const l0 = await load(tiles, setups, side, api);
    const info = l0.infos.get(ask.way);
    if (!info)
      throw new Error(`no street ${ask.way} near at: read_street_layout lists the streets and their ways`);
    const old = setups.find((s) => s.way === ask.way);
    // A setup started over stays in the scenarios it belongs to.
    const members = (old as { scenarios?: string[] } | undefined)?.scenarios;
    const fresh: StreetSetup = { way: ask.way, ...(members ? { scenarios: members } : {}) };
    let next: StreetSetup = ask.reset ? fresh : { ...(old ?? fresh) };
    const set = <K extends keyof StreetSetup>(k: K, v: StreetSetup[K] | undefined) => {
      if (v !== undefined) next = { ...next, [k]: v };
    };
    set("oneway", ask.oneway);
    if (
      ask.traffic_lanes != null &&
      !(Number.isInteger(ask.traffic_lanes) && ask.traffic_lanes >= 0 && ask.traffic_lanes <= 8)
    )
      throw new Error("traffic_lanes must be a whole number from 0 to 8");
    set("traffic_lanes", ask.traffic_lanes);
    set("bus_lane", ask.bus_lane);
    set("bike_lane", ask.bike_lane);
    set("separated", ask.separated);
    set("tram", ask.tram);
    for (const k of ["cars_morning_peak", "cars_evening_peak"] as const) {
      const v = ask[k];
      if (v != null && !(v >= 0 && v <= MAX_PEAK_CARS)) throw new Error(`${k} must be 0 to ${MAX_PEAK_CARS}`);
      set(k, v == null ? v : Math.round(v));
    }
    if (ask.template) {
      if (!TEMPLATES.includes(ask.template))
        throw new Error(`template must be one of ${TEMPLATES.join(", ")}`);
      next = { ...next, sections: template(ask.template) };
    }
    if (ask.sections !== undefined)
      next = { ...next, sections: ask.sections ? checkSections(ask.sections) : null };
    if (next.sections && totalWidth(next.sections) > 120)
      throw new Error("the cross section is wider than 120 m");
    next = { ...next, name: info.name, at: info.coords[Math.floor(info.coords.length / 2)] ?? ask.at };
    const doc = upsert(setups, next);
    const l = isEmpty(next) && !old ? l0 : await load(tiles, doc, side, api);
    return {
      target: "street-setups",
      doc: withOthers(doc, allSetups, setups),
      street: streetOf(info, l, doc, true),
    };
  }
  const l0 = await load(tiles, setups, side, api);
  const j = nearestJunction(l0, ask.at);
  const names = [...new Set(j.ways.map((w) => l0.infos.get(w)?.name ?? "").filter(Boolean))];
  const place = {
    nodes: j.nodes,
    lonlat: middle(j.ring),
    ...(names.length ? { name: names.join(" / ") } : {}),
  };
  if (ask.main && ask.main.some((w) => !j.ways.includes(w)))
    throw new Error(`main must name ways of this junction: ${j.ways.join(", ")}`);
  if (
    ask.pedestrians_per_hour != null &&
    !(ask.pedestrians_per_hour >= 0 && ask.pedestrians_per_hour <= 20_000)
  )
    throw new Error("pedestrians_per_hour must be 0 to 20000");
  const patch: JunctionPatch = ask.reset
    ? {
        control: null,
        main: null,
        priority_crossings: null,
        pedestrians_per_hour: null,
        signal_priority: null,
      }
    : {
        ...(ask.control !== undefined ? { control: ask.control } : {}),
        ...(ask.main !== undefined ? { main: ask.main } : {}),
        ...(ask.priority_crossings !== undefined ? { priority_crossings: ask.priority_crossings } : {}),
        ...(ask.pedestrians_per_hour !== undefined ? { pedestrians_per_hour: ask.pedestrians_per_hour } : {}),
        ...(ask.signal_priority !== undefined ? { signal_priority: ask.signal_priority } : {}),
      };
  // The setup changed stays in the scenarios it belongs to.
  const own = (junctionSetupOf(junctions, j.nodes) as { scenarios?: string[] } | undefined)?.scenarios;
  const doc = setJunction(junctions, place, patch).map((x) =>
    own && x.nodes === place.nodes ? { ...x, scenarios: own } : x,
  );
  return {
    target: "junction-setups",
    doc: withOthers(doc, allJunctions, junctions),
    junction: junctionOf(j, l0, doc),
  };
}
