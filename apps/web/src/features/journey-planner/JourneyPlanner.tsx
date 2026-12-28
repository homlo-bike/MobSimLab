import type { Map as MapLibreMap } from "maplibre-gl";
import { ConsoleBusy } from "../../shell/JobProgress";
import { useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { tNow, useI18n } from "../../i18n/i18n";
import { loadWasmPlanner } from "./engine";
import { fetchGroundHeights, type HeightFetcher } from "./heights";
import { clock, duration } from "./format";
import type { DemandZone } from "../../kits/ZoneEditor";
import type { PluginLineInput, StreetLineInput } from "./network";
import { useJourneySearch } from "./useJourneySearch";
import { useJourneyMap } from "./useJourneyMap";
import { JourneyDayProfile } from "./JourneyDayProfile";
import { JourneyResult } from "./JourneyResult";
import { NetworkControls } from "./NetworkControls";
import { parkValuesFrom, type ParkValues } from "./projectSettings";
import type { SchematicNetwork } from "../schematic/lines";
import type { SchematicDoc } from "../schematic/common";
import type { FaresDoc } from "../fares/model";
import { fetchWalkTile, loadWalkEngine } from "../street-lines/engine";
import type { WalkEngineLoader, WalkTileFetcher } from "../walk/types";
import { loadRailEngine } from "../railways/engine";
import type { Network, RailEngineLoader } from "../railways/types";
import type { LonLat, ParkMode, PlannerLoader, Settings, TimeMode, Timetable } from "./types";
import { distanceKm } from "../../map/geo";
import { LIBRARY_SAME_NAME_M } from "../../workspace/preferences";
import { ConsoleLine } from "../../shell/messageConsole";

const NO_STREET_LINES: readonly StreetLineInput[] = [];

interface Props {
  map: MapLibreMap | null;
  /** Where the side panel renders; inline when `null`. */
  panel?: HTMLElement | null;
  /** The lines drawn in the street line tool (those with two points or more). */
  streetLines?: readonly StreetLineInput[];
  /** Each street line's timetable on the service day, by its place in `streetLines`; else its weekday timetable. */
  streetTimetables?: readonly (Timetable | null)[];
  /** The service day the journeys are on (a date within the simulation years); a weekday when absent. */
  serviceDay?: { date: string; min: string; max: string; onChange: (date: string) => void };
  /** Rail service lines published in the railway tool, if any. */
  railLines?: Timetable | null;
  /** Where the rail lines come from ("Scenario … · Run of …"), or why there are none; shown under the lines. */
  railNote?: string | null;
  /** Cable car and ferry lines from the plugin tools (ADR-0037). */
  pluginLines?: readonly PluginLineInput[];
  /** On-demand bus zones from the service zone kit. */
  demandZones?: readonly DemandZone[];
  /** Stops with the same name within this many metres are one station (Project preferences). */
  sameNameM?: number;
  /** The project's walking and change values (Project preferences → All parameters). */
  projectSettings?: Partial<Settings>;
  /** Planner loader; tests inject a fake. */
  loadPlanner?: PlannerLoader;
  /** Ground heights at points, so walks are timed on their slope; tests inject a fake. */
  fetchHeights?: HeightFetcher;
  /** The railway as drawn: rides on its lines are drawn along its tracks. */
  railway?: Network | null;
  /** Rail engine loader (the tracks' centre lines); tests inject one. */
  loadRail?: RailEngineLoader;
  /** Walk network loader, so walks follow the streets; `null` keeps the straight-line estimate. Tests inject one. */
  loadWalk?: WalkEngineLoader | null;
  /** Fetches the walkable ways of one street tile; tests inject one. */
  fetchWalkTiles?: WalkTileFetcher;
  /** The drawn stations (Schematic tab network): their step-free access, bike parking and tariff zones. */
  stationNet?: SchematicNetwork | null;
  /** The Schematic tab's settings: park and ride stations and tariff zones. */
  schematic?: SchematicDoc | null;
  /** The project's fare structure and fares (Tables tab). */
  fares?: FaresDoc | null;
  /** The project's currency and its value of one international dollar, once the cost tables ran. */
  farePrices?: { currency: string | null; perIntl: number } | null;
  /** Driving to a park and ride station and cycling to a station (Project preferences, else the library). */
  parkValues?: Record<ParkMode, ParkValues>;
}

const LIBRARY_PARK = parkValuesFrom(undefined);

const NO_PLUGIN_LINES: readonly PluginLineInput[] = [];
const NO_ZONES: readonly DemandZone[] = [];

/** Purpose: whether a point lies inside a ring (even-odd rule). */
function inRing(p: LonLat, ring: readonly LonLat[]): boolean {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]!;
    const [xj, yj] = ring[j]!;
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}

/** Purpose: "Near <stop>" for a point, from the closest stop within 1 km. */
function nearName(tt: Timetable | null, p: LonLat): string | null {
  if (!tt) return null;
  const k = Math.cos((p[1] * Math.PI) / 180);
  let best: { d: number; name: string } | null = null;
  for (const s of tt.stops) {
    const d = Math.hypot((s.stop_lon - p[0]) * k, s.stop_lat - p[1]) * 111_320;
    if (d <= 1000 && (!best || d < best.d)) best = { d, name: s.stop_name };
  }
  return best ? tNow("jp.near", { name: best.name }) : null;
}

/**
 * Purpose: the journey time benchmark (ADR-0034), laid out as design A. The planner picks A and B on the
 * map and a departure or arrival time; the panel shows the total, its split into walking, waiting, on board
 * and change time, the itinerary, journeys with fewer changes, and the journey time through the day.
 * Side effects: adds layers, two markers and a click handler to the map while mounted.
 */
export function JourneyPlanner({
  map,
  panel = null,
  streetLines = NO_STREET_LINES,
  streetTimetables,
  serviceDay,
  railLines = null,
  railNote = null,
  pluginLines = NO_PLUGIN_LINES,
  demandZones = NO_ZONES,
  sameNameM = LIBRARY_SAME_NAME_M,
  projectSettings,
  loadPlanner = loadWasmPlanner,
  fetchHeights = fetchGroundHeights,
  railway = null,
  loadRail = loadRailEngine,
  loadWalk = loadWalkEngine,
  fetchWalkTiles = fetchWalkTile,
  stationNet = null,
  schematic = null,
  fares = null,
  farePrices = null,
  parkValues = LIBRARY_PARK,
}: Props) {
  const { t } = useI18n();
  const [skipped, setSkipped] = useState<ReadonlySet<string>>(new Set());
  const [useRailLines, setUseRailLines] = useState(true);
  const [a, setA] = useState<LonLat | null>(null);
  const [b, setB] = useState<LonLat | null>(null);
  const [picking, setPicking] = useState<"a" | "b" | null>(null);
  const [mode, setMode] = useState<TimeMode>("depart_at");
  const [timeText, setTimeText] = useState("08:00");
  const [stepMin, setStepMin] = useState(10);
  const [chosen, setChosen] = useState(0);
  const [showTable, setShowTable] = useState(false);
  const [stepFree, setStepFree] = useState(false);
  const [access, setAccess] = useState<"walk" | ParkMode>("walk");

  const {
    timetable,
    drawnRail,
    short,
    heightsFailed,
    summary,
    error,
    effective,
    streetWalks,
    park,
    parkRoutes,
    parkFor,
    time,
    planned,
    plan,
    profile,
    journey,
    fare,
  } = useJourneySearch({
    streetLines,
    streetTimetables,
    railLines,
    pluginLines,
    sameNameM,
    projectSettings,
    loadPlanner,
    fetchHeights,
    loadWalk,
    fetchWalkTiles,
    stationNet,
    schematic,
    fares,
    parkValues,
    skipped,
    useRailLines,
    a,
    b,
    mode,
    timeText,
    stepMin,
    stepFree,
    access,
    chosen,
    setChosen,
  });
  const toggle = (id: string, use: boolean) =>
    setSkipped((s) => {
      const n = new Set(s);
      if (use) n.delete(id);
      else n.add(id);
      return n;
    });

  const { shownZones, done } = useJourneyMap({
    map,
    timetable,
    drawnRail,
    railway,
    loadRail,
    streetLines,
    pluginLines,
    demandZones,
    skipped,
    journey,
    walkPaths: streetWalks.walks?.paths,
    parkPaths: parkRoutes?.paths,
    a,
    b,
    setA,
    setB,
    picking,
    setPicking,
  });
  // An on-demand ride when A and B are both in a zone: the zone's average wait plus the ride for this trip.
  const onDemand = useMemo(() => {
    if (!a || !b) return null;
    const z = shownZones.find(
      (x) => inRing(a, x.ring) && inRing(b, x.ring) && (x.simulated || x.view.wait_s !== null),
    );
    if (!z) return null;
    const ride = z.view.ride_fixed_s + distanceKm(a, b) * z.view.ride_s_per_km;
    // The simulated day's average wait, when the planner ran it; else the estimate's.
    return { name: z.name, wait: z.simulated?.wait_s ?? z.view.wait_s!, ride };
  }, [a, b, shownZones]);

  const arriveBy = mode === "arrive_by";

  const networkControls = (
    <NetworkControls
      streetLines={streetLines}
      railLines={railLines}
      useRailLines={useRailLines}
      setUseRailLines={setUseRailLines}
      pluginLines={pluginLines}
      demandZones={demandZones}
      skipped={skipped}
      toggle={toggle}
      timetable={timetable}
      summary={summary}
      railNote={railNote}
    />
  );

  const body = (
    <div className="flex min-h-full flex-col text-sm text-slate-900">
      {/* Question: A, B, time. */}
      <div className="flex flex-col gap-3 border-b border-slate-200 px-5 pb-4 pt-5">
        <h2 className="text-lg font-semibold">{t("jp.title")}</h2>
        <div className="flex flex-col overflow-hidden rounded-lg border border-slate-300">
          {(["a", "b"] as const).map((k) => {
            const pos = k === "a" ? a : b;
            const label =
              picking === k
                ? t("jp.clickMap")
                : pos
                  ? (nearName(timetable, pos) ?? `${pos[1].toFixed(4)}, ${pos[0].toFixed(4)}`)
                  : t("jp.pickMap");
            return (
              <button
                key={k}
                type="button"
                aria-pressed={picking === k}
                aria-label={t("jp.pointButton", { point: k.toUpperCase(), label })}
                disabled={done}
                // Pressing a point that is already waiting for its click keeps it waiting (a second press used to
                // switch picking off, so the next map click was ignored).
                onClick={() => setPicking(k)}
                className={`flex h-11 items-center gap-2.5 px-3 text-start ${k === "a" ? "border-b border-slate-200" : ""} ${picking === k ? "bg-blue-50" : "bg-white hover:bg-slate-50"}`}
              >
                <span
                  className={`flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-full text-xs font-bold ${k === "a" ? "bg-slate-900 text-white" : "border-2 border-slate-900"}`}
                >
                  {k.toUpperCase()}
                </span>
                <span className={pos || picking === k ? "" : "text-slate-500"}>{label}</span>
              </button>
            );
          })}
        </div>
        {(a || b) && (
          <button
            type="button"
            className="self-start text-xs text-blue-700 underline"
            onClick={() => {
              setA(null);
              setB(null);
              setPicking("a");
            }}
          >
            {t("jp.clear")}
          </button>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <div role="radiogroup" aria-label={t("jp.time")} className="flex rounded-lg bg-slate-100 p-[3px]">
            {(
              [
                ["depart_at", t("jp.departAt")],
                ["arrive_by", t("jp.arriveBy")],
              ] as const
            ).map(([m, label]) => (
              <button
                key={m}
                type="button"
                role="radio"
                aria-checked={mode === m}
                onClick={() => setMode(m)}
                className={`h-8 rounded-md px-3 text-[13px] ${mode === m ? "bg-white font-semibold shadow-sm" : "text-slate-600"}`}
              >
                {label}
              </button>
            ))}
          </div>
          <label className="flex h-[38px] items-center gap-1.5 rounded-lg border border-slate-300 px-2.5">
            <span className="text-slate-600">{t("jp.time")}</span>
            <input
              type="time"
              aria-label={t("jp.timeOfDay")}
              value={timeText}
              onChange={(e) => setTimeText(e.target.value)}
              className="w-28 border-0 font-semibold outline-none"
            />
          </label>
          {serviceDay ? (
            <label className="flex h-[38px] items-center gap-1.5 rounded-lg border border-slate-300 px-2.5">
              <span className="text-slate-600">{t("simlab.day")}</span>
              <input
                type="date"
                min={serviceDay.min}
                max={serviceDay.max}
                value={serviceDay.date}
                onChange={(e) => e.target.value && serviceDay.onChange(e.target.value)}
                className="border-0 font-semibold outline-none"
              />
            </label>
          ) : (
            <span className="text-xs text-slate-600">{t("jp.weekday")}</span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={stepFree} onChange={(e) => setStepFree(e.target.checked)} />
            {t("jp.stepFree")}
          </label>
          <label className="flex items-center gap-1.5">
            <span className="text-slate-600">{t("jp.access")}</span>
            <select
              value={access}
              onChange={(e) => setAccess(e.target.value as "walk" | ParkMode)}
              className="rounded border border-slate-300 px-1 py-0.5"
            >
              <option value="walk">{t("jp.access.walk")}</option>
              <option value="bike">{t("jp.access.bike")}</option>
              <option value="car">{t("jp.access.car")}</option>
            </select>
          </label>
        </div>
        {stepFree && <p className="text-xs text-slate-600">{t("jp.stepFreeNote")}</p>}
        <ConsoleBusy
          label={t("jp.title")}
          step={access !== "walk" && a && park.state === "loading" ? t("jp.park.loading") : null}
        />
        {access !== "walk" && a && park.state !== "loading" && (
          <p className="text-xs text-slate-600" role="status" data-testid="park-status">
            {park.state === "failed"
              ? t("jp.park.failed")
              : park.state === "ready" && !parkRoutes?.park.length
                ? t(access === "car" ? "jp.park.noneCar" : "jp.park.noneBike", {
                    km: Math.round((parkFor?.maxM ?? 0) / 100) / 10,
                  })
                : null}
          </p>
        )}
      </div>

      <div className="flex flex-1 flex-col gap-3.5 px-5 py-4">
        <ConsoleLine
          kind="error"
          source={t("tab.simulator")}
          text={(error ?? planned.error) ? (error ?? planned.error) : null}
        />
        {onDemand && (
          <p className="rounded-lg bg-purple-50 px-3 py-2 text-purple-950" data-testid="on-demand">
            {t("jp.drtTrip", {
              name: onDemand.name,
              total: duration(onDemand.wait + onDemand.ride),
              wait: duration(onDemand.wait),
              ride: duration(onDemand.ride),
            })}
          </p>
        )}

        {!timetable && networkControls}

        {timetable && (!a || !b) && <p className="text-slate-600">{t("jp.pickAB")}</p>}

        {plan?.walk_only && journey && (
          <p role="status" className="text-slate-600">
            {t("jp.walkOnly", { m: effective.max_access_m ?? 1000 })}
          </p>
        )}

        {plan && !journey && (
          <p role="status" className="text-slate-600">
            {t(arriveBy ? "jp.noJourneyBefore" : "jp.noJourneyAfter", { m: effective.max_access_m ?? 1000 })}
          </p>
        )}

        {journey && (
          <JourneyResult
            journey={journey}
            plan={plan!}
            arriveBy={arriveBy}
            fare={fare}
            farePrices={farePrices}
            chosen={chosen}
            setChosen={setChosen}
            short={short}
          />
        )}

        {profile.length > 0 && (
          <JourneyDayProfile
            profile={profile}
            time={time}
            stepMin={stepMin}
            setStepMin={setStepMin}
            showTable={showTable}
            setShowTable={setShowTable}
            onSelect={(t) => setTimeText(clock(t))}
          />
        )}

        <div className="mt-auto flex flex-col gap-2 border-t border-slate-200 pt-3 text-xs">
          {timetable && (
            <details>
              <summary className="cursor-pointer text-slate-600">{t("jp.network")}</summary>
              <div className="mt-2">{networkControls}</div>
            </details>
          )}
          <p className="text-slate-600" role="status">
            {t(
              streetWalks.state === "failed"
                ? "jp.walkNote"
                : streetWalks.state === "loading"
                  ? "jp.walkStreetsLoading"
                  : "jp.walkStreets",
            )}
          </p>
          <p className="text-slate-600">{t(heightsFailed ? "jp.slopeNoHeights" : "jp.slopeNote")}</p>
        </div>
      </div>
    </div>
  );

  return panel ? createPortal(body, panel) : body;
}
