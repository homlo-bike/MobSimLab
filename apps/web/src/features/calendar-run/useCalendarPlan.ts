import { useEffect, useMemo, useState } from "react";
import { type DrawnNetwork, buildDrawnNetwork, drawnProblem } from "../capacity/drawn";
import { fetchStreetTile } from "../street-lines/engine";
import { tNow } from "../../i18n/i18n";
import type { StreetTileFetcher } from "../railways/streetsUnder";
import type { SavedStreetLine } from "../street-lines/saved";
import { weekdayServiceHours } from "../costs/model";
import { dayShares } from "../timetables/feed";
import { publishOptionsFrom, useRailPublications } from "../timetables/railPublish";
import { loadWasmEnergy } from "../energy/engine";
import { useEngineValue } from "../../shell/useEngineValue";
import { energyInputs } from "../energy/EnergySection";
import { energyInTables } from "../energy/params";
import type { EnergyEngine, EnergyEngineLoader } from "../energy/types";
import { lineFacts } from "../tables/lineFacts";
import { activePlugins } from "../../plugins/registry";
import type { ServerNetwork } from "../capacity/server";
import type { CapacityParams } from "../capacity/types";
import type { IssueView, Network, PublishOptions, RailEngineLoader } from "../railways/types";
import { calendarFrom, simulationYearsFrom } from "../../workspace/calendar";
import { climateFrom } from "../../workspace/climate";
import { networkPolylines, weightedClimates } from "../../workspace/climateZones";
import { projectRunSettings } from "../capacity/projectSettings";
import type { PreferencesDoc } from "../../workspace/preferences";
import {
  buildPlan,
  type CalendarPlan,
  dayFigures,
  periodsFor,
  type RunMode,
  type TableFigures,
  weatherPeriods,
} from "./model";
import {
  hvacFullKwhFromService,
  hvacFullKwhPerDay,
  libValue,
  switchKwhPerFrostDay,
  weatherPlan,
  weatherSettings,
} from "./weather";

/** No street lines (one array, so memos that depend on it keep). */
const NO_STREET_LINES: readonly SavedStreetLine[] = [];

/** Purpose: the number of switches in the railway editor's topology export (0 when it cannot be read). */
function switchesIn(topology: string): number {
  try {
    const doc = JSON.parse(topology) as { switches?: unknown[] };
    return Array.isArray(doc.switches) ? doc.switches.length : 0;
  } catch {
    return 0;
  }
}

/** What a calendar run or a simulation sends: the rail network, the plan and the rail settings. */
export interface CalendarInput {
  network: ServerNetwork | null;
  plan: CalendarPlan;
  params: Partial<CapacityParams>;
  /** The drawn lines the timetable planner cannot run, with why; and where streets did not load, so level crossings are missing. */
  cannotRun: string[];
  /** The railway editor's topology export, for where a train is on the map; null without rail. */
  topology: string | null;
  /** The drawn railway was built, and had no errors (it is not built without a service line ready). */
  railBuilt: boolean;
}

/**
 * Purpose: what a calendar run works from (ADR-0020): the day figures of each day type from the Tables tab (or
 * the energy from the weekday timetables when Tables has not worked it out), the periods with the weather, and
 * how to build the run's network and plan.
 * Inputs: the drawn railway, street lines, project preferences, Tables figures and currency, and which dates.
 * Outputs: the periods, the day figures, whether a climate is set, and `prepare`, which builds the drawn
 * network and the plan (`{ errors }` when the drawn railway has errors: those errors, to show them).
 */
export function useCalendarPlan({
  railway,
  preferences,
  tables,
  currency,
  streetLines = NO_STREET_LINES,
  today,
  mode,
  date,
  from,
  to,
  loadRail,
  loadEnergy = loadWasmEnergy,
}: {
  railway: Network | null;
  preferences: PreferencesDoc | null;
  tables: TableFigures;
  currency: string | null;
  streetLines?: readonly SavedStreetLine[];
  today: Date;
  mode: RunMode;
  date: string;
  from: string;
  to: string;
  loadRail?: RailEngineLoader;
  loadEnergy?: EnergyEngineLoader;
}) {
  const prefs = preferences?.values;
  const cal = calendarFrom(preferences);
  // The climate a run weighs: the one climate, or each zone of a large area by its share of the lines.
  const climates = useMemo(
    () => weightedClimates(climateFrom(preferences), networkPolylines(railway, streetLines)),
    [preferences, railway, streetLines],
  );
  const months = climates?.[0]?.months ?? null;
  const weather = useMemo(() => weatherSettings(preferences), [preferences]);

  // How much each line runs on each day type (its own Saturday, Sunday and holiday times), for the day figures.
  const calKey = JSON.stringify(cal);
  const optionsKey = JSON.stringify(publishOptionsFrom(prefs));
  const publishOptions = useMemo(() => JSON.parse(optionsKey) as PublishOptions, [optionsKey]);
  const { publications, view } = useRailPublications(railway, cal, publishOptions, prefs, loadRail);
  const shares = useMemo(
    () => dayShares(railway, streetLines, cal, publications),
    // The calendar is compared by its content.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `calKey` stands for the calendar, compared by its content
    [railway, streetLines, calKey, publications],
  );
  // The energy a year from the weekday timetables when the Tables tab has not worked it out, so the Energy
  // column is filled without opening Tables (it showed "–" in every year of the Damascus multi-year run).
  const ownEnergyWanted = tables.energy === null && energyInTables(activePlugins());
  const [energyEngine, setEnergyEngine] = useState<EnergyEngine | null>(null);
  useEffect(() => {
    if (!ownEnergyWanted || energyEngine) return;
    let live = true;
    loadEnergy().then(
      (e) => live && setEnergyEngine(e),
      // Without the engine the column stays "–" and the panel points to the Tables tab.
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [ownEnergyWanted, energyEngine, loadEnergy]);
  const ownEnergy = useEngineValue(
    () => {
      if (!ownEnergyWanted || !energyEngine) return null;
      // Rail lines need the built design (station positions) and their weekday timetables.
      if (railway?.lines?.length && (!view || !publications.weekday)) return null;
      const facts = lineFacts({
        railway,
        view,
        reports: Object.fromEntries((publications.weekday?.lines ?? []).map((r) => [r.id, r])),
        streetLines: [...streetLines],
        prefs,
      }).filter((f) => f.kmPerYear > 0);
      if (!facts.length) return null;
      const energy = energyEngine.estimate(energyInputs(facts, prefs));
      return energy instanceof Promise
        ? energy.then((e) => ({ energy: e, energyLines: facts }))
        : { energy, energyLines: facts };
    },
    [ownEnergyWanted, energyEngine, railway, view, publications, streetLines, prefs],
    // Without the estimate the column stays "–".
    () => undefined,
  );
  const withEnergy = useMemo(() => (ownEnergy ? { ...tables, ...ownEnergy } : tables), [tables, ownEnergy]);
  const figures = useMemo(() => dayFigures(withEnergy, prefs, shares), [withEnergy, prefs, shares]);
  // Heating and air conditioning from the Tables tab's estimate, or else from the weekday timetables, so it is
  // counted even when Tables has not been opened (it came out as 0 MWh in the Damascus multi-year run).
  const weekdayReports = publications.weekday?.lines;
  const hvacFull = useMemo(
    () =>
      hvacFullKwhPerDay(tables.estimate, prefs) ??
      hvacFullKwhFromService(weekdayServiceHours(railway, weekdayReports ?? [], streetLines, prefs), prefs),
    [tables, prefs, railway, weekdayReports, streetLines],
  );
  // The periods, split by the weather when the project has a climate; `switches` gives the switch heating.
  const periodsWith = (switches: number) => {
    const span = { years: simulationYearsFrom(preferences, today), date, from, to };
    const c = calendarFrom(preferences);
    return months
      ? weatherPeriods(mode, c, span, {
          months,
          climates: climates ?? undefined,
          settings: weather,
          hvacFullKwhPerDay: hvacFull,
          switchKwhPerFrostDay: switchKwhPerFrostDay(switches, weather),
        })
      : periodsFor(mode, c, span);
  };
  const periods = useMemo(
    () => periodsWith(0),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `periodsWith` reads only the values listed
    [mode, preferences, today, date, from, to, months, climates, weather, hvacFull],
  );
  const rail = drawnProblem(railway);

  const prepare = async (
    buildDrawn: typeof buildDrawnNetwork = buildDrawnNetwork,
    onBuilding?: () => void,
    fetchStreets: StreetTileFetcher = (x, y) => fetchStreetTile(x, y),
  ): Promise<CalendarInput | { errors: IssueView[] }> => {
    let network: ServerNetwork | null = null;
    let topology: string | null = null;
    let dayLines: DrawnNetwork["dayLines"];
    let switches = 0;
    let cannotRun: string[] = [];
    if (rail === null) {
      onBuilding?.();
      // With the streets under the railway, so the trains close the streets at its level crossings, as on the server.
      const streetsNote: string[] = [];
      let errors: IssueView[] = [];
      const built = await buildDrawn(
        railway,
        undefined,
        undefined,
        prefs,
        cal,
        {
          fetch: fetchStreets,
          failed: (why) => streetsNote.push(`${why} ${tNow("rail.crossingsWhereLoaded")}`),
        },
        (e) => (errors = e),
      );
      if (built === "errors") return { errors };
      if (typeof built !== "string") {
        cannotRun = [...built.cannotRun, ...streetsNote];
        switches = switchesIn(built.topology);
        topology = built.topology;
        network = {
          kind: "files",
          topology: built.topology,
          topologyName: "railway.json",
          lines: built.lines,
          linesName: "service-lines.json",
        };
        dayLines = built.dayLines;
      }
    }
    // The stability test's delays as the project sets them, which a cold day without switch heating adds to.
    const base = {
      delayed_share: libValue("stability.delayed_share", "*", prefs),
      primary_delay_mean_s: libValue("stability.primary_delay_mean_s", "*", prefs),
      primary_delay_max_s: libValue("stability.primary_delay_max_s", "*", prefs),
    };
    const plan = buildPlan(
      mode,
      cal,
      periodsWith(switches),
      figures,
      currency,
      months ? weatherPlan(weather, base) : undefined,
      dayLines,
    );
    return {
      network,
      plan,
      params: { ...projectRunSettings(prefs), ...base },
      cannotRun,
      topology,
      railBuilt: network !== null,
    };
  };

  return { periods, figures, months, rail, prepare };
}
