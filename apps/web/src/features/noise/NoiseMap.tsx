import { onLiveChange } from "../../collab/live";
import type { Map as MapLibreMap } from "maplibre-gl";
import { useEffect, useMemo, useRef, useState } from "react";
import { JobProgress } from "../../shell/JobProgress";
import { formatInt, tNow, useI18n } from "../../i18n/i18n";
import { loadRailEngine } from "../railways/engine";
import type { Network, RailEngineLoader } from "../railways/types";
import type { RoadRun, RoadRunsApi } from "../road-sim/api";
import type { StreetLinesDoc } from "../street-lines/saved";
import type { ScenariosDoc } from "../tables/scenarioModel";
import { type BuildingTileFetcher, drawBuildings, fetchBuildingTile, removeBuildings } from "./buildings";
import { type NoiseRunner, workerRunner } from "./engine";
import { type Design, designSources, hasLines } from "./inputs";
import { drawNoise, removeNoise } from "./mapLayer";
import { NoiseResult } from "./NoiseResult";
import { type Done, FROM_DB } from "./result";
import { type NoiseChoices, noisePreferences, type SavedNoise } from "./saved";
import { inputKey } from "../../projects/inputKey";
import { type ResultsApi, useSavedResult } from "../../projects/results";
import { SavedResultNotice } from "../../projects/SavedResultNotice";
import type { SavedPluginLine } from "../../kits/saved";
import { pluginSources } from "./sources";
import { abortable, computeNoise } from "./compute";
import { fetchPopulation, fetchPopulationOver, type PopulationFetcher } from "./population";
import { fetchHeights, type HeightsFetcher } from "./terrain";
import type { Indicator, InputLevel, NoiseBuilding, NoiseLine } from "./types";
import { paramNumber } from "../../workspace/preferences";
import { engineErrorText } from "../../i18n/engine";

export { STREET_OFF_PEAK } from "./inputs";
export { FROM_DB } from "./result";

/** How far the noise map reaches from the lines, m: the library's `noise.map_reach_m`. */
export const MAP_REACH_M = paramNumber("noise.map_reach_m", undefined);

/** The current drawing in the scenario pickers. */
const CURRENT = "current";

interface Props {
  map: MapLibreMap | null;
  streetLines: StreetLinesDoc | null;
  railway: Network | null;
  /** Cable car and ferry lines saved with the project, by plugin tool. */
  pluginLines?: Record<string, SavedPluginLine>;
  /** Project preferences: `noise.*` values replace the plugin's assumptions. */
  preferences?: Record<string, number>;
  /** Scenarios saved in the Tables tab, to compute or compare with. */
  scenarios?: ScenariosDoc | null;
  /** The project's saved road runs, for the simulated input. */
  roadRuns?: RoadRunsApi | null;
  /** The project's saved results: the noise map shows on opening, and each new one replaces it. */
  results?: ResultsApi | null;
  /** The planner may replace the saved noise map (Owners and Editors). */
  canSave?: boolean;
  /** Tests inject these. */
  runNoise?: NoiseRunner;
  loadRail?: RailEngineLoader;
  fetchTile?: BuildingTileFetcher;
  fetchTerrain?: HeightsFetcher;
  fetchPeople?: PopulationFetcher;
  /** How long to wait for a first-time WorldPop download before using the building size, ms. */
  popWaitMs?: number;
  /** How often to ask whether the WorldPop download is done, ms. */
  popPollMs?: number;
  /**
   * Whether "Screen with OpenStreetMap buildings" starts ticked. Off by default: the map is computed from the lines
   * and the terrain alone, and buildings (their screening and the residents per band) are an option.
   */
  screenBuildings?: boolean;
}

const NO_PLUGIN_LINES: Record<string, SavedPluginLine> = {};

/** Wait for a first-time WorldPop download for up to this long by default (a large country takes minutes). */
const POP_WAIT_MS = 15 * 60_000;
const POP_POLL_MS = 3_000;

/**
 * Purpose: the project's noise lines as planned: every saved street line (buses per hour from the headway in
 * the day, the tool's evening and night defaults) and every railway track (the sample trains per hour of the
 * design's mode).
 * Side effects: builds the railway design with the rail engine when there is one.
 */
export async function projectSources(
  streetLines: StreetLinesDoc | null,
  railway: Network | null,
  loadRail: RailEngineLoader,
): Promise<NoiseLine[]> {
  return (await designSources({ streetLines, railway }, "planned", loadRail)).lines;
}

/** A step of the computation under way: its text, its number of `steps`, and how far it is when known. */
interface Busy {
  kind: "busy";
  step: string;
  index: number;
  steps: number;
  fraction: number | null;
  /** While waiting for WorldPop, the planner may go on with the building size. */
  canSkip?: boolean;
}

type Status = { kind: "idle" } | Busy | Done | { kind: "error"; text: string } | { kind: "cancelled" };

/**
 * Purpose: the Noise map in the GIS tab (ADR-0038 steps N2 and N3): L_den or L_night from the street lines and
 * railway of the current design or a saved scenario, from planned, timetabled or simulated flows, screened by
 * the OSM buildings round them (over the roofs and round the ends), with first-order facade reflections and the
 * terrain, the buildings and their residents (WorldPop, else the building size) counted by the Directive's
 * reporting bands; compared to another scenario, the difference map in dB; contours and the table for export.
 * Side effects: loads buildings, terrain heights, the population grid and road runs from the API and the noise
 * and rail engines on demand; draws the noise picture and the buildings on the map while shown.
 */
export function NoiseMap({
  map,
  streetLines,
  railway,
  pluginLines = NO_PLUGIN_LINES,
  preferences,
  scenarios,
  roadRuns,
  results = null,
  canSave = false,
  runNoise = workerRunner,
  loadRail = loadRailEngine,
  fetchTile = fetchBuildingTile,
  fetchTerrain = fetchHeights,
  fetchPeople = fetchPopulation,
  popWaitMs = POP_WAIT_MS,
  popPollMs = POP_POLL_MS,
  screenBuildings = false,
}: Props) {
  const { t } = useI18n();
  const [indicator, setIndicator] = useState<Indicator>("lden");
  const [level, setLevel] = useState<InputLevel>("planned");
  const [mainId, setMainId] = useState(CURRENT);
  const [otherId, setOtherId] = useState("");
  const [runIds, setRunIds] = useState<[string, string]>(["", ""]);
  const [runs, setRuns] = useState<RoadRun[] | null>(null);
  const [withBuildings, setWithBuildings] = useState(screenBuildings);
  const [withTerrain, setWithTerrain] = useState(true);
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  // The run under way: aborting it cancels the run; `skip` ends the wait for WorldPop.
  const run = useRef<{ abort: AbortController; skip: AbortController } | null>(null);
  const progressRef = useRef<HTMLDivElement>(null);

  const saved = scenarios?.scenarios ?? [];
  const design = (id: string): { name: string; design: Design } | null => {
    if (id === CURRENT) return { name: t("noise.currentDesign"), design: { streetLines, railway } };
    const s = saved.find((x) => x.id === id);
    return s ? { name: s.name, design: { streetLines: s.streetLines, railway: s.railway } } : null;
  };
  const main = design(mainId) ?? design(CURRENT)!;
  const other = otherId ? design(otherId) : null;
  // Cable car and ferry lines are saved with the project, not with a scenario: they belong to the current design.
  const pointsOf = (id: string | null) => (id === CURRENT ? pluginSources(pluginLines) : []);
  const mainPoints = pointsOf(design(mainId) ? mainId : CURRENT);
  const otherPoints = other ? pointsOf(otherId) : [];
  const ready =
    hasLines(main.design) ||
    mainPoints.length > 0 ||
    (!!other && (hasLines(other.design) || otherPoints.length > 0));
  const missingRun = level === "simulated" && (!runIds[0] || (!!other && !runIds[1]));

  useEffect(
    () => () => {
      run.current?.abort.abort();
      if (map) {
        removeNoise(map);
        removeBuildings(map);
      }
    },
    [map],
  );

  // What the noise map is worked out from: the choices above and the designs, plugin lines and noise
  // preferences they use. A saved map worked out from other inputs is out of date.
  const choices: NoiseChoices = { level, mainId, otherId, runIds, withBuildings, withTerrain };
  const choicesKey = JSON.stringify(choices);
  const noisePrefs = JSON.stringify(noisePreferences(preferences));
  const otherDesign = other?.design ?? null;
  const inputs = useMemo(
    () =>
      inputKey({
        choices: JSON.parse(choicesKey) as NoiseChoices,
        main: main.design,
        other: otherDesign,
        plugins: mainPoints.length || otherPoints.length ? pluginLines : null,
        prefs: noisePrefs,
      }),
    // The designs are the saved documents, the same objects until they change.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the designs are the saved documents, and only whether plugin lines have points matters
    [
      choicesKey,
      main.design.streetLines,
      main.design.railway,
      otherDesign?.streetLines,
      otherDesign?.railway,
      pluginLines,
      noisePrefs,
    ],
  );
  const kept = useSavedResult<SavedNoise>(results, "noise", inputs, canSave);
  // The noise map saved with the project shows on opening, with the choices it was worked out with, until the
  // planner recalculates it. One a teammate saves for the same inputs while it is open replaces the saved one shown.
  const shownSaved = useRef<SavedNoise | null | undefined>(undefined);
  useEffect(() => {
    const s = kept.saved;
    if (!s || shownSaved.current === s.value) return;
    const first = shownSaved.current === undefined;
    const before = shownSaved.current;
    shownSaved.current = s.value;
    if (!(status.kind === "idle" || (!first && before && status === before.result))) return;
    const c = s.value.choices;
    setLevel(c.level);
    setMainId(c.mainId);
    setOtherId(c.otherId);
    setRunIds(c.runIds);
    setWithBuildings(c.withBuildings);
    setWithTerrain(c.withTerrain);
    setStatus(s.value.result);
  }, [kept.saved, status]);

  // The finished road runs, once the simulated input is chosen.
  useEffect(() => {
    if (level !== "simulated" || runs || !roadRuns) return;
    let live = true;
    roadRuns
      .list()
      .then((list) => live && setRuns(list.filter((r) => r.status === "done")))
      .catch(() => live && setRuns([]));
    return () => {
      live = false;
    };
  }, [level, runs, roadRuns]);

  // Draw the result for the indicator shown: the difference when comparing, else the noise bands.
  useEffect(() => {
    if (!map) return;
    if (status.kind !== "done" || !status.main.view.image) {
      if (status.kind !== "busy") {
        removeNoise(map);
        removeBuildings(map);
      }
      return;
    }
    const img = status.main.view.image;
    const pixels = status.difference ? status.difference.pixels[indicator] : status.main.images?.[indicator];
    if (!pixels) return;
    drawNoise(map, { pixels, width: img.width, height: img.height, coordinates: img.coordinates });
    if (status.difference) removeBuildings(map);
    else
      drawBuildings(map, status.buildings, status.main.view.building_levels, indicator, FROM_DB[indicator]);
  }, [map, status, indicator]);

  // Bring the progress bar, then the result, into view: they appear below the fold of a long panel.
  useEffect(() => {
    if (status.kind === "busy" || status.kind === "done")
      progressRef.current?.nextElementSibling?.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
  }, [status.kind]);

  async function compute() {
    const abort = new AbortController();
    const skip = new AbortController();
    run.current?.abort.abort();
    run.current = { abort, skip };
    const signal = abort.signal;
    // The fingerprint of what this run works from, kept with its result.
    const runInputs = inputs;
    const runChoices = choices;
    let at = { index: 0, steps: 1 };
    const step = (text: string, extra: Partial<Busy> = {}) => {
      signal.throwIfAborted();
      setStatus({ kind: "busy", step: text, index: at.index, steps: at.steps, fraction: null, ...extra });
    };
    const progress = (done: number, total: number) =>
      setStatus((s) =>
        s.kind === "busy" && !signal.aborted ? { ...s, fraction: total ? done / total : null } : s,
      );
    try {
      const done = await computeNoise(
        {
          main: { ...main, points: mainPoints },
          other: other ? { ...other, points: otherPoints } : null,
          level,
          withBuildings,
          withTerrain,
          preferences,
        },
        {
          loadRail,
          fetchTile,
          fetchTerrain,
          runNoise,
          roadRun: async (side) => {
            const runId = runIds[side];
            if (!roadRuns || !runId) return null;
            const r = runs?.find((x) => x.id === runId);
            const [scenario, replay] = await Promise.all([roadRuns.scenario(runId), roadRuns.replay(runId)]);
            return {
              name: r ? runLabel(r) : runId,
              scenario,
              replay,
              params: r?.params ?? replaySpan(replay),
            };
          },
          people: waitForPeople,
          signal,
          step: (text, index, steps) => {
            at = { index, steps };
            step(text);
          },
          progress,
        },
      );
      if ("error" in done) {
        setStatus({ kind: "error", text: done.error });
        return;
      }
      setStatus(done);
      // Saved with the project, replacing the one before, so it shows again next time.
      kept.save({ result: done, choices: runChoices }, runInputs);
    } catch (err) {
      if (signal.aborted) setStatus({ kind: "cancelled" });
      else setStatus({ kind: "error", text: engineErrorText(err) });
    } finally {
      if (run.current?.abort === abort) run.current = null;
    }

    /**
     * WorldPop's grid; while the server downloads a country for the first time, ask again until it is
     * there, showing how far the download is, until `popWaitMs` passes or the planner skips the wait.
     */
    async function waitForPeople(box: [number, number, number, number], near: NoiseBuilding[]) {
      const until = Date.now() + popWaitMs;
      for (;;) {
        const a = await abortable(fetchPopulationOver(box, near, fetchPeople), signal);
        signal.throwIfAborted();
        if (a.status !== "loading" || skip.signal.aborted || Date.now() >= until) return a;
        const p = a.progress;
        const mb = (b: number) => formatInt(Math.round(b / 1e6));
        step(
          p?.totalBytes
            ? tNow("noise.popWaiting", {
                countries: a.countries.join(", "),
                received: mb(p.receivedBytes),
                total: mb(p.totalBytes),
              })
            : tNow("noise.popWaitingUnknown", {
                countries: a.countries.join(", "),
                received: mb(p?.receivedBytes ?? 0),
              }),
          { fraction: p?.totalBytes ? p.receivedBytes / p.totalBytes : null, canSkip: true },
        );
        await new Promise<void>((resolve) => {
          // A ping of the live connection that the population changed asks again at once.
          const stopPing = onLiveChange("population", () => go());
          const t = setTimeout(() => go(), popPollMs);
          const go = () => {
            clearTimeout(t);
            stopPing();
            resolve();
          };
          signal.addEventListener("abort", go, { once: true });
          skip.signal.addEventListener("abort", go, { once: true });
        });
        signal.throwIfAborted();
        if (skip.signal.aborted) return a;
      }
    }
  }

  const select = "min-h-10 w-full rounded border border-slate-300 bg-white px-2 text-xs";
  const runPicker = (side: 0 | 1, label: string) => (
    <label className="flex flex-col gap-1 text-xs text-slate-600">
      {label}
      <select
        className={select}
        value={runIds[side]}
        onChange={(e) =>
          setRunIds((ids) => (side === 0 ? [e.target.value, ids[1]] : [ids[0], e.target.value]))
        }
      >
        <option value="">{t("noise.chooseRun")}</option>
        {(runs ?? []).map((r) => (
          <option key={r.id} value={r.id}>
            {runLabel(r)}
          </option>
        ))}
      </select>
    </label>
  );
  return (
    <section className="flex flex-col gap-2" aria-label={t("noise.map")}>
      <h3 className="text-xs font-semibold tracking-wider text-slate-500 uppercase">{t("noise.map")}</h3>
      <p className="text-xs text-slate-600">{t("noise.mapIntro")}</p>
      <div
        role="radiogroup"
        aria-label={t("noise.mapIndicator")}
        className="flex rounded border border-slate-300 bg-slate-50 p-0.5"
      >
        {(
          [
            ["lden", t("noise.lden")],
            ["lnight", "L_night"],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="radio"
            aria-checked={indicator === id}
            onClick={() => setIndicator(id)}
            className={`flex-1 rounded px-1 py-1 text-xs ${indicator === id ? "bg-white font-semibold shadow" : "text-slate-600"}`}
          >
            {label}
          </button>
        ))}
      </div>
      <label className="flex flex-col gap-1 text-xs text-slate-600">
        {t("noise.scenario")}
        <select className={select} value={mainId} onChange={(e) => setMainId(e.target.value)}>
          <option value={CURRENT}>{t("noise.currentDesign")}</option>
          {saved.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1 text-xs text-slate-600">
        {t("noise.compareTo")}
        <select className={select} value={otherId} onChange={(e) => setOtherId(e.target.value)}>
          <option value="">{t("noise.noComparison")}</option>
          {[{ id: CURRENT, name: t("noise.currentDesign") }, ...saved]
            .filter((s) => s.id !== mainId)
            .map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
        </select>
      </label>
      <fieldset className="flex flex-col gap-1">
        <legend className="pb-1 text-xs text-slate-600">{t("noise.inputLevel")}</legend>
        {(["planned", "timetabled", "simulated"] as const).map((l) => (
          <label key={l} className="flex items-center gap-2 text-xs">
            <input type="radio" name="noise-input-level" checked={level === l} onChange={() => setLevel(l)} />
            {t(`noise.level.${l}`)}
          </label>
        ))}
      </fieldset>
      {level === "simulated" && (
        <div className="flex flex-col gap-2 rounded border border-slate-200 p-2">
          <p className="text-xs text-slate-600">{t("noise.simulatedIntro")}</p>
          {!roadRuns || (runs && !runs.length) ? (
            <p className="text-xs text-slate-500">{t("noise.noRuns")}</p>
          ) : (
            <>
              {runPicker(0, other ? t("noise.runFor", { name: main.name }) : t("noise.run"))}
              {other && runPicker(1, t("noise.runFor", { name: other.name }))}
            </>
          )}
        </div>
      )}
      <label className="flex items-center gap-2 text-xs">
        <input type="checkbox" checked={withBuildings} onChange={(e) => setWithBuildings(e.target.checked)} />
        {t("noise.screen")}
      </label>
      <label className="flex items-center gap-2 text-xs">
        <input type="checkbox" checked={withTerrain} onChange={(e) => setWithTerrain(e.target.checked)} />
        {t("noise.terrain")}
      </label>
      <button
        type="button"
        className="btn min-h-10"
        disabled={!ready || missingRun || status.kind === "busy"}
        onClick={() => void compute()}
      >
        {t(status.kind === "done" ? "noise.computeAgain" : "noise.compute")}
      </button>
      {!ready && <p className="text-xs text-slate-500">{t("noise.drawFirst")}</p>}
      {status.kind === "done" && kept.saved?.value.result === status && kept.state && (
        <SavedResultNotice
          state={kept.state}
          computedAt={kept.saved.computedAt}
          onRecalculate={ready && !missingRun ? () => void compute() : null}
          error={kept.error}
        />
      )}
      {/* The bar and then the result sit below the options: keep them in view when a run starts and ends. */}
      <div ref={progressRef} className="contents" />
      {status.kind === "busy" && (
        <JobProgress
          label={t("noise.map")}
          step={status.step}
          index={status.index}
          steps={status.steps}
          fraction={status.fraction}
          onCancel={() => run.current?.abort.abort()}
          skipLabel={status.canSkip ? t("noise.popSkip") : undefined}
          onSkip={() => run.current?.skip.abort()}
        />
      )}
      {status.kind === "cancelled" && <p className="text-xs text-slate-600">{t("noise.cancelled")}</p>}
      {status.kind === "error" && (
        <p className="rounded bg-red-50 px-2 py-1 text-xs text-red-700">{status.text}</p>
      )}
      {status.kind === "done" && <NoiseResult result={status} indicator={indicator} />}
    </section>
  );
}

/** Purpose: a road run in the picker: when it ran and its period. */
function runLabel(r: RoadRun): string {
  const hh = (s: number) =>
    `${String(Math.floor(s / 3600) % 24).padStart(2, "0")}:${String(Math.floor((s % 3600) / 60)).padStart(2, "0")}`;
  const when = new Date(r.finishedAt ?? r.createdAt).toLocaleString(undefined, {
    dateStyle: "short",
    timeStyle: "short",
  });
  return tNow("noise.runLabel", { when, from: hh(r.params.from_s), to: hh(r.params.to_s) });
}

/** Purpose: the period a replay covers, for a run whose settings are not in the list. */
function replaySpan(r: { begin: number; frames: number; frame_s: number }) {
  return { from_s: r.begin, to_s: r.begin + Math.max(0, r.frames - 1) * r.frame_s };
}
