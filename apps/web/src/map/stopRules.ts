import type { DataDrivenPropertyValueSpecification, ExpressionSpecification } from "maplibre-gl";
import { distanceM, type LonLat } from "./geo";

/**
 * The map label rulebook for stations and stops, modelled on OpenStreetMap's own styles (OSM Carto and
 * OpenFreeMap): each station or stop has a class, and the class sets when it appears as a small dot, when it
 * becomes a symbol with its name, and when its real shape (its platforms) takes over with a small marker.
 * Names are map labels that never overlap: a more important class is placed first and keeps its name.
 * All zooms are MapLibre zooms (512 px tiles): OSM Carto's zoom 14 is zoom 13 here.
 */
export type StopClass = "hub" | "main" | "station" | "tram" | "kit" | "bus";

export interface StopRule {
  /** The small dot appears from this zoom; below it the station or stop is hidden. */
  dot: number;
  /** The dot becomes a symbol and the name appears from this zoom. */
  name: number;
  /** The real shape (platforms) takes over from this zoom, with a small marker; null when the map draws none. */
  shape: number | null;
  /** Diameters, px: the dot, the symbol and the marker over the real shape. */
  dotPx: number;
  symbolPx: number;
  markerPx: number;
  /** Size of the name, px, and whether it is bold. */
  textPx: number;
  bold: boolean;
}

export const STOP_RULES: Record<StopClass, StopRule> = {
  hub: { dot: 10, name: 11, shape: 15, dotPx: 6, symbolPx: 10, markerPx: 6, textPx: 13, bold: true },
  main: { dot: 11, name: 12, shape: 15, dotPx: 5, symbolPx: 9, markerPx: 6, textPx: 12, bold: true },
  station: { dot: 11, name: 13, shape: 15, dotPx: 4, symbolPx: 8, markerPx: 6, textPx: 12, bold: true },
  tram: { dot: 13, name: 15, shape: 16, dotPx: 4, symbolPx: 7, markerPx: 5, textPx: 11, bold: false },
  kit: { dot: 12, name: 13, shape: null, dotPx: 4, symbolPx: 8, markerPx: 8, textPx: 11, bold: false },
  bus: { dot: 14, name: 16, shape: null, dotPx: 4, symbolPx: 7, markerPx: 7, textPx: 11, bold: false },
};

/** Most important first: labels are placed in this order, so the first wins where two would overlap. */
export const CLASS_ORDER: readonly StopClass[] = ["hub", "main", "station", "tram", "kit", "bus"];

/** Rail modes whose stops count as tram stops (the others are stations). */
const TRAM_MODES = new Set(["tram", "light_rail"]);

export interface ClassInputs {
  id: number;
  mode: string;
  /** Platform faces at the station. */
  platform_edges: number;
}

/**
 * Purpose: the class of a rail station.
 * Inputs: the station, the service lines (their station ids, terminal to terminal) and whether another mode
 * (a street stop, cable car station or ferry pier) stops at the same place.
 * Output: hub (3+ lines, or shared with another mode), main (a line ends there, 2 lines, or a heavy rail or metro
 * station with 4+ platform faces), station (other heavy rail and metro) or tram (other tram and light rail).
 */
export function railStationClass(
  st: ClassInputs,
  lines: readonly { stations: readonly number[] }[],
  sharedWithOtherMode: boolean,
): StopClass {
  let serving = 0;
  let terminal = false;
  for (const l of lines) {
    if (!l.stations.includes(st.id)) continue;
    serving++;
    if (l.stations[0] === st.id || l.stations[l.stations.length - 1] === st.id) terminal = true;
  }
  const heavy = !TRAM_MODES.has(st.mode);
  if (serving >= 3 || sharedWithOtherMode) return "hub";
  if (terminal || serving === 2 || (heavy && st.platform_edges >= 4)) return "main";
  return heavy ? "station" : "tram";
}

/** Purpose: whether a point lies within `m` metres of any of `others` (lon/lat). */
export function nearAny(at: LonLat, others: readonly LonLat[], m: number): boolean {
  return others.some((o) => distanceM(at, o) <= m);
}

/**
 * Purpose: the radius of a class's dot, symbol and marker as a zoom expression: it grows smoothly from the dot
 * to the symbol, then shrinks to the marker over the last half zoom before the real shape takes over.
 */
export function stopRadius(rule: StopRule, scale = 1): ExpressionSpecification {
  const stops: number[] = [rule.dot, (rule.dotPx / 2) * scale, rule.name, (rule.symbolPx / 2) * scale];
  if (rule.shape !== null) {
    stops.push(rule.shape - 0.5, (rule.symbolPx / 2) * scale, rule.shape, (rule.markerPx / 2) * scale);
  }
  return ["interpolate", ["linear"], ["zoom"], ...stops] as ExpressionSpecification;
}

/** Purpose: the fill of a class's mark: solid while it is a dot, white once it is a symbol (a ringed circle). */
export function stopFill(rule: StopRule, color: string): DataDrivenPropertyValueSpecification<string> {
  return ["step", ["zoom"], color, rule.name, "#ffffff"] as ExpressionSpecification;
}

/** Purpose: the ring of a class's mark: none on the dot, a ring once it is a symbol. */
export function stopRing(rule: StopRule): ExpressionSpecification {
  return ["step", ["zoom"], 0, rule.name, rule.bold ? 2 : 1.5] as ExpressionSpecification;
}

/** The fonts of station and stop names (served with the OpenFreeMap basemaps). */
export const NAME_FONT = { bold: ["Noto Sans Bold"], regular: ["Noto Sans Regular"] };

/**
 * Purpose: the layout of a class's name label: beside or under its symbol, wrapped after about 10 em, hidden
 * where it would overlap a label already placed.
 */
export function nameLayout(rule: StopRule, field: ExpressionSpecification = ["get", "name"]) {
  return {
    "text-field": field,
    "text-font": rule.bold ? NAME_FONT.bold : NAME_FONT.regular,
    "text-size": [
      "interpolate",
      ["linear"],
      ["zoom"],
      rule.name,
      rule.textPx,
      rule.name + 3,
      rule.textPx + 1,
    ],
    "text-max-width": 10,
    "text-line-height": 1.1,
    "text-variable-anchor": ["top", "bottom", "right", "left"],
    // Clear of the symbol and of a service line's numbered stop (18 px) drawn over it, as OSM Carto sets names
    // about 10 px off their station.
    "text-radial-offset": Math.max(rule.symbolPx / 2 + 3, 11) / rule.textPx,
    "text-justify": "auto",
    "text-padding": 3,
  } as const;
}

/** The colours of names: dark on a light halo (map/darkLayers swaps them on a dark basemap). */
export const NAME_PAINT = {
  "text-color": "#1f2937",
  "text-halo-color": "#ffffff",
  "text-halo-width": 1.5,
} as const;
