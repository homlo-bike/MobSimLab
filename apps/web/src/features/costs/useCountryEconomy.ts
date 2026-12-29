import { useEffect, useState } from "react";
import { engineErrorText } from "../../i18n/engine";
import type { CostsDoc } from "./CostTables";
import { type CountryEconomy, type EconomyApi, economyApi, type WbCountry } from "./economy";
import { libraryValue } from "./params";

/** The economy API both the cost tables and Project preferences use, so they share its answers. */
export const DEFAULT_ECONOMY_API = economyApi();

const BASE_YEAR = libraryValue("cost.price_base_year", "*")[1];

/** The country the costs are priced in, its World Bank figures and the countries to choose from. */
export interface CountryEconomyState {
  /** The country code the prices follow (ISO alpha-3 or alpha-2), or null while none is known. */
  code: string | null;
  econ: CountryEconomy | null;
  /** Why the World Bank's figures did not load, or null. */
  error: string | null;
  countries: WbCountry[];
}

/**
 * Purpose: the country the costs are priced in and its World Bank figures: the country chosen for the prices,
 * else the project's country, else the country at `place`.
 * Inputs: the cost tables' settings, the project's country (absent or null: unknown), the place to look the
 * country up at when neither is known, and the economy API.
 * Side effects: asks the API for the country at the place, its figures and the list of countries.
 */
export function useCountryEconomy(
  costs: CostsDoc | null | undefined,
  country: string | null | undefined,
  place: readonly [number, number] | null,
  api: EconomyApi = DEFAULT_ECONOMY_API,
): CountryEconomyState {
  const [placeCode, setPlaceCode] = useState<string | null>(null);
  const [econ, setEcon] = useState<CountryEconomy | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [countries, setCountries] = useState<WbCountry[]>([]);
  const lookUp = !costs?.country && !country ? place : null;
  const placeKey = lookUp ? `${lookUp[0].toFixed(2)},${lookUp[1].toFixed(2)}` : null;
  useEffect(() => {
    if (!lookUp) return;
    let live = true;
    api
      .countryAt([lookUp[0], lookUp[1]])
      .then((c) => live && setPlaceCode(c.iso3 ?? c.iso2))
      .catch((e: unknown) => live && setError(engineErrorText(e)));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `placeKey` stands for the place, rounded so small moves do not ask again
  }, [placeKey, api]);
  const code = costs?.country ?? country ?? placeCode;
  useEffect(() => {
    if (!code) return;
    let live = true;
    setError(null);
    api
      .indicators(code, BASE_YEAR)
      .then((e) => live && setEcon(e?.country && e.usDeflator ? e : null))
      .catch((e: unknown) => {
        if (!live) return;
        setEcon(null);
        setError(engineErrorText(e));
      });
    return () => {
      live = false;
    };
  }, [code, api]);
  useEffect(() => {
    let live = true;
    api
      .countries()
      .then((c) => live && setCountries(Array.isArray(c) ? c : []))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [api]);
  return { code, econ, error, countries };
}
