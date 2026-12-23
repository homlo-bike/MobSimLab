import { Fragment, useContext, useEffect, useMemo } from "react";
import { ConsoleBusy } from "../../shell/JobProgress";
import { useAppraisal } from "./away";
import { engineErrorText } from "../../i18n/engine";
import { hasMessage, type Translate, useI18n } from "../../i18n/i18n";
import type { MessageKey } from "../../i18n/messages";
import { paramUnit } from "../../i18n/params";
import { useParamLabel } from "../../workspace/dayTypeLabel";
import type { Estimate as BenefitEstimate } from "../benefits/model";
import type { Triple } from "../benefits/params";
import { useTip } from "../costs/charts";
import { card, num, td, th, Tile } from "../costs/CostTables";
import { useModeLabel } from "../schematic/common";
import { BenefitCostChart, CashFlowChart, DrawsChart, RankingChart } from "./charts";
import type { Estimate as CostEstimate } from "../costs/model";
import type { DemandRidership } from "../demand/ridership";
import type { FareInput } from "../fares/model";
import { type PreferencesDoc, withPref } from "../../workspace/preferences";
import {
  type AppraisalFacts,
  appraisalLines,
  countryFacts,
  mcaLines,
  uncostedLines,
  withEnergyAndBuild,
} from "./inputs";
import type { EnergyEstimate } from "../energy/types";
import { GRID, libraryRange, ownValue as energyOwn } from "../energy/params";
import { TablePart, TablesGo } from "../tables/sections";
import { type BackCheckRow, type BackCheckValue, ridershipBackCheck } from "./backcheck";
import {
  ACCESS_BY_BAND,
  type AccessBand,
  accessByBand,
  bandsOf,
  EQUITY_COUNT,
  EQUITY_ELASTICITY,
  whoGains,
  type WhoGains,
  zoneIncomes,
} from "./equity";
import type { AccessResult } from "../accessibility/AccessibilityAnalysis";
import { type Relatable, relatable } from "./units";
import { type ZoneMapInput, zoneScale } from "./zoneMap";
import { type BaseInput, withBase } from "./vsBase";
import { type Confidence, confidence, CONFIDENCE_OF, type ConfidenceOf } from "./confidence";
import type { Region } from "../benefits/regions";
import type { Scenario } from "../tables/scenarioModel";
import {
  type Appraisal,
  type AppraisalDoc,
  type AppraisalRow,
  appraisalSettingGroups,
  libraryValue,
  mca,
  newId,
  type OwnCriterion,
  BCR_NET,
  biasKeyOf,
  DESIGN_STAGE,
  designStage,
  MCA_CORE,
  OPTIMISM_BIAS,
  PARAMS,
  RATE_STEPS,
  SOCIAL_RATES,
  vfmCategory,
  paramValue,
  POLICY,
  type Present,
  type TornadoBar,
  socialRateKey,
  BUILD_CARBON,
  BUS_AIR,
  CARBON_SET,
  CARBON_SETS,
  carbonSetOf,
  central,
  type CountryFacts,
  EXTERNAL,
  transferFactor,
  affordability,
  type Affordability,
  deathsFactor,
  previousModes,
  prevShares,
  type PrevMode,
  regionOf,
  ROAD_DEATHS,
  TIME_METHOD,
  valueSource,
  HEALTH,
  HEALTH_COUNT,
  CROWDING_COUNT,
  RELIABILITY_COUNT,
  type AppraisalInput,
  mortalityFactor,
  vslFactor,
} from "./model";

interface Props {
  /**
   * From the cost tables: the estimate, its currency, the World Bank income group of the country (HIC, UMC,
   * LMC, LIC, or null) and units per int. $.
   */
  costs: {
    estimate: CostEstimate;
    currency: string | null;
    income: string | null;
    perIntl: number;
    /** Units per 2023 US$ at the exchange rate (carbon values); perIntl when absent. */
    perUsd?: number;
  } | null;
  /** The energy table's estimate (null: off or not ready), for the service's own emissions. */
  energy?: EnergyEstimate | null;
  /** What the API knows of the project's country (income, grid), null while unknown. */
  facts?: AppraisalFacts | null;
  /** The benefit tables' estimate (ridership, GDP growth, access). */
  benefits: BenefitEstimate | null;
  /** The fare revenue table's input (null until it has priced the lines). */
  fares: FareInput | null;
  /** The latest full simulation's demand model riders, with their users' benefit and car-km saved. */
  demand: DemandRidership | null;
  /** The planner's regions (GIS tab), for each zone's GDP per person in who gains (#306). */
  regions?: Region[];
  /** The last access-to-opportunities result of the GIS tab (#287), for access by income band. */
  access?: AccessResult | null;
  /** Told what the GIS tab's map of where the benefits land needs (#315), null when there is nothing to map. */
  onZoneMap?: (m: ZoneMapInput | null) => void;
  preferences: PreferencesDoc | null;
  onPreferences?: (doc: PreferencesDoc) => void;
  doc: AppraisalDoc | null;
  onDoc?: (doc: AppraisalDoc) => void;
  /**
   * The saved scenarios, the archive of system tests and the design's network, for crowding and reliability
   * against the base scenario picked in the settings (#304); null: not known.
   */
  tests?: Pick<BaseInput, "scenarios" | "archive" | "now"> | null;
  draws?: number;
}

const pct = (v: number | null) => (v === null || !Number.isFinite(v) ? "–" : `${(v * 100).toFixed(1)} %`);
const ratio = (v: number | null) => (v === null || !Number.isFinite(v) ? "–" : v.toFixed(2));
/** Purpose: money in short form with three significant digits and a true minus sign. */
export function fmtMoney(v: number, currency: string | null): string {
  const opts: Intl.NumberFormatOptions = { notation: "compact", maximumSignificantDigits: 3 };
  const s = currency
    ? new Intl.NumberFormat("en", { ...opts, style: "currency", currency }).format(v)
    : `${new Intl.NumberFormat("en", opts).format(v)} LCU`;
  return s.replace(/^-/, "−");
}
const sig = (v: number) => new Intl.NumberFormat("en", { maximumSignificantDigits: 3 }).format(v);

/** Colours of the tornado chart: the value at its low and at its high (categorical slots 1 and 2). */
const LOW = "#2a78d6";
const HIGH = "#eb6834";

/** Years the cash flow table shows: the construction years, the first five of operation, then every fifth. */
function shownYears(a: Appraisal): number[] {
  return a.years
    .filter((y) => y.op === 0 || y.op <= 5 || y.op % 5 === 0 || y.year === a.years.length)
    .map((y) => y.year);
}

/**
 * The appraisal of the Tables tab (ADR-0045): ENPV, ERR, BCR, FNPV and FIRR per line, per mode and in total,
 * from the cost tables, the fare revenue table, the demand run and the benefit tables; a cash flow by year; a
 * tornado chart, switching values and standard tests; a weighted-sum multi-criteria analysis of the lines;
 * and every appraisal value, editable. Side effects: none beyond `onPreferences` and `onDoc`.
 */
export function AppraisalSection({
  costs,
  benefits,
  fares,
  energy = null,
  facts = null,
  demand,
  regions,
  access = null,
  onZoneMap,
  preferences,
  onPreferences,
  doc,
  onDoc,
  tests = null,
  draws,
}: Props) {
  const { t } = useI18n();
  const prefs = preferences?.values;
  const faresOwn = fares?.own;
  const votHour = demand?.appraisal?.value_of_time_per_hour ?? null;
  const baseId = doc?.base ?? null;
  const { lines, reason: baseReason } = useMemo(
    () =>
      withBase(
        withEnergyAndBuild(
          appraisalLines(costs?.estimate ?? null, benefits, demand, prefs, faresOwn),
          energy,
          costs?.estimate ?? null,
        ),
        {
          base: baseId,
          scenarios: tests?.scenarios ?? [],
          archive: tests?.archive ?? null,
          now: tests?.now ?? "",
          votHour,
        },
      ),
    [costs?.estimate, benefits, demand, prefs, faresOwn, energy, baseId, tests, votHour],
  );
  const perIntl = costs?.perIntl ?? 1;
  const perUsd = costs?.perUsd ?? perIntl;
  const income = costs?.income ?? null;
  const ownGrid = energyOwn(GRID, "*", prefs);
  const country = useMemo(
    () => countryFacts(facts, ownGrid, libraryRange(GRID, "bus")?.central ?? 0),
    [facts, ownGrid],
  );
  const input = useMemo(
    () => ({ lines, fares, prefs, perIntl, perUsd, income, country }),
    [lines, fares, prefs, perIntl, perUsd, income, country],
  );
  // Worked out away from the page: the Monte Carlo draws of many lines froze it on every change.
  const appraisal = useAppraisal(costs && lines.length ? input : null, draws);
  const result = appraisal.result;
  // What goes with the result: the input it was worked out for, until the next one comes, so the figures built
  // from it never mix an older appraisal with newer lines or settings.
  const shown = appraisal.input ?? input;
  const prev = useMemo(() => (result ? previousModes(shown, shown.lines) : null), [result, shown]);
  const elasticity = paramValue(EQUITY_ELASTICITY, "*", prefs)[1];
  const gains = useMemo(
    () =>
      demand?.zones
        ? whoGains(
            zoneIncomes(demand.zones, regions ?? [], benefits?.gdpPerCapita),
            country.quintiles,
            elasticity,
          )
        : null,
    [demand?.zones, regions, benefits?.gdpPerCapita, country.quintiles, elasticity],
  );
  // The map of where the benefits land (#315) follows this appraisal: its demand run, its draws and its bands.
  const zoneMap = useMemo((): ZoneMapInput | null => {
    const total = result?.rows.find((r) => r.id === "total");
    const zs = demand?.zones;
    if (!total || !zs?.length) return null;
    const scale = zoneScale(shown.lines, total.user);
    if (!scale) return null;
    const of = bandsOf(zoneIncomes(zs, regions ?? [], benefits?.gdpPerCapita), country.quintiles);
    const bands: Record<string, number | null> = {};
    zs.forEach((z, i) => {
      if (z.id) bands[z.id] = of[i] ?? null;
    });
    return { zones: zs, ...scale, currency: demand?.appraisal?.currency ?? null, bands };
  }, [result, demand, shown, regions, benefits?.gdpPerCapita, country.quintiles]);
  useEffect(() => onZoneMap?.(zoneMap), [onZoneMap, zoneMap]);
  const accessBands = useMemo(
    () =>
      access
        ? accessByBand(
            access.zones,
            access.before,
            access.after,
            regions ?? [],
            benefits?.gdpPerCapita,
            country.quintiles,
          )
        : null,
    [access, regions, benefits?.gdpPerCapita, country.quintiles],
  );
  const afford = useMemo(() => (result ? affordability(shown) : null), [result, shown]);
  const conf = useMemo(
    () => (result ? confidence(result, shown.prefs, !!demand?.appraisal) : null),
    [result, shown, demand?.appraisal],
  );
  const units = useMemo(() => {
    const tot = result?.rows.find((r) => r.id === "total");
    if (!tot) return null;
    const km = (costs?.estimate.lines ?? []).reduce((s, l) => s + Math.max(0, l.lengthKm), 0);
    const sum = (i: number) =>
      shown.lines.reduce((s, l) => s + l.spending.civil[i]! + l.spending.systems[i]!, 0);
    const build: Triple = [sum(0), sum(1), sum(2)];
    const trips = shown.lines.reduce((s, l) => s + l.annual[1], 0);
    const residents = demand?.zones ? demand.zones.reduce((s, z) => s + Math.max(0, z.people), 0) : null;
    return relatable(tot.central, tot.timeline, km, build, trips, residents);
  }, [result, costs?.estimate.lines, shown, demand?.zones]);
  const timeFromShares = !!prev && Math.round(paramValue(TIME_METHOD, "*", shown.prefs)[1]) === 2;
  const mcaResult = useMemo(() => {
    if (!result) return null;
    // The ENPV the lines are scored on: with the wider benefit, or the core one, as the project sets.
    const core = paramValue(MCA_CORE, "*", shown.prefs)[1] >= 0.5;
    // The lines of the result, scored with the weights as set now, so a weight changed shows at once.
    const enpv = new Map(
      result.rows
        .filter((r) => r.scope === "line")
        .map((r) => [r.id, core ? r.central.enpvCore : r.central.enpv]),
    );
    return mca(mcaLines(shown.lines, enpv, benefits), doc, prefs);
  }, [result, shown, benefits, doc, prefs]);

  const currency = costs?.currency ?? null;
  const money = (v: number) => fmtMoney(v, currency);
  const editable = !!onPreferences;
  const setValue = (id: string, v: number | null) => onPreferences?.(withPref(preferences, id, v));
  const total = result?.rows.find((r) => r.id === "total") ?? null;
  const uncosted = uncostedLines(lines);
  const uncostedNote = uncosted.length
    ? t("apr.uncostedNote", { lines: uncosted.map((l) => l.name).join(", ") })
    : null;
  const currencyNote =
    demand?.appraisal && currency && demand.appraisal.currency !== currency
      ? t("apr.currencyNote", { run: demand.appraisal.currency, tables: currency })
      : null;

  return (
    <section aria-labelledby="appraisal-title" className="mt-10">
      <h2 id="appraisal-title" className="text-xl font-semibold tracking-tight">
        {t("apr.title")}
      </h2>
      <p className="mt-1 max-w-3xl text-slate-600">
        {t("apr.intro", { draws: result?.draws ?? draws ?? 200 })}
      </p>
      <ConsoleBusy
        label={t("apr.title")}
        step={!costs ? t("apr.waiting") : appraisal.busy ? t("results.calculating") : null}
      />
      {appraisal.failed != null && (
        <p role="alert" className="mt-4 text-sm text-red-800">
          {engineErrorText(appraisal.failed)}
        </p>
      )}
      {costs && !lines.length && (
        <p className="mt-6 rounded-xl border border-dashed border-slate-300 bg-white px-4 py-5 text-slate-600">
          {t("apr.noLines")}
        </p>
      )}
      {result && total && (
        <>
          <TablePart id="appraisal.results">
            {[
              ...result.notes.map((n) => t(n.key, n.vars)),
              ...(uncostedNote ? [uncostedNote] : []),
              ...(currencyNote ? [currencyNote] : []),
            ].map((n) => (
              <p key={n} className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
                {n}
              </p>
            ))}
            <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Tile
                title={t("apr.tile.enpv")}
                value={money(total.enpv[1])}
                sub={t("apr.tile.enpvSub", {
                  low: money(total.enpv[0]),
                  high: money(total.enpv[2]),
                  pct: Math.round(total.positive * 100),
                })}
              />
              <Tile
                title={t("apr.tile.bcr")}
                value={ratio(total.bcr[1])}
                sub={[
                  `${ratio(total.bcr[0])} – ${ratio(total.bcr[2])}`,
                  vfmLabel(t, total.bcr[1], shown.prefs),
                  t("apr.tile.bcrCore", { bcr: ratio(total.bcrCore[1]) }),
                ]
                  .filter(Boolean)
                  .join(" · ")}
              />
              <Tile
                title={t("apr.tile.err")}
                value={total.errShare >= 0.5 ? pct(total.err[1]) : "–"}
                sub={
                  total.errShare >= 0.5
                    ? `${pct(total.err[0])} – ${pct(total.err[2])}`
                    : t("apr.tile.errNone")
                }
              />
              <Tile
                title={t("apr.tile.fnpv")}
                value={money(total.fnpv[1])}
                sub={t("apr.tile.fnpvSub", { firr: total.firrShare >= 0.5 ? pct(total.firr[1]) : "–" })}
              />
            </div>
            <p className="mt-2 text-xs text-slate-600">
              {t("apr.tilesNote", {
                draws: result.draws,
                enpv: money(total.central.enpv),
                bcr: ratio(total.central.bcr),
                fnpv: money(total.central.fnpv),
              })}
            </p>
            {units && <UnitsLine u={units} money={money} />}
            {afford && <AffordabilityLine a={afford} money={money} />}
            {conf && <ConfidenceTable c={conf} demand={!!demand?.appraisal} />}
            <Breakdown
              p={total.central}
              row={total}
              money={money}
              prefs={shown.prefs}
              timeFromShares={timeFromShares}
              baseReason={baseReason}
            />
            {prev && (
              <PreviousModes
                rows={prev}
                shares={prevShares(central, { country: shown.country, prefs: shown.prefs })!}
                region={regionOf(shown.country)!}
                money={money}
              />
            )}
            {demand?.appraisal && (
              <WhoGainsTable
                g={gains}
                access={accessBands}
                old={!demand.zones}
                total={total.central}
                weights={paramValue(EQUITY_COUNT, "*", shown.prefs)[1] >= 0.5}
                elasticity={elasticity}
                money={money}
              />
            )}
            <Rows rows={result.rows} money={money} prefs={shown.prefs} />
            <BackCheck rows={ridershipBackCheck(shown.lines, costs?.estimate.lines ?? [], shown.prefs)} />
            <CashFlow a={result} base={total.central} money={money} />
          </TablePart>
          <TablePart id="appraisal.uncertainty">
            <section className={card} aria-labelledby="appraisal-draws">
              <h3 id="appraisal-draws" className="caps m-0">
                {t("apr.howSure")}
              </h3>
              <p className="mt-1 text-xs text-slate-500">
                {t("apr.howSureNote", { draws: result.draws, pct: Math.round(total.positive * 100) })}
              </p>
              <DrawsChart draws={total.enpvDraws} p={total.enpv} money={money} />
            </section>
            <Tornado a={result} base={total.central.enpv} money={money} perIntl={perIntl} perUsd={perUsd} />
            <SwitchingAndTests a={result} money={money} perUsd={perUsd} />
          </TablePart>
          {mcaResult && (
            <TablePart id="appraisal.mca">
              <Mca
                result={mcaResult}
                doc={doc}
                onDoc={onDoc}
                prefs={prefs}
                editable={editable}
                setValue={setValue}
                money={money}
              />
            </TablePart>
          )}
        </>
      )}
      <TablePart id="appraisal.settings">
        <Settings
          prefs={prefs}
          perIntl={perIntl}
          perUsd={perUsd}
          country={country}
          currency={currency}
          income={income}
          editable={editable}
          setValue={setValue}
          votHour={votHour}
          scenarios={tests?.scenarios ?? []}
          base={baseId}
          onBase={onDoc ? (id) => onDoc({ ...(doc ?? {}), base: id }) : undefined}
          baseReason={baseReason}
        />
      </TablePart>
    </section>
  );
}

function Range({ v: t, f }: { v: Triple; f: (v: number) => string }) {
  return (
    <>
      <span className="font-semibold">{f(t[1])}</span>
      <span className="block text-xs text-slate-500">
        {f(t[0])} – {f(t[2])}
      </span>
    </>
  );
}

function rowName(t: Translate, modeLabel: (m: string) => string, r: AppraisalRow): string {
  return r.scope === "total"
    ? t("fare.allLines")
    : r.scope === "mode"
      ? t("fare.allModeLines", { mode: modeLabel(r.name) })
      : r.name;
}

/** Purpose: the value for money category of a ratio as text, with whose categories they are; "" without one. */
function vfmLabel(t: Translate, bcr: number | null, prefs: Record<string, number> | undefined): string {
  const c = vfmCategory(bcr, prefs);
  return c ? t("apr.vfm.label", { category: t(`apr.vfm.${c}`) }) : "";
}

function Rows({
  rows,
  money,
  prefs,
}: {
  rows: AppraisalRow[];
  money: (v: number) => string;
  prefs: Record<string, number> | undefined;
}) {
  const { t } = useI18n();
  const modeLabel = useModeLabel();
  const rate = (v: Triple, share: number) => (share >= 0.5 ? <Range v={v} f={pct} /> : "–");
  return (
    <section className={card} aria-labelledby="appraisal-lines">
      <h3 id="appraisal-lines" className="caps m-0">
        {t("apr.perLine")}{" "}
      </h3>
      <p className="mt-1 text-xs text-slate-500">{t("apr.perLineNote")}</p>
      <div className="mt-2 overflow-x-auto">
        <table className="w-full min-w-[68rem] text-sm">
          <thead>
            <tr className="border-b border-slate-200">
              <th className={th}>{t("apr.col.line")}</th>
              <th className={`${th} text-right`}>{t("apr.col.years")}</th>
              <th className={`${th} text-right`}>{t("apr.col.enpv")}</th>
              <th className={`${th} text-right`}>{t("apr.col.enpvCore")}</th>
              <th className={`${th} text-right`}>{t("apr.col.bcr")}</th>
              <th className={`${th} text-right`}>{t("apr.col.bcrCore")}</th>
              <th className={`${th} text-right`}>{t("apr.col.err")}</th>
              <th className={`${th} text-right`}>{t("apr.col.fnpv")}</th>
              <th className={`${th} text-right`}>{t("apr.col.firr")}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr
                key={r.id}
                className={`border-b border-slate-100 ${r.scope === "line" ? "" : "bg-slate-50 font-medium"}`}
              >
                <td className={td}>
                  <span className="inline-flex items-center gap-2">
                    {r.scope === "line" && (
                      <span
                        aria-hidden="true"
                        className="h-3 w-3 rounded-full"
                        style={{ background: r.color }}
                      />
                    )}
                    {rowName(t, modeLabel, r)}
                  </span>
                </td>
                <td className={num}>
                  {r.timeline.build} + {r.timeline.period}
                  <span className="block text-xs text-slate-500">{t("apr.buildRun")}</span>
                </td>
                <td className={num}>
                  <Range v={r.enpv} f={money} />
                </td>
                <td className={num}>
                  <Range v={r.enpvCore} f={money} />
                </td>
                <td className={num}>
                  <Range v={r.bcr} f={ratio} />
                  <span className="block text-xs text-slate-500">{vfmLabel(t, r.bcr[1], prefs)}</span>
                </td>
                <td className={num}>
                  <Range v={r.bcrCore} f={ratio} />
                  <span className="block text-xs text-slate-500">{vfmLabel(t, r.bcrCore[1], prefs)}</span>
                </td>
                <td className={num}>{rate(r.err, r.errShare)}</td>
                <td className={num}>
                  <Range v={r.fnpv} f={money} />
                </td>
                <td className={num}>{rate(r.firr, r.firrShare)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/**
 * The ridership back-check (#337): each line's boardings a weekday and linked trips, and its boardings per
 * route-km and per vehicle against the mode's built systems, with a one-line note when it is outside them.
 */
function BackCheck({ rows }: { rows: BackCheckRow[] }) {
  const { t } = useI18n();
  const modeLabel = useModeLabel();
  if (!rows.length) return null;
  const cell = (v: BackCheckValue, mode: string) => (
    <td className={num}>
      {v.value === null ? "–" : sig(v.value)}
      <span className="block text-xs text-slate-500">
        {v.range ? t("apr.bc.range", { low: sig(v.range[0]), high: sig(v.range[1]) }) : t("apr.bc.noRange")}
      </span>
      {(v.verdict === "above" || v.verdict === "below") && (
        <span className="block text-xs text-amber-800">
          {t(v.verdict === "above" ? "apr.bc.above" : "apr.bc.below", { mode: modeLabel(mode) })}
        </span>
      )}
    </td>
  );
  return (
    <section className={card} aria-labelledby="appraisal-backcheck">
      <h3 id="appraisal-backcheck" className="caps m-0">
        {t("apr.bc.title")}
      </h3>
      <p className="mt-1 text-xs text-slate-500">{t("apr.bc.note")}</p>
      <div className="mt-2 overflow-x-auto">
        <table className="w-full min-w-[48rem] text-sm">
          <thead>
            <tr className="border-b border-slate-200">
              <th className={th}>{t("apr.col.line")}</th>
              <th className={`${th} text-right`}>{t("apr.bc.boardings")}</th>
              <th className={`${th} text-right`}>{t("apr.bc.linked")}</th>
              <th className={`${th} text-right`}>{t("apr.bc.perKm")}</th>
              <th className={`${th} text-right`}>{t("apr.bc.perVehicle")}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-b border-slate-100">
                <td className={td}>{r.name}</td>
                <td className={num}>{sig(r.boardings)}</td>
                <td className={num}>{r.linked === null ? "–" : sig(r.linked)}</td>
                {cell(r.perRouteKm, r.mode)}
                {cell(r.perVehicle, r.mode)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function Breakdown({
  p,
  row,
  money,
  prefs,
  timeFromShares = false,
  baseReason = null,
}: {
  p: Present;
  row: AppraisalRow;
  money: (v: number) => string;
  prefs: Record<string, number> | undefined;
  timeFromShares?: boolean;
  /** Why crowding and reliability have no comparison with the base scenario (#304); null: compared. */
  baseReason?: AppraisalInput["base"];
}) {
  const { t } = useI18n();
  const healthOn = paramValue(HEALTH_COUNT, "*", prefs)[1] >= 0.5;
  // Crowding and reliability (#304): left out, or empty with the reason when there is nothing to compare.
  const vsRow = (key: "crowding" | "reliability", on: boolean): [string, number | null] => [
    !on
      ? t(`apr.bd.${key}Off`)
      : baseReason
        ? `${t(`apr.bd.${key}`)} (${t(`apr.base.${baseReason}`)})`
        : t(`apr.bd.${key}`),
    on && !baseReason ? p[key] : null,
  ];
  const items: [string, number | null][] = [
    [t(timeFromShares ? "apr.bd.userPrev" : "apr.bd.user"), p.user],
    [t("apr.item.fares"), p.fares],
    [t("apr.bd.external"), p.external],
    [t(healthOn ? "apr.bd.health" : "apr.bd.healthOff"), p.health],
    vsRow("crowding", paramValue(CROWDING_COUNT, "*", prefs)[1] >= 0.5),
    vsRow("reliability", paramValue(RELIABILITY_COUNT, "*", prefs)[1] >= 0.5),
    [t("apr.bd.carbonCar"), p.carbonCar],
    [t("apr.bd.carbonService"), -p.carbonService],
    ...(p.carbonBuild ? ([[t("apr.bd.carbonBuild"), -p.carbonBuild]] as [string, number][]) : []),
    [t("apr.sw.gdp"), p.gdp],
  ];
  // The base estimate and the optimism bias uplift as two rows, so the uplift is visible. Each cost at the
  // prices paid (financial) next to its economic cost (#303); the uplift and the shadow exchange rate are
  // economic only.
  const costs: [string, number, number | null][] = [
    [t("apr.bd.capital"), p.capital - p.uplift, p.capitalFin],
    [t("apr.bd.uplift"), p.uplift, 0],
    [t("apr.item.operating"), p.operating, p.operatingFin],
    ...(p.shadow ? ([[t("apr.item.shadow"), p.shadow, 0]] as [string, number, number][]) : []),
  ];
  const finTotal = costs.reduce((s, c) => s + (c[2] ?? 0), 0);
  const line = ([label, v, fin]: [string, number | null, (number | null)?], bold = false) => (
    <tr key={label} className={`border-b border-slate-100 ${bold ? "bg-slate-50 font-medium" : ""}`}>
      <td className={td}>{label}</td>
      <td className={num}>{fin === undefined ? "" : fin === null ? "–" : money(fin)}</td>
      <td className={num}>{v === null ? "–" : money(v)}</td>
    </tr>
  );
  return (
    <section className={card} aria-labelledby="appraisal-present">
      <h3 id="appraisal-present" className="caps m-0">
        {t("apr.bd.title")}
      </h3>
      <p className="mt-1 mb-3 text-xs text-slate-500">
        {t("apr.bd.note", { build: row.timeline.build, period: row.timeline.period })}
      </p>
      <BenefitCostChart p={p} money={money} />
      <Carbon p={p} />
      <p className="mt-3 text-xs text-slate-600">
        {t("apr.capexRange", {
          p10: money(row.capex[0]),
          p50: money(row.capex[1]),
          p80: money(row.capex[2]),
          p90: money(row.capex[3]),
        })}
      </p>
      <details className="mt-3 text-sm">
        <summary className="cursor-pointer text-slate-700">{t("apr.asTable")}</summary>
        <div className="mt-2 overflow-x-auto">
          <table className="w-full min-w-[28rem] text-sm">
            <tbody>
              {items.map((x) => line(x))}
              {line([t("apr.benefits"), p.benefits], true)}
              <tr className="border-b border-slate-200">
                <th className={th}>{t("apr.bd.costsHead")}</th>
                <th className={`${th} text-right`}>{t("apr.bd.financial")}</th>
                <th className={`${th} text-right`}>{t("apr.bd.economic")}</th>
              </tr>
              {costs.map((x) => line(x))}
              {line([t("apr.costs"), p.costs, finTotal], true)}
              <tr className="border-b border-slate-100">
                <td className={td}>
                  {t("apr.bd.fuelTax")}
                  <span className="block text-xs text-slate-500">{t("apr.bd.fuelTaxNote")}</span>
                </td>
                <td className={num}></td>
                <td className={num}>{money(p.fuelTax)}</td>
              </tr>
              {p.wage !== 0 && (
                <tr className="border-b border-slate-100">
                  <td className={`${td} text-xs text-slate-500`} colSpan={3}>
                    {t("apr.bd.wageNote", { wage: money(p.wage) })}
                  </td>
                </tr>
              )}
              {line([t("apr.tile.enpv"), p.enpv], true)}
              {line([t("apr.bd.enpvCore"), p.enpvCore], true)}
              {(
                [
                  [t("apr.col.bcr"), p.bcr],
                  [t("apr.col.bcrCore"), p.bcrCore],
                ] as [string, number | null][]
              ).map(([label, v]) => (
                <tr key={label} className="border-b border-slate-100 bg-slate-50 font-medium">
                  <td className={td} colSpan={2}>
                    {label}
                    <span className="block text-xs font-normal text-slate-500">
                      {t(
                        paramValue(BCR_NET, "*", prefs)[1] >= 0.5
                          ? "apr.choice.bcrNet.1"
                          : "apr.choice.bcrNet.0",
                      )}
                    </span>
                  </td>
                  <td className={num}>
                    {ratio(v)}
                    <span className="block text-xs font-normal text-slate-500">{vfmLabel(t, v, prefs)}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </section>
  );
}

function CashFlow({ a, base, money }: { a: Appraisal; base: Present; money: (v: number) => string }) {
  const { t } = useI18n();
  const keep = new Set(shownYears(a));
  return (
    <section className={card} aria-labelledby="appraisal-years">
      <h3 id="appraisal-years" className="caps m-0">
        {t("fare.byYear")}
      </h3>
      <p className="mt-1 mb-3 text-xs text-slate-500">{t("apr.cashNote")}</p>
      <CashFlowChart years={a.years} rate={base.rate} cf={base.cf} money={money} />
      <details className="mt-3 text-sm">
        <summary className="cursor-pointer text-slate-700">{t("apr.asTable")}</summary>
        <div className="mt-2 overflow-x-auto">
          <table className="w-full min-w-[74rem] text-sm">
            <thead>
              <tr className="border-b border-slate-200">
                <th className={th}>{t("apr.col.year")}</th>
                <th className={`${th} text-right`}>{t("apr.col.construction")}</th>
                <th className={`${th} text-right`}>{t("apr.col.renewals")}</th>
                <th className={`${th} text-right`}>{t("apr.col.residual")}</th>
                <th className={`${th} text-right`}>{t("apr.col.operating")}</th>
                <th className={`${th} text-right`}>{t("apr.col.user")}</th>
                <th className={`${th} text-right`}>{t("apr.col.fares")}</th>
                <th className={`${th} text-right`}>{t("apr.col.external")}</th>
                <th className={`${th} text-right`}>{t("apr.col.health")}</th>
                <th className={`${th} text-right`}>{t("apr.col.crowding")}</th>
                <th className={`${th} text-right`}>{t("apr.col.reliability")}</th>
                <th className={`${th} text-right`}>{t("apr.col.carbon")}</th>
                <th className={`${th} text-right`}>{t("apr.col.gdp")}</th>
              </tr>
            </thead>
            <tbody>
              {a.years
                .filter((y) => keep.has(y.year))
                .map((y) => (
                  <tr key={y.year} className="border-b border-slate-100">
                    <td className={td}>
                      {y.year}
                      <span className="block text-xs text-slate-500">
                        {y.op === 0 ? t("apr.building") : t("apr.opYear", { n: y.op })}
                      </span>
                    </td>
                    {[
                      y.construction,
                      y.renewals,
                      y.residual,
                      y.operating,
                      y.user,
                      y.fares,
                      y.external,
                      y.health,
                      y.crowding,
                      y.reliability,
                      y.carbonCar - y.carbonService - y.carbonBuild,
                      y.gdp,
                    ].map((v, i) => (
                      <td key={i} className={num}>
                        {v ? money(v) : "–"}
                      </td>
                    ))}
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      </details>
    </section>
  );
}

function Tornado({
  a,
  base,
  money,
  perIntl,
  perUsd,
}: {
  a: Appraisal;
  base: number;
  money: (v: number) => string;
  perIntl: number;
  perUsd: number;
}) {
  const { t, language } = useI18n();
  const paramName = useParamLabel();
  const { show, hide, bubble } = useTip();
  const label = (b: TornadoBar) =>
    hasMessage(`apr.in.${b.name}`) ? t(`apr.in.${b.name}` as MessageKey) : paramName(b.name, b.label);
  const bars = a.tornado.slice(0, 12);
  const lo = Math.min(base, ...bars.map((b) => Math.min(b.low, b.high)));
  const hi = Math.max(base, ...bars.map((b) => Math.max(b.low, b.high)));
  const span = hi - lo || 1;
  const x = (v: number) => ((v - lo) / span) * 100;
  const valueText = (name: string, v: number, unit: string) =>
    !unit
      ? name.startsWith("input.") || name === "ridership"
        ? ""
        : sig(v)
      : unit.startsWith("US$")
        ? moneyUnit(t, unit, v, perIntl, perUsd)
        : unit.startsWith("share")
          ? pct(v)
          : `${sig(v)} ${paramUnit(language, unit)}`;
  return (
    <section className={card} aria-labelledby="appraisal-tornado">
      <h3 id="appraisal-tornado" className="caps m-0">
        {t("apr.tornado")}
      </h3>
      <p className="mt-1 text-xs text-slate-500">{t("apr.tornadoNote", { base: money(base) })}</p>
      {bars.length === 0 ? (
        <p className="mt-2 text-sm text-slate-600">{t("apr.noSwing")}</p>
      ) : (
        <figure className="m-0 mt-3" aria-label={t("apr.tornadoChart")}>
          <ul className="m-0 flex list-none flex-wrap gap-x-4 gap-y-1 p-0 text-xs text-slate-700">
            <li className="flex items-center gap-1.5">
              <span
                className="inline-block h-2.5 w-2.5 rounded-sm"
                style={{ background: LOW }}
                aria-hidden="true"
              />
              {t("apr.atLowLegend")}
            </li>
            <li className="flex items-center gap-1.5">
              <span
                className="inline-block h-2.5 w-2.5 rounded-sm"
                style={{ background: HIGH }}
                aria-hidden="true"
              />
              {t("apr.atHighLegend")}
            </li>
          </ul>
          <div data-chart className="relative mt-3 flex flex-col gap-2" onMouseLeave={hide}>
            {bars.map((b) => {
              const seg = (v: number, color: string, which: string, val: number) => {
                const left = Math.min(x(v), x(base));
                const width = Math.max(0.4, Math.abs(x(v) - x(base)));
                const vt = valueText(b.name, val, b.unit);
                const body = (
                  <>
                    <b className="font-semibold">{label(b)}</b>
                    <br />
                    {t("apr.tornadoTip", { which: vt ? `${which} (${vt})` : which, enpv: money(v) })}
                  </>
                );
                return (
                  <span
                    tabIndex={0}
                    role="img"
                    aria-label={`${label(b)}, ${t("apr.tornadoTip", { which: vt ? `${which} ${vt}` : which, enpv: money(v) })}`}
                    className="absolute top-0 h-full rounded focus:outline-2 focus:outline-offset-1 focus:outline-slate-900"
                    style={{ left: `${left}%`, width: `${width}%`, background: color }}
                    onMouseMove={(e) => show(e, body)}
                    onFocus={(e) => show(e, body)}
                    onBlur={hide}
                  />
                );
              };
              return (
                <div key={b.name} className="flex flex-col gap-0.5">
                  <span className="text-xs text-slate-700">{label(b)}</span>
                  <div className="relative h-4">
                    {seg(b.low, LOW, t("apr.atLow"), b.values[0])}
                    {seg(b.high, HIGH, t("apr.atHigh"), b.values[1])}
                    <span
                      aria-hidden="true"
                      className="absolute -top-0.5 h-5 w-[2px] bg-slate-900"
                      style={{ left: `calc(${x(base)}% - 1px)` }}
                    />
                  </div>
                </div>
              );
            })}
            {bubble}
          </div>
          <div className="mt-1 flex justify-between text-xs tabular-nums text-slate-500">
            <span>{money(lo)}</span>
            <span>{money(hi)}</span>
          </div>
        </figure>
      )}
      {bars.length > 0 && (
        <details className="mt-3 text-sm">
          <summary className="cursor-pointer text-slate-700">{t("apr.asTable")}</summary>
          <div className="mt-2 overflow-x-auto">
            <table className="w-full min-w-[36rem] text-sm">
              <thead>
                <tr className="border-b border-slate-200">
                  <th className={th}>{t("apr.col.value")}</th>
                  <th className={`${th} text-right`}>{t("apr.col.atLow")}</th>
                  <th className={`${th} text-right`}>{t("apr.col.atHigh")}</th>
                </tr>
              </thead>
              <tbody>
                {a.tornado.map((b) => (
                  <tr key={b.name} className="border-b border-slate-100">
                    <td className={td}>{label(b)}</td>
                    <td className={num}>{money(b.low)}</td>
                    <td className={num}>{money(b.high)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
    </section>
  );
}

function SwitchingAndTests({
  a,
  money,
  perUsd,
}: {
  a: Appraisal;
  money: (v: number) => string;
  perUsd: number;
}) {
  const { t } = useI18n();
  return (
    <section className={card} aria-labelledby="appraisal-switching">
      <h3 id="appraisal-switching" className="caps m-0">
        {t("apr.switching")}
      </h3>
      <p className="mt-1 text-xs text-slate-500">{t("apr.switchingNote")}</p>
      <div className="mt-2 overflow-x-auto">
        <table className="w-full min-w-[36rem] text-sm">
          <thead>
            <tr className="border-b border-slate-200">
              <th className={th}>{t("apr.col.item")}</th>
              <th className={`${th} text-right`}>{t("apr.col.present")}</th>
              <th className={`${th} text-right`}>{t("apr.col.switch")}</th>
            </tr>
          </thead>
          <tbody>
            {a.switching.map((s) => (
              <tr key={s.id} className="border-b border-slate-100">
                <td className={td}>{t(`apr.sw.${s.id}`)}</td>
                <td className={num}>{money(s.value)}</td>
                <td className={num}>
                  {s.impossible
                    ? t("apr.switchNone")
                    : s.change === null
                      ? "–"
                      : `${s.change >= 0 ? "+" : "−"}${Math.abs(s.change * 100).toFixed(1)} %`}
                  {s.id === "demand" && s.change !== null && s.change < 0 && (
                    <span className="block text-xs text-slate-500">
                      {t("apr.sw.demandBelow", { pct: `${Math.abs(s.change * 100).toFixed(0)} %` })}
                    </span>
                  )}
                  {s.perTonne && s.perTonne.at !== null && (
                    <span className="block text-xs text-slate-500">
                      {t("apr.sw.carbonAt", {
                        at: money(s.perTonne.at * perUsd),
                        now: money(s.perTonne.now * perUsd),
                      })}
                    </span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="mt-4 overflow-x-auto">
        <table className="w-full min-w-[40rem] text-sm">
          <caption className="caps pb-1 text-left text-slate-700">{t("apr.tests")}</caption>
          <thead>
            <tr className="border-b border-slate-200">
              <th className={th}>{t("apr.col.test")}</th>
              <th className={`${th} text-right`}>{t("apr.col.enpv")}</th>
              <th className={`${th} text-right`}>{t("apr.col.bcr")}</th>
              <th className={`${th} text-right`}>{t("apr.col.err")}</th>
              <th className={`${th} text-right`}>{t("apr.col.fnpv")}</th>
            </tr>
          </thead>
          <tbody>
            {a.tests.map((x) => (
              <tr
                key={x.id}
                className={`border-b border-slate-100 ${x.id === "base" ? "bg-slate-50 font-medium" : ""}`}
              >
                <td className={td}>
                  {hasMessage(`apr.test.${x.id}`)
                    ? t(`apr.test.${x.id}` as MessageKey, {
                        rate: x.rate === undefined ? "" : pct(x.rate),
                        years: x.years ?? "",
                        share: x.share === undefined ? "" : `${Math.round(x.share * 100)} %`,
                      })
                    : x.label}
                </td>
                <td className={num}>{money(x.result.enpv)}</td>
                <td className={num}>{ratio(x.result.bcr)}</td>
                <td className={num}>{pct(x.result.err)}</td>
                <td className={num}>{money(x.result.fnpv)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function Mca({
  result,
  doc,
  onDoc,
  prefs,
  editable,
  setValue,
  money,
}: {
  result: ReturnType<typeof mca>;
  doc: AppraisalDoc | null;
  onDoc?: (doc: AppraisalDoc) => void;
  prefs: Record<string, number> | undefined;
  editable: boolean;
  setValue: (id: string, v: number | null) => void;
  money: (v: number) => string;
}) {
  const { t } = useI18n();
  const own = doc?.criteria ?? [];
  const label = (c: { id: string; label: string; own: boolean }) =>
    c.own ? c.label : hasMessage(`apr.crit.${c.id}`) ? t(`apr.crit.${c.id}` as MessageKey) : c.label;
  const setOwn = (criteria: OwnCriterion[]) => onDoc?.({ ...(doc ?? {}), criteria });
  const patch = (id: string, p: Partial<OwnCriterion>) =>
    setOwn(own.map((c) => (c.id === id ? { ...c, ...p } : c)));
  const fmt = (id: string, v: number | null) => {
    if (v === null) return "–";
    if (id === "enpv" || id === "construction_cost") return money(v);
    return sig(v);
  };
  const sorted = [...result.lines].sort((a, b) => a.rank - b.rank);
  return (
    <section className={card} aria-labelledby="appraisal-mca">
      <h3 id="appraisal-mca" className="caps m-0">
        {t("apr.mca")}
      </h3>
      <p className="mt-1 text-xs text-slate-500">{t("apr.mcaNote")}</p>
      <div className="mt-3 max-w-2xl">
        <RankingChart lines={result.lines} />
      </div>
      <div className="mt-5 overflow-x-auto">
        <table className="w-full min-w-[40rem] text-sm">
          <caption className="caps pb-1 text-left text-slate-700">{t("apr.criteria")}</caption>
          <thead>
            <tr className="border-b border-slate-200">
              <th className={th}>{t("apr.col.criterion")}</th>
              <th className={th}>{t("apr.col.betterWhen")}</th>
              <th className={`${th} text-right`}>{t("apr.col.weight")}</th>
              <th className={`${th} text-right`}>{t("apr.col.share")}</th>
              {editable && <th className={th} />}
            </tr>
          </thead>
          <tbody>
            {result.criteria.map((c) => {
              const ownC = c.own ? own.find((o) => `own:${o.id}` === c.id) : undefined;
              const key = `appraisal.mca.weight.${c.id}`;
              return (
                <tr key={c.id} className="border-b border-slate-100">
                  <td className={td}>
                    {ownC && editable ? (
                      <input
                        key={`${c.id}:${ownC.name}`}
                        className="input w-56"
                        aria-label={t("apr.critName")}
                        defaultValue={ownC.name}
                        onBlur={(e) => {
                          const v = e.target.value.trim();
                          if (v && v !== ownC.name) patch(ownC.id, { name: v });
                        }}
                      />
                    ) : (
                      label(c)
                    )}
                  </td>
                  <td className={td}>
                    {ownC && editable ? (
                      <select
                        className="input min-h-10"
                        aria-label={t("apr.betterWhenOf", { name: label(c) })}
                        value={ownC.higher ? "higher" : "lower"}
                        onChange={(e) => patch(ownC.id, { higher: e.target.value === "higher" })}
                      >
                        <option value="higher">{t("apr.higher")}</option>
                        <option value="lower">{t("apr.lower")}</option>
                      </select>
                    ) : (
                      t(c.higher ? "apr.higher" : "apr.lower")
                    )}
                  </td>
                  <td className={num}>
                    {editable ? (
                      <input
                        key={`${c.id}:${c.weight}`}
                        type="number"
                        min={0}
                        step="any"
                        className="input w-20 text-right"
                        aria-label={t("apr.weightOf", { name: label(c) })}
                        defaultValue={c.own || prefs?.[key] !== undefined ? c.weight : ""}
                        placeholder={sig(c.weight)}
                        onBlur={(e) => {
                          const v = e.target.value.trim();
                          const n = Number(v);
                          if (ownC) {
                            if (v !== "" && Number.isFinite(n) && n >= 0 && n !== ownC.weight)
                              patch(ownC.id, { weight: n });
                          } else if (v === "") {
                            if (prefs?.[key] !== undefined) setValue(key, null);
                          } else if (Number.isFinite(n) && n >= 0 && n !== prefs?.[key]) setValue(key, n);
                        }}
                      />
                    ) : (
                      sig(c.weight)
                    )}
                  </td>
                  <td className={num}>{pct(c.share)}</td>
                  {editable && (
                    <td className={td}>
                      {ownC && onDoc && (
                        <button
                          type="button"
                          className="btn-ghost text-sm"
                          onClick={() => setOwn(own.filter((o) => o.id !== ownC.id))}
                        >
                          {t("dem.remove")}
                        </button>
                      )}
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {onDoc && (
        <button
          type="button"
          className="btn-ghost mt-2 text-sm"
          onClick={() =>
            setOwn([
              ...own,
              {
                id: newId(),
                name: t("apr.critDefault", { n: own.length + 1 }),
                weight: 1,
                higher: true,
                scores: {},
              },
            ])
          }
        >
          {t("apr.addCrit")}
        </button>
      )}
      <div className="mt-4 overflow-x-auto">
        <table className="w-full text-sm" style={{ minWidth: `${20 + result.criteria.length * 8}rem` }}>
          <caption className="caps pb-1 text-left text-slate-700">{t("apr.scores")}</caption>
          <thead>
            <tr className="border-b border-slate-200">
              <th className={th}>{t("apr.col.rank")}</th>
              <th className={th}>{t("apr.col.line")}</th>
              {result.criteria.map((c) => (
                <th key={c.id} className={`${th} text-right`}>
                  {label(c)}
                </th>
              ))}
              <th className={`${th} text-right`}>{t("apr.col.score")}</th>
            </tr>
          </thead>
          <tbody>
            {sorted.map((l) => (
              <tr key={l.id} className="border-b border-slate-100">
                <td className={td}>{l.rank}</td>
                <td className={td}>
                  <span className="inline-flex items-center gap-2">
                    <span
                      aria-hidden="true"
                      className="h-3 w-3 rounded-full"
                      style={{ background: l.color }}
                    />
                    {l.name}
                  </span>
                </td>
                {result.criteria.map((c) => {
                  const ownC = c.own ? own.find((o) => `own:${o.id}` === c.id) : undefined;
                  const s = l.scores[c.id];
                  return (
                    <td key={c.id} className={num}>
                      {ownC && onDoc ? (
                        <input
                          key={`${c.id}:${l.id}:${ownC.scores[l.id] ?? ""}`}
                          type="number"
                          step="any"
                          className="input w-20 text-right"
                          aria-label={`${label(c)}: ${l.name}`}
                          defaultValue={ownC.scores[l.id] ?? ""}
                          onBlur={(e) => {
                            const v = e.target.value.trim();
                            const n = Number(v);
                            const scores = { ...ownC.scores };
                            if (v === "") delete scores[l.id];
                            else if (Number.isFinite(n)) scores[l.id] = n;
                            else return;
                            if (scores[l.id] !== ownC.scores[l.id]) patch(ownC.id, { scores });
                          }}
                        />
                      ) : (
                        fmt(c.id, l.raw[c.id] ?? null)
                      )}
                      <span className="block text-xs text-slate-500">
                        {s === null ? t("apr.noValue") : t("apr.points", { n: Math.round(s ?? 0) })}
                      </span>
                    </td>
                  );
                })}
                <td className={`${num} font-semibold`}>{l.total.toFixed(1)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** How the settings name the income group each social rate applies to. */
const GROUP_NAME: Record<string, MessageKey> = {
  "appraisal.discount.social_high": "apr.rate.high",
  "appraisal.discount.social_upper_middle": "apr.rate.upperMiddle",
  "appraisal.discount.social_lower": "apr.rate.lower",
};

/** Modes with their own library value for a key, for the per-mode rows. */
function modesOf(key: string): string[] {
  return Object.keys(PARAMS[key]?.values ?? {}).filter((m) => m !== "*");
}

function Settings({
  prefs,
  perIntl,
  perUsd,
  country,
  currency,
  income,
  editable,
  setValue,
  votHour = null,
  scenarios = [],
  base = null,
  onBase,
  baseReason = null,
}: {
  prefs: Record<string, number> | undefined;
  perIntl: number;
  perUsd: number;
  country: CountryFacts;
  currency: string | null;
  income: string | null;
  editable: boolean;
  setValue: (id: string, v: number | null) => void;
  /** The demand run's one national value of time an hour (null without a run). */
  votHour?: number | null;
  /** The saved scenarios, the one picked as the base for crowding and reliability (#304), and picking one. */
  scenarios?: readonly Scenario[];
  base?: string | null;
  onBase?: (id: string | null) => void;
  baseReason?: AppraisalInput["base"];
}) {
  const { t } = useI18n();
  const used = socialRateKey(income);
  const region = regionOf(country);
  const money1 = (v: number) =>
    new Intl.NumberFormat("en", {
      style: currency ? "currency" : undefined,
      currency: currency ?? undefined,
      maximumSignificantDigits: 3,
    }).format(v * perIntl);
  return (
    <section className={card} aria-labelledby="appraisal-settings">
      <h3 id="appraisal-settings" className="caps m-0">
        {t("apr.settings")}
      </h3>
      <p className="mt-1 text-xs text-slate-500">{t("apr.settingsNote", { group: t(GROUP_NAME[used]!) })}</p>
      <p className="mt-1 text-xs text-slate-500">
        {country.gdpPpp && country.gdpPppEu
          ? t("apr.countryIncome", {
              country: sig(country.gdpPpp),
              eu: sig(country.gdpPppEu),
              ratio: (country.gdpPpp / country.gdpPppEu).toFixed(2),
            })
          : t("apr.countryIncomeNone")}{" "}
        {t(`apr.gridFrom.${country.gridFrom}`, { value: sig(country.grid) })}{" "}
        {country.roadDeaths && country.roadDeathsEu
          ? t("apr.roadDeaths", {
              country: sig(country.roadDeaths),
              eu: sig(country.roadDeathsEu),
              factor: deathsFactor(central, { country, prefs }).toFixed(2),
            })
          : t("apr.roadDeathsNone")}{" "}
        {region
          ? t("apr.regionNote", { region: t(`apr.region.${region}` as MessageKey) })
          : t("apr.noRegionNote")}{" "}
        {votHour ? t("apr.vot", { value: money1(votHour / perIntl) }) : null}
      </p>
      {appraisalSettingGroups(income, region).map((g) => (
        <div key={g.title} className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[40rem] text-sm">
            <caption className="caps pb-1 text-left text-slate-700">
              {t(g.title)}
              {g.title === "apr.group.discounting" ? (
                <span className="mt-1 block text-xs font-normal normal-case tracking-normal text-slate-500">
                  {t("apr.ratesByGuide")}
                </span>
              ) : g.title === "apr.group.crowdRel" ? (
                <span className="mt-1 block text-xs font-normal normal-case tracking-normal text-slate-500">
                  <label>
                    {t("apr.base.pick")}{" "}
                    <select
                      className="rounded border border-slate-300 bg-white px-1 py-0.5 text-xs text-slate-800"
                      value={base ?? ""}
                      disabled={!onBase}
                      onChange={(e) => onBase?.(e.target.value || null)}
                    >
                      <option value="">{t("apr.base.noneOption")}</option>
                      {scenarios.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </select>
                  </label>{" "}
                  {baseReason ? t(`apr.base.${baseReason}`) : t("apr.base.compared")} {t("apr.base.how")}
                </span>
              ) : null}
            </caption>
            <thead>
              <tr className="border-b border-slate-200">
                <th className={th}>{t("apr.col.value")}</th>
                <th className={`${th} text-right`}>{t("apr.col.library")}</th>
                <th className={`${th} text-right`}>{t("apr.col.project")}</th>
              </tr>
            </thead>
            <tbody>
              {g.keys.flatMap((k) =>
                ["*", ...modesOf(k)].map((m) => (
                  <SettingRow
                    key={`${k}|${m}`}
                    k={k}
                    mode={m}
                    note={
                      [
                        valueSource(k, prefs, country) &&
                          t(`apr.source.${valueSource(k, prefs, country)!}` as MessageKey),
                        settingNote(t, k, prefs, country, money1) ??
                          (k.startsWith("appraisal.discount.social")
                            ? k === used
                              ? t("apr.rateApplies")
                              : t("apr.rateNotUsed")
                            : (RATE_STEPS as readonly string[]).includes(k) && used !== SOCIAL_RATES[0]
                              ? t("apr.rateNotUsed")
                              : (OPTIMISM_BIAS as readonly string[]).includes(k)
                                ? k === biasKeyOf(paramValue(DESIGN_STAGE, "*", prefs)[1])
                                  ? t("apr.stageApplies")
                                  : t("apr.stageNotUsed")
                                : null),
                      ]
                        .filter(Boolean)
                        .join(" · ") || null
                    }
                    prefs={prefs}
                    perIntl={perIntl}
                    perUsd={perUsd}
                    currency={currency}
                    editable={editable}
                    setValue={setValue}
                  />
                )),
              )}
            </tbody>
          </table>
        </div>
      ))}
    </section>
  );
}

/** Settings that are a choice, not a number: their values, how a number maps to one, and the texts' key. */
const CHOICES: Record<string, { values: number[]; of: (v: number) => number; text: string } | undefined> = {
  [DESIGN_STAGE]: { values: [1, 2, 3], of: designStage, text: "apr.stage" },
  [BCR_NET]: { values: [0, 1], of: (v) => (v >= 0.5 ? 1 : 0), text: "apr.choice.bcrNet" },
  [MCA_CORE]: { values: [0, 1], of: (v) => (v >= 0.5 ? 1 : 0), text: "apr.choice.mcaCore" },
  [CARBON_SET]: {
    values: [1, 2, 3, 4],
    of: (v) => CARBON_SETS.indexOf(carbonSetOf(v)) + 1,
    text: "apr.carbonSet",
  },
  [BUILD_CARBON]: { values: [0, 1], of: (v) => (v >= 0.5 ? 1 : 0), text: "apr.choice.buildCarbon" },
  [HEALTH_COUNT]: { values: [0, 1], of: (v) => (v >= 0.5 ? 1 : 0), text: "apr.choice.health" },
  [CROWDING_COUNT]: { values: [0, 1], of: (v) => (v >= 0.5 ? 1 : 0), text: "apr.choice.crowding" },
  [RELIABILITY_COUNT]: { values: [0, 1], of: (v) => (v >= 0.5 ? 1 : 0), text: "apr.choice.reliability" },
  [EQUITY_COUNT]: { values: [0, 1], of: (v) => (v >= 0.5 ? 1 : 0), text: "apr.choice.equity" },
  [TIME_METHOD]: { values: [1, 2], of: (v) => (v >= 1.5 ? 2 : 1), text: "apr.timeMethod" },
};

function SettingRow({
  k,
  mode,
  note,
  prefs,
  perIntl,
  perUsd,
  currency,
  editable,
  setValue,
}: {
  k: string;
  mode: string;
  note: string | null;
  prefs: Record<string, number> | undefined;
  perIntl: number;
  perUsd: number;
  currency: string | null;
  editable: boolean;
  setValue: (id: string, v: number | null) => void;
}) {
  const { t, language } = useI18n();
  const paramName = useParamLabel();
  const modeLabel = useModeLabel();
  const p = PARAMS[k]!;
  const label = paramName(k, p.label);
  const money = p.unit.startsWith("US$");
  const share = p.unit.startsWith("share");
  // European money is at purchasing power parity; carbon values are in US$ at the exchange rate.
  const k1 = money ? (p.unit.includes("PPP") ? perIntl : perUsd) : 1;
  const lib = libraryValue(k, mode).map((v) => v * k1) as Triple;
  const usedV = paramValue(k, mode, prefs)[1] * k1;
  const id = mode === "*" ? k : `${k}.${mode}`;
  const mine = prefs?.[id];
  const shown = mine === undefined ? undefined : Number((mine * k1).toPrecision(6));
  const f = (v: number) =>
    money
      ? new Intl.NumberFormat("en", {
          style: currency ? "currency" : undefined,
          currency: currency ?? undefined,
          maximumSignificantDigits: 3,
        }).format(v)
      : share
        ? // Two decimals where needed: a step of 0.25 % must not show as 0.3 %.
          `${Number((v * 100).toFixed(2))} %`
        : sig(v);
  const cur = currency ?? t("fare.localCurrency");
  const unit = money
    ? p.unit.includes("tonne")
      ? t("apr.perTonneUnit", { currency: cur })
      : p.unit.includes("bus-km")
        ? t("apr.perBusKmUnit", { currency: cur })
        : p.unit.includes("per trip")
          ? t("apr.perTripUnit", { currency: cur })
          : p.unit.includes("per litre")
            ? t("apr.perLitreUnit", { currency: cur })
            : p.unit.includes("per car-km")
              ? t("apr.perCarKmUnit", { currency: cur })
              : cur
    : paramUnit(language, p.unit);
  const modeName = mode === "*" ? "" : ` (${modeLabel(mode)})`;
  const choices = CHOICES[k];
  return (
    <tr id={mode === "*" ? settingAnchor(k) : undefined} className="border-b border-slate-100">
      <td className={td}>
        {label}
        {modeName}
        <span className="block text-xs text-slate-500">
          {unit}
          {POLICY.has(k) ? t("fare.yourChoice") : ""}
          {note ? ` · ${note}` : ""}
        </span>
      </td>
      <td className={num}>
        {choices
          ? t(`${choices.text}.${choices.of(lib[1])}` as MessageKey)
          : `${f(lib[0])} – ${f(lib[1])} – ${f(lib[2])}`}
      </td>
      <td className={num}>
        {choices ? (
          <select
            className="input w-56"
            aria-label={label}
            disabled={!editable}
            value={choices.of(usedV)}
            onChange={(e) => {
              const v = Number(e.target.value);
              setValue(id, v === libraryValue(k, mode)[1] ? null : v);
            }}
          >
            {choices.values.map((n) => (
              <option key={n} value={n}>
                {t(`${choices.text}.${n}` as MessageKey)}
              </option>
            ))}
          </select>
        ) : editable ? (
          <input
            key={`${id}:${shown ?? ""}:${k1}`}
            type="number"
            step="any"
            className="input w-28 text-right"
            aria-label={`${label}${modeName}`}
            defaultValue={shown ?? ""}
            placeholder={money ? sig(usedV) : sig(usedV)}
            onBlur={(e) => {
              const v = e.target.value.trim();
              const n = Number(v);
              if (v === "") {
                if (mine !== undefined) setValue(id, null);
              } else if (Number.isFinite(n) && n !== shown) setValue(id, n / k1);
            }}
          />
        ) : (
          f(usedV)
        )}
      </td>
    </tr>
  );
}

/** Purpose: a money value of the library with its unit: per car-km or bus-km at PPP, per tonne at the exchange rate. */
function moneyUnit(t: Translate, unit: string, v: number, perIntl: number, perUsd: number): string {
  if (unit.includes("tonne")) return t("apr.perTonne", { v: sig(v * perUsd) });
  if (unit.includes("bus-km")) return t("apr.perBusKm", { v: sig(v * perIntl) });
  return t("apr.perCarKm", { v: sig(v * perIntl) });
}

/**
 * Purpose: the note beside a setting that the country or another setting decides: the income transfer of a
 * European external cost (factor and result), whether a carbon value set or the construction carbon is used.
 * Null when the setting has no such note.
 */
function settingNote(
  t: Translate,
  k: string,
  prefs: Record<string, number> | undefined,
  country: CountryFacts,
  money: (v: number) => string,
): string | null {
  const ext = EXTERNAL.find((e) => k === `appraisal.external.${e}`);
  if (ext || k === BUS_AIR) {
    const own = typeof prefs?.[k] === "number";
    if (own) return t("apr.transferOwn");
    const f = transferFactor(ext ?? "air_pollution", central, { country, prefs });
    if (!country.gdpPpp || !country.gdpPppEu) return null;
    return t("apr.transferNote", { factor: f.toFixed(2), value: money(paramValue(k, "*", prefs)[1] * f) });
  }
  if (
    k.startsWith("appraisal.health.") &&
    k !== HEALTH_COUNT &&
    paramValue(HEALTH_COUNT, "*", prefs)[1] < 0.5
  )
    return t("apr.healthOff");
  if (k === HEALTH.vsl) {
    if (typeof prefs?.[k] === "number") return t("apr.transferOwn");
    if (!country.gdpPpp || !country.gdpPppEu) return null;
    const f = vslFactor(central, { country, prefs });
    return t("apr.transferNote", { factor: f.toFixed(2), value: money(paramValue(k, "*", prefs)[1] * f) });
  }
  if (
    k === HEALTH.mortality &&
    typeof prefs?.[k] !== "number" &&
    country.adultMortality &&
    country.adultMortalityUk
  )
    return t("apr.mortalityFactor", { factor: mortalityFactor({ country, prefs }).toFixed(2) });
  if (k === ROAD_DEATHS && country.roadDeaths && country.roadDeathsEu)
    return t("apr.roadDeathsFactor", { factor: deathsFactor(central, { country, prefs }).toFixed(2) });
  const set = carbonSetOf(paramValue(CARBON_SET, "*", prefs)[1]);
  const inSet = CARBON_SETS.find((c) => c.value === k || c.growth === k);
  if (inSet) return inSet.id === set.id ? t("apr.carbonApplies") : t("apr.carbonNotUsed");
  if (
    k.startsWith("appraisal.build_carbon.") &&
    k !== BUILD_CARBON &&
    paramValue(BUILD_CARBON, "*", prefs)[1] < 0.5
  )
    return t("apr.buildCarbonOff");
  return null;
}

const tonnes = (v: number) =>
  new Intl.NumberFormat("en", { maximumSignificantDigits: 3 }).format(Math.round(v));

/**
 * Purpose: the greenhouse gases behind the climate rows: tonnes CO2e saved by the car-km, emitted by the new
 * service and by construction over the period, the net a year at opening, and the carbon payback.
 */
function Carbon({ p }: { p: Present }) {
  const { t } = useI18n();
  const x = p.tonnes;
  if (!x.car && !x.service && !x.build) return null;
  return (
    <p className="mt-3 text-xs text-slate-600">
      {t("apr.carbon.tonnes", {
        net: tonnes(x.net),
        car: tonnes(x.car),
        service: tonnes(x.service),
        build: tonnes(x.build),
        year: tonnes(x.netYear),
      })}{" "}
      {x.build > 0 &&
        (x.payback === null
          ? t("apr.carbon.noPayback")
          : t("apr.carbon.payback", { years: x.payback.toFixed(1) }))}
    </p>
  );
}

/** The name of each result in the confidence table: the labels the results already use. */
const CONF_LABEL: Record<ConfidenceOf, MessageKey> = {
  enpv: "apr.tile.enpv",
  bcr: "apr.tile.bcr",
  user: "apr.item.user",
  external: "apr.item.external",
  health: "apr.item.health",
  crowding: "apr.item.crowding",
  reliability: "apr.item.reliability",
  carbon: "apr.item.carbon",
  gdp: "apr.item.gdp",
  fares: "apr.item.fares",
  costs: "apr.costs",
};

/**
 * Purpose: the confidence label of each headline result and benefit (#314): high, medium or low by the share
 * of its uncertainty that rests on unchecked values, with the unchecked inputs that weigh most on it.
 */
function ConfidenceTable({ c, demand }: { c: Record<ConfidenceOf, Confidence | null>; demand: boolean }) {
  const { t } = useI18n();
  const paramName = useParamLabel();
  const go = useContext(TablesGo);
  const label = (i: { name: string; label: string }) =>
    hasMessage(`apr.in.${i.name}`) ? t(`apr.in.${i.name}` as MessageKey) : paramName(i.name, i.label);
  // Each input links to where its values are (in the Tables tab only).
  const input = (i: { name: string; label: string }) => {
    if (!go) return label(i);
    const [section, anchor] = confidenceTarget(i.name, demand);
    return (
      <button
        type="button"
        className="text-blue-700 underline underline-offset-2 hover:text-blue-900"
        onClick={() => go(section, anchor)}
      >
        {label(i)}
      </button>
    );
  };
  const MARK = "\u0000";
  const rows = CONFIDENCE_OF.filter((k) => c[k]);
  if (!rows.length) return null;
  return (
    <section className={card} aria-labelledby="appraisal-confidence">
      <h3 id="appraisal-confidence" className="caps m-0">
        {t("apr.conf.title")}
      </h3>
      <p className="mt-1 mb-3 text-xs text-slate-500">{t("apr.conf.note")}</p>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[36rem] text-sm">
          <thead>
            <tr className="border-b border-slate-200">
              <th className={th}>{t("apr.conf.col.result")}</th>
              <th className={th}>{t("apr.conf.col.level")}</th>
              <th className={th}>{t("apr.conf.col.why")}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((k) => {
              const x = c[k]!;
              return (
                <tr key={k} className="border-b border-slate-100">
                  <td className={td}>{t(CONF_LABEL[k])}</td>
                  <td className={td}>
                    <span
                      className={
                        x.level === "high"
                          ? "font-medium text-emerald-800"
                          : x.level === "low"
                            ? "font-medium text-amber-800"
                            : "font-medium text-slate-800"
                      }
                    >
                      {t(`apr.conf.level.${x.level}` as MessageKey)}
                    </span>
                  </td>
                  <td className={td}>
                    {(() => {
                      const [before, after = ""] = t("apr.conf.why", {
                        share: `${Math.round(x.unchecked * 100)} %`,
                        inputs: MARK,
                      }).split(MARK);
                      return (
                        <>
                          {before}
                          {x.inputs.length
                            ? x.inputs.map((i, n) => (
                                <Fragment key={i.name}>
                                  {n ? ", " : null}
                                  {input(i)}
                                </Fragment>
                              ))
                            : "–"}
                          {after}
                        </>
                      );
                    })()}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** Anchor of a value's row in the appraisal settings (the confidence labels link to it). */
const settingAnchor = (k: string) => `apr-set-${k}`;

/**
 * Purpose: where the values of a confidence label's input are: a section of the Tables tab and, for an appraisal
 * value, its row in the settings.
 */
export function confidenceTarget(name: string, demand: boolean): [string, string | undefined] {
  if (name === "input.opex") return ["costs.operating", undefined];
  if (name.startsWith("input.") && name !== "input.gdp") return ["costs.construction", undefined];
  if (name === "ridership") return [demand ? "demand.results" : "benefits.settings", undefined];
  if (name === "input.gdp") return ["benefits.settings", undefined];
  return ["appraisal.settings", settingAnchor(name)];
}

/**
 * Purpose: relatable units next to the totals (#314): construction cost per km beside the cost library's range
 * for the same works, the cost per trip, the benefit per resident a year and the tonnes CO2e saved a year.
 */
function UnitsLine({ u, money }: { u: Relatable; money: (v: number) => string }) {
  const { t } = useI18n();
  const parts = [
    u.perKm &&
      t("apr.units.perKm", {
        value: money(u.perKm[1]),
        low: money(u.perKm[0]),
        high: money(u.perKm[2]),
        km: u.km.toFixed(1),
      }),
    u.costPerTrip !== null && t("apr.units.perTrip", { value: money(u.costPerTrip) }),
    u.benefitPerResident !== null && t("apr.units.perResident", { value: money(u.benefitPerResident) }),
    t("apr.units.tonnes", { value: sig(Math.round(u.tonnesYear)) }),
  ].filter(Boolean);
  return (
    <p className="mt-2 text-xs text-slate-600">
      <span className="font-medium text-slate-800">{t("apr.units.title")}:</span> {parts.join(" · ")}
    </p>
  );
}

/**
 * Purpose: affordability next to the benefit-cost ratio (#313): the monthly cost of a daily commute on the
 * lines' average single fare as a share of consumption per person in each fifth of the population.
 */
function AffordabilityLine({ a, money }: { a: Affordability; money: (v: number) => string }) {
  const { t } = useI18n();
  return (
    <p className="mt-2 text-xs text-slate-600">
      <span className="font-medium text-slate-800">{t("apr.afford.title")}:</span>{" "}
      {t("apr.afford.note", { trips: sig(a.trips), fare: money(a.fare), monthly: money(a.monthly) })}{" "}
      {a.share
        .map((v, i) =>
          t("apr.afford.fifth", {
            fifth: t(`apr.afford.q${i + 1}` as MessageKey),
            share: Number.isFinite(v) ? `${(v * 100).toFixed(1)} %` : "–",
          }),
        )
        .join(" · ")}
    </p>
  );
}

/**
 * Purpose: who gains (#306): the users' benefit by the income band of the zone where the trips start, with
 * each band's share of the people and of the benefit, TAG A4.2's grade, the share reaching the two lowest
 * bands, and, when the project shows them, the equity weights and the weighted ENPV beside the unweighted one.
 */
function WhoGainsTable({
  g,
  access,
  old,
  total,
  weights,
  elasticity,
  money,
}: {
  g: WhoGains | null;
  access: AccessBand[] | null;
  old: boolean;
  total: { enpv: number; user: number };
  weights: boolean;
  elasticity: number;
  money: (v: number) => string;
}) {
  const { t } = useI18n();
  const share = (v: number) => `${(v * 100).toFixed(0)} %`;
  const notes = old
    ? [t("apr.gains.noZones")]
    : !g
      ? []
      : [
          t("apr.gains.note"),
          g.method === "none"
            ? t("apr.gains.none")
            : t(g.method === "national" ? "apr.gains.national" : "apr.gains.area"),
        ];
  const banded = g && g.method !== "none";
  return (
    <section className={card} aria-labelledby="appraisal-gains">
      <h3 id="appraisal-gains" className="caps m-0">
        {t("apr.gains.title")}
      </h3>
      {notes.map((n) => (
        <p key={n} className="mt-1 text-xs text-slate-500">
          {n}
        </p>
      ))}
      {banded && g.lowestTwo !== null && (
        <p className="mt-2 text-sm text-slate-800">
          {t("apr.gains.lowestTwo", {
            share: share(g.lowestTwo),
            people: share(g.bands[0]!.peopleShare + g.bands[1]!.peopleShare),
          })}
        </p>
      )}
      {banded && (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[40rem] text-sm">
            <thead>
              <tr className="border-b border-slate-200">
                <th className={th}>{t("apr.gains.col.band")}</th>
                <th className={`${th} text-right`}>{t("apr.gains.col.income")}</th>
                <th className={`${th} text-right`}>{t("apr.gains.col.people")}</th>
                <th className={`${th} text-right`}>{t("apr.gains.col.benefit")}</th>
                <th className={`${th} text-right`}>{t("apr.gains.col.benefitShare")}</th>
                <th className={`${th} text-right`}>{t("apr.gains.col.score")}</th>
                <th className={th}>{t("apr.gains.col.grade")}</th>
                {weights && <th className={`${th} text-right`}>{t("apr.gains.col.weight")}</th>}
              </tr>
            </thead>
            <tbody>
              {g.bands.map((b) => (
                <tr key={b.band} className="border-b border-slate-100">
                  <td className={td}>{t(`apr.gains.band.${b.band}` as MessageKey)}</td>
                  <td className={num}>{b.ratio === null ? "–" : `× ${b.ratio.toFixed(2)}`}</td>
                  <td className={num}>{share(b.peopleShare)}</td>
                  <td className={num}>{money(b.benefit)}</td>
                  <td className={num}>{share(b.benefitShare)}</td>
                  <td className={num}>{Number.isFinite(b.score) ? b.score.toFixed(2) : "–"}</td>
                  <td className={td}>{t(`apr.gains.grade.${b.grade}` as MessageKey)}</td>
                  {weights && <td className={num}>{b.ratio === null ? "–" : b.weight.toFixed(2)}</td>}
                </tr>
              ))}
              {(g.unknown.people > 0 || Math.abs(g.unknown.benefit) > 0) && (
                <tr className="border-b border-slate-100 text-slate-500">
                  <td className={td}>{t("apr.gains.unknown")}</td>
                  <td className={num}>–</td>
                  <td className={num}>{share(g.unknown.peopleShare)}</td>
                  <td className={num}>{money(g.unknown.benefit)}</td>
                  <td className={num}>{share(g.unknown.benefitShare)}</td>
                  <td className={num}>–</td>
                  <td className={td}>–</td>
                  {weights && <td className={num}>1.00</td>}
                </tr>
              )}
            </tbody>
          </table>
          <p className="mt-2 text-xs text-slate-500">{t("apr.gains.gradeNote")}</p>
        </div>
      )}
      {banded && <AccessByBand rows={access} />}
      {weights && g && (
        <p className="mt-2 text-sm text-slate-800">
          {t("apr.gains.weighted", {
            e: elasticity.toFixed(2),
            weighted: money(total.enpv + total.user * (g.weightFactor - 1)),
            enpv: money(total.enpv),
            factor: g.weightFactor.toFixed(2),
          })}
        </p>
      )}
    </section>
  );
}

/**
 * Purpose: access to jobs, schools and hospitals within 45 minutes by income band, from the GIS tab's access
 * to opportunities (#287): each band's residents' average reach before and after the scenario, and the
 * residents who reach more jobs. Without a result, a line says where to run it.
 */
function AccessByBand({ rows }: { rows: AccessBand[] | null }) {
  const { t } = useI18n();
  const n = (v: number) => sig(Math.round(v));
  if (!rows)
    return (
      <p className="mt-3 text-xs text-slate-500">{t("apr.gains.access.none", { tool: t("acc.title") })}</p>
    );
  return (
    <div className="mt-4 overflow-x-auto">
      <p className="text-sm font-medium text-slate-800">{t("apr.gains.access.title")}</p>
      <p className="mt-1 text-xs text-slate-500">{t("apr.gains.access.note")}</p>
      <table className="mt-2 w-full min-w-[40rem] text-sm">
        <thead>
          <tr className="border-b border-slate-200">
            <th className={th}>{t("apr.gains.col.band")}</th>
            {ACCESS_BY_BAND.map((k) => (
              <th key={k} className={`${th} text-right`}>
                {t(`apr.gains.access.${k}` as MessageKey)}
              </th>
            ))}
            <th className={`${th} text-right`}>{t("apr.gains.access.gaining")}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.band} className={`border-b border-slate-100${r.band ? "" : " text-slate-500"}`}>
              <td className={td}>
                {t(r.band ? (`apr.gains.band.${r.band}` as MessageKey) : "apr.gains.unknown")}
              </td>
              {ACCESS_BY_BAND.map((k) => (
                <td key={k} className={num}>
                  {r.people > 0 ? `${n(r.before[k])} → ${n(r.after[k])}` : "–"}
                </td>
              ))}
              <td className={num}>{r.people > 0 ? n(r.gainingJobs) : "–"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const PREV_ORDER: readonly PrevMode[] = [
  "car",
  "minibus",
  "motorcycle",
  "three_wheeler",
  "bus",
  "walk",
  "new",
];

/**
 * Purpose: what riders used before (#313, #335): per previous mode its share, trips, the vehicle-km and
 * greenhouse gases saved and the fares no longer paid, a weekday, medium case.
 */
function PreviousModes({
  rows,
  shares,
  region,
  money,
}: {
  rows: NonNullable<ReturnType<typeof previousModes>>;
  shares: Record<PrevMode, number>;
  region: string;
  money: (v: number) => string;
}) {
  const { t } = useI18n();
  const n = (v: number | null) => (v === null ? "–" : sig(Math.round(v)));
  const byMode = new Map(rows.map((r) => [r.mode, r]));
  return (
    <section className={card} aria-labelledby="appraisal-previous">
      <h3 id="appraisal-previous" className="caps m-0">
        {t("apr.prev.title")}
      </h3>
      <p className="mt-1 mb-3 text-xs text-slate-500">
        {t("apr.prev.note", { region: t(`apr.region.${region}` as MessageKey) })}
      </p>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[36rem] text-sm">
          <thead>
            <tr className="border-b border-slate-200">
              <th className={th}>{t("apr.prev.col.mode")}</th>
              <th className={`${th} text-right`}>{t("apr.prev.col.share")}</th>
              <th className={`${th} text-right`}>{t("apr.prev.col.trips")}</th>
              <th className={`${th} text-right`}>{t("apr.prev.col.vkm")}</th>
              <th className={`${th} text-right`}>{t("apr.prev.col.co2e")}</th>
              <th className={`${th} text-right`}>{t("apr.prev.col.fares")}</th>
            </tr>
          </thead>
          <tbody>
            {PREV_ORDER.map((m) => {
              const r = byMode.get(m)!;
              return (
                <tr key={m} className="border-b border-slate-100">
                  <td className={td}>{t(`apr.prev.mode.${m}` as MessageKey)}</td>
                  <td className={num}>{`${(shares[m] * 100).toFixed(0)} %`}</td>
                  <td className={num}>{n(r.trips)}</td>
                  <td className={num}>{n(r.vehicleKm)}</td>
                  <td className={num}>{n(r.co2eKg)}</td>
                  <td className={num}>{r.fares === null ? "–" : money(r.fares)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
