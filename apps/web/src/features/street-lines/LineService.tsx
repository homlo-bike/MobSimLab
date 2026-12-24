import { useI18n } from "../../i18n/i18n";
import { HintButton } from "../../shell/HintButton";
import { PlusIcon, TrashIcon } from "../../shell/icons";
import { ConsoleBusy } from "../../shell/JobProgress";
import type { DayTypeId } from "../../workspace/calendar";
import { TimeInput } from "../railways/ServiceLinesPanel";
import { DayTypeChoice } from "../timetables/DayTypeChoice";
import { type DayService, editDay, hasOwnDay, withDay } from "../timetables/dayTypes";
import type { PanelActions } from "./LinePanel";
import { defaultFareCollection, type FareCollection, PRIORITY_ACTIONS, type Timing } from "./modes";
import { HelpHead, NumberField, Section } from "./panelParts";
import type { NightBand, ShortTurn, ShortTurnTrips } from "./serviceBands";
import type { Check } from "./summary";
import type { LineView, VehicleProfile } from "./types";

/** A new service band: 23:00 to 05:00, every 30 min (the night). */
const NEW_BAND: NightBand = { fromMin: 23 * 60, toMin: 5 * 60, headwayMin: 30 };

/**
 * Purpose: the Service section's service bands and short turns of a line.
 * Inputs: the bands shown for the day type, the line's short turns, its stops (point index and name) and the
 * change handlers. Side effects: none; changes go through `onBands` and `onTurns`.
 */
function BandsAndShortTurns({
  bands,
  turns,
  stops,
  onBands,
  onTurns,
}: {
  bands: NightBand[];
  turns: ShortTurn[];
  stops: { index: number; name: string }[];
  onBands: (b: NightBand[]) => void;
  onTurns: (t: ShortTurn[]) => void;
}) {
  const { t } = useI18n();
  const setBand = (i: number, patch: Partial<NightBand>) =>
    onBands(bands.map((x, k) => (k === i ? { ...x, ...patch } : x)));
  const setTurn = (i: number, patch: Partial<ShortTurn>) =>
    onTurns(turns.map((x, k) => (k === i ? { ...x, ...patch } : x)));
  const which = (x: ShortTurnTrips) => ("every" in x ? String(x.every) : "share" in x ? "share" : "window");
  const stopSelect = (label: string, value: number, onChange: (v: number) => void) => (
    <label className="flex items-center justify-between gap-2">
      <span>{label}</span>
      <select
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="max-w-[10rem] rounded border border-slate-300 bg-slate-50 p-1"
      >
        {stops.map((s) => (
          <option key={s.index} value={s.index}>
            {s.name}
          </option>
        ))}
      </select>
    </label>
  );
  return (
    <>
      <h4 className="mt-1 font-medium">{t("street.bands")}</h4>
      {bands.map((b, i) => (
        <fieldset key={i} className="flex flex-col gap-1 border-s-2 border-slate-200 ps-2">
          <label className="flex items-center justify-between gap-2">
            <span>{t("street.bandFrom")}</span>
            <span className="flex items-center gap-1">
              <TimeInput
                label={t("street.bandFrom")}
                value={b.fromMin}
                onChange={(v) => setBand(i, { fromMin: v % (24 * 60) })}
              />
              <span className="w-6" />
            </span>
          </label>
          <label className="flex items-center justify-between gap-2">
            <span>{t("street.bandTo")}</span>
            <span className="flex items-center gap-1">
              <TimeInput
                label={t("street.bandTo")}
                value={b.toMin}
                onChange={(v) => setBand(i, { toMin: v % (24 * 60) })}
              />
              <span className="w-6" />
            </span>
          </label>
          <NumberField
            label={t("street.bandHeadway")}
            value={b.headwayMin}
            unit="min"
            onChange={(v) => setBand(i, { headwayMin: v })}
          />
          <span className="self-end">
            <HintButton
              label={t("street.deleteBand")}
              icon={<TrashIcon size={16} />}
              className="icon-btn text-slate-500 hover:text-red-700"
              onClick={() => onBands(bands.filter((_, k) => k !== i))}
            />
          </span>
        </fieldset>
      ))}
      <button
        type="button"
        className="btn inline-flex items-center gap-1 self-start"
        onClick={() => onBands([...bands, NEW_BAND])}
      >
        <PlusIcon size={16} />
        {t("street.addBand")}
      </button>
      <HelpHead title={t("street.shortTurns")} note={t("street.shortTurnsHint")}>
        <h4 className="mt-1 font-medium">{t("street.shortTurns")}</h4>
      </HelpHead>
      {turns.map((x, i) => (
        <fieldset key={i} className="flex flex-col gap-1 border-s-2 border-slate-200 ps-2">
          {stopSelect(t("street.turnAt"), x.turnAt, (v) => setTurn(i, { turnAt: v }))}
          {stopSelect(t("street.backFrom"), x.backFrom, (v) => setTurn(i, { backFrom: v }))}
          <label className="flex items-center justify-between gap-2">
            <span>{t("street.whichTrips")}</span>
            <select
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
          </label>
          {"share" in x.trips && (
            <NumberField
              label={t("street.share")}
              value={Math.round(x.trips.share * 1000) / 10}
              unit="%"
              onChange={(v) => setTurn(i, { trips: { share: Math.min(100, Math.max(0, v)) / 100 } })}
            />
          )}
          {"fromMin" in x.trips && (
            <>
              <label className="flex items-center justify-between gap-2">
                <span>{t("street.windowFrom")}</span>
                <span className="flex items-center gap-1">
                  <TimeInput
                    label={t("street.windowFrom")}
                    value={x.trips.fromMin}
                    onChange={(v) =>
                      "fromMin" in x.trips && setTurn(i, { trips: { ...x.trips, fromMin: v } })
                    }
                  />
                  <span className="w-6" />
                </span>
              </label>
              <label className="flex items-center justify-between gap-2">
                <span>{t("street.windowTo")}</span>
                <span className="flex items-center gap-1">
                  <TimeInput
                    label={t("street.windowTo")}
                    value={x.trips.toMin}
                    onChange={(v) => "fromMin" in x.trips && setTurn(i, { trips: { ...x.trips, toMin: v } })}
                  />
                  <span className="w-6" />
                </span>
              </label>
            </>
          )}
          <span className="self-end">
            <HintButton
              label={t("street.deleteShortTurn")}
              icon={<TrashIcon size={16} />}
              className="icon-btn text-slate-500 hover:text-red-700"
              onClick={() => onTurns(turns.filter((_, k) => k !== i))}
            />
          </span>
        </fieldset>
      ))}
      {stops.length >= 2 && (
        <button
          type="button"
          className="btn inline-flex items-center gap-1 self-start"
          onClick={() =>
            onTurns([...turns, { turnAt: stops[1]!.index, backFrom: stops[1]!.index, trips: { every: 2 } }])
          }
        >
          <PlusIcon size={16} />
          {t("street.addShortTurn")}
        </button>
      )}
    </>
  );
}

/**
 * Purpose: the Service section of the line panel: the day type, its first and last trips and headways, the
 * service bands and short turns, dwell, layover, door channels, fare collection and signal priority, once the
 * line has a route; then the roads and swept path toggles.
 * Inputs: the line's view, vehicle profile and timing, the day type shown and its setter, the weekday service
 * and the service shown for the day type, the roads toggle, the swept path state, the vehicle's door channels,
 * and the panel's actions. Output: the section.
 */
export function LineService({
  view,
  profile,
  timing,
  day,
  setDay,
  weekday,
  shown,
  showRoads,
  swept,
  doorChannelsDefault,
  actions: a,
}: {
  view: LineView;
  profile: VehicleProfile;
  timing: Timing;
  day: DayTypeId;
  setDay: (d: DayTypeId) => void;
  weekday: DayService;
  shown: DayService;
  showRoads: boolean;
  swept?: { show: boolean; busy: boolean; error: string | null; checks: Check[] };
  doorChannelsDefault?: number;
  actions: PanelActions;
}) {
  const { t } = useI18n();
  const routed = view.points.length >= 2;
  const setDayService = (patch: Partial<DayService>) => {
    const next = editDay(weekday, timing.days, day, patch);
    a.setTiming({
      ...timing,
      firstMin: next.weekday.firstMin,
      lastMin: next.weekday.lastMin,
      headwayMin: next.weekday.peakHeadwayMin,
      offPeakHeadwayMin: next.weekday.offPeakHeadwayMin,
      days: next.days,
    });
  };
  // The bands of the day type: a day type with its own service may have its own ([]: none that day).
  const ownDay = day !== "weekday" ? timing.days?.[day] : undefined;
  const ownBands =
    ownDay?.bands ?? (ownDay?.night === undefined ? undefined : ownDay.night ? [ownDay.night] : []);
  const shownBands = ownBands ?? timing.bands ?? (timing.night ? [timing.night] : []);
  const setBands = (b: NightBand[]) => {
    if (ownDay && day !== "weekday") {
      const next = { ...ownDay, bands: b };
      delete next.night;
      a.setTiming({ ...timing, days: withDay(timing.days, day, next) });
    } else {
      const next = { ...timing, bands: b.length ? b : undefined };
      delete next.night;
      a.setTiming(next);
    }
  };
  return (
    <Section title={t("street.service")}>
      {routed && (
        <>
          <DayTypeChoice
            day={day}
            onDay={setDay}
            own={hasOwnDay(timing.days, day)}
            onOwn={(own) =>
              day !== "weekday" &&
              a.setTiming({ ...timing, days: withDay(timing.days, day, own ? shown : null) })
            }
          />
          <label className="flex items-center justify-between gap-2">
            <span>{t("rail.line.first")}</span>
            <span className="flex items-center gap-1">
              <TimeInput
                label={t("rail.line.first")}
                value={shown.firstMin}
                onChange={(v) => setDayService({ firstMin: v })}
              />
              <span className="w-6" />
            </span>
          </label>
          <label className="flex items-center justify-between gap-2">
            <span>{t("rail.line.last")}</span>
            <span className="flex items-center gap-1">
              <TimeInput
                label={t("rail.line.last")}
                value={shown.lastMin}
                onChange={(v) => setDayService({ lastMin: v })}
              />
              <span className="w-6" />
            </span>
          </label>
          <NumberField
            label={t("rail.line.peakHeadway")}
            value={shown.peakHeadwayMin}
            unit="min"
            onChange={(v) => setDayService({ peakHeadwayMin: v })}
          />
          <NumberField
            label={t("rail.line.offpeakHeadway")}
            value={shown.offPeakHeadwayMin}
            unit="min"
            onChange={(v) => setDayService({ offPeakHeadwayMin: v })}
          />
          <BandsAndShortTurns
            bands={shownBands}
            turns={timing.shortTurns ?? []}
            stops={view.points
              .map((p, index) => ({ p, index }))
              .filter(({ p }) => p.kind !== "via")
              .map(({ p, index }) => ({
                index,
                name: p.name ? `${p.seq + 1}. ${p.name}` : String(p.seq + 1),
              }))}
            onBands={setBands}
            onTurns={(shortTurns) =>
              a.setTiming({ ...timing, shortTurns: shortTurns.length ? shortTurns : undefined })
            }
          />
          <NumberField
            label={t("street.dwell")}
            value={timing.dwellS}
            unit="s"
            step={5}
            onChange={(v) => a.setTiming({ ...timing, dwellS: v })}
          />
          <NumberField
            label={t("street.layover")}
            value={timing.layoverMin}
            unit="min"
            onChange={(v) => a.setTiming({ ...timing, layoverMin: v })}
          />
          <NumberField
            label={t("street.doorChannels")}
            value={timing.doorChannels ?? doorChannelsDefault ?? 1}
            unit=""
            onChange={(v) => a.setTiming({ ...timing, doorChannels: Math.max(1, Math.round(v)) })}
          />
          <label className="flex items-center justify-between gap-2">
            <span>{t("street.fareCollection")}</span>
            <select
              value={timing.fareCollection ?? defaultFareCollection(profile.mode)}
              onChange={(e) => a.setTiming({ ...timing, fareCollection: e.target.value as FareCollection })}
              className="rounded border border-slate-300 bg-slate-50 p-1"
            >
              {(["on_board", "off_board"] as const).map((f) => (
                <option key={f} value={f}>
                  {t(`street.fare.${f}`)}
                </option>
              ))}
            </select>
          </label>
          <label className="flex items-center justify-between gap-2">
            <span>{t("street.priority")}</span>
            <select
              value={timing.signalPriority?.when ?? "off"}
              onChange={(e) => {
                const when = e.target.value as "off" | "always" | "late";
                a.setTiming({
                  ...timing,
                  signalPriority:
                    when === "off"
                      ? undefined
                      : { when, actions: timing.signalPriority?.actions ?? [...PRIORITY_ACTIONS] },
                });
              }}
              className="rounded border border-slate-300 bg-slate-50 p-1"
            >
              {(["off", "always", "late"] as const).map((w) => (
                <option key={w} value={w}>
                  {t(`street.priority.${w}`)}
                </option>
              ))}
            </select>
          </label>
          {timing.signalPriority && (
            <fieldset className="flex flex-wrap gap-x-3 gap-y-1 ps-2">
              <legend className="sr-only">{t("street.priority.actions")}</legend>
              {PRIORITY_ACTIONS.map((act) => (
                <label key={act} className="flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={timing.signalPriority!.actions.includes(act)}
                    onChange={(e) => {
                      const sp = timing.signalPriority!;
                      const actions = e.target.checked
                        ? PRIORITY_ACTIONS.filter((x) => x === act || sp.actions.includes(x))
                        : sp.actions.filter((x) => x !== act);
                      a.setTiming({ ...timing, signalPriority: { ...sp, actions } });
                    }}
                  />
                  {t(`street.priority.action.${act}`)}
                </label>
              ))}
            </fieldset>
          )}
        </>
      )}
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={showRoads} onChange={(e) => a.setShowRoads(e.target.checked)} />
        {t("street.showRoads")}
        {profile.mode === "trolleybus" ? ` ${t("street.greenWire")}` : ""}
      </label>
      {swept && (
        <div className="flex flex-col gap-1">
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={swept.show} onChange={(e) => a.setShowSwept(e.target.checked)} />
            {t("street.swept.show")}
          </label>
          <ConsoleBusy
            label={t("street.swept.show")}
            step={swept.show && swept.busy ? t("street.swept.busy") : null}
          />
          {swept.show && !swept.busy && (
            <p className="text-xs text-slate-500" role="status">
              {swept.error
                ? t("street.swept.failed", { error: swept.error })
                : swept.checks.length === 0
                  ? t("street.swept.none")
                  : t("street.swept.hint")}
            </p>
          )}
        </div>
      )}
      <p className="text-xs text-slate-500">{t("street.rulesNote")}</p>
    </Section>
  );
}
