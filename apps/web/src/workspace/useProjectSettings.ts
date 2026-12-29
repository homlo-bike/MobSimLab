import { useCallback, useEffect, useMemo, useState } from "react";
import type { AreaView } from "../features/area/api";
import type { CostsDoc } from "../features/costs/CostTables";
import { pricesFrom } from "../features/costs/economy";
import { useProjectCurrency } from "../features/costs/currency";
import { DEFAULT_ECONOMY_API, useCountryEconomy } from "../features/costs/useCountryEconomy";
import { loadDepotEngine } from "../features/depots/engine";
import { pickLineDepot } from "../features/depots/fleetHomes";
import type { DepotsDoc, SavedDepot } from "../features/depots/types";
import { EMPTY_FLEET, fleetFrom, type FleetDoc } from "../features/fleet/model";
import { setOwnVehicles } from "../features/fleet/registry";
import { type ServiceDay, setProjectServiceDay } from "../features/journey-planner/network";
import { railValues, setProjectRailRules } from "../features/railways/projectRules";
import type { Network } from "../features/railways/types";
import type { useScenarios } from "../features/scenarios/useScenarios";
import type { SavedStreetLine, StreetLinesDoc } from "../features/street-lines/saved";
import type { DelayShares } from "../features/street-lines/types";
import type { StreetSetup } from "../features/street-setup/types";
import { useByValue } from "../shell/useByValue";
import { calendarFrom, serviceDayFor, weekendOf } from "./calendar";
import { climatePlace } from "./climate";
import { networkPolylines } from "./climateZones";
import { customRulesFrom } from "./customRules";
import {
  choiceValue,
  countryDrivingSide,
  delaysFrom,
  designTextsFrom,
  designValuesFrom,
  DRIVING_SIDE_PREF,
  type PreferencesDoc,
  switchChoiceFrom,
  vehiclesOffFrom,
  withCountryDrivingSide,
} from "./preferences";

const NO_DEPOTS: SavedDepot[] = [];

/**
 * Purpose: what an open project's preferences, country and fleet set for the page: its currency, country and
 * driving side, climate place, delays, design rules, service day and weekend, own vehicles, fleet and the
 * vehicles it leaves out.
 * Inputs: the project's id, whether the person may change it, its drawings (as the scenario shows them) and the
 * documents read from them, and its area as last read.
 * Output: the values the tools and tabs read, `pickDepot` for a street line's depot step, and the currency state.
 * Side effects: sets the project's service day, rail rules and own vehicles for every tool while rendering (and
 * clears them when the project closes); saves a new project's driving side once its country is known; looks up
 * the country at the drawing when the area has none.
 */
export function useProjectSettings({
  projectId,
  editable,
  drawings,
  preferences,
  railway,
  streetLines,
  setups,
  depotsDoc,
  areaView,
  projectCountry = null,
}: {
  projectId: string;
  editable: boolean;
  drawings: ReturnType<typeof useScenarios>["drawings"];
  preferences: PreferencesDoc | null;
  railway: Network | null;
  streetLines: StreetLinesDoc | null;
  setups: StreetSetup[];
  depotsDoc: DepotsDoc | null;
  areaView: AreaView | null;
  /** The country the project keeps (the first thing drawn, its area or the planner's choice), when known. */
  projectCountry?: string | null;
}) {
  // The country at the project's location, for the calendar's public holidays (Project preferences).
  const place = railway?.origin ?? streetLines?.lines[0]?.points[0]?.lonlat ?? null;
  // The project's country: the one it keeps; else the main one of its area (#140 step 3); else at the drawing. The
  // drawing is not looked up live when Calendar and years names a country, which the tools that need one read
  // first (Tables): opened from a .mslab file without its area's facts, the project waited on OpenStreetMap's
  // Overpass for nothing (MSL-1). The Calendar's country stays the holidays' country, not the location's.
  const statedCountry = useByValue((p) => calendarFrom(p).country ?? null, preferences);
  const lookUp = drawings.loaded && !projectCountry && !areaView?.countries?.main && !statedCountry;
  const drawnCountry = usePlaceCountry(lookUp ? place : null);
  const placeCountry = projectCountry ?? areaView?.countries?.main?.iso2 ?? drawnCountry;
  // The country the costs are priced in and its exchange rate, as the cost tables find them: the project's
  // currency takes that rate when it is the country's own, so one rate per US$ serves the whole project.
  const pricesCountry = statedCountry ?? placeCountry;
  const { econ } = useCountryEconomy(
    drawings.loaded ? drawings.doc<CostsDoc>("costs") : null,
    pricesCountry,
    null,
    DEFAULT_ECONOMY_API,
  );
  const local = useMemo(() => (econ ? pricesFrom(econ, preferences?.values) : null), [econ, preferences]);
  // The currency all money is shown in, and its exchange rate (Project preferences).
  const currencyState = useProjectCurrency(preferences, DEFAULT_ECONOMY_API, local);
  // A new project keeps to the driving side of its country (Project preferences → Parameters), set once the
  // country is known and before any street line or street setup is drawn, so existing street work keeps its side.
  const sideToSet =
    editable &&
    drawings.loaded &&
    !streetLines?.lines.length &&
    !setups.length &&
    choiceValue(preferences, DRIVING_SIDE_PREF) === undefined
      ? countryDrivingSide(placeCountry)
      : null;
  useEffect(() => {
    if (sideToSet) drawings.set("preferences", withCountryDrivingSide(preferences, placeCountry)!);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- set once per project, when the country's side becomes known
  }, [sideToSet, projectId]);
  // Where the project's climate is asked for (Project preferences → Climate; kept by ClimateKeeper).
  const climateAt = climatePlace(areaView?.bbox, place);
  const climateLines = useMemo(() => networkPolylines(railway, streetLines?.lines), [railway, streetLines]);
  const currency = currencyState.currency;
  const delays: DelayShares = useByValue(delaysFrom, preferences);
  const designValues: Record<string, number> = useByValue(designValuesFrom, preferences);
  const customRules = useByValue(customRulesFrom, preferences);
  // The project's weekday service day (Calendar and years): the tools' peak windows, and the first and last
  // departure of lines without their own. Set before the tools render; back to the default when the project closes.
  const weekday: ServiceDay = useByValue((p) => serviceDayFor(calendarFrom(p), "weekday"), preferences);
  // The project's weekend names the Saturday and Sunday day types in every tool (Friday and Saturday in Syria).
  const weekend = useByValue((p) => weekendOf(calendarFrom(p)), preferences);
  useMemo(() => setProjectServiceDay(weekday), [weekday]);
  useEffect(() => () => setProjectServiceDay(null), []);
  const designTexts: Record<string, string> = useByValue(designTextsFrom, preferences);
  const switchChoice = useByValue(switchChoiceFrom, preferences);
  // Every rail engine of the page builds with the project's rules, not only the editor's: set before the tools
  // render, and back to the library's when the project closes.
  useMemo(
    () => setProjectRailRules({ values: railValues(designValues, designTexts, delays), switchChoice }),
    [designValues, designTexts, delays, switchChoice],
  );
  useEffect(() => () => setProjectRailRules(null), []);
  // The project's own vehicles and its fleet (Project preferences). Own vehicles join the catalogue's for
  // every tool: set them before the tools render, and leave the catalogue alone when the project closes.
  const fleetRaw = drawings.doc<FleetDoc>("fleet");
  const fleet = useMemo(() => (fleetRaw ? fleetFrom(fleetRaw) : EMPTY_FLEET), [fleetRaw]);
  // The depot step for a street line with "Auto": every other line and the Fleet as saved.
  const pickDepot = useCallback(
    async (line: SavedStreetLine, index: number) =>
      pickLineDepot(
        { ...line, routedWith: "" } as SavedStreetLine,
        index,
        streetLines?.lines ?? [],
        depotsDoc?.depots ?? NO_DEPOTS,
        fleetRaw ? fleet : null,
        preferences?.values,
        (await loadDepotEngine()).assignFleet,
      ),
    [streetLines, depotsDoc, fleetRaw, fleet, preferences],
  );
  setOwnVehicles(fleet.vehicles);
  useEffect(() => () => setOwnVehicles([]), []);
  const offList = useByValue((p) => [...vehiclesOffFrom(p)], preferences);
  const vehiclesOff = useMemo(
    // A new set when the own vehicles change too, so the line tools' vehicle lists render again.
    () => {
      void fleet.vehicles;
      return new Set(offList) as ReadonlySet<string>;
    },
    [offList, fleet.vehicles],
  );
  return {
    currencyState,
    currency,
    placeCountry,
    climateAt,
    climateLines,
    delays,
    designValues,
    customRules,
    weekday,
    weekend,
    designTexts,
    switchChoice,
    fleetRaw,
    fleet,
    pickDepot,
    vehiclesOff,
  };
}

/**
 * Purpose: the ISO alpha-2 code of the country at a place (rounded to about a kilometre, asked once per place),
 * or null while unknown or at sea.
 */
function usePlaceCountry(place: readonly [number, number] | null): string | null {
  const [code, setCode] = useState<{ key: string; iso2: string | null } | null>(null);
  const key = place ? `${place[0].toFixed(2)},${place[1].toFixed(2)}` : null;
  useEffect(() => {
    if (!place || !key || code?.key === key) return;
    let stop = false;
    DEFAULT_ECONOMY_API.countryAt([place[0], place[1]])
      .then((c) => {
        if (!stop) setCode({ key, iso2: c.iso2 });
      })
      .catch(() => {});
    return () => {
      stop = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` stands for the place; `code` is what this effect sets
  }, [key]);
  return code && code.key === key ? code.iso2 : null;
}
