/**
 * A signal corridor's plan from what the project keeps (#282): the library's values with the project's own,
 * and the travel times of the wave, for cars or for the street line chosen.
 */
import type { PreferencesDoc } from "../../workspace/preferences";
import { central } from "../road-sim/params";
import type { SavedStreetLine } from "../street-lines/saved";
import { corridorPlan, lineTravel, type CorridorPlan, type PlanValues, type Travel } from "./plan";
import type { SignalCorridor } from "./types";

type Prefs = PreferencesDoc["values"] | undefined;

/** Purpose: the plan's values from the assumption library, with the project's own. */
export function planValues(prefs: Prefs): PlanValues {
  const v = (k: string) => central(k, "*", prefs);
  return {
    saturation: v("road.junction_saturation_pcphpl"),
    lost_s: v("road.junction_lost_time_s"),
    cycle_min_s: v("road.signal_cycle_min_s"),
    cycle_max_s: v("road.signal_cycle_max_s"),
    min_green_s: v("road.signal_min_green_s"),
    intergreen_s: v("road.signal_intergreen_s"),
  };
}

/** Purpose: the street line a corridor's wave follows: by its id, else its name; undefined when gone. */
export function waveLine(
  c: Pick<SignalCorridor, "line">,
  lines: readonly SavedStreetLine[],
): SavedStreetLine | undefined {
  if (!c.line) return undefined;
  return lines.find((l) => l.id === c.line) ?? lines.find((l) => l.name === c.line);
}

/** Purpose: the speed of the wave for cars: the corridor's own, else the library's, km/h. */
export function waveSpeed(c: Pick<SignalCorridor, "speed_kmh">, prefs: Prefs): number {
  return c.speed_kmh ?? central("road.green_wave_speed_kmh", "*", prefs);
}

/**
 * Purpose: how vehicles travel between a corridor's junctions for its wave.
 * Output: cars at the corridor's speed; or the chosen line's running and dwell times, with that speed where the
 * line does not drive a stretch.
 */
export function travelOf(c: SignalCorridor, lines: readonly SavedStreetLine[], prefs: Prefs): Travel {
  const speed = waveSpeed(c, prefs);
  const line = c.wave === "line" ? waveLine(c, lines) : undefined;
  if (!line) return { kind: "cars", speed_kmh: speed };
  const t = lineTravel(
    {
      points: line.view.points.map((p) => ({ kind: p.kind, lonlat: p.lonlat })),
      legs: line.view.legs.map((l) => ({ coords: l.coords, time_s: l.time_s })),
      dwell_s: line.timing.dwellS,
    },
    c.junctions,
  );
  return { kind: "line", a: t.a, b: t.b, speed_kmh: speed };
}

/** Purpose: a corridor's plan, or null with fewer than two junctions. */
export function planOf(
  c: SignalCorridor,
  lines: readonly SavedStreetLine[],
  prefs: Prefs,
): CorridorPlan | null {
  return corridorPlan(c.junctions, travelOf(c, lines, prefs), c.weight_a, planValues(prefs));
}
