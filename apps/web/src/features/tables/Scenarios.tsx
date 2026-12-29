import { useEffect, useMemo, useState } from "react";
import { inputKey } from "../../projects/inputKey";
import { type ResultsApi, useLiveResult } from "../../projects/results";
import { card, fmtMoney, fmtQty, num, td, th } from "../costs/CostTables";
import type { Network, RailEngineLoader } from "../railways/types";
import type { StreetLinesDoc } from "../street-lines/saved";
import type { PreferencesDoc } from "../../workspace/preferences";
import { convertTo, type ProjectCurrency } from "../costs/currency";
import { buildRailway } from "./railBuild";
import { type Translate, useI18n } from "../../i18n/i18n";
import type { MessageKey } from "../../i18n/messages";
import { type Figures, figures, type Scenario, type ScenariosDoc, withoutScenario } from "./scenarioModel";
import { DEFAULT_ID, scenarioView } from "../scenarios/model";
import { useScenariosState } from "../scenarios/useScenarios";
import { engineErrorText } from "../../i18n/engine";
import { ConsoleLine } from "../../shell/messageConsole";
import { runTime } from "../../projects/CalcProgress";
import type { ScenarioRun } from "./scenarioRuns";

interface Props {
  railway: Network | null;
  streetLines: StreetLinesDoc | null;
  preferences: PreferencesDoc | null;
  doc: ScenariosDoc | null;
  /** Saves the copies saved before scenarios (deleting one); absent when the planner may only view the project. */
  onChange?: (doc: ScenariosDoc) => void;
  /** The project's currency (Project preferences); null keeps US dollars. */
  currency?: ProjectCurrency | null;
  /** Tests inject this. */
  loadRail?: RailEngineLoader;
  /** The project's saved results: the figures of the saved scenarios. */
  results?: ResultsApi | null;
  /** The planner may replace the saved results (Owners and Editors). */
  canSave?: boolean;
  /**
   * Nothing was worked out from the railway yet: no scenario is built until the planner's Calculate (each one is
   * a railway build; on the Syria network they ran on their own when Tables opened, retest 14 Dec 2026).
   */
  notCalculated?: boolean;
  /** The full simulation each scenario reads, by scenario id (`useScenarioRuns`); absent: not shown. */
  runs?: Readonly<Record<string, ScenarioRun>> | null;
  /** Shows a scenario in Sim Lab to Run it; absent for people who may not run. */
  onRun?: ((scenario: string) => void) | undefined;
}

const int = (v: number) => new Intl.NumberFormat("en").format(Math.round(v));
const km = (v: number, _m: unknown, t: Translate) => t("tbl.u.km", { v: fmtQty(v) });
const money = (v: number, m: (v: number) => string) => m(v);

/** Rows of the comparison: label, value and format (money rows get the project's money format). */
const ROWS: {
  label: MessageKey;
  key: keyof Figures;
  fmt: (v: number, money: (v: number) => string, t: Translate) => string;
}[] = [
  { label: "tbl.lines", key: "lines", fmt: int },
  { label: "scn.row.railKm", key: "railKm", fmt: km },
  { label: "scn.row.trackKm", key: "trackKm", fmt: km },
  { label: "scn.row.streetKm", key: "streetKm", fmt: km },
  { label: "scn.row.stations", key: "stations", fmt: int },
  { label: "scn.row.stops", key: "stops", fmt: int },
  { label: "tbl.inTunnel", key: "tunnelKm", fmt: km },
  { label: "tbl.onBridges", key: "bridgeKm", fmt: km },
  { label: "tbl.fleetSpares", key: "fleet", fmt: int },
  { label: "scn.row.inService", key: "inService", fmt: int },
  { label: "tbl.vehicleKmYear", key: "kmPerYear", fmt: int },
  { label: "scn.row.capacity", key: "capacityPerHour", fmt: int },
  { label: "scn.row.construction", key: "construction", fmt: money },
  { label: "scn.row.operating", key: "operating", fmt: money },
];

/** Purpose: a scenario's difference from the current design, as "+12 %" or "new" (in the language). */
function change(v: number, base: number, t: Translate): string | null {
  if (Math.abs(v - base) < 1e-9) return null;
  if (base === 0) return t("scn.new");
  const p = ((v - base) / Math.abs(base)) * 100;
  return `${p > 0 ? "+" : "−"}${fmtQty(Math.abs(p))} %`;
}

/**
 * Purpose: figures of a design: its railway built by the engine (when it has track), then the comparison
 * figures. Side effects: loads the rail engine.
 */
async function measure(
  railway: Network | null,
  streetLines: StreetLinesDoc | null,
  prefs: Record<string, number> | undefined,
  loadRail?: RailEngineLoader,
): Promise<Figures> {
  const rail = railway?.tracks.length ? await buildRailway(railway, loadRail) : null;
  return figures(railway, rail, streetLines, prefs);
}

/** One column of the comparison: a scenario of the project, or a copy of the design saved before scenarios. */
interface Column {
  id: string;
  name: string;
  /** A copy saved before scenarios: when, and it can be deleted. */
  copy?: Scenario;
}

/**
 * The scenario comparison of the Tables tab: the project's scenarios side by side, each worked out from the
 * objects that belong to it, against the scenario the map shows; then any copies of the design saved before
 * scenarios, which can be deleted. Scenarios are made and managed in Project preferences → Scenarios.
 * Side effects: builds every railway with the rail engine; deletes old copies through `onChange`.
 */
export function Scenarios({
  railway,
  streetLines,
  preferences,
  doc,
  onChange,
  currency = null,
  loadRail,
  results = null,
  canSave = false,
  notCalculated = false,
  runs = null,
  onRun,
}: Props) {
  const { t, language } = useI18n();
  const state = useScenariosState();
  const prefs = preferences?.values;
  // US dollars of the library's price base, in the project's currency at the exchange rate.
  const conv = convertTo(currency, "USD", 1);
  const fmtCost = (v: number) => fmtMoney(v * conv.rate, conv.currency);
  const copies = doc?.scenarios ?? [];
  const [figs, setFigs] = useState<Record<string, Figures>>({});
  const [error, setError] = useState<string | null>(null);

  // The whole drawings, every scenario's objects (the props hold the scenario shown only).
  const fullRailway = (state?.fullDoc("railway") as Network | null | undefined) ?? railway;
  const fullStreet = (state?.fullDoc("street-lines") as StreetLinesDoc | null | undefined) ?? streetLines;
  const list = state?.list ?? [];
  const shown = state?.shown ?? null;
  const base = state?.base ?? DEFAULT_ID;
  const designKey = JSON.stringify([fullRailway, fullStreet, prefs, list.map((s) => s.id), base]);
  useEffect(() => {
    if (notCalculated) {
      setFigs({});
      return;
    }
    let live = true;
    setError(null);
    void (async () => {
      const out: Record<string, Figures> = {};
      try {
        if (!list.length) out[""] = await measure(railway, streetLines, prefs, loadRail);
        for (const s of list) {
          if (!live) return;
          out[s.id] = await measure(
            scenarioView("railway", fullRailway, s.id, base) as Network | null,
            scenarioView("street-lines", fullStreet, s.id, base) as StreetLinesDoc | null,
            prefs,
            loadRail,
          );
        }
        if (live) setFigs(out);
      } catch (e) {
        if (live) setError(engineErrorText(e));
      }
    })();
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `designKey` stands for the drawings, the scenarios and the preferences
  }, [designKey, loadRail, notCalculated]);

  // The figures of the copies saved before scenarios (every railway built by the engine) are saved with the
  // project and worked out again when the copies or the preferences change.
  const savedKey = JSON.stringify([copies.map((s) => s.id), prefs]);
  const savedInputs = useMemo(
    () => (copies.length ? inputKey({ scenarios: copies, prefs: prefs ?? null }) : null),
    // The copy ids and the preferences stand for the copies: a copy is never edited, only deleted.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the copy ids and the preferences stand for the copies
    [savedKey],
  );
  const measured = useLiveResult<Record<string, Figures>>(
    results,
    "scenario-measures",
    notCalculated ? null : savedInputs,
    canSave,
    async () => {
      const out: Record<string, Figures> = {};
      for (const s of copies) out[s.id] = await measure(s.railway, s.streetLines, prefs, loadRail);
      return out;
    },
  );
  const saved = measured.value ?? {};
  const shownError = error ?? measured.error;

  const remove = (s: Scenario) => {
    if (!onChange) return;
    if (!window.confirm(t("scn.confirmDelete", { name: s.name }))) return;
    onChange(withoutScenario(doc, s.id));
  };

  const columns: Column[] = [
    ...(list.length ? list.map((s) => ({ id: s.id, name: s.name })) : [{ id: "", name: t("scn.current") }]),
    ...copies.map((c) => ({ id: `copy:${c.id}`, name: c.name, copy: c })),
  ];
  const valueOf = (c: Column) => (c.copy ? saved[c.copy.id] : figs[c.id]);
  const reference = figs[shown ?? ""] ?? figs[""] ?? null;
  const referenceName = list.find((s) => s.id === shown)?.name ?? t("scn.current");
  // A scenario without a run, or whose run is out of date, gets a way to Run it.
  const needsRun = (r: ScenarioRun | undefined) => r?.state === "missing" || r?.state === "out_of_date";
  const runButtons = !!onRun && columns.some((c) => !c.copy && needsRun(runs?.[c.id]));

  return (
    <section aria-labelledby="compare-title" className="mt-10">
      <h2 id="compare-title" className="text-xl font-semibold tracking-tight">
        {t("scn.title")}
      </h2>
      <p className="mt-1 max-w-3xl text-slate-600">{t("scn2.compareIntro")}</p>
      <ConsoleLine
        kind="error"
        source={t("tab.tables")}
        text={shownError ? t("scn.error", { error: shownError }) : null}
      />
      <section className={card} aria-label={t("scn.aria")}>
        <div className="overflow-x-auto">
          <table className="w-full text-sm" style={{ minWidth: `${16 + 9 * columns.length}rem` }}>
            <thead>
              <tr className="border-b border-slate-200 align-bottom">
                <th className={th}>{t("scn.figure")}</th>
                {columns.map((c) => (
                  <th key={c.id} className={`${th} text-right`}>
                    <span className="block text-slate-900">{c.name}</span>
                    {c.id === shown && (
                      <span className="block text-xs font-normal text-slate-500">{t("scn2.shownTag")}</span>
                    )}
                    {c.copy && (
                      <span className="block text-xs font-normal text-slate-500">
                        {t("scn.saved", {
                          date: new Date(c.copy.savedAt).toLocaleDateString(language, {
                            dateStyle: "medium",
                            numberingSystem: "latn",
                          }),
                        })}
                      </span>
                    )}
                    {c.copy && onChange && (
                      <button
                        type="button"
                        className="mt-1 text-xs font-normal text-red-700 hover:underline"
                        aria-label={t("scn.deleteName", { name: c.name })}
                        onClick={() => remove(c.copy!)}
                      >
                        {t("scn.delete")}
                      </button>
                    )}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {runs && (
                // The full simulation each scenario reads: a row of its own, as the figures below are measured
                // from the drawings, not from the run.
                <tr className="border-b border-slate-100 align-top" data-scenario-runs="">
                  <th scope="row" className={`${td} text-left font-normal`}>
                    {t("scn2.runRow")}
                  </th>
                  {columns.map((c) => {
                    const r = c.copy ? undefined : runs[c.id];
                    return (
                      <td key={c.id} className={`${td} text-right text-xs`}>
                        {r ? <RunOfScenario run={r} /> : "–"}
                        {r && onRun && needsRun(r) && (
                          <button
                            type="button"
                            className="btn mt-1 min-h-9 text-xs"
                            aria-label={t("scn2.runName", { name: c.name })}
                            data-scenario-run={c.id}
                            onClick={() => onRun(c.id)}
                          >
                            {t("scn2.run")}
                          </button>
                        )}
                      </td>
                    );
                  })}
                </tr>
              )}
              {ROWS.map((row) => (
                <tr key={row.key} className="border-b border-slate-100">
                  <th scope="row" className={`${td} text-left font-normal`}>
                    {t(row.label)}
                  </th>
                  {columns.map((c) => {
                    const f = valueOf(c);
                    const d =
                      f && reference && c.id !== shown ? change(f[row.key], reference[row.key], t) : null;
                    return (
                      <td key={c.id} className={`${num} ${c.id === shown ? "font-medium" : ""}`}>
                        {f ? row.fmt(f[row.key], fmtCost, t) : notCalculated ? "–" : "…"}
                        {d && (
                          <span className="block text-xs text-slate-500">
                            {t("scn2.vsShown", { change: d, name: referenceName })}
                          </span>
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {runButtons && <p className="mt-3 text-xs text-slate-500">{t("scn2.runNote")}</p>}
        <p className="mt-3 text-xs text-slate-500">
          {conv.currency === "USD"
            ? t("scn.note.usd")
            : t("scn.note.converted", {
                currency: conv.currency ?? "",
                rate: String(Number(conv.rate.toPrecision(4))),
              })}
        </p>
      </section>
    </section>
  );
}

/**
 * Purpose: the full simulation a scenario reads: "Last run: 25 Dec, 08:00", or "Chosen run: …" for an older run
 * chosen in Sim Lab, marked when the project changed since it ran; that the scenario has no run yet; nothing
 * while its runs are being read.
 */
function RunOfScenario({ run }: { run: ScenarioRun }) {
  const { t } = useI18n();
  if (run.state === "reading") return null;
  if (run.state === "missing")
    return (
      <span className="block text-amber-800" data-run-state="missing">
        {t("scn2.noRun")}
      </span>
    );
  return (
    <span className="block text-slate-600" data-run-state={run.state}>
      {t(run.chosen ? "scn2.runOlder" : "scn2.runOf", { when: runTime(run.finishedAt) })}
      {run.state === "out_of_date" && <span className="block text-amber-800">{t("scn2.runStale")}</span>}
    </span>
  );
}
