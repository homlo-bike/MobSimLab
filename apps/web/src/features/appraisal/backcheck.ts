/**
 * The ridership back-check of the appraisal (ADR-0045, issue #337): each line's weekday boardings per route-km
 * and per vehicle in service, against the range of built systems of its mode in the assumption library. A
 * result outside the range is a note, not an error: the range is a small reference set, not a limit.
 */
import type { LineSummary } from "../costs/model";
import { type AppraisalLine, paramValue } from "./model";

export const BACKCHECK_ROUTE_KM = "appraisal.backcheck.boardings_per_route_km";
export const BACKCHECK_VEHICLE = "appraisal.backcheck.boardings_per_vehicle";

/** One measure of a line against its reference range. */
export interface BackCheckValue {
  /** The line's value (null: no route-km or no vehicles). */
  value: number | null;
  /** The low and high of the mode's reference set (null: none in the library). */
  range: [number, number] | null;
  /** Where the value falls against the range (null: nothing to compare). */
  verdict: "below" | "within" | "above" | null;
}

export interface BackCheckRow {
  id: string;
  name: string;
  mode: string;
  /** Boardings a weekday: every time a rider gets on, transfers included. */
  boardings: number;
  /** Linked trips a weekday on the line, from the demand run (null without a run that gives them). */
  linked: number | null;
  perRouteKm: BackCheckValue;
  perVehicle: BackCheckValue;
}

/** Purpose: a value against the mode's reference range of one library key. */
function against(value: number | null, key: string, mode: string, prefs: Record<string, number> | undefined) {
  const [lo, , hi] = paramValue(key, mode, prefs);
  const range: [number, number] | null = hi > 0 ? [Math.min(lo, hi), Math.max(lo, hi)] : null;
  const verdict =
    value === null || !range ? null : value < range[0] ? "below" : value > range[1] ? "above" : "within";
  return { value, range, verdict } satisfies BackCheckValue;
}

/**
 * Purpose: the back-check of each shown line with ridership: boardings a weekday (the forecast, before the
 * appraisal's ramp-up and forecast correction), linked trips from the demand run, and boardings per route-km
 * and per vehicle in service at the peak, each against the mode's reference range.
 * Inputs: the appraisal lines, the cost tables' line summaries (route-km, vehicles in service), preferences.
 * Output: one row per line. Pure.
 */
export function ridershipBackCheck(
  lines: readonly AppraisalLine[],
  summaries: readonly LineSummary[],
  prefs: Record<string, number> | undefined,
): BackCheckRow[] {
  const byId = new Map(summaries.map((s) => [s.id, s]));
  const out: BackCheckRow[] = [];
  for (const l of lines) {
    if (!l.shown || !(l.days > 0)) continue;
    const boardings = l.annual[1] / l.days;
    if (!(boardings > 0)) continue;
    const s = byId.get(l.id);
    const km = s && s.lengthKm > 0 ? s.lengthKm : null;
    const vehicles = s && s.inService > 0 ? s.inService : null;
    out.push({
      id: l.id,
      name: l.name,
      mode: l.mode,
      boardings,
      linked: l.riders ? l.riders.trips : null,
      perRouteKm: against(km ? boardings / km : null, BACKCHECK_ROUTE_KM, l.mode, prefs),
      perVehicle: against(vehicles ? boardings / vehicles : null, BACKCHECK_VEHICLE, l.mode, prefs),
    });
  }
  return out;
}
