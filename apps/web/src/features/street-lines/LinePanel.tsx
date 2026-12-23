import { ScenarioField } from "../scenarios/ScenarioField";
import { streetCheckFix } from "./streetFixes";
import { useEngineText } from "../../i18n/engine";
import { useState } from "react";
import { shownDay, streetWeekday } from "../timetables/dayTypes";
import type { DayTypeId } from "../../workspace/calendar";
import { useI18n } from "../../i18n/i18n";
import { Notes } from "../railways/panelControls";
import { formatLength } from "./geojson";
import { offeredModes, usePlannedModes } from "../../projects/plannedModes";
import { MODE_ORDER, MODES, type Timing } from "./modes";
import { vehicleById, vehiclesFor } from "./service";
import { VehicleSideView } from "../fleet/VehicleSideView";
import { usedVehicles } from "../../workspace/preferences";
import { useVehiclesOff } from "../../workspace/projectVehicles";
import { usePublishChecks } from "../../shell/checks";
import type { BrtLayout } from "./saved";
import { lineChecks, type Check, type Severity } from "./summary";
import type { LineView, LonLat, Mode, PointKind, StopDesign, VehicleProfile } from "./types";
import type { FitProblem } from "../depots/model";
import { LineDepotRuns } from "./LineDepotRuns";
import { LinePoints } from "./LinePoints";
import { LineChecks, LineCrossings } from "./LineRouteChecks";
import { LineService } from "./LineService";
import { NumberField, Reliability } from "./panelParts";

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

  // Only the street modes the project plans to use (Project preferences), and the line's own.
  const modeChoices = offeredModes(MODE_ORDER, (m) => m, planned, profile.mode);

  return (
    <div className="flex flex-col gap-3 p-4 text-sm">
      {props.lineList}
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

      {!checksElsewhere && <LineChecks checks={checks} actions={a} />}

      {/* What depends on the route only once the line has a route: two points or more. */}
      {routed && lists && (
        <>
          <LineCrossings view={view} crossingSource={props.crossingSource} />

          <LineDepotRuns
            view={view}
            depotStops={props.depotStops}
            showDepot={props.showDepot}
            depotId={props.depotId}
            depotAuto={props.depotAuto}
            depots={props.depots}
            vehicleLengthM={props.vehicleLengthM}
            actions={a}
          />
        </>
      )}

      {lists && (
        <LineService
          view={view}
          profile={profile}
          timing={timing}
          day={day}
          setDay={setDay}
          weekday={weekday}
          shown={shown}
          showRoads={props.showRoads}
          swept={props.swept}
          doorChannelsDefault={props.doorChannelsDefault}
          actions={a}
        />
      )}
    </div>
  );
}

/** A stop's length and kerb height as the planner set them (`SavedPoint.length_m`, `kerb_height_mm`). */
export interface StopBuild {
  length_m?: number;
  kerb_height_mm?: number;
}
