import { Injectable } from "@nestjs/common";
import { type GridIntensity, OwidClient } from "../gateway/owid.client";
import { borderCountryAt } from "../gateway/country-borders";
import { OverpassClient, OverpassError } from "../gateway/overpass.client";
import {
  type IndicatorValue,
  WorldBankClient,
  WorldBankError,
  type WbCountry,
} from "../gateway/worldbank.client";

/** World Bank indicators the cost tables use (ADR-0039). */
export const INDICATORS = {
  /** PPP conversion factor, GDP (local currency units per international $). */
  ppp: "PA.NUS.PPP",
  /** Official exchange rate (local currency units per US$, period average). */
  fx: "PA.NUS.FCRF",
  /** GDP deflator (base year varies by country); the US series scales base-year dollars to today. */
  deflator: "NY.GDP.DEFL.ZS",
} as const;

export const ECONOMY_SOURCE = {
  name: "World Bank World Development Indicators",
  note: "PPP conversion factor (PA.NUS.PPP), official exchange rate (PA.NUS.FCRF) and the US GDP deflator (NY.GDP.DEFL.ZS), latest year available.",
  licence: "CC BY 4.0",
  url: "https://data.worldbank.org/",
} as const;

/** World Bank indicators the appraisal fits to the project's country (ADR-0045). */
export const APPRAISAL_INDICATORS = {
  /** GDP per capita, PPP (constant 2021 international $): the income transfer of external costs (#300). */
  gdpPpp: "NY.GDP.PCAP.PP.KD",
  /** Mortality caused by road traffic injury per 100,000 people (WHO estimates): accidents (#313). */
  roadDeaths: "SH.STA.TRAF.P5",
  /** Households' final consumption, PPP (constant 2021 international $), and population: affordability (#313). */
  consumption: "NE.CON.PRVT.PP.KD",
  population: "SP.POP.TOTL",
  /** Income shares of the five fifths of the population, lowest first (affordability). */
  quintiles: ["SI.DST.FRST.20", "SI.DST.02ND.20", "SI.DST.03RD.20", "SI.DST.04TH.20", "SI.DST.05TH.20"],
  /** Adult mortality of men and of women (per 1,000 adults dying between 15 and 60): health benefit (#305). */
  adultMortality: ["SP.DYN.AMRT.MA", "SP.DYN.AMRT.FE"],
} as const;

/** The country the library's death rates for the health benefit come from (England, TAG A4.1). */
export const MORTALITY_REFERENCE = "GBR";

export const APPRAISAL_SOURCES = [
  {
    name: "World Bank World Development Indicators",
    note: "GDP per capita, PPP (NY.GDP.PCAP.PP.KD), road traffic deaths per 100,000 people from WHO estimates (SH.STA.TRAF.P5), households' final consumption, PPP (NE.CON.PRVT.PP.KD), population (SP.POP.TOTL) and income shares by fifth (SI.DST.*.20) and adult mortality of men and women (SP.DYN.AMRT.MA, SP.DYN.AMRT.FE), latest year available; the European Union as the aggregate EUU, and the United Kingdom as the reference for adult mortality.",
    licence: "CC BY 4.0",
    url: "https://data.worldbank.org/",
  },
  {
    name: "Our World in Data, energy dataset (Ember; Energy Institute)",
    note: "Carbon intensity of electricity generation (carbon_intensity_elec), latest year available.",
    licence: "CC BY 4.0",
    url: "https://github.com/owid/energy-data",
  },
] as const;

/** What the appraisal fits to the project's country; null where the source has no value. */
export interface AppraisalFacts {
  country: WbCountry;
  /** GDP per capita at PPP of the country and of the European Union. */
  gdpPpp: IndicatorValue | null;
  gdpPppEu: IndicatorValue | null;
  /** Road traffic deaths per 100,000 people, of the country and of the European Union. */
  roadDeaths: IndicatorValue | null;
  roadDeathsEu: IndicatorValue | null;
  /** Households' final consumption per person at PPP (constant 2021 international $). */
  consumptionPpp: IndicatorValue | null;
  /** Income shares of the five fifths of the population (percent), lowest first; null when not surveyed. */
  quintiles: { year: number; shares: number[] } | null;
  /**
   * Adult mortality (per 1,000 adults dying between 15 and 60, men and women averaged) of the country and of
   * the United Kingdom; null when either sex has no value.
   */
  adultMortality: IndicatorValue | null;
  adultMortalityUk: IndicatorValue | null;
  /** Emission intensity of the country's electricity. */
  grid: GridIntensity | null;
  sources: typeof APPRAISAL_SOURCES;
}

/** The countries come from the borders shipped with the app, and from OpenStreetMap where those have none. */
export const COUNTRY_SOURCE = {
  name: "country-coder country borders; OpenStreetMap country boundaries where they have none",
  licence: "ISC; © OpenStreetMap contributors, ODbL 1.0",
  url: "https://github.com/rapideditor/country-coder",
} as const;

/** The country a point lies in. */
export interface PlaceCountry {
  iso3: string | null;
  iso2: string | null;
  name: string | null;
}

/** What the cost tables need of a country's economy. */
export interface CountryEconomy {
  country: WbCountry;
  ppp: IndicatorValue | null;
  fx: IndicatorValue | null;
  /** US GDP deflator in the price base year and in the latest year available. */
  usDeflator: { base: IndicatorValue | null; latest: IndicatorValue | null };
  source: typeof ECONOMY_SOURCE;
}

/**
 * Purpose: Overpass QL for the country (admin level 2 area) a point lies in, with its ISO codes and name.
 */
export function countryQuery(lon: number, lat: number): string {
  const f = (x: number) => x.toFixed(6);
  return `[out:json][timeout:25];is_in(${f(lat)},${f(lon)})->.a;area.a["admin_level"="2"]["boundary"="administrative"];out tags;`;
}

/** Purpose: the country in an Overpass `is_in` answer, or null codes when the point is in none (open sea). */
export function parseCountry(body: string): PlaceCountry {
  let doc: { elements?: Array<{ tags?: Record<string, string> }> };
  try {
    doc = JSON.parse(body) as typeof doc;
  } catch {
    throw new OverpassError("Overpass answered something other than JSON", 502);
  }
  // Overpass answers 200 with a remark when a query ran out of time or memory: no country does not mean sea.
  const remark = (doc as { remark?: unknown }).remark;
  if (typeof remark === "string" && /error/i.test(remark))
    throw new OverpassError(`Overpass: ${remark}`, 502);
  for (const e of doc.elements ?? []) {
    const t = e.tags ?? {};
    const iso3 = t["ISO3166-1:alpha3"] ?? null;
    const iso2 = t["ISO3166-1:alpha2"] ?? t["ISO3166-1"] ?? null;
    if (iso3 || iso2) return { iso3, iso2, name: t["name:en"] ?? t.name ?? null };
  }
  return { iso3: null, iso2: null, name: null };
}

/**
 * Purpose: whether a kept country answer names a country. An answer without one (open sea, or an Overpass
 * server whose boundaries were not ready) is not kept, so a point is never stuck in no country.
 */
export function namesCountry(body: string): boolean {
  try {
    const p = JSON.parse(body) as Partial<PlaceCountry>;
    return !!(p.iso2 || p.iso3);
  } catch {
    return false;
  }
}

@Injectable()
export class EconomyService {
  constructor(
    private readonly worldBank: WorldBankClient,
    private readonly overpass: OverpassClient,
    private readonly owid: OwidClient,
  ) {}

  /**
   * Purpose: the country a point lies in, from the borders shipped with the app, so a project works offline;
   * from the OpenStreetMap boundaries through Overpass only where those place the point in no country.
   */
  async countryAt(lon: number, lat: number): Promise<PlaceCountry> {
    const here = await borderCountryAt(lon, lat);
    if (here) return here;
    return parseCountry(await this.overpass.run(countryQuery(lon, lat)));
  }

  /** Purpose: the World Bank's countries, for the planner to choose another one. */
  countries(): Promise<WbCountry[]> {
    return this.worldBank.countries();
  }

  /**
   * Purpose: a country's PPP conversion factor and exchange rate, latest year, and the US GDP deflator in
   * the price base year and the latest year.
   * Inputs: ISO 3166-1 alpha-2 or alpha-3 code; price base year of the unit costs.
   */
  async economy(code: string, baseYear: number): Promise<CountryEconomy> {
    const all = await this.worldBank.countries();
    const c = code.toUpperCase();
    const country = all.find((x) => x.iso3 === c || x.iso2 === c);
    if (!country) throw new WorldBankError("The World Bank has no data for this country", 404);
    const thisYear = new Date().getUTCFullYear();
    const [ppp, fx, deflator] = await Promise.all([
      this.worldBank.latest(country.iso3, INDICATORS.ppp),
      this.worldBank.latest(country.iso3, INDICATORS.fx),
      this.worldBank.range("USA", INDICATORS.deflator, baseYear, thisYear),
    ]);
    return {
      country,
      ppp,
      // The United States has no official exchange rate in WDI: 1 US$ per US$.
      fx: fx ?? (country.iso3 === "USA" ? { year: ppp?.year ?? thisYear, value: 1 } : null),
      usDeflator: {
        base: deflator.find((d) => d.year === baseYear) ?? null,
        latest: deflator[deflator.length - 1] ?? null,
      },
      source: ECONOMY_SOURCE,
    };
  }

  /**
   * Purpose: what the appraisal fits to a country (ADR-0045): GDP per capita at PPP and road deaths per
   * 100,000 people, each with the European Union's for the transfer of European values; households'
   * consumption per person and the income shares by fifth for affordability; and the emission intensity of
   * the country's electricity. A source that has no value, or does not answer, leaves its field null, so the
   * appraisal falls back to the library's values.
   * Inputs: ISO 3166-1 alpha-2 or alpha-3 code.
   */
  async appraisalFacts(code: string): Promise<AppraisalFacts> {
    const all = await this.worldBank.countries();
    const c = code.toUpperCase();
    const country = all.find((x) => x.iso3 === c || x.iso2 === c);
    if (!country) throw new WorldBankError("The World Bank has no data for this country", 404);
    const I = APPRAISAL_INDICATORS;
    // One missing series does not stop the others: the appraisal then uses the library's value.
    const soft = <T>(p: Promise<T>): Promise<T | null> => p.catch(() => null);
    const iso = country.iso3;
    const [gdpPpp, gdpPppEu, roadDeaths, roadDeathsEu, consumption, grid, ...fifths] = await Promise.all([
      soft(this.worldBank.latest(iso, I.gdpPpp)),
      soft(this.worldBank.latest("EUU", I.gdpPpp)),
      soft(this.worldBank.latest(iso, I.roadDeaths)),
      soft(this.worldBank.latest("EUU", I.roadDeaths)),
      soft(this.worldBank.latest(iso, I.consumption)),
      soft(this.owid.grid(iso)),
      ...I.quintiles.map((q) => soft(this.worldBank.latest(iso, q))),
    ]);
    // Per person: the population of the same year as the consumption.
    const people = consumption
      ? await soft(this.worldBank.range(iso, I.population, consumption.year, consumption.year))
      : null;
    const pop = people?.[0]?.value ?? 0;
    // Men and women averaged, the older of their two years.
    const adults = async (code: string): Promise<IndicatorValue | null> => {
      const [m, f] = await Promise.all(I.adultMortality.map((k) => soft(this.worldBank.latest(code, k))));
      return m && f ? { year: Math.min(m.year, f.year), value: (m.value + f.value) / 2 } : null;
    };
    const [adultMortality, adultMortalityUk] = await Promise.all([adults(iso), adults(MORTALITY_REFERENCE)]);
    const surveyed = fifths.every((f) => f !== null) ? (fifths as IndicatorValue[]) : null;
    return {
      country,
      gdpPpp,
      gdpPppEu,
      roadDeaths,
      roadDeathsEu,
      consumptionPpp:
        consumption && pop > 0 ? { year: consumption.year, value: consumption.value / pop } : null,
      // The five shares must come from one survey year.
      quintiles:
        surveyed && surveyed.every((f) => f.year === surveyed[0]!.year)
          ? { year: surveyed[0]!.year, shares: surveyed.map((f) => f.value) }
          : null,
      adultMortality,
      adultMortalityUk,
      grid,
      sources: APPRAISAL_SOURCES,
    };
  }
}
