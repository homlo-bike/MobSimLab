import type { Map as MapLibreMap } from "maplibre-gl";

const SOURCE = "version-preview";
const LAYERS = ["version-preview-track", "version-preview-station"] as const;

/**
 * Purpose: draw an earlier railway version on the map over everything else (its track dashed in purple, its
 * stations as rings) and move the map to it. Replaces what was previewed before. Inputs: the map and the version
 * as GeoJSON from the API (features with `kind` "track" or "station").
 */
export function showVersionPreview(map: MapLibreMap, data: GeoJSON.FeatureCollection): void {
  clearVersionPreview(map);
  map.addSource(SOURCE, { type: "geojson", data });
  map.addLayer({
    id: LAYERS[0],
    type: "line",
    source: SOURCE,
    filter: ["==", ["get", "kind"], "track"],
    layout: { "line-cap": "round", "line-join": "round" },
    paint: { "line-color": "#7e22ce", "line-width": 4, "line-opacity": 0.85, "line-dasharray": [2, 1] },
  });
  map.addLayer({
    id: LAYERS[1],
    type: "circle",
    source: SOURCE,
    filter: ["==", ["get", "kind"], "station"],
    paint: {
      "circle-radius": 6,
      "circle-color": "#ffffff",
      "circle-stroke-color": "#7e22ce",
      "circle-stroke-width": 3,
    },
  });
  let box: [number, number, number, number] | null = null;
  const add = (p: number[]) => {
    const [x, y] = p as [number, number];
    box = box
      ? [Math.min(box[0], x), Math.min(box[1], y), Math.max(box[2], x), Math.max(box[3], y)]
      : [x, y, x, y];
  };
  for (const f of data.features) {
    const g = f.geometry;
    if (g.type === "Point") add(g.coordinates);
    else if (g.type === "LineString") g.coordinates.forEach(add);
  }
  const b = box as [number, number, number, number] | null;
  if (b)
    map.fitBounds(
      [
        [b[0], b[1]],
        [b[2], b[3]],
      ],
      { padding: 80, maxZoom: 15 },
    );
}

/** Purpose: take the previewed version off the map, if one is shown. */
export function clearVersionPreview(map: MapLibreMap): void {
  for (const id of LAYERS) if (map.getLayer(id)) map.removeLayer(id);
  if (map.getSource(SOURCE)) map.removeSource(SOURCE);
}
