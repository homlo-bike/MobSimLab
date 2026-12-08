/**
 * Who gains (#306, ADR-0045): the users' benefit of the demand run split by the income band of the zone where
 * the trips are produced, each band's share of the people and of the benefit, TAG A4.2's grade of the two
 * shares, the share reaching the two lowest bands, and optional equity weights (HM Treasury Green Book).
 *
 * A zone's income is the GDP per person of the planner's region that contains it (GIS tab), against the
 * country's: GDP per person stands in for household income, which the model does not have. Zones outside every
 * region with a GDP per person keep no income and are shown apart.
 */
import { regionAt, type Region, usable } from "../benefits/regions";

/** 1 counts the equity weights beside the unweighted results, 0 leaves them out (the default). */
export const EQUITY_COUNT = "appraisal.equity.count";
/** The elasticity of marginal utility of income in the welfare weight (Green Book 2026: 1.25). */
export const EQUITY_ELASTICITY = "appraisal.equity.elasticity";

/** A zone of the demand run with its users' benefit of the weekday (project currency). */
export interface GainZone {
  lonlat: [number, number];
  people: number;
  benefit: number;
}

/** A zone with its GDP per person against the country's (null: no region gives one). */
export interface IncomeZone extends GainZone {
  ratio: number | null;
}

/**
 * TAG A4.2 table 5 grade: 3 large, 2 moderate, 1 slight beneficial; 0 neutral; −1 to −3 adverse. Shares
 * within 5 percentage points of each other count as "broadly in line" (TAG A4.2 3.4.9 gives 5 % as a guide).
 */
export type Grade = -3 | -2 | -1 | 0 | 1 | 2 | 3;

export interface Band {
  /** 1 (lowest income) to 5. */
  band: number;
  people: number;
  benefit: number;
  peopleShare: number;
  benefitShare: number;
  /** Share of the benefit ÷ share of the people (NaN without people). */
  score: number;
  grade: Grade;
  /** The band's GDP per person against the country's, weighted by people (null when the band is empty). */
  ratio: number | null;
  /** The Green Book welfare weight (country ÷ band) ^ elasticity; 1 for an empty band. */
  weight: number;
}

export interface WhoGains {
  /**
   * How the bands are cut: by the country's income fifths (World Bank shares), or, without them, by fifths
   * of the project area's people; "none" when no zone has an income.
   */
  method: "national" | "area" | "none";
  bands: Band[];
  /** The zones without an income: their people and benefit and shares. */
  unknown: { people: number; benefit: number; peopleShare: number; benefitShare: number };
  /** Share of all the users' benefit produced in the two lowest bands (null when no zone has an income). */
  lowestTwo: number | null;
  /** Weighted ÷ unweighted users' benefit: the zones without an income keep a weight of 1. */
  weightFactor: number;
}

/**
 * Purpose: each zone's GDP per person against the country's, from the region that contains it.
 * Inputs: the run's zones, the planner's regions, the country's GDP per person in the project's currency (null
 * when unknown). Output: the zones with `ratio`. Pure.
 */
export function zoneIncomes(
  zones: readonly GainZone[],
  regions: readonly Region[],
  national: number | null | undefined,
): IncomeZone[] {
  const ok = !!national && national > 0;
  return zones.map((z) => {
    const g = ok ? regionAt(regions as Region[], z.lonlat)?.values.gdpPerCapita : undefined;
    return { ...z, ratio: usable(g) && g > 0 ? g / national! : null };
  });
}

/** Purpose: TAG A4.2's grade of a group's share of a benefit against its share of the people. */
export function grade(benefit: number, benefitShare: number, peopleShare: number): Grade {
  if (Math.abs(benefit) < 1e-9 || !(peopleShare > 0)) return 0;
  const d = Math.abs(benefitShare) - peopleShare;
  const level = d > 0.05 ? 3 : d < -0.05 ? 1 : 2;
  return (benefit > 0 ? level : -level) as Grade;
}

/**
 * Purpose: who gains. With the country's income fifths (World Bank shares of income or consumption, in %),
 * a zone goes to the fifth whose mean income (share × 5, against the country's mean) is nearest on a log
 * scale; without them, the zones are cut into fifths of the project area's people, poorest first.
 * Inputs: the zones with their incomes, the country's fifths (null when unknown), the elasticity of the
 * welfare weight. Output: the bands and shares, or null when the run has no benefit and no people. Pure.
 */
export function whoGains(
  zones: readonly IncomeZone[],
  quintiles: readonly number[] | null | undefined,
  elasticity: number,
): WhoGains | null {
  const people = zones.reduce((s, z) => s + Math.max(0, z.people), 0);
  const benefit = zones.reduce((s, z) => s + z.benefit, 0);
  if (!(people > 0) && Math.abs(benefit) < 1e-9) return null;
  const known = zones.filter((z) => z.ratio !== null);
  const means =
    quintiles && quintiles.length === 5 && quintiles.every((q) => q > 0)
      ? quintiles.map((q) => (q * 5) / 100)
      : null;
  const method = !known.length ? "none" : means ? "national" : "area";
  const bandOf = new Map<IncomeZone, number>();
  if (method === "national") {
    for (const z of known) {
      let best = 0;
      for (let q = 1; q < 5; q++)
        if (Math.abs(Math.log(z.ratio! / means![q]!)) < Math.abs(Math.log(z.ratio! / means![best]!)))
          best = q;
      bandOf.set(z, best + 1);
    }
  } else if (method === "area") {
    const sorted = [...known].sort((a, b) => a.ratio! - b.ratio!);
    const all = sorted.reduce((s, z) => s + Math.max(0, z.people), 0);
    let before = 0;
    for (const z of sorted) {
      const mid = all > 0 ? (before + Math.max(0, z.people) / 2) / all : 0.5;
      bandOf.set(z, Math.min(5, Math.floor(mid * 5) + 1));
      before += Math.max(0, z.people);
    }
  }
  const share = (v: number, t: number) => (Math.abs(t) > 1e-9 ? v / t : 0);
  const bands: Band[] = [1, 2, 3, 4, 5].map((band) => {
    const zs = known.filter((z) => bandOf.get(z) === band);
    const p = zs.reduce((s, z) => s + Math.max(0, z.people), 0);
    const b = zs.reduce((s, z) => s + z.benefit, 0);
    const ratio = zs.length
      ? p > 0
        ? zs.reduce((s, z) => s + z.ratio! * Math.max(0, z.people), 0) / p
        : zs.reduce((s, z) => s + z.ratio!, 0) / zs.length
      : null;
    const peopleShare = share(p, people);
    const benefitShare = share(b, benefit);
    return {
      band,
      people: p,
      benefit: b,
      peopleShare,
      benefitShare,
      score: peopleShare > 0 ? benefitShare / peopleShare : NaN,
      grade: grade(b, benefitShare, peopleShare),
      ratio,
      weight: ratio && ratio > 0 ? Math.pow(1 / ratio, elasticity) : 1,
    };
  });
  const up = zones.filter((z) => z.ratio === null);
  const uPeople = up.reduce((s, z) => s + Math.max(0, z.people), 0);
  const uBenefit = up.reduce((s, z) => s + z.benefit, 0);
  const weighted = bands.reduce((s, b) => s + b.benefit * b.weight, 0) + uBenefit;
  return {
    method,
    bands: method === "none" ? [] : bands,
    unknown: {
      people: uPeople,
      benefit: uBenefit,
      peopleShare: share(uPeople, people),
      benefitShare: share(uBenefit, benefit),
    },
    lowestTwo: method === "none" ? null : share(bands[0]!.benefit + bands[1]!.benefit, benefit),
    weightFactor: Math.abs(benefit) > 1e-9 ? weighted / benefit : 1,
  };
}
