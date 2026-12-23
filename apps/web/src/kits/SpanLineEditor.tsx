import { AddStationIcon, SelectIcon } from "../shell/icons";
import { STOP_RULES } from "../map/stopRules";
import { snappedOr } from "../features/other-projects/snap";
import { useEngineValue } from "../shell/useEngineValue";
import { useZoomAtLeast } from "../map/useZoomAtLeast";
import { Marker, type Map as MapLibreMap, type MapMouseEvent } from "maplibre-gl";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { tNow, useI18n } from "../i18n/i18n";
import { useConsoleMessage } from "../shell/messageConsole";
import type { PluginLineInput } from "../features/journey-planner/network";
import { contextLabel, findMode, projectValues, type PluginTool } from "../plugins/registry";
import { loadKits } from "./engine";
import { catalogueCabin, catalogueCabins } from "./cabinCatalogue";
import { VehicleSideView } from "../features/fleet/VehicleSideView";
import {
  SPAN_TERRAIN_SPACING_M,
  type SpanDoc,
  type SpanDocStation,
  spanSaved,
  spanSystemOf,
  withTerrain,
} from "./lineSave";
import { fmtDec, fmtDur, fmtInt, fmtLen } from "./format";
import { LinePicker, type LineList, sharedStop } from "./LinePicker";
import { spanIssueFixes } from "./kitFixes";
import { Issues, Stat } from "./Issues";
import {
  drawKit,
  ensureKitLayers,
  loadLocal,
  removeKitLayers,
  saveLocal,
  setKitColor,
  stationElement,
} from "./mapLayers";
import { fetchProfiles, type TerrainProfiles } from "../terrain/terrain";
import { ProfileView } from "./ProfileView";
import type { SavedPluginLine } from "./saved";
import type { Kits, KitsLoader, LonLat, SpanView, StationKind, TowerInput } from "./types";
import { engineErrorText } from "../i18n/engine";
import { MapToolButton, MapToolGroup } from "../map/MapTools";
import { MAP_CURSOR, useMapCursor } from "../map/mapCursor";

const PREFIX = "spans";

export type { SpanDoc } from "./lineSave";
export { withTerrain } from "./lineSave";

/** Loads terrain profiles for the sections; the API by default, a stub in tests. */
export type TerrainLoader = (lines: LonLat[][]) => Promise<TerrainProfiles>;

const defaultTerrain: TerrainLoader = (lines) =>
  fetchProfiles(lines, { spacingM: SPAN_TERRAIN_SPACING_M, buildings: true });

type Tool = "add" | "select";

interface Props extends LineList {
  map: MapLibreMap | null;
  panel?: HTMLElement | null;
  /** The plugin tool (straight spans kit) with the modes it draws. */
  tool: PluginTool;
  /** Storage key of the drawing on this device: where it is kept without `onSave`, and read once when the
   * project has none yet (drawings made before they were saved with the project). */
  storageKey: string;
  /** The drawing saved with the project, if any. */
  initial?: Partial<SpanDoc> | null;
  /** Told about the drawing, the line and its noise shape after every change, to save with the project. */
  onSave?: (saved: SavedPluginLine) => void;
  loadKits?: KitsLoader;
  /** Told about the line after every change, so the journey planner can ride it. */
  onLineChange?: (line: PluginLineInput | null) => void;
  loadTerrain?: TerrainLoader;
  /** Project preferences: the project's own values of the plugin's parameters, over the library's. */
  preferences?: Readonly<Record<string, number>>;
}

/** Purpose: an empty drawing for the tool's first mode. */
function emptyDoc(tool: PluginTool): SpanDoc {
  const mode = findMode(tool.modes[0] ?? "")?.mode;
  return {
    name: tNow("cable.defaultName"),
    mode: mode?.id ?? "",
    system: mode?.defaultContext ?? "",
    stations: [],
    towers: [],
    lineSpeed: null,
    interval: null,
    maxSpan: null,
  };
}

/** Purpose: the drawing with station `i` removed; the towers of the two sections around it go automatic. */
export function removeStation(doc: SpanDoc, i: number): SpanDoc {
  const stations = doc.stations.filter((_, k) => k !== i);
  const towers = doc.towers.slice();
  towers.splice(Math.max(0, i - 1), 2, null);
  return { ...doc, stations, towers: towers.slice(0, Math.max(0, stations.length - 1)) };
}

/** Purpose: the drawing with station `i` moved; the towers of its sections go automatic. */
export function moveStation(doc: SpanDoc, i: number, lonlat: LonLat): SpanDoc {
  const stations = doc.stations.map((s, k) => (k === i ? { ...s, lonlat } : s));
  const towers = doc.towers.map((t, k) => (k === i - 1 || k === i ? null : t));
  return { ...doc, stations, towers };
}

/**
 * Purpose: the straight spans kit's editor (ADR-0036 §6, ADR-0037 §2): click stations in order; sections
 * are straight; towers are placed automatically within the span limit and keep the recommended clearance,
 * or the planner sets them per section. The panel shows the system, the stations, the towers, the
 * longitudinal profile, the live checks, and running time, capacity and cabins.
 * Side effects: adds layers, markers and a click handler to the map while mounted; hands the drawing to
 * `onSave`, or without it stores it in this device's storage under `storageKey`.
 */
export function SpanLineEditor({
  map,
  panel = null,
  tool,
  storageKey,
  loadKits: load = loadKits,
  onLineChange,
  initial = null,
  onSave,
  loadTerrain = defaultTerrain,
  lineId,
  lines,
  onPickLine,
  onNewLine,
  onDeleteLine,
  otherStops = [],
  preferences,
}: Props) {
  const { t, tn } = useI18n();
  const [kits, setKits] = useState<Kits | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [doc, setDoc] = useState<SpanDoc>(() =>
    initial ? { ...emptyDoc(tool), ...initial } : loadLocal(storageKey, emptyDoc(tool)),
  );
  // Select and move in hand on opening, as in every Create tool.
  const [mode, setMode] = useState<Tool>("select");
  useMapCursor(map, "tool", mode === "add" ? MAP_CURSOR.draw : null);
  const [selected, setSelected] = useState<number | null>(null);

  useEffect(() => {
    let alive = true;
    load().then(
      (k) => alive && setKits(k),
      (e) =>
        setError(
          tNow("cable.engineFailed", {
            error: engineErrorText(e),
          }),
        ),
    );
    return () => {
      alive = false;
    };
  }, [load, tool]);

  const saving = !!onSave;
  useEffect(() => {
    if (!saving) saveLocal(storageKey, doc);
  }, [storageKey, doc, saving]);

  const found = findMode(doc.mode) ?? findMode(tool.modes[0] ?? "");
  const m = found?.mode;
  const color = m?.colour ?? "#7c3aed";
  const values = useMemo(
    () => projectValues(doc.mode, doc.system, preferences),
    [doc.mode, doc.system, preferences],
  );
  // The catalogue cabin the line runs, if the planner picked one of the ropeway system.
  const picked = catalogueCabin(doc.cabinId, doc.system);
  const system = useMemo(
    () => spanSystemOf(doc, values, m),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the system follows these fields of the drawing only
    [doc.system, doc.cabinId, doc.lineSpeed, doc.interval, doc.maxSpan, m, values],
  );

  // Terrain and buildings under each section, fetched when the stations move.
  const useTerrain = doc.terrain !== false;
  const coordsKey = JSON.stringify(doc.stations.map((s) => s.lonlat));
  const [terrain, setTerrain] = useState<{ key: string; data: TerrainProfiles } | null>(null);
  const [terrainState, setTerrainState] = useState<"idle" | "loading" | "error">("idle");
  const [terrainError, setTerrainError] = useState<string | null>(null);
  useEffect(() => {
    const coords = JSON.parse(coordsKey) as LonLat[];
    if (!useTerrain || coords.length < 2) return setTerrainState("idle");
    let alive = true;
    setTerrainState("loading");
    const timer = setTimeout(() => {
      loadTerrain(coords.slice(1).map((c, i) => [coords[i]!, c])).then(
        (data) => {
          if (!alive) return;
          setTerrain({ key: coordsKey, data });
          setTerrainState("idle");
          setTerrainError(null);
        },
        (e) => {
          if (!alive) return;
          setTerrainState("error");
          setTerrainError(engineErrorText(e));
        },
      );
    }, 400);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [coordsKey, useTerrain, loadTerrain]);
  const current = useTerrain && terrain?.key === coordsKey ? terrain.data : null;

  const view: SpanView | null = useEngineValue(
    () => {
      if (!kits) return null;
      const flat = { stations: doc.stations, system, towers: doc.towers };
      if (!current) return kits.buildSpanLine(flat);
      // Section lengths as the kit measures them, so terrain chainages line up with its own.
      const withGround = (built: SpanView) => {
        const lengths = built.sections.map((x) => x.length_m);
        const { stations, ground } = withTerrain(doc.stations, current, lengths);
        return kits.buildSpanLine({ stations, system, towers: doc.towers, ground });
      };
      const built = kits.buildSpanLine(flat);
      return built instanceof Promise ? built.then(withGround) : withGround(built);
    },
    [kits, doc.stations, doc.towers, system, current],
    (e) => setError(engineErrorText(e)),
  );
  const heights = useMemo(
    () => withTerrain(doc.stations, current, []).stations.map((s) => s.elevation_m),
    [doc.stations, current],
  );
  const estimated = (current?.lines ?? []).reduce(
    (n, l) => n + (l.buildings ?? []).filter((b) => b.estimated).length,
    0,
  );

  // Journey planner, and the project's copy of the drawing.
  const changed = useRef(onLineChange);
  changed.current = onLineChange;
  const save = useRef(onSave);
  save.current = onSave;
  // A line opened with nothing drawn is saved only once the planner changes it: opening the tool's tab saved an
  // empty line (Webtop retest 14 Dec: "Cable car 1").
  const openedEmpty = useRef(doc.stations.length === 0 ? JSON.stringify(doc) : null);
  useEffect(() => {
    // Until the kit is loaded there is nothing new to say about the line.
    if (!view) return;
    if (openedEmpty.current !== null) {
      if (JSON.stringify(doc) === openedEmpty.current) return;
      openedEmpty.current = null;
    }
    const saved = spanSaved(doc, view, system, color, lineId ?? tool.id);
    changed.current?.(saved.line);
    save.current?.(saved);
  }, [view, doc, color, tool.id, lineId, system]);

  // Map layers.
  useEffect(() => {
    if (!map) return;
    ensureKitLayers(map, PREFIX, color);
    return () => removeKitLayers(map, PREFIX);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the layers are made once per map; setKitColor follows the colour
  }, [map]);
  useEffect(() => {
    if (map) setKitColor(map, PREFIX, color);
  }, [map, color]);
  useEffect(() => {
    if (!map) return;
    const bad = new Set((view?.issues ?? []).filter((i) => i.level === "error").map((i) => i.section));
    drawKit(map, PREFIX, {
      lines: doc.stations.slice(1).map((s, i) => ({
        coords: [doc.stations[i]!.lonlat, s.lonlat],
        error: bad.has(i),
      })),
      points: (view?.sections ?? []).flatMap((s) => s.towers.map((t) => ({ lonlat: t.lonlat }))),
    });
  }, [map, doc.stations, view]);

  // Markers are small squares until the cable car and ferry stop zoom (map/stopRules).
  const full = useZoomAtLeast(map, STOP_RULES.kit.name);
  // Station markers.
  useEffect(() => {
    if (!map) return;
    const markers = doc.stations.map((s, i) => {
      const el = stationElement(
        i + 1,
        s.name || tNow("cable.station", { n: i + 1 }),
        color,
        selected === i,
        !full && selected !== i,
      );
      el.addEventListener("click", (e) => {
        e.stopPropagation();
        setSelected(i);
      });
      const mk = new Marker({ element: el, draggable: true }).setLngLat(s.lonlat).addTo(map);
      mk.on("dragend", () => {
        const p = mk.getLngLat();
        setDoc((d) => moveStation(d, i, [p.lng, p.lat]));
      });
      return mk;
    });
    return () => markers.forEach((mk) => mk.remove());
  }, [map, doc.stations, color, selected, full]);

  // Clicks add stations.
  const latest = useRef({ mode, otherStops });
  latest.current = { mode, otherStops };
  useEffect(() => {
    if (!map) return;
    const onClick = (e: MapMouseEvent) => {
      if (latest.current.mode !== "add") return;
      const at: LonLat = [e.lngLat.lng, e.lngLat.lat];
      // On a station of another line: the same station, so the journey planner changes there.
      const shared = sharedStop(at, latest.current.otherStops);
      // Else close to a stop or station of another project shown on the map: onto it.
      const lonlat = shared ? shared.lonlat : snappedOr(map, at);
      setDoc((d) => ({
        ...d,
        stations: [
          ...d.stations,
          {
            name: shared ? shared.name : tNow("cable.station", { n: d.stations.length + 1 }),
            lonlat,
            kind: "intermediate",
            boarding: false,
            elevation_m: 0,
          },
        ],
        towers: d.stations.length ? [...d.towers, null] : d.towers,
      }));
    };
    map.on("click", onClick);
    return () => {
      map.off("click", onClick);
    };
  }, [map]);

  const update = (i: number, patch: Partial<SpanDocStation>) =>
    setDoc((d) => ({ ...d, stations: d.stations.map((s, k) => (k === i ? { ...s, ...patch } : s)) }));
  const setTowers = (i: number, t: TowerInput[] | null) =>
    setDoc((d) => {
      const towers = d.towers.slice();
      while (towers.length < d.stations.length - 1) towers.push(null);
      towers[i] = t;
      return { ...d, towers };
    });

  const where = (i: { station?: number; section?: number }) =>
    i.station !== undefined
      ? doc.stations[i.station]?.name || t("cable.stationLower", { n: i.station + 1 })
      : i.section !== undefined
        ? t("cable.section", { n: i.section + 1 })
        : null;

  const modes = tool.modes.map((id) => findMode(id)?.mode).filter((x) => x !== undefined);
  const reversible = system.operation === "reversible";
  // With the message console on (App settings), the hint, start-up and errors are lines there instead.
  useConsoleMessage("tool", tool.label, mode === "add" ? t("cable.hint.add") : t("cable.hint.select"));
  useConsoleMessage("system", tool.label, !kits && !error ? t("cable.starting") : null);
  useConsoleMessage("error", tool.label, error);
  const body = (
    <div className="flex flex-col gap-3 px-4 pt-1 pb-5 text-sm md:px-5">
      <LinePicker
        label={t("kit.lines", { n: lines?.length ?? 0 })}
        current={lineId ?? tool.id}
        name={doc.name}
        list={{ lines, onPickLine, onNewLine, onDeleteLine }}
      />
      <div className="flex flex-wrap items-center gap-2">
        <input
          aria-label={t("kit.lineName")}
          className="min-w-0 flex-1 rounded-lg border border-slate-300 px-2.5 py-1.5"
          value={doc.name}
          onChange={(e) => setDoc({ ...doc, name: e.target.value })}
        />
      </div>
      <label className="flex flex-col gap-1">
        <span className="text-xs font-medium text-slate-600">{t("cable.modeSystem")}</span>
        <select
          className="rounded-lg border border-slate-300 px-2 py-1.5"
          value={`${doc.mode}|${doc.system}`}
          onChange={(e) => {
            const [mode, system] = e.target.value.split("|");
            setDoc({
              ...doc,
              mode: mode!,
              system: system!,
              lineSpeed: null,
              interval: null,
              maxSpan: null,
              cabinId: null,
            });
          }}
        >
          {modes.flatMap((md) =>
            (md.contexts ?? []).map((c) => (
              <option key={`${md.id}|${c}`} value={`${md.id}|${c}`}>
                {md.label}: {contextLabel(md.id, c)}
              </option>
            )),
          )}
        </select>
      </label>
      {catalogueCabins(doc.system).length > 0 && (
        <label className="flex flex-col gap-1">
          <span className="text-xs font-medium text-slate-600">{t("cable.cabinModel")}</span>
          <select
            className="rounded-lg border border-slate-300 px-2 py-1.5"
            value={picked?.id ?? ""}
            onChange={(e) => setDoc({ ...doc, cabinId: e.target.value || null, lineSpeed: null })}
          >
            <option value="">{t("cable.cabinTypical")}</option>
            {catalogueCabins(doc.system).map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {picked && (
        <>
          <p className="text-xs text-slate-600">
            {t("cable.cabinFacts", {
              places: fmtInt(picked.places),
              speed: fmtDec(picked.max_line_speed_ms),
            })}
          </p>
          <VehicleSideView
            vehicleId={picked.id}
            name={picked.name}
            lengthM={picked.length_m}
            colour={color}
            ground={false}
          />
        </>
      )}
      <div className="grid grid-cols-2 gap-2">
        <label className="flex flex-col gap-1">
          <span className="text-xs font-medium text-slate-600">{t("cable.lineSpeed")}</span>
          <input
            type="number"
            min={1}
            max={15}
            step={0.5}
            className="rounded-lg border border-slate-300 px-2 py-1.5"
            value={system.line_speed_ms}
            onChange={(e) => setDoc({ ...doc, lineSpeed: Number(e.target.value) || null })}
          />
        </label>
        {!reversible && (
          <label className="flex flex-col gap-1">
            <span className="text-xs font-medium text-slate-600">{t("cable.cabinInterval")}</span>
            <input
              type="number"
              min={5}
              max={300}
              className="rounded-lg border border-slate-300 px-2 py-1.5"
              value={system.cabin_interval_s}
              onChange={(e) => setDoc({ ...doc, interval: Number(e.target.value) || null })}
            />
          </label>
        )}
        <label className="flex flex-col gap-1">
          <span className="text-xs font-medium text-slate-600">{t("cable.longestSpan")}</span>
          <input
            type="number"
            min={50}
            max={5000}
            step={10}
            className="rounded-lg border border-slate-300 px-2 py-1.5"
            value={system.max_span_m}
            onChange={(e) => setDoc({ ...doc, maxSpan: Number(e.target.value) || null })}
          />
        </label>
      </div>
      {view && doc.stations.length >= 2 && (
        <div className="grid grid-cols-2 gap-2" aria-label={t("kit.summary")}>
          <Stat label={t("kit.length")} value={fmtLen(view.length_m)} />
          <Stat label={t("kit.tripTime")} value={fmtDur(view.trip_time_s)} />
          <Stat
            label={t(reversible ? "cable.departureEvery" : "cable.cabinEvery")}
            value={fmtDur(view.headway_s)}
          />
          <Stat label={t("kit.capacity")} value={t("kit.pph", { n: fmtInt(view.capacity_pphpd) })} />
          <Stat label={t("cable.cabins")} value={String(view.cabins)} />
          <Stat label={t("cable.towers")} value={String(view.tower_count)} />
        </div>
      )}
      <label className="flex items-center gap-2 text-xs">
        <input
          type="checkbox"
          checked={useTerrain}
          onChange={(e) => setDoc({ ...doc, terrain: e.target.checked })}
        />
        {t("cable.terrain")}
        {useTerrain && terrainState === "loading" && (
          <span className="text-slate-500">{t("cable.loadingHeights")}</span>
        )}
      </label>
      {useTerrain && terrainState === "error" && (
        <p className="rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-xs text-amber-900">
          {t("cable.terrainFailed", { error: terrainError ?? "" })}
        </p>
      )}
      {view && <ProfileView view={view} color={color} />}
      {current && (
        <p className="text-[11px] text-slate-500">
          {t("cable.ground", {
            name: current.source.name,
            res: current.source.resolutionM,
            acc: current.source.verticalAccuracyM,
          })}
          {current.buildingSource &&
            " " +
              (estimated > 0
                ? tn("cable.buildingsEstimated", estimated, { licence: current.buildingSource.licence })
                : t("cable.buildings", { licence: current.buildingSource.licence }))}
        </p>
      )}
      {view && (
        <Issues
          issues={view.issues}
          where={where}
          source={tool.id}
          label={tool.label}
          fixes={(i) =>
            spanIssueFixes(
              i,
              view,
              system.tower_height_m,
              { setTowers, selectStation: setSelected },
              { addTower: t("cable.addTower"), selectStation: t("fix.selectStation") },
            )
          }
          onShow={(i) => {
            const at =
              i.station !== undefined
                ? doc.stations[i.station]?.lonlat
                : i.section !== undefined
                  ? midpoint(doc.stations[i.section]?.lonlat, doc.stations[i.section + 1]?.lonlat)
                  : undefined;
            if (!at || !map) return null;
            return () => {
              if (i.station !== undefined) setSelected(i.station);
              map.flyTo({ center: at, zoom: Math.max(map.getZoom(), 16) });
            };
          }}
        />
      )}
      <section aria-label={t("cable.stations")} className="flex flex-col gap-2">
        <h3 className="font-semibold">{t("cable.stations")}</h3>
        {doc.stations.length === 0 && <p className="text-slate-500">{t("cable.noStations")}</p>}
        {doc.stations.map((s, i) => {
          const end = i === 0 || i === doc.stations.length - 1;
          const sec = view?.sections[i];
          // Only the picked station shows its settings; the others are one line each, to pick.
          if (selected !== i)
            return (
              <button
                key={i}
                type="button"
                onClick={() => setSelected(i)}
                className="flex min-h-10 w-full items-center gap-2 rounded-lg border border-slate-200 px-2 text-start hover:bg-slate-50"
              >
                <span className="w-5 text-center font-semibold" style={{ color }}>
                  {i + 1}
                </span>
                <span className="min-w-0 flex-1 truncate">{s.name || t("cable.station", { n: i + 1 })}</span>
                <span className="shrink-0 text-xs text-slate-500">
                  {end
                    ? t("cable.terminal")
                    : s.kind === "angle"
                      ? t("cable.angle")
                      : t("cable.intermediate")}
                </span>
              </button>
            );
          return (
            <div key={i} className="rounded-lg border border-amber-400 p-2 ring-2 ring-amber-100">
              <div className="flex items-center gap-2">
                <span className="w-5 text-center font-semibold" style={{ color }}>
                  {i + 1}
                </span>
                <input
                  aria-label={t("cable.stationName", { n: i + 1 })}
                  className="min-w-0 flex-1 rounded border border-slate-300 px-2 py-1"
                  value={s.name}
                  onChange={(e) => update(i, { name: e.target.value })}
                  onFocus={() => setSelected(i)}
                />
                <button
                  type="button"
                  className="btn min-h-8 px-2 text-xs"
                  aria-label={t("cable.deleteStation", { n: i + 1 })}
                  onClick={() => {
                    setDoc(removeStation(doc, i));
                    setSelected(null);
                  }}
                >
                  {t("kit.delete")}
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  aria-label={t("common.close")}
                  onClick={() => setSelected(null)}
                >
                  ✕
                </button>
              </div>
              <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs">
                {end ? (
                  <span className="tag bg-slate-100 text-slate-700">{t("cable.terminal")}</span>
                ) : (
                  <select
                    aria-label={t("cable.stationKind", { n: i + 1 })}
                    className="rounded border border-slate-300 px-1.5 py-1"
                    value={s.kind === "angle" ? "angle" : "intermediate"}
                    onChange={(e) => update(i, { kind: e.target.value as StationKind })}
                  >
                    <option value="intermediate">{t("cable.intermediate")}</option>
                    <option value="angle">{t("cable.angle")}</option>
                  </select>
                )}
                {!end && s.kind === "angle" && (
                  <label className="flex items-center gap-1">
                    <input
                      type="checkbox"
                      checked={s.boarding}
                      onChange={(e) => update(i, { boarding: e.target.checked })}
                    />
                    {t("cable.boarding")}
                  </label>
                )}
                <label className="flex items-center gap-1">
                  {t("cable.groundHeight")}
                  <input
                    type="number"
                    aria-label={t("cable.groundHeightOf", { n: i + 1 })}
                    className="w-20 rounded border border-slate-300 px-1.5 py-1"
                    value={heights[i] ?? s.elevation_m}
                    onChange={(e) =>
                      update(i, { elevation_m: Number(e.target.value) || 0, elevation_typed: true })
                    }
                  />
                  {t("kit.m")}
                </label>
                {current && !s.elevation_typed && (
                  <span className="text-slate-500">{t("cable.fromTerrain")}</span>
                )}
                {useTerrain && s.elevation_typed && (
                  <button
                    type="button"
                    className="text-blue-700 underline"
                    onClick={() => update(i, { elevation_typed: false })}
                  >
                    {t("cable.useTerrain")}
                  </button>
                )}
                {view?.stations[i] && !end && (
                  <span className="text-slate-500">
                    {t("cable.turns", { deg: Math.round(view.stations[i].deflection_deg) })}
                  </span>
                )}
              </div>
              {sec && i < doc.stations.length - 1 && (
                <div className="mt-2 border-t border-slate-100 pt-1.5 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">
                      {tn(sec.manual ? "cable.sectionYours" : "cable.sectionAuto", sec.towers.length, {
                        to: i + 2,
                        len: fmtLen(sec.length_m),
                        clearance: Math.round(sec.min_clearance_m),
                      })}
                    </span>
                    {sec.manual ? (
                      <button
                        type="button"
                        className="text-blue-700 underline"
                        onClick={() => setTowers(i, null)}
                      >
                        {t("cable.backToAuto")}
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="text-blue-700 underline"
                        onClick={() =>
                          setTowers(
                            i,
                            sec.towers.map((t) => ({ at_m: t.at_m, height_m: t.height_m })),
                          )
                        }
                      >
                        {t("cable.editTowers")}
                      </button>
                    )}
                  </div>
                  {sec.manual && (
                    <div className="mt-1 flex flex-col gap-1">
                      {(doc.towers[i] ?? []).map((tw, k) => (
                        <div key={k} className="flex items-center gap-1.5">
                          {t("cable.towerAt")}
                          <input
                            type="number"
                            aria-label={t("cable.towerPosition", {
                              section: i + 1,
                              tower: k + 1,
                            })}
                            className="w-20 rounded border border-slate-300 px-1.5 py-0.5"
                            value={Math.round(tw.at_m)}
                            onChange={(e) =>
                              setTowers(
                                i,
                                (doc.towers[i] ?? []).map((x, j) =>
                                  j === k ? { ...x, at_m: Number(e.target.value) } : x,
                                ),
                              )
                            }
                          />
                          {t("cable.mHeight")}
                          <input
                            type="number"
                            aria-label={t("cable.towerHeight", {
                              section: i + 1,
                              tower: k + 1,
                            })}
                            className="w-16 rounded border border-slate-300 px-1.5 py-0.5"
                            value={Math.round(tw.height_m ?? system.tower_height_m)}
                            onChange={(e) =>
                              setTowers(
                                i,
                                (doc.towers[i] ?? []).map((x, j) =>
                                  j === k ? { ...x, height_m: Number(e.target.value) } : x,
                                ),
                              )
                            }
                          />
                          {t("kit.m")}
                          <button
                            type="button"
                            className="text-red-700 underline"
                            onClick={() =>
                              setTowers(
                                i,
                                (doc.towers[i] ?? []).filter((_, j) => j !== k),
                              )
                            }
                          >
                            {t("kit.remove")}
                          </button>
                        </div>
                      ))}
                      <button
                        type="button"
                        className="self-start text-blue-700 underline"
                        onClick={() =>
                          setTowers(i, [
                            ...(doc.towers[i] ?? []),
                            { at_m: sec.length_m / 2, height_m: system.tower_height_m },
                          ])
                        }
                      >
                        {t("cable.addTower")}
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </section>
      <p className="text-[11px] text-slate-500">
        {t("kit.valuesFrom", {
          plugin: found?.plugin.name ?? t("cable.plugin"),
          context: contextLabel(doc.mode, doc.system),
        })}{" "}
        {t(onSave ? "kit.savedWithProject" : "kit.keptHere")}
      </p>
    </div>
  );
  return (
    <>
      {/* Add stations and Select are buttons under the map's zoom and north buttons. */}
      <MapToolGroup map={map} label={t("kit.tool")} order={20}>
        <MapToolButton
          label={t("cable.addStations")}
          icon={<AddStationIcon size={17} />}
          pressed={mode === "add"}
          testId="cable-add"
          onClick={() => setMode("add")}
        />
        <MapToolButton
          label={t("kit.select")}
          icon={<SelectIcon size={17} />}
          pressed={mode === "select"}
          testId="cable-select"
          onClick={() => setMode("select")}
        />
      </MapToolGroup>
      {panel ? createPortal(body, panel) : body}
    </>
  );
}

/** Purpose: the point half way between two, or undefined when either is missing. */
function midpoint(a: LonLat | undefined, b: LonLat | undefined): LonLat | undefined {
  return a && b ? [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] : undefined;
}
