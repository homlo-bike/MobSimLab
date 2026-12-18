/**
 * The appraisal of a project (ADR-0045, 09-planning-models §3.2–3.4): construction and operating costs from the
 * cost tables, fare revenue from the fare revenue table, the users' benefit and the vehicle-km saved by previous mode from the demand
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
import { p10p50p90, paramValue as benefitValue, seeded, triangular, type Triple } from "../benefits/params";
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
  "appraisal.equity.count",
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
  "appraisal.time_benefit.method",
  "appraisal.shadow_exchange_rate_factor",
  "appraisal.affordability.trips_month",
  "appraisal.forecast_correction",
  "appraisal.shadow_wage_factor",
  "appraisal.test.ridership_past_rail",
  "appraisal.contingency.by_stage",
  "appraisal.contingency.p50.strategic",
  "appraisal.contingency.p90.strategic",
  "appraisal.contingency.p50.concept",
  "appraisal.contingency.p90.concept",
  "appraisal.contingency.p50.pre_tender",
  "appraisal.contingency.p90.pre_tender",
  "appraisal.health.count",
  "appraisal.crowding.count",
  "appraisal.reliability.count",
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

/**
 * What riders of the new lines used before (#313, #335): the modes whose vehicle-km they no longer travel,
 * existing buses and trains (which keep running, so nothing is saved), walking or cycling, and new trips.
 */
export const PREV_MODES = ["car", "minibus", "motorcycle", "three_wheeler", "bus", "walk", "new"] as const;
export type PrevMode = (typeof PREV_MODES)[number];

/** The previous modes with vehicles of their own, whose km the riders save. */
export const PREV_VEHICLES = ["car", "minibus", "motorcycle", "three_wheeler"] as const;
export type PrevVehicle = (typeof PREV_VEHICLES)[number];

/** World Bank regions with a default split of previous modes (the library's keys are lower case). */
export const REGIONS = ["EAS", "ECS", "LCN", "MEA", "NAC", "SAS", "SSF"] as const;

/** Purpose: the key of a region's share of a previous mode. */
export function prevShareKey(region: string, m: PrevMode): string {
  return `appraisal.prev.share.${region.toLowerCase()}.${m}`;
}

/** Purpose: the region whose shares apply: the country's World Bank region when the library has one. */
export function regionOf(country: CountryFacts | null | undefined): string | null {
  const r = country?.region?.toUpperCase();
  return r && (REGIONS as readonly string[]).includes(r) ? r : null;
}

/** People per vehicle of each previous mode with a vehicle. */
export const PREV_OCCUPANCY = (m: PrevVehicle) => `appraisal.prev.occupancy.${m}`;

/** Greenhouse gases of a vehicle-km of each previous mode (the car's is the car's own value). */
export const PREV_CO2E = (m: PrevVehicle) => (m === "car" ? CAR_CO2E : `appraisal.prev.co2e.${m}`);

/** An external cost of a vehicle-km of a previous mode relative to a car-km (1 for the car). */
export const PREV_EXTERNAL = (m: Exclude<PrevVehicle, "car">, k: External) =>
  `appraisal.prev.external.${m}.${k}`;

/** Door-to-door speed of each previous mode except new trips, for the time saving by previous mode. */
export const PREV_SPEED = (m: Exclude<PrevMode, "new">) => `appraisal.prev.speed.${m}`;

/** The previous modes with a fare the riders no longer pay. */
export const PREV_FARED = ["minibus", "three_wheeler", "bus"] as const;

/** The project setting for the users' time benefit: 1 the demand run's, 2 from the previous modes. */
export const TIME_METHOD = "appraisal.time_benefit.method";

/** How far the country's road deaths per person raise the cost of accidents. */
export const ROAD_DEATHS = "appraisal.road_deaths.elasticity";

/** The shadow exchange rate factor on the imported share of costs. */
export const SERF = "appraisal.shadow_exchange_rate_factor";

/** The planner's factor on the ridership forecast (#302): 1 keeps it. */
export const FORECAST_CORRECTION = "appraisal.forecast_correction";

/** Ridership in the first, second and third year of operation as a share of the full ridership (#302). */
export const RAMP_UP = [
  "appraisal.ramp_up.year1",
  "appraisal.ramp_up.year2",
  "appraisal.ramp_up.year3",
] as const;

/** The share below the forecast that the "ridership as in past rail projects" test takes off, by mode (#302). */
export const PAST_RAIL = "appraisal.test.ridership_past_rail";

/** The economic cost of labour over the wage paid (#303): 1 counts labour at the wage. */
export const SHADOW_WAGE = "appraisal.shadow_wage_factor";

/** The labour share of each class of spending, which the shadow wage factor applies to (#303). */
export const LABOUR_SHARE: Record<"civil" | "systems" | "vehicles" | "operating", string> = {
  civil: "appraisal.labour_share.civil",
  systems: "appraisal.labour_share.systems",
  vehicles: "appraisal.labour_share.vehicles",
  operating: "appraisal.labour_share.operating",
};

/** Trips a month of a daily commute, for affordability. */
export const TRIPS_MONTH = "appraisal.affordability.trips_month";

/** The stimulated economy's share of each class of spending that stays in the country (benefit tables). */
export const DOMESTIC: Record<"civil" | "systems" | "vehicles" | "operating", string> = {
  civil: "benefit.domestic_share.civil",
  systems: "benefit.domestic_share.systems",
  vehicles: "benefit.domestic_share.vehicles",
  operating: "benefit.domestic_share.operating",
};

/** The project setting for the health benefit of walking to public transport (#305): 1 counted, 0 left out. */
export const HEALTH_COUNT = "appraisal.health.count";

/** The values of the health benefit (WHO HEAT, TAG A4.1), in the order the settings show them. */
export const HEALTH = {
  rr: "appraisal.health.rr_walk",
  cap: "appraisal.health.rr_cap",
  mortality: "appraisal.health.mortality",
  trips: "appraisal.health.trips_per_walker",
  vsl: "appraisal.health.vsl",
} as const;

/** The minutes of walking a week the relative risk of HEAT is given for. */
export const HEAT_MINUTES_WEEK = 168;

/** Fuel duty per litre and a car's fuel per km, for the fuel tax the government loses (#305). */
export const FUEL_DUTY = "appraisal.fuel_tax.duty";
export const FUEL_PER_KM = "appraisal.fuel_tax.litres_per_km";

/** The project settings for the crowding and reliability benefits against the base scenario (#304). */
export const CROWDING_COUNT = "appraisal.crowding.count";
export const RELIABILITY_COUNT = "appraisal.reliability.count";

/** The values of the reliability benefit (TAG A1.3, 6.5). */
export const RELIABILITY = {
  ratio: "appraisal.reliability.ratio",
  lateness: "appraisal.reliability.lateness_factor",
} as const;

/** The demand model's weight of a minute on board by load factor, which the crowding benefit shares. */
export const CROWDING_CURVE = {
  start: "demand.transit.crowding.start_load_factor",
  full: "demand.transit.crowding.full_multiplier",
  max: "demand.transit.crowding.max_multiplier",
} as const;

/**
 * Purpose: the weight of a minute on board at a load factor (riders over places), as the demand model weighs
 * it (worker `demand/transit.py` `crowding_weight`): 1 up to the start load factor, a straight line to the
 * full weight at a load factor of 1, at most the highest weight.
 */
export function crowdingWeight(loadFactor: number, start: number, full: number, max: number): number {
  const s = Math.min(start, 0.99);
  const top = Math.max(1, max);
  if (!(loadFactor > s)) return 1;
  return Math.min(top, Math.max(1, 1 + ((full - 1) * (loadFactor - s)) / (1 - s)));
}

/** A line's system test in one design, as the crowding and reliability benefits see it (#304). */
export interface LineTest {
  /** Boardings in the tested period. */
  boardings: number;
  /** Standard deviation of lateness in the tested period, s (TAG A1.3, 6.5). */
  sdLateS: number;
  /** For each link and hour of the period: the riders' hours on board, and riders over places. */
  links: [number, number][];
}

/**
 * Purpose: the extra hours on board a rider feels from crowding in a test, on average: the riders' hours on
 * each link and hour times the weight above 1, over the boardings. 0 without boardings.
 */
export function crowdHoursPerRider(t: LineTest, start: number, full: number, max: number): number {
  if (!(t.boardings > 0)) return 0;
  let extra = 0;
  for (const [hours, lf] of t.links) extra += hours * (crowdingWeight(lf, start, full, max) - 1);
  return extra / t.boardings;
}

/** US GDP deflator, 2023 over 2021 (BEA, 2017 = 100: 122.4 and 110.2): 2021 international $ to 2023. */
export const PPP_2021_TO_2023 = 1.111;

/** What the appraisal knows of the project's country; null where no source has a value. */
export interface CountryFacts {
  /** GDP per head at PPP of the country and of the European Union, on the same base. */
  gdpPpp: number | null;
  gdpPppEu: number | null;
  /** The grid's emission intensity the new service's electricity is counted with (kg CO2e per kWh). */
  grid: number;
  /** Where the grid's intensity comes from: the project's own value, the country's data, or the library. */
  gridFrom: "project" | "country" | "library";
  /** World Bank region code (EAS, ECS, LCN, MEA, NAC, SAS, SSF), for the default previous modes. */
  region?: string | null;
  /** Road deaths per 100,000 people of the country and of the EU (WHO estimates). */
  roadDeaths?: number | null;
  roadDeathsEu?: number | null;
  /** Households' consumption per person a year at PPP (2021 international $), and its shares by fifth (%). */
  consumptionPpp?: number | null;
  quintiles?: number[] | null;
  /**
   * Adult mortality (probability of dying between 15 and 60 per 1,000 adults, men and women averaged) of the
   * country and of the United Kingdom, whose death rates the library's mortality comes from (#305).
   */
  adultMortality?: number | null;
  adultMortalityUk?: number | null;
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

/** The project setting for contingency by design stage (#332): 0 the cost tables' one range, 1 by stage. */
export const CONTINGENCY_BY_STAGE = "appraisal.contingency.by_stage";

/** The Evans & Peck stages the app's design stages 1 to 3 are taken as, for the contingency shares. */
export const CONTINGENCY_STAGES = ["strategic", "concept", "pre_tender"] as const;

/**
 * Purpose: the contingency of the project's design stage when the setting asks for it (#332): the stage and
 * the shares of the infrastructure at the 10th, 50th and 90th percentile. The P50 and P90 are the library's
 * (or the project's own); the P10 follows from a lognormal spread through them (P50² ÷ P90).
 * Inputs: the project's values. Output: null when contingency by stage is off. No side effects.
 */
export function stageContingency(
  prefs: Record<string, number> | undefined,
): { stage: (typeof CONTINGENCY_STAGES)[number]; shares: Triple } | null {
  if (paramValue(CONTINGENCY_BY_STAGE, "*", prefs)[1] < 0.5) return null;
  const stage = CONTINGENCY_STAGES[designStage(paramValue(DESIGN_STAGE, "*", prefs)[1]) - 1]!;
  const p50 = Math.max(0, paramValue(`appraisal.contingency.p50.${stage}`, "*", prefs)[1]);
  const p90 = Math.max(p50, paramValue(`appraisal.contingency.p90.${stage}`, "*", prefs)[1]);
  return { stage, shares: [p90 > 0 ? (p50 * p50) / p90 : 0, p50, p90] };
}

/** Purpose: the standard normal quantile of u in (0, 1) (Acklam's rational approximation, error below 1.2e-9). */
export function normalQuantile(u: number): number {
  const p = Math.min(1 - 1e-12, Math.max(1e-12, u));
  const a = [
    -39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716,
    2.506628277459239,
  ];
  const b = [
    -54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572,
  ];
  const c = [
    -0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968,
    2.938163982698783,
  ];
  const d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
  const lo = 0.02425;
  if (p < lo) {
    const q = Math.sqrt(-2 * Math.log(p));
    return (
      (((((c[0]! * q + c[1]!) * q + c[2]!) * q + c[3]!) * q + c[4]!) * q + c[5]!) /
      ((((d[0]! * q + d[1]!) * q + d[2]!) * q + d[3]!) * q + 1)
    );
  }
  if (p > 1 - lo) return -normalQuantile(1 - p);
  const q = p - 0.5;
  const r = q * q;
  return (
    ((((((a[0]! * r + a[1]!) * r + a[2]!) * r + a[3]!) * r + a[4]!) * r + a[5]!) * q) /
    (((((b[0]! * r + b[1]!) * r + b[2]!) * r + b[3]!) * r + b[4]!) * r + 1)
  );
}

/**
 * Purpose: a draw of the contingency by design stage: lognormal with its median at the middle value and its
 * 90th percentile at the high one, so the P50 and P90 follow the stage (a triangular range cannot reach a P90
 * three times the P50, as the strategic stage asks). Inputs: P10, P50, P90 and a random number in (0, 1).
 */
export function lognormalDraw(t: Triple, u: number): number {
  if (!(t[1] > 0) || !(t[2] > t[1])) return t[1];
  const sigma = Math.log(t[2] / t[1]) / 1.2815515655446004;
  return t[1] * Math.exp(sigma * normalQuantile(u));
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
  /** Car vehicle-km a weekday the line saves (null without a run): used when no previous modes apply. */
  carKmDay: number | null;
  /**
   * The line's riders on a weekday from the demand run (absent or null: a run from before #313): trips, their
   * person-km by road, their door-to-door hours on public transport, and the run's value of time an hour.
   */
  riders?: { trips: number; personKm: number; hours: number; votHour: number; walkMin?: number } | null;
  /**
   * The trips a weekday that would go by car without public transport and the minutes they walk to, between
   * and from the stops (#305); absent or null: a run from before the health benefit.
   */
  carWalk?: { trips: number; minutes: number } | null;
  /**
   * The line's system test in this design and in the base scenario, and the value of time an hour (#304), for
   * the crowding and reliability benefits; absent or null: no base scenario, or the line is not in both tests.
   */
  vsBase?: { scheme: LineTest; base: LineTest; votHour: number } | null;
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
  /**
   * Why no line has a comparison with the base scenario for crowding and reliability (#304): `none` no base
   * scenario picked, `noTest` no system test of it or of this design, `period` the two tests cover different
   * periods, `noLines` no line in both, `noVot` no value of time (no demand run); absent: compared.
   */
  base?: "none" | "noTest" | "period" | "noLines" | "noVot" | null;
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
 * Purpose: the factor on the library's deaths a year per walker for the country: its adult mortality ÷ the
 * United Kingdom's (the library's rates are England's). 1 when either is unknown or the project set its own
 * mortality (which is the country's already).
 */
export function mortalityFactor(input: CountryInput): number {
  const c = input.country;
  if (!c || !(c.adultMortality && c.adultMortality > 0) || !(c.adultMortalityUk && c.adultMortalityUk > 0))
    return 1;
  if (ownValue(input.prefs, HEALTH.mortality)) return 1;
  return c.adultMortality / c.adultMortalityUk;
}

/**
 * Purpose: the factor that transfers the European value of a statistical life to the project's country, with
 * the income elasticity of the accident cost (most of which is that value). 1 when either GDP is unknown or
 * the project set its own value.
 */
export function vslFactor(pick: Pick, input: CountryInput): number {
  const c = input.country;
  if (!c || !(c.gdpPpp && c.gdpPpp > 0) || !(c.gdpPppEu && c.gdpPppEu > 0)) return 1;
  if (ownValue(input.prefs, HEALTH.vsl)) return 1;
  const e = pick(TRANSFER.accidents, paramValue(TRANSFER.accidents, "*", input.prefs));
  return (c.gdpPpp / c.gdpPppEu) ** e;
}

/**
 * Purpose: the health benefit of walking (#305, WHO HEAT; TAG A4.1 section 3) a year, in deaths prevented,
 * for trips that switch from car and the minutes they walk on a weekday. The trips are made by
 * trips ÷ (trips per walker) people, each walking (minutes ÷ walkers) a weekday on `days` weekdays a year;
 * each one's risk of dying falls by (1 − RR) × weekly minutes ÷ 168, at most by 1 − the cap.
 * Inputs: trips and minutes a weekday, weekday equivalents a year, how to pick the values, the project.
 * Output: deaths prevented a year. No side effects.
 */
export function deathsPrevented(
  trips: number,
  minutes: number,
  days: number,
  pick: Pick,
  input: CountryInput,
): number {
  if (!(trips > 0) || !(minutes > 0) || !(days > 0)) return 0;
  const v = (k: string) => pick(k, paramValue(k, "*", input.prefs));
  const perWalker = Math.max(0.1, v(HEALTH.trips));
  const walkers = trips / perWalker;
  const week = ((minutes / walkers) * days) / (365.25 / 7);
  const rr = Math.min(1, Math.max(0, v(HEALTH.rr)));
  const cap = Math.min(1, Math.max(0, v(HEALTH.cap)));
  const fall = Math.min(1 - cap, ((1 - rr) * week) / HEAT_MINUTES_WEEK);
  return walkers * Math.max(0, v(HEALTH.mortality)) * mortalityFactor(input) * fall;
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
 * Purpose: the shares of the riders' previous modes, scaled to add up to 1: the library's for the country's
 * World Bank region, each replaced by the project's own value where it set one. Null without a region (the
 * appraisal then counts the demand run's car-km saved, as before #313).
 * Inputs: how to pick the values, the project. Output: mode → share. No side effects.
 */
export function prevShares(pick: Pick, input: CountryInput): Record<PrevMode, number> | null {
  const region = regionOf(input.country);
  if (!region) return null;
  const raw = PREV_MODES.map((m) => {
    const key = prevShareKey(region, m);
    return Math.max(0, pick(key, paramValue(key, "*", input.prefs)));
  });
  const sum = raw.reduce((a, b) => a + b, 0);
  return Object.fromEntries(PREV_MODES.map((m, i) => [m, sum > 0 ? raw[i]! / sum : 0])) as Record<
    PrevMode,
    number
  >;
}

/**
 * Purpose: the factor on the cost of accidents for the country's road deaths: (deaths per 100,000 people of
 * the country ÷ the EU's) to the power of the project's elasticity. 1 when either is unknown or the project
 * set its own value of accidents (which is the country's already).
 */
export function deathsFactor(pick: Pick, input: CountryInput): number {
  const c = input.country;
  if (!c || !(c.roadDeaths && c.roadDeaths > 0) || !(c.roadDeathsEu && c.roadDeathsEu > 0)) return 1;
  if (ownValue(input.prefs, "appraisal.external.accidents")) return 1;
  return (c.roadDeaths / c.roadDeathsEu) ** pick(ROAD_DEATHS, paramValue(ROAD_DEATHS, "*", input.prefs));
}

/**
 * Purpose: what riders save a weekday by previous mode for the lines with riders from the demand run: trips,
 * vehicle-km, tonnes CO2e and fares no longer paid (project currency), at the medium values. Null without a
 * run that gives riders or without previous modes.
 */
export function previousModes(
  input: AppraisalInput,
  lines: AppraisalLine[],
):
  | { mode: PrevMode; trips: number; vehicleKm: number | null; co2eKg: number | null; fares: number | null }[]
  | null {
  const shares = prevShares(central, input);
  const withRiders = lines.filter((l) => l.riders);
  if (!shares || !withRiders.length) return null;
  const trips = withRiders.reduce((s, l) => s + l.riders!.trips, 0);
  const km = withRiders.reduce((s, l) => s + l.riders!.personKm, 0);
  const v = (key: string) => paramValue(key, "*", input.prefs)[1];
  return PREV_MODES.map((m) => {
    const vehicle = (PREV_VEHICLES as readonly string[]).includes(m) ? (m as PrevVehicle) : null;
    const vkm = vehicle ? (km * shares[m]) / Math.max(1e-6, v(PREV_OCCUPANCY(vehicle))) : null;
    const fared = (PREV_FARED as readonly string[]).includes(m);
    return {
      mode: m,
      trips: trips * shares[m],
      vehicleKm: vkm,
      co2eKg: vehicle && vkm !== null ? vkm * v(PREV_CO2E(vehicle)) : null,
      fares: fared ? trips * shares[m] * v(`appraisal.prev.fare.${m}`) * input.perIntl : null,
    };
  });
}

/** What a daily commute on the new lines costs against the income of each fifth of the population. */
export interface Affordability {
  /** The average single fare on the lines, weighted by their riders (project currency). */
  fare: number;
  trips: number;
  /** Fare × trips a month. */
  monthly: number;
  /** Households' consumption per person a month of each fifth, poorest first (project currency). */
  income: number[];
  /** The monthly cost as a share of each fifth's consumption per person. */
  share: number[];
}

/**
 * Purpose: affordability (#313): the monthly cost of a daily commute on the fare revenue table's single
 * fares as a share of consumption per person in each fifth of the population (World Bank: households'
 * consumption per person at PPP times each fifth's income share × 5). Null without fares, consumption or
 * income shares. Inputs: the appraisal input. Output: the costs and shares. No side effects.
 */
export function affordability(input: AppraisalInput): Affordability | null {
  const c = input.country;
  if (!input.fares || !input.fares.lines.length || !c?.consumptionPpp || !c.quintiles?.length) return null;
  // Every fare value at its medium: the random number that the triangular draw maps to it.
  const own = input.fares.own;
  const draw = fareDraw(input.fares, 1, (name) => {
    const [key, mode] = name.split("|");
    if (!mode) return 0.5;
    const t = fareValue(key!, own, mode);
    return t[2] > t[0] ? (t[1] - t[0]) / (t[2] - t[0]) : 0.5;
  });
  let w = 0;
  let sum = 0;
  for (const l of input.fares.lines) {
    const f = draw.fares[l.id];
    const r = draw.lines[l.id]?.[0]?.riders ?? 0;
    if (!f) continue;
    sum += f.single * Math.max(r, 1e-9);
    w += Math.max(r, 1e-9);
  }
  if (!(w > 0) || !(sum > 0)) return null;
  const fare = sum / w;
  const trips = paramValue(TRIPS_MONTH, "*", input.prefs)[1];
  const monthly = fare * trips;
  const perPerson = (c.consumptionPpp * PPP_2021_TO_2023 * input.perIntl) / 12;
  const income = c.quintiles.map((q) => (perPerson * q * 5) / 100);
  return { fare, trips, monthly, income, share: income.map((i) => (i > 0 ? monthly / i : NaN)) };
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
  /** Each line's ridership below the forecast by its mode's share in past rail projects (#302). */
  pastRail?: boolean;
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
  /** Air pollution, noise, accidents and congestion of the vehicle-km saved, less the new diesel buses' air pollution. */
  external: number;
  /** The climate value of the vehicle-km saved (cars, or every previous mode with a vehicle). */
  carbonCar: number;
  /** The health benefit of walking to public transport (#305): 0 when it is left out. */
  health: number;
  /** Less crowding and a more reliable service than in the base scenario (#304): 0 without one or left out. */
  crowding: number;
  reliability: number;
  /**
   * The fuel tax the government loses on the car-km saved (#305): a transfer, so not in the ENPV; a cost to
   * the public budget in the ratio to the net cost to government.
   */
  fuelTax: number;
  /** The climate cost of the new service's electricity and fuel (a positive number, taken off). */
  carbonService: number;
  /** The climate cost of building the line (positive, taken off; 0 when it is left out). */
  carbonBuild: number;
  /** The net climate value: vehicle-km saved less the service and the construction. */
  carbon: number;
  /** Tonnes CO2e: saved by the car-km, emitted by the service and by construction, over the period. */
  tonnes: Tonnes;
  gdp: number;
  /** Construction, renewals less residual value, with the optimism bias uplift. */
  capital: number;
  /** The part of `capital` that is the optimism bias uplift (the base estimate is the rest). */
  uplift: number;
  operating: number;
  /** The imported share of capital and operation at the shadow exchange rate, beyond the official one. */
  shadow: number;
  /**
   * The same costs at the prices paid (financial), discounted at the social rate for the side-by-side view:
   * construction and renewals less residual value without the optimism bias uplift, and operation.
   */
  capitalFin: number;
  operatingFin: number;
  /** The shadow wage's change to the economic costs (in capital, uplift and operating): negative below 1. */
  wage: number;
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
  /** Economic cost of the imported share of construction, renewals less value left and operation at the shadow exchange rate, beyond the official one (0 at a factor of 1). */
  shadow: number;
  /**
   * The labour share (#303) of construction and renewals less the value left without the uplift, of the
   * uplift, and of operation, at the prices paid.
   */
  labourCapital: number;
  labourUplift: number;
  labourOperating: number;
  user: number;
  fares: number;
  external: number;
  /** Health benefit of walking to public transport (#305) and fuel tax lost on the car-km saved (a transfer). */
  health: number;
  fuelTax: number;
  /** Crowding and reliability against the base scenario (#304). */
  crowding: number;
  reliability: number;
  /** Climate value of the vehicle-km saved, cost of the service's and of construction's emissions (positive). */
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
    // Horner's rule in 1 / (1 + r): one multiply a year instead of a power (the rate of return calls this
    // some 30 times for each of the Monte Carlo draws).
    const x = 1 / (1 + r);
    for (let t = flow.length - 1; t >= 0; t--) s = s * x + flow[t]!;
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

const CLASSES = ["civil", "systems", "vehicles", "contingency", "land"] as const;

/** The class whose life, labour share and spending in the country a class of construction takes. */
const LIKE = (c: Exclude<(typeof CLASSES)[number], "land">) => (c === "contingency" ? "civil" : c);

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
      shadow: 0,
      labourCapital: 0,
      labourUplift: 0,
      labourOperating: 0,
      user: 0,
      fares: 0,
      external: 0,
      health: 0,
      fuelTax: 0,
      crowding: 0,
      reliability: 0,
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
  // The planner's correction of the forecast scales ridership in every case.
  const demandK =
    (shift.demand ?? 1) * Math.max(0, pick(FORECAST_CORRECTION, paramValue(FORECAST_CORRECTION, "*", prefs)));
  // Ramp-up: the share of the full ridership in each of the first years of operation.
  const ramp = RAMP_UP.map((k) => Math.min(1, Math.max(0, pick(k, paramValue(k, "*", prefs)))));
  const vot =
    pick("appraisal.vot_growth", paramValue("appraisal.vot_growth", "*", prefs)) + (shift.growth?.vot ?? 0);
  const more = shift.growth?.ridership ?? 0;
  // The European values of a car-km, each scaled to the country by its income; accidents also by its road deaths.
  const deaths = deathsFactor(pick, input);
  const extCar = Object.fromEntries(
    EXTERNAL.map((k) => {
      const key = `appraisal.external.${k}`;
      const v = pick(key, paramValue(key, "*", prefs)) * transferFactor(k, pick, input);
      return [k, k === "accidents" ? v * deaths : v];
    }),
  ) as Record<External, number>;
  const extPer = EXTERNAL.reduce((s, k) => s + extCar[k], 0);
  // What riders used before: the vehicle-km, external costs and emissions of each previous mode.
  const shares = prevShares(pick, input);
  // Per person-km of the riders: the vehicle-km they no longer travel, its external costs and its kg CO2e.
  const perPersonKm = shares
    ? PREV_VEHICLES.reduce(
        (acc, m) => {
          const occ = Math.max(1e-6, pick(PREV_OCCUPANCY(m), paramValue(PREV_OCCUPANCY(m), "*", prefs)));
          const vkm = shares[m] / occ;
          const ext = EXTERNAL.reduce((s, k) => {
            if (m === "car") return s + extCar[k];
            return s + extCar[k] * pick(PREV_EXTERNAL(m, k), paramValue(PREV_EXTERNAL(m, k), "*", prefs));
          }, 0);
          const kg = pick(PREV_CO2E(m), paramValue(PREV_CO2E(m), "*", prefs));
          return { ext: acc.ext + vkm * ext, kg: acc.kg + vkm * kg };
        },
        { ext: 0, kg: 0 },
      )
    : null;
  // The users' time benefit from the previous modes: each one's door-to-door time less the new line's.
  const timeFromShares =
    shares !== null && Math.round(pick(TIME_METHOD, paramValue(TIME_METHOD, "*", prefs))) === 2;
  const hoursPerKm = shares
    ? PREV_MODES.reduce((s, m) => {
        if (m === "new") return s;
        const v = Math.max(0.1, pick(PREV_SPEED(m), paramValue(PREV_SPEED(m), "*", prefs)));
        return s + shares[m] / v;
      }, 0)
    : 0;
  // The shadow exchange rate on the imported share of each class of spending.
  const serf = pick(SERF, paramValue(SERF, "*", prefs));
  const shadowK = (c: keyof typeof DOMESTIC) => {
    if (serf === 1) return 0;
    const d = Math.min(1, Math.max(0, pick(DOMESTIC[c], benefitValue(DOMESTIC[c], "*", prefs))));
    return (1 - d) * (serf - 1);
  };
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
  // Health (#305): deaths prevented a year times the value of a statistical life, in the project's currency.
  const countHealth = pick(HEALTH_COUNT, paramValue(HEALTH_COUNT, "*", prefs)) >= 0.5;
  const vsl = countHealth
    ? Math.max(0, pick(HEALTH.vsl, paramValue(HEALTH.vsl, "*", prefs))) * vslFactor(pick, input)
    : 0;
  // Crowding and reliability against the base scenario (#304): the demand model's crowding weights, and the
  // spread of lateness at the reliability ratio times the lateness factor (TAG A1.3, 6.5).
  const countCrowd = pick(CROWDING_COUNT, paramValue(CROWDING_COUNT, "*", prefs)) >= 0.5;
  const countRel = pick(RELIABILITY_COUNT, paramValue(RELIABILITY_COUNT, "*", prefs)) >= 0.5;
  const curve = countCrowd
    ? ([CROWDING_CURVE.start, CROWDING_CURVE.full, CROWDING_CURVE.max].map((k) =>
        pick(k, paramValue(k, "*", prefs)),
      ) as [number, number, number])
    : null;
  const ratio = countRel
    ? Math.max(0, pick(RELIABILITY.ratio, paramValue(RELIABILITY.ratio, "*", prefs)))
    : 0;
  // Fuel tax lost a car-km (a transfer): duty per litre × litres per km, in the project's currency.
  const dutyPerKm =
    Math.max(0, pick(FUEL_DUTY, paramValue(FUEL_DUTY, "*", prefs))) *
    Math.max(0, pick(FUEL_PER_KM, paramValue(FUEL_PER_KM, "*", prefs))) *
    input.perIntl;
  const carOcc = shares
    ? Math.max(1e-6, pick(PREV_OCCUPANCY("car"), paramValue(PREV_OCCUPANCY("car"), "*", prefs)))
    : 1;
  for (const l of lines) {
    const life = (c: Exclude<(typeof CLASSES)[number], "land">) =>
      Math.max(1, pick(`appraisal.life.${LIKE(c)}`, paramValue(`appraisal.life.${LIKE(c)}`, l.mode, prefs)));
    // Early estimates run low: the uplift of the design stage raises construction and renewals.
    const bias = Math.max(0, pick(biasKey, paramValue(biasKey, l.mode, prefs)));
    for (const c of CLASSES) {
      // Contingency by design stage and land (#333) have draws of their own; otherwise contingency is part of
      // the civil works.
      const spent =
        c === "contingency" ? l.spending.contingency : c === "land" ? l.spending.land : l.spending[c];
      if (!spent) continue;
      const draw = c === "contingency" ? "input.contingency" : c === "land" ? "input.land" : "input.capex";
      const base = pick(draw, spent) * capexK;
      if (!(base > 0)) continue;
      const cost = base * (1 + bias);
      const extra = base * bias;
      if (c === "land") {
        // Land is bought during the works, all in the country and with no labour, never renewed, and keeps its
        // value: the whole of it comes back as residual value in the last year.
        for (let t = 0; t < build; t++) {
          years[t]!.construction += cost / build;
          years[t]!.uplift += extra / build;
        }
        years[years.length - 1]!.residual += cost;
        years[years.length - 1]!.uplift -= extra;
        continue;
      }
      const like = LIKE(c);
      const sk = shadowK(like);
      const lk = Math.min(
        1,
        Math.max(0, pick(LABOUR_SHARE[like], paramValue(LABOUR_SHARE[like], l.mode, prefs))),
      );
      for (let t = 0; t < build; t++) {
        years[t]!.construction += cost / build;
        years[t]!.uplift += extra / build;
        years[t]!.shadow += (sk * cost) / build;
        years[t]!.labourCapital += (lk * base) / build;
        years[t]!.labourUplift += (lk * extra) / build;
      }
      const L = life(c);
      // Bought at the start of operation year 1, then again every L years.
      let bought = 1;
      for (let s = 1 + L; s <= tl.period; s += L) {
        const at = Math.floor(s);
        years[build + at - 1]!.renewals += cost;
        years[build + at - 1]!.uplift += extra;
        years[build + at - 1]!.shadow += sk * cost;
        years[build + at - 1]!.labourCapital += lk * base;
        years[build + at - 1]!.labourUplift += lk * extra;
        bought = at;
      }
      const left = L - (tl.period - bought + 1);
      if (left > 0) {
        years[years.length - 1]!.residual += (cost * left) / L;
        years[years.length - 1]!.uplift -= (extra * left) / L;
        years[years.length - 1]!.shadow -= (sk * cost * left) / L;
        years[years.length - 1]!.labourCapital -= (lk * base * left) / L;
        years[years.length - 1]!.labourUplift -= (lk * extra * left) / L;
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
    const opexShadow = shadowK("operating") * opex;
    const opexLabour =
      Math.min(
        1,
        Math.max(0, pick(LABOUR_SHARE.operating, paramValue(LABOUR_SHARE.operating, l.mode, prefs))),
      ) * opex;
    // The past rail projects test: the line's mode's share below the forecast.
    const lineK = shift.pastRail ? 1 - Math.min(1, Math.max(0, paramValue(PAST_RAIL, l.mode, prefs)[1])) : 1;
    // Riders split by previous mode when the run gives them and a region's shares apply.
    const riders = perPersonKm && l.riders ? l.riders : null;
    const ridersK = l.annual[1] > 0 ? pick("ridership", l.annual) / l.annual[1] : 1;
    const gdp = pick("input.gdp", l.gdp);
    // The walking of trips that switch from car, a weekday: the riders' walking times the car's share of the
    // previous modes, else the run's own count of trips that would drive.
    const walk =
      riders && riders.walkMin !== undefined
        ? { trips: riders.trips * shares!.car, minutes: riders.walkMin * shares!.car }
        : !riders && l.carWalk
          ? l.carWalk
          : null;
    // Its value a weekday of full ridership: the people walking do not change with ridership, only how many.
    const healthDay =
      vsl > 0 && walk
        ? (deathsPrevented(walk.trips, walk.minutes, l.days, pick, input) * vsl * input.perIntl) / l.days
        : 0;
    // Crowding and reliability a weekday, by the rule of a half (TAG A5.3, 3.2.4): the change a rider feels
    // times the mean of the riders in the two designs, at the value of time.
    let crowdDay = 0;
    let relDay = 0;
    const vb = l.vsBase;
    if (vb) {
      const riders = (vb.base.boardings + vb.scheme.boardings) / 2;
      if (curve)
        crowdDay =
          (crowdHoursPerRider(vb.base, ...curve) - crowdHoursPerRider(vb.scheme, ...curve)) *
          riders *
          vb.votHour;
      if (ratio > 0) {
        const factor = Math.max(
          0,
          pick(RELIABILITY.lateness, paramValue(RELIABILITY.lateness, l.mode, prefs)),
        );
        relDay = ((ratio * factor * (vb.base.sdLateS - vb.scheme.sdLateS)) / 3600) * riders * vb.votHour;
      }
    }
    for (let k = 1; k <= tl.period; k++) {
      const y = years[build + k - 1]!;
      const grow = (1 + l.growth + more) ** (k - 1);
      // The value of time's growth, worked out once for the year's three benefits that grow with it.
      const votK = (1 + vot) ** (k - 1);
      y.operating += opex;
      y.shadow += opexShadow;
      y.labourOperating += opexLabour;
      y.gdp += gdp;
      const rampK = (k <= ramp.length ? ramp[k - 1]! : 1) * lineK;
      const scale = l.days * demandK * ridersK * grow * rampK;
      if (riders && timeFromShares) {
        // Each rider's previous door-to-door time less the new line's, at the run's value of time.
        const saved = riders.personKm * hoursPerKm - riders.hours * (1 - shares!.new);
        y.user += saved * riders.votHour * scale * votK;
      } else if (l.userDay !== null) y.user += l.userDay * scale * votK;
      y.health += healthDay * scale;
      y.crowding += crowdDay * scale * votK;
      y.reliability += relDay * scale * votK;
      if (riders) {
        const personKm = riders.personKm * scale;
        y.external += personKm * perPersonKm!.ext * input.perIntl;
        y.fuelTax += ((personKm * shares!.car) / carOcc) * dutyPerKm;
        const tCar = (personKm * perPersonKm!.kg) / 1000;
        y.tCar += tCar;
        y.carbonCar += tCar * perTonne(build + k - 1);
      } else if (l.carKmDay !== null) {
        const carKm = l.carKmDay * scale;
        y.external += carKm * extPer * input.perIntl;
        y.fuelTax += carKm * dutyPerKm;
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
      if (f) y.fares += (f[k - 1] ?? f[f.length - 1] ?? 0) * demandK * fareK * rampK;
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
  // The shadow wage replaces the conversion factor on the labour share: cost × [(1 − L) × cf + L × swf].
  // Without the project's own factor labour takes the conversion factor like the rest, so nothing changes.
  const swf = ownValue(prefs, SHADOW_WAGE) ? Math.max(0, one(SHADOW_WAGE)) : cf;
  const dw = swf - cf;
  const pv = (f: (y: CashYear) => number, r: number) => npv(years.map(f), r, decline);
  const user = pv((y) => y.user, rs);
  const fares = pv((y) => y.fares, rs);
  const external = pv((y) => y.external, rs);
  const carbonCar = pv((y) => y.carbonCar, rs);
  const carbonService = pv((y) => y.carbonService, rs);
  const carbonBuild = pv((y) => y.carbonBuild, rs);
  const carbon = carbonCar - carbonService - carbonBuild;
  const health = pv((y) => y.health, rs);
  const crowding = pv((y) => y.crowding, rs);
  const reliability = pv((y) => y.reliability, rs);
  const fuelTax = pv((y) => y.fuelTax, rs);
  const gdp = pv((y) => y.gdp, rs);
  const labCap = dw ? pv((y) => y.labourCapital, rs) : 0;
  const labUp = dw ? pv((y) => y.labourUplift, rs) : 0;
  const labOp = dw ? pv((y) => y.labourOperating, rs) : 0;
  const capital = cf * pv((y) => y.construction + y.renewals - y.residual, rs) + dw * (labCap + labUp);
  const uplift = cf * pv((y) => y.uplift, rs) + dw * labUp;
  const operating = cf * pv((y) => y.operating, rs) + dw * labOp;
  const shadow = cf * pv((y) => y.shadow, rs);
  const capitalFin = pv((y) => y.construction + y.renewals - y.residual - y.uplift, rs);
  const operatingFin = pv((y) => y.operating, rs);
  const benefits = user + fares + external + health + crowding + reliability + carbon + gdp;
  const costs = capital + operating + shadow;
  const econ = years.map(
    (y) =>
      y.user +
      y.fares +
      y.external +
      y.health +
      y.crowding +
      y.reliability +
      y.carbonCar -
      y.carbonService -
      y.carbonBuild +
      y.gdp -
      cf * (y.construction + y.renewals - y.residual + y.operating + y.shadow) -
      dw * (y.labourCapital + y.labourUplift + y.labourOperating),
  );
  // The operator's view counts the estimate as it stands: the uplift belongs to the economic case only.
  // The ratio's costs: all economic costs, or the net cost to government (fares taken off both sides, the
  // fuel tax lost added to its costs).
  const net = one(BCR_NET) >= 0.5;
  const ratio = (b: number) => {
    const [top, bottom] = net ? [b - fares, costs - fares + fuelTax] : [b, costs];
    return bottom > 0 ? top / bottom : null;
  };
  const fin = years.map((y) => y.fares - (y.construction + y.renewals - y.residual - y.uplift + y.operating));
  return {
    user,
    fares,
    external,
    health,
    crowding,
    reliability,
    fuelTax,
    carbonCar,
    carbonService,
    carbonBuild,
    carbon,
    tonnes: tonnesOf(years),
    gdp,
    capital,
    uplift,
    operating,
    shadow,
    capitalFin,
    operatingFin,
    wage: dw * (labCap + labUp + labOp),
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
  /** Present value of the users' benefit: the 10th, 50th and 90th percentile of the draws (the zone map, #315). */
  user: Triple;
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
  /** The share below the forecast of the past rail projects test, for its label. */
  share?: number;
}

export interface Appraisal {
  rows: AppraisalRow[];
  /** All lines, the medium case, year by year. */
  years: CashYear[];
  tornado: TornadoBar[];
  /**
   * All lines' medium case with each tornado input at its low and at its high, the others at their central,
   * for the confidence labels (#314).
   */
  sensitivity: { name: string; low: Present; high: Present }[];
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
  "input.contingency": "Contingency by design stage (cost tables)",
  "input.land": "Land and property purchase (cost tables)",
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
  country?: CountryFacts | null,
): string[] {
  const region = regionOf(country);
  const byPrev = region !== null && lines.some((l) => l.riders);
  const ownRegion = region ? `appraisal.prev.share.${region.toLowerCase()}.` : null;
  const timeFromShares = byPrev && Math.round(paramValue(TIME_METHOD, "*", prefs)[1]) === 2;
  const names = [
    "input.capex",
    ...(lines.some((l) => l.spending.contingency) ? ["input.contingency"] : []),
    ...(lines.some((l) => l.spending.land) ? ["input.land"] : []),
    "input.opex",
    "ridership",
    "input.gdp",
  ];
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
    if (
      key === BUILD_CARBON ||
      key === CARBON_SET ||
      key === TIME_METHOD ||
      key === HEALTH_COUNT ||
      key === CROWDING_COUNT ||
      key === RELIABILITY_COUNT
    )
      continue;
    // Crowding and reliability need a base scenario with a system test (#304), and their switch on.
    const vsBase = lines.some((l) => l.vsBase);
    if (
      (key.startsWith("demand.transit.crowding.") &&
        (!vsBase || paramValue(CROWDING_COUNT, "*", prefs)[1] < 0.5)) ||
      (key.startsWith("appraisal.reliability.") &&
        (!vsBase || paramValue(RELIABILITY_COUNT, "*", prefs)[1] < 0.5))
    )
      continue;
    // The health benefit needs a demand run; the fuel tax is a transfer and does not move the ENPV.
    if (key.startsWith("appraisal.health.") && !withDemand) continue;
    if (key.startsWith("appraisal.fuel_tax.")) continue;
    // The equity weights are shown beside the ENPV, never in it (#306); the confidence thresholds label it.
    if (key.startsWith("appraisal.equity.") || key.startsWith("appraisal.confidence.")) continue;
    // The previous modes count with riders and a region: only that region's shares, and the speeds only for the
    // time saving from them. Fares saved are shown, not counted.
    if (key.startsWith("appraisal.prev.")) {
      if (!byPrev || key.startsWith("appraisal.prev.fare.")) continue;
      if (key.startsWith("appraisal.prev.share.") && !key.startsWith(ownRegion!)) continue;
      if (key.startsWith("appraisal.prev.speed.") && !timeFromShares) continue;
    }
    if (key === TRIPS_MONTH || key === SHADOW_WAGE || key === FORECAST_CORRECTION) continue;
    // The contingency shares enter through the cost tables' contingency, varied as one input.
    if (key.startsWith("appraisal.contingency.")) continue;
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
      POLICY.has(name)
        ? t[1]
        : name === "input.contingency"
          ? lognormalDraw(t, u(name))
          : triangular(t, u(name));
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
      user: p10p50p90(res.map((r) => r.user)),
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
  // The previous modes need the country's region and a demand run that gives the riders (#313).
  if (withDemand && !regionOf(input.country)) notes.push({ key: "apr.note.noRegion" });
  else if (withDemand && !all.some((l) => l.riders)) notes.push({ key: "apr.note.oldRun" });
  // The health benefit needs a run that gives the minutes walked (#305).
  if (
    withDemand &&
    paramValue(HEALTH_COUNT, "*", input.prefs)[1] >= 0.5 &&
    !all.some((l) => l.riders?.walkMin !== undefined || l.carWalk)
  )
    notes.push({ key: "apr.note.noWalk" });
  // Tornado: each value at its low and its high, the others at their central.
  const tornado: TornadoBar[] = [];
  const sensitivity: Appraisal["sensitivity"] = [];
  for (const name of tornadoNames(all, input.income, withDemand, input.prefs, input.country)) {
    const at =
      (i: 0 | 2): Pick =>
      (nm, t) =>
        nm === name ? t[i] : t[1];
    const low = run(all, at(0), centralFares(at(0))).result;
    const high = run(all, at(2), centralFares(at(2))).result;
    sensitivity.push({ name, low, high });
    const lo = low.enpv;
    const hi = high.enpv;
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
      "Ridership: users' benefit, fares, health, crowding, reliability and vehicle-km saved",
      r.user + r.fares + r.external + r.health + r.crowding + r.reliability + r.carbonCar,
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
    // Every rail line carrying what past rail projects carried, against their forecasts (#302).
    ...(all.some((l) => l.shown && paramValue(PAST_RAIL, l.mode, input.prefs)[1] > 0)
      ? [
          {
            id: "ridership-past-rail",
            label: "Ridership as in past rail projects",
            result: run(all, central, cf, { pastRail: true }).result,
            share: Math.max(
              ...all.filter((l) => l.shown).map((l) => paramValue(PAST_RAIL, l.mode, input.prefs)[1]),
            ),
          },
        ]
      : []),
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
  return { rows, years: base.years, tornado, sensitivity, switching, tests, draws: n, notes };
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
  /** The saved scenario the crowding and reliability benefits compare this design with (#304). */
  base?: string | null;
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

/** Where a country-dependent value comes from (#313). */
export type ValueSource = "planner" | "country" | "scaled" | "default";

/**
 * Purpose: which of four sources a country-dependent setting uses: the planner's own value, open data for the
 * country, a default scaled to the country by income (and road deaths), or the library's default (for the
 * shares, the region's). Null for a setting that does not depend on the country.
 */
export function valueSource(
  key: string,
  prefs: AppraisalInput["prefs"],
  country: CountryFacts | null | undefined,
): ValueSource | null {
  const own = ownValue(prefs, key);
  const incomeKnown = !!(country?.gdpPpp && country.gdpPppEu);
  if (key.startsWith("appraisal.external.") || key === BUS_AIR)
    return own ? "planner" : incomeKnown ? "scaled" : "default";
  if (key === ROAD_DEATHS) return country?.roadDeaths && country.roadDeathsEu ? "country" : "default";
  if (key === HEALTH.vsl) return own ? "planner" : incomeKnown ? "scaled" : "default";
  if (key === HEALTH.mortality)
    return own ? "planner" : country?.adultMortality && country.adultMortalityUk ? "scaled" : "default";
  if (key.startsWith("appraisal.prev.share.") || key === SERF || key === SHADOW_WAGE)
    return own ? "planner" : "default";
  if (key.startsWith("appraisal.discount.social")) return own ? "planner" : "country";
  return null;
}

/** Purpose: the Appraisal settings of the Tables tab, by group, in the order a planner thinks about them. */
export function appraisalSettingGroups(
  income: string | null,
  region: string | null = null,
): { title: MessageKey; keys: string[] }[] {
  const others = PREV_VEHICLES.filter((m) => m !== "car") as Exclude<PrevVehicle, "car">[];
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
      keys: [...TEST_GROWTH, TEST_PERIOD, ...TEST_RATES.map((r) => r.key), PAST_RAIL],
    },
    {
      title: "apr.group.ridershipRisk",
      keys: [FORECAST_CORRECTION, ...RAMP_UP],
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
      title: "apr.group.shadowWage",
      keys: [SHADOW_WAGE, ...Object.values(LABOUR_SHARE)],
    },
    {
      title: "apr.group.contingency",
      keys: [
        CONTINGENCY_BY_STAGE,
        ...CONTINGENCY_STAGES.flatMap((s) => [
          `appraisal.contingency.p50.${s}`,
          `appraisal.contingency.p90.${s}`,
        ]),
      ],
    },
    {
      title: "apr.group.backcheck",
      keys: ["appraisal.backcheck.boardings_per_route_km", "appraisal.backcheck.boardings_per_vehicle"],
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
      title: "apr.group.health",
      keys: [HEALTH_COUNT, ...Object.values(HEALTH), FUEL_DUTY, FUEL_PER_KM],
    },
    {
      title: "apr.group.crowdRel",
      keys: [
        CROWDING_COUNT,
        ...Object.values(CROWDING_CURVE),
        RELIABILITY_COUNT,
        RELIABILITY.ratio,
        RELIABILITY.lateness,
      ],
    },
    {
      title: "apr.group.confidence",
      keys: ["appraisal.confidence.high_below", "appraisal.confidence.low_from"],
    },
    {
      title: "apr.group.equity",
      keys: ["appraisal.equity.count", "appraisal.equity.elasticity"],
    },
    {
      title: "apr.group.transfer",
      keys: [...EXTERNAL.map((k) => TRANSFER[k]), ROAD_DEATHS, SERF, TRIPS_MONTH],
    },
    {
      // Only the shares of the country's region; without one the demand run's car-km count.
      title: "apr.group.previous",
      keys: [
        TIME_METHOD,
        ...(region ? PREV_MODES.map((m) => prevShareKey(region, m)) : []),
        ...PREV_VEHICLES.map(PREV_OCCUPANCY),
        ...others.map(PREV_CO2E),
        ...others.flatMap((m) => EXTERNAL.map((k) => PREV_EXTERNAL(m, k))),
        ...PREV_MODES.filter((m) => m !== "new").map((m) => PREV_SPEED(m as Exclude<PrevMode, "new">)),
        ...PREV_FARED.map((m) => `appraisal.prev.fare.${m}`),
      ],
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
