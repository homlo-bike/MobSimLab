/**
 * The value of land for the land and property purchase line of the cost tables (#333): the benefit tables'
 * property value, so no new data source is needed. A region drawn in the GIS tab with a land and building
 * value gives it; otherwise GDP per person (the region's, else the country's) × the benefit tables' fallback
 * ratio of the value of 1 m² of homes to GDP per person.
 */
import { paramValue as benefitParam, type Triple } from "../benefits/params";
import { type Region, regionAt, usable } from "../benefits/regions";
import type { LonLat } from "../../map/geo";

/**
 * Purpose: a function from a place to the value of 1 m² of land and buildings there, in the project's
 * currency (low, central, high), or null where nothing gives a value.
 * Inputs: the GIS tab's regions, the country's GDP per person in the project's currency (null: unknown),
 * project preferences. Output: the function. Pure.
 */
export function landValueAt(
  regions: readonly Region[],
  gdpPerCapita: number | null,
  prefs: Record<string, number> | undefined,
): (at: LonLat) => Triple | null {
  const ratio = benefitParam("benefit.value_per_m2_gdp_ratio", "*", prefs);
  return (at) => {
    const r = regionAt(regions as Region[], [at[0], at[1]]);
    const own = r?.values.landValuePerM2;
    if (usable(own) && own > 0) return [own, own, own];
    const gdp = usable(r?.values.gdpPerCapita) ? r!.values.gdpPerCapita! : gdpPerCapita;
    if (!(gdp !== null && gdp > 0)) return null;
    return [gdp * ratio[0], gdp * ratio[1], gdp * ratio[2]];
  };
}
