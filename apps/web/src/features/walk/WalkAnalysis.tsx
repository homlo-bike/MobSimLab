import type { Map as MapLibreMap } from "maplibre-gl";
import { useEffect, useMemo, useRef, useState } from "react";
import { formatInt, hasMessage, tNow, useI18n } from "../../i18n/i18n";
import type { MessageKey } from "../../i18n/messages";
import {
  fetchPopulation,
  fetchPopulationOver,
  type PopulationFetcher,
  type PopulationSource,
} from "../noise/population";
import { buildRailView, loadRailEngine } from "../railways/engine";
import { useHeldWhileHidden } from "../../shell/usePageVisible";
import type { Network, RailEngineLoader } from "../railways/types";
import { fetchWalkTile, loadWalkEngine } from "../street-lines/engine";
import { fetchGroundHeights, type HeightFetcher } from "../journey-planner/heights";
import type { StreetLinesDoc } from "../street-lines/saved";
import { JobProgress } from "../../shell/JobProgress";
import { hashText, inputKey } from "../../projects/inputKey";
import { type ResultsApi, useSavedResult } from "../../projects/results";
import { SavedResultNotice } from "../../projects/SavedResultNotice";
import { drawWalk, type GapPoint, removeWalk, type SpacingPair } from "./mapLayer";
import {
  BAND_COLORS,
  frequentHeadwayMin,
  frequentStops,
  gapCellM,
  MAX_MINUTES,
  MAX_WALK_TILES,
  maxWalkSideKm,
  MIN_MINUTES,
  mergeNetworks,
  peopleDemand,
  type ProjectLine,
  type ProjectNetwork,
  railNetwork,
  ruleMinutes,
  stopPoints,
  streetNetwork,
  studyArea,
  stopTiles,
  walkSettings,
} from "./model";
import { ownSpacing, spacingRange } from "./spacingChecks";
import type {
  CatchmentGeoJson,
  CoverageResult,
  JunctionSignals,
  LonLat,
  SpacingResult,
  WalkEngine,
  WalkEngineLoader,
  WalkTileFetcher,
} from "./types";
import { engineErrorText } from "../../i18n/engine";
import { withUnit } from "../../i18n/units";

interface Props {
  map: MapLibreMap | null;
  streetLines: StreetLinesDoc | null;
  railway: Network | null;
  /** The planner's junction setup: signalised crossings add `walk.crossing_delay_s` where lights are set. */
  junctions?: readonly { nodes: number[]; signals?: boolean }[];
  /** Project preferences: `analysis.walk_rule_minutes`, `demand.walk_speed_kmh`, `walk.crossing_delay_s`. */
  preferences?: Record<string, number>;
  /** The project's saved results: the coverage and the stop spacing show on opening, each new one replaces them. */
  results?: ResultsApi | null;
  /** The planner may replace the saved results (Owners and Editors). */
  canSave?: boolean;
  /** Tests inject these. */
  loadWalk?: WalkEngineLoader;
  loadRail?: RailEngineLoader;
  fetchTile?: WalkTileFetcher;
  fetchPeople?: PopulationFetcher;
  fetchHeights?: HeightFetcher;
}

const NO_JUNCTIONS: readonly { nodes: number[]; signals?: boolean }[] = [];

/** Gaps listed and drawn. */
const GAPS = 10;

/** Size of the squares the walk network takes its ground heights in, m: the resolution of Copernicus GLO-30. */
const HEIGHT_CELL_M = 30;

/** Walk tiles fetched at once. */
const TILE_FETCHES = 6;

/** Points asked for heights in one request (the API takes up to 20,000). */
const HEIGHTS_PER_REQUEST = 5000;

/** A finished walk coverage, as shown and as saved with the project. */
interface CoverageDone {
  kind: "done";
  minutes: number;
  result: CoverageResult;
  catchment: CatchmentGeoJson;
  people: PopulationSource | null;
  notes: string[];
  /**
   * The frequent-only coverage (ITDP People Near Frequent Transit): the longest all-day headway that counts,
   * min, and how many stops a frequent line serves; the share is `result.groups[1]` when that is above 0.
   * Absent in coverages saved before it was worked out.
   */
  frequent?: { headwayMin: number; stops: number };
}

/** The saved walk coverage with the step-free choice it was worked out with. */
interface SavedCoverage {
  coverage: CoverageDone;
  stepFree: boolean;
}

type Coverage =
  | { kind: "idle" }
  /** Step `index` of `steps`, `fraction` of the way through it (null when it cannot say). */
  | { kind: "busy"; step: string; index: number; steps: number; fraction: number | null }
  | CoverageDone
  | { kind: "error"; text: string };

/** Spacing of one direction of a line. */
interface LineSpacing {
  line: ProjectLine;
  direction: number;
  result: SpacingResult;
}

/**
 * Purpose: the walk coverage, its gaps and the stop spacing in the GIS tab (ADR-0035 §5–§6 on the project's
 * own lines): how much of the area round the saved street lines and railway stations is within the walk
 * rule (15 minutes by default) along streets and footpaths, the largest places beyond it, and the distance
 * between consecutive stops against the mode's usual range.
 * Side effects: loads the walk tiles and the population grid from the API on demand; draws the walk
 * network, the gaps and the flagged stop pairs on the map while shown.
 */
export function WalkAnalysis({
  map,
  streetLines,
  railway,
  preferences,
  junctions = NO_JUNCTIONS,
  loadWalk = loadWalkEngine,
  loadRail = loadRailEngine,
  fetchTile = fetchWalkTile,
  fetchPeople = fetchPopulation,
  fetchHeights = fetchGroundHeights,
  results = null,
  canSave = false,
}: Props) {
  const { t } = useI18n();
  const [minutes, setMinutes] = useState(() => ruleMinutes(preferences));
  const [stepFree, setStepFree] = useState(false);
  const [onMap, setOnMap] = useState(true);
  const [coverage, setCoverage] = useState<Coverage>({ kind: "idle" });
  const [rail, setRail] = useState<ProjectNetwork>({ stops: [], lines: [] });
  const [spacing, setSpacing] = useState<LineSpacing[] | null>(null);
  // The engine with the walk network of the last calculation (on-foot distances for the spacing).
  const engine = useRef<WalkEngine | null>(null);
  // Bumped by every run and by Cancel: a run that is no longer the latest stops at its next step.
  const runId = useRef(0);
  const [graphVersion, setGraphVersion] = useState(0);

  // The railway's stations where they are built (the rail engine places them).
  const railKey = JSON.stringify(railway ?? null);
  // Not built again for each save made in another tab while this page is in the background: once, when shown.
  const shownKey = useHeldWhileHidden(railKey);
  useEffect(() => {
    let live = true;
    const shown = JSON.parse(shownKey) as Network | null;
    if (!shown?.stations.length) {
      setRail({ stops: [], lines: [] });
      return;
    }
    void buildRailView(shown, loadRail)
      .then((view) => {
        if (live) setRail(railNetwork(shown, view));
      })
      .catch(() => live && setRail({ stops: [], lines: [] }));
    return () => {
      live = false;
    };
  }, [shownKey, loadRail]);

  const streetKey = JSON.stringify(streetLines ?? null);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `streetKey` stands for the street lines
  const network = useMemo(() => mergeNetworks(streetNetwork(streetLines), rail), [streetKey, rail]);
  const names = useMemo(() => new Map(network.stops.map((s) => [s.id, s])), [network]);

  // What the coverage and the spacing are worked out from: the lines and stations, the walk settings, the
  // walk rule and the lights set at junctions. Saved results worked out from other inputs are out of date.
  const lights = junctions
    .filter((j) => typeof j.signals === "boolean")
    .map((j) => `${[...j.nodes].sort((a, b) => a - b).join(",")}:${j.signals}`)
    .sort();
  const linesKey = useMemo(() => hashText(`${streetKey}\n${railKey}`), [streetKey, railKey]);
  const limitNow = Math.min(MAX_MINUTES, Math.max(MIN_MINUTES, Math.round(minutes)));
  const coverageInputs = inputKey({
    lines: linesKey,
    settings: walkSettings(preferences, stepFree),
    minutes: limitNow,
    frequent: frequentHeadwayMin(preferences),
    // Lights at junctions change walk times (not distances): only the coverage depends on them.
    ...(lights.length ? { junctions: lights } : {}),
  });
  // Spacing is measured in metres, so the slope term does not change it.
  const spacingInputs = inputKey({
    lines: linesKey,
    settings: { ...walkSettings(preferences, stepFree), walk_slope_k: undefined },
    // The project's own stop spacing ranges (Project preferences → Design rules); absent when it set none.
    spacing: ownSpacing(preferences),
  });
  const keptCoverage = useSavedResult<SavedCoverage>(results, "walk-coverage", coverageInputs, canSave);
  const keptSpacing = useSavedResult<LineSpacing[]>(results, "stop-spacing", spacingInputs, canSave);
  // The saved coverage shows on opening with its walk rule and step-free choice, until it is worked out again.
  // One a teammate saves for the same inputs while it is open replaces the saved one shown.
  const shownSaved = useRef<SavedCoverage | null | undefined>(undefined);
  useEffect(() => {
    const s = keptCoverage.saved;
    if (!s || shownSaved.current === s.value) return;
    const before = shownSaved.current;
    shownSaved.current = s.value;
    if (!(coverage.kind === "idle" || (before && coverage === before.coverage))) return;
    setMinutes(s.value.coverage.minutes);
    setStepFree(s.value.stepFree);
    setCoverage(s.value.coverage);
  }, [keptCoverage.saved, coverage]);

  useEffect(
    () => () => {
      engine.current?.dispose();
      engine.current = null;
      if (map) removeWalk(map);
    },
    [map],
  );

  // Stop spacing: along each direction, and on foot once a walk network is loaded.
  useEffect(() => {
    let live = true;
    if (!network.lines.length) {
      setSpacing([]);
      return;
    }
    // Without the walk network of a run, the stop spacing saved on foot stays while it matches.
    if (!engine.current && keptSpacing.state === "current" && keptSpacing.saved) {
      setSpacing(keptSpacing.saved.value);
      return;
    }
    if (!keptSpacing.loaded) return;
    const settings = walkSettings(preferences, stepFree);
    const onFoot = engine.current !== null;
    const keyNow = spacingInputs;
    void (async () => {
      const own = engine.current ? null : await loadWalk();
      const e = engine.current ?? own!;
      try {
        const out: LineSpacing[] = [];
        for (const line of network.lines) {
          const g = spacingRange(line.mode, preferences);
          for (const [i, d] of line.directions.entries()) {
            const stops = d.stops.flatMap((id) => {
              const s = names.get(id);
              return s ? [{ id, lon: s.lonlat[0], lat: s.lonlat[1] }] : [];
            });
            if (stops.length < 2) continue;
            const result = await e.spacing({
              stops,
              route: d.route,
              guidance_m: g,
              settings,
            });
            out.push({ line, direction: i, result });
          }
        }
        if (live) {
          setSpacing(out);
          // Spacing on foot needs the walk network of a run: saved, so it shows again without one.
          if (onFoot) keptSpacing.save(out, keyNow);
        }
      } catch {
        if (live) setSpacing([]);
      } finally {
        own?.dispose();
      }
    })();
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `spacingInputs` stands for the preferences and step-free choice; a result this effect saves does not start it again
  }, [network, names, graphVersion, loadWalk, keptSpacing.loaded, keptSpacing.state, spacingInputs]);

  const gaps: GapPoint[] = useMemo(
    () =>
      coverage.kind === "done"
        ? coverage.result.uncovered.slice(0, GAPS).map((u, i) => ({
            lonlat: [u.lon, u.lat] as LonLat,
            rank: i + 1,
            minutes: u.nearest === null ? null : u.nearest / 60,
          }))
        : [],
    [coverage],
  );
  const pairs: SpacingPair[] = useMemo(
    () =>
      (spacing ?? []).flatMap((s) =>
        s.result.segments.flatMap((g) => {
          const a = names.get(g.from);
          const b = names.get(g.to);
          return a && b && g.flag ? [{ from: a.lonlat, to: b.lonlat, flag: g.flag }] : [];
        }),
      ),
    [spacing, names],
  );

  // Draw what is calculated while the map layer is on.
  useEffect(() => {
    if (!map) return;
    if (!onMap) {
      removeWalk(map);
      return;
    }
    drawWalk(map, {
      catchment: coverage.kind === "done" ? coverage.catchment : null,
      gaps,
      spacing: pairs,
    });
  }, [map, onMap, coverage, gaps, pairs]);

  async function compute() {
    const limit = Math.min(MAX_MINUTES, Math.max(MIN_MINUTES, Math.round(minutes)));
    const id = ++runId.current;
    const runInputs = coverageInputs;
    const alive = () => id === runId.current;
    // Five steps: the stops, the street tiles (counted), the ground heights, the population, the coverage itself.
    const busy = (index: number, step: string, fraction: number | null = null) =>
      setCoverage({ kind: "busy", step, index, steps: 5, fraction });
    try {
      busy(1, tNow("walk.collecting"));
      const stops = network.stops;
      if (!stops.length) {
        setCoverage({ kind: "error", text: tNow("walk.drawFirst") });
        return;
      }
      const settings = walkSettings(preferences, stepFree);
      const reach = (limit / 60) * settings.walk_speed_kmh * 1000;
      const area = studyArea(stops, reach)!;
      const tiles = stopTiles(stops, reach);
      if (tiles.length > MAX_WALK_TILES) {
        setCoverage({
          kind: "error",
          text: tNow("walk.tooLarge", {
            tiles: tiles.length,
            max: MAX_WALK_TILES,
            km: maxWalkSideKm((area[1] + area[3]) / 2),
          }),
        });
        return;
      }
      const e = await loadWalk();
      try {
        // A few tiles at a time (a city-wide network needs a hundred or more), added in their order.
        let done = 0;
        busy(2, tNow("walk.loadingTiles", { done, count: tiles.length }), 0);
        const osm: string[] = new Array(tiles.length);
        let next = 0;
        const worker = async () => {
          while (next < tiles.length && alive()) {
            const i = next++;
            const [x, y] = tiles[i]!;
            osm[i] = await fetchTile(x, y);
            done++;
            if (alive())
              busy(2, tNow("walk.loadingTiles", { done, count: tiles.length }), done / tiles.length);
          }
        };
        await Promise.all(Array.from({ length: Math.min(TILE_FETCHES, tiles.length) }, worker));
        if (!alive()) return e.dispose();
        for (const xml of osm) await e.addOsm(xml);
        await e.setJunctions(
          junctions.flatMap((j): JunctionSignals[] =>
            typeof j.signals === "boolean" ? [{ nodes: [...j.nodes], signals: j.signals }] : [],
          ),
        );
        await e.build();
        if (!alive()) return e.dispose();
      } catch (err) {
        e.dispose();
        throw err;
      }
      engine.current?.dispose();
      engine.current = e;
      setGraphVersion((v) => v + 1);

      const notes: string[] = [];
      // Ground heights, so walks up to a stop take longer than walks down (journey.walk_slope_k; 0: flat).
      if (settings.walk_slope_k > 0) {
        const cells = await e.heightCells(HEIGHT_CELL_M);
        try {
          const heights: (number | null)[] = [];
          for (let i = 0; i < cells.length; i += HEIGHTS_PER_REQUEST) {
            if (!alive()) return;
            busy(3, tNow("walk.loadingHeights"), i / cells.length);
            const z = await fetchHeights(cells.slice(i, i + HEIGHTS_PER_REQUEST));
            for (const h of z) heights.push(typeof h === "number" && Number.isFinite(h) ? h : null);
          }
          if (!alive()) return;
          await e.setHeights(HEIGHT_CELL_M, heights);
          if (cells.length && heights.every((h) => h === null))
            notes.push(tNow("walk.heightsUnavailable", { reason: tNow("walk.heightsNoData") }));
        } catch (err) {
          notes.push(tNow("walk.heightsUnavailable", { reason: engineErrorText(err) }));
        }
      }
      let people: PopulationSource | null = null;
      let demand = null;
      busy(4, tNow("walk.loadingPopulation"));
      try {
        // In pieces: a city-wide area is wider than the API's 0.3° for one request.
        const a = await fetchPopulationOver(area, null, fetchPeople);
        if (a.status === "ready") {
          demand = peopleDemand(a.grid, area, gapCellM(preferences));
          people = a.source;
          if (!demand.length) demand = null;
        } else if (a.status === "loading")
          notes.push(tNow("walk.popDownloading", { countries: a.countries.join(", ") }));
        else notes.push(tNow("walk.popUnavailable", { reason: a.reason }));
      } catch (err) {
        notes.push(tNow("walk.popUnavailable", { reason: engineErrorText(err) }));
      }
      if (!demand) people = null;
      if (!alive()) return;

      busy(5, tNow("walk.computing"));
      await new Promise((r) => setTimeout(r, 30));
      const points = stopPoints(stops);
      // The same walk limit to the stops of frequent lines only, as a second group (none when no line is frequent).
      const headwayMax = frequentHeadwayMin(preferences);
      const frequentIds = new Set(frequentStops(network, headwayMax));
      const frequentIdx = points.flatMap((p, i) => (frequentIds.has(p.id) ? [i] : []));
      const result = await e.coverage({
        stops: points,
        groups: [
          {
            label: withUnit(limit, "min"),
            stops: points.map((_, i) => i),
            metric: "time",
            limit: limit * 60,
          },
          ...(frequentIdx.length
            ? [
                {
                  label: `frequent ≤ ${withUnit(headwayMax, "min")}`,
                  stops: frequentIdx,
                  metric: "time" as const,
                  limit: limit * 60,
                },
              ]
            : []),
        ],
        demand,
        study_area: area,
        settings,
        list_uncovered: GAPS,
        street_cells_m: demand ? null : gapCellM(preferences),
      });
      const catchment = await e.catchment(points, limit, settings);
      if (result.stops_off_network.length)
        notes.push(
          tNow("walk.offNetwork", {
            stops: result.stops_off_network.map((id) => names.get(id)?.name ?? id).join(", "),
          }),
        );
      if (!alive()) return;
      const done: CoverageDone = {
        kind: "done",
        minutes: limit,
        result,
        catchment,
        people,
        notes,
        frequent: { headwayMin: headwayMax, stops: frequentIdx.length },
      };
      setCoverage(done);
      keptCoverage.save({ coverage: done, stepFree }, runInputs);
    } catch (err) {
      if (alive()) setCoverage({ kind: "error", text: engineErrorText(err) });
    }
  }
  const cancel = () => {
    runId.current++;
    setCoverage({ kind: "idle" });
  };

  const flyTo = (at: LonLat) => map?.flyTo({ center: at, zoom: Math.max(map.getZoom(), 15.5) });
  const hasStops = network.stops.length > 0;
  const pct = (v: number) => (Math.round(v * 1000) / 10).toLocaleString();
  const r = coverage.kind === "done" ? coverage.result : null;
  const byPeople = r?.demand_kind === "points";

  return (
    <div className="flex flex-col gap-5">
      <section className="flex flex-col gap-2" aria-label={t("walk.title")}>
        {/* Its title is the button that opens it (workspace). */}
        <p className="text-xs text-slate-600">{t("walk.intro")}</p>
        <label className="flex items-center justify-between gap-2 text-xs">
          {t("walk.minutes")}
          <input
            type="number"
            min={MIN_MINUTES}
            max={MAX_MINUTES}
            step={1}
            value={minutes}
            onChange={(e) => setMinutes(Number(e.target.value))}
            className="w-20 rounded border border-slate-300 px-2 py-1 text-end tabular-nums"
          />
        </label>
        <label className="flex items-center gap-2 text-xs">
          <input type="checkbox" checked={stepFree} onChange={(e) => setStepFree(e.target.checked)} />
          {t("walk.stepFree")}
        </label>
        <button
          type="button"
          className="btn min-h-10"
          disabled={!hasStops || coverage.kind === "busy"}
          onClick={() => void compute()}
        >
          {t(coverage.kind === "done" ? "walk.computeAgain" : "walk.compute")}
        </button>
        {!hasStops && <p className="text-xs text-slate-500">{t("walk.drawFirst")}</p>}
        {coverage.kind === "busy" && (
          <JobProgress
            label={t("walk.title")}
            step={coverage.step}
            index={coverage.index}
            steps={coverage.steps}
            fraction={coverage.fraction}
            onCancel={cancel}
          />
        )}
        {coverage.kind === "error" && (
          <p className="rounded bg-red-50 px-2 py-1 text-xs text-red-700">{coverage.text}</p>
        )}
        {coverage.kind === "done" &&
          keptCoverage.saved?.value.coverage === coverage &&
          keptCoverage.state && (
            <SavedResultNotice
              state={keptCoverage.state}
              computedAt={keptCoverage.saved.computedAt}
              onRecalculate={hasStops ? () => void compute() : null}
              error={keptCoverage.error}
            />
          )}
        {coverage.kind === "done" && r && (
          <>
            <p className="rounded bg-blue-50 px-2 py-1.5 text-sm text-blue-950" role="status">
              {byPeople
                ? t("walk.headlinePeople", {
                    share: pct(r.share),
                    total: formatInt(Math.round(r.total)),
                    minutes: coverage.minutes,
                  })
                : t("walk.headlineStreets", { share: pct(r.share), minutes: coverage.minutes })}
            </p>
            {coverage.frequent && (
              <p className="text-xs text-slate-700">
                {coverage.frequent.stops > 0
                  ? t(byPeople ? "walk.frequentPeople" : "walk.frequentStreets", {
                      share: pct(r.groups[1]?.share ?? 0),
                      headway: coverage.frequent.headwayMin,
                      minutes: coverage.minutes,
                    })
                  : t("walk.frequentNone", { headway: coverage.frequent.headwayMin })}
              </p>
            )}
            <p className="text-xs text-slate-600">{t("walk.crowFlies", { share: pct(r.buffer_share) })}</p>
            <table className="w-full text-xs" aria-label={t("walk.bands")}>
              <thead>
                <tr className="text-start text-slate-500">
                  <th className="text-start font-normal">{t("walk.bands")}</th>
                  <th className="text-end font-normal">{t(byPeople ? "walk.residents" : "walk.streets")}</th>
                </tr>
              </thead>
              <tbody>
                {r.minutes_bands.map((b) => (
                  <tr key={b.from_min} className="border-t border-slate-100">
                    <td className="flex items-center gap-1.5">
                      <span
                        className="inline-block h-2.5 w-2.5 rounded-sm"
                        style={{
                          background: BAND_COLORS[Math.min(BAND_COLORS.length - 1, b.from_min / 5)],
                        }}
                      />
                      {b.to_min === null
                        ? t("walk.bandOver", { from: b.from_min })
                        : t("walk.band", { from: b.from_min, to: b.to_min })}
                    </td>
                    <td className="text-end tabular-nums">
                      {r.total > 0 ? `${pct(b.demand / r.total)} %` : "–"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <h4 className="mt-1 text-xs font-semibold text-slate-700">{t("walk.gaps")}</h4>
            {gaps.length === 0 ? (
              <p className="text-xs text-slate-600">{t("walk.noGaps")}</p>
            ) : (
              <>
                <p className="text-xs text-slate-600">
                  {t(byPeople ? "walk.gapsIntro" : "walk.gapsIntroStreets")}
                </p>
                <ol className="flex flex-col gap-1">
                  {gaps.map((g, i) => {
                    const u = r.uncovered[i]!;
                    return (
                      <li key={g.rank}>
                        <button
                          type="button"
                          onClick={() => flyTo(g.lonlat)}
                          className="flex w-full items-center gap-2 rounded border border-slate-200 px-2 py-1.5 text-start text-xs hover:border-blue-700"
                        >
                          <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-red-600 text-[11px] font-semibold text-white">
                            {g.rank}
                          </span>
                          <span className="flex-1">
                            {byPeople
                              ? t("walk.gapPeople", { people: formatInt(Math.round(u.weight)) })
                              : t("walk.gapStreets", { metres: formatInt(Math.round(u.weight)) })}
                            {" · "}
                            {g.minutes === null
                              ? t("walk.gapUnreachable")
                              : t("walk.gapWalk", { minutes: Math.round(g.minutes) })}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ol>
              </>
            )}
            {coverage.notes.map((n) => (
              <p key={n} className="rounded bg-amber-50 px-2 py-1 text-xs text-amber-900">
                {n}
              </p>
            ))}
            <p className="text-xs text-slate-500">
              {t("walk.note")}
              {coverage.people
                ? ` ${
                    coverage.people.id?.startsWith("layer:")
                      ? t("walk.popLayerCredit", {
                          name: coverage.people.name,
                          year: coverage.people.year ?? "–",
                          licence: coverage.people.licence,
                        }) +
                        // People past the layer's edge come from WorldPop: credited too.
                        (coverage.people.outside
                          ? ` ${t("walk.popCredit", {
                              year: coverage.people.outside.year ?? "",
                              countries: coverage.people.outside.countries.join(", "),
                            })}`
                          : "")
                      : t("walk.popCredit", {
                          year: coverage.people.year ?? "",
                          countries: coverage.people.countries.join(", "),
                        })
                  }`
                : ""}
            </p>
          </>
        )}
        <label className="flex items-center gap-2 text-xs">
          <input type="checkbox" checked={onMap} onChange={(e) => setOnMap(e.target.checked)} />
          {t("walk.showOnMap")}
        </label>
        {coverage.kind === "done" && onMap && (
          <div
            className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-600"
            aria-label={t("walk.legend")}
          >
            <span>{t("walk.legend")}:</span>
            {BAND_COLORS.slice(0, Math.ceil(coverage.minutes / 5)).map((c, i) => (
              <span key={c} className="flex items-center gap-1">
                <span className="inline-block h-1.5 w-4 rounded-sm" style={{ background: c }} />
                {i * 5}–{Math.min((i + 1) * 5, coverage.minutes)}
              </span>
            ))}
          </div>
        )}
      </section>

      <section className="flex flex-col gap-2" aria-label={t("spacing.title")}>
        <h3 className="text-xs font-semibold tracking-wider text-slate-500 uppercase">
          {t("spacing.title")}
        </h3>
        <p className="text-xs text-slate-600">{t("spacing.intro")}</p>
        {spacing === null && <p className="text-xs text-slate-600">{t("spacing.loading")}</p>}
        {spacing?.length === 0 && <p className="text-xs text-slate-500">{t("spacing.none")}</p>}
        {spacing?.map((s) => (
          <SpacingCard
            key={`${s.line.id}-${s.direction}`}
            item={s}
            directions={s.line.directions.length}
            names={names}
            onPick={flyTo}
            onFoot={coverage.kind === "done"}
            range={spacingRange(s.line.mode, preferences)}
          />
        ))}
        {!!spacing?.length && coverage.kind !== "done" && (
          <p className="text-xs text-slate-500">{t("spacing.onFootHint")}</p>
        )}
      </section>
    </div>
  );
}

function SpacingCard({
  item,
  directions,
  names,
  onPick,
  onFoot,
  range: g,
}: {
  item: LineSpacing;
  directions: number;
  names: Map<string, { name: string; lonlat: LonLat }>;
  onPick: (at: LonLat) => void;
  onFoot: boolean;
  /** The stop spacing range of the line's mode, m (the project's or the library's), or null. */
  range: [number, number] | null;
}) {
  const { t } = useI18n();
  const { line, result } = item;
  const m = (v: number) => formatInt(Math.round(v));
  const modeKey = `mode.${line.mode}`;
  const flagged = result.segments.filter((s) => s.flag);
  return (
    <div className="rounded border border-slate-200 px-2.5 py-2 text-xs">
      <p className="flex items-center gap-1.5 font-semibold text-slate-800">
        <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: line.color }} />
        {line.name}
        <span className="font-normal text-slate-500">
          {hasMessage(modeKey) ? t(modeKey as MessageKey) : line.mode}
          {directions > 1 ? ` · ${t("spacing.direction", { n: item.direction + 1 })}` : ""}
        </span>
      </p>
      <p className="mt-1 text-slate-700">
        {t("spacing.summary", {
          median: m(result.along.median),
          min: m(result.along.min),
          max: m(result.along.max),
        })}
      </p>
      {g && <p className="text-slate-500">{t("spacing.guidance", { low: m(g[0]), high: m(g[1]) })}</p>}
      {g && (
        <p className={flagged.length ? "text-amber-800" : "text-emerald-700"}>
          {flagged.length
            ? t("spacing.flags", { short: result.short, long: result.long })
            : t("spacing.allOk")}
        </p>
      )}
      {flagged.length > 0 && (
        <ul className="mt-1 flex flex-col gap-1">
          {flagged.map((s) => {
            const a = names.get(s.from);
            const b = names.get(s.to);
            return (
              <li key={`${s.from}-${s.to}`}>
                <button
                  type="button"
                  disabled={!a}
                  onClick={() => a && onPick(a.lonlat)}
                  className="flex w-full flex-wrap items-center gap-x-2 rounded px-1 py-0.5 text-start hover:bg-slate-50"
                >
                  <span
                    className={`rounded px-1 text-[11px] font-medium ${s.flag === "short" ? "bg-violet-100 text-violet-900" : "bg-red-100 text-red-900"}`}
                  >
                    {t(s.flag === "short" ? "spacing.short" : "spacing.long")}
                  </span>
                  <span className="flex-1">
                    {t("spacing.pair", { from: a?.name ?? s.from, to: b?.name ?? s.to })}
                  </span>
                  <span className="tabular-nums">
                    {t("spacing.along", { metres: m(s.along_m) })}
                    {onFoot && s.walk_m !== null ? ` · ${t("spacing.onFoot", { metres: m(s.walk_m) })}` : ""}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {result.geometry === "straight" && <p className="mt-1 text-slate-500">{t("spacing.straight")}</p>}
    </div>
  );
}
