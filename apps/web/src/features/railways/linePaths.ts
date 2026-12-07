import { LOWEST_STATION_MARK, LOWEST_STATION_NAME } from "./mapLayers";
import type { ExpressionSpecification, GeoJSONSource, Map as MapLibreMap } from "maplibre-gl";
import { cutPolyline, trackStretches } from "../noise/timetabled";
import type { LonLat } from "../street-lines/types";
import type { Network, RailView, SectionTrains } from "./types";

/** A section of the published topology: on a design track, with its chainages. */
interface TopologySection {
  id: string;
  source: {
    kind: "track" | "station" | "switch";
    ref: number;
    index: number;
    chainage_m: [number, number] | null;
  };
}

type Feature = { type: "Feature"; properties: Record<string, string | number>; geometry: object };
type Collection = { type: "FeatureCollection"; features: Feature[] };

/**
 * Where each service line's trains run, as published: per line, stretches of the drawn tracks
 * (`[track id, from m, to m]` on the built centre line), so a map can draw the exact route the timetable picked,
 * the side of a double track and the platforms included. `key` is the drawing's track layout it was made on
 * (`trackLayoutKey`); once the tracks change, the stretches no longer fit and the shortest way is drawn instead.
 */
export interface LinePaths {
  key: string;
  lines: Record<string, [number, number, number][]>;
}

/** Purpose: a short fingerprint of what places the built tracks: the origin, stations, tracks and switches. */
export function trackLayoutKey(doc: Network): string {
  const text = JSON.stringify([
    doc.origin,
    (doc.stations ?? []).map((s) => [
      s.id,
      s.x,
      s.y,
      s.rotation_deg,
      s.side_platforms,
      s.island_platforms,
      s.platform_length_m,
    ]),
    doc.tracks ?? [],
    doc.switches ?? [],
  ]);
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return `${text.length.toString(36)}-${(h >>> 0).toString(36)}`;
}

/**
 * Purpose: the stretches of the drawn tracks each line's trains use, from the trains per section of a
 * publication (one or more day types together). Gaps through a station or a switch on the same line of track
 * are closed.
 * Inputs: the drawing, the trains per section, the topology of the build it was published on.
 */
export function publishedLinePaths(
  doc: Network,
  sectionTrains: readonly SectionTrains[],
  topology: unknown,
): LinePaths {
  const sections = new Map(
    ((topology as { sections?: TopologySection[] } | null)?.sections ?? []).map((s) => [s.id, s]),
  );
  const per = new Map<
    string,
    { track: number; line: string; parts: Parameters<typeof trackStretches>[0][number][] }
  >();
  for (const st of sectionTrains) {
    const sec = sections.get(st.section);
    if (!sec || sec.source.kind !== "track" || !sec.source.chainage_m) continue;
    const key = `${sec.source.ref}|${st.line}`;
    const entry = per.get(key) ?? { track: sec.source.ref, line: st.line, parts: [] };
    const [a, b] = sec.source.chainage_m;
    entry.parts.push({ index: sec.source.index, from_m: a, to_m: b, hourly: [...st.hours] });
    per.set(key, entry);
  }
  const lines: LinePaths["lines"] = {};
  const r = (m: number) => Math.round(m * 10) / 10;
  for (const { track, line, parts } of per.values())
    for (const s of trackStretches(parts)) (lines[line] ??= []).push([track, r(s.from_m), r(s.to_m)]);
  return { key: trackLayoutKey(doc), lines };
}

/** Purpose: the map lines of a line's published stretches over the build (stretches of missing tracks left out). */
export function stretchLines(stretches: readonly [number, number, number][], view: RailView): LonLat[][] {
  const built = new Map(view.tracks.map((t) => [t.id, t]));
  return stretches.flatMap(([track, from, to]) => {
    const t = built.get(track);
    const coords = t ? cutPolyline(t.centre, from, to, t.length_m) : [];
    return coords.length >= 2 ? [coords] : [];
  });
}

/**
 * Purpose: where each service line runs, for the map: the stretches of the drawn tracks its trains use, from
 * the trains per section of the last publication, so the planner sees which tracks (and which side of a double
 * track) a line takes. Lines of the drawing that are not published have no path.
 * Inputs: the drawing, its build, the publication's trains per section, the topology of the same build.
 */
export function serviceLinePaths(
  doc: Network,
  view: RailView,
  sectionTrains: readonly SectionTrains[],
  topology: unknown,
): Collection {
  const colors = new Map((doc.lines ?? []).map((l) => [l.id, { color: l.color, name: l.name || l.id }]));
  const features: Feature[] = [];
  for (const [line, stretches] of Object.entries(publishedLinePaths(doc, sectionTrains, topology).lines)) {
    const l = colors.get(line);
    if (!l) continue;
    for (const coords of stretchLines(stretches, view))
      features.push({
        type: "Feature",
        properties: { line, color: l.color, name: l.name },
        geometry: { type: "LineString", coordinates: coords },
      });
  }
  return { type: "FeatureCollection", features };
}

/**
 * Purpose: the stops of every service line, numbered in the order its trains call, at the stations of the build.
 * Shown as soon as a line has stops, before it is published.
 */
export function serviceLineStops(
  doc: Network,
  view: RailView,
  shapeZooms: ReadonlyMap<number, number> = new Map(),
): Collection {
  const at = new Map<number, LonLat>(view.stations.map((s) => [s.id, s.lonlat]));
  const features: Feature[] = [];
  for (const l of doc.lines ?? [])
    l.stations.forEach((id, i) => {
      const p = at.get(id);
      if (p)
        features.push({
          type: "Feature",
          // `upto`: the zoom from which the station's platforms show it and the numbered stop is left out.
          properties: { line: l.id, color: l.color, n: i + 1, upto: shapeZooms.get(id) ?? 99 },
          geometry: { type: "Point", coordinates: p },
        });
    });
  return { type: "FeatureCollection", features };
}

/** The numbered stops of the service lines appear from this zoom (map/stopRules rulebook). */
const STOP_NUMBERS_ZOOM = 13;
/**
 * Opacity of a numbered stop: shown until its station's platforms take over (its `upto` zoom: 15 or 16 by the
 * rulebook), from where the platforms and the line's path show the stop.
 */
const UNTIL_SHAPE = [
  "step",
  ["zoom"],
  1,
  15,
  ["case", ["<=", ["get", "upto"], 15], 0, 1],
  16,
  ["case", ["<=", ["get", "upto"], 16], 0, 1],
] as ExpressionSpecification;
const PATH = "rd-line-paths";
const STOPS = "rd-line-stops";
const EMPTY: Collection = { type: "FeatureCollection", features: [] };

/** Purpose: draw the service lines' paths and numbered stops over the railway (a stale path is drawn faded). */
export function drawServiceLines(
  map: MapLibreMap,
  paths: Collection | null,
  stops: Collection,
  stale: boolean,
): void {
  if (!map.getSource(PATH)) {
    map.addSource(PATH, { type: "geojson", data: EMPTY as never });
    map.addSource(STOPS, { type: "geojson", data: EMPTY as never });
    // Under the stations' marks; the numbered stops over them, their numbers placed after the station names
    // (map/stopRules: a station keeps its name where a number would cover it).
    const marks = map.getLayer(LOWEST_STATION_MARK) ? LOWEST_STATION_MARK : undefined;
    const names = map.getLayer(LOWEST_STATION_NAME) ? LOWEST_STATION_NAME : undefined;
    map.addLayer(
      {
        id: PATH,
        type: "line",
        source: PATH,
        layout: { "line-join": "round", "line-cap": "round" },
        paint: { "line-color": ["get", "color"], "line-width": 7, "line-opacity": 0.55 },
      },
      marks,
    );
    map.addLayer(
      {
        id: `${STOPS}-dot`,
        type: "circle",
        source: STOPS,
        minzoom: STOP_NUMBERS_ZOOM,
        paint: {
          "circle-radius": 9,
          "circle-color": "#ffffff",
          "circle-stroke-color": ["get", "color"],
          "circle-stroke-width": 2.5,
          "circle-opacity": UNTIL_SHAPE,
          "circle-stroke-opacity": UNTIL_SHAPE,
        },
      },
      names,
    );
    map.addLayer(
      {
        id: `${STOPS}-n`,
        type: "symbol",
        source: STOPS,
        minzoom: STOP_NUMBERS_ZOOM,
        layout: {
          "text-field": ["to-string", ["get", "n"]],
          "text-font": ["Noto Sans Bold"],
          "text-size": 11,
          // Always in its circle (a circle without its number says nothing); the station names keep clear of it.
          "text-allow-overlap": true,
        },
        paint: { "text-color": ["get", "color"], "text-opacity": UNTIL_SHAPE },
      },
      names,
    );
  }
  (map.getSource(PATH) as GeoJSONSource | undefined)?.setData((paths ?? EMPTY) as never);
  (map.getSource(STOPS) as GeoJSONSource | undefined)?.setData(stops as never);
  map.setPaintProperty?.(PATH, "line-opacity", stale ? 0.25 : 0.55);
}

/** Purpose: remove the service line layers. */
export function removeServiceLines(map: MapLibreMap): void {
  for (const id of [`${STOPS}-n`, `${STOPS}-dot`, PATH]) if (map.getLayer(id)) map.removeLayer(id);
  for (const id of [STOPS, PATH]) if (map.getSource(id)) map.removeSource(id);
}
