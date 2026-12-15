/**
 * Stop length and step-free boarding as design rules of the Checks panel, for the stops whose length or kerb height
 * the planner set in the street line tool: a stop needs, for each loading area, the vehicle's length plus
 * `street.stop_berth_extra_m`; and the step between the kerb and the vehicle floor (`street.vehicle_floor_height_mm`)
 * may be at most `street.stop_max_step_mm` (level boarding at BRT stops).
 */
import { paramNumber, type PreferencesDoc } from "../../workspace/preferences";
import type { StreetLinesDoc } from "./saved";

/** A stop too short for its loading areas, or with too big a step between kerb and floor. */
export type StopBuildFinding =
  | {
      kind: "length";
      /** Where the stop is: the line's and the point's index in the saved street lines. */
      lineIndex: number;
      pointIndex: number;
      line: string;
      stop: string;
      lengthM: number;
      areas: number;
      vehicleM: number;
      needM: number;
    }
  | {
      kind: "step";
      lineIndex: number;
      pointIndex: number;
      line: string;
      stop: string;
      kerbMm: number;
      floorMm: number;
      stepMm: number;
      limitMm: number;
    };

/**
 * Purpose: the findings of the stop length and step-free boarding checks for the project's street lines.
 * Inputs: the saved street lines, the project's preference values. Output: the findings, in line and stop order.
 */
export function stopBuildFindings(
  streetLines: StreetLinesDoc | null | undefined,
  values: PreferencesDoc["values"] | undefined,
): StopBuildFinding[] {
  const out: StopBuildFinding[] = [];
  const extra = paramNumber("street.stop_berth_extra_m", values);
  const defaultAreas = Math.max(1, Math.round(paramNumber("street.stop_loading_areas", values)));
  for (const [i, l] of (streetLines?.lines ?? []).entries()) {
    const mode = l.profile.mode;
    const line = l.name || `${i + 1}`;
    const floor = paramNumber("street.vehicle_floor_height_mm", values, mode);
    const limit = paramNumber("street.stop_max_step_mm", values, mode);
    for (const [k, p] of l.points.entries()) {
      if (p.kind === "via") continue;
      const stop = p.name || l.view.points[k]?.name || `${k + 1}`;
      if (p.length_m !== undefined) {
        const areas = p.loading_areas ?? defaultAreas;
        const need = areas * (l.profile.length_m + extra);
        if (p.length_m < need - 1e-6)
          out.push({
            kind: "length",
            lineIndex: i,
            pointIndex: k,
            line,
            stop,
            lengthM: p.length_m,
            areas,
            vehicleM: l.profile.length_m,
            needM: need,
          });
      }
      if (p.kerb_height_mm !== undefined) {
        const step = floor - p.kerb_height_mm;
        if (Math.abs(step) > limit + 1e-6)
          out.push({
            kind: "step",
            lineIndex: i,
            pointIndex: k,
            line,
            stop,
            kerbMm: p.kerb_height_mm,
            floorMm: floor,
            stepMm: step,
            limitMm: limit,
          });
      }
    }
  }
  return out;
}
