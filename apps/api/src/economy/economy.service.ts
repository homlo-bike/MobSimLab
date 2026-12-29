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
  /** GDP in current local currency units: with `gdpUsd`, the World Bank's own conversion of the national accounts. */
  gdpLcu: "NY.GDP.MKTP.CN",
  /** GDP in current US$. */
  gdpUsd: "NY.GDP.MKTP.CD",
} as const;

/** Years looked back over for a year that has both the PPP factor and the exchange rate. */
const PRICE_YEARS = 25;

/**
 * Most the official exchange rate may differ from the World Bank's own conversion of the country's GDP (`gdpLcu`
 * over `gdpUsd`, same year) before it is taken as not matching the PPP factor. Across the World Bank's countries
 * the two agree within 25 % except where the exchange rate is in another currency unit (Syria's pound before the
 * 2026 redenomination, Bulgaria's lev beside euro national accounts, Venezuela's bolivar) or national accounts in
 * US dollars (Liberia, Somalia), or the official rate is not the one the economy trades at (Iran, Burundi).
 */
const FX_TOLERANCE = 1.25;

export const ECONOMY_SOURCE = {
  name: "World Bank World Development Indicators",
  note: "PPP conversion factor (PA.NUS.PPP) and official exchange rate (PA.NUS.FCRF) of the latest year that has both, checked against GDP in local currency and in US$ (NY.GDP.MKTP.CN, NY.GDP.MKTP.CD) so both are in the same currency unit, and the US GDP deflator (NY.GDP.DEFL.ZS), latest year available.",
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
  /**
   * Set when `ppp` or `fx` is not the World Bank's series as published, so both are in the same currency unit:
   * what was changed and why (`consistentPrices`).
   */
  adjusted?: string;
  /**
   * True when `ppp` and `fx` were made consistent (`consistentPrices`). Figures a project kept before that are
   * read again (`economyChecked`): they could be in two currency units (SYR-B7).
   */
  consistent?: true;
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

/**
 * Purpose: whether kept country figures (JSON of `CountryEconomy`) were made consistent, so they may be used as
 * kept; figures kept before SYR-B7 was fixed are read again.
 */
export function economyChecked(body: string): boolean {
  try {
    return (JSON.parse(body) as { consistent?: unknown }).consistent === true;
  } catch {
    return false;
  }
}

const sig = (v: number) => Number(v.toPrecision(4));

/**
 * Purpose: a PPP factor and an exchange rate that can be divided by each other: of the same year, and in the same
 * currency unit. The World Bank takes the PPP factor from the national accounts and the official exchange rate
 * from the IMF, and the two do not always follow a change of currency at the same time: for Syria the PPP factor
 * is in the new pound of 2026 (8.08 per international $ in 2022) and the exchange rate still in the old one
 * (2,505.7 per US$), which put the price level at 0.003 instead of about 0.2 and every locally priced cost about
 * 100 times too low (SYR-B7). The latest year of each also differed by up to ten years (Yemen, Venezuela), across
 * devaluations (Sudan's price level came out at 2.2).
 * Inputs: the yearly values of the PPP factor, the official exchange rate and GDP in local currency and in US$.
 * Output: the PPP factor and exchange rate of the latest year that has both (each one's latest when none does),
 * and, when they were changed, why. Where the official rate differs from the World Bank's own conversion of the
 * national accounts by more than `FX_TOLERANCE`, that conversion is used: it is in the PPP factor's currency
 * unit, and at the rate the World Bank itself takes for the country. Where the national accounts are in US$
 * (Liberia, Somalia), the PPP factor is turned into the exchange rate's currency instead.
 */
export function consistentPrices(
  ppp: IndicatorValue[],
  fx: IndicatorValue[],
  gdpLcu: IndicatorValue[],
  gdpUsd: IndicatorValue[],
): { ppp: IndicatorValue | null; fx: IndicatorValue | null; adjusted?: string } {
  const latest = (rows: IndicatorValue[]) =>
    rows.reduce<IndicatorValue | null>((a, r) => (!a || r.year > a.year ? r : a), null);
  const at = (rows: IndicatorValue[], year: number) => rows.find((r) => r.year === year)?.value;
  const years = new Set(fx.filter((r) => r.value > 0).map((r) => r.year));
  const year = latest(ppp.filter((r) => r.value > 0 && years.has(r.year)))?.year;
  if (year === undefined) return { ppp: latest(ppp), fx: latest(fx) };
  const p = at(ppp, year)!;
  const f = at(fx, year)!;
  const lcu = at(gdpLcu, year);
  const usd = at(gdpUsd, year);
  if (!lcu || !usd || lcu <= 0 || usd <= 0) return { ppp: { year, value: p }, fx: { year, value: f } };
  const own = lcu / usd;
  const ratio = f / own;
  if (ratio <= FX_TOLERANCE && ratio >= 1 / FX_TOLERANCE)
    return { ppp: { year, value: p }, fx: { year, value: f } };
  if (Math.abs(own - 1) < 1e-6)
    return {
      ppp: { year, value: p * f },
      fx: { year, value: f },
      adjusted: `The World Bank keeps this country's national accounts and PPP factor in US$; the PPP factor (${sig(p)} US$ per international $, ${year}) is turned into local currency at the official exchange rate (${sig(f)}).`,
    };
  return {
    ppp: { year, value: p },
    fx: { year, value: own },
    adjusted: `The official exchange rate (${sig(f)} per US$, ${year}) is ${sig(ratio)} times the World Bank's own conversion of the country's GDP (${sig(own)}), which is in the PPP factor's currency unit: a change of currency (a redenomination) or an official rate the economy does not trade at. That conversion is used.`,
  };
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
   * Purpose: a country's PPP conversion factor and exchange rate, of the same year and in the same currency unit
   * (`consistentPrices`), and the US GDP deflator in the price base year and the latest year.
   * Inputs: ISO 3166-1 alpha-2 or alpha-3 code; price base year of the unit costs.
   */
  async economy(code: string, baseYear: number): Promise<CountryEconomy> {
    const all = await this.worldBank.countries();
    const c = code.toUpperCase();
    const country = all.find((x) => x.iso3 === c || x.iso2 === c);
    if (!country) throw new WorldBankError("The World Bank has no data for this country", 404);
    const thisYear = new Date().getUTCFullYear();
    const from = thisYear - PRICE_YEARS;
    const iso = country.iso3;
    // GDP in both currencies only checks the other two: without it they are taken as published.
    const soft = (p: Promise<IndicatorValue[]>) => p.catch(() => [] as IndicatorValue[]);
    const [pppRows, fxRows, lcuRows, usdRows, deflator] = await Promise.all([
      this.worldBank.range(iso, INDICATORS.ppp, from, thisYear),
      this.worldBank.range(iso, INDICATORS.fx, from, thisYear),
      soft(this.worldBank.range(iso, INDICATORS.gdpLcu, from, thisYear)),
      soft(this.worldBank.range(iso, INDICATORS.gdpUsd, from, thisYear)),
      this.worldBank.range("USA", INDICATORS.deflator, baseYear, thisYear),
    ]);
    // The United States has no official exchange rate in WDI: 1 US$ per US$.
    const fxOf = fxRows.length || iso !== "USA" ? fxRows : pppRows.map((r) => ({ year: r.year, value: 1 }));
    const { ppp, fx, adjusted } = consistentPrices(pppRows, fxOf, lcuRows, usdRows);
    return {
      country,
      ppp,
      fx: fx ?? (iso === "USA" ? { year: ppp?.year ?? thisYear, value: 1 } : null),
      ...(adjusted ? { adjusted } : {}),
      consistent: true,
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
