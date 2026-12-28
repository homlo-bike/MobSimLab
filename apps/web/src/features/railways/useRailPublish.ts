/**
 * The railway tool's view of the timetable Sim Lab's Run saved (`runTimetable.ts`) and its network check of the
 * lines on the track as drawn: what came out, and the checks they add to the editor's list.
 */
import { type MutableRefObject, useMemo, useState } from "react";
import { tNow, useI18n } from "../../i18n/i18n";
import { engineErrorText, engineTextNow } from "../../i18n/engine";
import type { ConsoleKind } from "../../shell/messageConsole";
import type { ServiceCalendar } from "../../workspace/calendar";
import { DAY_TYPES } from "../../workspace/calendar";
import { dayEngineLines } from "../timetables/railPublish";
import { type RunTimetable, runTimetableKey, useRunFailure } from "../timetables/runTimetable";
import type { RailEditorEngine } from "./editorEngine";
import type { LinePaths } from "./linePaths";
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

/** The timetable the last Run saved, as the railway tool shows it. */
export type Published = {
  result: ServicePublication | null;
  /** The tracks each line's trains use. */
  paths: LinePaths | null;
  error: string | null;
  /** The drawing it was planned on (`runTimetableKey`). */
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
  /** The timetable the last Run saved (`rail-timetable`), or null. */
  saved: RunTimetable | null;
  /** Posts a line to the message console. */
  post: (kind: ConsoleKind, source: string, text: string) => void;
  /** The console source the railway tool posts as. */
  source: string;
}

/**
 * Purpose: show the timetable the last Run saved and run the network check, keeping what came out for the drawing
 * it was made on. Inputs: see `Inputs`. Output: the saved timetable as the tool shows it, its state for the panel,
 * whether it is of an older drawing, the network checks for the list and the network check's state for the
 * panel. Side effects: builds in the engine, posts findings to the message console.
 */
export function useRailPublish({ engine, doc, calendar, prefValues, saved, post, source }: Inputs) {
  const { t } = useI18n();
  const published = useMemo<Published | null>(() => {
    if (!saved) return null;
    const { line_paths, drawing, report, ...timetable } = saved;
    // A timetable saved before Run planned it (Publish) has no report: it shows as of an older drawing.
    const shown = report ?? { lines: [], notes: [] };
    return {
      result: { ...shown, timetable } as ServicePublication,
      paths: line_paths ?? null,
      error: null,
      key: report ? (drawing ?? "") : "",
    };
  }, [saved]);
  const docKey = useMemo(() => (doc ? runTimetableKey(doc) : null), [doc]);
  // The last network check of the service lines on the track, for the drawing it was made on.
  const [netCheck, setNetCheck] = useState<NetCheck | null>(null);
  const linesStale = !!doc && !!published && published.key !== docKey;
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
  // Why the last Run of this drawing saved no timetable: the one shown is then not of this drawing's plan.
  const runFailure = useRunFailure();
  const runError = runFailure && runFailure.drawing === docKey ? runFailure.text : null;
  const publication: Publication | null =
    published || runError
      ? { result: published?.result ?? null, error: runError, stale: linesStale || !!runError }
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
  };
}
