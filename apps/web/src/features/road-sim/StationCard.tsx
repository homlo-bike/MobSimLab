/**
 * What the replay's pop-up shows of a station (the body of ReplayPopup): the parts it is merged from, its
 * facilities and special statuses, its next three departures (line, destination, platform or stop, clock time
 * with how long until then, and the delay in the project's punctuality colours) and the lines that call there.
 * It follows the replay's clock while the replay plays (`useReplayClock`). When the Sim Lab gives the run's
 * passenger figures (`replayRiders.ts`), it shows the station's average passengers a day too: on a weekday, a
 * weekend day and a holiday, in all and for each mode, and where the numbers come from. A replay made before stops were
 * recorded cannot tell which vehicle calls where: the departures show a dash and ask to re-run the simulation.
 */
import { useContext, useId, useMemo } from "react";
import { hasMessage, useI18n } from "../../i18n/i18n";
import type { Timetable } from "../journey-planner/types";
import { clock } from "../journey-planner/format";
import type { Network } from "../railways/types";
import { textOn } from "../schematic/common";
import { schematicNetwork, type SchematicNetwork } from "../schematic/lines";
import { SymbolIcon, symbolLabel } from "../stations/features";
import type { SavedStreetLine } from "../street-lines/saved";
import type { PreferencesDoc, VehicleVisuals } from "../../workspace/preferences";
import type { ReplayDeck } from "./replayDeck";
import { ReplayNetwork, type ReplayStation } from "./replayNetwork";
import { type ReplayPassengers, stationPassengers } from "./replayRiders";
import {
  type Departure,
  destinationsOf,
  punctuality,
  stationDepartures,
  stationParts,
  stationSymbols,
} from "./stationInfo";
import type { Replay } from "./types";
import { useReplayClock } from "./useReplayClock";

/** Purpose: the last result of `f` for the same inputs (by identity), so each card opened reuses it. */
function lastOf<A extends unknown[], R>(f: (...a: A) => R): (...a: A) => R {
  let last: { a: A; r: R } | null = null;
  return (...a: A) => {
    if (last && last.a.length === a.length && last.a.every((x, i) => x === a[i])) return last.r;
    const r = f(...a);
    last = { a, r };
    return r;
  };
}

/** Where each trip of the network ends, worked out once per timetable. */
const destinationsFor = lastOf((tt: Timetable | null) => destinationsOf(tt));

/** The stations as the Schematic tab groups them (their facilities and statuses), once per drawing. */
const diagramFor = lastOf(
  (
    railway: Network | null,
    lines: readonly SavedStreetLine[],
    prefs: PreferencesDoc["values"] | undefined,
  ) => (railway || lines.length ? schematicNetwork(railway, { lines: [...lines] }, [], prefs) : null),
);

const NO_LINES: SavedStreetLine[] = [];

export function StationCard({
  deck,
  replay,
  station,
  visuals,
  passengers,
}: {
  deck: ReplayDeck;
  /** The replay with its stops grouped into the network's stations (`replayStops.ts` `withStations`). */
  replay: Replay;
  station: ReplayStation;
  visuals: VehicleVisuals;
  /** The run's passenger figures, once worked out; absent without them (no passengers row). */
  passengers?: ReplayPassengers;
}) {
  const { t, tn, language } = useI18n();
  const now = useReplayClock(deck);
  const { timetable, streetLines = NO_LINES, railway = null, prefs, statuses } = useContext(ReplayNetwork);
  const headingId = useId();

  const parts = useMemo(() => stationParts(timetable, station.stopIds), [timetable, station.stopIds]);
  const symbols = useMemo(() => {
    const net: SchematicNetwork | null = diagramFor(railway, streetLines, prefs);
    return stationSymbols(station.stopIds, net, streetLines, statuses);
  }, [railway, streetLines, prefs, statuses, station.stopIds]);
  const destinations = useMemo(() => destinationsFor(timetable), [timetable]);
  const daily = useMemo(
    () =>
      passengers
        ? stationPassengers(timetable, station.stopIds, passengers.boardings, passengers.shares)
        : null,
    [passengers, timetable, station.stopIds],
  );
  const passengersId = useId();
  const departures = useMemo(
    () => (now === null ? [] : stationDepartures(replay, station.id, now, destinations)),
    [replay, station.id, now, destinations],
  );

  const modeName = (mode: string) => {
    const key = `mode.${mode}`;
    return hasMessage(key) ? t(key) : mode.replace(/_/g, " ");
  };
  const noStops = !replay.stops?.length;
  const count = (n: number) =>
    new Intl.NumberFormat(language, { maximumSignificantDigits: n >= 1000 ? 3 : 2 }).format(Math.round(n));
  const listOf = (items: string[]) =>
    new Intl.ListFormat(language, { style: "short", type: "unit" }).format(items);
  const lineOf = (i: number) => replay.lines.find((l) => l.index === i);

  const where = (d: Departure) => {
    if (d.stop.platform) return t("road.replay.station.platform", { platform: d.stop.platform });
    if (d.stop.name && d.stop.name !== station.name) return d.stop.name;
    const mode = lineOf(d.line)?.mode;
    return mode ? modeName(mode) : t("road.replay.station.stop");
  };
  const until = (d: Departure) => {
    const min = now === null ? 0 : Math.round((d.depart_s - now) / 60);
    return min <= 0 ? t("road.replay.station.now") : t("road.replay.station.inMin", { n: min });
  };
  const delayText = (d: Departure) => {
    const min = Math.round(d.delay_s / 60);
    const text = min > 0 ? t("road.replay.station.late", { n: min }) : t("road.replay.station.onTime");
    return d.estimated ? t("road.replay.station.estimated", { text }) : text;
  };

  return (
    <div className="flex flex-col gap-3">
      {parts.length > 0 && (
        <ul className="m-0 flex list-none flex-col gap-0.5 p-0 text-xs text-slate-600">
          {parts.map((p) => (
            <li key={p.mode}>
              <span className="font-semibold text-slate-800">{modeName(p.mode)}</span>
              {": "}
              {p.platforms.length
                ? tn("road.replay.station.platforms", p.platforms.length, { list: listOf(p.platforms) })
                : tn("road.replay.station.stops", p.stops)}
            </li>
          ))}
        </ul>
      )}

      {symbols.features.length + symbols.statuses.length > 0 && (
        <ul
          className="m-0 flex list-none flex-wrap gap-x-3 gap-y-1.5 p-0 text-xs"
          aria-label={t("road.replay.station.facilities")}
        >
          {[...symbols.statuses, ...symbols.features].map((s) => (
            <li key={s} className="flex items-center gap-1.5">
              <SymbolIcon id={s} size={18} />
              {t(symbolLabel(s))}
            </li>
          ))}
        </ul>
      )}

      {daily && (
        <section aria-labelledby={passengersId}>
          <h3 id={passengersId} className="caps mb-1">
            {t("road.replay.station.passengers")}
          </h3>
          <table aria-labelledby={passengersId} className="w-full border-collapse text-xs">
            <thead>
              <tr className="text-slate-600">
                <td />
                <th scope="col" className="px-1 text-end font-normal">
                  {t("cal.day.weekday")}
                </th>
                <th scope="col" className="px-1 text-end font-normal">
                  {t("road.replay.station.weekendDay")}
                </th>
                <th scope="col" className="ps-1 text-end font-normal">
                  {t("cal.day.holiday")}
                </th>
              </tr>
            </thead>
            <tbody className="tabular-nums">
              {[
                { key: "", label: t("road.replay.station.total"), day: daily.total, strong: true },
                ...(daily.parts.length > 1
                  ? daily.parts.map((p) => ({ key: p.mode, label: modeName(p.mode), day: p, strong: false }))
                  : []),
              ].map((r) => (
                <tr key={r.key} className={r.strong ? "font-semibold" : "text-slate-700"}>
                  <th scope="row" className="pe-1 text-start font-[inherit]">
                    {r.label}
                  </th>
                  <td className="px-1 text-end">{count(r.day.weekday)}</td>
                  <td className="px-1 text-end">{count(r.day.weekend)}</td>
                  <td className="ps-1 text-end">{count(r.day.holiday)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="m-0 mt-1 text-xs text-slate-600">
            {t("road.replay.station.source", {
              list: new Intl.ListFormat(language, { type: "conjunction" }).format(
                daily.sources.map((x) => t(`road.replay.station.source.${x}`)),
              ),
            })}
          </p>
        </section>
      )}

      <section aria-labelledby={headingId}>
        <h3 id={headingId} className="caps mb-1">
          {t("road.replay.station.next")}
        </h3>
        {noStops ? (
          <p className="m-0 text-slate-600">
            <span aria-hidden="true">— </span>
            {t("road.replay.station.rerun")}
          </p>
        ) : departures.length === 0 ? (
          <p className="m-0 text-slate-600">{t("road.replay.station.none")}</p>
        ) : (
          <ol className="m-0 list-none p-0">
            {departures.map((d) => {
              const line = lineOf(d.line);
              const state = punctuality(d.delay_s, visuals);
              return (
                <li
                  key={`${d.vehicle}:${d.planned_s}`}
                  className="flex items-start justify-between gap-3 border-t border-slate-100 py-1.5 first:border-t-0"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      {line && (
                        <span
                          className="inline-block min-w-8 shrink-0 rounded px-1 text-center text-xs font-bold"
                          style={{ background: line.color, color: textOn(line.color) }}
                        >
                          {line.name}
                        </span>
                      )}
                      <span className="font-semibold break-words">{d.destination ?? "—"}</span>
                    </div>
                    <div className="text-xs text-slate-600">{where(d)}</div>
                  </div>
                  <div className="shrink-0 text-end">
                    <div className="tabular-nums">
                      {clock(d.depart_s)}
                      <span className="text-slate-600"> · {until(d)}</span>
                    </div>
                    <div className="flex items-center justify-end gap-1 text-xs text-slate-700">
                      <span
                        aria-hidden="true"
                        className="inline-block h-2.5 w-2.5 shrink-0 rounded-full border border-white shadow-[0_0_0_1px_rgba(15,23,42,.25)]"
                        style={{ background: visuals.colors[state] }}
                      />
                      {delayText(d)}
                    </div>
                  </div>
                </li>
              );
            })}
          </ol>
        )}
      </section>

      {station.lines.length > 0 && (
        <div>
          <h3 className="caps mb-1">{t("road.replay.station.lines")}</h3>
          <ul className="m-0 flex list-none flex-wrap gap-1.5 p-0">
            {station.lines.map((l) => (
              <li
                key={l.id}
                className="rounded-full px-2.5 py-0.5 text-xs font-bold"
                style={{ background: l.color, color: textOn(l.color) }}
              >
                {l.name}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
