import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { LineSummary } from "../src/features/costs/model";
import {
  BACKCHECK_ROUTE_KM,
  BACKCHECK_VEHICLE,
  type BackCheckRow,
  ridershipBackCheck,
} from "../src/features/appraisal/backcheck";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Estimate as BenefitEstimate } from "../src/features/benefits/model";
import type { Triple } from "../src/features/benefits/params";
import type { Estimate as CostEstimate } from "../src/features/costs/model";
import type { DemandRidership } from "../src/features/demand/ridership";
import { AppraisalSection } from "../src/features/appraisal/AppraisalSection";
import {
  classOf,
  gainClasses,
  type ZoneMapInput,
  zoneMapValues,
  zoneScale,
} from "../src/features/appraisal/zoneMap";
import {
  appraisalLines,
  buildQuantities,
  countryFacts,
  mcaLines,
  withEnergyAndBuild,
} from "../src/features/appraisal/inputs";
import {
  type AppraisalInput,
  type AppraisalLine,
  appraise,
  BCR_NET,
  cashFlow,
  central,
  irr,
  libraryValue,
  mca,
  npv,
  paramValue,
  present,
  socialRateKey,
  POLICY,
  stageContingency,
  lognormalDraw,
  normalQuantile,
  TEST_GROWTH,
  tonnesOf,
  transferFactor,
  vfmCategory,
  affordability,
  appraisalSettingGroups,
  deathsFactor,
  previousModes,
  prevShares,
  valueSource,
  deathsPrevented,
  FUEL_DUTY,
  HEALTH_COUNT,
} from "../src/features/appraisal/model";
import { type Note, translate } from "../src/i18n/i18n";
import {
  CROWDING_COUNT,
  crowdHoursPerRider,
  crowdingWeight,
  type LineTest,
  RELIABILITY_COUNT,
} from "../src/features/appraisal/model";
import { withBase } from "../src/features/appraisal/vsBase";
import { lineTest, networkKey, testSummary, withTest } from "../src/features/capacity/testSummary";
import {
  accessByBand,
  EQUITY_COUNT,
  EQUITY_ELASTICITY,
  type GainZone,
  grade,
  whoGains,
  zoneIncomes,
} from "../src/features/appraisal/equity";
import type { Region } from "../src/features/benefits/regions";
import { annuity, relatable } from "../src/features/appraisal/units";
import {
  confidence,
  CONFIDENCE_HIGH,
  CONFIDENCE_LOW,
  inputChecked,
  tableChecked,
} from "../src/features/appraisal/confidence";

// The demand model always uses its automatic hexagons; these tests give their own zones instead, so the
// numbers stay small and known.
vi.mock("../src/features/demand/zones", async (original) => {
  const m = await original<typeof import("../src/features/demand/zones")>();
  return {
    ...m,
    activeZones: (doc: import("../src/features/demand/zones").DemandDoc | null, auto: unknown[]) =>
      doc?.source === "own" ? (doc.zones ?? []) : auto,
  };
});

const inEnglish = (notes: Note[]) => notes.map((n) => translate("en", n.key, n.vars));

afterEach(cleanup);

const Z: Triple = [0, 0, 0];
const flat = (v: number): Triple => [v, v, v];

/** A line with no uncertainty, so the medium case is exact. */
function line(over: Partial<AppraisalLine> = {}): AppraisalLine {
  return {
    id: "rail:a",
    name: "Line A",
    mode: "tram",
    color: "#c00",
    shown: true,
    spending: { civil: flat(800), systems: flat(200), vehicles: flat(0), operating: flat(10) },
    annual: flat(1_000_000),
    gdp: flat(0),
    userDay: 300,
    carKmDay: 0,
    days: 300,
    growth: 0,
    ...over,
  };
}

/** Full ridership from the first year of operation (no ramp-up, #302), so earlier hand-checked numbers hold. */
const FULL_FROM_OPENING: Record<string, number> = {
  "appraisal.ramp_up.year1": 1,
  "appraisal.ramp_up.year2": 1,
  "appraisal.ramp_up.year3": 1,
};

/** Settings that make the arithmetic easy: 1 year of works, 10 of operation, 10 % / 5 %, no growth. */
const PREFS: Record<string, number> = {
  "appraisal.build_years": 1,
  "appraisal.period_years": 10,
  "appraisal.discount.social_high": 0.1,
  "appraisal.discount.social_upper_middle": 0.1,
  "appraisal.discount.social_lower": 0.1,
  "appraisal.discount.financial": 0.05,
  "appraisal.conversion_factor": 1,
  "appraisal.life.civil": 1000,
  "appraisal.life.systems": 1000,
  "appraisal.life.vehicles": 1000,
  "appraisal.vot_growth": 0,
  // Detailed design: no optimism bias uplift, so the costs are the cost tables' own.
  "appraisal.design_stage": 3,
  ...FULL_FROM_OPENING,
};

const input = (lines: AppraisalLine[], prefs = PREFS): AppraisalInput => ({
  lines,
  fares: null,
  prefs,
  perIntl: 1,
  income: "UMC",
});

describe("discounting", () => {
  it("discounts from the first year and finds the rate of return", () => {
    expect(npv([-100, 110], 0.1)).toBeCloseTo(0, 9);
    expect(npv([-100, 50, 50], 0)).toBe(0);
    expect(irr([-100, 110])).toBeCloseTo(0.1, 5);
    expect(irr([-100, 60, 60])).toBeCloseTo(0.1307, 3);
    // No sign change: no rate of return.
    expect(irr([100, 10])).toBeNull();
    expect(irr([-100, -10])).toBeNull();
  });

  it("picks the social rate by the World Bank income group, upper-middle when it is unknown", () => {
    expect(socialRateKey("HIC")).toBe("appraisal.discount.social_high");
    expect(socialRateKey("umc")).toBe("appraisal.discount.social_upper_middle");
    expect(socialRateKey("LMC")).toBe("appraisal.discount.social_lower");
    expect(socialRateKey("LIC")).toBe("appraisal.discount.social_lower");
    expect(socialRateKey(null)).toBe("appraisal.discount.social_upper_middle");
    expect(libraryValue("appraisal.discount.social_high")[1]).toBe(0.03);
    expect(libraryValue("appraisal.discount.social_upper_middle")[1]).toBe(0.06);
    expect(libraryValue("appraisal.discount.social_lower")[1]).toBe(0.08);
    expect(libraryValue("appraisal.discount.financial")[1]).toBe(0.04);
  });

  it("lowers the rate after year 30 and after year 75, as the UK Green Book's discount factors", () => {
    const steps = { after30: 0.005, after75: 0.0025 };
    expect(libraryValue("appraisal.discount.after_30")[1]).toBe(steps.after30);
    expect(libraryValue("appraisal.discount.after_75")[1]).toBe(steps.after75);
    const at = (year: number) => npv([...Array<number>(year).fill(0), 100], 0.03, steps);
    // Years 1 to 30 at 3.00 %, 31 to 75 at 2.50 %, 76 on at 2.25 %.
    expect(at(30)).toBeCloseTo(100 / 1.03 ** 30, 9);
    expect(at(31)).toBeCloseTo(100 / (1.03 ** 30 * 1.025), 9);
    expect(at(31)).toBeCloseTo(40.1938, 4);
    expect(at(76)).toBeCloseTo(100 / (1.03 ** 30 * 1.025 ** 45 * 1.0225), 9);
    expect(at(76)).toBeCloseTo(13.2631, 4);
    // No steps: one rate throughout.
    expect(npv([0, 0, 100], 0.03, { after30: 0, after75: 0 })).toBe(npv([0, 0, 100], 0.03));
    // A rate does not fall below 0.
    expect(npv([...Array<number>(31).fill(0), 100], 0.002, steps)).toBeCloseTo(100 / 1.002 ** 30, 9);
  });

  it("takes the project's value as the medium and moves low and high with it", () => {
    expect(paramValue("appraisal.period_years", "tram", undefined)).toEqual([25, 30, 60]);
    expect(paramValue("appraisal.period_years", "bus", undefined)).toEqual([15, 20, 25]);
    expect(paramValue("appraisal.period_years", "bus", { "appraisal.period_years.bus": 40 })).toEqual([
      30, 40, 50,
    ]);
    // A value for every mode applies where the mode has none of its own.
    expect(paramValue("appraisal.life.vehicles", "bus", { "appraisal.life.vehicles": 24 })[1]).toBe(24);
  });
});

describe("cash flow", () => {
  it("spreads construction over the works, then counts benefits and costs each year", () => {
    const inp = input([line()], { ...PREFS, "appraisal.build_years": 2 });
    const ys = cashFlow(inp, inp.lines, central, null, { build: 2, period: 10 });
    expect(ys).toHaveLength(12);
    expect(ys[0]!.construction).toBe(500);
    expect(ys[1]!.construction).toBe(500);
    expect(ys[1]!.op).toBe(0);
    expect(ys[2]!.op).toBe(1);
    expect(ys[2]!.operating).toBe(10);
    expect(ys[2]!.user).toBe(300 * 300);
    expect(ys[0]!.user).toBe(0);
  });

  it("buys assets again at the end of their life and returns the value left", () => {
    const l = line({ spending: { civil: Z, systems: Z, vehicles: flat(120), operating: Z } });
    const inp = input([l], { ...PREFS, "appraisal.life.vehicles": 4 });
    const ys = cashFlow(inp, [l], central, null, { build: 1, period: 10 });
    // Bought at opening (year 1 of operation), again in years 5 and 9; the last has 4 − 2 = 2 years left.
    expect(ys.filter((y) => y.renewals > 0).map((y) => y.op)).toEqual([5, 9]);
    expect(ys[ys.length - 1]!.residual).toBeCloseTo(60, 9);
    // Without renewals the value left is the share of the life not used.
    const long = input([l], { ...PREFS, "appraisal.life.vehicles": 40 });
    const ys2 = cashFlow(long, [l], central, null, { build: 1, period: 10 });
    expect(ys2[ys2.length - 1]!.residual).toBeCloseTo(120 * (30 / 40), 9);
  });

  it("buys land once, during the works, and returns all of it at the end (#333)", () => {
    const l = line({ spending: { civil: Z, systems: Z, vehicles: Z, operating: Z, land: [80, 100, 150] } });
    const inp = input([l], { ...PREFS, "appraisal.life.civil": 4 });
    const ys = cashFlow(inp, [l], central, null, { build: 2, period: 10 });
    const built = ys.reduce((s, y) => s + y.construction, 0);
    expect(built).toBeGreaterThanOrEqual(100);
    expect(ys[0]!.construction).toBeCloseTo(built / 2, 9);
    // Never bought again, whatever the life of the civil works; its whole value comes back in the last year.
    expect(ys.every((y) => y.renewals === 0)).toBe(true);
    expect(ys[ys.length - 1]!.residual).toBeCloseTo(built, 9);
    // No labour and nothing imported in it.
    expect(ys.every((y) => y.labourCapital === 0 && y.shadow === 0)).toBe(true);
    expect(appraise(inp, 20).tornado.map((b) => b.name)).toContain("input.land");
  });

  it("grows ridership and the value of time, and prices the car-km saved", () => {
    const l = line({ growth: 0.1, userDay: 1, carKmDay: 10, days: 1 });
    const prefs = {
      ...PREFS,
      "appraisal.vot_growth": 0.5,
      "appraisal.external.air_pollution": 1,
      "appraisal.external.noise": 0,
      "appraisal.external.accidents": 0,
      "appraisal.external.congestion": 0,
    };
    const inp = { ...input([l], prefs), perIntl: 2 };
    const ys = cashFlow(inp, [l], central, null, { build: 1, period: 3 });
    expect(ys[2]!.user).toBeCloseTo(1.1 * 1.5, 9);
    expect(ys[3]!.user).toBeCloseTo(1.1 ** 2 * 1.5 ** 2, 9);
    // 10 car-km × 1 int. $ × 2 units per int. $.
    expect(ys[1]!.external).toBeCloseTo(20, 9);
    expect(ys[2]!.external).toBeCloseTo(22, 9);
  });

  it("adds the economic and financial values up", () => {
    const l = line({ userDay: 3 });
    const inp = input([l]);
    const ys = cashFlow(inp, [l], central, { "rail:a": Array(10).fill(50) }, { build: 1, period: 10 });
    const p = present(ys, central, inp, [l]);
    const annuity = (r: number) =>
      Array.from({ length: 10 }, (_, k) => 1 / (1 + r) ** (k + 1)).reduce((a, b) => a + b);
    expect(p.user).toBeCloseTo(900 * annuity(0.1), 6);
    expect(p.fares).toBeCloseTo(50 * annuity(0.1), 6);
    // Civil and systems live long: most of their value comes back at the end.
    const residual = 1000 * (990 / 1000);
    expect(p.capital).toBeCloseTo(1000 - residual / 1.1 ** 10, 6);
    expect(p.enpv).toBeCloseTo(p.benefits - p.costs, 9);
    expect(p.bcr).toBeCloseTo(p.benefits / p.costs, 9);
    // The operator only sees fares against its costs, at the financial rate.
    const fin = ys.map((y) => y.fares - (y.construction + y.renewals - y.residual + y.operating));
    expect(p.fnpv).toBeCloseTo(npv(fin, 0.05), 6);
    expect(p.err).not.toBeNull();
    expect(
      npv(
        ys.map((y) => y.user + y.fares - (y.construction - y.residual + y.operating)),
        p.err!,
      ),
    ).toBeCloseTo(0, 3);
  });

  it("applies the conversion factor to economic costs only", () => {
    const l = line();
    const ys = cashFlow(input([l]), [l], central, null, { build: 1, period: 10 });
    const a = present(ys, central, input([l]), [l]);
    const b = present(ys, central, input([l], { ...PREFS, "appraisal.conversion_factor": 0.5 }), [l]);
    expect(b.costs).toBeCloseTo(a.costs / 2, 9);
    expect(b.benefits).toBeCloseTo(a.benefits, 9);
    expect(b.fnpv).toBeCloseTo(a.fnpv, 9);
  });
});

/**
 * The worked example, checked by hand: a tram line that costs 1,000 to build in one year (civil works that
 * last the 40 years of the appraisal period, so no renewal and no value left), 10 a year to run, and gives its
 * users a benefit of 0.2 a day on 300 days, 60 a year, with no growth. Net benefit 50 a year for 40 years.
 * Later changes to the appraisal extend this example.
 */
describe("worked example", () => {
  const example = [
    line({
      spending: { civil: flat(1000), systems: Z, vehicles: Z, operating: flat(10) },
      userDay: 0.2,
    }),
  ];
  const prefs: Record<string, number> = {
    "appraisal.build_years": 1,
    "appraisal.period_years": 40,
    "appraisal.life.civil": 40,
    "appraisal.conversion_factor": 1,
    "appraisal.vot_growth": 0,
    "appraisal.design_stage": 3,
    ...FULL_FROM_OPENING,
  };
  const at = (income: string, own: Record<string, number> = {}) => {
    const inp = { ...input(example, { ...prefs, ...own }), income };
    return appraise(inp, 20);
  };
  // Present value of 1 a year: 30 years at 3 %, then 10 years at 2.5 % (discounted 30 years at 3 %).
  const a30 = (1 - 1.03 ** -30) / 0.03;
  const a10 = (1 - 1.025 ** -10) / 0.025;
  const years = a30 + a10 / 1.03 ** 30;

  it("discounts a high-income project at 3 %, and at 2.5 % after year 30", () => {
    expect(a30).toBeCloseTo(19.6004, 4);
    expect(a10).toBeCloseTo(8.7521, 4);
    expect(years).toBeCloseTo(23.2062, 4);
    const r = at("HIC").rows.find((x) => x.scope === "total")!.central;
    expect(r.rate).toBe(0.03);
    expect(r.user).toBeCloseTo(60 * years, 6);
    expect(r.user).toBeCloseTo(1392.37, 2);
    expect(r.operating).toBeCloseTo(10 * years, 6);
    expect(r.capital).toBeCloseTo(1000, 9);
    expect(r.enpv).toBeCloseTo(160.31, 2);
    expect(r.bcr!).toBeCloseTo(1392.37 / 1232.06, 4);
  });

  it("shows the ratio without the wider benefit next to the one with it, and its value for money category", () => {
    // The example with 5 a year of GDP growth from agglomeration, at 6 % over 40 years.
    const withGdp = [{ ...example[0]!, gdp: [5, 5, 5] as Triple }];
    const a40 = (1 - 1.06 ** -40) / 0.06;
    const r = appraise({ ...input(withGdp, prefs), income: "UMC" }, 20).rows.find(
      (x) => x.scope === "total",
    )!;
    const costs = 1000 + 10 * a40;
    expect(r.central.gdp).toBeCloseTo(5 * a40, 6);
    expect(r.central.bcr!).toBeCloseTo((65 * a40) / costs, 6);
    expect(r.central.bcrCore!).toBeCloseTo((60 * a40) / costs, 6);
    expect(r.central.enpvCore).toBeCloseTo(r.central.enpv - 5 * a40, 6);
    // 0.85 with the wider benefit and 0.78 without: both poor in the DfT's categories.
    expect(r.central.bcr!).toBeCloseTo(0.85, 2);
    expect(vfmCategory(r.central.bcr, prefs)).toBe("poor");
    // The categories start at 1, 1.5, 2 and 4, and a project may set its own thresholds.
    expect([-0.1, 0.99, 1, 1.49, 1.5, 2, 3.99, 4].map((b) => vfmCategory(b, prefs))).toEqual([
      "veryPoor",
      "poor",
      "low",
      "low",
      "medium",
      "high",
      "high",
      "veryHigh",
    ]);
    expect(vfmCategory(1.2, { ...prefs, "appraisal.vfm.medium": 1.1 })).toBe("medium");
    expect(vfmCategory(null, prefs)).toBeNull();
    expect(vfmCategory(Number.NaN, prefs)).toBeNull();
  });

  it("divides by the net cost to government when the project asks for it, fares off both sides", () => {
    const l = example[0]!;
    const inp = input([l], { ...prefs, "appraisal.period_years": 10 });
    const tl = { build: 1, period: 10 };
    // 20 a year of fares in the ten years of operation.
    const fares = { [l.id]: Array<number>(10).fill(20) };
    const ys = cashFlow(inp, [l], central, fares, tl);
    const all = present(ys, central, inp, [l]);
    expect(all.fares).toBeGreaterThan(0);
    expect(all.bcr!).toBeCloseTo(all.benefits / all.costs, 9);
    const netInput = input([l], { ...prefs, "appraisal.period_years": 10, [BCR_NET]: 1 });
    const net = present(ys, central, netInput, [l]);
    expect(net.bcr!).toBeCloseTo((all.benefits - all.fares) / (all.costs - all.fares), 9);
    // The net present value does not depend on which costs the ratio divides by.
    expect(net.enpv).toBeCloseTo(all.enpv, 9);
    expect(libraryValue(BCR_NET)[1]).toBe(0);
  });

  it("runs high and low growth as tests that move ridership and the value of time together", () => {
    expect(libraryValue(TEST_GROWTH[0])[1]).toBe(0.005);
    expect(libraryValue(TEST_GROWTH[1])[1]).toBe(0.005);
    const a = at("UMC");
    const test = (id: string) => a.tests.find((x) => x.id === id)!.result;
    const base = test("base");
    // Users' benefit of 60 a year growing by 0.5 % ridership and 0.5 % value of time a year from the second
    // year of operation, at 6 %.
    const grown = (g: number) => {
      let pv = 0;
      for (let k = 1; k <= 40; k++) pv += (60 * ((1 + g) * (1 + g)) ** (k - 1)) / 1.06 ** k;
      return pv;
    };
    expect(base.user).toBeCloseTo(grown(0), 6);
    expect(test("growth-high").user).toBeCloseTo(grown(0.005), 6);
    expect(test("growth-low").user).toBeCloseTo(grown(-0.005), 6);
    expect(test("growth-high").enpv).toBeGreaterThan(base.enpv);
    expect(test("growth-low").enpv).toBeLessThan(base.enpv);
    // Costs are the same in all three.
    expect(test("growth-high").costs).toBeCloseTo(base.costs, 9);
    // The project's own scenario values.
    const own = at("UMC", { [TEST_GROWTH[0]]: 0.01, [TEST_GROWTH[1]]: 0 });
    let pv = 0;
    for (let k = 1; k <= 40; k++) pv += (60 * 1.01 ** (k - 1)) / 1.06 ** k;
    expect(own.tests.find((x) => x.id === "growth-high")!.result.user).toBeCloseTo(pv, 6);
  });

  it("keeps one rate when the steps are set to 0, and for the other income groups", () => {
    const flat3 = at("HIC", { "appraisal.discount.after_30": 0 }).rows.find((x) => x.scope === "total")!;
    // 40 years at 3 %: 23.1148 a year of 50, less the 1,000.
    expect(flat3.central.enpv).toBeCloseTo(155.74, 2);
    const umc = at("UMC").rows.find((x) => x.scope === "total")!.central;
    expect(umc.rate).toBe(0.06);
    expect(umc.enpv).toBeCloseTo(-1000 + (50 * (1 - 1.06 ** -40)) / 0.06, 6);
  });

  it("shows the result at the other guides' rates, one rate for every year", () => {
    const by = Object.fromEntries(at("HIC").tests.map((t) => [t.id, t]));
    expect(by["rate-eu"]!.rate).toBe(0.05);
    expect(by["rate-us"]!.rate).toBe(0.07);
    expect(by["rate-adb"]!.rate).toBe(0.09);
    // 50 a year for 40 years at 5 %, 7 % and 9 %: 857.95, 666.59 and 537.87, less the 1,000.
    expect(by["rate-eu"]!.result.enpv).toBeCloseTo(-142.05, 2);
    expect(by["rate-us"]!.result.enpv).toBeCloseTo(-333.41, 2);
    expect(by["rate-adb"]!.result.enpv).toBeCloseTo(-462.13, 2);
    expect(by["rate-us"]!.result.rate).toBe(0.07);
    // The rate of return does not depend on the discount rate.
    expect(by["rate-us"]!.result.err).toBeCloseTo(by["base"]!.result.err!, 9);
  });

  it("shows the result over 60 years, with the renewal after 40 and the value left", () => {
    expect(paramValue("appraisal.period_years", "tram", undefined)).toEqual([25, 30, 60]);
    const t = at("HIC").tests.find((x) => x.id === "period-long")!;
    expect(t.years).toBe(60);
    // 50 a year for 60 years: 30 at 3 %, then 30 at 2.5 %.
    const b30 = (1 - 1.025 ** -30) / 0.025;
    const df = (year: number) => 1 / (1.03 ** 30 * 1.025 ** (year - 30));
    // The civil works are built again in year 41 of operation and half their life is left after year 60.
    const capital = 1000 + 1000 * df(41) - 500 * df(60);
    expect(t.result.capital).toBeCloseTo(capital, 6);
    expect(t.result.capital).toBeCloseTo(1215.79, 2);
    expect(t.result.enpv).toBeCloseTo(50 * (a30 + b30 / 1.03 ** 30) - capital, 6);
    expect(t.result.enpv).toBeCloseTo(195.38, 2);
    // The medium case keeps the 40 years.
    expect(at("HIC").rows.find((x) => x.scope === "total")!.timeline.period).toBe(40);
  });

  it("adds the optimism bias uplift of the design stage to the economic costs only", () => {
    const total = (a: ReturnType<typeof at>) => a.rows.find((x) => x.scope === "total")!;
    const none = total(at("HIC"));
    expect(none.central.uplift).toBe(0);
    // Outline design, the default: 33 % on the 1,000 of a tram line, all spent in year 1.
    const outline = total(at("HIC", { "appraisal.design_stage": 2 }));
    expect(libraryValue("appraisal.design_stage")[1]).toBe(2);
    expect(outline.central.uplift).toBeCloseTo(330, 9);
    expect(outline.central.capital).toBeCloseTo(1330, 9);
    expect(outline.central.enpv).toBeCloseTo(160.31 - 330, 2);
    // The operator's view keeps the estimate as it stands.
    expect(outline.central.fnpv).toBeCloseTo(none.central.fnpv, 9);
    // Concept: 56 %. A bus line: 46 %, 23 % and 0 %.
    expect(total(at("HIC", { "appraisal.design_stage": 1 })).central.capital).toBeCloseTo(1560, 9);
    expect(libraryValue("appraisal.optimism_bias.concept", "bus")[1]).toBe(0.46);
    expect(libraryValue("appraisal.optimism_bias.outline", "bus")[1]).toBe(0.23);
    expect(libraryValue("appraisal.optimism_bias.detailed", "bus")[1]).toBe(0);
    // The project's own uplift for the stage.
    const own = total(at("HIC", { "appraisal.design_stage": 2, "appraisal.optimism_bias.outline": 0.1 }));
    expect(own.central.capital).toBeCloseTo(1100, 9);
    // The construction cost of the draws: no range in the example, so every percentile is the same.
    expect(outline.capex).toEqual([1330, 1330, 1330, 1330]);
    // The tornado chart varies the uplift of the stage in use, not the others.
    const names = at("HIC", { "appraisal.design_stage": 2 }).tornado.map((b) => b.name);
    expect(names).toContain("appraisal.optimism_bias.outline");
    expect(names).not.toContain("appraisal.optimism_bias.concept");
  });

  it("varies the steps in the tornado chart only where the high-income rate applies", () => {
    expect(at("HIC").tornado.map((b) => b.name)).toContain("appraisal.discount.after_30");
    const names = at("UMC").tornado.map((b) => b.name);
    expect(names).not.toContain("appraisal.discount.after_30");
    expect(names.some((n) => n.startsWith("appraisal.test."))).toBe(false);
  });
});

/**
 * The worked example, extended for the country (#300, #301, #334), checked by hand: the same tram line in a
 * country with a quarter of the EU's GDP per head, saving 1,000 car-km a day on 300 days (300,000 a year) and
 * running on 100,000 kWh a year from a grid of 0.5 kg CO2e per kWh. One year of works starting in 2029, so
 * the first year of operation is 2030, when the World Bank's central carbon value is US$ 92 per tonne.
 */
describe("worked example: the project's country and greenhouse gases", () => {
  const country = { gdpPpp: 10_000, gdpPppEu: 40_000, grid: 0.5, gridFrom: "country" as const };
  const tram = line({
    spending: { civil: flat(1000), systems: Z, vehicles: Z, operating: flat(10) },
    userDay: 0.2,
    carKmDay: 1000,
    service: { electricityKwh: 100_000, dieselCo2eKg: 0, dieselBusKm: 0 },
  });
  const prefs: Record<string, number> = {
    "appraisal.build_years": 1,
    "appraisal.period_years": 40,
    "appraisal.life.civil": 40,
    "appraisal.conversion_factor": 1,
    "appraisal.vot_growth": 0,
    "appraisal.design_stage": 3,
    ...FULL_FROM_OPENING,
    "appraisal.start_year": 2029,
    // Only air pollution, so the transfer is easy to follow.
    "appraisal.external.air_pollution": 0.01,
    "appraisal.external.noise": 0,
    "appraisal.external.accidents": 0,
    "appraisal.external.congestion": 0,
  };
  const inp = (lines: AppraisalLine[], own: Record<string, number> = {}): AppraisalInput => ({
    ...input(lines, { ...prefs, ...own }),
    perUsd: 1,
    country,
  });
  const tl = { build: 1, period: 40 };

  it("scales a European external cost by the country's income, unless the project set its own", () => {
    // (10,000 ÷ 40,000) ^ 1.0 = 0.25 for air pollution; congestion's elasticity is 0.8.
    const own = { ...prefs };
    for (const k of ["air_pollution", "noise", "accidents", "congestion"])
      delete own[`appraisal.external.${k}`];
    const i = { ...inp([tram]), prefs: own };
    expect(transferFactor("air_pollution", central, i)).toBeCloseTo(0.25, 12);
    expect(transferFactor("congestion", central, i)).toBeCloseTo(0.25 ** 0.8, 12);
    expect(transferFactor("air_pollution", central, { ...i, country: null })).toBe(1);
    expect(
      transferFactor("air_pollution", central, { ...i, prefs: { "appraisal.transfer.air_pollution": 0 } }),
    ).toBe(1);
    // A value of the project's own is the country's already.
    expect(transferFactor("air_pollution", central, inp([tram]))).toBe(1);
    const ys = cashFlow(i, [tram], central, null, tl);
    // 300,000 car-km × the library's 0.015 × 0.25, the other European costs at 0.
    const lib = (k: string) => paramValue(k, "*", undefined)[1];
    const expected =
      300_000 *
      (lib("appraisal.external.air_pollution") * 0.25 +
        lib("appraisal.external.noise") * 0.25 +
        lib("appraisal.external.accidents") * 0.25 +
        lib("appraisal.external.congestion") * 0.25 ** 0.8);
    expect(ys[1]!.external).toBeCloseTo(expected, 6);
  });

  it("values the car-km saved and the service's emissions in tonnes times the carbon value of each year", () => {
    const ys = cashFlow(inp([tram]), [tram], central, null, tl);
    // 300,000 car-km × 0.21 kg = 63 t; 100,000 kWh × 0.5 kg = 50 t.
    expect(ys[1]!.tCar).toBeCloseTo(63, 9);
    expect(ys[1]!.tService).toBeCloseTo(50, 9);
    expect(ys[1]!.carbonCar).toBeCloseTo(63 * 92, 6);
    expect(ys[1]!.carbonService).toBeCloseTo(50 * 92, 6);
    // 2031: the value has grown by 2.25 %.
    expect(ys[2]!.carbonCar).toBeCloseTo(63 * 92 * 1.0225, 6);
    const p = present(ys, central, inp([tram]), [tram]);
    expect(p.carbon).toBeCloseTo(p.carbonCar - p.carbonService, 9);
    expect(p.benefits).toBeCloseTo(p.user + p.fares + p.external + p.carbon + p.gdp, 9);
    expect(p.tonnes).toMatchObject({ car: 63 * 40, service: 50 * 40, build: 0, payback: 0 });
    expect(p.tonnes.netYear).toBeCloseTo(13, 9);
  });

  it("uses the chosen carbon value set, or none", () => {
    const at = (set: number) =>
      cashFlow(inp([tram], { "appraisal.carbon.set": set }), [tram], central, null, tl);
    expect(at(2)[1]!.carbonCar).toBeCloseTo(63 * 417, 6);
    expect(at(3)[1]!.carbonCar).toBeCloseTo(63 * 345, 6);
    expect(at(4)[1]!.carbonCar).toBe(0);
    // The tonnes are counted whatever the value.
    expect(at(4)[1]!.tCar).toBeCloseTo(63, 9);
  });

  it("lets the grid's intensity fall a year and takes the diesel buses' air pollution off", () => {
    const bus = line({
      ...tram,
      mode: "bus",
      service: { electricityKwh: 100_000, dieselCo2eKg: 20_000, dieselBusKm: 1000 },
      carKmDay: 0,
    });
    const ys = cashFlow(
      inp([bus], { "appraisal.grid_decline": 0.1, "appraisal.external.bus_air_pollution": 0.1 }),
      [bus],
      central,
      null,
      tl,
    );
    expect(ys[1]!.tService).toBeCloseTo(50 + 20, 9);
    expect(ys[2]!.tService).toBeCloseTo(45 + 20, 9);
    // 1,000 bus-km × 0.1, the project's own value: not scaled.
    expect(ys[1]!.external).toBeCloseTo(-100, 9);
  });

  it("counts construction carbon in the years of works, with its payback", () => {
    const built = { ...tram, build: { at_grade: 0.01 } };
    const ys = cashFlow(inp([built]), [built], central, null, tl);
    // 0.01 km × 2,500 t = 25 t in 2029, valued at 92 ÷ 1.0225.
    expect(ys[0]!.tBuild).toBeCloseTo(25, 9);
    expect(ys[0]!.carbonBuild).toBeCloseTo((25 * 92) / 1.0225, 6);
    // 13 t a year net: paid back after 25 ÷ 13 years of operation.
    expect(tonnesOf(ys).payback).toBeCloseTo(25 / 13, 9);
    // Left out by the setting.
    const off = cashFlow(inp([built], { "appraisal.build_carbon.count": 0 }), [built], central, null, tl);
    expect(off[0]!.tBuild).toBe(0);
    // Too much to pay back in 40 years.
    const big = { ...tram, build: { tunnel: 10 } };
    expect(tonnesOf(cashFlow(inp([big]), [big], central, null, tl)).payback).toBeNull();
  });

  it("finds the carbon value that brings the ENPV to 0", () => {
    const a = appraise(inp([tram], { "appraisal.external.air_pollution": 0 }), 20);
    const s = a.switching.find((x) => x.id === "carbon")!;
    expect(s).toBeTruthy();
    const total = a.rows.find((r) => r.id === "total")!.central;
    const k = 1 + s.change!;
    expect(s.perTonne!.at).toBeCloseTo(92 * k, 6);
    // Every year's value moved by k: the ENPV is then 0.
    const ys = cashFlow(inp([tram], { "appraisal.external.air_pollution": 0 }), [tram], central, null, tl, {
      carbon: k,
    });
    expect(present(ys, central, inp([tram]), [tram]).enpv).toBeCloseTo(0, 3);
    expect(total.carbon).toBeGreaterThan(0);
  });

  it("varies only the carbon value set the project uses in the tornado chart", () => {
    const names = appraise(inp([tram]), 20).tornado.map((b) => b.name);
    expect(names).toContain("appraisal.carbon.worldbank");
    expect(names).not.toContain("appraisal.carbon.uk");
    expect(names).not.toContain("appraisal.carbon.set");
    expect(names).toContain("appraisal.car_co2e_kg_per_km");
  });

  it("says when the service's own emissions are not counted", () => {
    const notes = appraise(inp([{ ...tram, service: null }]), 20).notes;
    expect(inEnglish(notes).join(" ")).toMatch(/own emissions are not counted/);
    expect(inEnglish(appraise(inp([tram]), 20).notes).join(" ")).not.toMatch(/own emissions/);
  });
});

describe("worked example: what riders used before (#313, #335)", () => {
  // A Middle Eastern country with four times the EU's road deaths per person.
  const country = {
    gdpPpp: 10_000,
    gdpPppEu: 40_000,
    grid: 0,
    gridFrom: "country" as const,
    region: "MEA",
    roadDeaths: 20,
    roadDeathsEu: 5,
  };
  // 1,000 trips a weekday of 6 km by road, 300 hours door to door, time at 2 an hour.
  const riders = { trips: 1000, personKm: 6000, hours: 300, votHour: 2 };
  const tram = line({
    spending: { civil: flat(1000), systems: Z, vehicles: Z, operating: flat(10) },
    userDay: 0.2,
    carKmDay: 999,
    riders,
  });
  // Half came by car, a quarter by minibus, a quarter on existing buses; only air pollution is priced.
  const prefs: Record<string, number> = {
    "appraisal.build_years": 1,
    "appraisal.period_years": 40,
    "appraisal.life.civil": 40,
    "appraisal.conversion_factor": 1,
    "appraisal.vot_growth": 0,
    "appraisal.design_stage": 3,
    ...FULL_FROM_OPENING,
    "appraisal.start_year": 2029,
    "appraisal.carbon.set": 4,
    "appraisal.external.air_pollution": 0.01,
    "appraisal.external.noise": 0,
    "appraisal.external.accidents": 0,
    "appraisal.external.congestion": 0,
    "appraisal.prev.share.mea.car": 0.5,
    "appraisal.prev.share.mea.minibus": 0.25,
    "appraisal.prev.share.mea.motorcycle": 0,
    "appraisal.prev.share.mea.three_wheeler": 0,
    "appraisal.prev.share.mea.bus": 0.25,
    "appraisal.prev.share.mea.walk": 0,
    "appraisal.prev.share.mea.new": 0,
    "appraisal.prev.occupancy.car": 1.5,
    "appraisal.prev.occupancy.minibus": 10,
    "appraisal.prev.external.minibus.air_pollution": 2,
    "appraisal.prev.speed.car": 20,
    "appraisal.prev.speed.minibus": 10,
    "appraisal.prev.speed.bus": 10,
  };
  const inp = (lines: AppraisalLine[], own: Record<string, number> = {}): AppraisalInput => ({
    ...input(lines, { ...prefs, ...own }),
    perUsd: 1,
    country,
  });
  const tl = { build: 1, period: 40 };

  it("takes the shares of the country's region, scaled to add up to 1", () => {
    expect(prevShares(central, inp([tram]))).toEqual({
      car: 0.5,
      minibus: 0.25,
      motorcycle: 0,
      three_wheeler: 0,
      bus: 0.25,
      walk: 0,
      new: 0,
    });
    // The library's shares of every region add up to 1.
    for (const r of ["eas", "ecs", "lcn", "mea", "nac", "sas", "ssf"]) {
      const sum = ["car", "minibus", "motorcycle", "three_wheeler", "bus", "walk", "new"].reduce(
        (a, m) => a + libraryValue(`appraisal.prev.share.${r}.${m}`)[1],
        0,
      );
      expect(sum).toBeCloseTo(1, 9);
    }
    // Without a region there are none, and the demand run's car-km count as before.
    expect(prevShares(central, { ...inp([tram]), country: { ...country, region: null } })).toBeNull();
  });

  it("saves the vehicle-km of each previous mode, and their emissions and external costs", () => {
    const ys = cashFlow(inp([tram]), [tram], central, null, tl);
    // A day: 6,000 × 0.5 ÷ 1.5 = 2,000 car-km and 6,000 × 0.25 ÷ 10 = 150 minibus-km; buses keep running.
    // A year of 300 days: 600,000 car-km and 45,000 minibus-km; the run's 999 car-km are not used.
    const kg = paramValue("appraisal.car_co2e_kg_per_km", "*", undefined)[1];
    const minibusKg = paramValue("appraisal.prev.co2e.minibus", "*", undefined)[1];
    expect(ys[1]!.tCar).toBeCloseTo((600_000 * kg + 45_000 * minibusKg) / 1000, 9);
    // Air pollution at 0.01 a car-km, twice that for a minibus-km (own values: not scaled).
    expect(ys[1]!.external).toBeCloseTo(0.01 * (600_000 + 45_000 * 2), 6);
    const rows = previousModes(inp([tram]), [tram])!;
    const car = rows.find((r) => r.mode === "car")!;
    expect(car).toMatchObject({ trips: 500, vehicleKm: 2000, fares: null });
    expect(rows.find((r) => r.mode === "bus")).toMatchObject({ trips: 250, vehicleKm: null, co2eKg: null });
    expect(rows.find((r) => r.mode === "bus")!.fares).toBeCloseTo(
      250 * paramValue("appraisal.prev.fare.bus", "*", undefined)[1],
      9,
    );
    // A run from before #313 has no riders: its car-km saved count.
    const old = { ...tram, riders: null };
    expect(cashFlow(inp([old]), [old], central, null, tl)[1]!.external).toBeCloseTo(0.01 * 999 * 300, 6);
  });

  it("counts the time saved against the previous modes when the setting asks for it", () => {
    const run = cashFlow(inp([tram]), [tram], central, null, tl);
    expect(run[1]!.user).toBeCloseTo(0.2 * 300, 9);
    const own = inp([tram], { "appraisal.time_benefit.method": 2 });
    const ys = cashFlow(own, [tram], central, null, tl);
    // Before: 3,000 km by car at 20 km/h, 1,500 by minibus and 1,500 by bus at 10: 450 hours; now 300.
    // 150 hours × 2 an hour × 300 days.
    expect(ys[1]!.user).toBeCloseTo(150 * 2 * 300, 6);
    // Riders from fast motorcycles save less: half of them instead of the car.
    const moto = inp([tram], {
      "appraisal.time_benefit.method": 2,
      "appraisal.prev.share.mea.car": 0,
      "appraisal.prev.share.mea.motorcycle": 0.5,
      "appraisal.prev.speed.motorcycle": 30,
    });
    expect(cashFlow(moto, [tram], central, null, tl)[1]!.user).toBeCloseTo((400 - 300) * 2 * 300, 6);
    // New trips save no time: 3,000 km by car and 1,500 by minibus take 300 hours, against the new line's
    // 300 hours for the three quarters who travelled before.
    const fresh = inp([tram], {
      "appraisal.time_benefit.method": 2,
      "appraisal.prev.share.mea.bus": 0,
      "appraisal.prev.share.mea.new": 0.25,
    });
    expect(cashFlow(fresh, [tram], central, null, tl)[1]!.user).toBeCloseTo((300 - 225) * 2 * 300, 6);
  });

  it("raises the cost of accidents by the country's road deaths", () => {
    const own = { ...prefs };
    delete own["appraisal.external.accidents"];
    const i = { ...inp([tram]), prefs: own };
    // (20 ÷ 5) ^ 0.5 = 2.
    expect(deathsFactor(central, i)).toBeCloseTo(2, 12);
    expect(deathsFactor(central, { ...i, prefs: { ...own, "appraisal.road_deaths.elasticity": 0 } })).toBe(1);
    expect(deathsFactor(central, inp([tram]))).toBe(1);
    expect(deathsFactor(central, { ...i, country: { ...country, roadDeaths: null } })).toBe(1);
    const with2 = cashFlow(i, [tram], central, null, tl)[1]!.external;
    const with1 = cashFlow(
      { ...i, prefs: { ...own, "appraisal.road_deaths.elasticity": 0 } },
      [tram],
      central,
      null,
      tl,
    )[1]!.external;
    // The accident part doubles; the car's and the minibus's accidents add up per person-km.
    const acc =
      paramValue("appraisal.external.accidents", "*", undefined)[1] *
      transferFactor("accidents", central, i) *
      (2000 / 6000 +
        (150 / 6000) * paramValue("appraisal.prev.external.minibus.accidents", "*", undefined)[1]);
    expect(with2 - with1).toBeCloseTo(acc * 6000 * 300, 4);
  });

  it("charges the imported share of costs at the shadow exchange rate, in the economic case only", () => {
    const own = inp([tram], {
      "appraisal.shadow_exchange_rate_factor": 1.2,
      "benefit.domestic_share.civil": 0.5,
      "benefit.domestic_share.operating": 0.9,
    });
    const ys = cashFlow(own, [tram], central, null, tl);
    // 1,000 of works, half imported, 20 % more: 100; 10 a year of operation, 10 % imported: 0.2.
    expect(ys[0]!.shadow).toBeCloseTo(100, 9);
    expect(ys[1]!.shadow).toBeCloseTo(0.2, 9);
    const p = present(ys, central, own, [tram]);
    const base = present(cashFlow(inp([tram]), [tram], central, null, tl), central, inp([tram]), [tram]);
    expect(p.costs - base.costs).toBeCloseTo(p.shadow, 6);
    expect(p.fnpv).toBeCloseTo(base.fnpv, 9);
    expect(cashFlow(inp([tram]), [tram], central, null, tl).every((y) => y.shadow === 0)).toBe(true);
  });

  it("shows the commute's cost against each fifth's consumption", () => {
    const fares = {
      structure: "flat" as const,
      own: { "fare.flat": 1 },
      perIntl: 1,
      lines: [{ id: tram.id, name: "A", mode: "tram", color: "#c00", annual: flat(1000) }],
      trips: new Map(),
    };
    const a = affordability({
      ...inp([tram]),
      fares,
      country: { ...country, consumptionPpp: 12_000, quintiles: [8, 12, 16, 22, 42] },
    })!;
    // 44 single fares of 1; the poorest fifth consumes 12,000 × 1.111 × 0.08 × 5 ÷ 12 a month.
    expect(a.monthly).toBeCloseTo(44, 9);
    expect(a.income[0]).toBeCloseTo((12_000 * 1.111 * 0.4) / 12, 6);
    expect(a.share[0]).toBeCloseTo(44 / ((12_000 * 1.111 * 0.4) / 12), 9);
    expect(a.share[4]).toBeLessThan(a.share[0]!);
    expect(affordability({ ...inp([tram]), fares })).toBeNull();
  });

  it("says where each country value comes from", () => {
    const i = inp([tram]);
    expect(valueSource("appraisal.external.air_pollution", i.prefs, country)).toBe("planner");
    expect(valueSource("appraisal.external.noise", undefined, country)).toBe("scaled");
    expect(valueSource("appraisal.external.noise", undefined, null)).toBe("default");
    expect(valueSource("appraisal.road_deaths.elasticity", undefined, country)).toBe("country");
    expect(valueSource("appraisal.prev.share.mea.car", undefined, country)).toBe("default");
    expect(valueSource("appraisal.life.civil", undefined, country)).toBeNull();
    // The settings show the shares of the country's region only.
    const keys = appraisalSettingGroups("UMC", "MEA").flatMap((g) => g.keys);
    expect(keys).toContain("appraisal.prev.share.mea.minibus");
    expect(keys).not.toContain("appraisal.prev.share.sas.minibus");
  });

  it("varies the region's shares in the tornado chart, and the speeds only for the time from them", () => {
    const names = appraise(inp([tram]), 20).tornado.map((b) => b.name);
    expect(names.some((n) => n.startsWith("appraisal.prev.share.mea."))).toBe(true);
    expect(names.some((n) => n.startsWith("appraisal.prev.share.sas."))).toBe(false);
    expect(names.some((n) => n.startsWith("appraisal.prev.speed."))).toBe(false);
    const timed = appraise(inp([tram], { "appraisal.time_benefit.method": 2 }), 20).tornado.map(
      (b) => b.name,
    );
    expect(timed.some((n) => n.startsWith("appraisal.prev.speed."))).toBe(true);
  });

  it("says when the previous modes are not known", () => {
    const noRegion = appraise({ ...inp([tram]), country: { ...country, region: null } }, 20).notes;
    expect(inEnglish(noRegion).join(" ")).toMatch(/no World Bank region/);
    const old = appraise(inp([{ ...tram, riders: null }]), 20).notes;
    expect(inEnglish(old).join(" ")).toMatch(/Run the demand model again/);
    expect(inEnglish(appraise(inp([tram]), 20).notes).join(" ")).not.toMatch(/region|previous mode/);
  });
});

describe("worked example: ridership risk and the shadow wage (#302, #303)", () => {
  // The first worked example: 1,000 of civil works in one year, 10 a year to run, 0.2 a weekday of users'
  // benefit on 300 weekdays: 60 a year. No discounting in year 1 (the works).
  const tram = line({
    spending: { civil: flat(1000), systems: Z, vehicles: Z, operating: flat(10) },
    userDay: 0.2,
  });
  const bus = line({ id: "street:0", mode: "bus", spending: tram.spending, userDay: 0.2 });
  const prefs: Record<string, number> = {
    "appraisal.build_years": 1,
    "appraisal.period_years": 40,
    "appraisal.life.civil": 40,
    "appraisal.conversion_factor": 1,
    "appraisal.vot_growth": 0,
    "appraisal.design_stage": 3,
  };
  const inp = (lines: AppraisalLine[], own: Record<string, number> = {}): AppraisalInput =>
    input(lines, { ...prefs, ...own });
  const tl = { build: 1, period: 40 };
  const user = (own: Record<string, number> = {}) =>
    cashFlow(inp([tram], own), [tram], central, null, tl).map((y) => y.user);

  it("builds ridership up over the first three years of operation", () => {
    expect(libraryValue("appraisal.ramp_up.year1")[1]).toBe(0.75);
    expect(libraryValue("appraisal.ramp_up.year2")[1]).toBe(0.9);
    expect(libraryValue("appraisal.ramp_up.year3")[1]).toBe(1);
    const u = user();
    expect(u[0]).toBe(0);
    expect(u[1]).toBeCloseTo(45, 9);
    expect(u[2]).toBeCloseTo(54, 9);
    expect(u[3]).toBeCloseTo(60, 9);
    expect(u[40]).toBeCloseTo(60, 9);
    // Set to 1, the full ridership counts from opening, as before.
    expect(user(FULL_FROM_OPENING)[1]).toBeCloseTo(60, 9);
    // Fares and the car-km saved follow the same shares.
    const withCars = line({ ...tram, carKmDay: 1000 });
    const ys = cashFlow(
      inp([withCars], {
        "appraisal.external.air_pollution": 0.01,
        "appraisal.external.noise": 0,
        "appraisal.external.accidents": 0,
        "appraisal.external.congestion": 0,
      }),
      [withCars],
      central,
      { "rail:a": [100, 100, 100, 100] },
      tl,
    );
    expect(ys[1]!.fares).toBeCloseTo(75, 9);
    expect(ys[2]!.fares).toBeCloseTo(90, 9);
    expect(ys[3]!.fares).toBeCloseTo(100, 9);
    expect(ys[1]!.external).toBeCloseTo(1000 * 300 * 0.01 * 0.75, 9);
  });

  it("scales the forecast by the planner's correction, 1 by default", () => {
    expect(libraryValue("appraisal.forecast_correction")[1]).toBe(1);
    const u = user({ ...FULL_FROM_OPENING, "appraisal.forecast_correction": 0.6 });
    expect(u[1]).toBeCloseTo(36, 9);
    // It is the planner's choice: the Monte Carlo run keeps it.
    expect(POLICY.has("appraisal.forecast_correction")).toBe(true);
  });

  it("tests ridership as in past rail projects: rail lines 40 % below the forecast", () => {
    expect(libraryValue("appraisal.test.ridership_past_rail", "tram")[1]).toBe(0.4);
    expect(libraryValue("appraisal.test.ridership_past_rail", "bus")[1]).toBe(0);
    const a = appraise(inp([tram, bus], FULL_FROM_OPENING), 20);
    const base = a.tests.find((x) => x.id === "base")!.result;
    const past = a.tests.find((x) => x.id === "ridership-past-rail")!;
    expect(past.share).toBe(0.4);
    // The tram's 60 a year falls to 36; the bus keeps its 60.
    const both = present(
      cashFlow(inp([tram, bus], FULL_FROM_OPENING), [tram, bus], central, null, tl),
      central,
      inp([tram, bus], FULL_FROM_OPENING),
      [tram, bus],
    );
    expect(past.result.user).toBeCloseTo(both.user * 0.8, 6);
    expect(base.user).toBeCloseTo(both.user, 6);
    // A project without rail lines has no such test.
    expect(
      appraise(inp([bus], FULL_FROM_OPENING), 20).tests.some((x) => x.id === "ridership-past-rail"),
    ).toBe(false);
  });

  it("charges the labour share at the shadow wage, in the economic case only", () => {
    const own = {
      ...FULL_FROM_OPENING,
      "appraisal.shadow_wage_factor": 0.6,
      "appraisal.labour_share.civil": 0.4,
      "appraisal.labour_share.operating": 0.5,
    };
    const p = present(cashFlow(inp([tram], own), [tram], central, null, tl), central, inp([tram], own), [
      tram,
    ]);
    const base = present(
      cashFlow(inp([tram], FULL_FROM_OPENING), [tram], central, null, tl),
      central,
      inp([tram], FULL_FROM_OPENING),
      [tram],
    );
    // 1,000 × (0.6 × 1 + 0.4 × 0.6) = 840; 10 a year × (0.5 + 0.5 × 0.6) = 8 a year.
    expect(p.capital).toBeCloseTo(840, 6);
    expect(p.operating).toBeCloseTo(base.operating * 0.8, 6);
    expect(p.wage).toBeCloseTo(-160 - base.operating * 0.2, 6);
    expect(p.costs).toBeCloseTo(base.costs + p.wage, 6);
    // The financial costs stay as paid, side by side with the economic ones.
    expect(p.capitalFin).toBeCloseTo(1000, 6);
    expect(p.operatingFin).toBeCloseTo(base.operating, 6);
    expect(p.fnpv).toBeCloseTo(base.fnpv, 9);
    // Without a factor of its own, labour takes the conversion factor like the rest: nothing changes.
    expect(libraryValue("appraisal.shadow_wage_factor")[1]).toBe(1);
    expect(base.wage).toBe(0);
    const half = { ...FULL_FROM_OPENING, "appraisal.conversion_factor": 0.5 };
    const h = present(cashFlow(inp([tram], half), [tram], central, null, tl), central, inp([tram], half), [
      tram,
    ]);
    expect(h.capital).toBeCloseTo(500, 6);
    expect(h.wage).toBe(0);
    // With a conversion factor, the shadow wage replaces it on the labour share only.
    const cf = {
      ...FULL_FROM_OPENING,
      "appraisal.conversion_factor": 0.9,
      "appraisal.shadow_wage_factor": 0.9,
    };
    const q = present(cashFlow(inp([tram], cf), [tram], central, null, tl), central, inp([tram], cf), [tram]);
    expect(q.capital).toBeCloseTo(900, 6);
    expect(q.wage).toBeCloseTo(0, 9);
  });

  it("puts the settings in their groups and keeps the shadow wage out of the tornado chart", () => {
    const groups = appraisalSettingGroups("UMC");
    const keys = (title: string) => groups.find((g) => g.title === title)!.keys;
    expect(keys("apr.group.ridershipRisk")).toEqual([
      "appraisal.forecast_correction",
      "appraisal.ramp_up.year1",
      "appraisal.ramp_up.year2",
      "appraisal.ramp_up.year3",
    ]);
    expect(keys("apr.group.shadowWage")[0]).toBe("appraisal.shadow_wage_factor");
    expect(keys("apr.group.testRates")).toContain("appraisal.test.ridership_past_rail");
    const names = appraise(inp([tram], { "appraisal.shadow_wage_factor": 0.6 }), 20).tornado.map(
      (b) => b.name,
    );
    expect(names).toContain("appraisal.ramp_up.year1");
    expect(names).toContain("appraisal.labour_share.civil");
    expect(names).not.toContain("appraisal.shadow_wage_factor");
  });
});

describe("health from walking and fuel tax lost (#305)", () => {
  // 1,000 trips a weekday switch from car and walk 10 minutes each to, between and from the stops.
  const walking = line({ carWalk: { trips: 1000, minutes: 10_000 }, carKmDay: 1000, userDay: 0 });

  it("counts deaths prevented by the HEAT method, by hand", () => {
    // 1,000 ÷ 1.82 = 549.45 walkers, 18.2 minutes a weekday each on 300 weekdays: 104.64 minutes a week.
    // Risk falls by 11 % × 104.64 ÷ 168 = 6.851 %; 549.45 × 0.0033 × 0.06851 = 0.1242 deaths a year.
    const d = deathsPrevented(1000, 10_000, 300, central, { prefs: {} });
    expect(d).toBeCloseTo(0.0033 * 0.11 * (10_000 / 168) * (300 / (365.25 / 7)), 9);
    expect(d).toBeCloseTo(0.1242, 4);
    // 100 minutes a trip: the fall is capped at 30 % (relative risk 0.70).
    expect(deathsPrevented(1000, 100_000, 300, central, { prefs: {} })).toBeCloseTo(
      (1000 / 1.82) * 0.0033 * 0.3,
      9,
    );
    // The country's adult mortality twice the United Kingdom's doubles it.
    const country = { gdpPpp: null, gdpPppEu: null, grid: 0, gridFrom: "library" as const };
    expect(
      deathsPrevented(1000, 10_000, 300, central, {
        prefs: {},
        country: { ...country, adultMortality: 140, adultMortalityUk: 70 },
      }),
    ).toBeCloseTo(2 * d, 9);
  });

  it("values them at the value of a statistical life, transferred by income, as a benefit of its own", () => {
    const years = cashFlow(input([walking]), [walking], central, null, { build: 1, period: 10 });
    const perYear = 0.0033 * 0.11 * (10_000 / 168) * (300 / (365.25 / 7)) * 5_400_000;
    expect(years[1]!.health).toBeCloseTo(perYear, 3);
    expect(perYear).toBeCloseTo(670_840, -1);
    const r = present(years, central, input([walking]), [walking]);
    expect(r.health).toBeCloseTo(
      npv(
        years.map((y) => y.health),
        0.1,
      ),
      3,
    );
    expect(r.benefits).toBeCloseTo(r.user + r.fares + r.external + r.health + r.carbon + r.gdp, 3);
    // At half the EU's income and an elasticity of 1, the value of a statistical life is halved.
    const poorer = {
      ...input([walking]),
      country: { gdpPpp: 25_000, gdpPppEu: 50_000, grid: 0, gridFrom: "library" as const },
    };
    expect(cashFlow(poorer, [walking], central, null, { build: 1, period: 10 })[1]!.health).toBeCloseTo(
      perYear / 2,
      3,
    );
    // Switched off, the row is 0 and the rest is unchanged.
    const off = cashFlow(input([walking], { ...PREFS, [HEALTH_COUNT]: 0 }), [walking], central, null, {
      build: 1,
      period: 10,
    });
    expect(off.every((y) => y.health === 0)).toBe(true);
    expect(off[1]!.external).toBeCloseTo(years[1]!.external, 6);
  });

  it("uses the riders' walking times the car's share of the previous modes when the region's shares apply", () => {
    const withRiders = line({
      userDay: 0,
      riders: { trips: 2000, personKm: 10_000, hours: 1000, votHour: 1, walkMin: 20_000 },
    });
    const inp = {
      ...input([withRiders]),
      country: { gdpPpp: null, gdpPppEu: null, grid: 0, gridFrom: "library" as const, region: "MEA" },
    };
    const car = prevShares(central, inp)!.car;
    const years = cashFlow(inp, [withRiders], central, null, { build: 1, period: 10 });
    expect(years[1]!.health).toBeCloseTo(
      deathsPrevented(2000 * car, 20_000 * car, 300, central, inp) * 5_400_000,
      3,
    );
  });

  it("counts the fuel tax lost as a cost to the public budget only, not in the ENPV", () => {
    const prefs = { ...PREFS, [FUEL_DUTY]: 0.5 };
    const years = cashFlow(input([walking], prefs), [walking], central, null, { build: 1, period: 10 });
    // 1,000 car-km a weekday × 300 × 0.07 litres × 0.5 a litre = 10,500 a year.
    expect(years[1]!.fuelTax).toBeCloseTo(10_500, 6);
    const base = present(years, central, input([walking], prefs), [walking]);
    const none = present(
      cashFlow(input([walking]), [walking], central, null, { build: 1, period: 10 }),
      central,
      input([walking]),
      [walking],
    );
    expect(base.enpv).toBeCloseTo(none.enpv, 6);
    expect(base.bcr).toBeCloseTo(none.bcr!, 9);
    // In the ratio to the net cost to government, it adds to the costs.
    const net = { ...prefs, [BCR_NET]: 1 };
    const r = present(years, central, input([walking], net), [walking]);
    expect(r.bcr).toBeCloseTo((r.benefits - r.fares) / (r.costs - r.fares + r.fuelTax), 9);
    expect(r.fuelTax).toBeCloseTo(
      npv(
        years.map((y) => y.fuelTax),
        0.1,
      ),
      6,
    );
  });

  it("says when the demand run gives no walking, and keeps the switch out of the tornado chart", () => {
    const old = line({ carWalk: null });
    expect(inEnglish(appraise(input([old]), 20).notes).join(" ")).toContain("counted walking to the stops");
    const a = appraise(input([walking]), 20);
    expect(inEnglish(a.notes).join(" ")).not.toContain("counted walking to the stops");
    expect(a.tornado.map((b) => b.name)).not.toContain(HEALTH_COUNT);
    expect(a.tornado.map((b) => b.name)).toContain("appraisal.health.vsl");
    expect(POLICY.has(HEALTH_COUNT)).toBe(true);
  });
});

describe("ridership back-check (#337)", () => {
  const summary = (id: string, mode: string, lengthKm: number, inService: number) =>
    ({
      id,
      name: id,
      mode,
      color: "#000",
      lengthKm,
      inService,
      fleet: inService,
      hoursPerYear: 0,
      kmPerYear: 0,
    }) as LineSummary;

  it("divides a line's weekday boardings by its route-km and vehicles and compares them with built systems", () => {
    // 3,000,000 boardings a year over 300 weekday equivalents: 10,000 a weekday on 5 route-km and 20 buses.
    const brt = line({ id: "street:1", name: "BRT 1", mode: "brt", annual: flat(3_000_000) });
    const bus = line({ id: "street:2", name: "Bus 2", mode: "bus", annual: flat(3_000_000) });
    const tram = line({ annual: flat(300_000), riders: { trips: 700, personKm: 0, hours: 0, votHour: 0 } });
    const rows = ridershipBackCheck(
      [brt, bus, tram, line({ id: ":bus", shown: false })],
      [summary("street:1", "brt", 5, 20), summary("street:2", "bus", 5, 20), summary("rail:a", "tram", 0, 4)],
      undefined,
    );
    expect(rows.map((r) => r.id)).toEqual(["street:1", "street:2", "rail:a"]);
    const [b, u, tr] = rows as [BackCheckRow, BackCheckRow, BackCheckRow];
    expect(b.boardings).toBe(10_000);
    // 2,000 a route-km lies within Kogdenko's 1,800–8,300; BRT has no per-vehicle reference.
    expect(b.perRouteKm).toEqual({ value: 2000, range: [1800, 8300], verdict: "within" });
    expect(b.perVehicle).toEqual({ value: 500, range: null, verdict: null });
    // 500 a bus is below Dhaka's 950; buses have no per-route-km reference.
    expect(u.perVehicle).toEqual({ value: 500, range: [950, 950], verdict: "below" });
    expect(u.perRouteKm.range).toBeNull();
    // Linked trips come from the demand run; no route-km gives no value.
    expect(b.linked).toBeNull();
    expect(tr.linked).toBe(700);
    expect(tr.perRouteKm.value).toBeNull();
    expect(tr.perVehicle).toEqual({ value: 250, range: null, verdict: null });
    // A range the project enters for its mode is used, and a result above it is flagged.
    const own = ridershipBackCheck([brt], [summary("street:1", "brt", 5, 20)], {
      "appraisal.backcheck.boardings_per_route_km.brt": 500,
    });
    expect(own[0]!.perRouteKm.verdict).toBe("above");
    expect(appraisalSettingGroups("UMC").find((g) => g.title === "apr.group.backcheck")?.keys).toEqual([
      BACKCHECK_ROUTE_KM,
      BACKCHECK_VEHICLE,
    ]);
  });
});

describe("contingency by design stage (#332)", () => {
  it("is off by default and takes the stage's P50 and P90 when on", () => {
    expect(stageContingency({})).toBeNull();
    expect(libraryValue("appraisal.contingency.by_stage")[1]).toBe(0);
    const on = (stage: number) =>
      stageContingency({ "appraisal.contingency.by_stage": 1, "appraisal.design_stage": stage });
    expect(on(1)!.stage).toBe("strategic");
    expect(on(1)!.shares[1]).toBeCloseTo(0.15, 9);
    expect(on(1)!.shares[2]).toBeCloseTo(0.5, 9);
    expect(on(1)!.shares[0]).toBeCloseTo(0.045, 9);
    expect(on(2)!.stage).toBe("concept");
    expect(on(2)!.shares[1]).toBeCloseTo(0.125, 9);
    expect(on(2)!.shares[2]).toBeCloseTo(0.325, 9);
    expect(on(3)!.stage).toBe("pre_tender");
    expect(on(3)!.shares[1]).toBeCloseTo(0.05, 9);
    expect(on(3)!.shares[2]).toBeCloseTo(0.1, 9);
  });

  it("draws the contingency with its median at the P50 and its 90th percentile at the P90", () => {
    const t: Triple = [45, 150, 500];
    expect(lognormalDraw(t, 0.5)).toBeCloseTo(150, 6);
    expect(lognormalDraw(t, 0.9)).toBeCloseTo(500, 4);
    expect(lognormalDraw(t, 0.1)).toBeCloseTo(45, 4);
    expect(normalQuantile(0.975)).toBeCloseTo(1.959964, 5);
    // A triangular range from 0 cannot reach a P90 above 2.33 times its median; the stage asks for 3.3.
    expect(500 / 150).toBeGreaterThan((1 / (1 - Math.sqrt(0.5))) * (1 - Math.sqrt(0.1)));
  });

  it("counts the contingency as construction, so the P50 and P90 cost follow the stage", () => {
    const tram = line({
      spending: {
        civil: flat(1000),
        systems: Z,
        vehicles: Z,
        operating: flat(10),
        contingency: [45, 150, 500],
      },
    });
    const a = appraise(input([tram]), 400);
    const total = a.rows.find((r) => r.scope === "total")!;
    // Medium case: 1,000 and the P50 of 150, with the value left of civil works.
    const without = appraise(input([line({ spending: { ...tram.spending, contingency: undefined } })]), 20);
    expect(total.central.capital).toBeCloseTo(
      without.rows.find((r) => r.scope === "total")!.central.capital * 1.15,
      6,
    );
    // The draws: P50 near 1,150 and P90 near 1,500.
    expect(total.capex[1]).toBeGreaterThan(1120);
    expect(total.capex[1]).toBeLessThan(1180);
    expect(total.capex[3]).toBeGreaterThan(1400);
    expect(total.capex[3]).toBeLessThan(1600);
    expect(a.tornado.map((b) => b.name)).toContain("input.contingency");
    // The construction cost the multi-criteria analysis scores includes it.
    expect(mcaLines([tram], new Map(), null)[0]!.values.construction_cost).toBeCloseTo(1150, 6);
  });
});

describe("appraisal inputs for the country and greenhouse gases", () => {
  it("takes what each line builds from the cost tables, new works only, shared items by vehicle-km", () => {
    const est = {
      items: [
        {
          category: "tbm",
          mode: "metro",
          line: "rail:a",
          label: "",
          quantity: 2,
          unit: "km",
          rate: Z,
          amount: Z,
          param: "cost.civil.tbm_per_km",
        },
        {
          category: "elevated",
          mode: "metro",
          line: null,
          label: "",
          quantity: 3,
          unit: "km",
          rate: Z,
          amount: Z,
          param: "cost.civil.elevated_per_km",
        },
        {
          category: "viaduct",
          mode: "metro",
          line: null,
          label: "",
          quantity: 9,
          unit: "km",
          rate: Z,
          amount: Z,
          param: "cost.civil.refurbish_structure_per_km",
        },
        {
          category: "stations",
          mode: "metro",
          line: null,
          label: "",
          quantity: 4,
          unit: "",
          rate: Z,
          amount: Z,
          param: "cost.station.underground_deep",
        },
      ],
      lines: [
        {
          id: "rail:a",
          name: "A",
          mode: "metro",
          color: "",
          lengthKm: 1,
          inService: 1,
          fleet: 1,
          hoursPerYear: 1,
          kmPerYear: 300,
        },
        {
          id: "rail:b",
          name: "B",
          mode: "metro",
          color: "",
          lengthKm: 1,
          inService: 1,
          fleet: 1,
          hoursPerYear: 1,
          kmPerYear: 100,
        },
      ],
      modes: ["metro"],
      notes: [],
    } as CostEstimate;
    const q = buildQuantities(est);
    expect(q.get("rail:a")).toEqual({ tunnel: 2, elevated: 2.25, station_underground: 3 });
    expect(q.get("rail:b")).toEqual({ elevated: 0.75, station_underground: 1 });
  });

  it("gives each line its service's energy, null without the energy table", () => {
    const energy = {
      lines: [
        {
          id: "street:0",
          name: "Bus",
          mode: "bus",
          vehicle_km: 1000,
          electricity_kwh: 500,
          diesel_l: 300,
          energy_kwh: 0,
          co2e_kg: 0,
          co2e_electric_kg: 0,
          co2e_diesel_kg: 900,
          place_km: 0,
          electric_share: 0.25,
          kwh_per_vkm: 0,
          g_per_vkm: 0,
          g_per_place_km: null,
          per_place: false,
          missing: [],
        },
      ],
      by_mode: {},
      total: {} as never,
    };
    const l = line({ id: "street:0", mode: "bus" });
    expect(withEnergyAndBuild([l], energy, null)[0]!.service).toEqual({
      electricityKwh: 500,
      dieselCo2eKg: 900,
      dieselBusKm: 750,
    });
    expect(withEnergyAndBuild([l], null, null)[0]!.service).toBeNull();
  });

  it("counts the service's electricity at the project's own grid, else the country's, else the library's", () => {
    const facts = {
      gdpPpp: { year: 2024, value: 5 },
      gdpPppEu: { year: 2025, value: 50 },
      grid: { year: 2024, kgPerKwh: 0.7 },
    };
    expect(countryFacts(facts, 0.1, 0.2)).toEqual({
      gdpPpp: 5,
      gdpPppEu: 50,
      grid: 0.1,
      gridFrom: "project",
      region: null,
      roadDeaths: null,
      roadDeathsEu: null,
      consumptionPpp: null,
      quintiles: null,
      adultMortality: null,
      adultMortalityUk: null,
    });
    // The region, road deaths, consumption and its fifths, for the previous modes and affordability.
    expect(
      countryFacts(
        {
          ...facts,
          country: { region: "SAS" },
          roadDeaths: { year: 2021, value: 15 },
          roadDeathsEu: { year: 2021, value: 4.5 },
          consumptionPpp: { year: 2024, value: 4000 },
          quintiles: { year: 2022, shares: [8, 12, 16, 22, 42] },
          adultMortality: { year: 2022, value: 160 },
          adultMortalityUk: { year: 2022, value: 73.6 },
        },
        undefined,
        0.2,
      ),
    ).toMatchObject({
      region: "SAS",
      roadDeaths: 15,
      roadDeathsEu: 4.5,
      consumptionPpp: 4000,
      quintiles: [8, 12, 16, 22, 42],
      adultMortality: 160,
      adultMortalityUk: 73.6,
    });
    expect(countryFacts(facts, undefined, 0.2)).toMatchObject({ grid: 0.7, gridFrom: "country" });
    expect(countryFacts(null, undefined, 0.2)).toMatchObject({
      gdpPpp: null,
      gdpPppEu: null,
      grid: 0.2,
      gridFrom: "library",
      region: null,
    });
  });
});

describe("appraisal", () => {
  const lines = [
    line({
      spending: { civil: [600, 800, 1200], systems: [150, 200, 300], vehicles: Z, operating: [8, 10, 14] },
    }),
    line({
      id: "street:0",
      name: "Bus 1",
      mode: "bus",
      color: "#00c",
      spending: { civil: flat(20), systems: Z, vehicles: flat(30), operating: flat(5) },
      annual: [400_000, 500_000, 700_000],
      userDay: 50,
    }),
    line({
      id: ":tram",
      name: "Shared tram items",
      shown: false,
      spending: { civil: flat(100), systems: Z, vehicles: Z, operating: Z },
      userDay: 0,
    }),
  ];
  const prefs = { ...PREFS };
  delete prefs["appraisal.build_years"];
  delete prefs["appraisal.period_years"];
  const a = appraise(input(lines, prefs), 60);

  it("gives a row per shown line, per mode and in total, on the longest timeline of their modes", () => {
    expect(a.rows.map((r) => r.id)).toEqual(["rail:a", "street:0", "mode:tram", "total"]);
    const by = Object.fromEntries(a.rows.map((r) => [r.id, r]));
    expect(by["rail:a"]!.timeline).toEqual({ build: 4, period: 30 });
    expect(by["street:0"]!.timeline).toEqual({ build: 2, period: 20 });
    expect(by["total"]!.timeline).toEqual({ build: 4, period: 30 });
    // The mode counts the items no line runs on yet.
    expect(by["mode:tram"]!.central.capital).toBeGreaterThan(by["rail:a"]!.central.capital);
    for (const r of a.rows) {
      expect(r.enpv[0]).toBeLessThanOrEqual(r.enpv[1]);
      expect(r.enpv[1]).toBeLessThanOrEqual(r.enpv[2]);
    }
    expect(a.years).toHaveLength(34);
  });

  it("gives no benefit-cost ratio for a line without costs (a ferry is not costed yet)", () => {
    const free = line({ spending: { civil: Z, systems: Z, vehicles: Z, operating: Z } });
    const r = appraise(input([free], PREFS), 20).rows.find((x) => x.id === "rail:a")!;
    expect(r.central.bcr).toBeNull();
    expect(r.bcr.every((v) => Number.isNaN(v))).toBe(true);
  });

  it("finds switching values that bring the ENPV to 0", () => {
    const base = a.tests[0]!.result;
    const capex = a.switching.find((s) => s.id === "capex")!;
    expect(capex.change).toBeCloseTo(base.enpv / base.capital, 9);
    const shifted = appraise(
      input(
        lines.map((l) => ({ ...l })),
        prefs,
      ),
      20,
    ).tests[0]!.result;
    expect(shifted.enpv).toBeCloseTo(base.enpv, 6);
    const demand = a.switching.find((s) => s.id === "demand")!;
    // Scaling ridership by 1 + change leaves nothing.
    const k = 1 + demand.change!;
    expect(base.user * k + base.fares * k + base.external * k + base.gdp - base.costs).toBeCloseTo(0, 6);
  });

  it("gives no switching value where a cost would have to fall below zero", () => {
    // A heavy loss: even with no operating cost at all the ENPV stays below 0.
    const heavy = appraise(
      input(
        lines.map((l) => ({ ...l, userDay: 0, annual: [0, 0, 0] })),
        prefs,
      ),
      20,
    );
    const base = heavy.tests[0]!.result;
    for (const s of heavy.switching) {
      if (s.change !== null) expect(s.change).toBeGreaterThanOrEqual(-1);
    }
    const opex = heavy.switching.find((s) => s.id === "opex")!;
    if (base.enpv + opex.value < 0) expect(opex).toMatchObject({ change: null, impossible: true });
    expect(heavy.switching.some((s) => s.impossible)).toBe(true);
  });

  it("runs the standard tests", () => {
    const by = Object.fromEntries(a.tests.map((t) => [t.id, t.result]));
    expect(by["capex20"]!.enpv).toBeLessThan(by["base"]!.enpv);
    expect(by["capex40"]!.enpv).toBeLessThan(by["capex20"]!.enpv);
    expect(by["demand-20"]!.user).toBeCloseTo(by["base"]!.user * 0.8, 6);
    expect(by["delay2"]!.user).toBeLessThan(by["base"]!.user);
    expect(by["opex10"]!.operating).toBeCloseTo(by["base"]!.operating * 1.1, 6);
  });

  it("ranks the values by how far they move the ENPV", () => {
    expect(a.tornado.length).toBeGreaterThan(3);
    const swing = a.tornado.map((b) => Math.abs(b.high - b.low));
    expect(swing).toEqual([...swing].sort((x, y) => y - x));
    const capex = a.tornado.find((b) => b.name === "input.capex")!;
    expect(capex.low).toBeGreaterThan(capex.high);
    // Only the social rate of the project's country is varied.
    expect(a.tornado.some((b) => b.name === "appraisal.discount.social_high")).toBe(false);
    expect(a.tornado.some((b) => b.name === "appraisal.discount.social_upper_middle")).toBe(true);
  });

  it("says when the demand run's benefits are missing", () => {
    const none = appraise(input([line({ userDay: null, carKmDay: null })]), 20);
    expect(inEnglish(none.notes).join(" ")).toMatch(/No demand run/);
    expect(none.switching.some((s) => s.id === "user")).toBe(false);
    expect(none.rows[0]!.central.user).toBe(0);
  });

  it("gives the same numbers again", () => {
    const b = appraise(input(lines, prefs), 60);
    expect(b.rows.map((r) => r.enpv)).toEqual(a.rows.map((r) => r.enpv));
  });
});

describe("multi-criteria analysis", () => {
  const lines = [
    {
      id: "a",
      name: "A",
      color: "#c00",
      values: { enpv: 100, ridership: 10, jobs: 5, education: 1, healthcare: 0, construction_cost: 50 },
    },
    {
      id: "b",
      name: "B",
      color: "#00c",
      values: { enpv: 0, ridership: 20, jobs: 5, education: null, healthcare: 0, construction_cost: 100 },
    },
  ];

  it("scores each criterion 0–100 between the lines and weighs them", () => {
    const r = mca(lines, null, undefined);
    expect(r.criteria.reduce((s, c) => s + c.share, 0)).toBeCloseTo(1, 9);
    const a = r.lines.find((l) => l.id === "a")!;
    const b = r.lines.find((l) => l.id === "b")!;
    expect(a.scores.enpv).toBe(100);
    expect(b.scores.enpv).toBe(0);
    // Lower cost is better.
    expect(a.scores.construction_cost).toBe(100);
    // Equal values score 100 for both; a missing value scores nothing.
    expect(a.scores.jobs).toBe(100);
    expect(b.scores.education).toBeNull();
    expect(a.total).toBeCloseTo((100 + 0 + 100 + 100 + 100 + 100) / 6, 9);
    expect(a.rank).toBe(1);
    expect(b.rank).toBe(2);
  });

  it("takes the project's weights and its own criteria", () => {
    const r = mca(
      lines,
      { criteria: [{ id: "x", name: "Heritage", weight: 6, higher: false, scores: { a: 3, b: 1 } }] },
      {
        "appraisal.mca.weight.enpv": 0,
        "appraisal.mca.weight.jobs": 0,
        "appraisal.mca.weight.education": 0,
        "appraisal.mca.weight.healthcare": 0,
        "appraisal.mca.weight.construction_cost": 0,
      },
    );
    const own = r.criteria.find((c) => c.id === "own:x")!;
    expect(own.share).toBeCloseTo(6 / 7, 9);
    const b = r.lines.find((l) => l.id === "b")!;
    expect(b.scores["own:x"]).toBe(100);
    expect(b.rank).toBe(1);
  });
});

// ---------------------------------------------------------------------------------------------------------
// The section

const COSTS: CostEstimate = {
  items: [
    {
      category: "tbm",
      mode: "metro",
      line: "rail:m1",
      label: "Tunnel",
      quantity: 5,
      unit: "km",
      rate: [100e6, 150e6, 250e6],
      amount: [500e6, 750e6, 1250e6],
      param: null,
    },
    {
      category: "service",
      mode: "metro",
      line: "rail:m1",
      label: "Service",
      quantity: 1,
      unit: "year",
      rate: [10e6, 12e6, 15e6],
      amount: [10e6, 12e6, 15e6],
      param: null,
    },
  ],
  lines: [
    {
      id: "rail:m1",
      name: "M1",
      mode: "metro",
      color: "#e00",
      lengthKm: 5,
      inService: 8,
      fleet: 9,
      hoursPerYear: 1e4,
      kmPerYear: 1e6,
    },
  ],
  modes: ["metro"],
  notes: [],
};

const BENEFITS = {
  rows: [
    {
      id: "rail:m1",
      scope: "line",
      name: "M1",
      mode: "metro",
      color: "#e00",
      values: { ridership_annual: [8e6, 10e6, 12e6], gdp: [1e6, 2e6, 3e6] },
      access: {
        pop: 1000,
        jobsNear: 100,
        before: { jobs: 10, school: 1, university: 0, hospital: 0, clinic: 1 },
        after: { jobs: 50, school: 2, university: 1, hospital: 1, clinic: 1 },
        gaining: { jobs: 0, school: 0, university: 0, hospital: 0, clinic: 0 },
      },
    },
  ],
  stations: {},
  notes: [],
  draws: 200,
} as unknown as BenefitEstimate;

const DEMAND: DemandRidership = {
  runId: "r1",
  finishedAt: null,
  uncalibrated: true,
  lines: { "rail:m1": 30_000 },
  stations: {},
  stops: {},
  appraisal: {
    method: "logsum",
    currency: "EUR",
    user_benefit: 120_000,
    user_benefit_by_purpose: { hbw: 60_000, hbe: 20_000, hbo: 30_000, nhb: 10_000 },
    generalised_hours: 9000,
    no_alternative_trips: 0,
    car_trips_saved: 5000,
    car_vehicle_km_saved: 30_000,
  },
};

describe("appraisal inputs", () => {
  it("gives each line its costs, ridership, GDP growth and its share of the demand run's benefits", () => {
    const ls = appraisalLines(COSTS, BENEFITS, DEMAND, undefined, undefined);
    expect(ls).toHaveLength(1);
    const l = ls[0]!;
    expect(l.spending.civil).toEqual([500e6, 750e6, 1250e6]);
    expect(l.spending.operating).toEqual([10e6, 12e6, 15e6]);
    expect(l.gdp).toEqual([1e6, 2e6, 3e6]);
    expect(l.userDay).toBe(120_000);
    expect(l.carKmDay).toBe(30_000);
    expect(l.days).toBeGreaterThan(250);
    // A run from before #313 gives no riders by previous mode.
    expect(l.riders).toBeNull();
    // Without a demand run there is nothing to share.
    const no = appraisalLines(COSTS, BENEFITS, null, undefined, undefined)[0]!;
    expect(no.userDay).toBeNull();
    // A newer run gives the line its share of the riders, their km and time, and the value of time.
    const newer = {
      ...DEMAND,
      appraisal: {
        ...DEMAND.appraisal!,
        transit_trips: 50_000,
        transit_person_km: 300_000,
        transit_hours: 20_000,
        value_of_time_per_hour: 6,
      },
    };
    expect(appraisalLines(COSTS, BENEFITS, newer, undefined, undefined)[0]!.riders).toEqual({
      trips: 50_000,
      personKm: 300_000,
      hours: 20_000,
      votHour: 6,
    });
    expect(appraisalLines(COSTS, BENEFITS, newer, undefined, undefined)[0]!.carWalk).toBeNull();
    // A run with walking (#305) gives the riders' minutes walked and those of the trips that would drive.
    const walked = {
      ...newer,
      appraisal: { ...newer.appraisal, transit_walk_minutes: 400_000, car_switch_walk_minutes: 90_000 },
    };
    const w = appraisalLines(COSTS, BENEFITS, walked, undefined, undefined)[0]!;
    expect(w.riders?.walkMin).toBe(400_000);
    expect(w.carWalk).toEqual({ trips: DEMAND.appraisal!.car_trips_saved, minutes: 90_000 });
  });
});

describe("appraisal section", () => {
  const costs = { estimate: COSTS, currency: "EUR", income: "HIC", perIntl: 0.8, perUsd: 0.9 };

  it("waits for the cost tables", () => {
    render(
      <AppraisalSection
        costs={null}
        benefits={null}
        fares={null}
        demand={null}
        preferences={null}
        doc={null}
      />,
    );
    expect(screen.getByRole("status").textContent).toMatch(/cost tables/);
  });

  it("shows the results, the sensitivity and the multi-criteria analysis, and saves values", () => {
    const onPreferences = vi.fn();
    const onDoc = vi.fn();
    render(
      <AppraisalSection
        costs={costs}
        benefits={BENEFITS}
        fares={null}
        demand={DEMAND}
        preferences={null}
        onPreferences={onPreferences}
        doc={null}
        onDoc={onDoc}
        draws={20}
      />,
    );
    expect(screen.getAllByText("Economic net present value").length).toBeGreaterThan(0);
    expect(screen.getByRole("heading", { name: "Per line" })).toBeTruthy();
    // The ridership back-check of the line, labelled by boardings and linked trips (#337).
    const check = screen.getByRole("region", { name: "Ridership back-check" });
    expect(within(check).getByText("Boardings a weekday")).toBeTruthy();
    expect(within(check).getByText("Linked trips a weekday")).toBeTruthy();
    expect(screen.getByLabelText("Tornado chart of the economic net present value")).toBeTruthy();
    expect(screen.getByText("Construction cost +40 %")).toBeTruthy();
    // The growth scenarios, the core ratio next to the full one and the value for money category.
    expect(screen.getByText("High economic growth: ridership and value of time grow faster")).toBeTruthy();
    expect(
      screen.getByText("Low economic growth: ridership and value of time grow more slowly"),
    ).toBeTruthy();
    expect(screen.getAllByText("Benefit-cost ratio, core").length).toBeGreaterThan(0);
    expect(screen.getAllByText(/core, without wider benefits: /).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/^Value for money: .+ \(UK DfT categories\)$/).length).toBeGreaterThan(0);
    expect(
      screen.getByText("Fare revenue is not counted until the fare revenue table has priced the lines."),
    ).toBeTruthy();
    // A high-income country: the 3.5 % rate applies.
    const settings = screen.getByRole("region", { name: "Appraisal settings" });
    expect(
      within(settings)
        .getAllByText(/applies to this project's country/)[0]!
        .closest("tr")!.textContent,
    ).toMatch(/high-income countries/);
    const rate = within(settings).getByLabelText("Social discount rate (real), high-income countries");
    fireEvent.change(rate, { target: { value: "0.02" } });
    fireEvent.blur(rate);
    expect(onPreferences).toHaveBeenCalledWith({ values: { "appraisal.discount.social_high": 0.02 } });
    // External costs show in the project's currency and save in international dollars.
    const noise = within(settings).getByLabelText("External cost of a car-km in the EU: noise");
    fireEvent.change(noise, { target: { value: "0.08" } });
    fireEvent.blur(noise);
    expect(onPreferences.mock.calls[1]![0].values["appraisal.external.noise"]).toBeCloseTo(0.1, 9);
    // Carbon values show at the exchange rate and save in 2023 US$.
    const carbon = within(settings).getByLabelText(
      "Carbon value, World Bank: value of a tonne of CO2e in 2030",
    );
    fireEvent.change(carbon, { target: { value: "90" } });
    fireEvent.blur(carbon);
    expect(onPreferences.mock.calls[2]![0].values["appraisal.carbon.worldbank"]).toBeCloseTo(100, 9);
    fireEvent.click(screen.getByRole("button", { name: "Add a criterion" }));
    expect(onDoc.mock.calls[0]![0].criteria[0]).toMatchObject({
      name: "Criterion 1",
      weight: 1,
      higher: true,
    });
  });
});

describe("who gains, by income band (#306)", () => {
  // National GDP per person 10,000. Three zones lie in regions with their own GDP per person, one in none.
  const square = (x: number): [number, number][] => [
    [x, 0],
    [x + 1, 0],
    [x + 1, 1],
    [x, 1],
    [x, 0],
  ];
  const region = (id: string, x: number, gdp: number): Region => ({
    id,
    name: id,
    ring: square(x),
    source: "drawn",
    values: { gdpPerCapita: gdp },
  });
  const REGIONS = [region("a", 0, 4000), region("b", 1, 6000), region("c", 2, 15_000)];
  const ZONES: GainZone[] = [
    { lonlat: [0.5, 0.5], people: 1000, benefit: 100 },
    { lonlat: [1.5, 0.5], people: 1000, benefit: 300 },
    { lonlat: [2.5, 0.5], people: 2000, benefit: 200 },
    { lonlat: [9.5, 0.5], people: 1000, benefit: 400 },
  ];
  // World Bank shares by fifth (%): mean incomes 0.3, 0.5, 0.75, 1.1 and 2.35 times the country's.
  const FIFTHS = [6, 10, 15, 22, 47];

  it("gives each zone the GDP per person of its region against the country's", () => {
    const z = zoneIncomes(ZONES, REGIONS, 10_000);
    expect(z.map((x) => x.ratio)).toEqual([0.4, 0.6, 1.5, null]);
    // Without the country's GDP no zone has an income.
    expect(zoneIncomes(ZONES, REGIONS, null).every((x) => x.ratio === null)).toBe(true);
  });

  it("splits the users' benefit by the country's income fifths, by hand", () => {
    const g = whoGains(zoneIncomes(ZONES, REGIONS, 10_000), FIFTHS, 1.25)!;
    expect(g.method).toBe("national");
    // 0.4 and 0.6 are nearest 0.5 on a log scale (fifth 2), 1.5 is nearest 1.1 (fifth 4).
    const [b1, b2, b3, b4, b5] = g.bands;
    for (const b of [b1!, b3!, b5!])
      expect([b.people, b.benefit, b.grade, b.ratio, b.weight]).toEqual([0, 0, 0, null, 1]);
    expect([b2!.people, b2!.benefit, b2!.peopleShare, b2!.benefitShare]).toEqual([2000, 400, 0.4, 0.4]);
    expect(b2!.score).toBeCloseTo(1, 9);
    expect(b2!.grade).toBe(2);
    expect(b2!.ratio).toBeCloseTo(0.5, 9);
    expect(b2!.weight).toBeCloseTo(Math.pow(2, 1.25), 9);
    expect([b4!.people, b4!.benefit, b4!.peopleShare, b4!.benefitShare]).toEqual([2000, 200, 0.4, 0.2]);
    // 20 % of the benefit for 40 % of the people: more than 5 points less, slight beneficial.
    expect(b4!.grade).toBe(1);
    expect(b4!.weight).toBeCloseTo(0.60242, 4);
    expect(g.unknown).toEqual({ people: 1000, benefit: 400, peopleShare: 0.2, benefitShare: 0.4 });
    expect(g.lowestTwo).toBeCloseTo(0.4, 9);
    // 400 × 2.3784 + 200 × 0.6024 + 400 × 1 = 1,471.85 over 1,000.
    expect(g.weightFactor).toBeCloseTo(1.47185, 4);
  });

  it("cuts the project area's people into fifths without the country's", () => {
    const g = whoGains(zoneIncomes(ZONES, REGIONS, 10_000), null, 1.25)!;
    expect(g.method).toBe("area");
    // 4,000 people with an income: midpoints at 12.5 %, 37.5 % and 75 %.
    expect(g.bands.map((b) => b.benefit)).toEqual([100, 300, 0, 200, 0]);
  });

  it("shows no bands when no zone has an income, and nothing without people or benefit", () => {
    const g = whoGains(zoneIncomes(ZONES, [], 10_000), FIFTHS, 1.25)!;
    expect(g.method).toBe("none");
    expect(g.bands).toEqual([]);
    expect(g.lowestTwo).toBeNull();
    expect(g.weightFactor).toBe(1);
    expect(whoGains([], FIFTHS, 1.25)).toBeNull();
  });

  it("grades a share of the benefit against the share of the people as TAG A4.2 does", () => {
    expect(grade(100, 0.3, 0.2)).toBe(3);
    expect(grade(100, 0.22, 0.2)).toBe(2);
    expect(grade(100, 0.1, 0.2)).toBe(1);
    expect(grade(0, 0.3, 0.2)).toBe(0);
    expect(grade(-100, 0.3, 0.2)).toBe(-3);
    expect(grade(-100, 0.1, 0.2)).toBe(-1);
  });

  it("keeps the equity weights out of the ENPV and the tornado, and off by default", () => {
    expect(POLICY.has(EQUITY_COUNT)).toBe(true);
    expect(libraryValue(EQUITY_COUNT)).toEqual([0, 0, 1]);
    expect(libraryValue(EQUITY_ELASTICITY)).toEqual([1, 1.25, 1.5]);
    const l = line({ userDay: 1000 });
    const off = appraise(input([l]), 20);
    const on = appraise(input([l], { ...PREFS, [EQUITY_COUNT]: 1, [EQUITY_ELASTICITY]: 1.5 }), 20);
    const total = (a: typeof off) => a.rows.find((r) => r.id === "total")!;
    expect(total(on).central.enpv).toBe(total(off).central.enpv);
    expect(on.tornado.some((t) => t.name.startsWith("appraisal.equity."))).toBe(false);
  });

  it("shows the table, the lowest two bands and, when asked, the weighted ENPV beside the unweighted one", () => {
    const costs = { estimate: COSTS, currency: "EUR", income: "HIC", perIntl: 0.8, perUsd: 0.9 };
    const facts = { gdpPpp: null, gdpPppEu: null, grid: null, quintiles: { year: 2022, shares: FIFTHS } };
    const props = {
      costs,
      benefits: { ...BENEFITS, gdpPerCapita: 10_000 },
      fares: null,
      facts,
      demand: { ...DEMAND, zones: ZONES },
      regions: REGIONS,
      doc: null,
      draws: 20,
    };
    const { unmount } = render(<AppraisalSection {...props} preferences={null} />);
    const card = screen.getByRole("region", { name: "Who gains" });
    expect(
      within(card).getByText(/40 % of the users' benefit goes to the two lowest income bands/),
    ).toBeTruthy();
    expect(within(card).getByText("No income set")).toBeTruthy();
    expect(within(card).queryByText("Equity weight")).toBeNull();
    unmount();
    render(<AppraisalSection {...props} preferences={{ values: { [EQUITY_COUNT]: 1 } }} />);
    const on = screen.getByRole("region", { name: "Who gains" });
    expect(within(on).getByText("Equity weight")).toBeTruthy();
    expect(within(on).getByText(/^With equity weights \(Green Book, elasticity 1\.25\)/)).toBeTruthy();
  });

  it("gives access to jobs, schools and hospitals within 45 minutes by band, from the GIS tab's result", () => {
    const zones = ZONES.map((z) => ({ at: z.lonlat, population: z.people }));
    const r = (jobs: number) => ({ jobs: [0, jobs, 0], schools: [0, 2, 0], hospitals: [0, 1, 0] });
    const before = [r(100), r(200), r(1000), r(50)];
    const after = [r(300), r(200), r(1000), r(50)];
    const rows = accessByBand(zones, before, after, REGIONS, 10_000, FIFTHS)!;
    // Fifth 2 holds zones A and B (1,000 people each): 150 jobs on average before, 250 after; A gains.
    expect(rows[1]).toEqual({
      band: 2,
      people: 2000,
      before: { jobs: 150, schools: 2, hospitals: 1 },
      after: { jobs: 250, schools: 2, hospitals: 1 },
      gainingJobs: 1000,
    });
    expect(rows[3]!.gainingJobs).toBe(0);
    // The zone outside every region comes last, as band 0.
    expect(rows.at(-1)!.band).toBe(0);
    expect(rows.at(-1)!.people).toBe(1000);
    expect(accessByBand([], [], [], REGIONS, 10_000, FIFTHS)).toBeNull();
  });

  it("asks for a new demand run when the run does not split the benefit by zone", () => {
    render(
      <AppraisalSection
        costs={{ estimate: COSTS, currency: "EUR", income: "HIC", perIntl: 0.8 }}
        benefits={BENEFITS}
        fares={null}
        demand={DEMAND}
        preferences={null}
        doc={null}
        draws={20}
      />,
    );
    expect(screen.getByText(/Run the demand model again to see who gains/)).toBeTruthy();
  });
});

describe("confidence labels and relatable units (#314)", () => {
  it("annualises a present value over the years of operation", () => {
    // 2 years of works at 5 %: 1.05² × 0.05 ÷ (1 − 1.05^−10) = 0.1428.
    expect(annuity(0.05, { build: 2, period: 10 })).toBeCloseTo(0.142779, 5);
    expect(annuity(0, { build: 2, period: 10 })).toBe(0.1);
  });

  it("gives cost per km against the library's range, cost per trip, benefit per resident and tonnes", () => {
    const p = appraise(input([line()]), 20).rows.find((r) => r.id === "total")!.central;
    const t = { build: 1, period: 10 };
    const u = relatable({ ...p, costs: 1000, benefits: 2000, rate: 0 }, t, 4, [40, 80, 160], 50, 20);
    expect(u.perKm).toEqual([10, 20, 40]);
    // 1,000 over 10 years = 100 a year for 50 trips; 2,000 over 10 years for 20 residents.
    expect(u.costPerTrip).toBeCloseTo(2, 9);
    expect(u.benefitPerResident).toBeCloseTo(10, 9);
    expect(relatable(p, t, 0, [1, 1, 1], 0, null)).toMatchObject({
      perKm: null,
      costPerTrip: null,
      benefitPerResident: null,
    });
  });

  it("counts an input as checked when the planner entered it or its source was read", () => {
    expect(inputChecked("appraisal.health.rr_cap", undefined, true)).toBe(1);
    expect(inputChecked("appraisal.vot_growth", undefined, true)).toBe(0);
    expect(inputChecked("appraisal.vot_growth", { "appraisal.vot_growth": 0.01 }, true)).toBe(1);
    // A table's inputs count by its share of checked values: own values raise it.
    const before = tableChecked("cost.", undefined);
    expect(before).toBeGreaterThanOrEqual(0);
    expect(before).toBeLessThan(1);
    expect(tableChecked("cost.", { "cost.civil.at_grade_per_km": 9 })).toBeGreaterThan(before);
  });

  it("labels each result by the share of its swings that rests on unchecked values", () => {
    const a = appraise(input([line({ userDay: 1000 })]), 20);
    const c = confidence(a, PREFS, true);
    for (const k of ["enpv", "user", "costs"] as const) {
      expect(c[k]).not.toBeNull();
      expect(c[k]!.unchecked).toBeGreaterThanOrEqual(0);
      expect(c[k]!.unchecked).toBeLessThanOrEqual(1 + 1e-9);
      expect(["high", "medium", "low"]).toContain(c[k]!.level);
    }
    // Moving the thresholds moves the label: everything is high below 100 %, low from 0 %.
    expect(confidence(a, { ...PREFS, [CONFIDENCE_HIGH]: 1.01 }, true).enpv!.level).toBe("high");
    expect(confidence(a, { ...PREFS, [CONFIDENCE_HIGH]: 0, [CONFIDENCE_LOW]: 0 }, true).enpv!.level).toBe(
      "low",
    );
    expect(c.health).toBeNull();
  });
});

describe("confidence label links (#314)", () => {
  it("sends each input to where its values are", async () => {
    const { confidenceTarget } = await import("../src/features/appraisal/AppraisalSection");
    expect(confidenceTarget("input.capex", false)).toEqual(["costs.construction", undefined]);
    expect(confidenceTarget("input.opex", false)).toEqual(["costs.operating", undefined]);
    expect(confidenceTarget("ridership", true)).toEqual(["demand.results", undefined]);
    expect(confidenceTarget("ridership", false)).toEqual(["benefits.settings", undefined]);
    expect(confidenceTarget("input.gdp", false)).toEqual(["benefits.settings", undefined]);
    expect(confidenceTarget("appraisal.vot.commute", false)).toEqual([
      "appraisal.settings",
      "apr-set-appraisal.vot.commute",
    ]);
  });
});

describe("where the benefits land (#315)", () => {
  const ring = (x: number): [number, number][] => [
    [x, 0],
    [x + 1, 0],
    [x + 1, 1],
    [x, 1],
    [x, 0],
  ];
  const RINGS = new Map([
    ["a", ring(0)],
    ["b", ring(1)],
    ["c", ring(2)],
  ]);
  const INPUT: ZoneMapInput = {
    zones: [
      { id: "a", lonlat: [0.5, 0.5], people: 1000, benefit: 100 },
      { id: "b", lonlat: [1.5, 0.5], people: 0, benefit: -10 },
      { id: "c", lonlat: [2.5, 0.5], people: 2000, benefit: 0 },
      // A zone of the run that is no longer drawn has no outline and is left out.
      { id: "gone", lonlat: [9.5, 0.5], people: 500, benefit: 50 },
    ],
    days: 300,
    k: [0.5, 1, 2],
    currency: "EUR",
    bands: { a: 2, b: null, c: 4 },
  };

  it("scales a weekday's benefit to a year with the lines' days and the appraisal's draws", () => {
    // 1,000 of 1,500 a weekday on 300 days, 500 on 360 days: 320 days.
    const s = zoneScale(
      [
        { userDay: 1000, days: 300 },
        { userDay: 500, days: 360 },
        { userDay: null, days: 365 },
      ],
      [80, 100, 150],
    )!;
    expect(s.days).toBeCloseTo(320, 9);
    expect(s.k).toEqual([0.8, 1, 1.5]);
    expect(zoneScale([{ userDay: 0, days: 300 }], [0, 0, 0])).toBeNull();
  });

  it("maps the users' benefit a year, total and per resident, at the low, medium and high case", () => {
    const med = zoneMapValues(INPUT, RINGS, null, "benefit", 1);
    expect(med.map((z) => [z.id, z.value, z.band])).toEqual([
      ["a", 30_000, 2],
      ["b", -3000, null],
      ["c", 0, 4],
    ]);
    expect(zoneMapValues(INPUT, RINGS, null, "benefit", 0)[0]!.value).toBe(15_000);
    expect(zoneMapValues(INPUT, RINGS, null, "benefit", 2)[0]!.value).toBe(60_000);
    // Per resident: 30,000 over 1,000 people; a zone without residents has none.
    expect(zoneMapValues(INPUT, RINGS, null, "perResident", 1).map((z) => z.value)).toEqual([30, null, 0]);
  });

  it("maps the gain in jobs reachable within 45 minutes from the access result", () => {
    const r = (jobs: number) => ({ jobs: [0, jobs, 0], schools: [0, 2, 0], hospitals: [0, 1, 0] });
    const access = {
      zones: [
        { id: "a", ring: ring(0) },
        { id: "c", ring: ring(2) },
      ],
      before: [r(100), r(500)],
      after: [r(350), r(500)],
    };
    expect(zoneMapValues(INPUT, RINGS, access, "jobs", 1).map((z) => z.value)).toEqual([250, null, 0]);
    expect(zoneMapValues(INPUT, RINGS, null, "jobs", 1).every((z) => z.value === null)).toBe(true);
  });

  it("classes the gains in fifths, with losses and no change apart", () => {
    const b = gainClasses([null, -5, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(b).toEqual([2, 4, 6, 8, 10]);
    expect([-5, 0, 1, 2, 3, 10, 99].map((v) => classOf(v, b))).toEqual([-1, 0, 1, 1, 2, 5, 5]);
    expect(classOf(null, b)).toBeNull();
    // Equal values share one class.
    expect(gainClasses([5, 5, 5])).toEqual([5]);
    expect(gainClasses([0, -1])).toEqual([]);
  });

  it("hands the GIS tab the demand run's zones with their income bands and the draws' range", () => {
    const onZoneMap = vi.fn();
    render(
      <AppraisalSection
        costs={{ estimate: COSTS, currency: "EUR", income: "HIC", perIntl: 0.8, perUsd: 0.9 }}
        benefits={{ ...BENEFITS, gdpPerCapita: 10_000 }}
        fares={null}
        demand={{
          ...DEMAND,
          zones: [
            { id: "a", lonlat: [0.5, 0.5], people: 1000, benefit: 100 },
            { id: "b", lonlat: [9.5, 0.5], people: 1000, benefit: 300 },
          ],
        }}
        regions={[{ id: "r", name: "r", ring: ring(0), source: "drawn", values: { gdpPerCapita: 4000 } }]}
        onZoneMap={onZoneMap}
        preferences={null}
        doc={null}
        draws={20}
      />,
    );
    const m = onZoneMap.mock.calls.at(-1)![0] as ZoneMapInput;
    expect(m.zones).toHaveLength(2);
    expect(m.k[1]).toBe(1);
    expect(m.k[0]).toBeLessThanOrEqual(1);
    expect(m.k[2]).toBeGreaterThanOrEqual(1);
    expect(m.days).toBeGreaterThan(0);
    // Zone a is in a region at 0.4 of the country's GDP per person; zone b is in none.
    expect(m.bands.b).toBeNull();
    expect(m.bands.a).not.toBeNull();
  });
});

describe("map of where the benefits land in the GIS tab (#315)", () => {
  it("asks for the appraisal first, then shows the measure's legend and the income bands", async () => {
    const { ZoneBenefitMap } = await import("../src/features/appraisal/ZoneBenefitMap");
    const props = { map: null, access: null, timetable: null, preferences: null, doc: null };
    const { rerender } = render(<ZoneBenefitMap {...props} input={null} />);
    expect(screen.getByText(/Open the appraisal in the Tables tab/)).toBeTruthy();
    const ring: [number, number][] = [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
      [0, 0],
    ];
    const input: ZoneMapInput = {
      zones: [{ id: "z1", lonlat: [0.5, 0.5], people: 100, benefit: 10 }],
      days: 300,
      k: [0.5, 1, 2],
      currency: "EUR",
      bands: { z1: 1 },
    };
    rerender(
      <ZoneBenefitMap
        {...props}
        input={input}
        doc={{ source: "own", zones: [{ id: "z1", name: "Z1", ring, values: {} }] }}
      />,
    );
    expect(screen.getByText("Users' benefit a year, at the demand of the run")).toBeTruthy();
    expect(screen.getByText("up to €3.0K")).toBeTruthy();
    fireEvent.click(screen.getByLabelText("Outline each zone's income band"));
    expect(screen.getByText("Lowest")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Show"), { target: { value: "jobs" } });
    expect(screen.getByText(/Run Access to opportunities above/)).toBeTruthy();
  });
});

describe("crowding and reliability against the base scenario (#304)", () => {
  // The base scenario: 1,000 boardings in the tested period, lateness spread 4 minutes; 100 rider-hours on
  // board on full links and 50 on links at 40 % of the places. The design: 1,200 boardings, spread 2 minutes,
  // 100 rider-hours at 75 % of the places.
  const base: LineTest = {
    boardings: 1000,
    sdLateS: 240,
    links: [
      [100, 1],
      [50, 0.4],
    ],
  };
  const scheme: LineTest = { boardings: 1200, sdLateS: 120, links: [[100, 0.75]] };
  const vs = line({ userDay: 0, carKmDay: 0, vsBase: { scheme, base, votHour: 10 } });

  it("weighs a minute on board as the demand model does", () => {
    // Central: 1 up to 0.5 of the places, 1.6 when full, at most 2.5.
    expect(crowdingWeight(0.4, 0.5, 1.6, 2.5)).toBe(1);
    expect(crowdingWeight(0.75, 0.5, 1.6, 2.5)).toBeCloseTo(1.3, 9);
    expect(crowdingWeight(1, 0.5, 1.6, 2.5)).toBeCloseTo(1.6, 9);
    expect(crowdingWeight(2, 0.5, 1.6, 2.5)).toBe(2.5);
    // Base: 100 h × 0.6 extra over 1,000 riders; design: 100 h × 0.3 over 1,200.
    expect(crowdHoursPerRider(base, 0.5, 1.6, 2.5)).toBeCloseTo(0.06, 9);
    expect(crowdHoursPerRider(scheme, 0.5, 1.6, 2.5)).toBeCloseTo(0.025, 9);
  });

  it("values both by the rule of a half, as rows of their own, by hand", () => {
    const years = cashFlow(input([vs]), [vs], central, null, { build: 1, period: 10 });
    // Crowding: (0.06 − 0.025) h × (1,000 + 1,200) ÷ 2 riders × 10 an hour = 385 a weekday, 300 weekdays.
    expect(years[1]!.crowding).toBeCloseTo(385 * 300, 6);
    // Reliability (tram, a rail mode): 1.4 × 2.5 × (240 − 120) s ÷ 3,600 × 1,100 × 10 = 1,283.33 a weekday.
    expect(years[1]!.reliability).toBeCloseTo(((1.4 * 2.5 * 120) / 3600) * 1100 * 10 * 300, 6);
    // A bus line takes TAG's 2.4 for public transport other than rail.
    const bus = { ...vs, mode: "bus" };
    expect(
      cashFlow(input([bus]), [bus], central, null, { build: 1, period: 10 })[1]!.reliability,
    ).toBeCloseTo(((1.4 * 2.4 * 120) / 3600) * 1100 * 10 * 300, 6);
    const r = present(years, central, input([vs]), [vs]);
    expect(r.crowding).toBeCloseTo(
      npv(
        years.map((y) => y.crowding),
        0.1,
      ),
      3,
    );
    expect(r.benefits).toBeCloseTo(
      r.user + r.fares + r.external + r.health + r.crowding + r.reliability + r.carbon + r.gdp,
      3,
    );
    // Each can be switched off on its own.
    const off = cashFlow(
      input([vs], { ...PREFS, [CROWDING_COUNT]: 0, [RELIABILITY_COUNT]: 0 }),
      [vs],
      central,
      null,
      { build: 1, period: 10 },
    );
    expect(off.every((y) => y.crowding === 0 && y.reliability === 0)).toBe(true);
    // Without a base scenario both are empty.
    const none = cashFlow(input([line()]), [line()], central, null, { build: 1, period: 10 });
    expect(none.every((y) => y.crowding === 0 && y.reliability === 0)).toBe(true);
  });

  it("gets a tornado bar for the reliability ratio and the crowding weights", () => {
    const a = appraise(input([vs]), 20);
    const names = a.tornado.map((b) => b.name);
    expect(names).toContain("appraisal.reliability.ratio");
    expect(names).toContain("demand.transit.crowding.full_multiplier");
    // Without a base scenario they move nothing and are not shown.
    expect(appraise(input([line()]), 20).tornado.map((b) => b.name)).not.toContain(
      "appraisal.reliability.ratio",
    );
  });

  it("summarises a system test by line and keeps one per network", () => {
    const load = {
      id: "m1",
      name: "M1",
      daily: 10_000,
      busiest: null,
      left_behind: 0,
      missing: [],
      // Two links each way: one hour, riders and riders over places.
      period_links: [
        [600, 0.8],
        [300, 0.4],
        [500, 0.7],
        [200, 0.3],
      ] as [number, number][],
      circuit_links: 4,
    };
    const shares = { peakHour: 0.1, peakDirection: 0.6 };
    // 08:00–09:00 is a peak hour: 10 % of the weekday's boardings. A 20-minute trip each way: 10 min a link.
    const t = lineTest(load, 90, 2 * 1200, 8 * 3600, 9 * 3600, shares)!;
    expect(t.boardings).toBeCloseTo(1000, 9);
    expect(t.sdLateS).toBe(90);
    expect(t.links[0]![0]).toBeCloseTo(600 / 6, 9);
    expect(t.links[0]![1]).toBe(0.8);
    const planned = { sd_lateness_s: 90, run_s: 1200 } as Parameters<typeof testSummary>[0][0]["planned"];
    const s = testSummary(
      [{ id: "m1", name: "M1", planned }],
      [],
      { "rail:m1": load },
      8 * 3600,
      9 * 3600,
      shares,
    );
    expect(s.lines["rail:m1"]).toEqual({ name: "M1", ...t });
    // A run saved before the lateness was kept has none: no summary.
    const old = { ...planned, sd_lateness_s: undefined };
    expect(
      testSummary([{ id: "m1", name: "M1", planned: old }], [], { "rail:m1": load }, 0, 1, shares).lines,
    ).toEqual({});
    let a = withTest(null, "n1", s);
    a = withTest(a, "n2", s);
    a = withTest(a, "n1", s);
    expect(Object.keys(a.tests)).toEqual(["n2", "n1"]);
    for (let i = 0; i < 30; i++) a = withTest(a, `x${i}`, s);
    expect(Object.keys(a.tests)).toHaveLength(21);
  });

  it("finds the base scenario's test by its network and says why there is none", () => {
    const railway = { stations: [], tracks: [] };
    const scenario = { id: "s1", name: "Today", savedAt: "", railway, streetLines: null } as never;
    const test = (lines: Record<string, LineTest>) => ({
      savedAt: "",
      from_s: 0,
      to_s: 3600,
      lines: lines as never,
    });
    const archive = {
      tests: {
        [networkKey(railway, undefined)]: test({ "rail:a": base }),
        now: test({ "rail:a": scheme }),
      },
    };
    const b = { base: "s1", scenarios: [scenario], archive, now: "now", votHour: 10 };
    const out = withBase([line()], b);
    expect(out.reason).toBeNull();
    expect(out.lines[0]!.vsBase).toEqual({ scheme, base, votHour: 10 });
    expect(withBase([line()], { ...b, base: null }).reason).toBe("none");
    expect(withBase([line()], { ...b, now: "other" }).reason).toBe("noTest");
    expect(withBase([line()], { ...b, votHour: null }).reason).toBe("noVot");
    expect(withBase([line({ id: "rail:b" })], b).reason).toBe("noLines");
    const later = { tests: { ...archive.tests, now: { ...archive.tests.now, from_s: 1800 } } };
    expect(withBase([line()], { ...b, archive: later }).reason).toBe("period");
  });

  it("shows the rows in the appraisal, empty with the reason until a base scenario is picked", () => {
    const railway = { stations: [], tracks: [] };
    const scenario = { id: "s1", name: "Today", savedAt: "", railway, streetLines: null } as never;
    const lt = (t: LineTest) => ({ name: "M1", ...t });
    const archive = {
      tests: {
        [networkKey(railway, undefined)]: {
          savedAt: "",
          from_s: 0,
          to_s: 3600,
          lines: { "rail:m1": lt(base) },
        },
        now: { savedAt: "", from_s: 0, to_s: 3600, lines: { "rail:m1": lt(scheme) } },
      },
    };
    const demand = { ...DEMAND, appraisal: { ...DEMAND.appraisal!, value_of_time_per_hour: 10 } };
    const props = {
      costs: { estimate: COSTS, currency: "EUR", income: "HIC", perIntl: 0.8 },
      benefits: BENEFITS,
      fares: null,
      demand,
      preferences: null,
      draws: 20,
      tests: { scenarios: [scenario], archive, now: "now" },
    };
    const onDoc = vi.fn();
    const { unmount } = render(<AppraisalSection {...props} doc={null} onDoc={onDoc} />);
    expect(screen.getAllByText(/Crowding: .*\(empty: no base scenario picked\)/).length).toBeGreaterThan(0);
    fireEvent.change(screen.getByLabelText(/Base scenario/), { target: { value: "s1" } });
    expect(onDoc).toHaveBeenCalledWith({ base: "s1" });
    unmount();
    render(<AppraisalSection {...props} doc={{ base: "s1" }} />);
    expect(screen.queryByText(/empty: no base scenario picked/)).toBeNull();
    expect(
      screen.getAllByText("Compared with the base scenario's last system test.", { exact: false }).length,
    ).toBe(1);
    expect(screen.getAllByText("Crowding").length).toBeGreaterThan(0);
  });
});
