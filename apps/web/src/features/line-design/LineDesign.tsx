import { useEffect, useMemo, useRef, useState } from "react";
import { useLiveChange } from "../../collab/live";
import { ConsoleBusy } from "../../shell/JobProgress";
import { useI18n } from "../../i18n/i18n";
import type { MessageKey } from "../../i18n/messages";
import { ConsoleLine } from "../../shell/messageConsole";
import { engineErrorText } from "../../i18n/engine";
import { fmtMoney, num, td, th } from "../costs/CostTables";
import type { DemandRun, DemandRunsApi } from "../demand/api";
import { MODE_ORDER, MODES } from "../street-lines/modes";
import type { Mode } from "../street-lines/types";
import {
  DEFAULT_HEADWAYS_MIN,
  type DesignMetrics,
  type DesignOption,
  isOpen,
  type LineDesignApi,
  type LineDesignParams,
  type LineDesignRun,
  type LineDesignRunDetail,
  parseHeadways,
  type Weights,
} from "./api";

/** How often a run under way is asked for while the live connection pings each change, ms. */
const LIVE_POLL_MS = 30_000;

const card = "mt-4 rounded-2xl border border-slate-200 bg-white p-4 md:p-6";
const input = "mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm";
const label = "block text-sm font-medium text-slate-700";

/** What the worker says it is doing, by step (worker `linedesign/design.py`). */
const STEP_LABEL: Record<string, MessageKey> = {
  "demand run": "ld.step.demand",
  streets: "ld.step.streets",
  candidates: "ld.step.candidates",
  walks: "ld.step.walks",
  reference: "ld.step.reference",
};

const WEIGHT_KEYS: { id: keyof Weights; label: MessageKey }[] = [
  { id: "time", label: "ld.w.time" },
  { id: "transfers", label: "ld.w.transfers" },
  { id: "coverage", label: "ld.w.coverage" },
  { id: "cost", label: "ld.w.cost" },
];

/** What the planner types in the form, as text so a field may be empty while it is being typed. */
interface Form {
  demandRunId: string;
  mode: Mode;
  keepExisting: boolean;
  fleet: string;
  cost: string;
  headways: string;
  maxLines: string;
  options: string;
  weights: Record<keyof Weights, string>;
}

const FORM: Omit<Form, "demandRunId"> = {
  mode: "bus",
  keepExisting: true,
  fleet: "20",
  cost: "",
  headways: DEFAULT_HEADWAYS_MIN.join(", "),
  maxLines: "12",
  options: "5",
  weights: { time: "1", transfers: "1", coverage: "1", cost: "1" },
};

type Check = { params: LineDesignParams; problem: null } | { params: null; problem: MessageKey };

/** Purpose: the parameters the form asks for, or the first thing in it that cannot be used. */
export function formParams(f: Form): Check {
  const n = (s: string) => (s.trim() === "" ? null : Number(s));
  const fleet = n(f.fleet);
  const cost = n(f.cost);
  if ((fleet === null && cost === null) || Number.isNaN(fleet) || Number.isNaN(cost))
    return { params: null, problem: "ld.limitNeeded" };
  if ((fleet !== null && (!Number.isInteger(fleet) || fleet < 1)) || (cost !== null && cost < 1))
    return { params: null, problem: "ld.limitNeeded" };
  const headwaysMin = parseHeadways(f.headways);
  if (!headwaysMin) return { params: null, problem: "ld.headwaysBad" };
  const weights = Object.fromEntries(
    WEIGHT_KEYS.map(({ id }) => [id, Math.max(0, Math.min(100, Number(f.weights[id]) || 0))]),
  ) as Weights;
  if (weights.time + weights.transfers + weights.coverage + weights.cost <= 0)
    return { params: null, problem: "ld.weightsZero" };
  const clamp = (s: string, lo: number, hi: number, d: number) => {
    const v = Math.round(Number(s));
    return Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d;
  };
  return {
    problem: null,
    params: {
      demandRunId: f.demandRunId,
      mode: f.mode,
      keepExisting: f.keepExisting,
      fleetLimit: fleet,
      costLimit: cost,
      headwaysMin,
      weights,
      options: clamp(f.options, 1, 10, 5),
      maxLines: clamp(f.maxLines, 1, 40, 12),
    },
  };
}

function fmt(v: number | null | undefined, digits = 0): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "–";
  return new Intl.NumberFormat("en", { maximumFractionDigits: digits }).format(v);
}

/**
 * The Design lines section of the Tables tab's Demand group (ADR-0049): street lines and headways designed on
 * the background worker from a finished demand run, within a fleet or operating cost limit, scored with the
 * planner's weights; the best options are listed and saved as Tables tab scenarios.
 * Inputs: the demand runs and line designs of the project, whether the person may start runs, the project's
 * currency, and what to do once scenarios are saved (load the new scenarios drawing).
 * Side effects: starts, follows, stops and deletes line designs; saves scenarios through the API.
 */
export function LineDesign({
  demandRuns,
  designs,
  canRun,
  currency,
  onScenariosSaved,
  pollMs = 3000,
}: {
  demandRuns: DemandRunsApi | null;
  designs: LineDesignApi | null;
  canRun: boolean;
  currency: string | null;
  onScenariosSaved?: (version: number) => void;
  pollMs?: number;
}) {
  const { t } = useI18n();
  const source = t("tab.tables");
  const [finished, setFinished] = useState<DemandRun[]>([]);
  const [form, setForm] = useState<Form>({ ...FORM, demandRunId: "" });
  const [saved, setSaved] = useState<LineDesignRun[]>([]);
  const [viewing, setViewing] = useState<LineDesignRunDetail | null>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState<number | null>(null);
  const [savedNote, setSavedNote] = useState<string | null>(null);

  useEffect(() => {
    if (!demandRuns) return;
    let live = true;
    void demandRuns.list().then(
      (l) => {
        if (!live) return;
        // A quick run's trips are between its gathered zones, so lines are designed from full runs only.
        const done = l.filter((r) => r.status === "done" && !r.network.quick);
        setFinished(done);
        setForm((f) => (f.demandRunId || !done[0] ? f : { ...f, demandRunId: done[0].id }));
      },
      (e: unknown) => live && setError(engineErrorText(e)),
    );
    return () => {
      live = false;
    };
  }, [demandRuns]);

  useEffect(() => {
    if (!designs) return;
    let live = true;
    void designs.list().then(
      (l) => {
        if (!live) return;
        setSaved(l);
        const last = l.find((r) => r.status === "done") ?? l[0];
        if (last)
          void designs.get(last.id).then(
            (r) => live && setViewing((v) => v ?? r),
            () => undefined,
          );
      },
      (e: unknown) => live && setError(engineErrorText(e)),
    );
    return () => {
      live = false;
    };
  }, [designs]);

  const viewingId = viewing?.id ?? null;
  // Runs change on the server (simulation.run): the live connection pings each change.
  const change = useLiveChange("runs");
  const seenPings = useRef(change.pings);
  const viewingOpen = viewing !== null && isOpen(viewing);
  useEffect(() => {
    if (!designs || !viewingId || !viewingOpen) return;
    let live = true;
    const read = () => {
      void designs.get(viewingId).then(
        (r) => live && setViewing((v) => (v?.id === r.id ? r : v)),
        () => undefined,
      );
      void designs.list().then(
        (l) => live && setSaved(l),
        () => undefined,
      );
    };
    // A ping of the live connection reads at once; while it is up the timer is only a slow fallback.
    if (seenPings.current !== change.pings) {
      seenPings.current = change.pings;
      read();
    }
    const timer = setInterval(read, change.up ? LIVE_POLL_MS : pollMs);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [designs, viewingId, viewingOpen, pollMs, change.pings, change.up]);

  const check = useMemo(() => formParams(form), [form]);

  const start = async () => {
    if (!designs || !check.params || !form.demandRunId) return;
    setSending(true);
    setError(null);
    setSavedNote(null);
    try {
      const r = await designs.start(check.params);
      setViewing(r);
      setSaved(await designs.list());
    } catch (e) {
      setError(engineErrorText(e));
    } finally {
      setSending(false);
    }
  };
  const view = (id: string) => {
    if (!designs) return;
    setSavedNote(null);
    void designs.get(id).then(setViewing, (e: unknown) => setError(engineErrorText(e)));
  };
  const cancel = async () => {
    if (!designs || !viewing) return;
    try {
      setViewing(await designs.cancel(viewing.id));
    } catch (e) {
      setError(engineErrorText(e));
    }
  };
  const remove = async (id: string) => {
    if (!designs) return;
    try {
      await designs.remove(id);
      setSaved((l) => l.filter((r) => r.id !== id));
      setViewing((v) => (v?.id === id ? null : v));
    } catch (e) {
      setError(engineErrorText(e));
    }
  };
  const save = async (rank: number) => {
    if (!designs || !viewing) return;
    setSaving(rank);
    setError(null);
    setSavedNote(null);
    try {
      const name = t("ld.scenarioName", {
        date: new Date(viewing.createdAt).toLocaleDateString("en"),
        n: rank,
      });
      const r = await designs.save(viewing.id, [rank], [name]);
      const s = r.scenarios[0];
      if (s)
        setSavedNote(
          [t("ld.savedAs", { name: s.name }), s.unrouted > 0 ? t("ld.unrouted", { n: s.unrouted }) : ""].join(
            " ",
          ),
        );
      onScenariosSaved?.(r.version);
    } catch (e) {
      setError(engineErrorText(e));
    } finally {
      setSaving(null);
    }
  };

  const set = (patch: Partial<Form>) => setForm((f) => ({ ...f, ...patch }));
  const result = viewing?.result ?? null;
  const cur = result?.currency || currency;

  return (
    <section aria-labelledby="line-design-title" className="mt-10">
      <h2 id="line-design-title" className="text-xl font-semibold tracking-tight">
        {t("ld.title")}
      </h2>
      <p className="mt-1 max-w-3xl text-slate-600">{t("ld.intro")}</p>
      <div className={card}>
        {finished.length === 0 ? (
          <p className="text-sm text-slate-600">{t("ld.needDemand")}</p>
        ) : (
          <form
            className="grid gap-4 md:grid-cols-2"
            onSubmit={(e) => {
              e.preventDefault();
              void start();
            }}
          >
            <label className={label}>
              {t("ld.demandRun")}
              <select
                className={input}
                value={form.demandRunId}
                onChange={(e) => set({ demandRunId: e.target.value })}
              >
                {finished.map((r) => (
                  <option key={r.id} value={r.id}>
                    {t("ld.runOption", {
                      date: new Date(r.finishedAt ?? r.createdAt).toLocaleString("en"),
                      zones: fmt(r.network.zones),
                    })}
                  </option>
                ))}
              </select>
            </label>
            <label className={label}>
              {t("ld.mode")}
              <select
                className={input}
                value={form.mode}
                onChange={(e) => set({ mode: e.target.value as Mode })}
              >
                {MODE_ORDER.map((m) => (
                  <option key={m} value={m}>
                    {t(MODES[m].label)}
                  </option>
                ))}
              </select>
            </label>
            <fieldset className="md:col-span-2">
              <legend className={label}>{t("ld.existing")}</legend>
              <div className="mt-1 flex flex-wrap gap-4 text-sm">
                <label className="flex items-center gap-2">
                  <input
                    type="radio"
                    name="ld-existing"
                    checked={form.keepExisting}
                    onChange={() => set({ keepExisting: true })}
                  />
                  {t("ld.keep")}
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="radio"
                    name="ld-existing"
                    checked={!form.keepExisting}
                    onChange={() => set({ keepExisting: false })}
                  />
                  {t("ld.scratch")}
                </label>
              </div>
            </fieldset>
            <label className={label}>
              {t("ld.fleet")}
              <input
                className={input}
                type="number"
                min={1}
                step={1}
                inputMode="numeric"
                placeholder={t("ld.noLimit")}
                value={form.fleet}
                onChange={(e) => set({ fleet: e.target.value })}
              />
            </label>
            <label className={label}>
              {t("ld.cost", { currency: cur ?? "LCU" })}
              <input
                className={input}
                type="number"
                min={1}
                inputMode="decimal"
                placeholder={t("ld.noLimit")}
                value={form.cost}
                onChange={(e) => set({ cost: e.target.value })}
              />
            </label>
            <label className={label}>
              {t("ld.headways")}
              <input
                className={input}
                value={form.headways}
                onChange={(e) => set({ headways: e.target.value })}
              />
              <span className="mt-1 block font-normal text-slate-500">{t("ld.headwaysHint")}</span>
            </label>
            <div className="grid grid-cols-2 gap-4">
              <label className={label}>
                {t("ld.maxLines")}
                <input
                  className={input}
                  type="number"
                  min={1}
                  max={40}
                  value={form.maxLines}
                  onChange={(e) => set({ maxLines: e.target.value })}
                />
              </label>
              <label className={label}>
                {t("ld.options")}
                <input
                  className={input}
                  type="number"
                  min={1}
                  max={10}
                  value={form.options}
                  onChange={(e) => set({ options: e.target.value })}
                />
              </label>
            </div>
            <fieldset className="md:col-span-2">
              <legend className={label}>{t("ld.weights")}</legend>
              <p className="mt-1 text-sm text-slate-500">{t("ld.weightsHint")}</p>
              <div className="mt-2 grid grid-cols-2 gap-4 md:grid-cols-4">
                {WEIGHT_KEYS.map((w) => (
                  <label key={w.id} className={label}>
                    {t(w.label)}
                    <input
                      className={input}
                      type="number"
                      min={0}
                      max={100}
                      step={0.5}
                      value={form.weights[w.id]}
                      onChange={(e) => set({ weights: { ...form.weights, [w.id]: e.target.value } })}
                    />
                  </label>
                ))}
              </div>
            </fieldset>
            <div className="flex flex-wrap items-center gap-2 md:col-span-2">
              {canRun && designs && (
                <button
                  type="submit"
                  className="btn btn-pri min-h-10"
                  disabled={sending || !check.params || !form.demandRunId}
                >
                  {sending ? t("ld.starting") : t("ld.start")}
                </button>
              )}
              {viewing && viewingOpen && canRun && (
                <button type="button" className="btn min-h-10" onClick={() => void cancel()}>
                  {t("dem.stop")}
                </button>
              )}
              {check.problem && <span className="text-sm text-amber-800">{t(check.problem)}</span>}
            </div>
          </form>
        )}
        <ConsoleLine kind="error" source={source} text={error} />
        {viewing && <StatusLine run={viewing} />}
        {saved.length > 0 && (
          <details className="mt-3 text-sm">
            <summary className="cursor-pointer font-medium">{t("ld.saved", { count: saved.length })}</summary>
            <ul className="mt-2 flex flex-col gap-1">
              {saved.map((r) => (
                <li key={r.id} className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    className={`underline ${r.id === viewingId ? "font-semibold" : ""}`}
                    onClick={() => view(r.id)}
                  >
                    {new Date(r.createdAt).toLocaleString("en")}
                  </button>
                  <span className="text-slate-500">
                    {r.lineDesignParams ? t(MODES[r.lineDesignParams.mode]?.label ?? "mode.bus") : ""}
                    {r.createdBy?.displayName ? t("dem.by", { name: r.createdBy.displayName }) : ""}
                  </span>
                  {canRun && !isOpen(r) && (
                    <button
                      type="button"
                      className="text-red-700 underline"
                      onClick={() => void remove(r.id)}
                    >
                      {t("dem.delete")}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>
      {result && (
        <Options
          options={result.options ?? []}
          reference={result.reference}
          summary={t("ld.summary", {
            candidates: fmt(result.candidates),
            evaluated: fmt(result.evaluated ?? 0),
            trips: fmt(result.trips),
          })}
          notes={result.notes}
          currency={cur}
          canSave={canRun && !!designs && !!viewing && !viewingOpen}
          saving={saving}
          onSave={(rank) => void save(rank)}
          savedNote={savedNote}
        />
      )}
    </section>
  );
}

function StatusLine({ run }: { run: LineDesignRunDetail }) {
  const { t } = useI18n();
  const p = run.progress;
  const text =
    run.status === "queued"
      ? t("dem.status.waiting")
      : run.status === "running"
        ? p?.step === "search" && typeof p.done === "number" && typeof p.of === "number"
          ? t("ld.step.search", { done: p.done, of: p.of })
          : t(STEP_LABEL[String(p?.step ?? "")] ?? "ld.step.demand")
        : run.status === "failed"
          ? t("dem.status.failed", { error: run.error ?? t("dem.status.noReason") })
          : run.status === "cancelled"
            ? t("dem.status.stopped")
            : t("dem.status.done", { when: new Date(run.finishedAt ?? run.createdAt).toLocaleString("en") });
  // Under way it is a line of the message console; once it ends, it says how it ended here.
  if (run.status === "queued" || run.status === "running")
    return <ConsoleBusy label={t("ld.title")} step={text} />;
  return (
    <p role="status" className="mt-3 text-sm text-slate-600">
      {text}
    </p>
  );
}

function MetricCells({ m, currency }: { m: DesignMetrics; currency: string | null }) {
  return (
    <>
      <td className={num}>{fmt(m.fleet)}</td>
      <td className={num}>{fmt(m.journey_min, 1)}</td>
      <td className={num}>{fmt(m.transfers_per_transit_trip, 2)}</td>
      <td className={num}>{fmt(m.coverage_pct, 1)} %</td>
      <td className={num}>{fmtMoney(m.operating_cost_year, currency)}</td>
    </>
  );
}

function Options({
  options,
  reference,
  summary,
  notes,
  currency,
  canSave,
  saving,
  onSave,
  savedNote,
}: {
  options: DesignOption[];
  reference: DesignMetrics | null;
  summary: string;
  notes: string[];
  currency: string | null;
  canSave: boolean;
  saving: number | null;
  onSave: (rank: number) => void;
  savedNote: string | null;
}) {
  const { t } = useI18n();
  return (
    <div className={card} aria-label={t("ld.results")}>
      <h3 className="caps m-0">{t("ld.results")}</h3>
      <p className="mt-2 text-sm text-slate-600">{summary}</p>
      {notes.length > 0 && (
        <ul className="mt-2 list-disc pl-5 text-sm text-slate-600">
          {notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      )}
      {options.length === 0 ? (
        <p className="mt-3 text-sm text-slate-600">{t("ld.noOptions")}</p>
      ) : (
        <div className="mt-3 overflow-x-auto">
          <table className="min-w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200">
                <th className={th}>{t("ld.col.option")}</th>
                <th className={`${th} text-right`}>{t("ld.col.score")}</th>
                <th className={`${th} text-right`}>{t("ld.col.lines")}</th>
                <th className={`${th} text-right`}>{t("ld.col.vehicles")}</th>
                <th className={`${th} text-right`}>{t("ld.col.journey")}</th>
                <th className={`${th} text-right`}>{t("ld.col.changes")}</th>
                <th className={`${th} text-right`}>{t("ld.col.coverage")}</th>
                <th className={`${th} text-right`}>{t("ld.col.cost")}</th>
                <th className={th} />
              </tr>
            </thead>
            <tbody>
              {reference && (
                <tr className="border-b border-slate-100 text-slate-500">
                  <td className={td}>{t("ld.reference")}</td>
                  <td className={num}>–</td>
                  <td className={num}>–</td>
                  <MetricCells m={reference} currency={currency} />
                  <td className={td} />
                </tr>
              )}
              {options.map((o) => (
                <tr key={o.rank} className="border-b border-slate-100">
                  <td className={td}>{t("ld.optionN", { n: o.rank })}</td>
                  <td className={num}>{fmt(o.score, 3)}</td>
                  <td className={num}>{fmt(o.lines.length)}</td>
                  <MetricCells m={o.metrics} currency={currency} />
                  <td className={td}>
                    {canSave && (
                      <button
                        type="button"
                        className="btn min-h-9 whitespace-nowrap"
                        disabled={saving !== null}
                        onClick={() => onSave(o.rank)}
                      >
                        {saving === o.rank ? t("ld.saving") : t("ld.save")}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {savedNote && (
        <p role="status" className="mt-3 text-sm text-emerald-800">
          {savedNote}
        </p>
      )}
      {options.map((o) => (
        <details key={o.rank} className="mt-3 text-sm">
          <summary className="cursor-pointer font-medium">{t("ld.linesOf", { n: o.rank })}</summary>
          <div className="mt-1 overflow-x-auto">
            <table className="min-w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200">
                  <th className={th}>{t("ld.col.line")}</th>
                  <th className={`${th} text-right`}>{t("ld.col.stops")}</th>
                  <th className={`${th} text-right`}>{t("ld.col.headway")}</th>
                  <th className={`${th} text-right`}>{t("ld.col.length")}</th>
                  <th className={`${th} text-right`}>{t("ld.col.vehicles")}</th>
                  <th className={`${th} text-right`}>{t("ld.col.cost")}</th>
                </tr>
              </thead>
              <tbody>
                {o.lines.map((l) => (
                  <tr key={l.id} className="border-b border-slate-100">
                    <td className={td}>{l.id}</td>
                    <td className={num}>{fmt(l.stops.length)}</td>
                    <td className={num}>{fmt(l.headway_min, 1)}</td>
                    <td className={num}>{fmt(l.length_km, 1)}</td>
                    <td className={num}>{fmt(l.vehicles)}</td>
                    <td className={num}>{fmtMoney(l.operating_cost_year, currency)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      ))}
    </div>
  );
}
