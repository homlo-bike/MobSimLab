import { useEffect, useMemo, useRef, useState } from "react";
import { useLiveChange } from "../../collab/live";
import { ConsoleBusy } from "../../shell/JobProgress";
import { useI18n } from "../../i18n/i18n";
import type { MessageKey } from "../../i18n/messages";
import { type BenefitIndicators, type BenefitsApi, benefitsApi, countryFigures } from "../benefits/data";
import type { Estimate as BenefitEstimate } from "../benefits/model";
import type { Region } from "../benefits/regions";
import type { Timetable } from "../journey-planner/types";
import type { PreferencesDoc } from "../../workspace/preferences";
import { type DemandResult, type DemandRun, type DemandRunDetail, type DemandRunsApi, isOpen } from "./api";
import { type Estimated, estimateZones, transitOf } from "./bundle";
import { centreTile, loadZoneData, type ZoneData } from "./load";
import { demandValue } from "./params";
import { TablePart } from "../tables/sections";
import { activeZones, type DemandDoc, hexZones, linePoints } from "./zones";
import { engineErrorText } from "../../i18n/engine";
import { ConsoleLine } from "../../shell/messageConsole";

/** How often a run under way is asked for while the live connection pings each change, ms. */
const LIVE_POLL_MS = 30_000;

interface Props {
  /** The published network: street lines, rail service lines and plugin lines. */
  timetable: Timetable | null;
  regions: Region[];
  preferences: PreferencesDoc | null;
  doc: DemandDoc | null;
  /** From the cost tables: the currency, the country, its rate to that currency and the PPP factor. */
  costs: { currency: string | null; country: string | null; rate?: number; ppp?: number } | null;
  /** The project's earlier demand runs, still readable; null while unknown. */
  runs: DemandRunsApi | null;
  /** Whether the person may delete earlier demand runs. */
  canEdit: boolean;
  /**
   * The Ridership step's riders of the latest full simulation that has them (`RIDERSHIP_PART`): the project's
   * ridership; null before one has run.
   */
  simulated?: { id: string; finishedAt: string | null; result: DemandResult } | null;
  /** The benefit tables' quick estimate: riders per line and boardings per station, shown before a simulation. */
  quick?: BenefitEstimate | null;
  /** Tests inject these. */
  api?: BenefitsApi;
  pollMs?: number;
}

const DEFAULT_API = benefitsApi();
const card = "mt-4 rounded-2xl border border-slate-200 bg-white p-4 md:p-6";
const th = "px-2 py-1.5 text-left font-medium text-slate-600";
const td = "px-2 py-1.5 align-top";
const num = "px-2 py-1.5 text-right align-top tabular-nums whitespace-nowrap";
/** Busiest stops listed. */
const TOP_STOPS = 15;

const STATUS_LABEL: Record<string, MessageKey | undefined> = {
  queued: "dem.st.queued",
  running: "dem.st.running",
  done: "dem.st.done",
  failed: "dem.st.failed",
  cancelled: "dem.st.cancelled",
};
const STEP_LABEL: Record<string, MessageKey> = {
  skims: "dem.step.skims",
  feedback: "dem.step.feedback",
  "transit assignment": "dem.step.assignment",
};
const PERIOD_LABEL: Record<string, MessageKey> = {
  am: "dem.period.am",
  md: "dem.period.md",
  pm: "dem.period.pm",
  ev: "dem.period.ev",
  nt: "dem.period.nt",
};

function fmt(v: number | null | undefined, digits = 0): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "–";
  return new Intl.NumberFormat("en", { maximumFractionDigits: digits }).format(v);
}

function message(e: unknown): string {
  return engineErrorText(e);
}

/** One line's riders: a weekday, and from a run the peak hour and the busiest section of the day. */
interface LineRiders {
  id: string;
  name: string;
  day: number;
  peak?: number;
  busiest?: number;
}

/** Purpose: riders per line and the busiest stops of a finished run. */
function fromRun(result: DemandResult): { lines: LineRiders[]; stops: [string, number][] } {
  const hours = result.period_hours.am || 1;
  const lines = result.transit.lines.map((l): LineRiders => {
    let day = 0;
    let peak = 0;
    let busiest = 0;
    for (const p of l.patterns) {
      day += (p.boardings.day ?? []).reduce((a, b) => a + b, 0);
      peak = Math.max(peak, ...(p.load.am ?? [0]).map((x) => x / hours));
      busiest = Math.max(busiest, ...(p.load.day ?? [0]));
    }
    return { id: l.id, name: l.name, day, peak, busiest };
  });
  const stops = Object.values(result.transit.stops)
    .map((s): [string, number] => [s.name, s.boardings])
    .sort((a, b) => b[1] - a[1])
    .slice(0, TOP_STOPS);
  return { lines, stops };
}

/** Purpose: riders per line and the busiest stops of the quick estimate (central values). */
function fromQuick(est: BenefitEstimate): { lines: LineRiders[]; stops: [string, number][] } {
  const lines = est.rows
    .filter((r) => r.scope === "line")
    .map((r): LineRiders => ({ id: r.id, name: r.name, day: r.values.ridership_daily[1] }));
  const byStop = new Map<string, number>();
  for (const line of Object.values(est.stations))
    for (const [name, n] of Object.entries(line)) byStop.set(name, (byStop.get(name) ?? 0) + n);
  const stops = [...byStop].sort((a, b) => b[1] - a[1]).slice(0, TOP_STOPS);
  return { lines, stops };
}

/**
 * The demand model in the Tables tab (ADR-0019, 09 §2), kept simple: automatic zones around the published
 * lines, filled from the project's population, the GIS tab's regions and country defaults with nothing to type;
 * a summary of the people, jobs and trips; and riders per line and the busiest stops, from the Ridership step of
 * the latest full simulation, or the quick estimate until one has run. Earlier demand runs stay readable.
 * Side effects: asks the API for World Bank figures, the population and OpenStreetMap buildings and places;
 * reads, follows and deletes earlier demand runs.
 */
export function DemandSection({
  timetable,
  regions,
  preferences,
  doc,
  costs,
  runs,
  canEdit,
  simulated = null,
  quick = null,
  api = DEFAULT_API,
  pollMs = 3000,
}: Props) {
  const { t } = useI18n();
  const buffer = demandValue("demand.area_buffer_m", preferences);
  const maxZones = demandValue("demand.zone_max_count", preferences);
  const points = useMemo(() => linePoints(timetable), [timetable]);
  const auto = useMemo(() => hexZones(points, buffer, maxZones), [points, buffer, maxZones]);
  const zones = useMemo(() => activeZones(doc, auto.zones), [doc, auto.zones]);
  const hasLines = useMemo(
    () => transitOf(timetable, preferences).lines.length > 0,
    [timetable, preferences],
  );
  const zonesKey = useMemo(
    () => zones.map((z) => `${z.id}:${z.ring.length}:${z.ring[0]?.join(",")}`).join("|"),
    [zones],
  );

  const [ind, setInd] = useState<BenefitIndicators | null>(null);
  const [data, setData] = useState<{ key: string; data: ZoneData } | null>(null);
  const [loading, setLoading] = useState<number | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const code = costs?.country ?? null;
  useEffect(() => {
    if (!code) return;
    let live = true;
    api
      .indicators(code)
      .then((v) => live && setInd(v))
      .catch(() => live && setInd(null));
    return () => {
      live = false;
    };
  }, [code, api]);

  // The population, buildings and places of the zones load by themselves whenever the zones change.
  useEffect(() => {
    if (!zones.length) return;
    let live = true;
    setLoading(0);
    setLoadError(null);
    loadZoneData(api, zones, (f) => live && setLoading(f))
      .then((d) => live && setData({ key: zonesKey, data: d }))
      .catch((e: unknown) => live && setLoadError(message(e)))
      .finally(() => live && setLoading(null));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `zonesKey` stands for the zones
  }, [zonesKey, api]);

  const rate = costs?.rate ?? 1;
  const country = useMemo(() => countryFigures(ind, rate), [ind, rate]);
  const current = data?.key === zonesKey ? data.data : null;
  const estimated: Estimated | null = useMemo(() => {
    if (!current) return null;
    return estimateZones({
      zones,
      worldpop: current.worldpop,
      buildings: current.buildings,
      places: current.places,
      covered: (z) => current.loaded.has(centreTile(z)),
      country,
      regions,
      prefs: preferences,
    });
  }, [current, zones, country, regions, preferences]);

  // Earlier demand runs: the simulation's Ridership step has replaced them, and they stay readable.
  const [saved, setSaved] = useState<DemandRun[]>([]);
  const [viewing, setViewing] = useState<DemandRunDetail | null>(null);
  const [runError, setRunError] = useState<string | null>(null);
  useEffect(() => {
    if (!runs) return;
    let live = true;
    void runs.list().then(
      (l) => live && setSaved(l),
      (e: unknown) => live && setRunError(message(e)),
    );
    return () => {
      live = false;
    };
  }, [runs]);
  const viewingId = viewing?.id ?? null;
  // Runs change on the server (simulation.run): the live connection pings each change.
  const change = useLiveChange("runs");
  const seenPings = useRef(change.pings);
  const viewingOpen = viewing !== null && isOpen(viewing);
  useEffect(() => {
    if (!runs || !viewingId || !viewingOpen) return;
    let live = true;
    const read = () => {
      void runs.get(viewingId).then(
        (r) => live && setViewing((v) => (v?.id === r.id ? r : v)),
        () => undefined,
      );
      void runs.list().then(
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
  }, [runs, viewingId, viewingOpen, pollMs, change.pings, change.up]);

  // Zones are filled from the regions, the population, the buildings and else the mean density, so a zone is
  // only empty when nothing could be loaded anywhere (B106): then the reasons are shown.
  const empty = estimated && estimated.zones.length && estimated.zones.every((z) => !(z.population > 0));
  const noPeople =
    empty && current
      ? [
          t("dem.note.noPeople", { count: estimated.zones.length }),
          ...current.popReasons.map((r) => `WorldPop: ${r}`),
          current.failed ? t("dem.data.failed", { count: current.failed }) : null,
        ]
          .filter(Boolean)
          .join(" ")
      : null;

  const view = async (id: string) => {
    if (!runs) return;
    try {
      setViewing(await runs.get(id));
    } catch (e) {
      setRunError(message(e));
    }
  };

  const cancel = async () => {
    if (!runs || !viewing) return;
    try {
      setViewing(await runs.cancel(viewing.id));
    } catch (e) {
      setRunError(message(e));
    }
  };

  const remove = async (id: string) => {
    if (!runs) return;
    try {
      await runs.remove(id);
      setSaved((l) => l.filter((r) => r.id !== id));
      if (viewing?.id === id) setViewing(null);
    } catch (e) {
      setRunError(message(e));
    }
  };

  // An earlier demand run while one is opened, else the latest simulation's riders, else the quick estimate.
  const shown = viewing
    ? {
        result: viewing.status === "done" ? viewing.result : null,
        when: viewing.finishedAt ?? viewing.createdAt,
      }
    : simulated
      ? { result: simulated.result, when: simulated.finishedAt }
      : null;
  const result = shown?.result ?? null;
  const riders = result ? fromRun(result) : !viewing && quick ? fromQuick(quick) : null;
  const when = shown?.when ? new Date(shown.when).toLocaleString("en") : "";

  // The summary: people and jobs in the zones and their trips a weekday (the model's trip rates).
  const totals = useMemo(() => {
    if (!estimated || !estimated.zones.length) return null;
    const rate = (k: string) => demandValue(`demand.trip_rate.${k}`, preferences);
    let people = 0;
    let jobs = 0;
    let trips = 0;
    for (const z of estimated.zones) {
      people += z.population;
      jobs += z.retail_jobs + z.other_jobs;
      trips +=
        z.workers * rate("hbw") + z.children * rate("hbe") + z.population * (rate("hbo") + rate("nhb"));
    }
    const fromRegions = Object.values(estimated.sources).filter((s) =>
      Object.values(s).includes("region"),
    ).length;
    return { people, jobs, trips, fromRegions };
  }, [estimated, preferences]);

  return (
    <section aria-labelledby="demand-title" className="mt-10">
      <h2 id="demand-title" className="text-xl font-semibold tracking-tight">
        {t("dem.title")}
      </h2>

      <TablePart id="demand.zones">
        <div className={card}>
          <h3 className="caps m-0">{t("dem2.summary")}</h3>
          {!hasLines ? (
            <p className="mt-2 text-sm text-slate-600">{t("dem.block.noLines")}</p>
          ) : (
            <dl className="mt-3 grid grid-cols-2 gap-3 text-sm md:grid-cols-4" aria-busy={loading !== null}>
              {(
                [
                  ["dem2.people", totals?.people],
                  ["dem2.jobs", totals?.jobs],
                  ["dem2.trips", totals?.trips],
                  ["dem.zones", zones.length],
                ] as [MessageKey, number | undefined][]
              ).map(([label, v]) => (
                <div key={label} className="rounded-xl bg-slate-50 p-3">
                  <dt className="text-slate-600">{t(label)}</dt>
                  <dd className="mt-1 text-lg font-semibold tabular-nums">
                    {v === undefined ? "…" : fmt(v)}
                  </dd>
                </div>
              ))}
            </dl>
          )}
          <ConsoleBusy
            label={t("dem.title")}
            step={loading !== null ? t("dem.loading", { pct: fmt(loading * 100) }) : null}
          />
          {totals && totals.fromRegions > 0 && (
            <p className="mt-2 text-sm text-slate-600">
              {t("dem2.fromRegions", { count: totals.fromRegions })}
            </p>
          )}
          {noPeople && <p className="mt-2 text-sm text-slate-600">{noPeople}</p>}
          <ConsoleLine kind="error" source={t("tab.tables")} text={loadError} />
        </div>
      </TablePart>

      <TablePart id="demand.results">
        <div className={card} aria-label={t("dem.results.label")}>
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="caps m-0">{t("dem2.riders")}</h3>
            {riders && (
              <span className="rounded-full bg-slate-100 px-3 py-0.5 text-xs font-medium text-slate-700">
                {!result
                  ? t("dem2.quick")
                  : viewing
                    ? t("dem.status.done", { when })
                    : t("dem.status.simulation", { when })}
              </span>
            )}
            <span className="flex-1" />
            {viewing && isOpen(viewing) && canEdit && (
              <button type="button" className="btn min-h-10" onClick={() => void cancel()}>
                {t("dem.stop")}
              </button>
            )}
            {viewing && (
              <button type="button" className="btn min-h-10" onClick={() => setViewing(null)}>
                {t("dem.rid.latest")}
              </button>
            )}
          </div>
          <p className="mt-2 text-sm text-slate-600">
            {viewing
              ? t("dem.rid.earlier")
              : `${simulated ? t("dem.rid.simulation") : t("dem.rid.none")} ${t("dem.rid.typedFirst")}`}
          </p>
          <ConsoleLine kind="error" source={t("tab.tables")} text={runError} />
          {viewing && (viewing.status !== "done" || !result) && <RunStatusLine run={viewing} />}
          {riders && riders.lines.length > 0 && <RidersTables riders={riders} withRun={!!result} />}
          {result && <p className="mt-3 text-xs text-slate-500">{result.attribution}</p>}
          {saved.length > 0 && (
            <SavedRuns
              saved={saved}
              viewingId={viewingId}
              onView={view}
              onRemove={canEdit ? remove : undefined}
            />
          )}
        </div>
      </TablePart>
    </section>
  );
}

/** Riders per line and the busiest stops; the peak hour and busiest section only come from a run. */
function RidersTables({
  riders,
  withRun,
}: {
  riders: { lines: LineRiders[]; stops: [string, number][] };
  withRun: boolean;
}) {
  const { t } = useI18n();
  return (
    <div className="mt-4 grid gap-4 lg:grid-cols-2">
      <div className="overflow-x-auto">
        <table className="min-w-full text-sm">
          <thead>
            <tr className="border-b border-slate-200">
              <th className={th}>{t("dem.col.line")}</th>
              <th className={`${th} text-right`}>{t("dem.col.boardingsWeekday")}</th>
              {withRun && <th className={`${th} text-right`}>{t("dem.col.peak")}</th>}
              {withRun && <th className={`${th} text-right`}>{t("dem.col.busiest")}</th>}
            </tr>
          </thead>
          <tbody>
            {riders.lines.map((l) => (
              <tr key={l.id} className="border-b border-slate-100">
                <td className={td}>{l.name}</td>
                <td className={num}>{fmt(l.day)}</td>
                {withRun && <td className={num}>{fmt(l.peak)}</td>}
                {withRun && <td className={num}>{fmt(l.busiest)}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {riders.stops.length > 0 && (
        <div className="overflow-x-auto">
          <table className="min-w-full text-sm" aria-label={t("dem.busiestStops")}>
            <thead>
              <tr className="border-b border-slate-200">
                <th className={th}>{t("dem.busiestStops")}</th>
                <th className={`${th} text-right`}>{t("dem.col.boardings")}</th>
              </tr>
            </thead>
            <tbody>
              {riders.stops.map(([name, n]) => (
                <tr key={name} className="border-b border-slate-100">
                  <td className={td}>{name}</td>
                  <td className={num}>{fmt(n)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function RunStatusLine({ run }: { run: DemandRunDetail }) {
  const { t } = useI18n();
  const p = run.progress;
  const step = STEP_LABEL[String(p?.step ?? "")];
  const period = p?.period ? PERIOD_LABEL[String(p.period)] : undefined;
  const text =
    run.status === "queued"
      ? p?.step === "streets" && typeof p.done === "number" && typeof p.of === "number"
        ? t("dem.status.streets", { done: p.done, of: p.of })
        : p?.step === "bikes"
          ? t("dem.status.bikes")
          : t("dem.status.waiting")
      : run.status === "running"
        ? t("dem.status.running", {
            step: [
              step ? t(step) : t("dem.status.preparing"),
              ...(p?.period ? [period ? t(period) : String(p.period)] : []),
              ...(typeof p?.round === "number" ? [t("dem.status.round", { n: p.round + 1 })] : []),
            ].join(", "),
            calibration:
              typeof p?.calibration_round === "number" && typeof p.calibration_rounds === "number"
                ? t("dem.status.calibration", { n: p.calibration_round, of: p.calibration_rounds })
                : "",
          })
        : run.status === "failed"
          ? t("dem.status.failed", { error: run.error ?? t("dem.status.noReason") })
          : run.status === "cancelled"
            ? t("dem.status.stopped")
            : t("dem.status.done", { when: new Date(run.finishedAt ?? run.createdAt).toLocaleString("en") });
  return (
    <p
      role="status"
      className={`mt-3 text-sm ${run.status === "failed" ? "text-red-700" : "text-slate-600"}`}
    >
      {text}
    </p>
  );
}

function SavedRuns({
  saved,
  viewingId,
  onView,
  onRemove,
}: {
  saved: DemandRun[];
  viewingId: string | null;
  onView: (id: string) => void;
  onRemove?: (id: string) => void;
}) {
  const { t } = useI18n();
  return (
    <details className="mt-3 text-sm">
      <summary className="cursor-pointer font-medium">{t("dem.savedRuns", { count: saved.length })}</summary>
      <ul className="mt-2 flex flex-col gap-1">
        {saved.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              className={`underline ${r.id === viewingId ? "font-semibold" : ""}`}
              onClick={() => onView(r.id)}
            >
              {new Date(r.createdAt).toLocaleString("en")}
            </button>
            <span className="text-slate-500">
              {t("dem.savedRun", {
                status: STATUS_LABEL[r.status] ? t(STATUS_LABEL[r.status]!) : r.status,
                zones: fmt(r.network.zones),
                lines: fmt(r.network.lines),
              })}
              {r.createdBy?.displayName ? t("dem.by", { name: r.createdBy.displayName }) : ""}
            </span>
            {onRemove && !isOpen(r) && (
              <button type="button" className="text-red-700 underline" onClick={() => onRemove(r.id)}>
                {t("dem.delete")}
              </button>
            )}
          </li>
        ))}
      </ul>
    </details>
  );
}
