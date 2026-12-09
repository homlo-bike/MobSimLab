/**
 * Platform width as a design rule of the Checks panel: the side and island platform widths of each rail mode the
 * railway draws (one width per mode, Project preferences → Design rules), against the assumption library's
 * smallest width for the mode (TSI PRM: the obstacle-free width beyond the danger area at the edge).
 */
import { ruleRange, ruleValue } from "../../workspace/preferences";
import type { Network, RailMode } from "./types";

/** A platform kind of a mode narrower than the mode's minimum. */
export interface PlatformWidthFinding {
  mode: RailMode;
  kind: "side" | "island";
  /** The mode's width, m: the project's where it set one, else the library's. */
  widthM: number;
  /** The library's smallest width for the mode, m. */
  minM: number;
  /** Names of the stations with platforms of this kind. */
  stations: string[];
}

const FIELD = { side: "side_platform_width_m", island: "island_platform_width_m" } as const;

/**
 * Purpose: the platform kinds of the railway's modes whose width is below the mode's minimum.
 * Inputs: the saved railway, the project's design values (`designValuesFrom`). Output: the findings, by mode.
 */
export function platformWidthFindings(
  railway: Network | null | undefined,
  values: Readonly<Record<string, number>> | null | undefined,
): PlatformWidthFinding[] {
  if (!railway) return [];
  const used = new Map<string, string[]>();
  for (const s of railway.stations) {
    const mode = s.mode ?? railway.mode;
    // A station with no platform is laid out with one side platform.
    const kinds: ("side" | "island")[] = [];
    if (s.side_platforms > 0 || s.island_platforms === 0) kinds.push("side");
    if (s.island_platforms > 0) kinds.push("island");
    for (const k of kinds) {
      const key = `${mode}:${k}`;
      const list = used.get(key) ?? [];
      list.push(s.name || `${s.id}`);
      used.set(key, list);
    }
  }
  const out: PlatformWidthFinding[] = [];
  for (const [key, stations] of used) {
    const [mode, kind] = key.split(":") as [RailMode, "side" | "island"];
    const width = ruleValue(values, FIELD[kind], mode);
    const min = ruleRange(FIELD[kind], mode)?.[0];
    if (width === undefined || min === undefined || width >= min - 1e-9) continue;
    out.push({ mode, kind, widthM: width, minM: min, stations });
  }
  return out;
}
