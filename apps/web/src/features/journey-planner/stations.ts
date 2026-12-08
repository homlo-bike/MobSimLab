/**
 * What the drawings record about the stations a journey uses (issue #289): step-free access and bike parking
 * from the Create tab, the park and ride status and the tariff zones from the Schematic tab. They decide
 * which stops a step-free journey may use, where a journey may start by bicycle or by car, and the fare.
 */
import { fareValue, inside, tripFare, type FareStructure } from "../fares/model";
import type { SchematicDoc } from "../schematic/common";
import { defaultOrigin, layout, type Pt } from "../schematic/layout";
import { partStepFree, type SchematicNetwork } from "../schematic/lines";
import type { Journey, Leg, LonLat, Timetable } from "./types";

/** A drawn stop or platform with what the drawings record about it. */
export interface DrawnStop {
  lonlat: LonLat;
  /** null where no feature of the stop is recorded. */
  stepFree: boolean | null;
  /** The stop has bike parking (Create tab). */
  bike: boolean;
  /** Its station is marked park and ride (Schematic tab). */
  parkRide: boolean;
  /** The tariff zone its station lies in ("" outside every zone); null when no zones are drawn. */
  zone: string | null;
}

/** What one timetable stop takes from the drawn stop beside it. */
export interface StopFacts {
  bike: boolean;
  parkRide: boolean;
  zone: string | null;
}

/** Farthest a drawn stop may be from a timetable stop to give it what the drawings record, m (as the demand model). */
export const STOP_MATCH_M = 50;

/**
 * Purpose: the drawn stops and platforms with their facilities, park and ride status and tariff zone.
 * The zones need the network map's layout, which takes seconds on a large network, so it runs only when
 * `withZones` is set and zones are drawn.
 */
export function drawnStops(
  net: SchematicNetwork,
  doc: SchematicDoc | null | undefined,
  withZones: boolean,
): DrawnStop[] {
  const zones = withZones ? (doc?.areas ?? []).filter((a) => a.kind === "zone" && a.points.length >= 3) : [];
  let pos: Pt[] = [];
  if (zones.length) {
    const origin = doc?.origin ?? defaultOrigin(net);
    pos = layout(net, [origin[0], origin[1]], doc?.pins ?? {}, doc?.straighten !== false).pos;
  }
  return net.stations.flatMap((st, i) => {
    const parkRide = (doc?.statuses?.[st.key] ?? []).includes("park_and_ride");
    const p = pos[i];
    const zone = zones.length && p ? (zones.find((z) => inside(p, z.points))?.id ?? "") : null;
    return st.parts.map((part) => ({
      lonlat: part.lonlat,
      stepFree: partStepFree(part),
      bike: part.features.includes("bike_parking"),
      parkRide,
      zone,
    }));
  });
}

/** Purpose: the drawn stop nearest a point within `STOP_MATCH_M`, or null. */
function nearest(drawn: readonly DrawnStop[], p: LonLat): DrawnStop | null {
  let best: DrawnStop | null = null;
  let bestM = STOP_MATCH_M;
  const kx = 111_320 * Math.cos((p[1] * Math.PI) / 180);
  for (const d of drawn) {
    const dx = (d.lonlat[0] - p[0]) * kx;
    if (Math.abs(dx) > bestM) continue;
    const m = Math.hypot(dx, (d.lonlat[1] - p[1]) * 110_574);
    if (m <= bestM) {
      best = d;
      bestM = m;
    }
  }
  return best;
}

/**
 * Purpose: the timetable's stops with what the drawn stop beside each records. A stop with a drawn stop
 * within 50 m is step-free (`wheelchair_boarding` 1) when that stop has step-free access, a lift or a ramp,
 * and not step-free (2) otherwise, also when nothing is recorded about it. A stop with no drawn stop near
 * keeps what its GTFS feed says; a stop that says nothing is not step-free for a step-free journey.
 * Output: the timetable (the same object when nothing is drawn) and the facts by stop id.
 */
export function withStopFacts(
  tt: Timetable,
  drawn: readonly DrawnStop[],
): { timetable: Timetable; facts: Map<string, StopFacts> } {
  const facts = new Map<string, StopFacts>();
  if (!drawn.length) return { timetable: tt, facts };
  const stops = tt.stops.map((s) => {
    const d = nearest(drawn, [s.stop_lon, s.stop_lat]);
    if (!d) return s;
    facts.set(s.stop_id, { bike: d.bike, parkRide: d.parkRide, zone: d.zone });
    return { ...s, wheelchair_boarding: d.stepFree ? (1 as const) : (2 as const) };
  });
  return { timetable: { ...tt, stops }, facts };
}

/**
 * Purpose: the stops a ride passes, from where it is boarded to where it is left, in order. The planner names
 * a trip of a frequency pattern `<pattern>@<departure>` and a trip that runs on as another `<a>+<b>`.
 * Output: the stop ids, or just the two ends when the trip is not in the timetable.
 */
export function rideStops(tt: Timetable, leg: Extract<Leg, { type: "ride" }>): string[] {
  const ends = [leg.from.stop_id, leg.to.stop_id].filter((s): s is string => !!s);
  const trips = new Map(tt.trips.map((t) => [t.trip_id, t]));
  const patterns = new Map(tt.frequency_patterns.map((p) => [p.pattern_id, p]));
  const all: string[] = [];
  for (const id of leg.trip_id.split("+")) {
    const t = trips.get(id);
    const p = t ? null : patterns.get(id.slice(0, id.lastIndexOf("@")));
    const stops = t
      ? [...t.stop_times].sort((a, b) => a.stop_sequence - b.stop_sequence).map((s) => s.stop_id)
      : (p?.stops.map((s) => s.stop_id) ?? null);
    if (!stops) return ends;
    // A trip that runs on calls at the joining stop once.
    all.push(...(all.length && all[all.length - 1] === stops[0] ? stops.slice(1) : stops));
  }
  const from = all.indexOf(leg.from.stop_id ?? "");
  const to = from < 0 ? -1 : all.indexOf(leg.to.stop_id ?? "", from + 1);
  return from < 0 || to < 0 ? ends : all.slice(from, to + 1);
}

const metresBetween = (p: LonLat, q: LonLat) =>
  Math.hypot((q[0] - p[0]) * Math.cos((p[1] * Math.PI) / 180), q[1] - p[1]) * 111_320;

/** What a journey costs in fares, and what the fare is based on. */
export interface JourneyFare {
  /** In 2023 international dollars (PPP), as the fare settings keep them. */
  intl: number;
  structure: FareStructure;
  /** km on board (distance fares) and tariff zones passed (zonal fares). */
  km: number;
  zones: number;
}

/**
 * Purpose: the fare of a journey as one ticket under the project's fare structure, changes free (issue #289):
 * a flat fare; the first zone and each further tariff zone the rides pass (a stop outside every zone is a zone
 * of its own, as the fare table counts them; one zone when no zones are drawn); or the base fare and the
 * kilometres on board, along the stops (capped at the maximum fare).
 * Output: null for a journey without a ride.
 */
export function journeyFare(
  j: Journey,
  tt: Timetable,
  facts: ReadonlyMap<string, StopFacts>,
  structure: FareStructure,
  own: Record<string, number> | undefined,
): JourneyFare | null {
  const rides = j.legs.filter((l): l is Extract<Leg, { type: "ride" }> => l.type === "ride");
  if (!rides.length) return null;
  const at = new Map(tt.stops.map((s) => [s.stop_id, [s.stop_lon, s.stop_lat] as LonLat]));
  let km = 0;
  const seen = new Set<string>();
  let zoned = false;
  for (const r of rides) {
    const stops = rideStops(tt, r);
    for (let i = 1; i < stops.length; i++) {
      const p = at.get(stops[i - 1]!);
      const q = at.get(stops[i]!);
      if (p && q) km += metresBetween(p, q) / 1000;
    }
    for (const s of stops) {
      const z = facts.get(s)?.zone;
      if (z !== null && z !== undefined) {
        zoned = true;
        seen.add(z);
      }
    }
  }
  const zones = zoned ? Math.max(1, seen.size) : 1;
  const v = (key: string) => fareValue(key, own)[1];
  const intl = tripFare(
    structure,
    {
      flat: v("fare.flat"),
      first: v("fare.zonal.first_zone"),
      extra: v("fare.zonal.extra_zone"),
      base: v("fare.distance.base"),
      perKm: v("fare.distance.per_km"),
      max: v("fare.distance.max"),
    },
    km,
    zones,
  );
  return { intl, structure, km, zones };
}
