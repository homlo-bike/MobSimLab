/**
 * The timetable Run saves: Sim Lab's Run plans the railway's service lines of the scenario shown (as the railway
 * tool's Publish timetable did) and saves the weekday's trains as the project's `rail-timetable`, with the tracks
 * the lines' trains use and the planner's report, which the railway tool shows until the drawing changes.
 *
 * Each scenario keeps the timetable of its own latest Run: the document's top level is the latest Run's (which
 * the server's runs and exports read), with the scenario it is of and when it ran, and `others` holds the latest
 * Run of every other scenario. The journey planner and the railway tool read the scenario shown's.
 */
import { useSyncExternalStore } from "react";
import { hashText } from "../../projects/inputKey";
import type { Timetable } from "../journey-planner/types";
import { type LinePaths, publishedLinePaths } from "../railways/linePaths";
import { publishKey } from "../railways/railEditorDefaults";
import { fetchTerrainHeights, type HeightsFetcher } from "../railways/terrainTiles";
import type { Network, ServicePublication } from "../railways/types";
import { DAY_TYPES, type ServiceCalendar } from "../../workspace/calendar";
import { type DayPublications, dayEngineLines, planDaysAway, publishOptionsFrom } from "./railPublish";

export {
  MAX_TIMETABLE_DOC_BYTES,
  type RunTimetableDoc,
  scenarioTimetable,
  withScenarioTimetable,
} from "./scenarioTimetables";

/** The weekday's report of the plan Run saved: each line's trips and trains, its notes and its findings. */
export type RunReport = Pick<ServicePublication, "lines" | "notes" | "note_msgs" | "checks">;

/** What Run saves as the project's `rail-timetable`. */
export type RunTimetable = Timetable & {
  /** The tracks each line's trains use (every day type together). */
  line_paths: LinePaths;
  /** The weekday's report, for the railway tool. */
  report?: RunReport;
  /** The drawing it was planned on (`runTimetableKey`): the railway tool shows the report while it is the same. */
  drawing?: string;
  /** The scenario it was planned for; absent in timetables saved before scenarios kept their own: the base's. */
  scenario?: string;
  /** When the Run that saved it planned it (ISO 8601); absent in timetables saved before. */
  at?: string;
};

/** Purpose: a short fingerprint of a railway drawing, to tell whether a saved timetable was planned on it. */
export const runTimetableKey = (doc: Network) => hashText(publishKey(doc));

/**
 * Purpose: plan the railway's service lines for every day type with lines (in workers, with the terrain heights,
 * as the calculation does: the same plan is made once) and make the timetable Run saves.
 * Inputs: the railway of the scenario shown, the project calendar, the project's preference values, the height
 * source (tests inject one).
 * Output: the timetable to save; null when the railway has no tracks or no service lines. Throws when the heights
 * did not load or the lines could not be planned.
 */
export async function planRunTimetable(
  railway: Network,
  cal: ServiceCalendar,
  values: Readonly<Record<string, number>> | null | undefined,
  fetchHeights: HeightsFetcher = fetchTerrainHeights,
): Promise<RunTimetable | null> {
  const lines = DAY_TYPES.map((d) => [d, dayEngineLines(railway, d, cal, values)] as const);
  if (!railway.tracks.length || !lines.some(([, l]) => l.length)) return null;
  // The plan's own build gives the topology: the railway is built once (with its heights) for both.
  const { publications, topology } = await planDaysAway(
    railway,
    lines,
    publishOptionsFrom(values),
    fetchHeights,
  );
  if (!Object.keys(publications).length) return null;
  return runTimetableOf(railway, publications, JSON.parse(topology));
}

/** Why the last Run saved no timetable, for the drawing it was of (`runTimetableKey`); null once one is saved. */
export type RunFailure = { drawing: string; text: string } | null;

let failure: RunFailure = null;
const listeners = new Set<() => void>();

/**
 * Purpose: keep why the last Run saved no timetable, so the railway tool shows it while the drawing is the same,
 * also with the message console off. Inputs: the failure, or null once a timetable is saved.
 */
export function setRunFailure(next: RunFailure): void {
  if (next?.drawing === failure?.drawing && next?.text === failure?.text) return;
  failure = next;
  listeners.forEach((f) => f());
}

/** Purpose: hear of each change of the failure; returns how to stop (one function, so React subscribes once). */
function subscribeFailure(f: () => void): () => void {
  listeners.add(f);
  return () => listeners.delete(f);
}

/** Purpose: the failure as it is now. */
const currentFailure = () => failure;

/** Purpose: why the last Run saved no timetable (see `setRunFailure`). */
export function useRunFailure(): RunFailure {
  return useSyncExternalStore(subscribeFailure, currentFailure);
}

/**
 * Purpose: the timetable Run saves from the plan of each day type: the weekday's trains (without weekday lines,
 * the first day type's), the tracks the lines' trains use on any day, the weekday's report and the drawing's key.
 * Inputs: the railway planned, the plan per day type, the topology of the build it was planned on.
 * Output: the timetable; null when no day type was planned.
 */
export function runTimetableOf(
  railway: Network,
  publications: DayPublications,
  topology: unknown,
): RunTimetable | null {
  // The journey planner rides the weekday; without weekday lines, the first day type with lines.
  const day = publications.weekday ?? DAY_TYPES.map((d) => publications[d]).find(Boolean);
  if (!day) return null;
  const sections = Object.values(publications).flatMap((p) => p?.section_trains ?? []);
  return {
    ...day.timetable,
    line_paths: publishedLinePaths(railway, sections, topology),
    report: {
      lines: day.lines,
      notes: day.notes,
      ...(day.note_msgs ? { note_msgs: day.note_msgs } : {}),
      ...(day.checks ? { checks: day.checks } : {}),
    },
    drawing: runTimetableKey(railway),
  };
}
