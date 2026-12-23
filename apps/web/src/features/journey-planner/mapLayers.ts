import { STOP_RULES } from "../../map/stopRules";
import type { GeoJSONSource, Map as MapLibreMap } from "maplibre-gl";
import { NO_RIDE_SOURCES, ridePath, type RideSources } from "./rides";
import type { Journey, Leg, LonLat, Timetable } from "./types";

type Feature = { type: "Feature"; properties: Record<string, unknown>; geometry: object };
interface FeatureCollection {
  type: "FeatureCollection";
  features: Feature[];
}

const EMPTY: FeatureCollection = { type: "FeatureCollection", features: [] };
const SOURCES = ["jp-zones", "jp-network", "jp-stops", "jp-journey"];
const LAYERS = [
  "jp-zones-fill",
  "jp-zones-line",
  "jp-network",
  "jp-stops",
  "jp-journey-casing",
  "jp-journey",
];

/**
 * Purpose: every pattern as a line in its route colour, each stretch between two stops along the street line,
 * the railway's tracks or the ferry's legs where `sources` knows the way, else straight (imported feeds).
 */
export function networkToGeoJson(tt: Timetable, sources: RideSources = NO_RIDE_SOURCES): FeatureCollection {
  const stops = new Map(tt.stops.map((s) => [s.stop_id, s]));
  const colour = new Map(tt.routes.map((r) => [r.route_id, `#${r.route_color ?? "475569"}`]));
  const seen = new Set<string>();
  const features: Feature[] = [];
  // Each stretch is worked out once: the railway's lines share their stretches, and a national network has
  // hundreds of patterns over the same tracks (a path along the tracks searches the whole track graph).
  const stretches = new Map<string, LonLat[] | null>();
  const add = (routeId: string, ids: readonly string[], key: string) => {
    const known = ids.flatMap((id) => {
      const s = stops.get(id);
      return s ? [s] : [];
    });
    if (seen.has(key) || known.length < 2) return;
    seen.add(key);
    const coords: LonLat[] = [[known[0]!.stop_lon, known[0]!.stop_lat]];
    for (let k = 1; k < known.length; k++) {
      const [a, b] = [known[k - 1]!, known[k]!];
      const place = (s: typeof a) => ({
        name: s.stop_name,
        stop_id: s.stop_id,
        lon: s.stop_lon,
        lat: s.stop_lat,
      });
      const along = routeId.startsWith("lines:")
        ? `lines|${a.stop_lon},${a.stop_lat}|${b.stop_lon},${b.stop_lat}`
        : `${routeId}|${a.stop_id}|${b.stop_id}`;
      let path = stretches.get(along);
      if (path === undefined) {
        path = ridePath({ route_id: routeId, from: place(a), to: place(b) }, sources);
        stretches.set(along, path);
      }
      if (path && path.length >= 2) coords.push(...path.slice(1));
      else coords.push([b.stop_lon, b.stop_lat]);
    }
    features.push({
      type: "Feature",
      properties: { color: colour.get(routeId) ?? "#475569" },
      geometry: { type: "LineString", coordinates: coords },
    });
  };
  for (const p of tt.frequency_patterns) {
    const ids = p.stops.map((s) => s.stop_id);
    add(p.route_id, ids, `${p.route_id}:${[...ids].sort().join(",")}`);
  }
  for (const t of tt.trips) {
    const ids = t.stop_times.map((s) => s.stop_id);
    add(t.route_id, ids, `${t.route_id}:${ids.join(",")}`);
  }
  return { type: "FeatureCollection", features };
}

export function stopsToGeoJson(tt: Timetable): FeatureCollection {
  return {
    type: "FeatureCollection",
    features: tt.stops.map((s) => ({
      type: "Feature",
      properties: { name: s.stop_name },
      geometry: { type: "Point", coordinates: [s.stop_lon, s.stop_lat] },
    })),
  };
}

/** Where the legs of a journey run; a leg without a path is a straight line between its ends. */
export interface LegPaths {
  walk?(leg: Extract<Leg, { type: "walk" }>): LonLat[] | null | undefined;
  ride?(leg: Extract<Leg, { type: "ride" }>): LonLat[] | null | undefined;
  /** The drive or ride to the station where the car or bicycle is parked. */
  park?(leg: Extract<Leg, { type: "park_ride" }>): LonLat[] | null | undefined;
}

/**
 * Purpose: the legs of a journey: rides in their line colour, walks dashed grey, the drive or ride to a park
 * and ride station dark grey. Walks and drives follow the streets and rides their street line or track where
 * `paths` knows them.
 */
export function journeyToGeoJson(j: Journey | null, paths: LegPaths = {}): FeatureCollection {
  if (!j) return EMPTY;
  const features: Feature[] = [];
  for (const l of j.legs) {
    if (l.type === "wait") continue;
    const path =
      l.type === "walk" ? paths.walk?.(l) : l.type === "park_ride" ? paths.park?.(l) : paths.ride?.(l);
    features.push({
      type: "Feature",
      properties: {
        walk: l.type === "walk",
        color:
          l.type === "ride"
            ? `#${l.route_color ?? "1f2937"}`
            : l.type === "park_ride"
              ? "#0f172a"
              : "#475569",
      },
      geometry: {
        type: "LineString",
        coordinates:
          path && path.length >= 2
            ? path
            : [
                [l.from.lon, l.from.lat],
                [l.to.lon, l.to.lat],
              ],
      },
    });
  }
  return { type: "FeatureCollection", features };
}

/** Purpose: add the planner's sources and layers once (style loaded). */
export function ensureLayers(map: MapLibreMap): void {
  if (map.getSource("jp-journey")) return;
  for (const id of SOURCES) map.addSource(id, { type: "geojson", data: EMPTY as never });
  map.addLayer({
    id: "jp-zones-fill",
    type: "fill",
    source: "jp-zones",
    paint: { "fill-color": ["get", "color"], "fill-opacity": 0.12 },
  });
  map.addLayer({
    id: "jp-zones-line",
    type: "line",
    source: "jp-zones",
    paint: { "line-color": ["get", "color"], "line-width": 2, "line-dasharray": [2, 1.5] },
  });
  map.addLayer({
    id: "jp-network",
    type: "line",
    source: "jp-network",
    layout: { "line-join": "round", "line-cap": "round" },
    paint: { "line-color": ["get", "color"], "line-width": 3, "line-opacity": 0.35 },
  });
  map.addLayer({
    id: "jp-stops",
    type: "circle",
    source: "jp-stops",
    // As the rulebook draws stops (map/stopRules): a small dot that grows with the zoom, gone where the network
    // itself shows them (platforms, and the stop markers of the street lines).
    maxzoom: STOP_RULES.tram.shape!,
    paint: {
      "circle-radius": ["interpolate", ["linear"], ["zoom"], 10, 2, STOP_RULES.station.name, 3.5] as never,
      "circle-color": "#ffffff",
      "circle-stroke-color": "#334155",
      "circle-stroke-width": 1.5,
    },
  });
  map.addLayer({
    id: "jp-journey-casing",
    type: "line",
    source: "jp-journey",
    filter: ["!", ["get", "walk"]],
    layout: { "line-join": "round", "line-cap": "round" },
    paint: { "line-color": "#ffffff", "line-width": 8 },
  });
  map.addLayer({
    id: "jp-journey",
    type: "line",
    source: "jp-journey",
    layout: { "line-join": "round", "line-cap": "round" },
    paint: {
      "line-color": ["get", "color"],
      "line-width": ["case", ["get", "walk"], 3, 5],
      "line-dasharray": ["case", ["get", "walk"], ["literal", [1, 1.5]], ["literal", [1, 0]]],
    },
  });
}

export function removeLayers(map: MapLibreMap): void {
  for (const id of LAYERS) if (map.getLayer?.(id)) map.removeLayer(id);
  for (const id of SOURCES) if (map.getSource?.(id)) map.removeSource(id);
}

export function drawNetwork(map: MapLibreMap, tt: Timetable, sources: RideSources = NO_RIDE_SOURCES): void {
  (map.getSource("jp-network") as GeoJSONSource | undefined)?.setData(networkToGeoJson(tt, sources) as never);
  (map.getSource("jp-stops") as GeoJSONSource | undefined)?.setData(stopsToGeoJson(tt) as never);
}

export function drawJourney(map: MapLibreMap, j: Journey | null, paths: LegPaths = {}): void {
  (map.getSource("jp-journey") as GeoJSONSource | undefined)?.setData(journeyToGeoJson(j, paths) as never);
}

/** Purpose: on-demand zones (service zone kit) as polygons with their colour. */
export function zonesToGeoJson(
  zones: readonly { ring: [number, number][]; color: string }[],
): FeatureCollection {
  return {
    type: "FeatureCollection",
    features: zones
      .filter((z) => z.ring.length >= 3)
      .map((z) => ({
        type: "Feature",
        properties: { color: z.color },
        geometry: { type: "Polygon", coordinates: [[...z.ring, z.ring[0]!]] },
      })),
  };
}

export function drawZones(
  map: MapLibreMap,
  zones: readonly { ring: [number, number][]; color: string }[],
): void {
  (map.getSource("jp-zones") as GeoJSONSource | undefined)?.setData(zonesToGeoJson(zones) as never);
}
