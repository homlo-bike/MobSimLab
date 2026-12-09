/**
 * Stop spacing as a design rule of the Checks panel: the distance between consecutive stops of every street line
 * (along its route) and every railway service line (straight between stations), against the spacing range of the
 * line's mode: the project's own range where it set one, else the assumption library's (`mode.stop_spacing_m`).
 */
import type { Network } from "../railways/types";
import type { StreetLinesDoc } from "../street-lines/saved";
import { spacingGuidance } from "./model";

/** Preference ids of a mode's shortest and longest stop spacing, m (`<id>.<mode>`). */
export const SPACING_PREF = {
  min: "check.stop_spacing_min_m",
  max: "check.stop_spacing_max_m",
} as const;

/**
 * Purpose: the stop spacing range of a mode, m: the project's shortest and longest where set, else the library's
 * low and high. Output: null when the library has no guidance for the mode and the project set none.
 */
export function spacingRange(
  mode: string,
  values: Readonly<Record<string, number>> | null | undefined,
): [number, number] | null {
  const lib = spacingGuidance(mode);
  const own = (id: string) => {
    const v = values?.[`${id}.${mode}`];
    return typeof v === "number" && Number.isFinite(v) && v > 0 ? v : undefined;
  };
  const min = own(SPACING_PREF.min) ?? lib?.[0];
  const max = own(SPACING_PREF.max) ?? lib?.[2];
  if (min === undefined || max === undefined) return null;
  return [Math.min(min, max), Math.max(min, max)];
}

/**
 * Purpose: the project's own stop spacing values (shortest and longest per mode), for the key of a saved stop
 * spacing result. Output: undefined when the project set none, so the key stays as it was.
 */
export function ownSpacing(
  values: Readonly<Record<string, number>> | null | undefined,
): Record<string, number> | undefined {
  const own = Object.entries(values ?? {}).filter(
    ([k]) => k.startsWith(`${SPACING_PREF.min}.`) || k.startsWith(`${SPACING_PREF.max}.`),
  );
  return own.length ? Object.fromEntries(own.sort(([a], [b]) => a.localeCompare(b))) : undefined;
}

/** One pair of consecutive stops outside the range of the line's mode. */
export interface SpacingFinding {
  line: string;
  from: string;
  to: string;
  /** Distance between the two stops, m. */
  distanceM: number;
  flag: "short" | "long";
  /** Shortest or longest spacing of the range it breaks, m. */
  limitM: number;
  /** Below half the shortest or above twice the longest spacing: a warning, else a recommendation. */
  far: boolean;
}

function finding(
  line: string,
  from: string,
  to: string,
  distanceM: number,
  range: [number, number],
): SpacingFinding | null {
  const [min, max] = range;
  if (distanceM < min - 1e-6)
    return { line, from, to, distanceM, flag: "short", limitM: min, far: distanceM < min / 2 };
  if (distanceM > max + 1e-6)
    return { line, from, to, distanceM, flag: "long", limitM: max, far: distanceM > max * 2 };
  return null;
}

/** Two consecutive stops of a line, and the distance between them. */
export interface StopPair {
  line: string;
  /** Library mode of the line (or of the first station, on the railway). */
  mode: string;
  from: string;
  to: string;
  /** Distance between the two stops, m. */
  distanceM: number;
}

/**
 * Purpose: the consecutive stop pairs of the project's street lines and railway service lines. Street lines are
 * measured along their routed legs (both directions; a pair served the same way in both is listed once), past via
 * points; service lines straight between stations, as the GIS tab's stop spacing does.
 * Inputs: the saved street lines and railway. Output: the pairs, in line order.
 */
export function stopPairs(
  streetLines: StreetLinesDoc | null | undefined,
  railway: Network | null | undefined,
): StopPair[] {
  const out: StopPair[] = [];
  for (const [i, l] of (streetLines?.lines ?? []).entries()) {
    const v = l.view;
    const points = new Map(v.points.map((p) => [p.id, p]));
    const name = l.name || `${i + 1}`;
    const seen = new Set<string>();
    for (const d of v.directions) {
      let last: number | null = null;
      let along = 0;
      for (const k of d.legs) {
        const leg = v.legs[k];
        if (!leg) continue;
        if (last === null) {
          const start = points.get(leg.from);
          if (start && start.kind !== "via") last = start.id;
          along = 0;
        }
        along += leg.length_m;
        const to = points.get(leg.to);
        if (!to || to.kind === "via") continue;
        if (last !== null && leg.status !== "error") {
          const a = points.get(last)!;
          const key = [Math.min(a.id, to.id), Math.max(a.id, to.id)].join(":");
          if (!seen.has(key)) {
            seen.add(key);
            out.push({
              line: name,
              mode: l.profile.mode,
              from: a.name || `${a.seq + 1}`,
              to: to.name || `${to.seq + 1}`,
              distanceM: along,
            });
          }
        }
        last = to.id;
        along = 0;
      }
    }
  }
  if (railway) {
    const stations = new Map(railway.stations.map((s) => [s.id, s]));
    for (const l of railway.lines ?? []) {
      const st = l.stations.flatMap((id) => (stations.has(id) ? [stations.get(id)!] : []));
      for (let k = 1; k < st.length; k++) {
        const a = st[k - 1]!;
        const b = st[k]!;
        out.push({
          line: l.name || l.id,
          mode: a.mode ?? railway.mode,
          from: a.name || `${a.id}`,
          to: b.name || `${b.id}`,
          distanceM: Math.hypot(b.x - a.x, b.y - a.y),
        });
      }
    }
  }
  return out;
}

/**
 * Purpose: the stop pairs of the project's street lines and railway service lines that are closer or further apart
 * than their mode's range (`stopPairs`). Inputs: the saved street lines and railway, the project's preference
 * values. Output: the findings, in line order.
 */
export function spacingFindings(
  streetLines: StreetLinesDoc | null | undefined,
  railway: Network | null | undefined,
  values: Readonly<Record<string, number>> | null | undefined,
): SpacingFinding[] {
  return stopPairs(streetLines, railway).flatMap((p) => {
    const range = spacingRange(p.mode, values);
    const f = range && finding(p.line, p.from, p.to, p.distanceM, range);
    return f ? [f] : [];
  });
}
