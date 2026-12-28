import { useEngineText } from "../../i18n/engine";
import { useEffect, useState } from "react";
import { CommentBadge, ObjectComments } from "../comments/Comments";
import { useCommentFocus } from "../comments/focus";
import { useI18n } from "../../i18n/i18n";
import { type DayTypeId, type ServiceCalendar } from "../../workspace/calendar";
import { Section } from "./panelControls";
import { typingKey } from "../../shell/typing";
import { hhmm, lineProblem, removeLine, updateLine } from "./serviceLines";
import { tripName } from "./timeDistance";
import { shiftText } from "./TimeDistanceGraph";
import type { LonLat, Network, RailView, ServiceLine, ServicePublication } from "./types";
import { JobProgress } from "../../shell/JobProgress";
import { useConsoleMessage } from "../../shell/messageConsole";

export { TimeInput } from "./serviceLineParts";
import { headways, LineEditor } from "./ServiceLineDetails";

/** The last publication, and whether the drawing changed since. */
export interface Publication {
  result: ServicePublication | null;
  /** The publication of every day type with lines (weekday is `result`). */
  byDay?: Partial<Record<DayTypeId, ServicePublication>>;
  error: string | null;
  stale: boolean;
  /** While publishing: the step under way (building the track, then each day type), for the progress bar. */
  running?: { step: string; index: number; steps: number } | null;
}

/** The network check of the service lines for the panel: run it, and how the last one went. */
export interface NetworkCheckState {
  run: () => void;
  running: boolean;
  /** Why the last check of this drawing failed. */
  error: string | null;
  /** Findings of the last check of this drawing; null when it has not run since the drawing changed. */
  findings: number | null;
}

interface Props {
  doc: Network;
  view: RailView;
  setDoc: (d: Network) => void;
  publication: Publication | null;
  publish: () => void;
  /** The line whose stops map clicks on stations add, if any. */
  picking: string | null;
  setPicking: (id: string | null) => void;
  show: (at: LonLat | null, ref: number | null) => void;
  /** Bring the map onto a line's stations (a comment on it was chosen in the console). */
  fitPlaces?: (points: LonLat[]) => void;
  /** The project's design rules (Project preferences) as `<mode>.<field>`; the library's when absent. */
  designValues?: Readonly<Record<string, number>> | null;
  /** The project's preference values (timetable values a line takes unless it sets its own). */
  prefValues?: Readonly<Record<string, number>> | null;
  /** The project calendar (peak windows of each day type); the default calendar when absent. */
  calendar?: ServiceCalendar;
  /** The drawing's checks are under the Checks (bell) button of the project's top bar, not in this panel. */
  checksInMenu?: boolean;
  /** The network check of the lines on the track: run it, and how the last one went. */
  networkCheck?: NetworkCheckState;
}

/** The default calendar (its day types' usual peaks). */
const NO_CALENDAR: ServiceCalendar = {};
/** The object type a comment chosen in the console brings up here. */
const LINE_FOCUS = ["service-line"] as const;

/**
 * Purpose: the service lines section of the railway panel. The planner adds a line, picks its stops
 * (from the list or by clicking stations on the map), its train from the vehicle catalogue and its
 * headways, then publishes: the timetable planner plans the day on the drawn track and the trains are
 * available in the journey planner.
 */
export function ServiceLinesPanel({
  doc,
  view,
  setDoc,
  publication,
  publish,
  picking,
  setPicking,
  show,
  fitPlaces,
  designValues = null,
  prefValues = null,
  calendar = NO_CALENDAR,
  checksInMenu = false,
  networkCheck,
}: Props) {
  const { t, tn } = useI18n();
  const noteText = useEngineText();
  const lines = doc.lines ?? [];
  const [open, setOpen] = useState<string | null>(null);
  const name = (id: number) => doc.stations.find((s) => s.id === id)?.name ?? t("rail.stationN", { id });
  const ready = lines.filter((l) => !lineProblem(doc, l));
  const report = (id: string) => publication?.result?.lines.find((r) => r.id === id) ?? null;
  // Trips that run against those planned: the ones that ran plus those that could not (O91: "119 trips" while 83
  // more could not run read as a full timetable).
  const ran = (publication?.result?.lines ?? []).reduce((n, r) => n + r.trips, 0);
  const planned = ran + (publication?.result?.lines ?? []).reduce((n, r) => n + (r.unplaced?.length ?? 0), 0);
  const conflicts = (publication?.result?.lines ?? []).reduce(
    (n, r) => n + (r.unplaced?.length ?? 0) + (r.shifted?.length ?? 0),
    0,
  );

  // A comment on a line chosen in the console: open the line here, where its comments are, and fit the map to it.
  const { focus, done } = useCommentFocus(LINE_FOCUS);
  useEffect(() => {
    if (!focus) return;
    done(focus.n);
    const line = doc.lines?.find((l) => l.id === focus.id);
    if (!line) return;
    setOpen(line.id);
    fitPlaces?.(
      line.stations.flatMap((id) => {
        const st = view.stations.find((x) => x.id === id);
        return st ? [st.lonlat] : [];
      }),
    );
    // After the line has opened, so its comments are in view.
    window.setTimeout(
      () =>
        document
          .querySelector(`[data-service-line="${CSS.escape(line.id)}"]`)
          ?.scrollIntoView?.({ block: "nearest" }),
      0,
    );
  }, [focus, done, doc.lines, view.stations, fitPlaces]);

  // Escape closes the open line, as it closes a station's or track's panel (B056 / O50); while its stops are
  // being picked, Escape ends the picking instead (the editor's keys).
  useEffect(() => {
    if (!open || picking) return;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key !== "Escape" || typingKey(ev) || ev.defaultPrevented) return;
      setOpen(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, picking]);

  // The line whose stops are being picked on the map is the one open here.
  useEffect(() => {
    if (picking) setOpen(picking);
  }, [picking]);

  // With the message console on (App settings), how Check network and publishing went are lines there.
  const source = t("rail.line.title");
  const checked = networkCheck && !networkCheck.running ? networkCheck : null;
  useConsoleMessage(
    "system",
    source,
    networkCheck?.running && !publication?.running ? t("rail.netcheck.running") : null,
  );
  useConsoleMessage(
    "error",
    source,
    checked?.error ? t("rail.netcheck.failed", { error: checked.error }) : null,
  );
  useConsoleMessage(
    checked?.findings ? "warning" : "system",
    source,
    checked && checked.findings !== null
      ? checked.findings === 0
        ? t("rail.netcheck.clear")
        : t("rail.netcheck.found", { count: checked.findings })
      : null,
  );
  useConsoleMessage("error", source, !publication?.running && publication?.error ? publication.error : null);

  return (
    <Section title={`${t("rail.line.title")} · ${lines.length}`}>
      <p className="text-xs text-slate-600">{t("rail.line.intro")}</p>
      <ul className="flex flex-col gap-1">
        {lines.map((l) => {
          const r = report(l.id);
          const problem = lineProblem(doc, l);
          return (
            <li key={l.id} className="rounded border border-slate-200" data-service-line={l.id}>
              <button
                type="button"
                aria-expanded={open === l.id}
                onClick={() => {
                  setOpen(open === l.id ? null : l.id);
                  if (picking && picking !== l.id) setPicking(null);
                }}
                className="flex w-full items-start gap-2 px-2 py-1.5 text-start hover:bg-slate-50"
              >
                <span
                  className="mt-0.5 rounded px-1.5 text-xs font-semibold text-white"
                  style={{ background: l.color }}
                >
                  {l.name || "—"}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate">
                    {l.stations.length >= 2
                      ? `${name(l.stations[0]!)} – ${name(l.stations[l.stations.length - 1]!)}`
                      : t("rail.line.noStops")}
                  </span>
                  <span className="block text-xs text-slate-600">
                    {problem ? t(problem) : `${tn("rail.stops", l.stations.length)} · ${headways(t, l)}`}
                    {r && !publication?.stale ? ` · ${tn("rail.line.trips", r.trips)}` : ""}
                  </span>
                </span>
                <CommentBadge type="service-line" id={l.id} />
              </button>
              {open === l.id && (
                <LineEditor
                  doc={doc}
                  view={view}
                  line={l}
                  set={(f) => setDoc(updateLine(doc, l.id, f))}
                  remove={() => {
                    setDoc(removeLine(doc, l.id));
                    setOpen(null);
                    if (picking === l.id) setPicking(null);
                  }}
                  picking={picking === l.id}
                  setPicking={(on) => setPicking(on ? l.id : null)}
                  show={show}
                  designValues={designValues}
                  prefValues={prefValues}
                  publication={publication?.stale ? null : publication}
                  calendar={calendar}
                />
              )}
              {open === l.id && (
                <div className="px-2 pb-2">
                  <ObjectComments type="service-line" id={l.id} />
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {/* New lines are made with the "Create service line" tool in the tool palette. */}
      <div className="flex gap-2">
        <button
          type="button"
          onClick={publish}
          disabled={ready.length === 0 || view.counts.errors > 0 || !!publication?.running}
          className="flex-1 rounded bg-emerald-800 px-2 py-1 text-white disabled:opacity-40"
        >
          {publication?.result && !publication.stale ? t("rail.line.publishAgain") : t("rail.line.publish")}
        </button>
        {networkCheck && (
          <button
            type="button"
            onClick={networkCheck.run}
            disabled={ready.length === 0 || networkCheck.running || !!publication?.running}
            title={t("rail.netcheck.hint")}
            className="rounded border border-slate-300 px-2 py-1 hover:bg-slate-100 disabled:opacity-40"
          >
            {t("rail.netcheck.run")}
          </button>
        )}
      </div>
      {view.counts.errors > 0 && lines.length > 0 && (
        <p className="text-xs text-amber-800">
          {t(checksInMenu ? "rail.line.fixFirstMenu" : "rail.line.fixFirst")}
        </p>
      )}
      {publication?.running && (
        <JobProgress
          label={t("rail.line.publish")}
          step={publication.running.step}
          index={publication.running.index}
          steps={publication.running.steps}
          fraction={null}
        />
      )}
      {/* How the last publishing went, in one box: failed (red), published with conflicts (amber), or done
          (green); faded once the drawing changed. */}
      {!publication?.running && publication?.result && (
        <div
          role="status"
          data-testid="lines-published"
          className={`rounded-lg border px-3 py-2 text-xs ${
            publication.stale
              ? "border-slate-200 bg-slate-50 text-slate-600"
              : conflicts > 0
                ? "border-amber-200 bg-amber-50 text-amber-900"
                : "border-emerald-200 bg-emerald-50 text-emerald-950"
          }`}
        >
          {publication.stale ? (
            t("rail.line.stale")
          ) : (
            <>
              <p>
                <span aria-hidden="true">{conflicts > 0 ? "⚠ " : "✓ "}</span>
                {t("rail.line.published", {
                  lines: tn("rail.line.lines", publication.result.lines.length),
                  trips: tn("rail.line.ranOf", planned, { ran: String(ran) }),
                })}
              </p>
              {conflicts > 0 && (
                <details className="mt-0.5" data-testid="publish-conflicts">
                  <summary className="cursor-pointer font-medium">
                    {t("rail.tdg.conflicts")} · {conflicts}
                  </summary>
                  <PublishConflicts result={publication.result} lines={lines} />
                </details>
              )}
            </>
          )}
        </div>
      )}
      {publication?.result && !publication.stale && publication.result.notes.length > 0 && (
        <details className="text-xs text-slate-600">
          <summary>
            {t("rail.line.notes")} · {publication.result.notes.length}
          </summary>
          <ul className="list-disc ps-4">
            {publication.result.notes.map((n, i) => (
              <li key={i}>{noteText({ text: n, msg: publication.result!.note_msgs?.[i] })}</li>
            ))}
          </ul>
        </details>
      )}
    </Section>
  );
}

/**
 * Purpose: the conflicts of a publication, line by line: the trips that could not run (and the trip in the way)
 * and the departures moved to keep clear of other trains, with the time they now leave.
 */
function PublishConflicts({ result, lines }: { result: ServicePublication; lines: ServiceLine[] }) {
  const { t } = useI18n();
  const engineText = useEngineText();
  const departs = new Map<string, number>();
  for (const trip of result.timetable.trips) {
    const first = trip.stop_times.reduce<number | null>(
      (m, st) => (m === null || st.departure_time < m ? st.departure_time : m),
      null,
    );
    if (first !== null) departs.set(trip.trip_id, first);
  }
  return (
    <div className="mt-1 flex max-h-64 flex-col gap-2 overflow-y-auto">
      {result.lines
        .filter((r) => r.unplaced.length + r.shifted.length > 0)
        .map((r) => {
          const name = lines.find((l) => l.id === r.id)?.name || r.id;
          return (
            <section key={r.id} aria-label={name}>
              <h4 className="font-semibold">
                {name} · {r.unplaced.length + r.shifted.length}
              </h4>
              <ul className="flex flex-col gap-0.5 font-normal">
                {r.unplaced.map((u) => (
                  <li key={`u-${u.trip}`} className="text-red-800">
                    {u.blocked_by
                      ? t("rail.tdg.unplacedBy", {
                          trip: tripName(engineText, u.trip, u.name, u.name_msg),
                          reason: engineText({ text: u.reason, msg: u.reason_msg }),
                          other: tripName(engineText, u.blocked_by, u.blocked_by_name, u.blocked_by_msg),
                        })
                      : t("rail.tdg.unplaced", {
                          trip: tripName(engineText, u.trip, u.name, u.name_msg),
                          reason: engineText({ text: u.reason, msg: u.reason_msg }),
                        })}
                  </li>
                ))}
                {r.shifted.map((x) => {
                  const at = departs.get(x.trip);
                  return (
                    <li key={`s-${x.trip}`}>
                      {t("rail.tdg.shiftedRow", {
                        trip: tripName(engineText, x.trip, x.name, x.name_msg),
                        time: at === undefined ? "—" : hhmm(at / 60),
                        by: shiftText(x.by_s),
                      })}
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })}
    </div>
  );
}
