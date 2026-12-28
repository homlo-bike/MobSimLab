import type { GeoJSONSource, Map as MapLibreMap } from "maplibre-gl";
import { ConsoleBusy } from "../../shell/JobProgress";
import { useEffect, useRef, useState } from "react";
import { formatDateTime, formatInt, tNow, useI18n } from "../../i18n/i18n";
import { engineErrorText } from "../../i18n/engine";
import { type CheckItem, usePublishChecks } from "../../shell/checks";
import { useConsoleMessage } from "../../shell/messageConsole";
import type { PreferencesDoc } from "../../workspace/preferences";
import { paramValue } from "../costs/params";
import type { DemandResult, DemandRunsApi } from "../demand/api";
import { fetchPopulation, fetchPopulationOver, type PopulationFetcher } from "../noise/population";
import { MODE_ORDER, MODES } from "../street-lines/modes";
import { fetchStreetTile, loadWasmEngine } from "../street-lines/engine";
import { type SavedStreetLine, unroutedParts } from "../street-lines/saved";
import { lineChecks } from "../street-lines/summary";
import type { EngineLoader, LonLat, Mode, TileFetcher } from "../street-lines/types";
import { streetNetwork } from "../walk/model";
import { paramNumber } from "../../workspace/preferences";
import {
  defaultForm,
  demandInput,
  draftLine,
  estimateInput,
  existingStops,
  MAX_BUSES,
  settingsFrom,
  type SuggestForm,
  type SuggestInput,
} from "./input";
import { type DraftLine, type SuggestOption, type SuggestResult, suggestLines } from "./model";
import { routeDraft } from "./route";

const SOURCE = "line-suggest";
const LINE_LAYER = "line-suggest-lines";
const STOP_LAYER = "line-suggest-stops";

/** Widest area an estimate is made for, degrees a side (about 60 km). */
export const MAX_ESTIMATE_DEG = 0.6;

interface Props {
  map: MapLibreMap | null;
  lines: readonly SavedStreetLine[];
  preferences: PreferencesDoc | null;
  /**
   * The Ridership step's riders of the latest full simulation (Workspace `simRiders`): their trips come first;
   * else the latest finished demand run's, else an estimate.
   */
  simulated?: { finishedAt: string | null; result: DemandResult } | null;
  /** Earlier demand runs, read when no simulation has riders. */
  demandRuns: DemandRunsApi | null;
  /** The project area's polygons, for an estimate; the map view without them. */
  area: readonly { ring: readonly LonLat[] }[] | undefined;
  onAdd: (lines: SavedStreetLine[]) => void;
  onClose: () => void;
  /** Opens GIS › Population, where a population layer is imported; absent, the way there is not offered. */
  onOpenPopulation?: () => void;
  fetchPeople?: PopulationFetcher;
  /** The street engine and tiles the added lines are routed with. */
  loadEngine?: EngineLoader;
  fetchTile?: TileFetcher;
}

type State =
  | { kind: "form" }
  | { kind: "busy"; text: string }
  | { kind: "done"; result: SuggestResult; input: SuggestInput; basis: string; form: SuggestForm }
  | { kind: "error"; text: string; noPopulation?: boolean };

/** Purpose: the bounding box of outlines [west, south, east, north], or null without points. */
function boxOf(rings: readonly (readonly LonLat[])[]): [number, number, number, number] | null {
  const pts = rings.flat();
  if (!pts.length) return null;
  const lons = pts.map((p) => p[0]);
  const lats = pts.map((p) => p[1]);
  return [Math.min(...lons), Math.min(...lats), Math.max(...lons), Math.max(...lats)];
}

/** Purpose: draw an option's draft lines dashed and their stops as dots; null removes them. */
function drawDrafts(map: MapLibreMap, option: SuggestOption | null, color: string): void {
  const features = (option?.lines ?? []).flatMap((l, i) => [
    {
      type: "Feature" as const,
      properties: { line: i },
      geometry: { type: "LineString" as const, coordinates: l.stops.map((s) => s.lonlat) },
    },
    ...l.stops.map((s) => ({
      type: "Feature" as const,
      properties: { line: i, end: s === l.stops[0] || s === l.stops.at(-1) },
      geometry: { type: "Point" as const, coordinates: s.lonlat },
    })),
  ]);
  const data = { type: "FeatureCollection" as const, features };
  const src = map.getSource(SOURCE) as GeoJSONSource | undefined;
  if (src) src.setData(data);
  else map.addSource(SOURCE, { type: "geojson", data });
  if (!map.getLayer(LINE_LAYER))
    map.addLayer({
      id: LINE_LAYER,
      type: "line",
      source: SOURCE,
      filter: ["==", ["geometry-type"], "LineString"],
      paint: { "line-color": color, "line-width": 4, "line-dasharray": [2, 1.5], "line-opacity": 0.85 },
    });
  else map.setPaintProperty(LINE_LAYER, "line-color", color);
  if (!map.getLayer(STOP_LAYER))
    map.addLayer({
      id: STOP_LAYER,
      type: "circle",
      source: SOURCE,
      filter: ["==", ["geometry-type"], "Point"],
      paint: {
        "circle-radius": ["case", ["get", "end"], 6, 4],
        "circle-color": "#ffffff",
        "circle-stroke-color": color,
        "circle-stroke-width": 2,
      },
    });
}

function removeDrafts(map: MapLibreMap): void {
  for (const id of [STOP_LAYER, LINE_LAYER]) if (map.getLayer(id)) map.removeLayer(id);
  if (map.getSource(SOURCE)) map.removeSource(SOURCE);
}

/**
 * Purpose: the street line tool's "Suggest lines": a short form (mode, buses, most lines, headway, walk to a
 * stop), then two or three options of draft lines to compare, drawn dashed on the map, each line or a whole
 * option added to the project as ordinary street lines. The drafts start from the latest full simulation's
 * demand model trips, else the latest finished demand run, else from where people live.
 */
export function SuggestLines({
  map,
  lines,
  preferences,
  simulated = null,
  demandRuns,
  area,
  onAdd,
  onClose,
  onOpenPopulation,
  fetchPeople = fetchPopulation,
  loadEngine = loadWasmEngine,
  fetchTile = fetchStreetTile,
}: Props) {
  const { t } = useI18n();
  const values = preferences?.values;
  const [form, setForm] = useState<SuggestForm>(() => defaultForm("bus", values));
  const [state, setState] = useState<State>({ kind: "form" });
  const [shown, setShown] = useState(0);
  const [added, setAdded] = useState<number | null>(null);
  const [routing, setRouting] = useState<string | null>(null);
  // The lines added from here, as routed, for the checks in the notifications button.
  const [addedLines, setAddedLines] = useState<SavedStreetLine[]>([]);
  const run = useRef(0);

  const done = state.kind === "done" ? state : null;
  const option = done?.result.options[shown] ?? null;
  useEffect(() => {
    if (!map) return;
    if (option && done) drawDrafts(map, option, MODES[done.form.mode].color);
    else removeDrafts(map);
  }, [map, option, done]);
  useEffect(() => () => void (map && removeDrafts(map)), [map]);

  const problems = done
    ? done.result.problems.map((p) =>
        t(`suggest.problem.${p}`, {
          km: Math.round(settingsFrom(done.form, preferences).minLineM / 100) / 10,
          min: paramNumber("analysis.suggest_min_trips_per_bus_hour", values),
        }),
      )
    : [];
  const checks: CheckItem[] = addedLines.flatMap((l): CheckItem[] =>
    !l.view.points.length || unroutedParts(l.view)
      ? [{ severity: "warning", text: t("suggest.notRouted", { name: l.name }) }]
      : lineChecks(l.view).map((c) => ({
          severity: c.sev === "warn" ? "warning" : c.sev,
          text: t("suggest.checkLine", { name: l.name, check: c.text }),
        })),
  );
  // Shown on its own (no project around it), the panel lists them itself.
  const published = usePublishChecks("line-suggest", t("suggest.title"), checks);
  useConsoleMessage("suggestion", t("suggest.title"), done?.basis);
  useConsoleMessage(
    "warning",
    t("suggest.title"),
    problems.join(" ") || (state.kind === "error" ? state.text : null),
  );

  const start = async () => {
    const id = ++run.current;
    const alive = () => run.current === id;
    setAdded(null);
    setShown(0);
    const f = form;
    try {
      let input: SuggestInput | null = null;
      let basis = "";
      if (simulated) {
        input = demandInput(simulated.result);
        if (input)
          basis = t("suggest.fromSimulation", {
            date: simulated.finishedAt ? formatDateTime(simulated.finishedAt) : "",
          });
      }
      if (!input && demandRuns) {
        setState({ kind: "busy", text: t("suggest.loadingDemand") });
        const runs = (await demandRuns.list()).filter((r) => r.status === "done");
        const latest = runs.sort((a, b) => (b.finishedAt ?? "").localeCompare(a.finishedAt ?? ""))[0];
        const detail = latest ? await demandRuns.get(latest.id) : null;
        input = detail?.result ? demandInput(detail.result) : null;
        if (input && latest)
          basis = t("suggest.fromDemand", { date: formatDateTime(latest.finishedAt ?? latest.createdAt) });
      }
      if (!alive()) return;
      if (!input) {
        const own = area?.length ? boxOf(area.map((a) => a.ring)) : null;
        const b = map?.getBounds();
        const box = own ?? (b ? ([b.getWest(), b.getSouth(), b.getEast(), b.getNorth()] as const) : null);
        if (!box) return setState({ kind: "error", text: t("suggest.noArea") });
        if (box[2] - box[0] > MAX_ESTIMATE_DEG || box[3] - box[1] > MAX_ESTIMATE_DEG)
          return setState({
            kind: "error",
            text: t("suggest.tooLarge", { km: Math.round(MAX_ESTIMATE_DEG * 111) }),
          });
        setState({ kind: "busy", text: t("suggest.loadingPeople") });
        const people = await fetchPopulationOver([...box], null, fetchPeople);
        if (!alive()) return;
        if (people.status === "loading")
          return setState({
            kind: "error",
            text: t("suggest.popLoading", { countries: people.countries.join(", ") }),
          });
        if (people.status === "unavailable")
          return setState({
            kind: "error",
            text: t("suggest.popUnavailable", { reason: people.reason }),
            noPopulation: true,
          });
        input = estimateInput(people.grid, [...box], values);
        basis = t("suggest.fromEstimate", { area: t(own ? "suggest.areaProject" : "suggest.areaView") });
      }
      setState({ kind: "busy", text: t("suggest.computing") });
      await new Promise((r) => setTimeout(r, 30));
      if (!alive()) return;
      const existing = existingStops(streetNetwork({ lines: [...lines] }));
      const result = suggestLines(input.centres, input.flows, existing, settingsFrom(f, preferences));
      if (alive()) setState({ kind: "done", result, input, basis, form: f });
    } catch (err) {
      if (alive()) setState({ kind: "error", text: engineErrorText(err) });
    }
  };

  const add = async (drafts: DraftLine[], o: SuggestOption) => {
    if (!done || routing) return;
    const colors = lines.map((l) => l.color);
    const made = drafts.map((d, i) => {
      const l = draftLine(
        d,
        done.form,
        o.headwayMin,
        tNow("suggest.lineName", { n: lines.length + i + 1 }),
        colors,
        preferences,
      );
      colors.push(l.color);
      return l;
    });
    // Routed one by one on the streets around their stops; a line whose streets fail is added as drafted.
    const routed: SavedStreetLine[] = [];
    for (const l of made) {
      setRouting(t("suggest.routing", { done: routed.length, count: made.length }));
      routed.push(await routeDraft(l, loadEngine, fetchTile).catch(() => l));
    }
    setRouting(null);
    onAdd(routed);
    setAdded(routed.length);
    setAddedLines((prev) => [...prev, ...routed]);
  };

  const costPerHour = (mode: Mode) => paramValue("cost.opex.vehicle_hour", mode, values)[1];
  const days = paramNumber("cost.days_per_year", values);
  const num = (k: keyof SuggestForm, v: string) => {
    const n = Number(v);
    if (Number.isFinite(n)) setForm((p) => ({ ...p, [k]: n }));
  };

  return (
    <section
      className="flex flex-col gap-3 rounded-lg border border-slate-200 p-3"
      aria-label={t("suggest.title")}
    >
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-semibold">{t("suggest.title")}</h3>
        <button type="button" className="btn-ghost text-xs" onClick={onClose}>
          {t("suggest.close")}
        </button>
      </div>
      <p className="text-xs text-slate-600">{t("suggest.intro")}</p>
      <div className="grid grid-cols-2 gap-2 text-xs">
        <label className="flex flex-col gap-1">
          {t("suggest.mode")}
          <select
            className="input"
            value={form.mode}
            onChange={(e) => {
              const mode = e.target.value as Mode;
              setForm((p) => ({ ...defaultForm(mode, values), buses: p.buses, maxLines: p.maxLines }));
            }}
          >
            {MODE_ORDER.map((m) => (
              <option key={m} value={m}>
                {t(MODES[m].label)}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          {t("suggest.buses")}
          <input
            className="input"
            type="number"
            min={1}
            max={MAX_BUSES}
            value={form.buses}
            onChange={(e) => num("buses", e.target.value)}
          />
        </label>
        <label className="flex flex-col gap-1">
          {t("suggest.maxLines")}
          <input
            className="input"
            type="number"
            min={0}
            max={50}
            value={form.maxLines}
            onChange={(e) => num("maxLines", e.target.value)}
          />
        </label>
        <label className="flex flex-col gap-1">
          {t("suggest.headway")}
          <input
            className="input"
            type="number"
            min={2}
            max={60}
            value={form.headwayMin}
            onChange={(e) => num("headwayMin", e.target.value)}
          />
        </label>
        <label className="flex flex-col gap-1">
          {t("suggest.walk")}
          <input
            className="input"
            type="number"
            min={100}
            max={3000}
            step={50}
            value={form.walkM}
            onChange={(e) => num("walkM", e.target.value)}
          />
        </label>
      </div>
      <button type="button" className="btn self-start" onClick={start} disabled={state.kind === "busy"}>
        {t("suggest.run")}
      </button>
      <ConsoleBusy label={t("suggest.title")} step={state.kind === "busy" ? state.text : null} />
      {state.kind === "error" && (
        <p role="alert" className="text-xs text-red-700">
          {state.text}
        </p>
      )}
      {state.kind === "error" && state.noPopulation && onOpenPopulation && (
        <button type="button" className="btn min-h-10 self-start" onClick={onOpenPopulation}>
          {t("suggest.openPopulation")}
        </button>
      )}
      {done && (
        <div className="flex flex-col gap-2 text-xs">
          <p className="text-slate-600">{done.basis}</p>
          {done.result.tripsServed > 0 && (
            <p className="text-slate-600">
              {t("suggest.served", { trips: formatInt(done.result.tripsServed) })}
            </p>
          )}
          {problems.map((p) => (
            <p key={p} role="alert" className="text-amber-800">
              {p}
            </p>
          ))}
          <ConsoleBusy label={t("suggest.title")} step={routing} />
          {added !== null && (
            <p role="status" className="text-green-800">
              {t("suggest.added", { n: added })}
            </p>
          )}
          {!published && checks.length > 0 && (
            <ul className="list-disc pl-4 text-xs text-amber-800">
              {checks.map((c, k) => (
                <li key={k}>{c.text}</li>
              ))}
            </ul>
          )}
          {done.result.options.map((o, i) => (
            <article
              key={o.kind}
              className={`flex flex-col gap-1 rounded-md border p-2 ${i === shown ? "border-slate-500" : "border-slate-200"}`}
            >
              <div className="flex items-center justify-between gap-2">
                <h4 className="font-semibold">{t(`suggest.kind.${o.kind}`)}</h4>
                <button
                  type="button"
                  className="btn-ghost text-xs"
                  aria-pressed={i === shown}
                  onClick={() => setShown(i)}
                >
                  {i === shown ? t("suggest.shown") : t("suggest.show")}
                </button>
              </div>
              <p>
                {t("suggest.optionLine", { lines: o.lines.length, headway: o.headwayMin, buses: o.buses })}
              </p>
              <p>
                {t("suggest.trips", {
                  direct: formatInt(o.tripsDirect),
                  change: formatInt(o.tripsOneChange),
                  share: Math.round(o.tripsShare * 100),
                })}
              </p>
              <p>{t("suggest.people", { people: formatInt(o.people) })}</p>
              <p>
                {t("suggest.productivity", {
                  rate: formatInt(o.tripsPerBusHour),
                  hours: formatInt(o.busHours),
                })}
              </p>
              <p>{t("suggest.cost", { cost: formatInt(o.busHours * costPerHour(done.form.mode) * days) })}</p>
              {i === shown && (
                <ol className="flex flex-col gap-1">
                  {o.lines.map((l, k) => (
                    <li key={k} className="flex items-center justify-between gap-2">
                      <span>
                        {k + 1}.{" "}
                        {t("suggest.lineRow", {
                          km: Math.round(l.lengthM / 100) / 10,
                          stops: l.stops.length,
                          buses: l.buses,
                          trips: formatInt(l.trips),
                        })}
                      </span>
                      <button
                        type="button"
                        className="btn-ghost text-xs"
                        disabled={routing !== null}
                        onClick={() => void add([l], o)}
                      >
                        {t("suggest.add")}
                      </button>
                    </li>
                  ))}
                </ol>
              )}
              <button
                type="button"
                className="btn self-start text-xs"
                disabled={routing !== null}
                onClick={() => void add(o.lines, o)}
              >
                {t("suggest.addAll")}
              </button>
            </article>
          ))}
          {done.result.options.length > 0 && <p className="text-slate-500">{t("suggest.estimateNote")}</p>}
        </div>
      )}
    </section>
  );
}
