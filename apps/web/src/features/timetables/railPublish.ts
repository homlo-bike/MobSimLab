import { trackStep } from "../../projects/calcProgress";
import { useEffect, useState } from "react";
import { useHeldWhileHidden } from "../../shell/usePageVisible";
import { canBuildAway, loadRailEngine, nextTask } from "../railways/engine";
import { withBuiltAway } from "../railways/railAway";
import { buildRailway } from "../tables/railBuild";
import { tNow } from "../../i18n/i18n";
import { buildWithTerrain, fetchTerrainHeights, type HeightsFetcher } from "../railways/terrainTiles";
import { engineLines } from "../railways/serviceLines";
import type {
  EngineServiceLine,
  Network,
  PublishOptions,
  RailEngine,
  RailEngineLoader,
  RailView,
  ServicePublication,
} from "../railways/types";
import { DAY_TYPES, type DayTypeId, serviceDayFor, type ServiceCalendar } from "../../workspace/calendar";
import { railLineFor, withPeaks } from "./dayTypes";
import { engineError, engineErrorText } from "../../i18n/engine";
import { paramValue } from "../costs/params";

/**
 * Purpose: the railway's service lines in the engine's form on a day type, with the calendar's peaks and the
 * project's running values (`values`: Project preferences values by id), as the railway tool publishes them.
 */
export function dayEngineLines(
  railway: Network,
  day: DayTypeId,
  cal: ServiceCalendar,
  values?: Readonly<Record<string, number>> | null,
): EngineServiceLine[] {
  const doc = { ...railway, lines: (railway.lines ?? []).map((l) => railLineFor(l, day)) };
  return withPeaks(engineLines(doc, doc.lines, values), serviceDayFor(cal, day));
}

export type DayPublications = Partial<Record<DayTypeId, ServicePublication>>;

/**
 * Purpose: publish the railway's service lines on every day type that has lines, on an engine that has built the
 * railway (each day with its own times and headways and the calendar's peaks).
 */
export function publishDays(
  engine: Pick<RailEngine, "publishLines">,
  railway: Network,
  cal: ServiceCalendar,
  options?: PublishOptions,
  values?: Readonly<Record<string, number>> | null,
): DayPublications {
  const out: DayPublications = {};
  for (const day of DAY_TYPES) {
    const lines = dayEngineLines(railway, day, cal, values);
    if (lines.length) out[day] = engine.publishLines(lines, day, options);
  }
  return out;
}

/**
 * Purpose: the publish settings from the project's preferences: the longest wait at a terminal
 * (`timetable.max_terminal_wait_min`) and the longest wait for a faster train to pass
 * (`timetable.max_overtake_wait_min`), each the assumption library's value unless the project sets its own.
 * Inputs: the project's preference values. Output: the settings, in seconds.
 */
export function publishOptionsFrom(
  values: Readonly<Record<string, number>> | null | undefined,
): PublishOptions {
  const min = (key: string) => paramValue(key, "*", values ?? undefined)[1];
  return {
    max_idle_s: min("timetable.max_terminal_wait_min") * 60,
    max_overtake_wait_s: min("timetable.max_overtake_wait_min") * 60,
  };
}

/**
 * Purpose: build the railway in a worker (once for the whole page) and plan every day type that has lines, side
 * by side in workers of their own.
 * Inputs: the railway; its lines per day type (`dayEngineLines`); the publish settings; the height source;
 * `onDay` is told the publications so far after each day type but the last.
 * Output: the publication per day type and the built design. Throws when the heights did not load or a day
 * cannot be planned. Side effects: fetches heights; starts and ends workers; counts the steps for the page's
 * progress bar.
 */
export function planDaysAway(
  railway: Network,
  lines: readonly (readonly [DayTypeId, EngineServiceLine[]])[],
  options: PublishOptions,
  fetchHeights: HeightsFetcher = fetchTerrainHeights,
  onDay?: (publications: DayPublications, view: RailView) => void,
): Promise<DaysPlan> {
  // Run plans the timetable it saves while the calculation plans the Tables' timetables of the same drawing:
  // the same plan is made once, and both take it.
  const key = JSON.stringify([railway, lines, options]);
  if (lastPlan?.key === key && lastPlan.fetchHeights === fetchHeights) return lastPlan.done;
  const done = planDays(railway, lines, options, fetchHeights, onDay);
  const plan = { key, fetchHeights, done };
  lastPlan = plan;
  done.catch(() => {
    if (lastPlan === plan) lastPlan = null;
  });
  return done;
}

/** The last plan of `planDaysAway`, while it runs and after: what it was of, and what it gives. */
let lastPlan: {
  key: string;
  fetchHeights: HeightsFetcher;
  done: Promise<DaysPlan>;
} | null = null;

/** A plan of every day type: the publication of each, the build's view, and its topology (JSON text). */
export type DaysPlan = { publications: DayPublications; view: RailView; topology: string };

function planDays(
  railway: Network,
  lines: readonly (readonly [DayTypeId, EngineServiceLine[]])[],
  options: PublishOptions,
  fetchHeights: HeightsFetcher,
  onDay?: (publications: DayPublications, view: RailView) => void,
): Promise<DaysPlan> {
  return withBuiltAway(railway, fetchHeights, async ({ engine, view, failed, stop }) => {
    if (failed) throw new Error(tNow("rail.terrainRequired", { reason: failed }));
    const days = lines.filter(([, l]) => l.length);
    let publications: DayPublications = {};
    let left = days.length;
    await Promise.all(
      days.map(async ([day, l]) => {
        const pub = await trackStep(
          "results.step.timetable",
          engine.publishLines(l, day, options),
          { day },
          stop,
        );
        publications = { ...publications, [day]: pub };
        if (--left > 0) onDay?.(publications, view);
      }),
    );
    // The tracks the lines' trains use are drawn from it (Run's timetable), from the same build.
    return { publications, view, topology: await engine.topology() };
  });
}

/**
 * Purpose: work out in the background what the tabs calculate from a railway (its build, the weekday service
 * of the network tables and the costs, and every day type's timetable), whichever tab is open; the tabs then
 * read the answers kept with the project. Nothing is done where workers are not available.
 * Inputs: the railway, the project calendar and the project's preference values.
 * Side effects: as `planDaysAway`; failures show in the tabs, which ask for the same answers.
 */
export function calculateInBackground(
  railway: Network,
  cal: ServiceCalendar,
  values?: Readonly<Record<string, number>> | null,
): void {
  if (!canBuildAway() || !railway.tracks.length) return;
  const lines = DAY_TYPES.map((d) => [d, dayEngineLines(railway, d, cal, values)] as const);
  void buildRailway(railway).catch(() => undefined);
  if (lines.some(([, l]) => l.length))
    void planDaysAway(railway, lines, publishOptionsFrom(values)).catch(() => undefined);
}

/** No publications (one object, so memos that depend on it keep). */
const NONE: DayPublications = {};

/**
 * Purpose: publish the railway's service lines for every day type with the project's settings, for the
 * timetables in the Tables tab (the timetable planner's trips and vehicle blocks). The design is built once.
 * Inputs: the railway document, the project calendar (peak windows), the publish settings, the project's
 * preference values; the engine loader and height source (tests inject them). The trains are planned on the
 * terrain heights; when they do not load, the error says so and nothing is planned.
 * Output: the publication per day type, empty while it runs or without lines, the built design (null until
 * then), and an error message.
 * Side effects: loads the rail engine (WebAssembly) and fetches terrain heights.
 */
export function useRailPublications(
  railway: Network | null,
  cal: ServiceCalendar,
  options: PublishOptions,
  values?: Readonly<Record<string, number>> | null,
  loadRail: RailEngineLoader = loadRailEngine,
  fetchHeights: HeightsFetcher = fetchTerrainHeights,
): {
  publications: DayPublications;
  view: RailView | null;
  busy: boolean;
  error: string | null;
  /** When the lines could not be planned because the railway drawing has errors: those errors, one each. */
  designErrors: string[] | null;
} {
  const [state, setState] = useState<{
    key: string;
    publications: DayPublications;
    view: RailView | null;
    error: string | null;
    designErrors?: string[] | null;
    /** Some day types are still being planned. */
    partial?: boolean;
  } | null>(null);
  const lines = railway ? DAY_TYPES.map((d) => [d, dayEngineLines(railway, d, cal, values)] as const) : [];
  const key = JSON.stringify([railway, lines, options]);
  const none = !railway || !railway.tracks.length || !lines.some(([, l]) => l.length);
  // While the page is in the background, the railway is not built and planned again for each change made in
  // another tab (a Simulator tab built it on the server after every save, Syria 22 Dec): once, when it is shown.
  const shownKey = useHeldWhileHidden(key);
  const shownNone = useHeldWhileHidden(none);
  useEffect(() => {
    if (none) return;
    let live = true;
    const fail = (err: unknown) => {
      if (live)
        setState({
          key,
          publications: {},
          view: null,
          error: engineErrorText(err),
          designErrors: drawingErrors(err),
        });
    };
    const work = async () => {
      if (loadRail === loadRailEngine && canBuildAway()) {
        // In workers: the railway is built once for the whole page, and the day types are planned side by
        // side (planning them on the page held it for about 9 s each on the Damascus network).
        // Each day type shows as soon as it is planned.
        const done = await planDaysAway(railway!, lines, options, fetchHeights, (publications, view) => {
          if (live) setState({ key, publications, view, error: null, partial: true });
        });
        if (live) setState({ key, ...done, error: null });
        return;
      }
      const engine = await loadRail();
      try {
        await nextTask();
        if (!live) return;
        const view = await buildWithTerrain(engine, railway!, fetchHeights);
        if (!live) return;
        // One day type at a time, letting the page answer in between: each takes a second or more on
        // a large network (the Tables tab froze on the Damascus network, bug 21).
        const publications: DayPublications = {};
        for (const [day, dayLines] of lines) {
          if (!dayLines.length) continue;
          await nextTask();
          if (!live) return;
          publications[day] = engine.publishLines(dayLines, day, options);
        }
        if (live) setState({ key, publications, view, error: null });
      } catch (err) {
        fail(err);
      } finally {
        engine.dispose();
      }
    };
    // On the page (no workers): one step for all day types.
    (loadRail === loadRailEngine && canBuildAway()
      ? work()
      : trackStep("results.step.timetables", work())
    ).catch(fail);
    return () => {
      live = false;
    };
    // The key holds every input. While hidden it is held, so the effect runs again only once shown, when the held
    // key and `none` are again those of the inputs it reads.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the key holds every input
  }, [shownKey, shownNone, loadRail, fetchHeights]);
  if (shownNone) return { publications: NONE, view: null, busy: false, error: null, designErrors: null };
  const current = state?.key === shownKey ? state : null;
  return {
    publications: current?.publications ?? NONE,
    view: current?.view ?? null,
    busy: !current || !!current.partial,
    error: current?.error ?? null,
    designErrors: current?.designErrors ?? null,
  };
}

/**
 * Purpose: the errors of the railway drawing when planning stopped because of them (the engine's
 * `rail.model.design_has_errors`, which joins them all in one sentence). Output: null for any other error.
 */
export function drawingErrors(err: unknown): string[] | null {
  const msg = engineError(err).msg;
  const errors = msg?.key === "rail.model.design_has_errors" ? msg.args?.errors : undefined;
  if (typeof errors !== "string") return null;
  const list = errors
    .split("; ")
    .map((e) => e.trim())
    .filter(Boolean);
  return list.length ? list : null;
}
