/**
 * The appraisal of a project (ADR-0045, 09-planning-models §3.2–3.4): construction and operating costs from the
 * cost tables, fare revenue from the fare revenue table, the users' benefit and the car-km saved from the demand
 * model, and GDP growth from the benefit tables, laid out year by year. From the cash flows: economic net present
 * value (ENPV), economic rate of return (ERR) and benefit-cost ratio (BCR), financial net present value (FNPV)
 * and financial rate of return (FIRR), per line, per mode and in total. Low, medium and high are the 10th, 50th
 * and 90th percentile of a seeded Monte Carlo run; a tornado chart, switching values and the standard tests
 * show how the result depends on each input; a weighted-sum multi-criteria analysis ranks the lines.
 * Every value comes from the assumption library (assumptions/parameters/appraisal.yaml) unless the project set
 * its own in Project preferences.
 */
import type { Note } from "../../i18n/i18n";
import type { MessageKey } from "../../i18n/messages";
import data from "./defaults.generated.json";
import { p10p50p90, seeded, triangular, type Triple } from "../benefits/params";
import type { Spending } from "../benefits/model";
import { drawNumbers, fareDraw, type FareInput, fareValue } from "../fares/model";

export interface AppraisalParam {
  label: string;
  unit: string;
  values: Record<string, Triple>;
}

export const PARAMS = (data as unknown as { params: Record<string, AppraisalParam> }).params;

/** Values the project decides: the Monte Carlo run keeps them at the project's value. */
export const POLICY = new Set([
  "appraisal.build_years",
  "appraisal.period_years",
  "appraisal.discount.financial",
  "appraisal.discount.social_high",
  "appraisal.discount.social_upper_middle",
  "appraisal.discount.social_lower",
  "appraisal.discount.after_30",
  "appraisal.discount.after_75",
  "appraisal.conversion_factor",
  "appraisal.design_stage",
  "appraisal.optimism_bias.concept",
  "appraisal.optimism_bias.outline",
  "appraisal.optimism_bias.detailed",
  "appraisal.bcr.net_cost_to_government",
  "appraisal.mca_core_enpv",
  "appraisal.vfm.low",
  "appraisal.vfm.medium",
  "appraisal.vfm.high",
  "appraisal.vfm.very_high",
  "appraisal.test.growth_ridership",
  "appraisal.test.growth_vot",
  "appraisal.test.rate_eu_cohesion",
  "appraisal.test.rate_us_dot",
  "appraisal.test.rate_adb",
  "appraisal.test.period_long",
  "appraisal.start_year",
  "appraisal.carbon.set",
  "appraisal.build_carbon.count",
]);

/**
 * External costs of a car-km the project saves other than climate, in the order the tables show them. Their
 * values are European; each is scaled to the project's country by its income (TRANSFER).
 */
export const EXTERNAL = ["air_pollution", "noise", "accidents", "congestion"] as const;
export type External = (typeof EXTERNAL)[number];

/** The income elasticity that transfers each external cost from the EU to the project's country. */
export const TRANSFER: Record<External, string> = {
  air_pollution: "appraisal.transfer.air_pollution",
  noise: "appraisal.transfer.noise",
  accidents: "appraisal.transfer.accidents",
  congestion: "appraisal.transfer.congestion",
};

/** The air pollution of a diesel bus-km of the new service, taken off the benefit. */
export const BUS_AIR = "appraisal.external.bus_air_pollution";

/** The calendar year the works start, for the carbon value of each year. */
export const START_YEAR = "appraisal.start_year";

/** The project setting for the carbon value: 1 World Bank, 2 UK DESNZ, 3 EIB, 4 none. */
export const CARBON_SET = "appraisal.carbon.set";

/** The carbon value sets: the value of a tonne in 2030 and its yearly growth; "none" values nothing. */
export const CARBON_SETS = [
  { id: "worldbank", value: "appraisal.carbon.worldbank", growth: "appraisal.carbon.worldbank_growth" },
  { id: "uk", value: "appraisal.carbon.uk", growth: "appraisal.carbon.uk_growth" },
  { id: "eib", value: "appraisal.carbon.eib", growth: "appraisal.carbon.eib_growth" },
  { id: "none", value: null, growth: null },
] as const;

/** The year the carbon values are given for. */
export const CARBON_BASE_YEAR = 2030;

/** Purpose: the carbon value set of a picked value of the setting (1 to 4). */
export function carbonSetOf(v: number): (typeof CARBON_SETS)[number] {
  return CARBON_SETS[Math.min(4, Math.max(1, Math.round(v))) - 1]!;
}

/** Greenhouse gas emissions of a car-km, well to wheel (kg CO2e). */
export const CAR_CO2E = "appraisal.car_co2e_kg_per_km";

/** Yearly fall of the grid's emission intensity after opening. */
export const GRID_DECLINE = "appraisal.grid_decline";

/** The project setting for construction carbon: 1 counted, 0 left out. */
export const BUILD_CARBON = "appraisal.build_carbon.count";

/** Kinds of construction the carbon of building a line is counted for, per km or per station. */
export const BUILD_KINDS = [
  "at_grade",
  "elevated",
  "viaduct",
  "tunnel",
  "station_at_grade",
  "station_elevated",
  "station_underground",
] as const;
export type BuildKind = (typeof BUILD_KINDS)[number];

/** What the appraisal knows of the project's country; null where no source has a value. */
export interface CountryFacts {
  /** GDP per head at PPP of the country and of the European Union, on the same base. */
  gdpPpp: number | null;
  gdpPppEu: number | null;
  /** The grid's emission intensity the new service's electricity is counted with (kg CO2e per kWh). */
  grid: number;
  /** Where the grid's intensity comes from: the project's own value, the country's data, or the library. */
  gridFrom: "project" | "country" | "library";
}

/** The energy the new service of a line uses a year (energy table). */
export interface ServiceUse {
  /** Electricity at the substation or charger. */
  electricityKwh: number;
  /** CO2e of the diesel burnt, well to wheel. */
  dieselCo2eKg: number;
  /** Bus-km a year run on diesel (street modes). */
  dieselBusKm: number;
}

/** Purpose: the library's low, central and high value of an appraisal parameter for a mode (else "*"). */
export function libraryValue(key: string, mode = "*"): Triple {
  const p = PARAMS[key];
  if (!p) throw new Error(`unknown appraisal parameter ${key}`);
  return (p.values[mode] ?? p.values["*"]) as Triple;
}

/** Purpose: the preference id of a project's own value for a mode, or for every mode ("*"). */
export function prefId(key: string, mode = "*"): string {
  return mode === "*" ? key : `${key}.${mode}`;
}

/**
 * Purpose: the values a project uses: its own value (for the mode, else for every mode) replaces the central
 * one and low and high move with it; with a library central of 0, the own value is all three.
 */
export function paramValue(key: string, mode: string, prefs: Record<string, number> | undefined): Triple {
  const lib = libraryValue(key, mode);
  const pick = (id: string) => {
    const v = prefs?.[id];
    return typeof v === "number" && Number.isFinite(v) ? v : undefined;
  };
  const own = pick(prefId(key, mode)) ?? pick(prefId(key, "*"));
  if (own === undefined) return lib;
  if (lib[1] === 0) return [own, own, own];
  const k = own / lib[1];
  const t: Triple = [lib[0] * k, own, lib[2] * k];
  return t[0] <= t[2] ? t : [t[2], own, t[0]];
}

/** The social discount rates, one per World Bank income group. */
export const SOCIAL_RATES = [
  "appraisal.discount.social_high",
  "appraisal.discount.social_upper_middle",
  "appraisal.discount.social_lower",
] as const;

/** The steps down of the high-income social discount rate after year 30 and after year 75. */
export const RATE_STEPS = ["appraisal.discount.after_30", "appraisal.discount.after_75"] as const;

/** The project setting for the design stage: 1 concept, 2 outline design, 3 detailed design with a risk assessment. */
export const DESIGN_STAGE = "appraisal.design_stage";

/** The optimism bias uplift on construction and renewals of each design stage, in the order of the stages. */
export const OPTIMISM_BIAS = [
  "appraisal.optimism_bias.concept",
  "appraisal.optimism_bias.outline",
  "appraisal.optimism_bias.detailed",
] as const;

/** Purpose: the project's design stage, 1 to 3, from a picked value of the setting. */
export function designStage(v: number): 1 | 2 | 3 {
  return v < 1.5 ? 1 : v < 2.5 ? 2 : 3;
}

/** Purpose: the uplift parameter of a design stage, from a picked value of the setting. */
export function biasKeyOf(stage: number): (typeof OPTIMISM_BIAS)[number] {
  return OPTIMISM_BIAS[designStage(stage) - 1]!;
}

/** The project setting for the benefit-cost ratio's costs: 0 all economic costs, 1 the net cost to government. */
export const BCR_NET = "appraisal.bcr.net_cost_to_government";

/** The project setting for the ENPV the multi-criteria analysis scores: 0 with wider benefits, 1 without. */
export const MCA_CORE = "appraisal.mca_core_enpv";

/** The benefit-cost ratios from which each value for money category starts, lowest first. */
export const VFM_FROM = [
  "appraisal.vfm.low",
  "appraisal.vfm.medium",
  "appraisal.vfm.high",
  "appraisal.vfm.very_high",
] as const;

export type VfmCategory = "veryPoor" | "poor" | "low" | "medium" | "high" | "veryHigh";

/**
 * Purpose: the value for money category of a benefit-cost ratio, as the UK Department for Transport names
 * them: very poor below 0, poor below the first threshold, then low, medium, high and very high.
 * Inputs: the ratio (null or not a number: no category) and the project's values. Output: the category.
 */
export function vfmCategory(bcr: number | null, prefs: AppraisalInput["prefs"]): VfmCategory | null {
  if (bcr === null || !Number.isFinite(bcr)) return null;
  if (bcr < 0) return "veryPoor";
  const from = VFM_FROM.map((k) => paramValue(k, "*", prefs)[1]);
  const names: VfmCategory[] = ["poor", "low", "medium", "high", "veryHigh"];
  let i = 0;
  while (i < from.length && bcr >= from[i]!) i++;
  return names[i]!;
}

/** The changes of yearly growth the high and low growth tests make: to ridership and to the value of time. */
export const TEST_GROWTH = ["appraisal.test.growth_ridership", "appraisal.test.growth_vot"] as const;

/** The long appraisal period the standard tests show the result over. */
export const TEST_PERIOD = "appraisal.test.period_long";

/** The other guides' discount rates the standard tests show the result at, with the test's id. */
export const TEST_RATES = [
  { id: "rate-eu", key: "appraisal.test.rate_eu_cohesion" },
  { id: "rate-us", key: "appraisal.test.rate_us_dot" },
  { id: "rate-adb", key: "appraisal.test.rate_adb" },
] as const;

/**
 * Purpose: which social discount rate applies for a World Bank income group: high income, upper-middle income
 * (also when the group is unknown), or lower-middle and low income.
 */
export function socialRateKey(income: string | null): string {
  const g = income?.toUpperCase();
  if (g === "HIC") return SOCIAL_RATES[0];
  if (g === "LMC" || g === "LIC") return SOCIAL_RATES[2];
  return SOCIAL_RATES[1];
}

/** A line (or a mode's items no line uses yet) as the appraisal sees it. Money in the project's currency. */
export interface AppraisalLine {
  id: string;
  name: string;
  mode: string;
  color: string;
  /** False for a mode's shared items that no line runs on yet: counted in the mode and total only. */
  shown: boolean;
  /** Construction by asset class and operating cost a year (cost tables). */
  spending: Spending;
  /** Boardings a year (benefit tables, from the demand run when one is picked). */
  annual: Triple;
  /** GDP growth a year from agglomeration (benefit tables). */
  gdp: Triple;
  /** The demand run's users' benefit on a weekday that falls to this line (null without a run). */
  userDay: number | null;
  /** Car vehicle-km a weekday the line saves (null without a run). */
  carKmDay: number | null;
  /** Weekday equivalents a year. */
  days: number;
  /** Yearly change in ridership (fare revenue table). */
  growth: number;
  /** The energy its service uses a year (null or absent: the energy table is not on). */
  service?: ServiceUse | null;
  /** Km of line by structure and stations by level to build, for construction carbon (absent: none). */
  build?: Partial<Record<BuildKind, number>> | null;
}

export interface AppraisalInput {
  lines: AppraisalLine[];
  /** The fare revenue table's input, for its draws (null: no fare revenue). */
  fares: FareInput | null;
  prefs: Record<string, number> | undefined;
  /** Units of the project's currency per 2023 international dollar (external cost values). */
  perIntl: number;
  /** World Bank income group of the project's country (HIC, UMC, LMC, LIC), or null when unknown. */
  income: string | null;
  /** Units of the project's currency per 2023 US$ at the exchange rate (carbon values); perIntl when absent. */
  perUsd?: number;
  /** The country's income and grid (absent: European values unscaled, the library's grid). */
  country?: CountryFacts | null;
}

/**
 * Purpose: the factor that transfers a European external cost to the project's country: (GDP per head at PPP
 * of the country ÷ the EU's) to the power of the cost's income elasticity. 1 when either GDP is unknown or the
 * project set its own value of the cost (an own value is the country's already).
 * Inputs: the cost, how to pick the elasticity, the project. Output: the factor. No side effects.
 */
export function transferFactor(k: External, pick: Pick, input: CountryInput): number {
  const c = input.country;
  if (!c || !(c.gdpPpp && c.gdpPpp > 0) || !(c.gdpPppEu && c.gdpPppEu > 0)) return 1;
  if (ownValue(input.prefs, `appraisal.external.${k}`)) return 1;
  const e = pick(TRANSFER[k], paramValue(TRANSFER[k], "*", input.prefs));
  return (c.gdpPpp / c.gdpPppEu) ** e;
}

type CountryInput = { country?: CountryFacts | null; prefs: AppraisalInput["prefs"] };

/** Purpose: whether the project set its own value of a parameter (for every mode). */
function ownValue(prefs: AppraisalInput["prefs"], id: string): boolean {
  const v = prefs?.[id];
  return typeof v === "number" && Number.isFinite(v);
}

/**
 * Purpose: the value of a tonne of CO2e in each calendar year from the project's carbon value set, in 2023
 * US$: the set's value in 2030 grown (or shrunk before 2030) by its yearly growth. 0 for the set "none".
 * Inputs: how to pick the values, the project. Output: year → value. No side effects.
 */
export function carbonValue(pick: Pick, prefs: AppraisalInput["prefs"]): (year: number) => number {
  const set = carbonSetOf(pick(CARBON_SET, paramValue(CARBON_SET, "*", prefs)));
  if (!set.value) return () => 0;
  const v = pick(set.value, paramValue(set.value, "*", prefs));
  const g = pick(set.growth, paramValue(set.growth, "*", prefs));
  return (year) => v * (1 + g) ** (year - CARBON_BASE_YEAR);
}

/**
 * How a calculation picks each uncertain value from its low, central and high: `name` is a parameter key or
 * one of `input.capex`, `input.opex`, `ridership`, `input.gdp`.
 */
export type Pick = (name: string, t: Triple) => number;
export const central: Pick = (_n, t) => t[1];

/** Changes for the standard tests. */
export interface Shift {
  capex?: number;
  opex?: number;
  demand?: number;
  delay?: number;
  /** One social discount rate for every year instead of the project's (the other guides' rates). */
  rate?: number;
  /** Years of operation counted instead of the appraisal period of the lines' modes. */
  period?: number;
  /** Added to the yearly growth of ridership and of the value of time (the growth scenarios). */
  growth?: { ridership: number; vot: number };
  /** Multiplies the carbon value of every year (the carbon price switching value). */
  carbon?: number;
}

/** How far the discount rate falls after year 30 and, further, after year 75 (shares a year). */
export interface Decline {
  after30: number;
  after75: number;
}

/** Present values of one calculation (economic ones after the conversion factor). */
export interface Present {
  user: number;
  fares: number;
  /** Air pollution, noise, accidents and congestion of the car-km saved, less the new diesel buses' air pollution. */
  external: number;
  /** The climate value of the car-km saved. */
  carbonCar: number;
  /** The climate cost of the new service's electricity and fuel (a positive number, taken off). */
  carbonService: number;
  /** The climate cost of building the line (positive, taken off; 0 when it is left out). */
  carbonBuild: number;
  /** The net climate value: car-km saved less the service and the construction. */
  carbon: number;
  /** Tonnes CO2e: saved by the car-km, emitted by the service and by construction, over the period. */
  tonnes: Tonnes;
  gdp: number;
  /** Construction, renewals less residual value, with the optimism bias uplift. */
  capital: number;
  /** The part of `capital` that is the optimism bias uplift (the base estimate is the rest). */
  uplift: number;
  operating: number;
  benefits: number;
  costs: number;
  /** With every benefit, GDP growth from agglomeration (the wider benefit) included. */
  enpv: number;
  bcr: number | null;
  /** Without the wider benefit: users' benefit, fares and external costs only. */
  enpvCore: number;
  bcrCore: number | null;
  err: number | null;
  fnpv: number;
  firr: number | null;
  /** Social discount rate and conversion factor used. */
  rate: number;
  cf: number;
}

/** Tonnes CO2e of one calculation, over the appraisal period. */
export interface Tonnes {
  car: number;
  service: number;
  build: number;
  /** Saved by the car-km less emitted by the service and the construction. */
  net: number;
  /** Saved less emitted by the service in the first full year of operation. */
  netYear: number;
  /**
   * Years of operation until the tonnes saved less the service's pay back the construction's: 0 without
   * construction carbon, null when they do not within the appraisal period.
   */
  payback: number | null;
}

/** One year of the cash flow (economic money, before discounting; fares also in the financial flow). */
export interface CashYear {
  /** 1 at the start of works. */
  year: number;
  /** Year of operation, 0 while building. */
  op: number;
  /** Construction, renewals and the value left, each with the optimism bias uplift. */
  construction: number;
  renewals: number;
  residual: number;
  /** The part of construction and renewals less the value left that is the optimism bias uplift. */
  uplift: number;
  operating: number;
  user: number;
  fares: number;
  external: number;
  /** Climate value of the car-km saved, cost of the service's and of construction's emissions (positive). */
  carbonCar: number;
  carbonService: number;
  carbonBuild: number;
  /** Tonnes CO2e of the year: saved by the car-km, emitted by the service and by construction. */
  tCar: number;
  tService: number;
  tBuild: number;
  gdp: number;
}

export interface Timeline {
  build: number;
  period: number;
}

/** Purpose: the timeline of a set of lines: the longest construction and appraisal period of their modes. */
export function timeline(lines: AppraisalLine[], pick: Pick, prefs: AppraisalInput["prefs"]): Timeline {
  const modes = [...new Set(lines.map((l) => l.mode))];
  const of = (key: string) =>
    Math.max(1, ...modes.map((m) => Math.round(pick(key, paramValue(key, m, prefs)))));
  return { build: of("appraisal.build_years"), period: of("appraisal.period_years") };
}

/**
 * Purpose: the net present value of a cash flow at a rate (year 1 undiscounted).
 * Inputs: the flow, one value a year; the rate; optionally how far the rate falls after year 30 and after
 * year 75. The flow's first value is year 0 of the discounting, so its 32nd value is the first one discounted
 * at the lower rate for its last year (the UK Green Book's schedule of discount factors). A rate does not fall
 * below 0. Output: the present value. No side effects.
 */
export function npv(flow: number[], r: number, decline?: Decline): number {
  let s = 0;
  if (!decline || (decline.after30 === 0 && decline.after75 === 0)) {
    for (let t = 0; t < flow.length; t++) s += flow[t]! / (1 + r) ** t;
    return s;
  }
  let factor = 1;
  for (let t = 0; t < flow.length; t++) {
    if (t > 0) {
      const less = t > 75 ? decline.after30 + decline.after75 : t > 30 ? decline.after30 : 0;
      factor /= 1 + (less > 0 ? Math.max(0, r - less) : r);
    }
    s += flow[t]! * factor;
  }
  return s;
}

/**
 * Purpose: the rate of return of a cash flow: the rate at which its net present value is 0, by bisection
 * between −99 % and 1,000 %. Null when the value does not change sign there (no return, or no costs).
 */
export function irr(flow: number[]): number | null {
  let lo = -0.99;
  let hi = 10;
  let flo = npv(flow, lo);
  const fhi = npv(flow, hi);
  if (!Number.isFinite(flo) || !Number.isFinite(fhi) || flo === 0 || Math.sign(flo) === Math.sign(fhi))
    return null;
  for (let i = 0; i < 200; i++) {
    const mid = (lo + hi) / 2;
    const f = npv(flow, mid);
    if (Math.abs(f) < 1e-9 || hi - lo < 1e-7) return mid;
    if (Math.sign(f) === Math.sign(flo)) {
      lo = mid;
      flo = f;
    } else hi = mid;
  }
  return (lo + hi) / 2;
}

const CLASSES = ["civil", "systems", "vehicles"] as const;

/**
 * Purpose: the cash flow of a set of lines, year by year, on one timeline. Construction is spread evenly over
 * the construction years; each asset class is bought again at the end of its life and its remaining value is
 * returned in the last year (straight line). Benefits and fares start in the first year of operation and grow
 * with ridership (and the users' benefit also with the value of time).
 * Inputs: the lines, how to pick each value, the fares of each line and year (null without fares), the
 * timeline and the standard test's changes. Output: the years. No side effects.
 */
export function cashFlow(
  input: AppraisalInput,
  lines: AppraisalLine[],
  pick: Pick,
  fares: Record<string, number[]> | null,
  tl: Timeline,
  shift: Shift = {},
): CashYear[] {
  const delay = Math.max(0, Math.round(shift.delay ?? 0));
  const build = tl.build + delay;
  const years: CashYear[] = [];
  for (let t = 0; t < build + tl.period; t++)
    years.push({
      year: t + 1,
      op: t < build ? 0 : t - build + 1,
      construction: 0,
      renewals: 0,
      residual: 0,
      uplift: 0,
      operating: 0,
      user: 0,
      fares: 0,
      external: 0,
      carbonCar: 0,
      carbonService: 0,
      carbonBuild: 0,
      tCar: 0,
      tService: 0,
      tBuild: 0,
      gdp: 0,
    });
  const { prefs } = input;
  const capexK = shift.capex ?? 1;
  const opexK = shift.opex ?? 1;
  const demandK = shift.demand ?? 1;
  const vot =
    pick("appraisal.vot_growth", paramValue("appraisal.vot_growth", "*", prefs)) + (shift.growth?.vot ?? 0);
  const more = shift.growth?.ridership ?? 0;
  // The European values, each scaled to the country by its income.
  const extPer = EXTERNAL.reduce((s, k) => {
    const key = `appraisal.external.${k}`;
    return s + pick(key, paramValue(key, "*", prefs)) * transferFactor(k, pick, input);
  }, 0);
  const busAir =
    pick(BUS_AIR, paramValue(BUS_AIR, "*", prefs)) *
    (ownValue(prefs, BUS_AIR) ? 1 : transferFactor("air_pollution", pick, input));
  // Climate: tonnes times the value of a tonne in the year, in the project's currency.
  const perUsd = input.perUsd ?? input.perIntl;
  const value = carbonValue(pick, prefs);
  const carbonK = shift.carbon ?? 1;
  const start = Math.round(pick(START_YEAR, paramValue(START_YEAR, "*", prefs)));
  const perTonne = (t: number) => value(start + t) * perUsd * carbonK;
  const carKg = pick(CAR_CO2E, paramValue(CAR_CO2E, "*", prefs));
  const grid = input.country?.grid ?? 0;
  const decline = Math.min(1, Math.max(0, pick(GRID_DECLINE, paramValue(GRID_DECLINE, "*", prefs))));
  const countBuild = pick(BUILD_CARBON, paramValue(BUILD_CARBON, "*", prefs)) >= 0.5;
  const biasKey = biasKeyOf(pick(DESIGN_STAGE, paramValue(DESIGN_STAGE, "*", prefs)));
  for (const l of lines) {
    const life = (c: (typeof CLASSES)[number]) =>
      Math.max(1, pick(`appraisal.life.${c}`, paramValue(`appraisal.life.${c}`, l.mode, prefs)));
    // Early estimates run low: the uplift of the design stage raises construction and renewals.
    const bias = Math.max(0, pick(biasKey, paramValue(biasKey, l.mode, prefs)));
    for (const c of CLASSES) {
      const base = pick("input.capex", l.spending[c]) * capexK;
      if (!(base > 0)) continue;
      const cost = base * (1 + bias);
      const extra = base * bias;
      for (let t = 0; t < build; t++) {
        years[t]!.construction += cost / build;
        years[t]!.uplift += extra / build;
      }
      const L = life(c);
      // Bought at the start of operation year 1, then again every L years.
      let bought = 1;
      for (let s = 1 + L; s <= tl.period; s += L) {
        const at = Math.floor(s);
        years[build + at - 1]!.renewals += cost;
        years[build + at - 1]!.uplift += extra;
        bought = at;
      }
      const left = L - (tl.period - bought + 1);
      if (left > 0) {
        years[years.length - 1]!.residual += (cost * left) / L;
        years[years.length - 1]!.uplift -= (extra * left) / L;
      }
    }
    // The carbon of building the line, emitted evenly over the years of works.
    const built = countBuild
      ? BUILD_KINDS.reduce((s, k) => {
          const q = l.build?.[k] ?? 0;
          if (!(q > 0)) return s;
          const key = `appraisal.build_carbon.${k}`;
          return s + q * Math.max(0, pick(key, paramValue(key, l.mode, prefs)));
        }, 0)
      : 0;
    if (built > 0)
      for (let t = 0; t < build; t++) {
        years[t]!.tBuild += built / build;
        years[t]!.carbonBuild += (built / build) * perTonne(t);
      }
    const opex = pick("input.opex", l.spending.operating) * opexK;
    const ridersK = l.annual[1] > 0 ? pick("ridership", l.annual) / l.annual[1] : 1;
    const gdp = pick("input.gdp", l.gdp);
    for (let k = 1; k <= tl.period; k++) {
      const y = years[build + k - 1]!;
      const grow = (1 + l.growth + more) ** (k - 1);
      y.operating += opex;
      y.gdp += gdp;
      if (l.userDay !== null) y.user += l.userDay * l.days * demandK * ridersK * grow * (1 + vot) ** (k - 1);
      if (l.carKmDay !== null) {
        const carKm = l.carKmDay * l.days * demandK * ridersK * grow;
        y.external += carKm * extPer * input.perIntl;
        const tCar = (carKm * carKg) / 1000;
        y.tCar += tCar;
        y.carbonCar += tCar * perTonne(build + k - 1);
      }
      // The new service's own emissions and diesel buses' air pollution, whatever the ridership.
      if (l.service) {
        const tService =
          (l.service.electricityKwh * grid * (1 - decline) ** (k - 1) + l.service.dieselCo2eKg) / 1000;
        y.tService += tService;
        y.carbonService += tService * perTonne(build + k - 1);
        y.external -= l.service.dieselBusKm * busAir * input.perIntl;
      }
      const f = fares?.[l.id];
      // The fare revenue table grew with the line's own ridership growth: move it to the scenario's.
      const fareK = more === 0 ? 1 : ((1 + l.growth + more) / (1 + l.growth)) ** (k - 1);
      if (f) y.fares += (f[k - 1] ?? f[f.length - 1] ?? 0) * demandK * fareK;
    }
  }
  return years;
}

/**
 * Purpose: the present values and returns of a cash flow.
 * Inputs: the years, how to pick each value, the project and its lines; optionally one social discount rate
 * for every year (a standard test). Without it the rate of the country's income group applies, and the
 * high-income rate falls after year 30 and after year 75 by the project's steps. Output: the present values.
 */
export function present(
  years: CashYear[],
  pick: Pick,
  input: AppraisalInput,
  lines: AppraisalLine[],
  flatRate?: number,
): Present {
  const { prefs } = input;
  const modes = [...new Set(lines.map((l) => l.mode))];
  const one = (key: string) => pick(key, paramValue(key, modes.length === 1 ? modes[0]! : "*", prefs));
  const rateKey = socialRateKey(input.income);
  const rs = flatRate ?? one(rateKey);
  const decline: Decline | undefined =
    flatRate === undefined && rateKey === SOCIAL_RATES[0]
      ? { after30: Math.max(0, one(RATE_STEPS[0])), after75: Math.max(0, one(RATE_STEPS[1])) }
      : undefined;
  const rf = one("appraisal.discount.financial");
  const cf = one("appraisal.conversion_factor");
  const pv = (f: (y: CashYear) => number, r: number) => npv(years.map(f), r, decline);
  const user = pv((y) => y.user, rs);
  const fares = pv((y) => y.fares, rs);
  const external = pv((y) => y.external, rs);
  const carbonCar = pv((y) => y.carbonCar, rs);
  const carbonService = pv((y) => y.carbonService, rs);
  const carbonBuild = pv((y) => y.carbonBuild, rs);
  const carbon = carbonCar - carbonService - carbonBuild;
  const gdp = pv((y) => y.gdp, rs);
  const capital = cf * pv((y) => y.construction + y.renewals - y.residual, rs);
  const uplift = cf * pv((y) => y.uplift, rs);
  const operating = cf * pv((y) => y.operating, rs);
  const benefits = user + fares + external + carbon + gdp;
  const costs = capital + operating;
  const econ = years.map(
    (y) =>
      y.user +
      y.fares +
      y.external +
      y.carbonCar -
      y.carbonService -
      y.carbonBuild +
      y.gdp -
      cf * (y.construction + y.renewals - y.residual + y.operating),
  );
  // The operator's view counts the estimate as it stands: the uplift belongs to the economic case only.
  // The ratio's costs: all economic costs, or the net cost to government (fares taken off both sides).
  const net = one(BCR_NET) >= 0.5;
  const ratio = (b: number) => {
    const [top, bottom] = net ? [b - fares, costs - fares] : [b, costs];
    return bottom > 0 ? top / bottom : null;
  };
  const fin = years.map((y) => y.fares - (y.construction + y.renewals - y.residual - y.uplift + y.operating));
  return {
    user,
    fares,
    external,
    carbonCar,
    carbonService,
    carbonBuild,
    carbon,
    tonnes: tonnesOf(years),
    gdp,
    capital,
    uplift,
    operating,
    benefits,
    costs,
    enpv: benefits - costs,
    bcr: ratio(benefits),
    enpvCore: benefits - gdp - costs,
    bcrCore: ratio(benefits - gdp),
    err: irr(econ),
    fnpv: npv(fin, rf),
    firr: irr(fin),
    rate: rs,
    cf,
  };
}

/**
 * Purpose: the tonnes CO2e of a cash flow over its period: saved by the car-km, emitted by the service and by
 * construction; the net saving in the first full year of operation; and the carbon payback, the years of
 * operation until the tonnes saved less the service's add up to the construction's. No side effects.
 */
export function tonnesOf(years: CashYear[]): Tonnes {
  const sum = (f: (y: CashYear) => number) => years.reduce((s, y) => s + f(y), 0);
  const car = sum((y) => y.tCar);
  const service = sum((y) => y.tService);
  const build = sum((y) => y.tBuild);
  const ops = years.filter((y) => y.op > 0);
  const first = ops[0];
  let payback: number | null = build > 0 ? null : 0;
  if (build > 0) {
    let saved = 0;
    for (const y of ops) {
      const net = y.tCar - y.tService;
      if (saved + net >= build) {
        // Within the year, as the saving comes in evenly over it.
        payback = y.op - 1 + (net > 0 ? (build - saved) / net : 1);
        break;
      }
      saved += net;
    }
  }
  return {
    car,
    service,
    build,
    net: car - service - build,
    netYear: first ? first.tCar - first.tService : 0,
    payback,
  };
}

/** One row of the appraisal: a line, all lines of a mode, or all lines. */
export interface AppraisalRow {
  id: string;
  scope: "line" | "mode" | "total";
  name: string;
  mode: string | null;
  color: string;
  timeline: Timeline;
  /** The medium case: every value at its central. */
  central: Present;
  /** Monte Carlo 10th, 50th and 90th percentiles. */
  enpv: Triple;
  /** NaN when no draw has costs to divide by. */
  bcr: Triple;
  /** Without the wider benefit (GDP growth): the core results. */
  enpvCore: Triple;
  bcrCore: Triple;
  err: Triple;
  fnpv: Triple;
  firr: Triple;
  /** Share of the draws with an ENPV above 0. */
  positive: number;
  /** Draws with a rate of return (the others have none). */
  errShare: number;
  firrShare: number;
  /** ENPV of every draw. */
  enpvDraws: number[];
  /**
   * Construction cost over the years of works with the optimism bias uplift, not discounted: the 10th, 50th,
   * 80th and 90th percentile of the draws.
   */
  capex: [number, number, number, number];
}

export interface TornadoBar {
  name: string;
  label: string;
  /** ENPV with the value at its low and at its high. */
  low: number;
  high: number;
  /** The value at low and high, for the label. */
  values: [number, number];
  unit: string;
}

export interface Switching {
  id: "capex" | "opex" | "demand" | "user" | "gdp" | "carbon";
  label: string;
  /** Present value of the item in the medium case. */
  value: number;
  /** Change (share) of the item that brings the ENPV to 0; null when no change can. */
  change: number | null;
  /** The change that would be needed takes the item below zero (a cost more than 100 % lower): there is none. */
  impossible?: boolean;
  /**
   * The carbon price only: the value of a tonne in 2030 (2023 US$) of the project's set, and the value at which
   * the ENPV is 0 (null: none), every year's value moved by the same share.
   */
  perTonne?: { now: number; at: number | null };
}

export interface Scenario {
  id: string;
  label: string;
  result: Present;
  /** The discount rate of an "other guides' rate" test, for its label. */
  rate?: number;
  /** The years of operation of the long period test, for its label. */
  years?: number;
}

export interface Appraisal {
  rows: AppraisalRow[];
  /** All lines, the medium case, year by year. */
  years: CashYear[];
  tornado: TornadoBar[];
  switching: Switching[];
  tests: Scenario[];
  draws: number;
  notes: Note[];
}

/** The guide behind each "other guides' rate" test, for the label when no translation exists. */
const TEST_RATE_GUIDE: Record<(typeof TEST_RATES)[number]["id"], string> = {
  "rate-eu": "EU guide, cohesion countries",
  "rate-us": "US DOT guidance",
  "rate-adb": "Asian Development Bank",
};

/** Labels of the inputs that are not parameters. */
export const INPUT_LABEL: Record<string, string> = {
  "input.capex": "Construction cost (cost tables)",
  "input.opex": "Operating cost (cost tables)",
  ridership: "Ridership (benefit tables / demand run)",
  "input.gdp": "GDP growth from agglomeration (benefit tables)",
};

interface Scope {
  id: string;
  scope: AppraisalRow["scope"];
  name: string;
  mode: string | null;
  color: string;
  lines: AppraisalLine[];
}

/** Purpose: the rows: each shown line, each mode with more than that one line in it, and all lines. */
export function scopes(lines: AppraisalLine[]): Scope[] {
  const modes = [...new Set(lines.map((l) => l.mode))];
  return [
    ...lines
      .filter((l) => l.shown)
      .map((l) => ({
        id: l.id,
        scope: "line" as const,
        name: l.name,
        mode: l.mode,
        color: l.color,
        lines: [l],
      })),
    // A mode of one line and nothing shared would repeat that line's row.
    ...modes
      .filter((m) => {
        const ls = lines.filter((l) => l.mode === m);
        return !(ls.length === 1 && ls[0]!.shown);
      })
      .map((m) => {
        const ls = lines.filter((l) => l.mode === m);
        return {
          id: `mode:${m}`,
          scope: "mode" as const,
          name: m,
          mode: m,
          color: ls.find((l) => l.shown)?.color ?? "#475569",
          lines: ls,
        };
      }),
    { id: "total", scope: "total" as const, name: "All lines", mode: null, color: "#0f172a", lines },
  ];
}

/** Purpose: the median fare revenue of each line and year over the draws (the medium case). */
function medianFares(runs: Record<string, number[]>[]): Record<string, number[]> {
  const out: Record<string, number[]> = {};
  if (!runs.length) return out;
  for (const id of Object.keys(runs[0]!)) {
    const n = runs[0]![id]!.length;
    out[id] = [];
    for (let t = 0; t < n; t++) out[id]!.push(p10p50p90(runs.map((r) => r[id]?.[t] ?? 0))[1]);
  }
  return out;
}

/** Purpose: the parameters the tornado chart varies, with the inputs, for the given lines. */
function tornadoNames(
  lines: AppraisalLine[],
  income: string | null,
  withDemand: boolean,
  prefs: AppraisalInput["prefs"],
): string[] {
  const names = ["input.capex", "input.opex", "ridership", "input.gdp"];
  const biasKey = biasKeyOf(paramValue(DESIGN_STAGE, "*", prefs)[1]);
  const set = carbonSetOf(paramValue(CARBON_SET, "*", prefs)[1]);
  const carbonKeys = new Set<string>(set.value ? [set.value, set.growth] : []);
  for (const key of Object.keys(PARAMS)) {
    if (key.startsWith("appraisal.mca.") || key.startsWith("appraisal.test.")) continue;
    if (key.startsWith("appraisal.discount.social") && key !== socialRateKey(income)) continue;
    if ((RATE_STEPS as readonly string[]).includes(key) && socialRateKey(income) !== SOCIAL_RATES[0])
      continue;
    // The uplifts of the other design stages do not enter the result.
    if ((OPTIMISM_BIAS as readonly string[]).includes(key) && key !== biasKey) continue;
    if ((key.startsWith("appraisal.external.") || key === "appraisal.vot_growth") && !withDemand) continue;
    // Only the carbon value set the project uses enters the result; the settings are not estimates.
    if (key.startsWith("appraisal.carbon.") && !carbonKeys.has(key)) continue;
    if (key === BUILD_CARBON || key === CARBON_SET) continue;
    names.push(key);
  }
  return lines.length ? names : [];
}

/**
 * Purpose: the appraisal of a project: every row's medium case and Monte Carlo percentiles; for all lines the
 * cash flow, the tornado chart, the switching values and the standard tests (09 §3.4).
 * Inputs: the lines and settings; the number of draws and a seed. Output: the appraisal. No side effects.
 */
export function appraise(input: AppraisalInput, draws = 200, seed = 0xa9a1): Appraisal {
  const n = Math.max(20, draws);
  const notes: Note[] = [];
  const rowsOf = scopes(input.lines);
  const maxPeriod = Math.max(1, ...rowsOf.map((s) => timeline(s.lines, central, input.prefs).period));
  // Fare revenue by line and year of operation, one set per draw (the same random numbers as the costs).
  const fareRuns: Record<string, number[]>[] = [];
  const us: ((name: string) => number)[] = [];
  for (let d = 0; d < n; d++) {
    const u = drawNumbers(seed, d);
    us.push(u);
    if (input.fares && input.fares.lines.length) {
      const fd = fareDraw(input.fares, maxPeriod, u);
      fareRuns.push(
        Object.fromEntries(Object.entries(fd.lines).map(([id, ys]) => [id, ys.map((y) => y.net)])),
      );
    }
  }
  const fares0 = input.fares ? medianFares(fareRuns) : null;
  // Fares at the medium case move with ridership, as in the draws.
  const centralFares = (pick: Pick): Record<string, number[]> | null => {
    if (!fares0) return null;
    const out: Record<string, number[]> = {};
    for (const l of input.lines) {
      const f = fares0[l.id];
      if (!f) continue;
      const k = l.annual[1] > 0 ? pick("ridership", l.annual) / l.annual[1] : 1;
      out[l.id] = f.map((v) => v * k);
    }
    return out;
  };
  const run = (lines: AppraisalLine[], pick: Pick, fares: Record<string, number[]> | null, shift?: Shift) => {
    const tl = timeline(lines, pick, input.prefs);
    if (shift?.period) tl.period = Math.max(1, Math.round(shift.period));
    const years = cashFlow(input, lines, pick, fares, tl, shift);
    return { tl, years, result: present(years, pick, input, lines, shift?.rate) };
  };
  const mcPick =
    (u: (name: string) => number): Pick =>
    (name, t) =>
      POLICY.has(name) ? t[1] : triangular(t, u(name));
  const rows: AppraisalRow[] = rowsOf.map((s) => {
    const c = run(s.lines, central, centralFares(central));
    const runs = us.map((u, d) => run(s.lines, mcPick(u), fareRuns[d] ?? null));
    const res = runs.map((r) => r.result);
    const built = runs.map((r) => r.years.reduce((sum, y) => sum + y.construction, 0)).sort((x, y) => x - y);
    const at = (q: number) => {
      const i = q * (built.length - 1);
      const lo = Math.floor(i);
      return built[lo]! + (built[Math.ceil(i)]! - built[lo]!) * (i - lo);
    };
    const rates = (xs: (number | null)[]) => xs.filter((x): x is number => x !== null);
    const err = rates(res.map((r) => r.err));
    const firr = rates(res.map((r) => r.firr));
    const bcrs = rates(res.map((r) => r.bcr));
    const bcrsCore = rates(res.map((r) => r.bcrCore));
    return {
      id: s.id,
      scope: s.scope,
      name: s.name,
      mode: s.mode,
      color: s.color,
      timeline: c.tl,
      central: c.result,
      enpv: p10p50p90(res.map((r) => r.enpv)),
      // A line without costs has no ratio in any draw: NaN shows as "–", not as 0.
      bcr: bcrs.length ? p10p50p90(bcrs) : [NaN, NaN, NaN],
      enpvCore: p10p50p90(res.map((r) => r.enpvCore)),
      bcrCore: bcrsCore.length ? p10p50p90(bcrsCore) : [NaN, NaN, NaN],
      err: p10p50p90(err),
      fnpv: p10p50p90(res.map((r) => r.fnpv)),
      firr: p10p50p90(firr),
      positive: res.filter((r) => r.enpv > 0).length / res.length,
      errShare: err.length / res.length,
      firrShare: firr.length / res.length,
      enpvDraws: res.map((r) => r.enpv),
      capex: [at(0.1), at(0.5), at(0.8), at(0.9)],
    };
  });

  const all = input.lines;
  const base = run(all, central, centralFares(central));
  const withDemand = all.some((l) => l.userDay !== null);
  if (!withDemand) notes.push({ key: "apr.note.noDemand" });
  if (!input.fares) notes.push({ key: "apr.note.noFares" });
  // The service's own emissions need the energy table.
  if (all.some((l) => l.shown && l.service == null)) notes.push({ key: "apr.note.noEnergy" });
  // Tornado: each value at its low and its high, the others at their central.
  const tornado: TornadoBar[] = [];
  for (const name of tornadoNames(all, input.income, withDemand, input.prefs)) {
    const at =
      (i: 0 | 2): Pick =>
      (nm, t) =>
        nm === name ? t[i] : t[1];
    const lo = run(all, at(0), centralFares(at(0))).result.enpv;
    const hi = run(all, at(2), centralFares(at(2))).result.enpv;
    if (Math.abs(hi - lo) < 1e-9 * Math.max(1, Math.abs(base.result.enpv))) continue;
    const p = PARAMS[name];
    const tri = p ? paramValue(name, "*", input.prefs) : null;
    tornado.push({
      name,
      label: p ? p.label : (INPUT_LABEL[name] ?? name),
      low: lo,
      high: hi,
      values: tri ? [tri[0], tri[2]] : [0, 0],
      unit: p ? p.unit : "",
    });
  }
  tornado.sort((a, b) => Math.abs(b.high - b.low) - Math.abs(a.high - a.low));
  // Switching values: how far one item can change before the ENPV reaches 0 (it is linear in each).
  const r = base.result;
  const sw = (id: Switching["id"], label: string, value: number, cost: boolean): Switching => {
    const change = value > 0 ? (cost ? r.enpv / value : -r.enpv / value) : null;
    // A cost would have to fall more than 100 % (or a benefit turn negative): no switching value exists.
    return change !== null && change < -1
      ? { id, label, value, change: null, impossible: true }
      : { id, label, value, change };
  };
  // The carbon price: every year's value moved by one share k, the ENPV being linear in it (World Bank
  // guidance note 2024, section 4.1). ENPV(k) = ENPV + (k − 1) × net climate value.
  const carbonSwitch = (): Switching[] => {
    const set = carbonSetOf(paramValue(CARBON_SET, "*", input.prefs)[1]);
    if (!set.value || Math.abs(r.carbon) < 1e-9) return [];
    const now = paramValue(set.value, "*", input.prefs)[1];
    const k = 1 - r.enpv / r.carbon;
    return [
      {
        id: "carbon",
        label: "Carbon value (net tonnes saved)",
        value: r.carbon,
        change: k >= 0 ? k - 1 : null,
        ...(k < 0 ? { impossible: true } : {}),
        perTonne: { now, at: k >= 0 ? now * k : null },
      },
    ];
  };
  const switching = [
    sw("capex", "Construction cost, renewals and residual value", r.capital, true),
    sw("opex", "Operating cost", r.operating, true),
    sw(
      "demand",
      "Ridership: users' benefit, fares and car-km saved",
      r.user + r.fares + r.external + r.carbonCar,
      false,
    ),
    ...(withDemand ? [sw("user", "Users' benefit (value of time)", r.user, false)] : []),
    sw("gdp", "GDP growth from agglomeration", r.gdp, false),
    ...carbonSwitch(),
  ];
  const cf = centralFares(central);
  const tests: Scenario[] = [
    { id: "base", label: "Medium case", result: r },
    { id: "capex20", label: "Construction cost +20 %", result: run(all, central, cf, { capex: 1.2 }).result },
    { id: "capex40", label: "Construction cost +40 %", result: run(all, central, cf, { capex: 1.4 }).result },
    { id: "demand-20", label: "Ridership −20 %", result: run(all, central, cf, { demand: 0.8 }).result },
    { id: "delay2", label: "Opening 2 years later", result: run(all, central, cf, { delay: 2 }).result },
    { id: "opex10", label: "Operating cost +10 %", result: run(all, central, cf, { opex: 1.1 }).result },
    // Things that move together: ridership growth and the growth of the value of time, both up or both down.
    ...(["high", "low"] as const).map((dir) => {
      const k = dir === "high" ? 1 : -1;
      const growth = {
        ridership: k * paramValue(TEST_GROWTH[0], "*", input.prefs)[1],
        vot: k * paramValue(TEST_GROWTH[1], "*", input.prefs)[1],
      };
      return {
        id: `growth-${dir}`,
        label: dir === "high" ? "High economic growth" : "Low economic growth",
        result: run(all, central, cf, { growth }).result,
      };
    }),
    ((period) => ({
      id: "period-long",
      label: `Appraisal period of ${period} years`,
      result: run(all, central, cf, { period }).result,
      years: period,
    }))(paramValue(TEST_PERIOD, "*", input.prefs)[1]),
    // The result at the discount rates other guides ask for, one rate for every year.
    ...TEST_RATES.map(({ id, key }) => {
      const rate = paramValue(key, "*", input.prefs)[1];
      return {
        id,
        label: `${TEST_RATE_GUIDE[id]}: discount rate ${Number((rate * 100).toFixed(2))} %`,
        result: run(all, central, cf, { rate }).result,
        rate,
      };
    }),
  ];
  return { rows, years: base.years, tornado, switching, tests, draws: n, notes };
}

// ---------------------------------------------------------------------------------------------------------
// Multi-criteria analysis

/** A criterion the planner adds, scored by hand per line. */
export interface OwnCriterion {
  id: string;
  name: string;
  weight: number;
  /** True when a higher score is better. */
  higher: boolean;
  scores: Record<string, number>;
}

/** The appraisal's saved settings (drawing kind `appraisal`); the values are in Project preferences. */
export interface AppraisalDoc {
  criteria?: OwnCriterion[];
}

/** The built-in criteria, scored from the model outputs. */
export const BUILT_IN = [
  { id: "enpv", label: "Economic net present value", higher: true },
  { id: "ridership", label: "Boardings a year", higher: true },
  { id: "jobs", label: "Jobs reachable per resident, gain", higher: true },
  { id: "education", label: "Schools and universities reachable, gain", higher: true },
  { id: "healthcare", label: "Hospitals and clinics reachable, gain", higher: true },
  { id: "construction_cost", label: "Construction cost", higher: false },
] as const;
export type BuiltIn = (typeof BUILT_IN)[number]["id"];

export interface McaLine {
  id: string;
  name: string;
  color: string;
  /** Raw values of the built-in criteria (null when unknown). */
  values: Record<BuiltIn, number | null>;
}

export interface McaCriterion {
  id: string;
  label: string;
  higher: boolean;
  /** Weight as set, and as a share of all weights. */
  weight: number;
  share: number;
  own: boolean;
}

export interface McaResult {
  criteria: McaCriterion[];
  /** Per line: raw value and score 0–100 per criterion, total score, rank (1 best). */
  lines: {
    id: string;
    name: string;
    color: string;
    raw: Record<string, number | null>;
    scores: Record<string, number | null>;
    total: number;
    rank: number;
  }[];
}

/**
 * Purpose: a weighted-sum multi-criteria analysis of the lines: each criterion scored 0–100 between the worst
 * and the best line (100 for all when they are equal; lower is better for costs), weights normalised to add up
 * to 1, and the lines ranked by their weighted score. A line without a value for a criterion scores 0 on it.
 */
export function mca(
  lines: McaLine[],
  doc: AppraisalDoc | null,
  prefs: Record<string, number> | undefined,
): McaResult {
  const crit: (McaCriterion & { raw: (id: string) => number | null })[] = [
    ...BUILT_IN.map((c) => ({
      id: c.id,
      label: c.label,
      higher: c.higher,
      weight: Math.max(0, paramValue(`appraisal.mca.weight.${c.id}`, "*", prefs)[1]),
      share: 0,
      own: false,
      raw: (id: string) => lines.find((l) => l.id === id)?.values[c.id] ?? null,
    })),
    ...(doc?.criteria ?? []).map((c) => ({
      id: `own:${c.id}`,
      label: c.name,
      higher: c.higher,
      weight: Math.max(0, Number.isFinite(c.weight) ? c.weight : 0),
      share: 0,
      own: true,
      raw: (id: string) => {
        const v = c.scores[id];
        return typeof v === "number" && Number.isFinite(v) ? v : null;
      },
    })),
  ];
  const wsum = crit.reduce((s, c) => s + c.weight, 0);
  for (const c of crit) c.share = wsum > 0 ? c.weight / wsum : 0;
  const scored = lines.map((l) => {
    const raw: Record<string, number | null> = {};
    const scores: Record<string, number | null> = {};
    let total = 0;
    for (const c of crit) {
      const v = c.raw(l.id);
      raw[c.id] = v;
      const vs = lines.map((x) => c.raw(x.id)).filter((x): x is number => x !== null);
      if (v === null || !vs.length) {
        scores[c.id] = null;
        continue;
      }
      const lo = Math.min(...vs);
      const hi = Math.max(...vs);
      const s = hi > lo ? (100 * (c.higher ? v - lo : hi - v)) / (hi - lo) : 100;
      scores[c.id] = s;
      total += c.share * s;
    }
    return { id: l.id, name: l.name, color: l.color, raw, scores, total, rank: 0 };
  });
  [...scored].sort((a, b) => b.total - a.total).forEach((x, i) => (x.rank = i + 1));
  return {
    criteria: crit.map((c) => ({
      id: c.id,
      label: c.label,
      higher: c.higher,
      weight: c.weight,
      share: c.share,
      own: c.own,
    })),
    lines: scored,
  };
}

/** Purpose: a stable random id for a new criterion. */
export function newId(): string {
  return Math.floor(seeded(Date.now() >>> 0)() * 2 ** 32).toString(36);
}

/** Purpose: the yearly ridership change the fare revenue table uses for a mode. */
export function ridershipGrowth(mode: string, own: Record<string, number> | undefined): number {
  return fareValue("fare.ridership_growth", own, mode)[1];
}

/** Purpose: the Appraisal settings of the Tables tab, by group, in the order a planner thinks about them. */
export function appraisalSettingGroups(income: string | null): { title: MessageKey; keys: string[] }[] {
  return [
    {
      title: "apr.group.timeline",
      keys: ["appraisal.build_years", "appraisal.period_years"],
    },
    {
      title: "apr.group.discounting",
      keys: [
        socialRateKey(income),
        ...SOCIAL_RATES.filter((k) => k !== socialRateKey(income)),
        ...RATE_STEPS,
        "appraisal.discount.financial",
        "appraisal.conversion_factor",
      ],
    },
    {
      title: "apr.group.testRates",
      keys: [...TEST_GROWTH, TEST_PERIOD, ...TEST_RATES.map((r) => r.key)],
    },
    {
      title: "apr.group.bcr",
      keys: [BCR_NET, MCA_CORE, ...VFM_FROM],
    },
    {
      title: "apr.group.optimismBias",
      keys: [DESIGN_STAGE, ...OPTIMISM_BIAS],
    },
    {
      title: "apr.group.lives",
      keys: ["appraisal.life.civil", "appraisal.life.systems", "appraisal.life.vehicles"],
    },
    {
      title: "apr.group.benefits",
      keys: ["appraisal.vot_growth", ...EXTERNAL.map((k) => `appraisal.external.${k}`)],
    },
    {
      title: "apr.group.transfer",
      keys: EXTERNAL.map((k) => TRANSFER[k]),
    },
    {
      title: "apr.group.carbon",
      keys: [
        CARBON_SET,
        START_YEAR,
        ...CARBON_SETS.flatMap((c) => (c.value ? [c.value, c.growth] : [])),
        CAR_CO2E,
        GRID_DECLINE,
        BUS_AIR,
      ],
    },
    {
      title: "apr.group.buildCarbon",
      keys: [BUILD_CARBON, ...BUILD_KINDS.map((k) => `appraisal.build_carbon.${k}`)],
    },
  ];
}
