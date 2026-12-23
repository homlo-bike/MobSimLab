import { tNow } from "../i18n/i18n";
import type { PluginLineInput } from "../features/journey-planner/network";
import type { PluginMode } from "../plugins/registry";
import { sectionGround, type TerrainProfiles } from "../terrain/terrain";
import { spanSystem, vesselType } from "./engine";
import type { SavedPluginLine } from "./saved";
import { catalogueVessel } from "./vesselCatalogue";
import { catalogueCabin } from "./cabinCatalogue";
import type {
  GroundSample,
  Pier,
  SpanStation,
  SpanSystem,
  SpanView,
  SpeedZone,
  TowerInput,
  VesselType,
  WaterCall,
  WaterView,
} from "./types";

/**
 * What the cable car and ferry editors save of a line, worked out the same way wherever the line is drawn: in the
 * page's editors (SpanLineEditor, WaterRouteEditor) and on the server for agents (server/pluginLines.ts).
 */

/** What the planner drew with the straight spans kit, saved with the project. */
export interface SpanDoc {
  name: string;
  mode: string;
  system: string;
  stations: SpanDocStation[];
  /** Per section: `null` for automatic towers, else the planner's towers. */
  towers: (TowerInput[] | null)[];
  /** Planner's line speed and cabin interval, over the parameter values. */
  lineSpeed: number | null;
  interval: number | null;
  /** Planner's longest span between supports for the automatic towers, over the parameter value. */
  maxSpan?: number | null;
  /** Ground from the terrain model and OpenStreetMap buildings (default); false for typed heights only. */
  terrain?: boolean;
  /** Catalogue cabin (vehicles/cable-car/) the line runs, or null for the plugin's values of the system. */
  cabinId?: string | null;
}

/** A station of the drawing: `elevation_typed` marks a height the planner typed over the terrain's. */
export type SpanDocStation = SpanStation & { elevation_typed?: boolean };

/** What the planner drew with the water route kit, saved with the project. */
export interface WaterDoc {
  name: string;
  mode: string;
  vessel: string;
  piers: Pier[];
  calls: WaterCall[];
  zones: SpeedZone[];
  headwayMin: number;
  /** Planner's overrides, over the parameter values. */
  layoverS: number | null;
  paxPerCall: number | null;
  speedKn: number | null;
  /** Catalogue vessel (vehicles/ferry/) the line runs, or null for the plugin's values of the vessel type. */
  vesselId?: string | null;
}

/** Terrain spacing along a cable car section: ropeway spans are short, so closer than the 50 m default. */
export const SPAN_TERRAIN_SPACING_M = 25;

/**
 * Purpose: the kit's stations and ground from the drawing and the terrain: a station without a typed
 * height stands on the terrain; each section's ground follows the terrain and the buildings under it.
 * Inputs: the stations, the terrain profiles of the sections (or null), the section lengths the kit
 * measures. Output: stations with heights, and ground samples per section (null without terrain).
 */
export function withTerrain(
  stations: SpanDocStation[],
  terrain: TerrainProfiles | null,
  lengths: number[],
): { stations: SpanStation[]; ground: (GroundSample[] | null)[] } {
  if (!terrain || terrain.lines.length !== Math.max(0, stations.length - 1)) {
    return { stations, ground: [] };
  }
  const at = (i: number) => {
    const line = i < terrain.lines.length ? terrain.lines[i] : terrain.lines[i - 1];
    const s = i < terrain.lines.length ? line?.samples[0] : line?.samples[line.samples.length - 1];
    return s?.elevationM ?? 0;
  };
  return {
    stations: stations.map((s, i) =>
      s.elevation_typed ? s : { ...s, elevation_m: Math.round(at(i) * 10) / 10 },
    ),
    ground: terrain.lines.map((l, i) => sectionGround(l, lengths[i] ?? l.lengthM)),
  };
}

/**
 * Purpose: the straight spans system of a drawing: the plugin's values for its mode and system, then the
 * catalogue cabin's places when the line runs one (its highest line speed caps the plugin's line speed, so a
 * faster cabin never speeds the line up), with the planner's line speed, cabin interval and longest span on top.
 */
export function spanSystemOf(
  doc: SpanDoc,
  values: Record<string, number>,
  mode: PluginMode | undefined,
): SpanSystem {
  const operation = mode?.operation === "shuttle" ? "reversible" : "continuous";
  const prefix = mode?.parameterPrefix ?? "ropeway";
  const picked = catalogueCabin(doc.cabinId, doc.system);
  const plain = spanSystem(doc.system, operation, values, {}, prefix);
  return spanSystem(
    doc.system,
    operation,
    values,
    {
      ...(picked
        ? {
            cabin_capacity: picked.places,
            line_speed_ms: Math.min(plain.line_speed_ms, picked.max_line_speed_ms),
          }
        : {}),
      ...(doc.lineSpeed ? { line_speed_ms: doc.lineSpeed } : {}),
      ...(doc.interval ? { cabin_interval_s: doc.interval } : {}),
      ...(doc.maxSpan ? { max_span_m: doc.maxSpan } : {}),
    },
    prefix,
  );
}

/**
 * Purpose: what is saved of a cable car line: the drawing, the line for the journey planner (two stops or
 * more) and the shape for the noise map. Inputs: the drawing, the kit's view of it, its system, the line's
 * colour and id.
 */
export function spanSaved(
  doc: SpanDoc,
  view: SpanView,
  system: SpanSystem,
  color: string,
  id: string,
): SavedPluginLine {
  let line: PluginLineInput | null = null;
  if (view.stops.length >= 2) {
    const stops = view.stops.map((s) => ({
      name: doc.stations[s.station]?.name || tNow("cable.station", { n: s.station + 1 }),
      lonlat: doc.stations[s.station]!.lonlat,
    }));
    const fwd = view.stops.map((s, k) => ({ stop: k, run_s: s.run_s, dwell_s: s.dwell_s }));
    const n = fwd.length;
    const bwd = fwd.map((_, k) => ({
      stop: n - 1 - k,
      run_s: k === 0 ? 0 : fwd[n - k]!.run_s,
      dwell_s: fwd[n - 1 - k]!.dwell_s,
    }));
    line = {
      id,
      name: doc.name,
      mode: doc.mode,
      color,
      stops,
      directions: [fwd, bwd],
      headwayS: Math.max(60, view.headway_s),
    };
  }
  return {
    kit: "straight-spans",
    doc,
    line,
    noise:
      doc.stations.length >= 2
        ? {
            kit: "straight-spans",
            mode: doc.mode,
            system: doc.system,
            ...(catalogueCabin(doc.cabinId, doc.system) ? { cabin_id: doc.cabinId! } : {}),
            operation: system.operation,
            headway_s: view.headway_s,
            trip_time_s: view.trip_time_s,
            stations: doc.stations.map((s) => ({ lonlat: s.lonlat, kind: s.kind })),
            station_height_m: system.station_rope_height_m,
            towers: view.sections.flatMap((x) =>
              x.towers.map((tw) => ({ lonlat: tw.lonlat, height_m: tw.height_m })),
            ),
          }
        : null,
  };
}

/**
 * Purpose: the vessel, layover and passengers per call of a ferry drawing: the plugin's values for its mode
 * and vessel type, then the catalogue vessel's speed, passengers, draught and air draught when the line runs
 * one, with the planner's speed, layover and passengers on top.
 */
export function waterSettingsOf(
  doc: WaterDoc,
  values: Record<string, number>,
): { vessel: VesselType; layover: number; pax: number } {
  const picked = catalogueVessel(doc.vesselId, doc.vessel);
  const over: Partial<VesselType> = picked
    ? {
        service_speed_kn: picked.service_speed_kn,
        capacity: picked.passengers,
        ...(picked.draught_m != null ? { draught_m: picked.draught_m } : {}),
        ...(picked.air_draft_m != null ? { air_draft_m: picked.air_draft_m } : {}),
      }
    : {};
  if (doc.speedKn) over.service_speed_kn = doc.speedKn;
  const vessel = vesselType(doc.vessel, values, over);
  const layover = doc.layoverS ?? values["ferry.layover_s"] ?? 300;
  const pax = doc.paxPerCall ?? Math.round(vessel.capacity * (values["ferry.pax_per_call_share"] ?? 0.5));
  return { vessel, layover, pax };
}

/**
 * Purpose: what is saved of a ferry line: the drawing, the line for the journey planner (both directions
 * built) and the shape for the noise map. Inputs: the drawing, the kit's view of it, the line's colour and id.
 */
export function waterSaved(doc: WaterDoc, view: WaterView, color: string, id: string): SavedPluginLine {
  const order = doc.calls.map((c) => c.pier);
  const n = order.length;
  let line: PluginLineInput | null = null;
  if (view.directions.length >= 2) {
    const stops = order.map((p) => ({
      name: doc.piers[p]?.name || tNow("ferry.pier", { n: p + 1 }),
      lonlat: doc.piers[p]!.lonlat,
    }));
    // Stops are the calls in order; the backward direction visits them in reverse.
    const fwd = view.directions[0]!.map((s, k) => ({ stop: k, run_s: s.run_s, dwell_s: s.dwell_s }));
    const bwd = view.directions[1]!.map((s, k) => ({
      stop: n - 1 - k,
      run_s: s.run_s,
      dwell_s: s.dwell_s,
    }));
    line = {
      id,
      name: doc.name,
      mode: doc.mode,
      color,
      stops,
      directions: [fwd, bwd],
      headwayS: doc.headwayMin * 60,
    };
  }
  // Time a vessel lies at each pier per round trip: the dwell of each call both ways, the layover at the ends.
  const docked = doc.piers.map(() => 0);
  const at = (k: number, s: number) => {
    const p = order[k];
    if (p !== undefined && p < docked.length) docked[p]! += s;
  };
  if (view.directions.length >= 2 && n >= 2) {
    view.directions[0]!.forEach((s, k) => at(k, s.dwell_s));
    view.directions[1]!.forEach((s, k) => at(n - 1 - k, s.dwell_s));
    at(0, view.layover_first_s);
    at(n - 1, view.layover_last_s);
  }
  return {
    kit: "water-route",
    doc,
    line,
    noise:
      view.legs.length && doc.headwayMin > 0
        ? {
            kit: "water-route",
            mode: doc.mode,
            vessel: doc.vessel,
            ...(catalogueVessel(doc.vesselId, doc.vessel) ? { vessel_id: doc.vesselId! } : {}),
            headway_s: doc.headwayMin * 60,
            legs: view.legs.map((l) => ({ path: l.path, length_m: l.length_m, time_s: l.time_s })),
            berths: doc.piers.map((p, i) => ({
              lonlat: p.lonlat,
              name: p.name || tNow("ferry.pier", { n: i + 1 }),
              docked_s: docked[i]!,
            })),
          }
        : null,
  };
}
