import type { Map as MapLibreMap } from "maplibre-gl";

/**
 * The ring a planner is drawing on the map, point by point: a dashed line through the points set so far and a
 * dot on each. The GIS tab's regions and the demand zones draw their new areas with it.
 */

type LonLat = [number, number];

/** The GeoJSON of a ring being drawn, as `setData` of a map source takes it. */
export interface DraftGeoJson {
  type: "FeatureCollection";
  features: {
    type: "Feature";
    properties: Record<string, unknown>;
    geometry: { type: string; coordinates: unknown };
  }[];
}

/** Purpose: the points set so far as GeoJSON: a line through them (from two points on) and each point. */
export function draftGeoJson(points: LonLat[]): DraftGeoJson {
  return {
    type: "FeatureCollection",
    features: [
      ...(points.length >= 2
        ? [
            {
              type: "Feature" as const,
              properties: {},
              geometry: { type: "LineString", coordinates: points },
            },
          ]
        : []),
      ...points.map((p) => ({
        type: "Feature" as const,
        properties: {},
        geometry: { type: "Point", coordinates: p },
      })),
    ],
  };
}

/**
 * Purpose: add the source and the two layers of a ring being drawn, unless the map has them.
 * Inputs: the map and the ids to use (each editor has its own). Side effects: adds a source and two layers.
 */
export function ensureDraftLayers(
  map: MapLibreMap,
  ids: { source: string; line: string; points: string },
): void {
  if (!map.getSource(ids.source))
    map.addSource(ids.source, { type: "geojson", data: draftGeoJson([]) as never });
  if (!map.getLayer(ids.line))
    map.addLayer({
      id: ids.line,
      type: "line",
      source: ids.source,
      filter: ["==", ["geometry-type"], "LineString"],
      paint: { "line-color": "#b45309", "line-width": 2, "line-dasharray": [2, 1] },
    });
  if (!map.getLayer(ids.points))
    map.addLayer({
      id: ids.points,
      type: "circle",
      source: ids.source,
      filter: ["==", ["geometry-type"], "Point"],
      paint: {
        "circle-radius": 5,
        "circle-color": "#fff",
        "circle-stroke-color": "#b45309",
        "circle-stroke-width": 2,
      },
    });
}

/** Purpose: take layers and then sources off the map, those it has. */
export function removeLayersAndSources(map: MapLibreMap, layers: string[], sources: string[]): void {
  for (const l of layers) if (map.getLayer(l)) map.removeLayer(l);
  for (const s of sources) if (map.getSource(s)) map.removeSource(s);
}
