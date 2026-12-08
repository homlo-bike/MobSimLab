/**
 * The junction report on the map (#281): each junction a street line drives through as a dot coloured by its
 * worst level of service, with the letter beside it so the colour is never the only sign.
 */
import type { GeoJSONSource, Map as MapLibreMap } from "maplibre-gl";
import type { JunctionReport, Los } from "./types";

const SRC = "road-junctions";
const LAYERS = { dot: "road-junctions-dot", label: "road-junctions-label" } as const;

/** Level of service colours, A (free) to F (over capacity). */
export const LOS_COLOURS: Record<Los, string> = {
  A: "#15803d",
  B: "#65a30d",
  C: "#ca8a04",
  D: "#ea580c",
  E: "#dc2626",
  F: "#7f1d1d",
};

/** Purpose: the junctions as GeoJSON points with their level of service and colour. */
export function junctionGeoJson(junctions: readonly JunctionReport[]) {
  return {
    type: "FeatureCollection" as const,
    features: junctions.map((j) => ({
      type: "Feature" as const,
      properties: { id: j.id, los: j.los, color: LOS_COLOURS[j.los] },
      geometry: { type: "Point" as const, coordinates: j.lonlat },
    })),
  };
}

/**
 * Purpose: show the junctions on the map, replacing those shown before.
 * Side effects: adds the source and layers once, then updates their data.
 */
export function drawJunctions(map: MapLibreMap, junctions: readonly JunctionReport[]): void {
  if (!map.isStyleLoaded?.() && !map.getSource?.(SRC)) {
    map.once?.("load", () => drawJunctions(map, junctions));
    return;
  }
  const data = junctionGeoJson(junctions);
  const src = map.getSource(SRC) as GeoJSONSource | undefined;
  if (src) {
    src.setData(data as never);
    return;
  }
  map.addSource(SRC, { type: "geojson", data: data as never });
  map.addLayer({
    id: LAYERS.dot,
    type: "circle",
    source: SRC,
    paint: {
      "circle-radius": ["interpolate", ["linear"], ["zoom"], 12, 5, 16, 9, 19, 13],
      "circle-color": ["get", "color"],
      "circle-stroke-color": "#ffffff",
      "circle-stroke-width": 2,
    },
  } as never);
  map.addLayer({
    id: LAYERS.label,
    type: "symbol",
    source: SRC,
    layout: {
      "text-field": ["get", "los"],
      "text-size": 11,
      "text-font": ["Noto Sans Bold"],
      "text-allow-overlap": true,
    },
    paint: { "text-color": "#ffffff" },
  } as never);
}

/** Purpose: take the junctions off the map. */
export function removeJunctions(map: MapLibreMap): void {
  for (const l of Object.values(LAYERS)) if (map.getLayer?.(l)) map.removeLayer(l);
  if (map.getSource?.(SRC)) map.removeSource(SRC);
}
