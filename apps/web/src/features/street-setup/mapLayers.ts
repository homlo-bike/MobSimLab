import type { GeoJSONSource, Map as MapLibreMap } from "maplibre-gl";
import { LANE_COLOR, PRIORITY_COLOR, SIGNAL_JUNCTION_COLOR } from "../street-layout/layers";
import { LANE_MIN_ZOOM, type LaneGeometry } from "./lanes";
import type { StreetInfo } from "./types";

/**
 * The street setup tool's own layers in the GIS tab: the selection and the tap targets. The streets themselves
 * (lines by priority, lanes, junctions, bridges, tunnels) are the street layout every map tab draws
 * (features/street-layout); these go over it.
 */

/** Layer of the junction shapes that receives taps on junctions from zoom 16 (transparent: the layout draws them). */
export const JUNCTION_LAYER = "ss-junctions";
/** Layer that receives taps on streets: wide and transparent, so a finger finds a street easily. */
export const HIT_LAYER = "ss-streets-hit";
const SOURCE = "ss-streets";
const JUNCTION_SOURCE = "ss-junctions";
const LAYERS = ["ss-junctions", "ss-junction-selected", "ss-selected", HIT_LAYER];

/** Colours of the street layout, shared with the legend. */
export { LANE_COLOR, PRIORITY_COLOR, SIGNAL_JUNCTION_COLOR };

const EMPTY = { type: "FeatureCollection" as const, features: [] };

/** Purpose: add the street setup source and layers once. Side effects: adds them to the map. */
export function ensureLayers(map: MapLibreMap): void {
  if (map.getSource(SOURCE)) return;
  map.addSource(JUNCTION_SOURCE, { type: "geojson", data: EMPTY });
  map.addLayer({
    id: "ss-junctions",
    type: "fill",
    source: JUNCTION_SOURCE,
    minzoom: LANE_MIN_ZOOM,
    paint: { "fill-color": "#000000", "fill-opacity": 0 },
  });
  map.addLayer({
    id: "ss-junction-selected",
    type: "line",
    source: JUNCTION_SOURCE,
    minzoom: LANE_MIN_ZOOM,
    filter: ["==", ["get", "key"], ""],
    paint: { "line-color": "#0f172a", "line-width": 3 },
  });
  map.addSource(SOURCE, { type: "geojson", data: EMPTY });
  map.addLayer({
    id: "ss-selected",
    type: "line",
    source: SOURCE,
    filter: ["==", ["get", "way"], -1],
    layout: { "line-cap": "round", "line-join": "round" },
    paint: {
      "line-color": "#facc15",
      "line-width": ["interpolate", ["linear"], ["zoom"], 13, 6, 18, 16] as never,
      "line-opacity": 0.6,
    },
  });
  map.addLayer({
    id: HIT_LAYER,
    type: "line",
    source: SOURCE,
    paint: { "line-color": "#000", "line-width": 24, "line-opacity": 0 },
  });
}

/** Purpose: the streets to tap and highlight (the street layout draws them). */
export function drawStreets(map: MapLibreMap, infos: Iterable<StreetInfo>): void {
  const features = [...infos].map((info) => ({
    type: "Feature" as const,
    properties: { way: info.way },
    geometry: { type: "LineString" as const, coordinates: info.coords },
  }));
  (map.getSource(SOURCE) as GeoJSONSource | undefined)?.setData({ type: "FeatureCollection", features });
}

/** Purpose: flat `[lon, lat, …]` to GeoJSON positions. */
function positions(flat: readonly number[]): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i + 1 < flat.length; i += 2) out.push([flat[i]!, flat[i + 1]!]);
  return out;
}

/** Purpose: the key a junction is known by on the map: its OSM nodes. */
export function junctionKey(nodes: readonly number[]): string {
  return nodes.join(",");
}

/** Purpose: the junction shapes to tap and outline (the street layout draws them), or none with `null`. */
export function drawJunctions(map: MapLibreMap, g: LaneGeometry | null): void {
  (map.getSource(JUNCTION_SOURCE) as GeoJSONSource | undefined)?.setData({
    type: "FeatureCollection",
    features: (g?.junctions ?? []).map((j) => ({
      type: "Feature",
      properties: { key: junctionKey(j.nodes), crossing: j.crossing, signals: j.signals },
      geometry: { type: "Polygon", coordinates: [positions(j.ring)] },
    })),
  } as never);
}

/** Purpose: outline the selected junctions (none: an empty list), by their keys. */
export function selectJunction(map: MapLibreMap, keys: readonly string[]): void {
  if (map.getLayer("ss-junction-selected"))
    map.setFilter("ss-junction-selected", ["in", ["get", "key"], ["literal", [...keys]]]);
}

/** Purpose: highlight one street (or none). */
export function selectStreet(map: MapLibreMap, ways: readonly number[]): void {
  if (map.getLayer("ss-selected"))
    map.setFilter("ss-selected", ["in", ["get", "way"], ["literal", [...ways]]]);
}

/** Purpose: remove the layers and source. */
export function removeLayers(map: MapLibreMap): void {
  for (const id of LAYERS) if (map.getLayer(id)) map.removeLayer(id);
  for (const id of [SOURCE, JUNCTION_SOURCE]) if (map.getSource(id)) map.removeSource(id);
}
