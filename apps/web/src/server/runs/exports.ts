/**
 * The project's downloads and drawings as the page makes them, for the project runs bundle
 * (apps/web/src/server/projectRuns.ts is its entry): the map view, GIS, alignment, timetable and GTFS, demand zones
 * and road Parquet exports, and the schematic map.
 */
import { demandValue } from "../../features/demand/params";
import { activeZones, type DemandDoc, hexZones, linePoints } from "../../features/demand/zones";
import { schematicNetwork } from "../../features/schematic/lines";
import { DAY_TYPES } from "../../workspace/calendar";
import { exportFile, type GisFormat } from "../../features/gis-export/GisExport";
import { projectLayers } from "../../features/gis-export/layers";
import { loadStreetInfos } from "../../features/street-lines/engine";
import type { StreetInfo } from "../../features/street-setup/types";
import { drawMapView, MAX_VIEW_TILES, type MapView, type MapViewAsk, viewTiles } from "../mapView";
import { localStamp } from "../../features/railways/AlignmentExports";
import { loadAllTerrain } from "../../features/railways/terrainTiles";
import type { LinePaths } from "../../features/railways/linePaths";
import { baseTimetable } from "../../features/timetables/scenarioTimetables";
import type { DepotsDoc } from "../../features/depots/types";
import { fileName } from "../../features/schematic/export";
import { allDays, type LineBlocks, linesOn } from "../../features/timetables/TimetableTables";
import { timetableCsv, type LineDayTrips } from "../../features/timetables/departures";
import { feedHolidays } from "../../features/timetables/feed";
import { feedFileName, pluginRouteTypes } from "../../features/gtfs/GtfsSection";
import { loadWasmGtfs } from "../../features/gtfs/engine";
import { writeZip } from "../../features/gtfs/zip";
import { paramValue as costParam } from "../../features/costs/params";
import { TERMINAL_WAIT_PREF } from "../../workspace/editedElsewhere";
import { activePlugins } from "../../plugins/registry";
import { zonesToGeoJson } from "../../features/demand/zones";
import { roadTables } from "../../features/road-sim/export";
import { parquetFile } from "../../features/road-sim/parquet";
import type { Replay, RoadResult } from "../../features/road-sim/types";
import { zipFiles } from "../../features/gis-export/formats";
import { clock } from "../../features/journey-planner/format";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NetworkMap } from "../../features/schematic/NetworkMap";
import { StripMap } from "../../features/schematic/StripMap";
import { EMPTY_SCHEMATIC, LABEL_SIZE, labelSizeOf } from "../../features/schematic/common";
import {
  type LineProfile,
  pluginVehicleFacts,
  profilePoints,
  withPluginVehicles,
  withRailDetails,
} from "../../features/schematic/details";
import { MIN_NAME_PX, pngScale } from "../../features/schematic/export";
import { waterBox, type WaterBox, type WaterShapes } from "../../features/schematic/water";
import type { RailBuild } from "../../features/tables/railBuild";
import { RAIL_MODES } from "../../features/railways/modes";
import { MODES as STREET_MODES } from "../../features/street-lines/modes";
import { findMode } from "../../plugins/registry";
import type { SchematicDoc } from "../../features/schematic/common";
import type { PluginLineInput } from "../../features/journey-planner/network";
import { tNow } from "../../i18n/i18n";
import { loadRailEngine } from "../../features/railways/engine";
import type { AlignmentFormat, Network, RailView } from "../../features/railways/types";
import { ferryLines } from "../../features/tables/ferries";
import { ropewayLines } from "../../features/tables/ropeways";
import { type StreetLinesDoc } from "../../features/street-lines/saved";
import { pluginLineOf } from "../../kits/saved";
import { type ProjectPlugin } from "../../plugins/registry";
import { calendarFrom, weekendOf } from "../../workspace/calendar";
import { type PreferencesDoc } from "../../workspace/preferences";
import {
  railReady,
  gtfsReady,
  streetsReady,
  type ProjectDocs,
  inProject,
  networkTimetable,
  type CostApi,
  errorText,
  streetLinesOf,
  pluginLinesOn,
  builtRail,
  withRailRules,
  dayPublications,
  type StreetTileApi,
} from "./engines";

/** A file the page would download, made on the server. */
export interface ExportedFile {
  /** The file name the page gives it. */
  name: string;
  /** Media type. */
  type: string;
  /** The content: text, or bytes. */
  data: string | Uint8Array;
  /** What was left out of it, and why; null when nothing was. */
  note: string | null;
}

/** Purpose: the project's network as the GIS export's layers, with the railway built by the rail engine. */
export async function networkLayers(docs: ProjectDocs, railway: Network | null) {
  let railView: RailView | null = null;
  if (railway?.tracks?.length) {
    const e = await loadRailEngine();
    try {
      railView = e.build(railway, null);
    } finally {
      e.dispose();
    }
  }
  return projectLayers({
    streetLines: (docs["street-lines"] ?? null) as StreetLinesDoc | null,
    railway,
    railView,
    // The base scenario's latest Run, as the other server runs read it.
    railPaths: baseTimetable(docs["rail-timetable"], docs.scenarios)?.line_paths ?? null,
    depots: (docs.depots ?? null) as DepotsDoc | null,
  });
}

/**
 * Purpose: a picture of a part of the map for an agent (`mapView.ts`): the project's network, the streets from
 * OpenStreetMap, an agent scenario and marked points, as SVG in Web Mercator with a coordinate grid. Inputs: the
 * project's documents, its plugins, what to draw and the street tiles. Output: the SVG, notes and counts.
 * Throws when the engines were not loaded.
 */
export async function mapView(
  docs: ProjectDocs,
  plugins: readonly ProjectPlugin[],
  ask: MapViewAsk,
  api: Pick<StreetTileApi, "streetTile">,
): Promise<MapView> {
  if (!railReady || !streetsReady) throw new Error("the engines were not loaded");
  const prefs = (docs.preferences ?? null) as PreferencesDoc | null;
  const railway = (docs.railway ?? null) as Network | null;
  const layers = await withRailRules(docs, () =>
    inProject(prefs, docs.fleet, plugins, () => networkLayers(docs, railway)),
  );
  const notes: string[] = [];
  const streets: StreetInfo[] = [];
  if (ask.streets) {
    const tiles = viewTiles(ask.bbox);
    if (!tiles)
      notes.push(
        `streets are drawn for areas of at most ${MAX_VIEW_TILES} street tiles (about 4 × 4 km); ask for a smaller area to see them`,
      );
    else {
      const parse = await loadStreetInfos();
      const seen = new Set<number>();
      for (const [x, y] of tiles)
        for (const i of parse(await api.streetTile(x, y)))
          if (!seen.has(i.way)) {
            seen.add(i.way);
            streets.push(i);
          }
    }
  }
  const view = drawMapView(ask, layers, streets);
  return { ...view, notes: [...notes, ...view.notes] };
}

/**
 * Purpose: the GIS tab's export of the project's network as the page makes it: the street lines and their stops,
 * the railway's lines (along the paths last published), stations and tracks where the rail engine places them,
 * and the road depots, with their attributes, as GeoPackage, Shapefile (zip), GeoJSON (zip) or KML.
 * Inputs: the project's documents, its plugins, its name and the format. Output: the file, or null when the
 * project has nothing to export. Throws when the rail engine was not loaded.
 */
export async function gisExport(
  docs: ProjectDocs,
  plugins: readonly ProjectPlugin[],
  projectName: string,
  format: GisFormat,
): Promise<ExportedFile | null> {
  if (!railReady) throw new Error("the rail engine was not loaded");
  const prefs = (docs.preferences ?? null) as PreferencesDoc | null;
  const railway = (docs.railway ?? null) as Network | null;
  return withRailRules(docs, () =>
    inProject(prefs, docs.fleet, plugins, async () => {
      const layers = await networkLayers(docs, railway);
      if (!layers.length) return null;
      const file = exportFile(layers, format, projectName);
      const suffix = format === "shp" ? "-shapefile" : format === "geojson" ? "-geojson" : "";
      return {
        name: fileName(`${projectName}-network${suffix}`, file.ext),
        type: file.type,
        data: file.data,
        note: null,
      };
    }),
  );
}

/**
 * Purpose: the railway's alignments for civil and BIM tools as Project preferences' Export section makes them:
 * every track and station track as LandXML 1.2 or IFC 4.3, with its vertical profile from the ground heights
 * (left out, and said in `note`, when they did not load).
 * Inputs: the project's documents, its plugins, its name, the format and the terrain heights call. Output: the
 * file, or null without tracks or stations. Throws when the rail engine was not loaded or cannot export.
 */
export async function alignmentExport(
  docs: ProjectDocs,
  plugins: readonly ProjectPlugin[],
  projectName: string,
  format: AlignmentFormat,
  api: Pick<CostApi, "heights">,
): Promise<ExportedFile | null> {
  if (!railReady) throw new Error("the rail engine was not loaded");
  const prefs = (docs.preferences ?? null) as PreferencesDoc | null;
  const railway = (docs.railway ?? null) as Network | null;
  if (!railway || railway.tracks.length + railway.stations.length === 0) return null;
  return withRailRules(docs, () =>
    inProject(prefs, docs.fleet, plugins, async () => {
      const e = await loadRailEngine();
      try {
        if (!e.exportAlignments) throw new Error("the rail engine cannot export alignments");
        e.build(railway, null);
        const { failed } = await loadAllTerrain(
          e,
          () => e.build(railway, null),
          (points) => api.heights(points),
        );
        const name = fileName(`${projectName || "railway"}-alignments`, format === "ifc" ? "ifc" : "xml");
        const text = await e.exportAlignments(
          format,
          projectName || "MobSimLab",
          name,
          localStamp(new Date()),
        );
        return {
          name,
          type: format === "ifc" ? "application/x-step" : "application/xml",
          data: text,
          note: failed
            ? `the ground heights did not load (${failed}): the vertical profiles are left out`
            : null,
        };
      } finally {
        e.dispose();
      }
    }),
  );
}

/** What the timetables' GTFS feed is published with. */
export interface FeedAsk {
  /** The agency's web address in the feed. */
  agencyUrl: string;
  /** IANA time zone of the feed's times. */
  timezone: string;
  /** First day of the feed (YYYY-MM-DD, UTC); today when left out. A fixed day keeps the feed the same whatever the
   * date, since which holidays fall in its year depends on its first day. */
  from?: string;
}

/**
 * Purpose: the Tables tab's timetable downloads as the page makes them: every stop time of every line on every day
 * type as CSV, or the project's GTFS feed of all day types for a year from today with the calendar's public
 * holidays and weekend. The rail lines are published per day type with the terrain heights; the street lines,
 * cable cars and ferries run their own timetables.
 * Inputs: the project's documents, its plugins, its name, the format, the feed's agency and time zone (GTFS), and
 * the terrain heights call. Output: the file, or null when no line runs; `note` says why the rail lines are
 * missing when they could not be planned. Throws when the engines were not loaded.
 */
export async function timetableExport(
  docs: ProjectDocs,
  plugins: readonly ProjectPlugin[],
  projectName: string,
  format: "csv" | "gtfs",
  feed: FeedAsk,
  api: Pick<CostApi, "heights">,
): Promise<ExportedFile | null> {
  if (!railReady) throw new Error("the rail engine was not loaded");
  if (format === "gtfs" && !gtfsReady) throw new Error("the GTFS engine was not loaded");
  const prefs = (docs.preferences ?? null) as PreferencesDoc | null;
  const values = prefs?.values;
  const railway = (docs.railway ?? null) as Network | null;
  return withRailRules(docs, () =>
    inProject(prefs, docs.fleet, plugins, async () => {
      const cal = calendarFrom(prefs);
      const { publications, error } = await dayPublications(railway, cal, values, (p) => api.heights(p));
      const note = error ? `the rail lines could not be planned (${error}): they are left out` : null;
      const pluginLines = pluginLinesOn(docs);
      const on = activePlugins();
      const ropeways = ropewayLines(pluginLines, undefined, on, values);
      const ferries = ferryLines(pluginLines, undefined, on, values);
      const maxWaitMin = costParam(TERMINAL_WAIT_PREF, "*", values)[1];
      const streetDoc = (docs["street-lines"] ?? null) as StreetLinesDoc | null;
      const byDay = Object.fromEntries(
        DAY_TYPES.map((d) => [
          d,
          linesOn(d, railway, publications, streetDoc, cal, maxWaitMin, tNow, ropeways, ferries),
        ]),
      ) as Record<(typeof DAY_TYPES)[number], LineBlocks[]>;
      if (format === "csv") {
        const rows: LineDayTrips[] = DAY_TYPES.flatMap((d) =>
          byDay[d].map((l) => ({ line: l.name, mode: l.mode, day: d, trips: l.trips, blocks: l.blocks })),
        );
        if (!rows.length) return null;
        const base = (projectName.trim() || "timetables").replace(/[^\p{L}\p{N}._-]+/gu, "-");
        return {
          name: `${base}-timetables.csv`,
          type: "text/csv;charset=utf-8",
          data: timetableCsv(rows),
          note,
        };
      }
      const tt = allDays(byDay, publications);
      if (!tt) return null;
      const today =
        feed.from && /^\d{4}-\d{2}-\d{2}$/.test(feed.from) ? new Date(`${feed.from}T00:00:00Z`) : new Date();
      const day = (d: Date) => d.toISOString().slice(0, 10).replaceAll("-", "");
      const end = new Date(today.getTime() + 365 * 86_400_000);
      const holidays = feedHolidays(cal, today, end);
      const weekend = weekendOf(cal);
      const engine = await loadWasmGtfs();
      const files = await engine.export(tt, {
        agency_name: projectName || "MobSimLab",
        agency_url: feed.agencyUrl,
        agency_timezone: feed.timezone,
        lang: "en",
        start_date: day(today),
        end_date: day(end),
        route_types: pluginRouteTypes(),
        feed_version: today.toISOString(),
        ...(holidays.length ? { holidays } : {}),
        ...(weekend ? { weekend: { rest: weekend.rest, second: weekend.second } } : {}),
      });
      return { name: feedFileName(projectName), type: "application/zip", data: writeZip(files), note };
    }),
  );
}

/**
 * Purpose: the Demand section's zones as the page downloads them (GeoJSON): the planner's own zones, else the
 * automatic hexagons round the network's stops.
 * Inputs: the project's documents and its plugins. Output: the file, or null without zones.
 */
export async function demandZonesExport(
  docs: ProjectDocs,
  plugins: readonly ProjectPlugin[],
): Promise<ExportedFile | null> {
  const prefs = (docs.preferences ?? null) as PreferencesDoc | null;
  return inProject(prefs, docs.fleet, plugins, async () => {
    const timetable = networkTimetable(docs, streetLinesOf(docs));
    const auto = hexZones(
      linePoints(timetable),
      demandValue("demand.area_buffer_m", prefs),
      demandValue("demand.zone_max_count", prefs),
    );
    const zones = activeZones((docs.demand ?? null) as DemandDoc | null, auto.zones);
    if (!zones.length) return null;
    return { name: "zones.geojson", type: "application/geo+json", data: zonesToGeoJson(zones), note: null };
  });
}

/**
 * Purpose: a finished road run's results as the Simulator tab downloads them: a zip of Parquet tables
 * (`roadTables`), with the vehicles from the replay when there is one.
 * Inputs: the run's result, its replay as JSON text (or null), and the run's period (s from midnight).
 * Output: the file. No side effects.
 */
export function roadParquet(
  result: RoadResult,
  replayText: string | null,
  period: { from_s: number; to_s: number },
): ExportedFile {
  let replay: Replay | null = null;
  let note: string | null = null;
  if (replayText)
    try {
      replay = JSON.parse(replayText) as Replay;
    } catch {
      note = "the replay could not be read: the trajectories and stop_times tables are left out";
    }
  else note = "the run has no replay: the trajectories and stop_times tables are left out";
  const files: Record<string, Uint8Array> = {};
  for (const table of roadTables(result, replay)) files[`${table.name}.parquet`] = parquetFile(table.columns);
  return {
    name: fileName(`road-run-${clock(period.from_s)}-${clock(period.to_s)}-parquet`, "zip"),
    type: "application/zip",
    data: zipFiles(files),
    note,
  };
}

/** The page's data call for the water round the network (sea, lakes and rivers from OpenStreetMap). */
export interface WaterApi {
  water(box: WaterBox): Promise<WaterShapes>;
}

/**
 * Purpose: the SVG markup React renders for a map as the file the page saves (`svgText`): only the `<svg>`
 * element, with the namespace, without the app's classes and styles, the selection rings and click targets
 * (`data-ui`), and with the light colour of every dark-mode colour.
 */
export function standaloneSvg(markup: string): string {
  const start = markup.indexOf("<svg");
  const end = markup.lastIndexOf("</svg>");
  if (start < 0 || end < 0) throw new Error("the map was not drawn");
  const svg = markup.slice(start, end + 6);
  // Drop each element marked data-ui with everything inside it (React's markup is well formed).
  let out = "";
  let skip = 0;
  const tag = /<(\/?)([a-zA-Z][\w:-]*)([^>]*?)(\/?)>/g;
  let at = 0;
  for (let m = tag.exec(svg); m; m = tag.exec(svg)) {
    const [whole, close, , attrs, selfClose] = m;
    if (!skip) out += svg.slice(at, m.index);
    at = m.index + whole.length;
    if (skip) {
      if (close) skip--;
      else if (!selfClose) skip++;
      continue;
    }
    if (!close && /\sdata-ui=/.test(attrs!)) {
      if (!selfClose) skip = 1;
      continue;
    }
    out += whole;
  }
  out += svg.slice(at);
  const text = out
    .replace(/^<svg/, '<svg xmlns="http://www.w3.org/2000/svg"')
    .replace(/\s(class|style)="[^"]*"/g, "")
    .replace(/var\(--[\w-]+,\s*([^)]+)\)/g, "$1");
  return `<?xml version="1.0" encoding="UTF-8"?>\n${text}`;
}

/** What a map export asks for: the network map (`line` null) or a line's strip map, as SVG or PNG. */
export interface MapAsk {
  line: string | null;
  format: "svg" | "png";
}

/** A map drawn on the server: the SVG, and for a PNG the scale the API draws it at. */
export interface MapDrawn extends ExportedFile {
  /** For a PNG: the drawing's size in CSS pixels and the scale to draw it at; the API makes the image. */
  png?: { width: number; height: number; scale: number; namePx: number };
}

/**
 * Purpose: the Schematic tab's network map or a line's strip map as Project preferences' Export section draws it:
 * the planner's layout, layers, tariff zones and landmarks, the railway's details from the engine with its terrain
 * heights, the line's height profile, and the water round the network, as SVG. For a PNG the SVG comes back with
 * the size and scale to draw it at (twice its size, or more so names are 10 px; less for a very large map), as
 * the page draws it; the API turns it into the image.
 * Inputs: the project's documents, its plugins, its name, what to draw, and the data calls (terrain heights,
 * water). Output: the map, or null when the project has no lines. Throws, naming the lines, when it has not the
 * line asked for.
 */
export async function schematicMap(
  docs: ProjectDocs,
  plugins: readonly ProjectPlugin[],
  projectName: string,
  ask: MapAsk,
  api: Pick<CostApi, "heights"> & WaterApi,
): Promise<MapDrawn | null> {
  if (!railReady) throw new Error("the rail engine was not loaded");
  const prefs = (docs.preferences ?? null) as PreferencesDoc | null;
  const values = prefs?.values;
  const railway = (docs.railway ?? null) as Network | null;
  const doc = (docs.schematic as SchematicDoc | null | undefined) ?? EMPTY_SCHEMATIC;
  return withRailRules(docs, () =>
    inProject(prefs, docs.fleet, plugins, async () => {
      const notes: string[] = [];
      const saved = pluginLinesOn(docs);
      const plugin = Object.values(saved)
        .map(pluginLineOf)
        .filter((l): l is PluginLineInput => l !== null);
      const base = withPluginVehicles(
        schematicNetwork(railway, (docs["street-lines"] ?? null) as StreetLinesDoc | null, plugin, values),
        pluginVehicleFacts(saved, values),
      );
      if (!base.lines.length) return null;
      // The railway's details, built with its terrain heights as the Schematic tab builds it.
      let build: RailBuild | null = null;
      if (railway?.tracks.length) {
        const built = await builtRail(docs, plugins, api);
        if (built.rail) build = { ...built.rail, terrain: "ready" };
        else {
          const e = await loadRailEngine();
          try {
            build = { view: e.build(railway, null), reports: {}, terrain: "failed" };
          } finally {
            e.dispose();
          }
          if (built.note) notes.push(built.note);
        }
      }
      const net = withRailDetails(base, railway, build);
      const line = ask.line === null ? null : (net.lines.find((l) => l.id === ask.line) ?? null);
      if (ask.line !== null && !line)
        throw new Error(
          `the project has no line ${ask.line}; its lines are ${net.lines.map((l) => `${l.id} (${l.name})`).join(", ")}`,
        );

      // The strip map's height profile, and the network map's water.
      let profile: LineProfile | null = null;
      if (line?.paths.length) {
        const { points, d, stationD } = profilePoints(line.paths);
        const h = await api.heights(points).catch(() => {
          notes.push("the ground heights did not load: the height profile is flat");
          return points.map(() => null);
        });
        profile = { d, h, stationD };
      }
      let water: WaterShapes | null = null;
      if (!line && doc.water !== false) {
        const box = waterBox(base.stations.map((st) => st.lonlat));
        if (box)
          water = await api.water(box).catch((e: unknown) => {
            notes.push(`the water did not load (${errorText(e)}): the map is drawn without it`);
            return null;
          });
      }

      const modeLabel = (mode: string) => {
        const rail = RAIL_MODES.find((m) => m.id === mode);
        if (rail) return tNow(rail.label);
        const street = STREET_MODES[mode as keyof typeof STREET_MODES];
        if (street) return tNow(street.label);
        return findMode(mode)?.mode.label ?? mode;
      };
      const svgRef = { current: null };
      const element = line
        ? createElement(StripMap, { svgRef, net, line, doc, profile, zoom: 1, modeLabel, title: projectName })
        : createElement(NetworkMap, {
            svgRef,
            net,
            doc,
            hidden: new Set(doc.hidden ?? []),
            zoom: 1,
            editable: false,
            onDoc: () => {},
            title: projectName,
            modeLabel,
            selected: null,
            onSelect: () => {},
            onLine: () => {},
            water,
            draft: null,
            onDraft: () => {},
            selectedArea: null,
          });
      const svg = standaloneSvg(renderToStaticMarkup(element));
      const title = line ? `${projectName} ${line.name}` : projectName;
      const note = notes.length ? notes.join("; ") : null;
      if (ask.format === "svg")
        return { name: fileName(title, "svg"), type: "image/svg+xml", data: svg, note };
      const width = Number(/<svg[^>]*\swidth="(\d+(?:\.\d+)?)"/.exec(svg)?.[1]) || 1200;
      const height = Number(/<svg[^>]*\sheight="(\d+(?:\.\d+)?)"/.exec(svg)?.[1]) || 800;
      const namePx = line ? LABEL_SIZE : labelSizeOf(doc);
      const scale = pngScale(width, height, Math.max(2, MIN_NAME_PX / namePx));
      return {
        name: fileName(title, "png"),
        type: "image/png",
        data: svg,
        note,
        png: { width, height, scale, namePx },
      };
    }),
  );
}
