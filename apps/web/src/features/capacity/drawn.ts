import { canBuildAway, loadRailEngine, loadRailEngineAway, type RailEngineAway } from "../railways/engine";
import { engineLines } from "../railways/serviceLines";
import type { Network, RailEngineLoader } from "../railways/types";
import { dayEngineLines } from "../timetables/railPublish";
import { DAY_TYPES, type DayTypeId, type ServiceCalendar } from "../../workspace/calendar";
import { defaultHeights, type HeightsFetcher } from "../tables/railBuild";
import { buildWithTerrain, buildWithTerrainAway, type StreetsUnder } from "../railways/terrainTiles";
import { tNow } from "../../i18n/i18n";
import { lineCannotRunNotes } from "../railways/cannotRun";

/** The drawn railway as the capacity run loads it. */
export interface DrawnNetwork {
  /** Track topology export (JSON text, contracts/rail-topology.schema.json). */
  topology: string;
  /** The service lines in the timetable planner's form: `{"service_lines": [...]}` (JSON text). */
  lines: string;
  /**
   * With a calendar: the service lines of each other day type whose lines run other times than on a weekday
   * (JSON text, as `lines`); `lines` is then the weekday's, with the calendar's peaks.
   */
  dayLines?: Partial<Record<DayTypeId, string>>;
  /**
   * The lines the timetable planner cannot run on a weekday, each with why (a train that stalls on a gradient
   * too steep for it, a platform too short), in the app language: the run then has no trips of them.
   */
  cannotRun: string[];
}

/** Why the drawn railway cannot be tested: nothing drawn, no service line ready, or errors in the drawing. */
export type DrawnProblem = "noTrack" | "noLines" | "errors";

/** Purpose: what keeps the drawn railway from the test before it is built, or null. */
export function drawnProblem(railway: Network | null | undefined): DrawnProblem | null {
  if (!railway || !railway.tracks.length) return "noTrack";
  if (!engineLines(railway).length) return "noLines";
  return null;
}

/**
 * Purpose: build the project's railway with its terrain heights, as the Tables tab does, and give the
 * capacity run its track topology and service lines (the lines the railway tool can publish).
 * Inputs: the railway document; the engine loader and height source (tests inject them); the project's
 * preference values (running values of the lines); the project calendar, for the service of every day type;
 * the streets under the railway (a run on the server), so its topology has the level crossings the railway tool
 * finds and the trains close the streets at them.
 * Output: the network, or a problem when nothing can be tested. Throws when the terrain heights did not load.
 * Side effects: loads the rail engine (WebAssembly) and fetches terrain heights (and street tiles).
 */
export async function buildDrawnNetwork(
  railway: Network | null | undefined,
  loadRail: RailEngineLoader = loadRailEngine,
  fetchHeights: HeightsFetcher = defaultHeights,
  values?: Readonly<Record<string, number>> | null,
  cal?: ServiceCalendar,
  streets?: StreetsUnder,
): Promise<DrawnNetwork | DrawnProblem> {
  const problem = drawnProblem(railway);
  if (problem || !railway) return problem ?? "noTrack";
  const engine = await loadRail();
  try {
    // Throws when the heights did not load: the trains would run as if the line were flat.
    const view = await buildWithTerrain(engine, railway, fetchHeights, streets);
    if (view.counts.errors > 0) return "errors";
    const topology = JSON.stringify(engine.topology());
    const cannotRun = await lineCannotRunNotes(
      engine,
      railway,
      engineLines(railway, railway.lines ?? [], values),
    );
    if (!cal)
      return {
        topology,
        lines: JSON.stringify({ service_lines: engineLines(railway, railway.lines ?? [], values) }),
        cannotRun,
      };
    const text = (d: DayTypeId) => JSON.stringify({ service_lines: dayEngineLines(railway, d, cal, values) });
    const lines = text("weekday");
    const dayLines: Partial<Record<DayTypeId, string>> = {};
    for (const d of DAY_TYPES) {
      const own = d === "weekday" ? lines : text(d);
      if (own !== lines) dayLines[d] = own;
    }
    return { topology, lines, dayLines, cannotRun };
  } finally {
    engine.dispose();
  }
}

/**
 * Purpose: the drawn railway's track topology for a replay, built on the server's rail engine (ADR-0048) with
 * its terrain heights, so the page does not build the railway itself (for Syria N1 that held the page for
 * about 5 s before each replay). Without workers (tests) it builds in the page as buildDrawnNetwork does.
 * Inputs: the railway document; the server engine's loader, the height source and the in-page build (tests
 * inject them).
 * Output: `{ topology }` (JSON text), or a problem when nothing can be shown. Throws when the terrain heights
 * did not load. Side effects: starts the server's rail engine for the build; fetches terrain heights.
 */
export async function buildDrawnTopology(
  railway: Network | null | undefined,
  loadAway: () => Promise<RailEngineAway> = loadRailEngineAway,
  fetchHeights: HeightsFetcher = defaultHeights,
  inPage: typeof buildDrawnNetwork = buildDrawnNetwork,
): Promise<{ topology: string } | DrawnProblem> {
  const problem = drawnProblem(railway);
  if (problem || !railway) return problem ?? "noTrack";
  if (!canBuildAway()) {
    const built = await inPage(railway, undefined, fetchHeights);
    return typeof built === "string" ? built : { topology: built.topology };
  }
  const engine = await loadAway();
  try {
    const { view, failed } = await buildWithTerrainAway(engine, railway, fetchHeights);
    if (failed) throw new Error(tNow("rail.terrainRequired", { reason: failed }));
    if (view.counts.errors > 0) return "errors";
    return { topology: await engine.topology() };
  } finally {
    engine.dispose();
  }
}
