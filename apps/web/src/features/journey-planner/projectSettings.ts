import { paramNumber, type PreferencesDoc } from "../../workspace/preferences";
import type { ParkMode, Settings } from "./types";

/** Journey planner settings and the assumption library key each takes the project's value from. */
const KEYS: [keyof Settings, string][] = [
  ["walk_speed_kmh", "demand.walk_speed_kmh"],
  ["walk_detour_factor", "journey.walk_detour_factor"],
  ["walk_slope_k", "journey.walk_slope_k"],
  ["min_change_s", "journey.min_change_s"],
  ["level_change_s", "journey.level_change_s"],
];

/**
 * Purpose: the journey planner settings the project sets in Project preferences → All parameters (its value
 * for every mode). Settings it leaves alone are absent, so the planner's defaults (the library's) apply.
 */
export function journeySettingsFrom(
  values: Readonly<Record<string, number>> | null | undefined,
): Partial<Settings> {
  const out: Partial<Settings> = {};
  for (const [field, key] of KEYS) {
    const v = values?.[key];
    // 0 is a real choice for the slope term (walks timed as flat); the other values must be positive.
    const ok = field === "walk_slope_k" ? (v ?? -1) >= 0 : (v ?? 0) > 0;
    if (typeof v === "number" && Number.isFinite(v) && ok) (out as Record<string, number>)[field] = v;
  }
  return out;
}

/** How a journey may reach its first station by car or by bicycle: speed, longest trip and time to park. */
export interface ParkValues {
  speedKmh: number;
  maxM: number;
  parkS: number;
}

/**
 * Purpose: the values of driving to a park and ride station and cycling to a station with bike parking, the
 * project's (Project preferences → All parameters) or else the assumption library's.
 */
export function parkValuesFrom(values: PreferencesDoc["values"] | undefined): Record<ParkMode, ParkValues> {
  return {
    car: {
      speedKmh: paramNumber("journey.park_ride.car_speed_kmh", values),
      maxM: paramNumber("journey.park_ride.max_m", values),
      parkS: paramNumber("journey.park_ride.parking_min", values) * 60,
    },
    bike: {
      speedKmh: paramNumber("analysis.cycle_speed_kmh", values),
      maxM: paramNumber("demand.bike_ride.max_m", values),
      parkS: paramNumber("demand.bike_ride.parking_min", values) * 60,
    },
  };
}
