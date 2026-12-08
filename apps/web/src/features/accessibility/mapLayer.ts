import type { GeoJSONSource, GeoJSONSourceSpecification, Map as MapLibreMap } from "maplibre-gl";
import type { LonLat } from "../journey-planner/types";

const SRC = "access-zones";
const FILL = "access-zones-fill";
const LINE = "access-zones-line";

/** Five classes, light to dark: reachable opportunities (blue) and the gain (green). */
export const REACH_COLORS = ["#eff6ff", "#bfdbfe", "#60a5fa", "#2563eb", "#1e3a8a"] as const;
export const GAIN_COLORS = ["#f0fdf4", "#bbf7d0", "#4ade80", "#16a34a", "#14532d"] as const;

/** A zone to draw: its ring, the class (0–4, null: nothing to show) and its id for picking. */
export interface ZoneShade {
  id: string;
  ring: LonLat[];
  cls: number | null;
}

type Data = GeoJSONSourceSpecification["data"];

/**
 * Purpose: class breaks for values: quantiles of the values above zero, so each colour holds about as many
 * zones. Output: four rising breaks (a value at or above break k is in class k + 1).
 */
export function breaksOf(values: readonly number[]): number[] {
  const v = values.filter((x) => x > 0).sort((a, b) => a - b);
  if (!v.length) return [1, 2, 3, 4];
  const q = (p: number) => v[Math.min(v.length - 1, Math.floor(p * v.length))]!;
  const out = [q(0.2), q(0.4), q(0.6), q(0.8)];
  for (let i = 1; i < out.length; i++) if (out[i]! <= out[i - 1]!) out[i] = out[i - 1]! + 1e-9;
  return out;
}

/** Purpose: the class of a value with `breaksOf` breaks (0 for nothing). */
export function classOf(v: number, breaks: readonly number[]): number {
  if (!(v > 0)) return 0;
  let c = 1;
  for (const b of breaks.slice(1)) if (v >= b) c++;
  return c;
}

/**
 * Purpose: draw the zones shaded by class with `colors`, the selected one outlined.
 * Side effects: adds or updates the `access-zones` source and layers.
 */
export function drawAccess(
  map: MapLibreMap,
  zones: readonly ZoneShade[],
  colors: readonly string[],
  selected: string | null,
): void {
  const data = {
    type: "FeatureCollection",
    features: zones
      .filter((z) => z.ring.length >= 4 && z.cls !== null)
      .map((z) => ({
        type: "Feature",
        properties: { id: z.id, color: colors[z.cls!] ?? colors[0], sel: z.id === selected ? 1 : 0 },
        geometry: { type: "Polygon", coordinates: [z.ring] },
      })),
  } as Data;
  const src = map.getSource(SRC) as GeoJSONSource | undefined;
  if (src) {
    src.setData(data as never);
    return;
  }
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
    paint: {
      "line-color": ["case", ["==", ["get", "sel"], 1], "#0f172a", "#64748b"],
      "line-width": ["case", ["==", ["get", "sel"], 1], 2.5, 0.5],
    },
  });
}

/** The fill layer, for picking a zone with a click. */
export const ACCESS_FILL = FILL;

/** Purpose: take the accessibility layers off the map. */
export function removeAccess(map: MapLibreMap): void {
  for (const id of [LINE, FILL]) if (map.getLayer(id)) map.removeLayer(id);
  if (map.getSource(SRC)) map.removeSource(SRC);
}
