/**
 * The ferry lines a simulation runs (worker/src/mobsim_worker/jobs/ferry.py): each ferry line the water route kit
 * built, as the journey planner rides it, with its piers' berths and the shortest turnaround at its ends, so the
 * server runs its timetable with late starts and the berths each pier has.
 */
import { tNow } from "../../i18n/i18n";
import { type WaterDoc, waterSettingsOf } from "../../kits/lineSave";
import { pluginLineOf, type SavedPluginLine } from "../../kits/saved";
import { projectValues } from "../../plugins/registry";

/** A ferry line as the simulation takes it (apps/api/src/simulation/sim-lab.ts `ferryLine`). */
export interface FerryRunLine {
  id: string;
  name: string;
  color: string;
  headway_s: number;
  /** Both ends' layover per round trip, as planned (with the slack the vessels' count leaves). */
  layover_s: number;
  /** The shortest turnaround at an end. */
  turn_s: number;
  stops: { name: string; pier: number }[];
  piers: { name: string; berths: number }[];
  directions: { stop: number; run_s: number; dwell_s: number }[][];
}

/** What a ferry step found per line (worker `jobs/ferry.py` `run_line`). */
export interface FerryLineResult {
  id: string;
  name: string;
  color: string;
  headway_s: number;
  vessels: number;
  cycle_s: number;
  trips: number;
  per_hour: number;
  departures: number;
  punctuality: number;
  mean_delay_s: number;
  p95_delay_s: number;
  residual_delay_s: number;
  recovers: boolean;
  holds: number;
  held_s: number;
  berths: { pier: number; name: string; berths: number; peak: number; holds: number; held_s: number }[];
  runs: number;
}

/** What a ferry step found (worker `jobs/ferry.py` `run_ferries`). */
export interface FerryResult {
  lines: FerryLineResult[];
  late_threshold_s: number;
  residual_delay_s: number;
}

/**
 * Purpose: the project's ferry lines for a simulation, in the order of their keys.
 * Inputs: the saved plugin lines by key (the tools that are on), the project's preference values.
 * Output: one line per ferry line with two stops or more and both directions built; none when there is none.
 */
export function ferryRunLines(
  saved: Readonly<Record<string, SavedPluginLine>>,
  prefs: Readonly<Record<string, number>> | null | undefined,
): FerryRunLine[] {
  const out: FerryRunLine[] = [];
  for (const [key, s] of Object.entries(saved)) {
    if (s.kit !== "water-route") continue;
    const line = pluginLineOf(s);
    const doc = s.doc as WaterDoc | null;
    if (!line || !doc || line.directions.length < 2 || line.headwayS <= 0) continue;
    if (line.directions.some((d) => d.length < 2)) continue;
    if (doc.calls.length !== line.stops.length || doc.calls.some((c) => !doc.piers[c.pier])) continue;
    const { vessel, layover, pax } = waterSettingsOf(doc, projectValues(doc.mode, doc.vessel, prefs));
    // The shortest turnaround, as the kit takes it: the layover, at least the vessel's shortest dwell and the
    // time its passengers take to leave and board over the end pier's gangways.
    const rate = Math.max(0.1, vessel.boarding_pax_per_min_per_gangway);
    const boarding = (pier: number) => (pax / (rate * Math.max(1, doc.piers[pier]!.gangways))) * 60;
    const ends = [doc.calls[0]!.pier, doc.calls[doc.calls.length - 1]!.pier];
    const turn = Math.max(layover, vessel.min_dwell_s, ...ends.map(boarding));
    out.push({
      id: key,
      name: line.name || key,
      color: line.color,
      headway_s: Math.max(60, line.headwayS),
      layover_s: line.layoverS ?? 2 * turn,
      turn_s: turn,
      stops: doc.calls.map((c, i) => ({ name: line.stops[i]!.name, pier: c.pier })),
      piers: doc.piers.map((p, i) => ({
        name: p.name || tNow("ferry.pier", { n: i + 1 }),
        berths: Math.min(50, Math.max(1, Math.round(p.berths))),
      })),
      directions: line.directions
        .slice(0, 2)
        .map((d) =>
          d.map((x) => ({ stop: x.stop, run_s: Math.max(0, x.run_s), dwell_s: Math.max(0, x.dwell_s) })),
        ),
    });
  }
  return out;
}
