/**
 * The Simulator tab's road simulation view (Phase 5): run the project's street lines, their depots and the
 * background traffic of the GIS tab in SUMO on the server, follow the run, read each line's measures and
 * replay the vehicles on the map (play, pause, reset, speed; FR-SIM-06).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Map as MapLibreMap } from "maplibre-gl";
import { useI18n } from "../../i18n/i18n";
import { isOpen } from "../capacity/server";
import { loadDepotEngine } from "../depots/engine";
import type { DepotEngineLoader, SavedDepot } from "../depots/types";
import { clock, parseClock } from "../journey-planner/format";
import type { SavedStreetLine } from "../street-lines/saved";
import type { JunctionSetup, StreetSetup } from "../street-setup/types";
import { type PreferencesDoc, vehicleVisualsFrom } from "../../workspace/preferences";
import type { RoadRun, RoadRunDetail, RoadRunsApi } from "./api";
import { ReplayPlayer } from "./ReplayPlayer";
import { analysedDepots, type Background, buildScenario } from "./scenario";
import { passengerDwells } from "./dwells";
import { paramValue } from "../benefits/params";
import { type Boardings, loadZones, type RidershipInput, type RidershipZones } from "../capacity/ridership";
import type { DemandRidership } from "../demand/ridership";
import { roadFindings } from "./advice";
import { roadNoteText, roadProblemText } from "./notes";
import { FindingsList } from "../advice/Findings";
import type { LonLat } from "../street-lines/types";
import type {
  CarEmissions,
  Replay,
  RoadConflicts,
  RoadEmissions,
  RoadEvent,
  RoadLineResult,
  RoadResult,
  RoadStep,
} from "./types";
import { JunctionTable } from "./JunctionReport";
import { PriorityReport } from "./PriorityReport";
import { CorridorReport } from "./CorridorReport";
import { CountReport } from "./CountReport";
import { matrixForRun, type ZoneCentre } from "../traffic-counts/csv";
import type { TrafficCount, TrafficCountsDoc } from "../traffic-counts/types";
import type { SignalCorridor } from "../signal-plan/types";
import { roadTables } from "./export";
import { parquetFile } from "./parquet";
import { zipFiles } from "../gis-export/formats";
import { download, fileName } from "../schematic/export";
import { engineErrorText } from "../../i18n/engine";
import { withUnit } from "../../i18n/units";
import { RUN_STATUS_TONE as STATUS_TONE, SavedRunItems } from "../../shell/SavedRunItems";
import { ConsoleLine, useConsoleMessage } from "../../shell/messageConsole";

const H = 3600;
const PERIODS = [
  { id: "am", from: 7 * H, to: 9 * H },
  { id: "midday", from: 11 * H, to: 13 * H },
  { id: "pm", from: 16 * H, to: 18 * H },
  { id: "evening", from: 20 * H, to: 22 * H },
] as const;
/** Both peaks in one run: the morning peak, then the evening peak as the run's second period. */
const BOTH = { id: "peaks", from: 7 * H, to: 9 * H, second: { from: 16 * H, to: 18 * H } } as const;
const NO_LINES: readonly SavedStreetLine[] = [];
const NO_DEPOTS: readonly SavedDepot[] = [];
const NO_SETUPS: readonly StreetSetup[] = [];
const NO_JUNCTIONS: readonly JunctionSetup[] = [];
const NO_CORRIDORS: readonly SignalCorridor[] = [];
const NO_ZONES: readonly ZoneCentre[] = [];
const NO_COUNTS: readonly TrafficCount[] = [];

const pct = (x: number) => `${Math.round(x * 100)} %`;
const mins = (s: number) => (s < 90 ? withUnit(Math.round(s), "s") : withUnit((s / 60).toFixed(1), "min"));
const message = (e: unknown) => engineErrorText(e);

interface Props {
  api: RoadRunsApi | null;
  canRun: boolean;
  map?: MapLibreMap | null;
  streetLines?: readonly SavedStreetLine[];
  depots?: readonly SavedDepot[];
  setups?: readonly StreetSetup[];
  /** The GIS tab's junction setups (traffic lights per junction). */
  junctions?: readonly JunctionSetup[];
  /** The GIS tab's signal corridors. */
  corridors?: readonly SignalCorridor[];
  prefs?: PreferencesDoc["values"];
  /** The project's choices among the library's options (the cars' emission class). */
  prefChoices?: PreferencesDoc["choices"];
  /** The project's vehicle colours and delays (Project preferences → Visuals); absent: the defaults. */
  visuals?: PreferencesDoc["visuals"];
  /** Depot layout engine; tests inject a fake. */
  loadEngine?: DepotEngineLoader;
  pollMs?: number;
  /** What the Tables tab's ridership estimate needs, for the dwells from passengers. */
  ridership?: RidershipInput | null;
  /** The demand model run the planner picked for ridership: its boardings by stop replace the estimate. */
  demandRidership?: DemandRidership | null;
  /** The planner's own weekday boardings per station or stop. */
  ownBoardings?: Boardings;
  /** Loads the estimate's zones; tests inject a fake. */
  loadRidership?: (input: RidershipInput) => Promise<RidershipZones>;
  /** The GIS tab's traffic counts and uploaded car matrix (#286). */
  trafficCounts?: TrafficCountsDoc | null;
  /** The project's zones with their centres, for an uploaded matrix's zone ids. */
  matrixZones?: readonly ZoneCentre[];
}

/** Purpose: the road simulation panel. */
export function RoadSimulation({
  api,
  canRun,
  map = null,
  streetLines = NO_LINES,
  depots = NO_DEPOTS,
  setups = NO_SETUPS,
  junctions = NO_JUNCTIONS,
  corridors = NO_CORRIDORS,
  prefs,
  prefChoices,
  visuals,
  loadEngine = loadDepotEngine,
  pollMs = 2000,
  ridership = null,
  demandRidership = null,
  ownBoardings,
  loadRidership = loadZones,
  trafficCounts = null,
  matrixZones = NO_ZONES,
}: Props) {
  const { t, language } = useI18n();
  const vehicleVisuals = useMemo(() => vehicleVisualsFrom({ values: {}, visuals }), [visuals]);
  const [period, setPeriod] = useState<string>("am");
  const [from, setFrom] = useState("07:00");
  const [to, setTo] = useState("09:00");
  const [warmupMin, setWarmupMin] = useState("30");
  const [seed, setSeed] = useState("1");
  // Counting the conflicts between vehicles makes the run slower, so the planner asks for it.
  const [conflicts, setConflicts] = useState(false);
  // Where the background traffic comes from: the streets' peak values, or a car matrix fitted to the counts.
  const [bgSource, setBgSource] = useState<"streets" | "demand" | "upload">("streets");
  const uploaded = useMemo(
    () => (trafficCounts?.matrix ? matrixForRun(trafficCounts.matrix, matrixZones) : null),
    [trafficCounts, matrixZones],
  );
  const counts = trafficCounts?.counts ?? NO_COUNTS;
  const background: Background =
    bgSource === "demand" && demandRidership
      ? { source: "demand", runId: demandRidership.runId, counts }
      : bgSource === "upload" && uploaded && uploaded.zones.length >= 2
        ? { source: "upload", zones: uploaded.zones, trips: uploaded.trips, counts }
        : { source: "streets" };
  const [saved, setSaved] = useState<RoadRun[]>([]);
  const [viewing, setViewing] = useState<RoadRunDetail | null>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  // The lines the planner unticked, by id (by index for a line saved without one), so new lines start ticked.
  const [unticked, setUnticked] = useState<ReadonlySet<string>>(() => new Set());
  const keyOf = (index: number) => streetLines[index]?.id ?? `#${index}`;
  const picked = (index: number) => !unticked.has(keyOf(index));

  const second = period === BOTH.id ? BOTH.second : undefined;
  const window = useMemo(() => {
    if (period === BOTH.id) return { from: BOTH.from, to: BOTH.to };
    const p = PERIODS.find((x) => x.id === period);
    if (p) return { from: p.from, to: p.to };
    const a = parseClock(from);
    const b = parseClock(to);
    return a !== null && b !== null && b > a ? { from: a, to: b } : null;
  }, [period, from, to]);
  const warmup = Math.max(0, Math.min(120, Number(warmupMin) || 0)) * 60;

  // A preview of what could run (the lines to tick) and of what would run: which lines and which depots,
  // without the depot engine.
  const runnableAll = useMemo(
    () =>
      window
        ? buildScenario({
            lines: streetLines,
            depots,
            setups,
            prefs,
            choices: prefChoices,
            from: window.from,
            to: window.to,
            warmup,
            engine: null,
          })
        : null,
    [window, streetLines, depots, setups, prefs, prefChoices, warmup],
  );
  const preview = useMemo(
    () =>
      window
        ? buildScenario({
            lines: streetLines,
            depots,
            setups,
            prefs,
            choices: prefChoices,
            from: window.from,
            to: window.to,
            warmup,
            picked: (i) => !unticked.has(streetLines[i]?.id ?? `#${i}`),
            engine: null,
          })
        : null,
    [window, streetLines, depots, setups, prefs, prefChoices, warmup, unticked],
  );
  const choices = runnableAll?.scenario.lines ?? [];
  const tick = (index: number, on: boolean) =>
    setUnticked((u) => {
      const next = new Set(u);
      if (on) next.delete(keyOf(index));
      else next.add(keyOf(index));
      return next;
    });

  useEffect(() => {
    if (!api) return;
    let live = true;
    void api.list().then(
      (l) => live && setSaved(l),
      (e: unknown) => live && setError(message(e)),
    );
    return () => {
      live = false;
    };
  }, [api]);

  const viewingId = viewing?.id ?? null;
  const viewingOpen = viewing !== null && isOpen(viewing);
  const listOpen = saved.some(isOpen);
  useEffect(() => {
    if (!api || (!viewingOpen && !listOpen)) return;
    let live = true;
    const timer = setInterval(() => {
      void api.list().then(
        (l) => live && setSaved(l),
        () => undefined,
      );
      if (viewingId && viewingOpen)
        void api.get(viewingId).then(
          (r) => live && setViewing((v) => (v?.id === r.id ? r : v)),
          () => undefined,
        );
    }, pollMs);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [api, viewingId, viewingOpen, listOpen, pollMs]);

  // The estimate's zones, loaded once per published network.
  const zonesRun = useRef<{ key: string; zones: Promise<RidershipZones | null> } | null>(null);

  /**
   * Purpose: the dwells from passengers of the ticked lines (`dwells.ts`): their boardings as the system test
   * has them. Undefined when the project has no boardings at all; an estimate that fails leaves it out.
   */
  const stopDwells = async () => {
    if (!ridership && !demandRidership && !Object.keys(ownBoardings ?? {}).length) return undefined;
    let zones: RidershipZones | null = null;
    if (ridership) {
      const key = JSON.stringify([
        ridership.timetable,
        ridership.regions,
        ridership.prefs,
        ridership.country,
      ]);
      if (zonesRun.current?.key !== key)
        zonesRun.current = { key, zones: loadRidership(ridership).catch(() => null) };
      const run = zonesRun.current;
      zones = await run.zones;
      // An estimate that failed or is missing data is not kept: the next run asks again.
      if ((!zones || zones.incomplete) && zonesRun.current === run) zonesRun.current = null;
    }
    const lines = streetLines.flatMap((line, index) => (picked(index) ? [{ line, index }] : []));
    return passengerDwells(
      {
        zones: zones?.zones ?? [],
        demand: demandRidership,
        own: ownBoardings,
        doc: ridership?.doc ?? null,
        prefs,
      },
      lines,
      {
        peakHour: paramValue("benefit.ridership.peak_hour_share", "*", prefs)[1],
        peakDirection: paramValue("benefit.ridership.peak_direction_share", "*", prefs)[1],
      },
    );
  };

  const start = async () => {
    if (!api || !window) return;
    setSending(true);
    setError(null);
    try {
      const engine = await analysedDepots(await loadEngine(), depots, streetLines, prefs);
      const dwells = await stopDwells();
      const built = buildScenario({
        lines: streetLines,
        depots,
        setups,
        junctions,
        corridors,
        prefs,
        choices: prefChoices,
        conflicts,
        background,
        from: window.from,
        to: window.to,
        second,
        warmup,
        picked,
        engine,
        stopDwells: dwells,
      });
      const s = Math.round(Number(seed));
      const r = await api.start(
        {
          from_s: window.from,
          to_s: window.to,
          warmup_s: warmup,
          seed: Number.isFinite(s) && s >= 0 ? s : 1,
          ...(second ? { second: { from_s: second.from, to_s: second.to } } : {}),
        },
        built.scenario,
      );
      setViewing(r);
      setSaved((l) => [r, ...l.filter((x) => x.id !== r.id)]);
    } catch (e) {
      setError(message(e));
    } finally {
      setSending(false);
    }
  };

  const act = async (f: () => Promise<RoadRunDetail | void>, after?: (r: RoadRunDetail | void) => void) => {
    setError(null);
    try {
      after?.(await f());
    } catch (e) {
      setError(message(e));
    }
  };

  const when = (iso: string) =>
    new Date(iso).toLocaleString(language, { dateStyle: "medium", timeStyle: "short" });
  const runnable = preview?.scenario.lines.length ?? 0;
  const result = viewing?.result ?? null;
  // One loader per run viewed: a new function on every render made the player load the replay again each time
  // the page drew anew, every few minutes for as long as the run stayed open (O30).
  const loadReplay = useCallback(
    () => (api && viewingId ? api.replay(viewingId) : Promise.resolve(null)),
    [api, viewingId],
  );

  // With the message console on (App settings), failures are lines there instead of in the panel.
  useConsoleMessage("error", t("sim.road"), error);
  const runFailed =
    viewing?.status === "failed" && viewing.error ? t("road.failed", { error: viewing.error }) : null;
  useConsoleMessage("error", t("sim.road"), runFailed);
  return (
    <div className="space-y-4 px-4 py-5 md:px-5">
      <div>
        <h2 className="text-lg font-semibold">{t("sim.road")}</h2>
        <p className="mt-1 text-sm text-slate-600">{t("road.intro")}</p>
      </div>

      <fieldset className="space-y-2">
        <legend className="caps mb-1.5">{t("road.period")}</legend>
        <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label={t("road.period")}>
          {[...PERIODS, { id: "custom", from: 0, to: 0 } as const].map((p) => (
            <button
              key={p.id}
              type="button"
              role="radio"
              className="chip"
              aria-checked={period === p.id}
              onClick={() => setPeriod(p.id)}
            >
              {t(`capacity.period.${p.id}`)}
              {p.id !== "custom" && (
                <span className="text-xs font-normal text-slate-500">
                  {clock(p.from)}–{clock(p.to)}
                </span>
              )}
            </button>
          ))}
          <button
            type="button"
            role="radio"
            className="chip"
            aria-checked={period === BOTH.id}
            onClick={() => setPeriod(BOTH.id)}
          >
            {t("road.period.peaks")}
            <span className="text-xs font-normal text-slate-500">
              {clock(BOTH.from)}–{clock(BOTH.to)}, {clock(BOTH.second.from)}–{clock(BOTH.second.to)}
            </span>
          </button>
        </div>
        {period === "custom" && (
          <div className="flex items-center gap-2">
            <label className="field w-28">
              <input value={from} onChange={(e) => setFrom(e.target.value)} aria-label={t("capacity.from")} />
            </label>
            <span>{t("capacity.toWord")}</span>
            <label className="field w-28">
              <input value={to} onChange={(e) => setTo(e.target.value)} aria-label={t("capacity.to")} />
            </label>
          </div>
        )}
        <div className="flex flex-wrap gap-3">
          <label className="flex items-center gap-2 text-sm">
            {t("road.warmup")}
            <span className="field w-20">
              <input value={warmupMin} onChange={(e) => setWarmupMin(e.target.value)} inputMode="numeric" />
            </span>
          </label>
          <label className="flex items-center gap-2 text-sm">
            {t("road.seed")}
            <span className="field w-20">
              <input value={seed} onChange={(e) => setSeed(e.target.value)} inputMode="numeric" />
            </span>
          </label>
        </div>
        <label className="flex min-h-10 items-center gap-2 text-sm">
          <input type="checkbox" checked={conflicts} onChange={(e) => setConflicts(e.target.checked)} />
          {t("road.conflicts.count")}
        </label>
        <BackgroundChoice
          value={background.source}
          onChange={setBgSource}
          demand={demandRidership ? demandRidership.finishedAt : undefined}
          upload={uploaded}
          matrixName={trafficCounts?.matrix?.name ?? null}
          counts={counts.length}
        />
      </fieldset>

      {choices.length > 0 && (
        <fieldset className="space-y-1.5">
          <legend className="caps mb-1.5">{t("road.pick")}</legend>
          <div className="flex gap-1.5">
            <button
              type="button"
              className="chip"
              onClick={() =>
                setUnticked((u) => {
                  const next = new Set(u);
                  for (const l of choices) next.delete(keyOf(l.index));
                  return next;
                })
              }
            >
              {t("road.pickAll")}
            </button>
            <button
              type="button"
              className="chip"
              onClick={() =>
                setUnticked((u) => {
                  const next = new Set(u);
                  for (const l of choices) next.add(keyOf(l.index));
                  return next;
                })
              }
            >
              {t("road.pickNone")}
            </button>
          </div>
          <ul className="max-h-56 space-y-1 overflow-y-auto">
            {choices.map((l) => (
              <li key={keyOf(l.index)}>
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={picked(l.index)}
                    onChange={(e) => tick(l.index, e.target.checked)}
                  />
                  <span
                    aria-hidden="true"
                    className="inline-block h-2.5 w-2.5 shrink-0 rounded-full"
                    style={{ background: l.color }}
                  />
                  {l.name}
                </label>
              </li>
            ))}
          </ul>
        </fieldset>
      )}

      {preview && (
        <div className="space-y-1 text-sm text-slate-700">
          {runnable === 0 ? (
            <p>{t(choices.length > 0 ? "road.pickSome" : "road.nothing")}</p>
          ) : (
            <p>
              {t("road.lines", { n: runnable })} ·{" "}
              {t("road.depots", {
                n: new Set(preview.scenario.lines.map((l) => l.depot).filter(Boolean)).size,
              })}
            </p>
          )}
          {preview.skipped.map((s) => (
            <p key={`s${s.index}`} className="text-xs text-slate-600">
              {t(`road.skipped.${s.problem}`, { name: s.name })}
            </p>
          ))}
          {preview.noDepot.map((s) => (
            <p key={`d${s.index}`} className="text-xs text-amber-800">
              {t("road.noDepot", { name: s.name })}
            </p>
          ))}
        </div>
      )}

      {api &&
        (canRun ? (
          <button
            type="button"
            className="btn btn-pri w-full"
            disabled={sending || runnable === 0 || !window}
            onClick={() => void start()}
          >
            {sending ? t("road.preparing") : t("road.run")}
          </button>
        ) : (
          <p className="text-xs text-slate-600">{t("road.viewer")}</p>
        ))}

      {api && (
        <section className="space-y-2">
          <h3 className="caps">{t("road.saved")}</h3>
          {saved.length === 0 ? (
            <p className="text-xs text-slate-600">{t("road.none")}</p>
          ) : (
            <SavedRunItems
              runs={saved}
              viewingId={viewing?.id}
              tone={STATUS_TONE}
              when={when}
              title={(r) => (
                <>
                  {clock(r.params.from_s)}–{clock(r.params.to_s)}
                  {r.params.second &&
                    `, ${clock(r.params.second.from_s)}–${clock(r.params.second.to_s)}`} ·{" "}
                  {r.network.lines.map((l) => l.name).join(", ")}
                </>
              )}
              statusText={(r) => t(`road.status.${r.status}`)}
              open={(r) =>
                void act(
                  () => api.get(r.id),
                  (x) => {
                    setConfirmDelete(false);
                    if (x) setViewing(x);
                  },
                )
              }
            />
          )}
        </section>
      )}

      {api && viewing && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-blue-200 bg-blue-50 px-3 py-2 text-sm">
          <span className={`tag border ${STATUS_TONE[viewing.status]}`}>
            {t(`road.status.${viewing.status}`)}
          </span>
          <span className="flex flex-wrap gap-2">
            {isOpen(viewing) && canRun && !viewing.cancelRequested && (
              <button
                type="button"
                className="btn"
                onClick={() =>
                  void act(
                    () => api.cancel(viewing.id),
                    (x) => x && setViewing(x),
                  )
                }
              >
                {t("road.stop")}
              </button>
            )}
            {!isOpen(viewing) && canRun && (
              <button
                type="button"
                className="btn"
                onClick={() =>
                  void act(
                    () => api.rerun(viewing.id),
                    (x) => {
                      if (!x) return;
                      setViewing(x);
                      setSaved((l) => [x, ...l.filter((y) => y.id !== x.id)]);
                    },
                  )
                }
              >
                {t("road.again")}
              </button>
            )}
            {canRun && (
              <button type="button" className="btn" onClick={() => setConfirmDelete(true)}>
                {t("road.delete")}
              </button>
            )}
            <button
              type="button"
              className="btn"
              onClick={() => {
                setConfirmDelete(false);
                setViewing(null);
              }}
            >
              {t("road.close")}
            </button>
          </span>
        </div>
      )}
      {api && viewing && confirmDelete && (
        <div
          role="alertdialog"
          aria-label={t("road.confirmDelete")}
          className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900"
        >
          <span>{t("road.confirmDelete")}</span>
          <span className="flex gap-2">
            <button type="button" className="btn" onClick={() => setConfirmDelete(false)}>
              {t("common.cancel")}
            </button>
            <button
              type="button"
              className="btn btn-danger"
              onClick={() =>
                void act(
                  () => api.remove(viewing.id),
                  () => {
                    const id = viewing.id;
                    setConfirmDelete(false);
                    setViewing(null);
                    setSaved((l) => l.filter((x) => x.id !== id));
                  },
                )
              }
            >
              {t("road.delete")}
            </button>
          </span>
        </div>
      )}

      {viewing && isOpen(viewing) && <Progress step={viewing.progress} />}
      {viewing?.status === "cancelled" && result?.run && (
        <p className="text-xs text-slate-600">{t("road.stoppedEarly")}</p>
      )}
      {result && <Results result={result} prefs={prefs} map={map} />}
      {api && result && viewing?.status === "done" && (
        <ParquetDownload
          key={`parquet-${viewing.id}`}
          result={result}
          loadReplay={() => api.replay(viewing.id)}
          name={`road-run-${clock(viewing.params.from_s)}-${clock(viewing.params.to_s)}`}
        />
      )}
      {api && viewing?.status === "done" && result?.second && (
        <p className="text-xs text-slate-600">
          {t("road.replayFirstPeak", { from: clock(viewing.params.from_s), to: clock(viewing.params.to_s) })}
        </p>
      )}
      {api && viewing?.status === "done" && (
        <ReplayPlayer key={viewing.id} load={loadReplay} map={map} visuals={vehicleVisuals} />
      )}
    </div>
  );
}

/**
 * Purpose: download a finished run's results as a zip of Parquet tables (`roadTables`). A run whose replay
 * cannot be loaded still gives its lines, events and hotspots.
 * Side effects: loads the replay and starts a download.
 */
export function ParquetDownload({
  result,
  loadReplay,
  name,
  save = download,
}: {
  result: RoadResult;
  loadReplay: () => Promise<Replay>;
  name: string;
  save?: (blob: Blob, name: string) => void;
}) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      const replay = await loadReplay().catch(() => null);
      const files: Record<string, Uint8Array> = {};
      for (const table of roadTables(result, replay))
        files[`${table.name}.parquet`] = parquetFile(table.columns);
      save(
        new Blob([zipFiles(files) as BlobPart], { type: "application/zip" }),
        fileName(`${name}-parquet`, "zip"),
      );
    } catch (err) {
      setError(t("road.parquet.failed", { error: engineErrorText(err) }));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div>
      <button
        type="button"
        disabled={busy}
        aria-busy={busy}
        onClick={() => void run()}
        className="min-h-11 rounded border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-60"
      >
        {t("road.parquet")}
      </button>
      <p className="mt-1 text-xs text-slate-600">{t("road.parquet.note")}</p>
      <ConsoleLine kind="error" source={t("sim.road")} text={error} />
    </div>
  );
}

/** Purpose: what the worker is doing now. */
function Progress({ step }: { step: RoadStep | null }) {
  const { t } = useI18n();
  let text = t("road.status.queued");
  if (step?.step === "simulating") {
    const share = step.end > step.begin ? (step.t - step.begin) / (step.end - step.begin) : 0;
    text = t("road.step.simulating", { time: clock(step.t), share: pct(Math.min(1, share)) });
  } else if (step?.step === "streets") text = t("road.step.streets", { done: step.done, of: step.of });
  else if (step) text = t(`road.step.${step.step}`);
  if (step?.step === "simulating" && step.without_priority)
    text = t("road.step.withoutPriority", { step: text });
  if (step?.step === "simulating" && step.without_plan) text = t("road.step.withoutPlan", { step: text });
  if (step && "period" in step && step.period === 2) text = t("road.step.secondPeak", { step: text });
  return (
    <p role="status" className="flex items-center gap-2 text-sm text-slate-700">
      <span
        className="h-3 w-3 animate-spin rounded-full border-2 border-blue-700 border-t-transparent"
        aria-hidden
      />
      {text}
    </p>
  );
}

/** Purpose: what to improve, the run's summary, each line's measures and the events. */
function Results({
  result: whole,
  prefs,
  map,
}: {
  result: RoadResult;
  prefs: PreferencesDoc["values"] | undefined;
  map: MapLibreMap | null;
}) {
  const { t } = useI18n();
  // A run of both peaks shows one peak at a time; the network is the same for both.
  const [peak, setPeak] = useState<1 | 2>(1);
  const result = useMemo<RoadResult>(
    () => (peak === 2 && whole.second ? { ...whole, ...whole.second, second: undefined } : whole),
    [whole, peak],
  );
  const r = result.run;
  const names = new Map(result.lines.map((l) => [l.index, l.name]));
  const findings = useMemo(() => (r ? roadFindings(result, prefs, t) : []), [r, result, prefs, t]);
  const show = map
    ? (at: LonLat) => map.flyTo({ center: at, zoom: Math.max(map.getZoom(), 16.5) })
    : undefined;
  const peaks = whole.second?.run && whole.run ? [whole.run, whole.second.run] : null;
  return (
    <div className="space-y-3">
      {peaks && (
        <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label={t("road.peakShown")}>
          {peaks.map((p, i) => (
            <button
              key={i}
              type="button"
              role="radio"
              className="chip"
              aria-checked={peak === i + 1}
              onClick={() => setPeak((i + 1) as 1 | 2)}
            >
              {clock(p.from_s)}–{clock(p.to_s)}
            </button>
          ))}
        </div>
      )}
      {r && <FindingsList findings={findings} onShow={show} />}
      {r && (
        <section className="rounded-[10px] border border-slate-200 bg-white px-3 py-2 text-sm">
          <h3 className="caps mb-1">{t("road.summary")}</h3>
          <ul className="space-y-0.5">
            <li>{t("road.back", { n: r.back_in_depot, total: r.vehicles })}</li>
            <li>{t("road.teleports", { n: r.teleports })}</li>
            <li>{t("road.gridlocks", { n: r.gridlocks })}</li>
            <li>{t("road.collisions", { n: r.collisions })}</li>
            <li>{t("road.cars", { n: r.background_inserted })}</li>
            {result.network && (
              <li>
                {t("road.network", { km: result.network.km.toFixed(0), signals: result.network.signals })}
              </li>
            )}
            <li className="text-xs text-slate-500">{t("road.speedup", { x: Math.round(r.speedup) })}</li>
          </ul>
        </section>
      )}
      {result.notes.map((n, i) => (
        <p key={i} className="text-xs text-amber-800">
          {roadNoteText(t, n)}
        </p>
      ))}
      {result.lines.map((l) => (
        <LineCard key={l.index} line={l} />
      ))}
      {result.junctions && result.junctions.length > 0 && (
        <JunctionTable junctions={result.junctions} map={map} onShow={show} />
      )}
      {result.priority && <PriorityReport priority={result.priority} onShow={show} />}
      {result.corridors?.map((c, i) => (
        <CorridorReport key={i} corridor={c} lines={result.lines} onShow={show} />
      ))}
      {result.counts && <CountReport fit={result.counts} traffic={result.traffic} onShow={show} />}
      {result.conflicts && <ConflictsTable conflicts={result.conflicts} names={names} onShow={show} />}
      {result.emissions && result.emissions.total.car_km > 0 && (
        <CarEmissionsTable emissions={result.emissions} />
      )}
      {result.events.length > 0 && (
        <section className="text-sm">
          <h3 className="caps mb-1">{t("road.events")}</h3>
          <ul className="space-y-0.5 text-xs text-slate-700">
            {result.events.slice(0, 30).map((e: RoadEvent, k) => (
              <li key={k}>
                {t(`road.event.${e.kind}`, {
                  line: names.get(e.line) ?? "",
                  n: Number(e.vehicle.split("v").at(-1) ?? 0) + 1,
                  time: clock(e.t),
                })}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

/**
 * Purpose: an amount in kilograms as text: grams below one kilogram, tonnes from a thousand (SI symbols, which
 * the app's unit texts do not translate).
 */
function mass(kg: number): string {
  if (kg >= 1000) return `${(kg / 1000).toFixed(kg >= 10_000 ? 0 : 1)} t`;
  if (kg >= 1) return `${kg.toFixed(kg >= 100 ? 0 : 1)} kg`;
  return `${(kg * 1000).toFixed(kg >= 0.1 ? 0 : 1)} g`;
}

/**
 * Purpose: what the background cars of a run drove, burnt and gave off: for the whole network, and for the
 * streets with the most CO2 (FR: car emissions and fuel use from the road simulation).
 */
export function CarEmissionsTable({ emissions }: { emissions: RoadEmissions }) {
  const { t } = useI18n();
  const cells = (e: CarEmissions) => [
    withUnit(e.car_km.toFixed(e.car_km >= 100 ? 0 : 1), "km"),
    mass(e.fuel_kg),
    mass(e.co2_kg),
    mass(e.nox_g / 1000),
    mass(e.pm_g / 1000),
  ];
  const heads = ["carKm", "fuel", "co2", "nox", "pm"] as const;
  return (
    <section className="rounded-[10px] border border-slate-200 bg-white px-3 py-2 text-sm">
      <h3 className="caps mb-1">{t("road.emissions")}</h3>
      <div className="overflow-x-auto">
        <table className="w-full text-xs">
          <thead>
            <tr className="text-start text-slate-500">
              <th scope="col" className="py-0.5 pe-2 text-start font-normal">
                {t("road.emissions.street")}
              </th>
              {heads.map((h) => (
                <th key={h} scope="col" className="py-0.5 ps-2 text-end font-normal">
                  {t(`road.emissions.${h}`)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            <tr className="font-semibold">
              <th scope="row" className="py-0.5 pe-2 text-start">
                {t("road.emissions.network")}
              </th>
              {cells(emissions.total).map((c, i) => (
                <td key={i} className="py-0.5 ps-2 text-end tabular-nums">
                  {c}
                </td>
              ))}
            </tr>
            {emissions.streets.map((s) => (
              <tr key={s.name} className="border-t border-slate-100">
                <th scope="row" className="py-0.5 pe-2 text-start font-normal">
                  <bdi>{s.name}</bdi>
                </th>
                {cells(s).map((c, i) => (
                  <td key={i} className="py-0.5 ps-2 text-end tabular-nums">
                    {c}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-1 text-xs text-slate-500">
        {t("road.emissions.note", { model: emissions.model.replace(/^[^/]*\//, "").replaceAll("_", " ") })}
      </p>
    </section>
  );
}

/**
 * Purpose: the conflicts between vehicles in a run: how many, of which kind, and the junctions and streets
 * with the most, each with a button that shows the place on the map.
 */
export function ConflictsTable({
  conflicts,
  names,
  onShow,
}: {
  conflicts: RoadConflicts;
  /** Line names by index. */
  names: ReadonlyMap<number, string>;
  onShow?: (at: LonLat) => void;
}) {
  const { t } = useI18n();
  const kinds = ["rear_end", "merging", "crossing", "other"] as const;
  const l = conflicts.limits;
  return (
    <section className="rounded-[10px] border border-slate-200 bg-white px-3 py-2 text-sm">
      <h3 className="caps mb-1">{t("road.conflicts")}</h3>
      <p>
        {t("road.conflicts.total", { n: conflicts.total, lines: conflicts.with_lines })}{" "}
        {kinds
          .filter((k) => conflicts.by_kind[k] > 0)
          .map((k) => t(`road.conflicts.kind.${k}`, { n: conflicts.by_kind[k] }))
          .join(" · ")}
      </p>
      {conflicts.places.length > 0 && (
        <ul className="mt-1 space-y-0.5 text-xs">
          {conflicts.places.map((p, i) => (
            <li key={i} className="flex flex-wrap items-baseline gap-x-2 border-t border-slate-100 py-0.5">
              <span className="min-w-0 flex-1">
                <bdi>{p.name || t(`road.conflicts.place.${p.kind}`)}</bdi>
                {p.name && p.kind === "junction" ? ` (${t("road.conflicts.place.junction")})` : ""}
                {p.lines.length > 0 && (
                  <span className="text-slate-500">
                    {" · "}
                    <bdi>{p.lines.map((x) => names.get(x) ?? `${x + 1}`).join(", ")}</bdi>
                  </span>
                )}
              </span>
              <span className="tabular-nums">{p.n}</span>
              {onShow && (
                <button
                  type="button"
                  className="min-h-6 text-blue-700 underline"
                  onClick={() => onShow(p.lonlat)}
                >
                  {t("road.conflicts.show")}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      <p className="mt-1 text-xs text-slate-500">
        {t("road.conflicts.note", { ttc: l.ttc_s, drac: l.drac_mps2, pet: l.pet_s })}
      </p>
    </section>
  );
}

/** Purpose: one line's measures. */
function LineCard({ line }: { line: RoadLineResult }) {
  const { t } = useI18n();
  const rows: [string, string][] = [];
  if (!line.problem) {
    // With no trip run to the end there is nothing to time: the measures stay blank (Damascus bug 30).
    const ran = (line.trips_run ?? 0) > 0;
    const ifRan = (v: string) => (ran ? v : "–");
    rows.push([t("road.kpi.trips"), `${line.trips_run ?? 0} / ${line.trips ?? 0}`]);
    rows.push([
      t("road.kpi.cycle"),
      `${mins(line.planned_run_s ?? 0)} → ${ifRan(mins(line.run_cycle_s ?? 0))}`,
    ]);
    rows.push([t("road.kpi.speed"), ifRan(withUnit((line.speed_kmh ?? 0).toFixed(1), "km/h"))]);
    rows.push([t("road.kpi.punctuality"), ifRan(pct(line.punctuality ?? 1))]);
    rows.push([
      t("road.kpi.delay"),
      ifRan(`${mins(line.mean_delay_s ?? 0)} / ${mins(line.p95_delay_s ?? 0)}`),
    ]);
    rows.push([t("road.kpi.bunching"), ifRan(pct(line.bunched_share ?? 0))]);
    rows.push([t("road.kpi.lostTraffic"), ifRan(mins(line.lost_traffic_s ?? 0))]);
    rows.push([t("road.kpi.lostSignals"), ifRan(mins(line.lost_signals_s ?? 0))]);
    const d = line.dwell;
    if (d) {
      rows.push([t("road.kpi.dwell"), `${mins(d.usual_s)} / ${mins(d.mean_s)}`]);
      if (d.stop) rows.push([t("road.kpi.longestDwell"), `${mins(d.longest_s)} · ${d.stop}`]);
    }
    const e = line.energy_use;
    if (e) {
      rows.push([t("road.kpi.energy"), `${e.kwh_per_km.toFixed(2)} kWh/km · ${e.kwh.toFixed(0)} kWh`]);
      if (e.min_charge_share !== null) rows.push([t("road.kpi.lowest"), pct(e.min_charge_share)]);
      rows.push([t("road.kpi.ranOut"), String(e.ran_out)]);
    }
  }
  return (
    <section className="rounded-[10px] border border-slate-200 bg-white px-3 py-2 text-sm">
      <h3 className="flex items-center gap-2 font-semibold">
        <span className="inline-block h-3 w-3 rounded-full" style={{ background: line.color }} aria-hidden />
        {line.name}
      </h3>
      {line.problem ? (
        <p className="mt-1 text-xs text-red-700">
          {t("road.cannotRun", { problem: roadProblemText(t, line) })}
        </p>
      ) : (
        <dl className="mt-1 grid grid-cols-[1fr_auto] gap-x-3 gap-y-0.5">
          {rows.map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="text-slate-600">{k}</dt>
              <dd className="text-right tabular-nums">{v}</dd>
            </div>
          ))}
        </dl>
      )}
      {line.notes.map((n, i) => (
        <p key={i} className="mt-1 text-xs text-amber-800">
          {roadNoteText(t, n)}
        </p>
      ))}
    </section>
  );
}

/**
 * Purpose: where a run's background traffic comes from: the streets' peak values, the demand model's car trips
 * (the run picked in the Tables tab) or the uploaded car matrix, both fitted to the GIS tab's traffic counts.
 */
function BackgroundChoice({
  value,
  onChange,
  demand,
  upload,
  matrixName,
  counts,
}: {
  value: Background["source"];
  onChange: (v: Background["source"]) => void;
  /** When the picked demand run finished; undefined: no demand run is picked. */
  demand: string | null | undefined;
  upload: { zones: unknown[]; trips: unknown[]; unknown: number } | null;
  matrixName: string | null;
  counts: number;
}) {
  const { t } = useI18n();
  const uploadOk = !!upload && upload.zones.length >= 2 && upload.trips.length > 0;
  return (
    <div className="flex flex-col gap-1.5">
      <span className="caps">{t("road.bg")}</span>
      <div
        role="group"
        aria-label={t("road.bg")}
        className="seg [&>button]:min-h-11 [&>button]:min-w-0 [&>button]:py-1 [&>button]:leading-tight [&>button]:whitespace-normal"
      >
        <button type="button" aria-pressed={value === "streets"} onClick={() => onChange("streets")}>
          {t("road.bg.streets")}
        </button>
        <button
          type="button"
          aria-pressed={value === "demand"}
          disabled={demand === undefined}
          onClick={() => onChange("demand")}
        >
          {t("road.bg.demand")}
        </button>
        <button
          type="button"
          aria-pressed={value === "upload"}
          disabled={!uploadOk}
          onClick={() => onChange("upload")}
        >
          {t("road.bg.upload")}
        </button>
      </div>
      <p className="text-xs text-slate-600">
        {value === "streets"
          ? t("road.bg.streetsNote")
          : `${t(value === "demand" ? "road.bg.demandNote" : "road.bg.uploadNote", { name: matrixName ?? "" })} ${
              counts > 0 ? t("road.bg.counts", { count: counts }) : t("road.bg.noCounts")
            }`}
      </p>
      {demand === undefined && <p className="text-xs text-slate-500">{t("road.bg.noDemand")}</p>}
      {matrixName && upload && upload.unknown > 0 && (
        <p className="text-xs text-amber-800">{t("road.bg.unknownZones", { count: upload.unknown })}</p>
      )}
      {matrixName && !uploadOk && <p className="text-xs text-amber-800">{t("road.bg.noZones")}</p>}
    </div>
  );
}
