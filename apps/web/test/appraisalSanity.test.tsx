/**
 * The appraisal never shows a number that cannot be true. Earlier it did:
 * - a ferry with no costs showed a benefit-cost ratio of 0.00 and a profitable project (Beirut test, bug 4);
 * - a switching value of "operating cost −241 %", a cost below zero (Damascus instance, B5);
 * - a bus line with no benefits got 0.00 and a rate of return equal to its financial one (instance, B8).
 *
 * The model: for 150 seeded random projects (lines with and without costs, riders, GDP growth and demand run
 * benefits, short and long periods), every number of the appraisal is finite, apart from a ratio or rate of return
 * that has nothing to divide by and is shown as "–"; a row without costs has no ratio; no switching value asks a
 * cost to fall below zero or ridership to turn negative; the percentiles are in order.
 *
 * The page: the Damascus example's cost estimate, with riders on every line, one line with riders and no costs,
 * and one with costs and no riders. No "NaN", "Infinity" or "undefined" shows; no switching value is below
 * −100 %; the line without costs shows "–" for its ratio, and is named as having riders but no costs.
 */
import { cleanup, render, screen, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import * as railDesign from "../src/wasm/rail-design/rail_design_wasm.js";
import { AppraisalSection } from "../src/features/appraisal/AppraisalSection";
import { type AppraisalLine, appraise, type Appraisal } from "../src/features/appraisal/model";
import type { Estimate as BenefitEstimate } from "../src/features/benefits/model";
import type { Triple } from "../src/features/benefits/params";
import { BASE_PRICES } from "../src/features/costs/economy";
import { estimate, type Estimate as CostEstimate } from "../src/features/costs/model";
import type { DemandRidership } from "../src/features/demand/ridership";
import { readZip } from "../src/features/gtfs/zip";
import { loadRailEngine } from "../src/features/railways/engine";
import type { Network } from "../src/features/railways/types";
import type { SavedStreetLine } from "../src/features/street-lines/saved";
import { buildRailway } from "../src/features/tables/railBuild";
import { ferryLines } from "../src/features/tables/ferries";
import { ropewayLines } from "../src/features/tables/ropeways";
import type { SavedPluginLine } from "../src/kits/saved";
import { PLUGINS, setActivePlugins } from "../src/plugins/registry";

const EXAMPLE = resolve(__dirname, "../../../examples/projects/damascus-tram-and-bus-network.mslab");

afterEach(cleanup);

/** Purpose: a seeded random number generator (mulberry32). */
function rng(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    /** A low–central–high triple round `v`, or 0 with chance `zero`. */
    triple: (v: number, zero = 0.25): Triple => {
      if (next() < zero) return [0, 0, 0];
      const c = v * (0.2 + 2 * next());
      return [c * 0.8, c, c * 1.4];
    },
    pick: <T,>(xs: readonly T[]): T => xs[Math.floor(next() * xs.length)]!,
  };
}

const MODES = ["tram", "bus", "metro", "regional_rail", "cable_car", "ferry"] as const;

/** Purpose: a random project's appraisal lines; some lines have no costs, some no riders. */
function randomLines(seed: number): AppraisalLine[] {
  const r = rng(seed);
  const withDemand = r.next() < 0.6;
  // Some projects carry few riders: a heavy loss, where a cost would have to fall below zero to break even.
  const riders = r.pick([0.001, 0.05, 1, 5]);
  return Array.from({ length: 1 + Math.floor(r.next() * 4) }, (_, i) => {
    const mode = r.pick(MODES);
    // A line the cost tables do not price (as ferries were): no costs at all.
    const big = r.next() < 0.15 ? 0 : mode === "bus" ? 20e6 : 400e6;
    return {
      id: `line:${i}`,
      name: `Line ${i}`,
      mode,
      color: "#c00",
      shown: r.next() < 0.9,
      spending: {
        civil: r.triple(big),
        systems: r.triple(big / 4),
        vehicles: r.triple(big / 5),
        operating: r.triple(big / 40),
      },
      annual: r.triple(3e6 * riders, 0.2),
      gdp: r.triple(1e6, 0.5),
      userDay: withDemand ? r.next() * 40_000 * riders : null,
      carKmDay: withDemand ? r.next() * 50_000 : null,
      days: 300,
      growth: r.next() * 0.03,
    };
  });
}

/** Purpose: the paths of the numbers in `v` that are not finite. */
function notFinite(v: unknown, path = ""): string[] {
  if (typeof v === "number") return Number.isFinite(v) ? [] : [`${path} = ${v}`];
  if (!v || typeof v !== "object") return [];
  if (Array.isArray(v)) return v.flatMap((x, i) => notFinite(x, `${path}[${i}]`));
  return Object.entries(v).flatMap(([k, x]) => notFinite(x, path ? `${path}.${k}` : k));
}

/** Purpose: what is wrong in an appraisal. */
function wrongIn(a: Appraisal): string[] {
  const out: string[] = [];
  for (const row of a.rows) {
    const where = `row ${row.id}`;
    const costs = row.central.costs;
    // Ratios and rates of return are NaN when there is nothing to divide by or no rate exists: shown as "–".
    const { bcr, bcrCore, err, firr, central, ...rest } = row;
    const {
      bcr: cBcr,
      bcrCore: cCore,
      err: cErr,
      firr: cFirr,
      ...centralRest
    } = central as unknown as Record<string, unknown>;
    void cErr;
    void cFirr;
    out.push(...notFinite({ ...rest, central: centralRest }, where));
    if (costs <= 0) {
      if (cBcr !== null || cCore !== null) out.push(`${where}: no costs, but a ratio of ${String(cBcr)}`);
      if (!bcr.every(Number.isNaN)) out.push(`${where}: no costs, but ratios ${bcr.join(", ")}`);
    } else {
      if (typeof cBcr !== "number" || !Number.isFinite(cBcr))
        out.push(`${where}: costs, but a ratio of ${String(cBcr)}`);
      if (bcr.some((x) => !Number.isFinite(x))) out.push(`${where}: costs, but ratios ${bcr.join(", ")}`);
    }
    for (const t of [bcrCore, err, firr])
      if (t.some((x) => x === Infinity || x === -Infinity))
        out.push(`${where}: an infinite value ${t.join(", ")}`);
    if (!(row.enpv[0] <= row.enpv[1] && row.enpv[1] <= row.enpv[2]))
      out.push(`${where}: ENPV percentiles out of order ${row.enpv.join(", ")}`);
    if (!(row.positive >= 0 && row.positive <= 1)) out.push(`${where}: share positive ${row.positive}`);
  }
  for (const s of a.switching) {
    if (!Number.isFinite(s.value)) out.push(`switching ${s.id}: value ${s.value}`);
    if (s.change !== null && !(Number.isFinite(s.change) && s.change >= -1))
      out.push(`switching ${s.id}: ${(s.change * 100).toFixed(1)} %, below −100 %`);
    if (s.impossible && s.change !== null) out.push(`switching ${s.id}: impossible, yet ${s.change}`);
  }
  out.push(...notFinite(a.years, "years"), ...notFinite(a.tornado, "tornado"));
  for (const t of a.tests) {
    const { bcr, bcrCore, err, firr, ...rest } = t.result as unknown as Record<string, unknown>;
    void bcr;
    void bcrCore;
    void err;
    void firr;
    out.push(...notFinite(rest, `test ${t.id}`));
  }
  return out;
}

describe("the appraisal's numbers can be true", () => {
  const SEEDS = Array.from({ length: 150 }, (_, i) => i + 1);

  // About 20 s on CI runners: the default 20 s limit failed it there.
  it("for 150 random projects", () => {
    const wrong: string[] = [];
    let noCosts = 0;
    let impossible = 0;
    for (const seed of SEEDS) {
      const r = rng(seed * 7919);
      const lines = randomLines(seed);
      const prefs: Record<string, number> = {
        "appraisal.build_years": 1 + Math.floor(r.next() * 6),
        "appraisal.period_years": r.pick([10, 30, 60]),
      };
      const a = appraise(
        { lines, fares: null, prefs, perIntl: 1, income: r.pick(["HIC", "UMC", "LMC", null]) },
        20,
        seed,
      );
      noCosts += a.rows.filter((x) => x.central.costs <= 0).length;
      impossible += a.switching.filter((s) => s.impossible).length;
      wrong.push(...wrongIn(a).map((w) => `seed ${seed}: ${w}`));
    }
    // The projects reached the cases that went wrong before.
    expect(noCosts).toBeGreaterThan(5);
    expect(impossible).toBeGreaterThan(5);
    expect(wrong.slice(0, 20)).toEqual([]);
  }, 120_000);

  it("the check sees a switching value below −100 % and a ratio without costs", () => {
    const a = appraise({ lines: randomLines(3), fares: null, prefs: {}, perIntl: 1, income: "UMC" }, 20);
    const broken: Appraisal = {
      ...a,
      switching: [{ id: "opex", label: "Operating cost", value: 1, change: -2.41 }],
      rows: a.rows.map((x) => ({ ...x, central: { ...x.central, costs: 0, bcr: 0 } })),
    };
    const w = wrongIn(broken);
    expect(w.some((x) => /-241\.0 %, below −100 %/.test(x))).toBe(true);
    expect(w.some((x) => /no costs, but a ratio of 0/.test(x))).toBe(true);
  });
});

describe("the appraisal page shows no number that cannot be true", () => {
  let est: CostEstimate;

  beforeAll(async () => {
    await railDesign.default({
      module_or_path: readFileSync(resolve(__dirname, "../src/wasm/rail-design/rail_design_wasm_bg.wasm")),
    });
    setActivePlugins(PLUGINS);
    const files = await readZip(new Uint8Array(readFileSync(EXAMPLE)), (n) => n.startsWith("data/"));
    const doc = <T,>(kind: string) => (JSON.parse(files[`data/${kind}.json`]!) as { doc: T }).doc;
    const railway = doc<Network>("railway");
    const streetLines = doc<{ lines: SavedStreetLine[] }>("street-lines").lines;
    const plugins = doc<{ tools: Record<string, SavedPluginLine> }>("plugin-lines").tools;
    const prefs = doc<{ values?: Record<string, number> }>("preferences").values;
    const { view, reports } = await buildRailway(railway, loadRailEngine, async (points) =>
      points.map(() => 0),
    );
    est = estimate({
      railway,
      view,
      reports,
      streetLines,
      prefs,
      prices: BASE_PRICES,
      ropeways: ropewayLines(plugins, undefined, PLUGINS, prefs),
      ferries: ferryLines(plugins, undefined, PLUGINS, prefs),
    });
  }, 300_000);

  const UNCOSTED = { id: "plugin:test-ferry", name: "F9 Harbour ferry", mode: "ferry" };

  /** Riders on every costed line but the last, and on a ferry the cost tables do not price. */
  function benefits(): BenefitEstimate {
    const row = (id: string, name: string, mode: string, riders: number) => ({
      id,
      scope: "line" as const,
      name,
      mode,
      color: "#0a0",
      values: { ridership_annual: [riders * 0.8, riders, riders * 1.3], gdp: [0, 0, 0] },
      access: { pop: 0, jobsNear: 0, before: {}, after: {}, gaining: {} },
    });
    const lines = est.lines.slice(0, -1).map((l) => row(l.id, l.name, l.mode, 2e6));
    return {
      rows: [...lines, row(UNCOSTED.id, UNCOSTED.name, UNCOSTED.mode, 1e6)],
      notes: [],
      draws: 20,
      stations: {},
    } as unknown as BenefitEstimate;
  }

  const DEMAND: DemandRidership = {
    lines: {},
    stations: {},
    stops: {},
    appraisal: {
      method: "logsum",
      currency: "SYP",
      user_benefit: 50_000_000,
      user_benefit_by_purpose: { hbw: 0, hbe: 0, hbo: 0, nhb: 0 },
      generalised_hours: 9000,
      no_alternative_trips: 0,
      car_trips_saved: 5000,
      car_vehicle_km_saved: 30_000,
    },
  } as unknown as DemandRidership;

  it.each([
    ["without a demand run", null],
    ["with a demand run", DEMAND],
  ] as const)(
    "%s",
    (_name, demand) => {
      const { container } = render(
        <AppraisalSection
          costs={{ estimate: est, currency: "SYP", income: "LIC", perIntl: 1, perUsd: 1 }}
          benefits={benefits()}
          fares={null}
          demand={demand}
          preferences={null}
          doc={null}
          draws={20}
        />,
      );
      const text = container.textContent ?? "";
      expect(text).toContain("Economic net present value");
      expect(text.match(/NaN|Infinity|undefined/g) ?? []).toEqual([]);

      // Switching values: none below −100 %.
      const sw = container.querySelector("section[aria-labelledby='appraisal-switching']");
      expect(sw, "the switching values").not.toBeNull();
      const below = [...(sw!.textContent ?? "").matchAll(/−(\d+(?:\.\d+)?) %/g)]
        .map((m) => Number(m[1]))
        .filter((v) => v > 100);
      expect(below, "switching values below −100 %").toEqual([]);

      // The line with riders and no costs: no ratio, and named as such.
      const perLine = container.querySelector("section[aria-labelledby='appraisal-lines']")!;
      const row = within(perLine as HTMLElement)
        .getByText(UNCOSTED.name)
        .closest("tr")!;
      const cells = [...row.querySelectorAll("td")].map((c) => c.textContent ?? "");
      // Columns: line, years, ENPV, ENPV core, ratio, ratio core, ERR, FNPV, FIRR.
      expect(cells[4], "its ratio").toMatch(/^–/);
      expect(cells[5], "its core ratio").toMatch(/^–/);
      expect(screen.getAllByText(new RegExp(UNCOSTED.name)).length).toBeGreaterThan(1);
    },
    120_000,
  );
});
