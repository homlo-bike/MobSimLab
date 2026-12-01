import type { SwitchChoice } from "./types";

/**
 * The project's own design rules for its railway (Project preferences → Design rules per mode, the delays in
 * traffic and the switches it uses), as every rail engine of the page is to build with them. The railway editor
 * set them on its own engine only, so the Tables, the timetables, the costs and the exports checked curves
 * against the assumption library's values and found errors the editor's Checks did not (Syria test, bug 49).
 */
export interface ProjectRailRules {
  /** Values for the engine's `set_values`: design rules per mode (`<mode>.<field>`) and the delay shares. */
  values: Record<string, number | string>;
  /** The switches and crossings the project uses, or null for the catalogue as it is. */
  switchChoice: SwitchChoice | null;
}

const NONE: ProjectRailRules = { values: {}, switchChoice: null };
let current: ProjectRailRules = NONE;

/**
 * Purpose: set the open project's railway rules for the engines loaded from now on (null when it closes).
 * Side effects: changes what `projectRailRules` gives.
 */
export function setProjectRailRules(rules: ProjectRailRules | null): void {
  current = rules ?? NONE;
}

/** Purpose: the open project's railway rules (none: the assumption library's values). */
export function projectRailRules(): ProjectRailRules {
  return current;
}

/**
 * Purpose: the engine's values from the project's design rules and its delays in traffic, as the railway editor
 * gives them to its engine.
 */
export function railValues(
  designValues: Readonly<Record<string, number>> | null | undefined,
  designTexts: Readonly<Record<string, string>> | null | undefined,
  delays: { mixed_traffic: number; bus_lane: number } | null | undefined,
): Record<string, number | string> {
  return {
    ...(delays
      ? {
          street_mixed_traffic_delay_share: delays.mixed_traffic,
          street_bus_lane_delay_share: delays.bus_lane,
        }
      : {}),
    ...designTexts,
    ...designValues,
  };
}
