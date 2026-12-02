import type { LineView, LonLat, Status } from "./types";
import { withUnit } from "../../i18n/units";
import { sideBySide } from "../../map/sideBySide";

/** Minimal GeoJSON types (RFC 7946) used by the editor. */
export interface Geometry {
  type: "LineString" | "Point" | "Polygon";
  coordinates: LonLat[] | LonLat | LonLat[][];
}
export interface Feature<G extends Geometry = Geometry> {
  type: "Feature";
  properties: Record<string, unknown>;
  geometry: G;
}
export interface LineString extends Geometry {
  type: "LineString";
  coordinates: LonLat[];
}
export interface Polygon extends Geometry {
  type: "Polygon";
  coordinates: LonLat[][];
}
export interface FeatureCollection<G extends Geometry = Geometry> {
  type: "FeatureCollection";
  features: Feature<G>[];
}

/** Line colours by leg status (the route itself is drawn in the mode colour). */
export const STATUS_COLOR: Record<Status, string> = { ok: "#2563eb", warning: "#d97706", error: "#dc2626" };

const line = (coordinates: LonLat[], properties: Record<string, unknown>): Feature<LineString> => ({
  type: "Feature",
  properties,
  geometry: { type: "LineString", coordinates },
});

/** Purpose: leg polylines (in the lane driven, where the engine gives it) with `index` and `status` properties. */
export function legsToGeoJson(view: LineView): FeatureCollection<LineString> {
  return {
    type: "FeatureCollection",
    features: view.legs.map((l) =>
      line(l.lane_coords?.length ? l.lane_coords : l.coords, { index: l.index, status: l.status }),
    ),
  };
}

/**
 * Purpose: the legs of several lines, as `legsToGeoJson` draws them, with lines that share a lane put side by
 * side (map/sideBySide): each feature has `off`, its slot across the lane in line widths. Output: per line id.
 */
export function sidedLegs(
  lines: readonly { id: string; view: LineView }[],
): Map<string, FeatureCollection<LineString>> {
  const runs = sideBySide(
    lines.flatMap((l) =>
      legsToGeoJson(l.view).features.map((f) => ({
        coords: f.geometry.coordinates,
        group: l.id,
        props: { line: l.id, leg: f.properties },
      })),
    ),
  );
  const out = new Map(
    lines.map((l) => [l.id, { type: "FeatureCollection", features: [] } as FeatureCollection<LineString>]),
  );
  for (const r of runs) out.get(r.props.line)!.features.push(line(r.coords, { ...r.props.leg, off: r.off }));
  return out;
}

/** Purpose: the routes as drawn along streets the street layouts close to buses, one per leg that goes round them. */
export function setupDetoursToGeoJson(view: LineView): FeatureCollection<LineString> {
  return {
    type: "FeatureCollection",
    features: view.legs.flatMap((l) =>
      l.setup_detour ? [line(l.setup_detour.coords, { index: l.index })] : [],
    ),
  };
}

/** Purpose: pull-out and pull-in trips with a `kind` property; only the chosen ones when given. */
export function depotTripsToGeoJson(
  view: LineView,
  show: { out?: number; in?: number } = {},
): FeatureCollection<LineString> {
  return {
    type: "FeatureCollection",
    features: view.depot_trips
      .filter((t) => t.coords.length > 1)
      .filter(
        (t) =>
          (t.kind === "pull_out" ? show.out : show.in) === undefined ||
          t.stop === (t.kind === "pull_out" ? show.out : show.in),
      )
      .map((t) => line(t.coords, { kind: t.kind, stop: t.stop })),
  };
}

/**
 * Purpose: the stops to scale: each stop's waiting area on the sidewalk (`part: "wait"`) and, for a stop built as
 * a bay, the recess cut into the sidewalk where the vehicle stands (`part: "recess"`, listed first so the
 * waiting area is drawn over its edge).
 */
export function baysToGeoJson(view: LineView): FeatureCollection<Polygon> {
  const poly = (ring: LonLat[], p: { id: number; kind: string }, part: string): Feature<Polygon> => ({
    type: "Feature",
    properties: { id: p.id, kind: p.kind, part },
    geometry: { type: "Polygon", coordinates: [ring] },
  });
  return {
    type: "FeatureCollection",
    features: [
      ...view.points.filter((p) => p.recess).map((p) => poly(p.recess!, p, "recess")),
      ...view.points.filter((p) => p.bay).map((p) => poly(p.bay!, p, "wait")),
    ],
  };
}

/** Purpose: thin links from each grouped stop to the first stop of its station group. */
export function groupLinksToGeoJson(view: LineView): FeatureCollection<LineString> {
  const at = new Map(view.points.map((p) => [p.id, p.lonlat]));
  return {
    type: "FeatureCollection",
    features: view.station_groups.flatMap((g) =>
      g.stops.slice(1).map((s) => line([at.get(g.stops[0]!)!, at.get(s)!], {})),
    ),
  };
}

/** Purpose: "1.2 km" / "350 m". */
export function formatLength(m: number): string {
  return m >= 1000 ? withUnit((m / 1000).toFixed(m >= 10_000 ? 1 : 2), "km") : withUnit(Math.round(m), "m");
}

/** Purpose: "12 min" / "45 s". */
export function formatTime(s: number): string {
  return s >= 90 ? withUnit(Math.round(s / 60), "min") : withUnit(Math.round(s), "s");
}
