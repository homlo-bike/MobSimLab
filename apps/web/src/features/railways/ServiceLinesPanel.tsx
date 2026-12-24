import { ScenarioField } from "../scenarios/ScenarioField";
import { useEngineText } from "../../i18n/engine";
import { useEffect, useState } from "react";
import { CommentBadge, ObjectComments } from "../comments/Comments";
import { useCommentFocus } from "../comments/focus";
import { type Translate, useI18n } from "../../i18n/i18n";
import { fmtM, fmtTime } from "./modes";
import { DayTypeChoice } from "../timetables/DayTypeChoice";
import type { NightBand, ShortTurnTrips } from "../street-lines/serviceBands";
import { type DayService, editDay, hasOwnDay, railWeekday, shownDay, withDay } from "../timetables/dayTypes";
import { type DayTypeId, serviceDayFor, type ServiceCalendar } from "../../workspace/calendar";
import { Notes, Num, Row, Section } from "./panelControls";
import { OtherTrains, trainsByType } from "./OtherTrains";
import { typingKey } from "../../shell/typing";
import {
  hhmm,
  lineMode,
  lineProblem,
  moveStop,
  parseHhmm,
  removeLine,
  stopDwell,
  trainById,
  fleetTrains,
  trainsFor,
  updateLine,
  withStopDwell,
  reversesAt,
  turnStations,
  withReversal,
} from "./serviceLines";
import { tripName } from "./timeDistance";
import { shiftText, TimeDistanceGraph } from "./TimeDistanceGraph";
import { TrainPicker } from "./TrainPicker";
import {
  type Access,
  type Grade,
  type StopAccess,
  accessRules,
  gradeGap,
  gradeStep,
  lineAccess,
} from "./platformAccess";
import { paramNumber, usedVehicles } from "../../workspace/preferences";
import { useVehiclesOff } from "../../workspace/projectVehicles";
import type {
  CatalogueTrain,
  LonLat,
  Network,
  RailShortTurn,
  RailView,
  StationView,
  ServiceLine,
  ServicePublication,
} from "./types";
import { JobProgress } from "../../shell/JobProgress";
import { useConsoleMessage } from "../../shell/messageConsole";
import { withUnit } from "../../i18n/units";
import { VehicleSideView } from "../fleet/VehicleSideView";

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

/** Purpose: a time of day from seconds after midnight, such as 07:00. */
const clock = (s: number) => {
  // Rounded to the minute first, so 07:59:40 reads 08:00, not 07:60.
  const min = Math.round(s / 60);
  return `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
};

const field = "rounded border border-slate-300 bg-slate-50 px-2 py-1";

/** Purpose: "every 4 min, 8 min off-peak". */
function headways(t: Translate, l: ServiceLine): string {
  const f = (m: number) => withUnit(Math.round(m * 10) / 10, "min");
  return l.peak_headway_min === l.offpeak_headway_min
    ? t("rail.line.every", { every: f(l.peak_headway_min) })
    : t("rail.line.everyPeak", { peak: f(l.peak_headway_min), offpeak: f(l.offpeak_headway_min) });
}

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

function LineEditor({
  doc,
  view,
  line: l,
  set,
  remove,
  picking,
  setPicking,
  show,
  designValues,
  prefValues,
  publication,
  calendar,
}: {
  doc: Network;
  view: RailView;
  line: ServiceLine;
  set: (f: (l: ServiceLine) => ServiceLine) => void;
  remove: () => void;
  picking: boolean;
  setPicking: (on: boolean) => void;
  show: (at: LonLat | null, ref: number | null) => void;
  designValues: Readonly<Record<string, number>> | null;
  prefValues: Readonly<Record<string, number>> | null;
  /** The last publication (null while stale): the report and graph show the chosen day type's. */
  publication: Publication | null;
  calendar: ServiceCalendar;
}) {
  const { t, tn } = useI18n();
  const engineText = useEngineText();
  const [graph, setGraph] = useState(false);
  const mode = lineMode(doc, l);
  const train = trainById(l.vehicle);
  // The trains the other train types may be chosen from: the line's mode, less those turned off.
  const vehiclesOff = useVehiclesOff();
  const trains = usedVehicles(trainsFor(mode), vehiclesOff, l.vehicle);
  const name = (id: number) => doc.stations.find((s) => s.id === id)?.name ?? t("rail.stationN", { id });
  const lonlat = (id: number) => view.stations.find((s) => s.id === id)?.lonlat ?? null;
  const length = train ? train.length_m * l.units : 0;
  // The timetable values the line runs with: its own, else the project's (Project preferences), else the
  // library's (Syria test, B047).
  const project = (key: string) => paramNumber(key, prefValues ?? undefined, mode);
  const lineDwell = l.dwell_s ?? project("mode.dwell_s");
  const turnback = l.turnback_min ?? project("timetable.layover_min");
  const recovery = l.recovery_share ?? project("timetable.recovery_share");
  // The day type whose times and headways the fields show and change.
  const [day, setDay] = useState<DayTypeId>("weekday");
  const shown = shownDay(railWeekday(l), l.days, day);
  const published = (day === "weekday" ? publication?.result : publication?.byDay?.[day]) ?? null;
  const report = published?.lines.find((r) => r.id === l.id) ?? null;
  const peaks = serviceDayFor(calendar, day)
    .peaks.map(([a, b]) => `${clock(a)}–${clock(b)}`)
    .join(", ");
  const setDayService = (patch: Partial<DayService>) =>
    set((x) => {
      const next = editDay(railWeekday(x), x.days, day, patch);
      return {
        ...x,
        first_min: next.weekday.firstMin,
        last_min: next.weekday.lastMin,
        peak_headway_min: next.weekday.peakHeadwayMin,
        offpeak_headway_min: next.weekday.offPeakHeadwayMin,
        days: next.days,
      };
    });

  // The bands of the day type: the weekday's are the line's own; another day type with its own service keeps
  // its own ([]: none that day).
  const setBands = (b: NightBand[]) =>
    set((x) => {
      const own = day !== "weekday" ? x.days?.[day] : undefined;
      if (own && day !== "weekday") return { ...x, days: withDay(x.days, day, { ...own, bands: b }) };
      const next = { ...x };
      delete next.bands;
      return b.length ? { ...next, bands: b } : next;
    });

  return (
    <div className="flex flex-col gap-2 border-t border-slate-200 p-2">
      <div className="flex gap-2">
        <input
          aria-label={t("rail.line.name")}
          value={l.name}
          onChange={(e) => set((x) => ({ ...x, name: e.target.value }))}
          className={`${field} min-w-0 flex-1`}
        />
        <input
          type="color"
          aria-label={t("rail.line.colour")}
          value={l.color}
          onChange={(e) => set((x) => ({ ...x, color: e.target.value }))}
          className="h-8 w-10 rounded border border-slate-300"
        />
      </div>
      <ScenarioField object={{ kind: "railway", list: "lines", key: l.id }} className="mt-0" />

      <div className="flex items-center justify-between">
        <span className="text-xs font-semibold text-slate-600">{t("rail.line.stops")}</span>
        <button
          type="button"
          aria-pressed={picking}
          onClick={() => setPicking(!picking)}
          className={`rounded border px-2 py-0.5 text-xs ${picking ? "border-emerald-800 bg-emerald-800 text-white" : "border-slate-300 hover:bg-slate-100"}`}
        >
          {picking ? t("common.done") : t("rail.line.addStops")}
        </button>
      </div>
      {picking && <p className="text-xs text-slate-600">{t("rail.line.pickHint")}</p>}
      <ol className="flex flex-col gap-0.5" aria-label={t("rail.line.stops")}>
        {l.stations.map((id, i) => (
          <li key={id} className="flex items-center gap-1">
            <span className="w-5 text-end text-xs text-slate-500">{i + 1}</span>
            <button
              type="button"
              onClick={() => show(lonlat(id), id)}
              className="min-w-0 flex-1 truncate rounded px-1 text-start hover:bg-slate-100"
            >
              {name(id)}
            </button>
            {i > 0 && i < l.stations.length - 1 && (
              <StopDwell
                label={t("rail.line.stopDwell", { name: name(id) })}
                value={stopDwell(l, id)}
                lineDwell={lineDwell}
                onChange={(v) => set((x) => withStopDwell(x, id, v, lineDwell))}
              />
            )}
            {i > 0 && i < l.stations.length - 1 && (
              <button
                type="button"
                aria-pressed={reversesAt(l, id)}
                aria-label={t("rail.line.reverseHere", { name: name(id) })}
                title={t("rail.line.reverseHere", { name: name(id) })}
                onClick={() => set((x) => withReversal(x, id, !reversesAt(x, id)))}
                className={`rounded border px-1 text-xs ${reversesAt(l, id) ? "border-emerald-800 bg-emerald-800 text-white" : "border-slate-300 text-slate-600 hover:bg-slate-100"}`}
              >
                ⇄
              </button>
            )}
            <button
              type="button"
              aria-label={t("rail.line.earlier", { name: name(id) })}
              disabled={i === 0}
              onClick={() => set((x) => moveStop(x, i, -1))}
              className="rounded px-1 text-slate-600 hover:bg-slate-100 disabled:opacity-30"
            >
              ↑
            </button>
            <button
              type="button"
              aria-label={t("rail.line.later", { name: name(id) })}
              disabled={i === l.stations.length - 1}
              onClick={() => set((x) => moveStop(x, i, 1))}
              className="rounded px-1 text-slate-600 hover:bg-slate-100 disabled:opacity-30"
            >
              ↓
            </button>
            <button
              type="button"
              aria-label={t("rail.line.remove", { name: name(id) })}
              // A saved line keeps at least two stations; the line whose first stops are being picked is not saved yet.
              disabled={!picking && l.stations.length <= 2}
              title={!picking && l.stations.length <= 2 ? t("rail.line.keepTwoStops") : undefined}
              onClick={() =>
                set((x) => withReversal({ ...x, stations: x.stations.filter((s) => s !== id) }, id, false))
              }
              className="rounded px-1 text-red-700 hover:bg-red-50 disabled:opacity-30"
            >
              ×
            </button>
          </li>
        ))}
      </ol>
      <TrainPicker
        doc={doc}
        view={view}
        line={l}
        designValues={designValues}
        onChoose={(id) => set((x) => ({ ...x, vehicle: id }))}
      />
      <Row label={t("rail.line.units")}>
        <Num
          label={t("rail.line.units")}
          unit=""
          min={1}
          value={l.units}
          onChange={(v) => set((x) => ({ ...x, units: Math.max(1, Math.min(4, Math.round(v))) }))}
        />
      </Row>
      {train && (
        <p className="text-xs text-slate-600" data-testid="train-length">
          {t("rail.line.trainFacts", {
            length: fmtM(length),
            speed: Math.round(train.top_speed_kmh),
            places: Math.round(train.capacity * l.units),
          })}
        </p>
      )}
      {train && (
        <VehicleSideView
          vehicleId={train.id}
          name={train.name}
          lengthM={train.length_m}
          colour={l.color}
          units={l.units}
        />
      )}

      <OtherTrains
        doc={doc}
        view={view}
        line={l}
        set={set}
        trains={trains}
        report={report}
        designValues={designValues}
      />

      {l.stations.length > 0 &&
        // A mixed fleet: the check for each of its types, named.
        fleetTrains(l).map((f, i, all) => (
          <PlatformAccess
            key={`${i}:${f.vehicle}`}
            doc={doc}
            line={{ ...l, units: f.units }}
            train={f.train}
            name={all.length > 1 ? f.train.name : null}
            designValues={designValues}
            built={view.stations}
            show={(id) => show(lonlat(id), id)}
          />
        ))}

      <DayTypeChoice
        day={day}
        onDay={setDay}
        own={hasOwnDay(l.days, day)}
        onOwn={(own) =>
          day !== "weekday" && set((x) => ({ ...x, days: withDay(x.days, day, own ? shown : null) }))
        }
      />
      <Row label={t("rail.line.first")}>
        <TimeInput
          label={t("rail.line.first")}
          value={shown.firstMin}
          onChange={(v) => setDayService({ firstMin: v })}
        />
      </Row>
      <Row label={t("rail.line.last")}>
        <TimeInput
          label={t("rail.line.last")}
          value={shown.lastMin}
          onChange={(v) => setDayService({ lastMin: v })}
        />
      </Row>
      <Row label={t("rail.line.everyPeaks")}>
        <Num
          label={t("rail.line.peakHeadway")}
          unit="min"
          min={1}
          step={0.5}
          value={shown.peakHeadwayMin}
          onChange={(v) => setDayService({ peakHeadwayMin: v })}
        />
      </Row>
      <Row label={t("rail.line.everyOffpeak")}>
        <Num
          label={t("rail.line.offpeakHeadway")}
          unit="min"
          min={1}
          step={0.5}
          value={shown.offPeakHeadwayMin}
          onChange={(v) => setDayService({ offPeakHeadwayMin: v })}
        />
      </Row>
      <p className="text-xs text-slate-500">{peaks && t("rail.line.peaks", { peaks })}</p>
      <RailBands bands={shown.bands ?? []} onBands={setBands} />
      <RailShortTurns
        turns={l.short_turns ?? []}
        stops={turnStations(l).map((id) => ({ id, name: name(id) }))}
        onTurns={(turns) =>
          set((x) => {
            const out = { ...x };
            delete out.short_turns;
            return turns.length ? { ...out, short_turns: turns } : out;
          })
        }
      />
      <Row label={t("rail.line.dwell")}>
        <Num
          label={t("rail.line.dwell")}
          unit="s"
          value={lineDwell}
          onChange={(v) => set((x) => ({ ...x, dwell_s: v }))}
        />
      </Row>
      <Row label={t("rail.line.turnback")}>
        <Num
          label={t("rail.line.turnback")}
          unit="min"
          step={0.5}
          value={turnback}
          onChange={(v) => set((x) => ({ ...x, turnback_min: v }))}
        />
      </Row>
      {l.stations.some((id, i) => i > 0 && i < l.stations.length - 1 && reversesAt(l, id)) && (
        <Row label={t("rail.line.reverseTime")}>
          <Num
            label={t("rail.line.reverseTime")}
            unit="min"
            step={0.5}
            value={l.reverse_min ?? turnback}
            onChange={(v) => set((x) => ({ ...x, reverse_min: v }))}
          />
        </Row>
      )}
      <Row label={t("rail.line.recovery")}>
        <Num
          label={t("rail.line.recovery")}
          unit="%"
          step={0.5}
          value={Math.round(recovery * 1000) / 10}
          onChange={(v) => set((x) => ({ ...x, recovery_share: Math.min(100, v) / 100 }))}
        />
      </Row>

      {report && (
        <div className="rounded bg-slate-100 p-2 text-xs" data-testid="line-report">
          <p>
            {tn("rail.line.trips", report.trips)} · {tn("rail.line.trains", report.trains)}
            {trainsByType(l, report)}
            {report.outbound_s !== null && l.stations.length >= 2
              ? ` · ${name(l.stations[0]!)} → ${name(l.stations[l.stations.length - 1]!)} ${fmtTime(report.outbound_s)}`
              : ""}
          </p>
          {/* A short summary: the conflicts as one count (listed in the time-distance graph) and the planner's
              notes folded away, instead of one line per trip. */}
          {report.unplaced.length + report.shifted.length > 0 && (
            <p className="mt-1 font-medium text-amber-800">
              {t("rail.tdg.conflicts")} · {report.unplaced.length + report.shifted.length}
            </p>
          )}
          {report.issues.length > 0 && (
            <details className="mt-1">
              <summary className="cursor-pointer text-slate-600">
                {t("rail.line.notes")} · {report.issues.length}
              </summary>
              <ul className="mt-1 max-h-48 list-disc overflow-y-auto ps-4 text-amber-800">
                {report.issues.map((text, i) => (
                  <li key={i}>{engineText({ text, msg: report.issue_msgs?.[i] })}</li>
                ))}
              </ul>
            </details>
          )}
          {published && report.trips > 0 && (
            <button
              type="button"
              onClick={() => setGraph(true)}
              className="mt-1.5 rounded border border-slate-300 bg-white px-2 py-0.5 hover:bg-slate-50"
            >
              {t("rail.tdg.open")}
            </button>
          )}
        </div>
      )}
      {graph && published && (
        <TimeDistanceGraph
          publication={published}
          lineId={l.id}
          lineName={l.name || l.id}
          onClose={() => setGraph(false)}
        />
      )}

      <Notes key={l.id} value={l.note} onChange={(note) => set((x) => withNote(x, note))} />
      <button
        type="button"
        onClick={remove}
        className="rounded border border-red-300 px-2 py-1 text-red-700 hover:bg-red-50"
      >
        {t("rail.line.delete")}
      </button>
    </div>
  );
}

/** Purpose: the line with its planner's note set, or without one when the note is empty. */
function withNote(l: ServiceLine, note: string | undefined): ServiceLine {
  const out: ServiceLine = { ...l, note };
  if (!note) delete out.note;
  return out;
}

const ACCESS_STYLE: Record<Access, string> = {
  level: "bg-emerald-100 text-emerald-900",
  step: "bg-sky-100 text-sky-900",
  aid: "bg-amber-100 text-amber-900",
  clash: "bg-red-100 text-red-900",
};

/** Purpose: "+20 mm" / "−150 mm" (a signed step: positive is up into the train). */
const signedMm = (mm: number) =>
  withUnit(`${mm > 0 ? "+" : mm < 0 ? "−" : "±"}${Math.abs(Math.round(mm))}`, "mm");

const ACCESS_FILL: Record<Access, string> = {
  level: "#047857",
  step: "#0369a1",
  aid: "#b45309",
  clash: "#b91c1c",
};

/**
 * Purpose: the platform access check of a line (TSI PRM step and gap, platform length), against the limits in
 * Project preferences. Stops that board the same way share one cross-section of platform and train, with the
 * step and the gap measured on it and checked against their limits. A train without a floor height in the
 * catalogue is drawn at the mode's default floor height, marked as assumed.
 */
function PlatformAccess({
  doc,
  line,
  train,
  name,
  designValues,
  built,
  show,
}: {
  doc: Network;
  line: ServiceLine;
  train: CatalogueTrain;
  /** The train type's name, for a line of several types. */
  name: string | null;
  designValues: Readonly<Record<string, number>> | null;
  built: readonly StationView[];
  show: (station: number) => void;
}) {
  const { t } = useI18n();
  const stops = lineAccess(doc, line, train, (m) => accessRules(designValues, m), built);
  if (stops.length === 0) return null;
  // Stops with the same platform, floor and gap look the same: one drawing for each such group.
  const groups = new Map<string, StopAccess[]>();
  for (const s of stops) {
    const k = `${s.platform_height_mm}|${s.floor_height_mm}|${s.horizontal_mm}|${JSON.stringify(s.rules)}`;
    groups.set(k, [...(groups.get(k) ?? []), s]);
  }
  return (
    <div className="flex flex-col gap-2" data-testid="platform-access">
      <p className="text-xs font-semibold text-slate-700">
        {t("rail.access.title")}
        {name ? ` · ${name}` : ""}
      </p>
      {[...groups.values()].map((g) => {
        const s = g[0]!;
        return (
          <div key={s.station} className="rounded border border-slate-200 p-2 text-xs">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className={`rounded px-1.5 py-0.5 font-semibold ${ACCESS_STYLE[s.access]}`}>
                {t(`rail.access.${s.access}`)}
              </span>
              {g.map((x) => (
                <button
                  key={x.station}
                  type="button"
                  onClick={() => show(x.station)}
                  className="rounded px-0.5 text-slate-800 underline decoration-slate-300 hover:bg-slate-100"
                >
                  {x.name}
                </button>
              ))}
            </div>
            <CrossSection stop={s} />
            <Measure
              label={t("rail.access.stepLabel")}
              value={signedMm(s.vertical_mm)}
              grade={gradeStep(s.vertical_mm, s.rules)}
              limit={t("rail.access.limits", {
                level: `±${s.rules.level_gap_vertical_mm}`,
                step: `+${s.rules.step_above_platform_mm} / −${s.rules.step_below_platform_mm}`,
              })}
            />
            {s.horizontal_mm !== null && (
              <Measure
                label={t("rail.access.gapLabel")}
                value={withUnit(Math.round(s.horizontal_mm), "mm")}
                grade={gradeGap(s.horizontal_mm, s.rules)}
                limit={t("rail.access.limits", {
                  level: `${s.rules.level_gap_horizontal_mm}`,
                  step: `${s.rules.step_gap_horizontal_mm}`,
                })}
              />
            )}
            {s.floor_assumed && (
              <p className="mt-1 text-amber-800" data-testid="floor-assumed">
                ⚠ {t("rail.access.floorAssumedShort", { value: s.floor_height_mm })}
              </p>
            )}
            {g
              .filter((x) => x.platform_length_m < x.needed_length_m)
              .map((x) => (
                <p key={x.station} className="mt-1 text-red-800">
                  ✗{" "}
                  {t("rail.access.shortAt", {
                    name: x.name,
                    platform: fmtM(x.platform_length_m),
                    needed: fmtM(x.needed_length_m),
                  })}
                </p>
              ))}
          </div>
        );
      })}
    </div>
  );
}

const GRADE_MARK: Record<Grade, [string, string]> = {
  level: ["✓", "text-emerald-700"],
  step: ["✓", "text-sky-700"],
  over: ["✗", "text-red-700"],
};
const GRADE_HEX: Record<Grade, string> = { level: "#047857", step: "#0369a1", over: "#b91c1c" };

/** Purpose: one measure, whether it meets the level-access or the step limit (or neither), and the limits. */
function Measure({
  label,
  value,
  grade,
  limit,
}: {
  label: string;
  value: string;
  grade: Grade;
  limit: string;
}) {
  const { t } = useI18n();
  const [mark, colour] = GRADE_MARK[grade];
  return (
    <div className="mt-1 grid grid-cols-[3rem_4.5rem_1fr] items-baseline gap-x-1.5">
      <span className="text-slate-600">{label}</span>
      <span className="font-semibold tabular-nums">{value}</span>
      <span className={colour}>
        <span className="font-bold">{mark}</span> {grade === "over" ? limit : t(`rail.access.${grade}`)}
      </span>
    </div>
  );
}

/**
 * Purpose: a true-to-scale cross-section at the door: the rail, the platform at its height, the train's floor at
 * its height and the gap between the platform edge and the train, with the platform height, the floor height,
 * the step and the gap labelled.
 */
function CrossSection({ stop: s }: { stop: StopAccess }) {
  const { t } = useI18n();
  const W = 320;
  const mm = 90 / 1400; // px per mm, heights true to scale
  const body = 44; // drawn height of the car body above its floor, px
  const H = Math.round(body + 16 + Math.max(s.platform_height_mm, s.floor_height_mm, 400) * mm + 20);
  const base = H - 14; // rail top
  const y = (h: number) => base - Math.max(0, h) * mm;
  const edge = 120; // platform edge, px
  const gapMm = s.horizontal_mm ?? 0;
  const gapPx = Math.max(0, Math.min(70, gapMm * 0.2)); // 5 mm per px, clamped
  const left = edge + (gapMm < 0 ? gapMm * 0.2 : gapPx); // the train's side
  const pTop = y(s.platform_height_mm);
  const fTop = y(s.floor_height_mm);
  const fill = ACCESS_FILL[s.access];
  const gapColour = GRADE_HEX[gradeGap(gapMm, s.rules)];
  const stepColour = GRADE_HEX[gradeStep(s.vertical_mm, s.rules)];
  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      className="mt-1.5 h-auto w-full max-w-80"
      role="img"
      aria-label={t("rail.access.detail", {
        vertical: signedMm(s.vertical_mm),
        platform: s.platform_height_mm,
        gap: withUnit(Math.round(gapMm), "mm"),
      })}
    >
      {/* ground and rail */}
      <line x1={0} y1={base + 6} x2={W} y2={base + 6} stroke="#94a3b8" />
      <rect x={left + 30} y={base} width={10} height={6} fill="var(--diagram-muted, #475569)" />
      <rect x={W - 40} y={base} width={10} height={6} fill="var(--diagram-muted, #475569)" />
      {/* platform */}
      <rect
        x={0}
        y={pTop}
        width={edge}
        height={base + 6 - pTop}
        fill="var(--diagram-ground, #e2e8f0)"
        stroke="#94a3b8"
      />
      <text x={6} y={Math.min(base, pTop + 13)} fontSize={10} fill="var(--diagram-muted-strong, #334155)">
        {t("rail.access.platformMm", { value: s.platform_height_mm })}
      </text>
      {/* train: floor, door opening and body */}
      <rect x={left} y={fTop - body} width={W - left} height={body} fill={fill} opacity={0.12} />
      <line x1={left} y1={fTop - body} x2={left} y2={fTop} stroke={fill} strokeWidth={2} />
      <line x1={left} y1={fTop} x2={W} y2={fTop} stroke={fill} strokeWidth={3} />
      <rect
        x={left + 24}
        y={fTop}
        width={W - left - 48}
        height={Math.max(0, base - fTop - 2)}
        fill="var(--diagram-rule, #cbd5e1)"
        opacity={0.5}
      />
      <text
        x={W - 6}
        y={fTop - body + 14}
        fontSize={10}
        fill="var(--diagram-muted-strong, #334155)"
        textAnchor="end"
      >
        {t("rail.access.floorMm", { value: s.floor_height_mm })}
        {s.floor_assumed ? " ⚠" : ""}
      </text>
      {/* gap */}
      {s.horizontal_mm !== null && (
        <g stroke={gapColour} fill={gapColour}>
          <line x1={edge} y1={pTop - 16} x2={edge} y2={pTop - 4} />
          <line x1={left} y1={pTop - 16} x2={left} y2={pTop - 4} />
          <line x1={Math.min(edge, left)} y1={pTop - 10} x2={Math.max(edge, left)} y2={pTop - 10} />
          <text x={edge - 4} y={pTop - 20} fontSize={10} stroke="none" textAnchor="end">
            {t("rail.access.gapLabel")} {Math.round(gapMm)} mm
          </text>
        </g>
      )}
      {/* step */}
      <g stroke={stepColour} fill={stepColour}>
        <line x1={left + 14} y1={pTop} x2={left + 14} y2={fTop} strokeDasharray="3 2" />
        <line x1={edge - 6} y1={pTop} x2={left + 18} y2={pTop} strokeDasharray="3 2" />
        <text
          x={left + 20}
          y={Math.abs(fTop - pTop) < 14 ? Math.max(pTop, fTop) + 13 : (pTop + fTop) / 2 + 4}
          fontSize={10}
          stroke="none"
        >
          {t("rail.access.stepLabel")} {signedMm(s.vertical_mm)}
        </text>
      </g>
    </svg>
  );
}

/** A new service band: 23:00 to 05:00, every 30 min (the night). */
const NEW_BAND: NightBand = { fromMin: 23 * 60, toMin: 5 * 60, headwayMin: 30 };

/**
 * Purpose: a rail line's service bands (the street lines' texts): each its hours and headway, with Add band and
 * Delete band. Side effects: none; changes go through `onBands`.
 */
function RailBands({ bands, onBands }: { bands: NightBand[]; onBands: (b: NightBand[]) => void }) {
  const { t } = useI18n();
  const setBand = (i: number, patch: Partial<NightBand>) =>
    onBands(bands.map((x, k) => (k === i ? { ...x, ...patch } : x)));
  return (
    <>
      <h4 className="mt-1 font-medium">{t("street.bands")}</h4>
      {bands.map((b, i) => (
        <fieldset key={i} className="flex flex-col gap-1 border-s-2 border-slate-200 ps-2">
          <Row label={t("street.bandFrom")}>
            <TimeInput
              label={t("street.bandFrom")}
              value={b.fromMin}
              onChange={(v) => setBand(i, { fromMin: v % (24 * 60) })}
            />
          </Row>
          <Row label={t("street.bandTo")}>
            <TimeInput
              label={t("street.bandTo")}
              value={b.toMin}
              onChange={(v) => setBand(i, { toMin: v % (24 * 60) })}
            />
          </Row>
          <Row label={t("street.bandHeadway")}>
            <Num
              label={t("street.bandHeadway")}
              unit="min"
              min={1}
              step={0.5}
              value={b.headwayMin}
              onChange={(v) => setBand(i, { headwayMin: v })}
            />
          </Row>
          <button
            type="button"
            className="self-end text-xs text-slate-500 hover:text-red-700"
            onClick={() => onBands(bands.filter((_, k) => k !== i))}
          >
            {t("street.deleteBand")}
          </button>
        </fieldset>
      ))}
      <button
        type="button"
        className="self-start rounded border border-slate-300 bg-white px-2 py-0.5"
        onClick={() => onBands([...bands, NEW_BAND])}
      >
        {t("street.addBand")}
      </button>
    </>
  );
}

/**
 * Purpose: a rail line's short turns (the street lines' texts): for each, the station its trips turn back at and
 * which trips do, with Add short turn and Delete short turn. Inputs: the short turns, the stations they can turn
 * at (id and name) and the change handler. Side effects: none; changes go through `onTurns`.
 */
function RailShortTurns({
  turns,
  stops,
  onTurns,
}: {
  turns: RailShortTurn[];
  stops: { id: number; name: string }[];
  onTurns: (t: RailShortTurn[]) => void;
}) {
  const { t } = useI18n();
  const setTurn = (i: number, patch: Partial<RailShortTurn>) =>
    onTurns(turns.map((x, k) => (k === i ? { ...x, ...patch } : x)));
  const which = (x: ShortTurnTrips) => ("every" in x ? String(x.every) : "share" in x ? "share" : "window");
  return (
    <>
      <h4 className="mt-1 font-medium">{t("street.shortTurns")}</h4>
      <p className="text-xs text-slate-500">{t("rail.line.shortTurnsHint")}</p>
      {turns.map((x, i) => (
        <fieldset key={i} className="flex flex-col gap-1 border-s-2 border-slate-200 ps-2">
          <Row label={t("street.turnAt")}>
            <select
              aria-label={t("street.turnAt")}
              value={x.at}
              onChange={(e) => setTurn(i, { at: Number(e.target.value) })}
              className="max-w-40 rounded border border-slate-300 bg-slate-50 p-1"
            >
              {!stops.some((s) => s.id === x.at) && <option value={x.at}>{x.at}</option>}
              {stops.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </Row>
          <Row label={t("street.whichTrips")}>
            <select
              aria-label={t("street.whichTrips")}
              value={which(x.trips)}
              onChange={(e) => {
                const v = e.target.value;
                setTurn(i, {
                  trips:
                    v === "window"
                      ? { fromMin: 7 * 60, toMin: 9 * 60 }
                      : v === "share"
                        ? { share: 0.3 }
                        : { every: Number(v) as 2 | 3 | 4 },
                });
              }}
              className="rounded border border-slate-300 bg-slate-50 p-1"
            >
              {(["2", "3", "4"] as const).map((n) => (
                <option key={n} value={n}>
                  {t(`street.every${n}`)}
                </option>
              ))}
              <option value="share">{t("street.shareOfTrips")}</option>
              <option value="window">{t("street.extraInWindow")}</option>
            </select>
          </Row>
          {"share" in x.trips && (
            <Row label={t("street.share")}>
              <Num
                label={t("street.share")}
                unit="%"
                min={0}
                value={Math.round(x.trips.share * 1000) / 10}
                onChange={(v) => setTurn(i, { trips: { share: Math.min(100, Math.max(0, v)) / 100 } })}
              />
            </Row>
          )}
          {"fromMin" in x.trips && (
            <>
              <Row label={t("street.windowFrom")}>
                <TimeInput
                  label={t("street.windowFrom")}
                  value={x.trips.fromMin}
                  onChange={(v) => "fromMin" in x.trips && setTurn(i, { trips: { ...x.trips, fromMin: v } })}
                />
              </Row>
              <Row label={t("street.windowTo")}>
                <TimeInput
                  label={t("street.windowTo")}
                  value={x.trips.toMin}
                  onChange={(v) => "fromMin" in x.trips && setTurn(i, { trips: { ...x.trips, toMin: v } })}
                />
              </Row>
            </>
          )}
          <button
            type="button"
            className="self-end text-xs text-slate-500 hover:text-red-700"
            onClick={() => onTurns(turns.filter((_, k) => k !== i))}
          >
            {t("street.deleteShortTurn")}
          </button>
        </fieldset>
      ))}
      {stops.length > 0 && (
        <button
          type="button"
          className="self-start rounded border border-slate-300 bg-white px-2 py-0.5"
          onClick={() => onTurns([...turns, { at: stops[0]!.id, trips: { every: 2 } }])}
        >
          {t("street.addShortTurn")}
        </button>
      )}
    </>
  );
}

/** Purpose: an "HH:MM" field that keeps what is typed until it is a valid time. */
export function TimeInput({
  value,
  onChange,
  label,
}: {
  value: number;
  onChange: (v: number) => void;
  label: string;
}) {
  const [text, setText] = useState<string | null>(null);
  return (
    <input
      aria-label={label}
      inputMode="numeric"
      value={text ?? hhmm(value)}
      onChange={(e) => {
        setText(e.target.value);
        const v = parseHhmm(e.target.value);
        if (v !== null) onChange(v);
      }}
      onBlur={() => setText(null)}
      className="w-20 rounded border border-slate-300 px-1 py-0.5 text-end"
    />
  );
}

/**
 * Purpose: a stop's own dwell, s, in the list of a line's stops: empty shows the line's dwell; clearing it
 * takes the stop's own dwell away.
 */
function StopDwell({
  label,
  value,
  lineDwell,
  onChange,
}: {
  label: string;
  value: number | null;
  lineDwell: number;
  onChange: (v: number | null) => void;
}) {
  const [text, setText] = useState<string | null>(null);
  const commit = () => {
    if (text === null) return;
    const v = Number(text.replace(",", "."));
    onChange(text.trim() === "" || !Number.isFinite(v) || v < 0 ? null : v);
    setText(null);
  };
  return (
    <input
      aria-label={label}
      title={label}
      inputMode="numeric"
      placeholder={String(Math.round(lineDwell))}
      value={text ?? (value === null ? "" : String(value))}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => e.key === "Enter" && commit()}
      className={`w-12 rounded border px-1 text-end text-xs ${value === null ? "border-slate-200 text-slate-500" : "border-slate-400 font-medium"}`}
    />
  );
}
