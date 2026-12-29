import { Inject, Injectable, Optional } from "@nestjs/common";
import { sql } from "kysely";
import { DATABASE, type Database } from "../db/database";
import { ProjectDataCache } from "../projects/data-cache";
import { type DemTile, decodeValuesAsync, sample, tileBounds } from "./dem-tiles";
import { boxMeetsPolygons } from "../projects/area-polygons";
import { GeodataService, importPolygons, type ImportRun } from "./geodata.service";
import { type Box, ToolError } from "./osm-tools";

/** At most this many railway ways go into one overview answer. */
const RAIL_LINES_MAX = 50_000;
/** At most this many streets in one street overview answer. */
const ROAD_WAYS_MAX = 60_000;
/** Street classes of the street overview, as the street tiles hold them (street-network.service ROAD_CLASSES). */
const OVERVIEW_ROAD_CLASSES = [
  "motorway",
  "motorway_link",
  "trunk",
  "trunk_link",
  "primary",
  "primary_link",
  "secondary",
  "secondary_link",
  "tertiary",
  "tertiary_link",
  "unclassified",
  "residential",
  "living_street",
  "service",
  "road",
  "busway",
  "bus_guideway",
  "pedestrian",
];

/** Purpose: text safe inside an XML attribute. */
const xmlAttr = (v: string) =>
  v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/**
 * Purpose: streets as OSM XML the street parser reads (crates/street-routing `street_infos`): each way with its tags
 * and its shape, its points as nodes with made-up negative ids (shared where two ways meet at the same point). For
 * drawing street lines only: routing and lanes read the real tiles.
 */
export function overviewXml(
  ways: readonly { id: number; tags: Record<string, string>; coords: number[][] }[],
): string {
  const ids = new Map<string, number>();
  const nodes: string[] = [];
  const body: string[] = [];
  for (const w of ways) {
    const keys = w.coords.map(([lon, lat]) => `${lon},${lat}`).filter((k, i, a) => i === 0 || a[i - 1] !== k);
    if (keys.length < 2) continue;
    const refs = keys.map((k) => {
      let id = ids.get(k);
      if (id === undefined) {
        id = -(ids.size + 1);
        ids.set(k, id);
        const [lon, lat] = k.split(",");
        nodes.push(`<node id="${id}" lat="${lat}" lon="${lon}"/>`);
      }
      return id;
    });
    body.push(
      `<way id="${w.id}">${refs.map((r) => `<nd ref="${r}"/>`).join("")}` +
        Object.entries(w.tags)
          .map(([k, v]) => `<tag k="${xmlAttr(k)}" v="${xmlAttr(String(v))}"/>`)
          .join("") +
        `</way>`,
    );
  }
  return `<?xml version="1.0" encoding="UTF-8"?>\n<osm version="0.6" generator="MobSimLab">${nodes.join("")}${body.join("")}</osm>\n`;
}

/** Railway kinds of a line in use (crates/rail-design `existing`). */
const RAIL_KINDS = new Set(["rail", "light_rail", "tram", "subway", "narrow_gauge", "monorail", "funicular"]);

/**
 * Purpose: a railway way's kind and status from its `railway` value and, for a line not in use, the value of its
 * status key (`disused=light_rail`), as `rail_from_osm` reads them for the railway tiles.
 */
export function railKind(railway: string, was: string | null): { kind: string; status: string } {
  if (RAIL_KINDS.has(railway)) return { kind: railway, status: "active" };
  return { kind: was && RAIL_KINDS.has(was) ? was : "rail", status: railway };
}

/** One railway way of the overview of existing railways (`railLines`). */
export interface RailLine {
  type: "Feature";
  geometry: { type: "LineString"; coordinates: [number, number][] };
  properties: {
    /** The railway's kind (`rail`, `tram`…); for a line not in use, the kind it has or had (`rail` when not said). */
    kind: string;
    /** `active`, `construction`, `disused`, `abandoned` or `preserved`, as the railway tiles' lines have. */
    status: string;
    name: string | null;
    service: string | null;
    usage: string | null;
    way: number;
  };
}

/**
 * Reads a project's imported OpenStreetMap data and elevation for the features that used to ask Overpass and
 * the GLO-30 bucket directly: street, walk and railway tiles, buildings, places, water, and terrain heights.
 * Each reader answers null when the project has no import covering the request, and the caller then falls back
 * to the live source. Answers are in the shapes the live readers produce: OSM XML cut from the project's
 * extract, or Overpass-style JSON elements built from the `geo.osm_*` tables, so the existing parsers serve both.
 */

/** An Overpass JSON element (`out tags geom` / `out tags center`). */
export interface OverpassLikeElement {
  type: "node" | "way" | "relation";
  id: number;
  tags: Record<string, string>;
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  geometry?: { lat: number; lon: number }[];
  members?: { type: "way"; role: "outer" | "inner" | ""; geometry: { lat: number; lon: number }[] }[];
}

type Pos = [number, number];
type GeoJson =
  | { type: "Point"; coordinates: Pos }
  | { type: "LineString"; coordinates: Pos[] }
  | { type: "Polygon"; coordinates: Pos[][] }
  | { type: "MultiPolygon"; coordinates: Pos[][][] }
  | { type: "MultiLineString"; coordinates: Pos[][] }
  | { type: "GeometryCollection"; geometries: GeoJson[] };

const TYPE: Record<string, OverpassLikeElement["type"]> = { N: "node", W: "way", R: "relation" };
const geom = (ring: Pos[]) => ring.map(([lon, lat]) => ({ lat, lon }));

/**
 * Purpose: an Overpass-style element from one imported row. A way's polygon becomes its ring; a relation's
 * polygons become outer and inner members; a line becomes the way's geometry; a point a node.
 */
export function toElement(
  osmType: string,
  osmId: string | number,
  tags: Record<string, string> | null,
  g: GeoJson,
  center?: Pos,
): OverpassLikeElement | null {
  const type = TYPE[osmType.trim().toUpperCase()] ?? "way";
  const base = { type, id: Number(osmId), tags: tags ?? {} } as OverpassLikeElement;
  if (center) base.center = { lon: center[0], lat: center[1] };
  switch (g.type) {
    case "Point":
      return { ...base, lon: g.coordinates[0], lat: g.coordinates[1] };
    case "LineString":
      return { ...base, geometry: geom(g.coordinates) };
    case "MultiLineString":
      return { ...base, geometry: geom(g.coordinates.flat()) };
    case "Polygon":
    case "MultiPolygon": {
      const polys = g.type === "Polygon" ? [g.coordinates] : g.coordinates;
      if (type === "way" && polys.length === 1) return { ...base, geometry: geom(polys[0]![0]!) };
      return {
        ...base,
        type: "relation",
        members: polys.flatMap((rings) =>
          rings.map((r, i) => ({
            type: "way" as const,
            role: i === 0 ? ("outer" as const) : ("inner" as const),
            geometry: geom(r),
          })),
        ),
      };
    }
    default:
      return null;
  }
}

/** Purpose: whether box `outer` holds box `inner`. */
export function holds(outer: readonly number[], inner: readonly number[]): boolean {
  return outer[0]! <= inner[0]! && outer[1]! <= inner[1]! && outer[2]! >= inner[2]! && outer[3]! >= inner[3]!;
}

/**
 * Purpose: the part of box `inner` inside box `outer`, or null when they do not overlap. A box that pokes out of
 * the project's import is answered from the import for the part it covers: the import is the planner's chosen
 * data, and a request just past its edge (a margin around a schematic, a street tile at the edge) must not turn
 * into a request to the public Overpass API for the whole box.
 */
export function clipTo(outer: readonly number[], inner: readonly number[]): Box | null {
  const b: Box = [
    Math.max(outer[0]!, inner[0]!),
    Math.max(outer[1]!, inner[1]!),
    Math.min(outer[2]!, inner[2]!),
    Math.min(outer[3]!, inner[3]!),
  ];
  return b[0] < b[2] && b[1] < b[3] ? b : null;
}

/** The ways the live street-network queries ask for, as osmium tag filters (street-network.service.ts). */
export const TILE_FILTERS = {
  road: [
    "w/highway=motorway,motorway_link,trunk,trunk_link,primary,primary_link,secondary,secondary_link,tertiary,tertiary_link,unclassified,residential,living_street,service,road,busway,bus_guideway,pedestrian",
    "r/type=restriction",
  ],
  /** A "Main roads and railways only" tile: the street line router's intercity roads (large-area step 3). */
  roadMain: ["w/highway=motorway,motorway_link,trunk,trunk_link,primary,primary_link", "r/type=restriction"],
  walk: [
    "w/highway=footway,path,pedestrian,steps,living_street,residential,service,unclassified,tertiary,tertiary_link,secondary,secondary_link,primary,primary_link,trunk,trunk_link,track,road,cycleway,bridleway,corridor,platform",
  ],
  rail: [
    "w/railway=rail,light_rail,tram,subway,narrow_gauge,monorail,funicular,construction,disused,abandoned,preserved",
  ],
  /** Railways with their stations, halts and platforms, for taking existing railways over (`railAreaXml`). */
  railArea: [
    "w/railway=rail,light_rail,tram,subway,narrow_gauge,monorail,funicular,construction,disused,abandoned,preserved",
    "n/railway=station,halt",
    "w/railway=platform",
    "w/public_transport=platform",
  ],
} as const;

const TILE_MAX_BYTES = 256 * 1024 * 1024;
/** How long `tileXml` gathers the tiles asked for before reading and cutting them together, ms. */
const TILE_GATHER_MS = 20;
/** Most tiles cut in one osmium run (each one an output file osmium keeps open). */
const TILE_CUT_BATCH = 100;
/** Most osmium tile runs over one extract at a time (a check used to run up to 6). */
const CUTS_AT_ONCE = 2;

/** One tile asked for: its key in the project's data cache, its box, and who waits for it. */
interface TileAsk {
  key: string;
  box: Box;
  resolve: (xml: string) => void;
  reject: (e: unknown) => void;
}

/** Tiles of one kind asked for from one project's import while `tileXml` gathers them. */
interface TileGroup {
  projectId: string;
  run: ImportRun;
  kind: keyof typeof TILE_FILTERS;
  items: TileAsk[];
}

/**
 * Purpose: the key a tile cut from an import is kept under: the import, the version of its extract (when it
 * changed when it followed the project area: `stats.extractAt`, osm-tiles.ts, else `stats.followedAt` for imports
 * that followed before `extractAt` was kept) and the tile. Keys that only named the import gave
 * back tiles cut from the extract before it changed (SYR-B8).
 */
export function tileKey(run: Pick<ImportRun, "id" | "stats">, kind: string, box: readonly number[]): string {
  // Imports that followed their area before `extractAt` was kept have only `followedAt`.
  const version = run.stats?.extractAt ?? run.stats?.followedAt;
  return `import:${run.id}${typeof version === "string" ? `@${version}` : ""}:${kind}:${box.join(",")}`;
}
/**
 * Most heights kept unpacked in memory, bytes (4 per height): about 1,000 tiles of 256 × 256. Only 64 tiles were
 * kept before, so the heights of a long railway were read from the database and unpacked again and again (Webtop,
 * 23 Dec: 2,032 tile reads in 70 minutes, a median of 817 ms each).
 */
const DEM_CACHE_BYTES = 256 * 1024 * 1024;
/** Grids read together in one query by `heights`. */
const DEM_READ_BATCH = 16;

interface DemIndexEntry extends Omit<DemTile, "values"> {
  id: string;
  priority: number;
  importId: string;
}

/** Points worked through by `heights` before it lets other work on the API's thread run. */
const HEIGHTS_SLICE = 20_000;

/**
 * Where a project's grids lie: each grid tile under every index cell it overlaps, in priority order, and the
 * tiles' edges. A cell is about one tile across (GLO-30: 256 pixels of 1″, 0.071°), so a point's cell lists the
 * few tiles near it. Cells were one degree before, so each listed some 200 GLO-30 tiles, tried one after another
 * for every point: a railway's terrain held the API's thread for 15 of every 30 seconds (Webtop, 23 Dec).
 */
export interface DemIndex {
  /** Size of a cell, degrees: a power of two. */
  cell: number;
  /** The tiles under each cell (`demCellKey`), by their position in `tiles`, highest priority first. */
  cells: Map<number, number[]>;
  /** Each tile's outer edges, four numbers a tile: west, south, east, north. */
  edges: Float64Array;
}

/** Purpose: the key of the index cell `(x, y)`: a number, so finding a point's cell makes no string. */
function demCellKey(x: number, y: number): number {
  return (x + 2 ** 22) * 2 ** 23 + (y + 2 ** 22);
}

/**
 * Purpose: index grid tiles (`tiles` in priority order) by where they lie, in cells about the size of the median
 * tile (a power of two of a degree, from 1/4096° to 1°). Output: the index.
 */
export function demIndexOf(tiles: Omit<DemTile, "values">[]): DemIndex {
  const edges = new Float64Array(tiles.length * 4);
  const spans: number[] = [];
  for (const [k, t] of tiles.entries()) {
    const [w, s, e, n] = tileBounds(t);
    edges.set([w, s, e, n], k * 4);
    spans.push(Math.max(e - w, n - s));
  }
  spans.sort((a, b) => a - b);
  const median = spans[Math.floor(spans.length / 2)] ?? 1;
  const cell = 2 ** Math.min(0, Math.max(-12, Math.floor(Math.log2(median))));
  const cells = new Map<number, number[]>();
  for (let k = 0; k < tiles.length; k++) {
    const x0 = Math.floor(edges[k * 4]! / cell);
    const x1 = Math.floor(edges[k * 4 + 2]! / cell);
    const y0 = Math.floor(edges[k * 4 + 1]! / cell);
    const y1 = Math.floor(edges[k * 4 + 3]! / cell);
    for (let x = x0; x <= x1; x++)
      for (let y = y0; y <= y1; y++) {
        const key = demCellKey(x, y);
        const list = cells.get(key);
        if (list) list.push(k);
        else cells.set(key, [k]);
      }
  }
  return { cell, cells, edges };
}

/** Purpose: the tiles of the index cell a point lies in, highest priority first (they may not all cover it). */
export function demTilesNear(idx: DemIndex, lon: number, lat: number): readonly number[] {
  return idx.cells.get(demCellKey(Math.floor(lon / idx.cell), Math.floor(lat / idx.cell))) ?? [];
}

/** Purpose: whether tile `k` of the index covers a point (inside its outer edges). */
function demCovers(idx: DemIndex, k: number, lon: number, lat: number): boolean {
  const e = idx.edges;
  return lon >= e[k * 4]! && lon <= e[k * 4 + 2]! && lat >= e[k * 4 + 1]! && lat <= e[k * 4 + 3]!;
}

/** Heights at points from imported grids: value per point (undefined where none covers it) and the sources used. */
export interface ImportedHeights {
  values: Array<number | null | undefined>;
  sources: Record<string, unknown>[];
}

@Injectable()
export class GeodataReader {
  private readonly demIndex = new Map<
    string,
    Promise<{
      tiles: DemIndexEntry[];
      sources: Map<string, Record<string, unknown>>;
      index: DemIndex;
    }>
  >();
  private readonly demData = new Map<string, Promise<Float32Array>>();
  /** The size of each kept grid's heights, bytes, for DEM_CACHE_BYTES. */
  private readonly demBytes = new Map<string, number>();
  private readonly osmRun = new Map<string, Promise<ImportRun | null>>();
  /** Tiles asked for and not yet answered, by project, import and kind (`tileXml`). */
  private readonly tileQueue = new Map<string, TileGroup>();
  /** The osmium tile runs under way over each extract (`cutTurn`). */
  private readonly cutRuns = new Map<string, Promise<void>[]>();

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly imports: GeodataService,
    @Optional() private readonly kept?: ProjectDataCache,
  ) {
    imports.onChange((projectId) => {
      this.demIndex.delete(projectId);
      this.osmRun.delete(projectId);
    });
  }

  /** Purpose: be told when a project's imported data changes (to drop cached answers). */
  onChange(fn: (projectId: string) => void): void {
    this.imports.onChange(fn);
  }

  /**
   * Purpose: the project's current OSM import when it overlaps the box, with the part of the box it covers (all of
   * it when the import holds the box); else null (no import, or the box is wholly outside it).
   */
  private async osmFor(
    projectId: string,
    box: readonly number[],
  ): Promise<{ run: ImportRun; box: Box } | null> {
    let p = this.osmRun.get(projectId);
    if (!p) {
      p = this.imports.current(projectId, "osm");
      p.catch(() => this.osmRun.delete(projectId));
      this.osmRun.set(projectId, p);
    }
    const run = await p;
    if (!run) return null;
    const part = clipTo(run.bbox, box);
    return part ? { run, box: part } : null;
  }

  /** Purpose: whether the project has imported OpenStreetMap data (whatever area it covers). */
  async hasOsm(projectId: string): Promise<boolean> {
    let p = this.osmRun.get(projectId);
    if (!p) {
      p = this.imports.current(projectId, "osm");
      p.catch(() => this.osmRun.delete(projectId));
      this.osmRun.set(projectId, p);
    }
    return !!(await p);
  }

  /**
   * Purpose: OSM XML of one kind of way inside a box, cut from the project's extract, or null when the project's
   * import does not hold the box. For railways that is also a box inside the import's bounds but wholly outside
   * its polygons: the caller then reads the railways there live, so an existing line can be followed past the
   * edge of the project area (between two city polygons, or across a border). Streets stay as imported.
   */
  async tileXml(projectId: string, kind: keyof typeof TILE_FILTERS, wanted: Box): Promise<string | null> {
    const hit = await this.osmFor(projectId, wanted);
    if (!hit) return null;
    const { run, box } = hit;
    const polygons = importPolygons(run);
    if (kind === "rail" && polygons.length && !boxMeetsPolygons(wanted, polygons)) return null;
    // A tile cut once is kept with the project, by its import and the version of its extract, so opening a tool
    // again reads it instead of cutting it again (bug 14), and a tile cut from an extract that has since followed
    // the project area is never taken again (SYR-B8). Tiles asked for together are read and cut together.
    return new Promise<string>((resolve, reject) => {
      const group = `${projectId}\n${run.id}\n${kind}`;
      let q = this.tileQueue.get(group);
      if (!q) {
        q = { projectId, run, kind, items: [] };
        this.tileQueue.set(group, q);
        setTimeout(() => {
          this.tileQueue.delete(group);
          void this.cutTiles(q!);
        }, TILE_GATHER_MS);
      }
      q.items.push({ key: tileKey(run, kind, box), box, resolve, reject });
    });
  }

  /**
   * Purpose: answer the tiles asked for together: those kept with the project in one read, the rest cut from the
   * extract in one osmium run per `TILE_CUT_BATCH` and kept in one write each. Asked for one at a time, each tile
   * took up to three statements, and the pointers written for six tiles at a time queued on the project's one
   * counter row (100 to 320 ms each; SYR-B8). Side effects: may run osmium; keeps the cut tiles.
   */
  private async cutTiles(q: TileGroup): Promise<void> {
    const byKey = new Map<string, TileAsk[]>();
    for (const it of q.items) byKey.set(it.key, [...(byKey.get(it.key) ?? []), it]);
    const answer = (key: string, xml: string) => byKey.get(key)?.forEach((it) => it.resolve(xml));
    const fail = (key: string, e: unknown) => byKey.get(key)?.forEach((it) => it.reject(e));
    let kept = new Map<string, string>();
    try {
      kept = (await this.kept?.getMany(q.projectId, "osm", [...byKey.keys()])) ?? kept;
    } catch {
      // A cache that cannot be read is a miss.
    }
    const cut: string[] = [];
    for (const key of byKey.keys()) {
      const xml = kept.get(key);
      if (xml != null) answer(key, xml);
      else cut.push(key);
    }
    const extract = this.imports.extractPath(q.projectId, q.run.id);
    const cutKeep = async (keys: string[]) => {
      const xml = await this.cutTurn(extract, () =>
        this.imports.osmTools.filteredXmlMany(
          extract,
          keys.map((k) => byKey.get(k)![0]!.box),
          [...TILE_FILTERS[q.kind]],
          TILE_MAX_BYTES,
        ),
      );
      await this.kept?.putMany(
        q.projectId,
        "osm",
        keys.map((k, j) => [k, xml[j]!]),
      );
      keys.forEach((k, j) => answer(k, xml[j]!));
    };
    for (let i = 0; i < cut.length; i += TILE_CUT_BATCH) {
      const keys = cut.slice(i, i + TILE_CUT_BATCH);
      try {
        await cutKeep(keys);
      } catch (e) {
        // One tile too large fails the run: the others are cut one by one, so only that tile fails. Any other
        // failure (a timeout, no extract, no osmium) would fail each of them again: they fail now.
        const tooLarge = e instanceof ToolError && /wrote more than/.test(e.message);
        if (keys.length === 1 || !tooLarge) keys.forEach((k) => fail(k, e));
        else for (const k of keys) await cutKeep([k]).catch((err: unknown) => fail(k, err));
      }
    }
  }

  /**
   * Purpose: run `fn`, an osmium run over the extract, when fewer than `CUTS_AT_ONCE` runs over it are under way,
   * so tiles asked for over several gathering windows do not start a run each at the same time.
   */
  private async cutTurn<T>(extract: string, fn: () => Promise<T>): Promise<T> {
    const runs = () => {
      let r = this.cutRuns.get(extract);
      if (!r) this.cutRuns.set(extract, (r = []));
      return r;
    };
    while (runs().length >= CUTS_AT_ONCE) await Promise.race(runs());
    const list = runs();
    const p = fn();
    const done = p.then(
      () => undefined,
      () => undefined,
    );
    list.push(done);
    void done.then(() => {
      list.splice(list.indexOf(done), 1);
      if (!list.length && this.cutRuns.get(extract) === list) this.cutRuns.delete(extract);
    });
    return p;
  }

  /**
   * Purpose: OSM XML of every railway of the project's import (all statuses, with their nodes' tags: switches),
   * with its stations, halts and platforms, for taking existing railways over as project tracks, stations and
   * switches; null when the project has no OSM import. Whole ways are kept where they
   * cross the edge of the area, as the extract holds them.
   */
  async railAreaXml(projectId: string): Promise<string | null> {
    return (await this.railArea(projectId))?.xml ?? null;
  }

  /** Purpose: `railAreaXml` with the import it comes from, so a taken-over track can say which import it was. */
  async railArea(projectId: string): Promise<{ xml: string; importId: string } | null> {
    const hit = await this.osmFor(projectId, [-180, -90, 180, 90]);
    if (!hit) return null;
    const xml = await this.tileXml(projectId, "railArea", hit.run.bbox);
    return xml == null ? null : { xml, importId: hit.run.id };
  }

  /**
   * Purpose: the railway lines of the project's import inside a box, each simplified to `tolDeg` degrees, as GeoJSON
   * features `{kind, status, name, service, usage, way}`: the overview of existing railways when the map shows more than the
   * railway editor loads tiles for. Null when the project has no import over the box.
   */
  async railLines(projectId: string, wanted: Box, tolDeg: number): Promise<RailLine[] | null> {
    const hit = await this.osmFor(projectId, wanted);
    if (!hit) return null;
    const { run, box } = hit;
    const { rows } = await sql<{
      osm_id: string;
      railway: string;
      was: string | null;
      name: string | null;
      service: string | null;
      usage: string | null;
      g: string;
    }>`
      SELECT osm_id, railway, tags->>railway AS was, name, tags->>'service' AS service, tags->>'usage' AS usage,
        ST_AsGeoJSON(ST_Simplify(geom, ${tolDeg}), 6) AS g
      FROM geo.osm_way_rail
      WHERE import_id = ${run.id} AND geom && ST_MakeEnvelope(${box[0]}, ${box[1]}, ${box[2]}, ${box[3]}, 4326)
      LIMIT ${RAIL_LINES_MAX}`.execute(this.db);
    return rows.map((r) => ({
      type: "Feature",
      geometry: JSON.parse(r.g) as RailLine["geometry"],
      properties: {
        ...railKind(r.railway, r.was),
        name: r.name,
        service: r.service,
        usage: r.usage,
        way: Number(r.osm_id),
      },
    }));
  }

  /**
   * Purpose: the streets of the project's import inside a box as OSM XML (`overviewXml`), for the street layout's
   * street lines from zoom 13 to 16: one quick database read for the whole view instead of a street tile cut from the
   * extract for every zoom-14 tile. Null unless the import holds the whole box (the street tiles are read then),
   * and when the box holds more streets than one answer carries: an answer cut short would leave whole areas out
   * (the rows come in the spatial index's order), so the street tiles are read then too.
   */
  async roadOverview(projectId: string, wanted: Box): Promise<string | null> {
    const hit = await this.osmFor(projectId, wanted);
    if (!hit || !holds(hit.run.bbox, wanted)) return null;
    const { run, box } = hit;
    const { rows } = await sql<{ osm_id: string; tags: Record<string, string> | null; g: string }>`
      SELECT osm_id, tags, ST_AsGeoJSON(geom, 6) AS g
      FROM geo.osm_way_road
      WHERE import_id = ${run.id} AND osm_type = 'W' AND highway IN (${sql.join(OVERVIEW_ROAD_CLASSES)})
        AND geom && ST_MakeEnvelope(${box[0]}, ${box[1]}, ${box[2]}, ${box[3]}, 4326)
      LIMIT ${ROAD_WAYS_MAX + 1}`.execute(this.db);
    if (rows.length > ROAD_WAYS_MAX) return null;
    return overviewXml(
      rows.map((r) => ({
        id: Number(r.osm_id),
        tags: r.tags ?? {},
        coords: (JSON.parse(r.g) as { coordinates: number[][] }).coordinates,
      })),
    );
  }

  /** Purpose: Overpass-style JSON of the buildings in a box (for `footprints` and `crossings`), or null. */
  async buildings(projectId: string, wanted: Box): Promise<string | null> {
    const hit = await this.osmFor(projectId, wanted);
    if (!hit) return null;
    const { run, box } = hit;
    const { rows } = await sql<{ osm_type: string; osm_id: string; tags: Record<string, string>; g: string }>`
      SELECT osm_type, osm_id, tags, ST_AsGeoJSON(geom, 7) AS g FROM geo.osm_building
      WHERE import_id = ${run.id} AND geom && ST_MakeEnvelope(${box[0]}, ${box[1]}, ${box[2]}, ${box[3]}, 4326)
        AND ST_Intersects(geom, ST_MakeEnvelope(${box[0]}, ${box[1]}, ${box[2]}, ${box[3]}, 4326))`.execute(
      this.db,
    );
    return elementsJson(rows.map((r) => toElement(r.osm_type, r.osm_id, r.tags, JSON.parse(r.g) as GeoJson)));
  }

  /**
   * Purpose: Overpass-style JSON (`out tags center`) of the schools, universities, hospitals and clinics in a box,
   * for `places`, or null.
   */
  async places(projectId: string, wanted: Box): Promise<string | null> {
    const hit = await this.osmFor(projectId, wanted);
    if (!hit) return null;
    const { run, box } = hit;
    const { rows } = await sql<{ osm_type: string; osm_id: string; tags: Record<string, string>; c: string }>`
      SELECT osm_type, osm_id, tags, ST_AsGeoJSON(ST_PointOnSurface(geom), 7) AS c FROM geo.osm_poi
      WHERE import_id = ${run.id} AND class IN ('education', 'health')
        AND geom && ST_MakeEnvelope(${box[0]}, ${box[1]}, ${box[2]}, ${box[3]}, 4326)
        AND ST_Intersects(ST_PointOnSurface(geom), ST_MakeEnvelope(${box[0]}, ${box[1]}, ${box[2]}, ${box[3]}, 4326))`.execute(
      this.db,
    );
    return elementsJson(
      rows.map((r) => {
        const c = (JSON.parse(r.c) as { coordinates: Pos }).coordinates;
        const type = TYPE[r.osm_type.trim().toUpperCase()] ?? "way";
        return type === "node"
          ? { type, id: Number(r.osm_id), tags: r.tags ?? {}, lon: c[0], lat: c[1] }
          : { type, id: Number(r.osm_id), tags: r.tags ?? {}, center: { lon: c[0], lat: c[1] } };
      }),
    );
  }

  /**
   * Purpose: Overpass-style JSON (`out tags geom`) of the water in a box, as `waterQuery` asks for it: water areas,
   * river areas, reservoirs, rivers and canals, and the coastline; or null.
   */
  async water(projectId: string, wanted: Box): Promise<string | null> {
    const hit = await this.osmFor(projectId, wanted);
    if (!hit) return null;
    const { run, box } = hit;
    const env = sql`ST_MakeEnvelope(${box[0]}, ${box[1]}, ${box[2]}, ${box[3]}, 4326)`;
    const { rows } = await sql<{ osm_type: string; osm_id: string; tags: Record<string, string>; g: string }>`
      SELECT osm_type, osm_id, tags, ST_AsGeoJSON(geom, 7) AS g FROM geo.osm_water
      WHERE import_id = ${run.id} AND geom && ${env} AND ST_Intersects(geom, ${env})
        AND (class IN ('water', 'coastline') OR (class = 'waterway' AND value IN ('river', 'canal', 'riverbank')))
      UNION ALL
      SELECT osm_type, osm_id, tags, ST_AsGeoJSON(geom, 7) FROM geo.osm_landuse
      WHERE import_id = ${run.id} AND value = 'reservoir' AND geom && ${env} AND ST_Intersects(geom, ${env})`.execute(
      this.db,
    );
    return elementsJson(rows.map((r) => toElement(r.osm_type, r.osm_id, r.tags, JSON.parse(r.g) as GeoJson)));
  }

  /**
   * Purpose: heights at points from the project's imported grids (the planner's own grid first, then GLO-30).
   * Output: per point a height, null (covered but no data), or undefined (no imported grid there); and the
   * Source records of the grids used.
   */
  async heights(projectId: string, points: Pos[]): Promise<ImportedHeights> {
    const idx = await this.loadDemIndex(projectId);
    const values: ImportedHeights["values"] = new Array(points.length).fill(undefined);
    const used = new Set<string>();
    if (!idx.tiles.length) return { values, sources: [] };
    // Each point tries the grids over it in priority order until one has a value, as before; but the points are
    // grouped by the grid they need next, and the grids missing from memory are read a batch at a time (a long
    // railway asked for hundreds of single reads, one after another: 195 s on the Webtop, 18 Dec). The grids over
    // a point are found through an index of cells about a tile across (`demIndexOf`), not by trying every grid.
    // The work is done a slice of points at a time, letting the API's other requests run in between.
    const { index } = idx;
    const tried = new Uint32Array(points.length);
    let pending = points.map((_, i) => i);
    let done = 0;
    const breather = () => new Promise((r) => setImmediate(r));
    while (pending.length) {
      const byTile = new Map<number, number[]>();
      for (const i of pending) {
        const [lon, lat] = points[i]!;
        const list = demTilesNear(index, lon, lat);
        while (tried[i]! < list.length && !demCovers(index, list[tried[i]!]!, lon, lat)) tried[i]!++;
        if (++done % HEIGHTS_SLICE === 0) await breather();
        if (tried[i]! >= list.length) continue;
        const t = list[tried[i]!]!;
        const group = byTile.get(t);
        if (group) group.push(i);
        else byTile.set(t, [i]);
      }
      if (!byTile.size) break;
      const next: number[] = [];
      const tileIds = [...byTile.keys()];
      for (let c = 0; c < tileIds.length; c += DEM_READ_BATCH) {
        const chunk = tileIds.slice(c, c + DEM_READ_BATCH);
        const data = await this.tilesValues(chunk.map((t) => idx.tiles[t]!));
        for (const [k, t] of chunk.entries()) {
          const tile = { ...idx.tiles[t]!, values: data[k]! };
          used.add(tile.importId);
          for (const i of byTile.get(t)!) {
            const [lon, lat] = points[i]!;
            const v = sample(tile, lon, lat);
            values[i] = v;
            if (v === null) {
              tried[i]!++;
              next.push(i);
            }
            if (++done % HEIGHTS_SLICE === 0) await breather();
          }
        }
      }
      pending = next;
    }
    return { values, sources: [...used].map((id) => idx.sources.get(id)!).filter(Boolean) };
  }

  private loadDemIndex(projectId: string) {
    let p = this.demIndex.get(projectId);
    if (!p) {
      p = (async () => {
        const { rows } = await sql<{
          id: string;
          priority: number;
          import_id: string;
          width: number;
          height: number;
          origin_lon: number;
          origin_lat: number;
          step_lon: number;
          step_lat: number;
          source: Record<string, unknown>;
        }>`
          SELECT t.id::text AS id, t.priority, t.import_id, t.width, t.height, t.origin_lon, t.origin_lat,
                 t.step_lon, t.step_lat, i.source
          FROM geo.dem_tile t JOIN geo.import i ON i.id = t.import_id
          WHERE t.project_id = ${projectId} AND i.status = 'done'
          ORDER BY t.priority DESC, t.id`.execute(this.db);
        const sources = new Map<string, Record<string, unknown>>();
        for (const r of rows) sources.set(r.import_id, r.source);
        const tiles = rows.map((r) => ({
          id: r.id,
          priority: r.priority,
          importId: r.import_id,
          width: r.width,
          height: r.height,
          originLon: r.origin_lon,
          originLat: r.origin_lat,
          stepLon: r.step_lon,
          stepLat: r.step_lat,
        }));
        return { tiles, sources, index: demIndexOf(tiles) };
      })();
      p.catch(() => this.demIndex.delete(projectId));
      this.demIndex.set(projectId, p);
    }
    return p;
  }

  /**
   * Purpose: the values of several grids, from memory or read together in one query.
   * Side effects: keeps the grids read last in memory, up to DEM_CACHE_BYTES.
   */
  private async tilesValues(ts: DemIndexEntry[]): Promise<Float32Array[]> {
    const missing = ts.filter((t) => !this.demData.has(t.id));
    if (missing.length) {
      const read = sql<{ id: string; data: Buffer }>`
        SELECT id::text AS id, data FROM geo.dem_tile WHERE id = any(${missing.map((t) => t.id)}::bigint[])`
        .execute(this.db)
        .then(({ rows }) => new Map(rows.map((r) => [r.id, r.data])));
      for (const t of missing) {
        const p = read.then((rows) => {
          const data = rows.get(t.id);
          if (!data) throw new Error("DEM tile was removed");
          return decodeValuesAsync(data, t.width, t.height);
        });
        p.catch(() => {
          this.demData.delete(t.id);
          this.demBytes.delete(t.id);
        });
        this.demData.set(t.id, p);
        this.demBytes.set(t.id, t.width * t.height * 4);
      }
    }
    const out = await Promise.all(
      ts.map((t) => {
        const p = this.demData.get(t.id)!;
        this.demData.delete(t.id);
        this.demData.set(t.id, p);
        return p;
      }),
    );
    // Oldest first, until the kept heights fit DEM_CACHE_BYTES; the tiles just read stay.
    let bytes = 0;
    for (const id of this.demData.keys()) bytes += this.demBytes.get(id) ?? 0;
    for (const id of this.demData.keys()) {
      if (bytes <= DEM_CACHE_BYTES || this.demData.size <= ts.length) break;
      bytes -= this.demBytes.get(id) ?? 0;
      this.demData.delete(id);
      this.demBytes.delete(id);
    }
    return out;
  }
}

function elementsJson(els: Array<OverpassLikeElement | null>): string {
  return JSON.stringify({ elements: els.filter((e): e is OverpassLikeElement => e !== null) });
}
