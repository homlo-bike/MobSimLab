/**
 * Relatable units next to the appraisal's totals (#314, ADR-0045): construction cost per km beside the range
 * the cost library gives for the same works, the economic cost per trip, the benefit per resident a year and
 * the tonnes CO2e saved a year.
 */
import type { Triple } from "../benefits/params";
import type { Present, Timeline } from "./model";

export interface Relatable {
  /** Route-km of the lines with a length. */
  km: number;
  /** Construction (civil works and systems, without vehicles or the optimism bias uplift) per km, low–high. */
  perKm: Triple | null;
  /** Equivalent annual economic cost over the years of operation ÷ the trips of a year. */
  costPerTrip: number | null;
  /** Equivalent annual benefit ÷ the residents of the project area. */
  benefitPerResident: number | null;
  /** Tonnes CO2e saved less the service's in the first full year of operation. */
  tonnesYear: number;
}

/**
 * Purpose: the factor that turns a present value (discounted to the start of works) into the equal yearly
 * amount over the years of operation: (1 + r)^build × r ÷ (1 − (1 + r)^−period), or 1 ÷ period at r = 0. It
 * ignores the lower rates after year 30, so it is close, not exact, for long periods.
 */
export function annuity(rate: number, t: Timeline): number {
  const n = Math.max(1, t.period);
  if (Math.abs(rate) < 1e-12) return 1 / n;
  return ((1 + rate) ** t.build * rate) / (1 - (1 + rate) ** -n);
}

/**
 * Purpose: relatable units of a result.
 * Inputs: the medium case's present values, its timeline, the lines' length (km) and construction spending
 * (civil works and systems, low/medium/high, project currency), the trips of a year (medium), the residents of
 * the project area (null when unknown). Output: the units. Pure.
 */
export function relatable(
  p: Present,
  t: Timeline,
  km: number,
  construction: Triple,
  tripsYear: number,
  residents: number | null,
): Relatable {
  const a = annuity(p.rate, t);
  return {
    km,
    perKm: km > 0 ? [construction[0] / km, construction[1] / km, construction[2] / km] : null,
    costPerTrip: tripsYear > 0 ? (p.costs * a) / tripsYear : null,
    benefitPerResident: residents && residents > 0 ? (p.benefits * a) / residents : null,
    tonnesYear: p.tonnes.netYear,
  };
}
