import { ScenarioField } from "../scenarios/ScenarioField";
import { streetCheckFix } from "./streetFixes";
import { useEngineText } from "../../i18n/engine";
import { ConsoleBusy } from "../../shell/JobProgress";
import { useState } from "react";
import { DayTypeChoice } from "../timetables/DayTypeChoice";
import {
  type DayService,
  editDay,
  hasOwnDay,
  shownDay,
  streetWeekday,
  withDay,
} from "../timetables/dayTypes";
import type { DayTypeId } from "../../workspace/calendar";
import { type Translate, useI18n } from "../../i18n/i18n";
import type { MessageKey } from "../../i18n/messages";
import { TimeInput } from "../railways/ServiceLinesPanel";
import { Notes } from "../railways/panelControls";
import { formatLength } from "./geojson";
import { offeredModes, usePlannedModes } from "../../projects/plannedModes";
import {
  defaultFareCollection,
  type FareCollection,
  MODE_ORDER,
  MODES,
  PRIORITY_ACTIONS,
  type Timing,
} from "./modes";
import { vehicleById, vehiclesFor } from "./service";
import { VehicleSideView } from "../fleet/VehicleSideView";
import type { NightBand, ShortTurn, ShortTurnTrips } from "./serviceBands";
import { usedVehicles } from "../../workspace/preferences";
import { useVehiclesOff } from "../../workspace/projectVehicles";
import { usePublishChecks } from "../../shell/checks";
import type { BrtLayout } from "./saved";
import { lineChecks, nearestTerminal, type Check, type Severity } from "./summary";
import type { LineView, LonLat, Mode, PointKind, StopDesign, VehicleProfile } from "./types";
import { AUTO_DEPOT, type FitProblem } from "../depots/model";
import { LinePoints } from "./LinePoints";
import { clock, NumberField, Reliability, Section, seconds } from "./panelParts";

const CHIP: Record<Severity, string> = {
  ok: "bg-emerald-700 text-white",
  info: "bg-slate-200 text-slate-700",
  warn: "bg-amber-500 text-white",
  error: "bg-red-600 text-white",
};

/** Edits the panel can ask for; the editor applies them to the engine. */
export interface PanelActions {
  setName: (name: string) => void;
  /** The line's notes; undefined clears them. */
  setNote: (note: string | undefined) => void;
  setColor: (color: string) => void;
  /** BRT lines: set how the busway is laid out. */
  setBrtLayout: (layout: BrtLayout) => void;
  setMode: (mode: Mode) => void;
  setProfile: (p: VehicleProfile) => void;
  /** A catalogue vehicle by id, or null for the mode's typical vehicle. */
  setVehicle: (id: string | null) => void;
  setTiming: (t: Timing) => void;
  select: (id: number | null) => void;
  setKind: (id: number, kind: PointKind) => void;
  /** Put a stop on the other sidewalk; and what that would change in the circuit's length (m, null unknown). */
  switchSide: (id: number) => void;
  /** Sets how a stop is built (curbside or bus bay). */
  setDesign: (id: number, design: StopDesign) => void;
  sideCost: (id: number) => number | null;
  setPointName: (id: number, name: string) => void;
  /** Facilities of a stop (step-free access, elevators and so on). */
  setPointFeatures: (id: number, features: string[]) => void;
  /** Buses that can board at a stop at the same time; null for the library's number. */
  setPointAreas: (id: number, areas: number | null) => void;
  /** Set a stop's length (m) or kerb height (mm); null clears it. */
  setPointBuild: (id: number, field: keyof StopBuild, value: number | null) => void;
  deletePoint: (id: number) => void;
  /** Moves a point to a place, as dragging it does. */
  movePoint: (id: number, to: LonLat) => void;
  optimise: () => void;
  clear: () => void;
  placeDepot: () => void;
  removeDepot: () => void;
  /** Use a shared road depot (its gates), or none. */
  chooseDepot: (id: string | null) => void;
  setDepotStops: (s: { out?: number; in?: number }) => void;
  setShowDepot: (v: boolean) => void;
  setShowRoads: (v: boolean) => void;
  /** Draw the vehicle's swept path at the line's turns and stops, and list where it hits something (#292). */
  setShowSwept: (v: boolean) => void;
  /** Moves the map onto a spot (a problem that is not at one of the line's points). */
  showAt: (at: LonLat) => void;
}

const RAIL_MODE: Record<string, MessageKey> = {
  tram: "mode.tram",
  light_rail: "mode.light_rail",
  metro: "mode.metro",
  commuter_rail: "mode.commuter_rail",
  regional_rail: "mode.regional_rail",
  long_distance_rail: "rail.mode.long_distance_rail",
  high_speed_rail: "mode.high_speed_rail",
};

const SOURCE: Record<"timetable" | "assumed" | "mixed", MessageKey> = {
  timetable: "street.source.timetable",
  assumed: "street.source.assumed",
  mixed: "street.source.mixed",
};

/** Purpose: the label of a severity chip in the current language. */
const sevLabel = (t: Translate, s: Severity) => t(s === "warn" ? "severity.warning" : `severity.${s}`);

interface Props {
  lineName: string;
  /** The saved line's id, for its scenarios; absent while the line is not saved yet. */
  lineId?: string | null;
  /** The planner's notes on the line (reasoning, sources). */
  lineNote?: string;
  /** The line's colour (#rrggbb). */
  lineColor: string;
  /** BRT lines: how the busway is laid out. */
  brtLayout?: BrtLayout;
  view: LineView;
  profile: VehicleProfile;
  timing: Timing;
  /** The chosen catalogue vehicle's id, or null for the mode's typical vehicle. */
  vehicle: string | null;
  /** The project's lines (switch, add, delete), shown at the top. */
  lineList?: React.ReactNode;
  selected: number | null;
  /** The map tool in use: the line's sections (level crossings, depot runs, service) show with "select" only. */
  tool?: string;
  depotStops: { out?: number; in?: number };
  showDepot: boolean;
  /** The shared road depot the line uses, or null. */
  depotId?: string | null;
  /** The depot is chosen automatically (the closest one the vehicle fits). */
  depotAuto?: boolean;
  /** The project's road depots, with why the line cannot use one (null: it can). */
  depots?: { id: string; name: string; problem: FitProblem }[];
  /** Length of the line's vehicle, m, named when no depot slot fits it. */
  vehicleLengthM?: number;
  /** The vehicle's door channels when the line sets none (`defaultDoorChannels`). */
  doorChannelsDefault?: number;
  showRoads: boolean;
  /**
   * The swept path check (#292): shown or not, still working out, what went wrong (or null), and the turns
   * and stops where the body reaches over a kerb or into another lane.
   */
  swept?: { show: boolean; busy: boolean; error: string | null; checks: Check[] };
  /** What the last simulation replay found about this line, which its plan overlooked (simulationFindings.tsx). */
  simulation?: Check[];
  /** Where the level crossings come from ("railway tool drawing"), or null when there is no railway. */
  crossingSource?: string | null;
  /** Whether the saved route shown is out of date, with Recalculate; null when it is not. */
  routeNotice?: React.ReactNode;
  actions: PanelActions;
  /** Facilities of the stops by point id. */
  stopFeatures?: Record<number, string[]>;
  /** Length and kerb height the planner gave the stops, by point id. */
  stopBuild?: Record<number, StopBuild>;
  /** Loading areas the planner gave the stops, by point id. */
  stopAreas?: Record<number, number>;
  /** Loading areas of a stop the planner gave none (`street.stop_loading_areas`). */
  defaultAreas?: number;
}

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
      <h4 className="mt-1 font-medium">{t("street.shortTurns")}</h4>
      <p className="text-xs text-slate-500">{t("street.shortTurnsHint")}</p>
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
          <button
            type="button"
            className="self-end text-xs text-slate-500 hover:text-red-700"
            onClick={() => onTurns(turns.filter((_, k) => k !== i))}
          >
            {t("street.deleteShortTurn")}
          </button>
        </fieldset>
      ))}
      {stops.length >= 2 && (
        <button
          type="button"
          className="self-start rounded border border-slate-300 bg-white px-2 py-0.5"
          onClick={() =>
            onTurns([...turns, { turnAt: stops[1]!.index, backFrom: stops[1]!.index, trips: { every: 2 } }])
          }
        >
          {t("street.addShortTurn")}
        </button>
      )}
    </>
  );
}

/**
 * Purpose: the street line side panel, laid out like the line and track drawing mockup:
 * mode, name and vehicle, stat tiles, route points in circuit order, checks, depot runs and service. The
 * routing rules are set in the project preferences.
 */
export function LinePanel(props: Props) {
  const { t } = useI18n();
  const engineText = useEngineText();
  const vehiclesOff = useVehiclesOff();
  const planned = usePlannedModes();
  const { view, profile, timing, selected, actions: a } = props;
  // Level crossings, depot runs and service only with "Select and move" and no point open.
  const lists = (props.tool ?? "select") === "select" && selected === null;
  const routed = view.points.length >= 2;
  // The day type whose times and headways the fields below show and change.
  const [day, setDay] = useState<DayTypeId>("weekday");
  const weekday = streetWeekday(timing);
  const shown = shownDay(weekday, timing.days, day);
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
  const mode = MODES[profile.mode];
  const rank: Record<Severity, number> = { error: 0, warn: 1, ok: 2, info: 3 };
  const vehicle = vehicleById(props.vehicle);
  const serviceChecks: Check[] = [
    ...(shown.lastMin <= shown.firstMin
      ? [{ sev: "error" as const, text: t("rail.line.lastAfterFirst") }]
      : []),
    ...(shown.peakHeadwayMin < 1 || shown.offPeakHeadwayMin < 1
      ? [{ sev: "error" as const, text: t("rail.line.headwayMin") }]
      : []),
    // A short turn whose move between its two stops is long or impossible, as the engine says for a leg.
    ...(timing.shortTurns ?? []).flatMap((s) => {
      const r = s.route;
      if (!r || r.status === "ok") return [];
      const name = (i: number) => view.points[i]?.name || String(i + 1);
      return [
        {
          sev: r.status === "error" ? ("error" as const) : ("warn" as const),
          text: `${name(s.turnAt)} → ${name(s.backFrom)}: ${engineText({ text: r.message ?? "", msg: r.message_msg })}`,
        },
      ];
    }),
  ];
  const checks = [
    ...serviceChecks,
    ...lineChecks(view),
    ...(props.swept?.checks ?? []),
    ...(props.simulation ?? []),
  ].sort((x, y) => rank[x.sev] - rank[y.sev]);
  // In a project the checks go to the notifications button in the top bar; on its own the panel lists them.
  // A line with no points yet is not a problem of the project (the tab was only opened), so it reports nothing.
  const checksElsewhere = usePublishChecks(
    "street",
    t("checks.streetLine", { name: props.lineName || t("street.untitled") }),
    (view.points.length === 0 ? [] : checks).map((c) => ({
      severity: c.sev === "warn" ? "warning" : c.sev,
      text: c.text,
      ...(c.detail ? { detail: c.detail } : {}),
      ...(c.rule ? { rule: c.rule } : {}),
      ...(() => {
        const fixes = streetCheckFix(c.msg, c.point, view, a.movePoint, {
          moveTo: (street) => t("fix.moveTo", { street }),
          moveBack: (distance) => t("fix.moveBack", { distance }),
        });
        return fixes.length ? { fixes } : {};
      })(),
      ...(c.at
        ? { onShow: () => a.showAt(c.at!) }
        : c.point !== undefined
          ? { onShow: () => a.select(c.point!) }
          : {}),
    })),
  );
  // "No slot fits" names the vehicle's length, so the planner sees why (a 13 m coach in 12 m slots).
  const fitText = (p: Exclude<FitProblem, null>) =>
    p === "depot.fit.size" && props.vehicleLengthM ? `${t(p)}: ${formatLength(props.vehicleLengthM)}` : t(p);
  const stops = view.points.filter((p) => p.kind !== "via");
  const name = (id: number | undefined) => {
    const p = view.points.find((q) => q.id === id);
    return p ? `${p.seq + 1} · ${p.name}` : "";
  };
  const trip = (kind: "pull_out" | "pull_in", stop: number | undefined) =>
    view.depot_trips.find((t) => t.kind === kind && t.stop === stop);
  const terminals = [...new Set(view.depot_trips.map((t) => t.stop))];
  const outStop = props.depotStops.out ?? nearestTerminal(view.depot_trips, "pull_out");
  const inStop = props.depotStops.in ?? nearestTerminal(view.depot_trips, "pull_in");

  // Only the street modes the project plans to use (Project preferences), and the line's own.
  const modeChoices = offeredModes(MODE_ORDER, (m) => m, planned, profile.mode);

  return (
    <div className="flex flex-col gap-3 p-4 text-sm">
      <div className="flex flex-col gap-1">
        <span className="text-xs text-slate-600">{t("street.mode")}</span>
        <div
          role="radiogroup"
          aria-label={t("street.mode")}
          className="flex rounded border border-slate-300 bg-slate-50 p-0.5"
        >
          {modeChoices.map((m) => (
            <button
              key={m}
              type="button"
              role="radio"
              aria-checked={profile.mode === m}
              onClick={() => a.setMode(m)}
              className={`flex-1 rounded px-1 py-1 text-xs ${profile.mode === m ? "bg-white font-semibold shadow" : "text-slate-600"}`}
              style={profile.mode === m ? { color: MODES[m].color } : undefined}
            >
              {t(MODES[m].label)}
            </button>
          ))}
        </div>
      </div>
      {props.lineList}
      <h2 className="text-xl font-semibold">{props.lineName || t("street.untitled")}</h2>
      <div className="flex items-end gap-2">
        <label className="flex flex-1 flex-col gap-1">
          <span className="text-xs text-slate-600">{t("rail.line.name")}</span>
          <input
            value={props.lineName}
            onChange={(e) => a.setName(e.target.value)}
            className="rounded border border-slate-300 bg-slate-50 px-2 py-1.5"
          />
        </label>
        <input
          type="color"
          aria-label={t("rail.line.colour")}
          title={t("rail.line.colour")}
          value={props.lineColor}
          onChange={(e) => a.setColor(e.target.value)}
          className="h-9 w-10 rounded border border-slate-300"
        />
      </div>
      {props.lineId && (
        <ScenarioField object={{ kind: "street-lines", list: "lines", key: props.lineId }} className="mt-0" />
      )}
      <Notes value={props.lineNote} onChange={a.setNote} />
      <div className="flex flex-col gap-1">
        <label className="flex flex-col gap-1">
          <span className="text-xs text-slate-600">{t("street.vehicle")}</span>
          <select
            value={vehicle?.id ?? ""}
            onChange={(e) => a.setVehicle(e.target.value || null)}
            className="rounded border border-slate-300 bg-slate-50 p-1"
          >
            <option value="">{t("street.vehicleTypical", { mode: t(mode.label) })}</option>
            {usedVehicles(vehiclesFor(profile.mode), vehiclesOff, vehicle?.id).map((v) => (
              <option key={v.id} value={v.id}>
                {v.name}
              </option>
            ))}
          </select>
        </label>
        <p className="text-xs text-slate-600" data-testid="vehicle-facts">
          {vehicle
            ? t("street.vehicleFacts", {
                length: formatLength(vehicle.length_m),
                speed: Math.round(vehicle.top_speed_kmh),
                places: vehicle.capacity,
              })
            : t(mode.profile)}
        </p>
        {vehicle && (
          <VehicleSideView
            vehicleId={vehicle.id}
            name={vehicle.name}
            lengthM={vehicle.length_m}
            colour={props.lineColor}
          />
        )}
        {profile.mode === "trolleybus" && (
          <NumberField
            label={t("street.battery")}
            value={profile.battery_range_m}
            unit="m"
            step={100}
            onChange={(v) => a.setProfile({ ...profile, battery_range_m: v })}
          />
        )}
        {profile.mode === "brt" && (
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={profile.doors_both_sides}
              onChange={(e) => a.setProfile({ ...profile, doors_both_sides: e.target.checked })}
            />
            {t("street.doorsBoth")}
          </label>
        )}
        {profile.mode === "brt" && (
          <label className="flex items-center gap-2 text-xs text-slate-600">
            {t("street.brtRunning")}
            <select
              className="rounded border border-slate-300 bg-white p-0.5"
              value={props.brtLayout?.running ?? ""}
              onChange={(e) => {
                const rest = { ...props.brtLayout };
                delete rest.running;
                const v = e.target.value;
                a.setBrtLayout(v === "median" || v === "side" ? { ...rest, running: v } : rest);
              }}
            >
              <option value="">{t("street.brtRunningUnset")}</option>
              <option value="median">{t("street.brtRunningMedian")}</option>
              <option value="side">{t("street.brtRunningSide")}</option>
            </select>
          </label>
        )}
        {profile.mode === "brt" && (
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={props.brtLayout?.passing_lanes ?? false}
              onChange={(e) => a.setBrtLayout({ ...props.brtLayout, passing_lanes: e.target.checked })}
            />
            {t("street.brtPassingLanes")}
          </label>
        )}
      </div>

      {view.points.length >= 2 && <Reliability view={view} />}

      {props.routeNotice}

      <LinePoints
        view={view}
        selected={selected}
        color={mode.color}
        actions={a}
        stopFeatures={props.stopFeatures}
        stopBuild={props.stopBuild}
        stopAreas={props.stopAreas}
        defaultAreas={props.defaultAreas}
      />

      {!checksElsewhere && (
        <Section title={t("rail.checks")}>
          <ul className="flex flex-col gap-1.5" aria-label={t("rail.checks")}>
            {checks.map((c) => (
              <li
                key={c.text}
                className={`flex gap-2 ${c.point !== undefined || c.at ? "cursor-pointer" : ""}`}
                onClick={() => {
                  if (c.at) a.showAt(c.at);
                  else if (c.point !== undefined) a.select(c.point);
                }}
              >
                <span className={`h-fit rounded px-1 text-[10px] font-bold uppercase ${CHIP[c.sev]}`}>
                  {sevLabel(t, c.sev)}
                </span>
                <span className="text-xs">
                  {c.text}
                  {c.detail && <span className="block text-slate-600">{c.detail}</span>}
                </span>
              </li>
            ))}
          </ul>
        </Section>
      )}

      {/* What depends on the route only once the line has a route: two points or more. */}
      {routed && lists && (
        <>
          <Section title={`${t("rail.levelCrossings")} · ${view.level_crossings.length}`}>
            <p className="text-xs text-slate-600">{t("street.crossingsNote")}</p>
            {view.level_crossings.length > 0 && (
              <ul className="flex flex-col gap-1.5" aria-label={t("street.crossingsOnLine")}>
                {view.level_crossings.map((x) => (
                  <li key={x.ids.join()} className="flex flex-col">
                    <span>
                      <b>{x.street || t("rail.unnamedStreet")}</b> ·{" "}
                      {x.modes.map((m) => (RAIL_MODE[m] ? t(RAIL_MODE[m]!) : m)).join(", ")} ·{" "}
                      {x.protection === "barriers" ? t("rail.barriers") : t("rail.trafficSignals")}
                      {x.passes > 1 ? ` · ${t("street.passed", { n: x.passes })}` : ""}
                    </span>
                    <span className="text-xs text-slate-600">
                      {t("street.wait", {
                        wait: seconds(x.wait.wait_s),
                        when:
                          x.wait.peak_hour_s !== null
                            ? t("street.busiestHour", { time: clock(x.wait.peak_hour_s) })
                            : t("street.peak"),
                        offpeak: seconds(x.wait.off_peak_wait_s),
                      })}{" "}
                      ·{" "}
                      {t("street.closures", {
                        n: Math.round(x.wait.closures_per_hour),
                        s: Math.round(x.wait.mean_closure_s),
                        share: Math.round(x.wait.closed_share * 100),
                      })}{" "}
                      · {t(SOURCE[x.wait.source])}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            <p className="text-xs text-slate-600">
              {props.crossingSource
                ? t("street.railwaySource", {
                    railway: props.crossingSource,
                    closures: t("street.source.assumed"),
                  })
                : t("street.noRailway")}
              {props.crossingSource && view.level_crossings.length === 0 && view.legs.length > 0
                ? ` ${t("street.crossesNone")}`
                : ""}
            </p>
          </Section>

          <Section title={t("street.depotRuns")}>
            <p className="text-xs text-slate-600">{t("street.depotNote")}</p>
            <label className="flex items-center gap-2">
              <span className="w-20">{t("depot.line.depot")}</span>
              <select
                value={props.depotAuto ? AUTO_DEPOT : (props.depotId ?? "")}
                onChange={(e) => a.chooseDepot(e.target.value || null)}
                className="min-w-0 flex-1 rounded border border-slate-300 p-0.5"
              >
                <option value={AUTO_DEPOT}>
                  {t("depot.line.auto")}
                  {props.depotAuto && props.depotId
                    ? `: ${(props.depots ?? []).find((d) => d.id === props.depotId)?.name ?? ""}`
                    : ""}
                </option>
                <option value="">{t("depot.line.none")}</option>
                {(props.depots ?? []).map((d) => (
                  <option key={d.id} value={d.id} disabled={d.problem !== null && d.id !== props.depotId}>
                    {d.problem ? `${d.name} (${fitText(d.problem)})` : d.name}
                  </option>
                ))}
              </select>
            </label>
            {props.depotId && (props.depots ?? []).find((d) => d.id === props.depotId)?.problem && (
              <p className="text-xs text-amber-700">
                {fitText((props.depots ?? []).find((d) => d.id === props.depotId)!.problem!)}
              </p>
            )}
            {props.depotId && !(props.depots ?? []).some((d) => d.id === props.depotId) && (
              <p className="text-xs text-amber-700">{t("depot.line.gone")}</p>
            )}
            {!(props.depots ?? []).length && (
              <p className="text-xs text-slate-600">{t("depot.line.noDepots")}</p>
            )}
            {!view.depot ? null : (
              <>
                {terminals.length === 0 && (
                  <p className="text-xs text-slate-600">{t("street.addStopsDepot")}</p>
                )}
                {terminals.length > 0 &&
                  (["pull_out", "pull_in"] as const).map((kind) => {
                    const chosen = kind === "pull_out" ? outStop : inStop;
                    const tr = trip(kind, chosen);
                    return (
                      <label key={kind} className="flex items-center gap-2">
                        <span className="w-20">
                          {kind === "pull_out" ? t("street.pullOut") : t("street.pullIn")}
                        </span>
                        <select
                          value={chosen}
                          onChange={(e) =>
                            a.setDepotStops({
                              ...props.depotStops,
                              [kind === "pull_out" ? "out" : "in"]: Number(e.target.value),
                            })
                          }
                          className="min-w-0 flex-1 rounded border border-slate-300 p-0.5"
                        >
                          {terminals.map((s) => (
                            <option key={s} value={s}>
                              {name(s)}
                            </option>
                          ))}
                        </select>
                        <span className={`font-mono text-xs ${tr?.status === "error" ? "text-red-700" : ""}`}>
                          {tr?.status === "ok" ? formatLength(tr.length_m) : t("street.noPath")}
                        </span>
                      </label>
                    );
                  })}
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={props.showDepot}
                    onChange={(e) => a.setShowDepot(e.target.checked)}
                  />
                  {t("street.showDepot")}
                </label>
                {!props.depotId && (
                  <div className="flex gap-2">
                    <button
                      type="button"
                      className="rounded border border-slate-300 px-2 py-1 hover:bg-slate-100"
                      onClick={a.placeDepot}
                    >
                      {t("street.moveDepot")}
                    </button>
                    <button
                      type="button"
                      className="rounded border border-slate-300 px-2 py-1 hover:bg-slate-100"
                      onClick={a.removeDepot}
                    >
                      {t("street.removeDepot")}
                    </button>
                  </div>
                )}
              </>
            )}
            {stops.length === 0 && view.depot && null}
          </Section>
        </>
      )}

      {lists && (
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
                value={timing.doorChannels ?? props.doorChannelsDefault ?? 1}
                unit=""
                onChange={(v) => a.setTiming({ ...timing, doorChannels: Math.max(1, Math.round(v)) })}
              />
              <label className="flex items-center justify-between gap-2">
                <span>{t("street.fareCollection")}</span>
                <select
                  value={timing.fareCollection ?? defaultFareCollection(profile.mode)}
                  onChange={(e) =>
                    a.setTiming({ ...timing, fareCollection: e.target.value as FareCollection })
                  }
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
            <input
              type="checkbox"
              checked={props.showRoads}
              onChange={(e) => a.setShowRoads(e.target.checked)}
            />
            {t("street.showRoads")}
            {profile.mode === "trolleybus" ? ` ${t("street.greenWire")}` : ""}
          </label>
          {props.swept && (
            <div className="flex flex-col gap-1">
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={props.swept.show}
                  onChange={(e) => a.setShowSwept(e.target.checked)}
                />
                {t("street.swept.show")}
              </label>
              <ConsoleBusy
                label={t("street.swept.show")}
                step={props.swept.show && props.swept.busy ? t("street.swept.busy") : null}
              />
              {props.swept.show && !props.swept.busy && (
                <p className="text-xs text-slate-500" role="status">
                  {props.swept.error
                    ? t("street.swept.failed", { error: props.swept.error })
                    : props.swept.checks.length === 0
                      ? t("street.swept.none")
                      : t("street.swept.hint")}
                </p>
              )}
            </div>
          )}
          <p className="text-xs text-slate-500">{t("street.rulesNote")}</p>
        </Section>
      )}
    </div>
  );
}

/** A stop's length and kerb height as the planner set them (`SavedPoint.length_m`, `kerb_height_mm`). */
export interface StopBuild {
  length_m?: number;
  kerb_height_mm?: number;
}
