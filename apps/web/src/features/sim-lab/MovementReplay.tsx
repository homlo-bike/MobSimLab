/** The replay of the rail movement saved with a simulation, on a day and at a time of the simulation years. */
import { useCallback, useContext, useId, useMemo, useRef, useState } from "react";
import type { Map as MapLibreMap } from "maplibre-gl";
import { useI18n } from "../../i18n/i18n";
import { type EngineMsg, useEngineText } from "../../i18n/engine";
import { ReplayChecks } from "../capacity/ReplayChecks";
import { useSetSimulationFindings } from "../capacity/simulationFindings";
import {
  makeReplayOnServer,
  NoReplayServer,
  type ReplayMaker,
  streetHeights,
} from "../capacity/replayClient";
import type { ReplayProblem } from "../capacity/replayFixes";
import { pickStreetParams } from "../capacity/loadPlans";
import { projectRunSettings } from "../capacity/projectSettings";
import { circuit, STREET_RUN_DEFAULTS, type StreetRunParams } from "../capacity/streetRun";
import { lineVehicleCount, type Parking } from "../capacity/systemReplay";
import type { buildDrawnNetwork } from "../capacity/drawn";
import type { RailReplay } from "../capacity/types";
import { ownVehicles } from "../fleet/registry";
import { fetchTerrainHeights, type HeightsFetcher } from "../railways/terrainTiles";
import type { Network } from "../railways/types";
import { ReplayPlayer } from "../road-sim/ReplayPlayer";
import { ReplayRiders } from "../road-sim/replayRiders";
import type { Replay } from "../road-sim/types";
import { type SavedStreetLine, streetLineColor } from "../street-lines/saved";
import { clock } from "../journey-planner/format";
import {
  calendarFrom,
  dayTypeOf,
  holidaysFor,
  serviceDayFor,
  simulationYearsFrom,
} from "../../workspace/calendar";
import {
  paramNumber,
  type PreferencesDoc,
  sameNameStationM,
  vehicleVisualsFrom,
} from "../../workspace/preferences";
import type { SimulationDetail, SimulationsApi } from "./api";
import { forDayType } from "./replayRidersSource";

const H = 3600;

/** Purpose: the depot slot of each street line vehicle the replay needs, as the replay engine takes them. */
async function slotsOf(
  streets: readonly { line: SavedStreetLine; index: number }[],
  p: StreetRunParams,
  parking: (() => Promise<((line: number, vehicle: number) => Parking | null) | undefined>) | undefined,
): Promise<[number, number, Parking][]> {
  const at = await parking?.();
  const slots: [number, number, Parking][] = [];
  if (at)
    for (const { line, index } of streets)
      for (let v = 0; v < lineVehicleCount(line, p); v++) {
        const slot = at(index, v);
        if (slot) slots.push([index, v, slot]);
      }
  return slots;
}

/**
 * Purpose: the replay of the rail movement saved with a simulation, at a time of a day of the simulation years:
 * a day shows the movement of its day type, with the street lines as timetabled.
 */
/**
 * Purpose: the track layout a simulation's replay draws its trains on. The layout saved with the run is the
 * railway the trains moved on and needs no build; a run without one (or a server that cannot send it) builds the
 * drawing in the page as before. Null when the drawing has no railway to build.
 */
export async function replayLayout(
  api: Pick<SimulationsApi, "topology">,
  id: string,
  build: () => ReturnType<typeof buildDrawnNetwork>,
): Promise<string | null> {
  const saved = await api.topology(id).catch(() => null);
  if (saved !== null) return saved;
  const built = await build();
  return typeof built === "string" ? null : built.topology;
}

export function MovementReplay({
  sim,
  api,
  map,
  railway,
  preferences,
  streetLines,
  buildDrawn,
  today,
  makeReplay = makeReplayOnServer,
  fetchHeights = fetchTerrainHeights,
  parking,
}: {
  sim: SimulationDetail;
  api: SimulationsApi;
  map: MapLibreMap | null;
  railway: Network | null;
  preferences: PreferencesDoc | null;
  streetLines: readonly SavedStreetLine[];
  buildDrawn: typeof buildDrawnNetwork;
  today: Date;
  /** Makes the replay on the server's replay engine; tests inject a stand-in. */
  makeReplay?: ReplayMaker;
  fetchHeights?: HeightsFetcher;
  /** Where each street line vehicle parks in its depot, when the project has laid out depots. */
  parking?: () => Promise<((line: number, vehicle: number) => Parking | null) | undefined>;
}) {
  const { t } = useI18n();
  const tx = useEngineText();
  const id = useId();
  const cal = calendarFrom(preferences);
  const years = simulationYearsFrom(preferences, today);
  const test = sim.simulation.scope.kind === "period";
  const [day, setDay] = useState(`${years.first}-01-15`);
  const [time, setTime] = useState(() =>
    clock(sim.simulation.scope.kind === "period" ? sim.simulation.scope.from_s : 8 * H),
  );
  const parts = sim.result?.parts ?? [];
  // The day type of the chosen day, and the movement saved for it (a day type that never runs has none).
  const dayType = useMemo(() => {
    if (test) return "test";
    const year = Number(day.slice(0, 4));
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isFinite(year)) return null;
    return dayTypeOf(day, cal, holidaysFor(cal, year));
  }, [test, day, cal]);
  const part = dayType && parts.includes(`movement-${dayType}`) ? `movement-${dayType}` : null;
  // The replay's riders are the day type's share of a weekday's.
  const allRiders = useContext(ReplayRiders);
  const dayRiders = useMemo(
    () => forDayType(allRiders, dayType, preferences),
    [allRiders, dayType, preferences],
  );
  const [hh, mm] = time.split(":").map(Number);
  const at = Number.isFinite(hh) && Number.isFinite(mm) ? hh! * H + mm! * 60 : undefined;
  const visuals = useMemo(
    () => vehicleVisualsFrom({ values: {}, visuals: preferences?.visuals }),
    [preferences],
  );
  // What the server's checks found in the replay shown (replayFixes.ts), and why the trains stop early, if they do.
  const [problems, setProblems] = useState<ReplayProblem[]>([]);
  const [stopped, setStopped] = useState<{ text: string; msg?: EngineMsg | null } | null>(null);
  // The same findings for the plan: the lines and timetables they come from show them too.
  const setFindings = useSetSimulationFindings();
  const loadNow = async (): Promise<Replay | null> => {
    if (!part) return null;
    const [rail, topology] = await Promise.all([
      api.part<RailReplay>(sim.id, part),
      replayLayout(api, sim.id, () => buildDrawn(railway, undefined, undefined, preferences?.values, cal)),
    ]);
    const colors = Object.fromEntries((railway?.lines ?? []).map((l) => [l.id, l.color]));
    const w =
      sim.simulation.scope.kind === "period"
        ? sim.simulation.scope
        : (() => {
            const d = serviceDayFor(cal, dayType as Exclude<typeof dayType, "test" | null>);
            return { from_s: d.firstS, to_s: d.lastS };
          })();
    const prefs = preferences?.values;
    const streets = streetLines
      .map((line, index) => ({ line, index }))
      .filter(({ line }) => circuit(line) !== null);
    const streetParams = { ...STREET_RUN_DEFAULTS, ...pickStreetParams(projectRunSettings(prefs)), ...w };
    let out;
    try {
      out = await makeReplay({
        rail: topology === null ? null : { topology, colors, replay: rail },
        streetParams,
        streets: streets.map(({ line, index }) => ({ line, index, color: streetLineColor(line) })),
        stopSettings: {
          loading_areas: paramNumber("street.stop_loading_areas", prefs),
          same_name_m: sameNameStationM(prefs),
        },
        parking: await slotsOf(streets, streetParams, parking),
        heights: await streetHeights(streets, fetchHeights),
        planned: true,
        ownVehicles: ownVehicles(),
      });
    } catch (e) {
      throw e instanceof NoReplayServer ? new Error(t("capacity.replay.noServer")) : e;
    }
    setProblems(out.problems);
    setFindings(out.problems);
    setStopped(out.stopped);
    return out.replay;
  };
  // One loader per part shown: a new function on every render made the player load the replay again each time
  // the page drew anew (O30). The player is made again for another part or time (its key).
  const latest = useRef(loadNow);
  latest.current = loadNow;
  // eslint-disable-next-line react-hooks/exhaustive-deps -- a new part loads anew; the rest is read when it loads
  const load = useCallback(() => latest.current(), [part]);
  return (
    <section aria-labelledby={`${id}-replay`} className="space-y-2">
      <h3 id={`${id}-replay`} className="caps">
        {t("simlab.replay")}
      </h3>
      <div className="grid grid-cols-2 gap-2">
        {!test && (
          <div>
            <label htmlFor={`${id}-day`} className="mb-1 block text-sm font-semibold">
              {t("simlab.day")}
            </label>
            <div className="field">
              <input
                id={`${id}-day`}
                type="date"
                value={day}
                min={`${years.first}-01-01`}
                max={`${years.last}-12-31`}
                onChange={(e) => setDay(e.target.value)}
              />
            </div>
          </div>
        )}
        <div>
          <label htmlFor={`${id}-time`} className="mb-1 block text-sm font-semibold">
            {t("simlab.time")}
          </label>
          <div className="field">
            <input id={`${id}-time`} type="time" value={time} onChange={(e) => setTime(e.target.value)} />
          </div>
        </div>
      </div>
      <ReplayChecks problems={part ? problems : []} map={map} />
      {part && (
        <ReplayRiders.Provider value={dayRiders}>
          <ReplayPlayer key={`${part}-${at ?? ""}`} load={load} map={map} visuals={visuals} startAt={at}>
            {stopped && (
              <p className="text-xs text-amber-900">{t("capacity.replay.stopped", { why: tx(stopped) })}</p>
            )}
          </ReplayPlayer>
        </ReplayRiders.Provider>
      )}
    </section>
  );
}
