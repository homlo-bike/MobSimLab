// SPDX-License-Identifier: AGPL-3.0-or-later
import type { GeoJSONSource, GeoJSONSourceSpecification, Map as MapLibreMap } from "maplibre-gl";
import { GAIN_COLORS } from "../accessibility/mapLayer";
import { classOf, type ZoneMapValue } from "./zoneMap";

const SRC = "benefit-zones";
const FILL = "benefit-zones-fill";
const LINE = "benefit-zones-line";
const BAND = "benefit-zones-band";

/** A loss, no change, then the five classes of a gain (light to dark green, as the access map). */
export const LOSS_COLOR = "#dc2626";
export const NONE_COLOR = "#e2e8f0";
export const ZONE_COLORS = GAIN_COLORS;
/** The outline of each income band, lowest to highest (1 to 5), and of zones with no income set. */
export const BAND_COLORS = ["#7c2d12", "#c2410c", "#a16207", "#1d4ed8", "#6d28d9"] as const;
export const BAND_NONE = "#64748b";

type Data = GeoJSONSourceSpecification["data"];

/** Purpose: a zone's fill colour for its value with `gainClasses` bounds (null: not drawn). */
export function zoneColor(v: number | null, bounds: readonly number[]): string | null {
  const c = classOf(v, bounds);
  if (c === null) return null;
  if (c < 0) return LOSS_COLOR;
  if (c === 0) return NONE_COLOR;
  return ZONE_COLORS[Math.min(ZONE_COLORS.length - 1, c - 1)]!;
}

/**
 * Purpose: draw the zones shaded by value and, when asked, outlined by income band.
 * Side effects: adds or updates the `benefit-zones` source and layers.
 */
export function drawZoneMap(
  map: MapLibreMap,
  zones: readonly ZoneMapValue[],
  bounds: readonly number[],
  bands: boolean,
): void {
  const data = {
    type: "FeatureCollection",
    features: zones.flatMap((z) => {
      const color = zoneColor(z.value, bounds);
      if (!color) return [];
      const band = z.band === null ? BAND_NONE : (BAND_COLORS[z.band - 1] ?? BAND_NONE);
      return [
        {
          type: "Feature",
          properties: { id: z.id, color, band },
          geometry: { type: "Polygon", coordinates: [z.ring] },
        },
      ];
    }),
  } as Data;
  const src = map.getSource(SRC) as GeoJSONSource | undefined;
  if (src) src.setData(data as never);
  else {
    map.addSource(SRC, { type: "geojson", data });
    map.addLayer({
      id: FILL,
      type: "fill",
      source: SRC,
      paint: { "fill-color": ["get", "color"], "fill-opacity": 0.7 },
    });
    map.addLayer({
      id: LINE,
      type: "line",
      source: SRC,
      paint: { "line-color": "#64748b", "line-width": 0.5 },
    });
    map.addLayer({
      id: BAND,
      type: "line",
      source: SRC,
      paint: { "line-color": ["get", "band"], "line-width": 2.5 },
    });
  }
  map.setLayoutProperty(BAND, "visibility", bands ? "visible" : "none");
}

/** Purpose: take the zone map's layers off the map. */
export function removeZoneMap(map: MapLibreMap): void {
  for (const id of [BAND, LINE, FILL]) if (map.getLayer(id)) map.removeLayer(id);
  if (map.getSource(SRC)) map.removeSource(SRC);
}
