/**
 * Publishing the railway's service lines for the journey planner, and the network check of the lines on the track
 * as drawn: their progress, what came out, and the checks they add to the editor's list.
 */
import { type MutableRefObject, useMemo, useState } from "react";
import { tNow, useI18n } from "../../i18n/i18n";
import { engineErrorText, engineTextNow } from "../../i18n/engine";
import type { ConsoleKind } from "../../shell/messageConsole";
import type { ServiceCalendar } from "../../workspace/calendar";
import { DAY_TYPES } from "../../workspace/calendar";
import { useDayTypeLabel } from "../../workspace/dayTypeLabel";
import type { Timetable } from "../journey-planner/types";
import { dayEngineLines, type DayPublications, publishOptionsFrom } from "../timetables/railPublish";
import type { RailEditorEngine } from "./editorEngine";
import { type LinePaths, publishedLinePaths } from "./linePaths";
import { publishKey } from "./railEditorDefaults";
import type { Publication } from "./ServiceLinesPanel";
import type { IssueView, Network, NetworkFinding, ServicePublication } from "./types";

/** The last network check: the drawing it was made on (`publishKey`), its findings, running, or why it failed. */
interface NetCheck {
  key: string;
  findings: NetworkFinding[] | null;
  running: boolean;
  error: string | null;
}

export type Published = {
  result: ServicePublication | null;
  /** The track topology of the build the lines were published on: places their trains on the drawn track. */
  topology?: unknown;
  /** The publication of every day type with lines (weekday is `result`). */
  byDay?: DayPublications;
  error: string | null;
  key: string;
};

interface Inputs {
  /** The editor's engine; null until it has loaded. */
  engine: MutableRefObject<RailEditorEngine | null>;
  /** The drawing. */
  doc: Network | null;
  /** The project calendar (peak windows of each day type). */
  calendar: ServiceCalendar;
  /** The project's preference values by id (running values of the service lines). */
  prefValues: Readonly<Record<string, number>> | null;
  /** Loads every ground height the drawing needs; answers why it failed, or null. */
  loadAllTerrain: (e: RailEditorEngine, rebuild: () => Promise<unknown>) => Promise<string | null>;
  /** Told the published timetable (null when withdrawn) and the tracks each line's trains take. */
  onPublish: ((timetable: Timetable | null, paths?: LinePaths) => void) | undefined;
  /** Posts a line to the message console. */
  post: (kind: ConsoleKind, source: string, text: string) => void;
  /** The console source the railway tool posts as. */
  source: string;
}

/**
 * Purpose: publish the service lines and run the network check, keeping what came out for the drawing it was
 * made on. Inputs: see `Inputs`. Output: the last publication, its state for the panel, whether the lines on the
 * map are of an older drawing, the network checks for the list, the network check's state for the panel, and
 * the publish action. Side effects: builds in the engine, posts findings to the message console, calls
 * `onPublish`.
 */
export function useRailPublish({
  engine,
  doc,
  calendar,
  prefValues,
  loadAllTerrain,
  onPublish,
  post,
  source,
}: Inputs) {
  const { t } = useI18n();
  const dayLabel = useDayTypeLabel();
  const [published, setPublished] = useState<Published | null>(null);
  // The last network check of the service lines on the track, for the drawing it was made on.
  const [netCheck, setNetCheck] = useState<NetCheck | null>(null);
  const linesStale = !!doc && !!published && published.key !== publishKey(doc);
  // Publishing: plan the service lines on the drawn track (timetable planner) for the journey planner. It runs
  // in steps (build the track, then each day type with lines), letting the page draw the progress bar between
  // them, and ends with what came out or why it failed.
  const [publishing, setPublishing] = useState<{ step: string; index: number; steps: number } | null>(null);
  /**
   * Purpose: send the network check's findings to the message console (App settings), with what each is about
   * (line operation or capacity): an error as an error, a warning as a warning, a note as a suggestion. Nothing
   * while it is off.
   */
  const postFindings = (findings: readonly NetworkFinding[]) => {
    for (const f of findings) {
      const layer = tNow(f.layer === 3 ? "rail.netcheck.layer3" : "rail.netcheck.layer2");
      const kind = f.severity === "error" || f.severity === "warning" ? f.severity : "suggestion";
      post(kind, source, `${layer} · ${engineTextNow(f)}`);
    }
  };
  /** Purpose: the drawing's service lines as the engine takes them on one day type. */
  const linesOn = (d: Network, day: (typeof DAY_TYPES)[number]) =>
    dayEngineLines(d, day, calendar, prefValues);
  /** Purpose: the day types the drawing has service lines on, in calendar order. */
  const daysWithLines = (d: Network) => DAY_TYPES.filter((day) => linesOn(d, day).length > 0);
  /**
   * Purpose: the network check of the service lines (weekday, else the first day type with lines) on the
   * track as drawn: both directions on the track of their direction, turning at the terminals, places to pass.
   * Its findings go to the checks. `built`: the engine has just built this drawing.
   */
  const checkNetwork = async (built = false) => {
    const e = engine.current;
    if (!e || !doc) return;
    const key = publishKey(doc);
    const day = daysWithLines(doc)[0] ?? "weekday";
    const lines = linesOn(doc, day);
    setNetCheck({ key, findings: null, running: true, error: null });
    try {
      if (!built) await e.build(doc, null, true);
      const findings = await e.networkCheck(lines);
      setNetCheck({ key, findings, running: false, error: null });
      postFindings(findings);
    } catch (err) {
      const error = engineErrorText(err);
      setNetCheck({ key, findings: null, running: false, error });
      post("error", source, tNow("rail.netcheck.failed", { error }));
    }
  };
  const publish = async () => {
    const e = engine.current;
    if (!e || !doc || publishing) return;
    const days = daysWithLines(doc);
    const steps = 1 + Math.max(1, days.length);
    const paint = () => new Promise<void>((r) => setTimeout(r, 0));
    let next: Published;
    try {
      setPublishing({ step: tNow("capacity.building"), index: 1, steps });
      await paint();
      // The engine plans on its last build: build the drawing without a draft first.
      await e.build(doc, null, true);
      // Gradients slow trains or stall them: every ground height the drawing needs loads before planning, and
      // a publish whose heights did not load stops with the reason instead of planning as if on flat ground.
      // Say what it waits for: a slow terrain source took 45 s and the panel looked stuck (Syria test, B085).
      setPublishing({ step: tNow("schematic.row.elevationLoading"), index: 1, steps });
      await paint();
      const terrainFailed = await loadAllTerrain(e, () => e.build(doc, null, true));
      if (terrainFailed) throw new Error(tNow("rail.publishTerrainFailed", { reason: terrainFailed }));
      // The network check comes with every publish: it says why a line cannot run as asked.
      await checkNetwork(true);
      // Every day type with its own times and the calendar's peaks; the journey planner takes the weekday. The
      // planner runs in a worker per day type where there are workers, all at once, so the page stays responsive
      // while it plans and the day types are planned side by side (four in a third of the time on four cores).
      const plan = (day: (typeof DAY_TYPES)[number]) =>
        e.publishLines(linesOn(doc, day), day, publishOptionsFrom(prefValues));
      const toPlan = days.length ? days : (["weekday"] as const);
      const inWorkers = toPlan.map(plan);
      // A failed day type is reported once it is reached, in order; the others are not left unhandled meanwhile.
      inWorkers.forEach((p) => p.catch(() => {}));
      const byDay: DayPublications = {};
      for (const [i, day] of toPlan.entries()) {
        setPublishing({
          step: `${tNow("rail.line.publish")} · ${dayLabel(day)}`,
          index: i + 2,
          steps,
        });
        await paint();
        byDay[day] = await inWorkers[i]!;
      }
      const result = byDay.weekday ?? (await plan("weekday"));
      byDay.weekday = result;
      postFindings(result.checks ?? []);
      next = { result, byDay, error: null, key: publishKey(doc), topology: await e.topology() };
      const allDays = Object.values(byDay).flatMap((p) => p?.section_trains ?? []);
      onPublish?.(result.timetable, publishedLinePaths(doc, allDays, next.topology ?? null));
    } catch (err) {
      next = { result: null, error: engineErrorText(err), key: publishKey(doc) };
      onPublish?.(null);
    } finally {
      setPublishing(null);
    }
    setPublished(next);
  };
  const publication: Publication | null = published
    ? {
        result: published.result,
        ...(published.byDay ? { byDay: published.byDay } : {}),
        error: published.error,
        stale: !!doc && published.key !== publishKey(doc),
        running: publishing,
      }
    : publishing
      ? { result: null, error: null, stale: false, running: publishing }
      : null;

  // The network check's findings and those of the last publication, while they are of this drawing.
  const netFresh = !!doc && !!netCheck && netCheck.key === publishKey(doc);
  // Kept between renders while what it is made of is the same: a new list on every render made the railway panel
  // work out all of its checks again each time (phone crash, 23 Dec 2026).
  const netFindings = netFresh ? netCheck?.findings : undefined;
  const pubChecks = published?.result && !linesStale ? published.result.checks : undefined;
  const switches = doc?.switches;
  const networkIssues = useMemo(() => {
    const out: IssueView[] = [...(netFindings || []), ...(pubChecks || [])].map((f) => ({
      severity: f.severity,
      text: f.text,
      msg: f.msg ?? null,
      at: null,
      ref_id: f.ref_id,
      layer: f.layer,
      ...(f.line !== undefined ? { line: f.line } : {}),
      ...(f.trips_lost !== undefined ? { trips_lost: f.trips_lost } : {}),
    }));
    // The two turnouts made for an OSM three-way switch, for the planner to check.
    for (const w of switches ?? [])
      if (w.osm_three_way)
        out.push({
          severity: "info",
          text: t("rail.takeover.threeWay"),
          msg: null,
          at: null,
          ref_id: w.id,
        });
    return out;
  }, [netFindings, pubChecks, switches, t]);

  return {
    published,
    publication,
    linesStale,
    networkIssues,
    networkCheck: {
      run: () => void checkNetwork(),
      running: !!netCheck?.running,
      error: netFresh ? (netCheck?.error ?? null) : null,
      findings: netFresh && netCheck?.findings ? netCheck.findings.length : null,
    },
    publish,
  };
}
