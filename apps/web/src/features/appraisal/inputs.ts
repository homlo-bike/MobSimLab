/**
 * What the appraisal reads from the other tables (ADR-0045): the cost tables' spending per line, the benefit
 * tables' ridership, GDP growth and access, the demand run's users' benefit and car-km saved, and the fare
 * revenue table's ridership growth.
 */
import { tNow } from "../../i18n/i18n";
import type { Estimate as BenefitEstimate } from "../benefits/model";
import { modeLabel } from "../costs/CostTables";
import { paramValue as benefitValue, type Triple } from "../benefits/params";
import { spendingFrom } from "../benefits/run";
import type { Estimate as CostEstimate } from "../costs/model";
import type { DemandRidership } from "../demand/ridership";
import type { EnergyEstimate } from "../energy/types";
import {
  type AppraisalLine,
  type BuildKind,
  type CountryFacts,
  type McaLine,
  ridershipGrowth,
} from "./model";

const ZERO: Triple = [0, 0, 0];

/**
 * Purpose: the lines of the appraisal. Every line with costs or ridership counts; a mode's shared items that
 * no line runs on yet count in the mode and the total. The demand run's users' benefit and car-km saved go to
 * the lines by their share of the run's weekday boardings.
 * Inputs: the cost estimate, the benefit estimate, the demand run's ridership (null without a run), project
 * preferences, and the fare revenue table's own values. Output: the lines. No side effects.
 */
export function appraisalLines(
  costs: CostEstimate | null,
  benefits: BenefitEstimate | null,
  demand: DemandRidership | null,
  prefs: Record<string, number> | undefined,
  faresOwn: Record<string, number> | undefined,
): AppraisalLine[] {
  const spending = spendingFrom(costs);
  const rows = new Map((benefits?.rows ?? []).filter((r) => r.scope === "line").map((r) => [r.id, r]));
  const meta = new Map((costs?.lines ?? []).map((l) => [l.id, l]));
  const ids = [...new Set([...rows.keys(), ...[...spending.keys()].filter((k) => !k.startsWith(":"))])];
  const a = demand?.appraisal ?? null;
  // A line's share of the run's boardings, times its frequency factor where its timetable changed since the
  // run (#336): the run's totals are shared by the run's own boardings.
  const factor = (id: string) => demand?.frequency?.[id] ?? 1;
  const boardings = demand ? Object.entries(demand.lines).reduce((s, [id, v]) => s + v / factor(id), 0) : 0;
  const share = (id: string) => (a && boardings > 0 ? (demand!.lines[id] ?? 0) / boardings : 0);
  // The riders by previous mode need a run that gives the trips' length and time.
  const ridersOf = (id: string) =>
    a && a.transit_trips && a.transit_person_km !== undefined && a.transit_hours !== undefined
      ? {
          trips: a.transit_trips * share(id),
          personKm: a.transit_person_km * share(id),
          hours: a.transit_hours * share(id),
          votHour: a.value_of_time_per_hour ?? 0,
          ...(a.transit_walk_minutes !== undefined ? { walkMin: a.transit_walk_minutes * share(id) } : {}),
        }
      : null;
  // The walking of the trips that would drive without public transport (#305), from a run that gives it.
  const carWalkOf = (id: string) =>
    a && a.car_switch_walk_minutes !== undefined
      ? { trips: a.car_trips_saved * share(id), minutes: a.car_switch_walk_minutes * share(id) }
      : null;
  const out: AppraisalLine[] = [];
  for (const id of ids) {
    const r = rows.get(id);
    const m = meta.get(id);
    const mode = r?.mode ?? m?.mode;
    if (!mode) continue;
    const sp = spending.get(id) ?? { civil: ZERO, systems: ZERO, vehicles: ZERO, operating: ZERO };
    out.push({
      id,
      name: r?.name ?? m?.name ?? id,
      mode,
      color: r?.color ?? m?.color ?? "#475569",
      shown: true,
      spending: sp,
      annual: r?.values.ridership_annual ?? ZERO,
      gdp: r?.values.gdp ?? ZERO,
      userDay: a ? a.user_benefit * share(id) : null,
      carKmDay: a ? a.car_vehicle_km_saved * share(id) : null,
      riders: ridersOf(id),
      carWalk: carWalkOf(id),
      days: benefitValue("benefit.ridership.days_per_year", mode, prefs)[1],
      growth: ridershipGrowth(mode, faresOwn),
    });
  }
  for (const [key, sp] of spending) {
    if (!key.startsWith(":")) continue;
    const mode = key.slice(1);
    out.push({
      id: key,
      name: tNow("apr.shared", { mode: modeLabel(mode) }),
      mode,
      color: "#94a3b8",
      shown: false,
      spending: sp,
      annual: ZERO,
      gdp: ZERO,
      userDay: a ? 0 : null,
      carKmDay: a ? 0 : null,
      days: benefitValue("benefit.ridership.days_per_year", mode, prefs)[1],
      growth: ridershipGrowth(mode, faresOwn),
    });
  }
  return out;
}

/** Purpose: the multi-criteria inputs per line from the appraisal's ENPV and the benefit tables. */
export function mcaLines(
  lines: AppraisalLine[],
  enpv: Map<string, number>,
  benefits: BenefitEstimate | null,
): McaLine[] {
  const rows = new Map((benefits?.rows ?? []).map((r) => [r.id, r]));
  return lines
    .filter((l) => l.shown)
    .map((l) => {
      const acc = rows.get(l.id)?.access;
      const gain = (keys: ("jobs" | "school" | "university" | "hospital" | "clinic")[]) =>
        acc ? keys.reduce((s, k) => s + (acc.after[k] ?? 0) - (acc.before[k] ?? 0), 0) : null;
      return {
        id: l.id,
        name: l.name,
        color: l.color,
        values: {
          enpv: enpv.get(l.id) ?? null,
          ridership: l.annual[1] > 0 ? l.annual[1] : null,
          jobs: gain(["jobs"]),
          education: gain(["school", "university"]),
          healthcare: gain(["hospital", "clinic"]),
          construction_cost:
            l.spending.civil[1] +
            l.spending.systems[1] +
            l.spending.vehicles[1] +
            (l.spending.contingency?.[1] ?? 0) +
            (l.spending.land?.[1] ?? 0),
        },
      };
    });
}

/**
 * Purpose: the appraisal lines that carry ridership but no costs at all, such as a plugin line the cost
 * tables do not price yet. Their benefits and fares still count, which flatters the result.
 * Inputs: the appraisal lines. Output: those lines, in order. No side effects.
 */
export function uncostedLines(lines: readonly AppraisalLine[]): AppraisalLine[] {
  const sum = (x: Triple) => x[0] + x[1] + x[2];
  return lines.filter((l) => {
    const s = l.spending;
    return (
      l.shown &&
      sum(l.annual) > 0 &&
      sum(s.civil) +
        sum(s.systems) +
        sum(s.vehicles) +
        sum(s.operating) +
        sum(s.contingency ?? [0, 0, 0]) +
        sum(s.land ?? [0, 0, 0]) ===
        0
    );
  });
}

/** The cost tables' construction parameters that build each kind of line or station (new works only). */
const BUILD_OF: Record<string, BuildKind> = {
  "cost.civil.at_grade_per_km": "at_grade",
  "cost.civil.ramp_per_km": "at_grade",
  "cost.civil.cutting_per_km": "at_grade",
  "cost.civil.elevated_per_km": "elevated",
  "cost.civil.viaduct_per_km": "viaduct",
  "cost.civil.bridge_per_km": "viaduct",
  "cost.civil.cut_and_cover_per_km": "tunnel",
  "cost.civil.tbm_per_km": "tunnel",
  "cost.station.at_grade": "station_at_grade",
  "cost.station.cutting": "station_at_grade",
  "cost.station.elevated": "station_elevated",
  "cost.station.underground": "station_underground",
  "cost.station.underground_deep": "station_underground",
};

/**
 * Purpose: what each line builds for the construction carbon: km of new line by structure and new stations
 * by level, from the cost tables' items. Re-used structures and stations (refurbished) and existing railways
 * kept, renewed or upgraded are left out. Items of
 * one line count for it; items a mode shares go to its lines by vehicle-km, as their cost does, or to
 * `:<mode>` when no line of the mode runs. Output: line id → kind → quantity. No side effects.
 */
export function buildQuantities(e: CostEstimate | null): Map<string, Partial<Record<BuildKind, number>>> {
  const out = new Map<string, Partial<Record<BuildKind, number>>>();
  if (!e) return out;
  const add = (id: string, k: BuildKind, q: number) => {
    const row = out.get(id) ?? {};
    row[k] = (row[k] ?? 0) + q;
    out.set(id, row);
  };
  for (const x of e.items) {
    const k = x.param ? BUILD_OF[x.param] : undefined;
    if (!k || !(x.quantity > 0)) continue;
    if (x.line) {
      add(x.line, k, x.quantity);
      continue;
    }
    const users = e.lines.filter((l) => l.mode === x.mode && l.kmPerYear > 0);
    const total = users.reduce((s, l) => s + l.kmPerYear, 0);
    if (!total) add(`:${x.mode}`, k, x.quantity);
    else for (const l of users) add(l.id, k, (x.quantity * l.kmPerYear) / total);
  }
  return out;
}

const STREET = new Set(["bus", "brt", "trolleybus", "intercity_bus"]);

/**
 * Purpose: the lines with what their service uses a year (the energy table: electricity, diesel CO2e and
 * diesel bus-km) and what they build (the cost tables). Without the energy table `service` stays null, and
 * the appraisal says the service's own emissions are not counted. A mode's shared items (`:<mode>`) use no
 * energy. No side effects.
 */
export function withEnergyAndBuild(
  lines: AppraisalLine[],
  energy: EnergyEstimate | null,
  costs: CostEstimate | null,
): AppraisalLine[] {
  const use = new Map((energy?.lines ?? []).map((l) => [l.id, l]));
  const build = buildQuantities(costs);
  return lines.map((l) => {
    const u = use.get(l.id);
    const service = !energy
      ? null
      : u
        ? {
            electricityKwh: u.electricity_kwh,
            dieselCo2eKg: u.co2e_diesel_kg,
            dieselBusKm: STREET.has(u.mode) ? u.vehicle_km * Math.max(0, 1 - u.electric_share) : 0,
          }
        : { electricityKwh: 0, dieselCo2eKg: 0, dieselBusKm: 0 };
    return { ...l, service, build: build.get(l.id) ?? null };
  });
}

/** What the API's appraisal facts give for a country (apps/api economy.service.ts `AppraisalFacts`). */
export interface AppraisalFacts {
  /** World Bank region of the country (EAS, ECS, LCN, MEA, NAC, SAS, SSF), for the default previous modes. */
  country?: { region?: string | null } | null;
  gdpPpp: { year: number; value: number } | null;
  gdpPppEu: { year: number; value: number } | null;
  roadDeaths?: { year: number; value: number } | null;
  roadDeathsEu?: { year: number; value: number } | null;
  consumptionPpp?: { year: number; value: number } | null;
  quintiles?: { year: number; shares: number[] } | null;
  adultMortality?: { year: number; value: number } | null;
  adultMortalityUk?: { year: number; value: number } | null;
  grid: { year: number; kgPerKwh: number } | null;
}

/**
 * Purpose: what the appraisal fits to the project's country: its GDP per head and the EU's, its World Bank
 * region, road deaths, consumption and its shares by fifth, and the grid
 * intensity the service's electricity is counted with: the project's own value, else the country's, else the
 * library's. Inputs: the API's facts (null when not loaded), the project's own grid value, the library's.
 */
export function countryFacts(
  facts: AppraisalFacts | null,
  ownGrid: number | undefined,
  libraryGrid: number,
): CountryFacts {
  const country = facts?.grid?.kgPerKwh;
  return {
    gdpPpp: facts?.gdpPpp?.value ?? null,
    gdpPppEu: facts?.gdpPppEu?.value ?? null,
    grid: ownGrid ?? country ?? libraryGrid,
    gridFrom: ownGrid !== undefined ? "project" : country !== undefined ? "country" : "library",
    region: facts?.country?.region ?? null,
    roadDeaths: facts?.roadDeaths?.value ?? null,
    roadDeathsEu: facts?.roadDeathsEu?.value ?? null,
    consumptionPpp: facts?.consumptionPpp?.value ?? null,
    quintiles: facts?.quintiles?.shares ?? null,
    adultMortality: facts?.adultMortality?.value ?? null,
    adultMortalityUk: facts?.adultMortalityUk?.value ?? null,
  };
}
