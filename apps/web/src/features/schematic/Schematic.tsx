import { ColourVisionPicker, colourVisionStyle, useColourVision } from "../../map/colourVision";
import { type ReactNode, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useI18n } from "../../i18n/i18n";
import type { PluginLineInput } from "../journey-planner/network";
import type { Network, RailEngineLoader } from "../railways/types";
import type { StreetLinesDoc } from "../street-lines/saved";
import type { HeightsFetcher } from "../tables/railBuild";
import {
  EMPTY_SCHEMATIC,
  LABEL_SIZE_MAX,
  LABEL_SIZE_MIN,
  LAYER_LABEL,
  labelSizeOf,
  type SchematicArea,
  type SchematicDoc,
  useModeLabel,
  STATION_SHAPES,
  MAP_STYLES,
} from "./common";
import { pluginVehicleFacts, useLineProfile, useSchematicDetailsState, withPluginVehicles } from "./details";
import { useConsoleMessage } from "../../shell/messageConsole";
import type { SavedPluginLine } from "../../kits/saved";
import { DEFAULT_LONG_RUN, defaultOrigin, LONG_RUN_CHOICES } from "./layout";
import { useLoomLayout } from "./loom";
import { INTERCHANGE_GAPS } from "./interchanges";
import { readLogo } from "./logo";
import { STATION_FEATURES, type StationFeature, symbolLabel } from "../stations/features";
import type { LonLat } from "../street-lines/types";
import { type Layer, LAYERS, schematicNetwork, type SchematicNetwork } from "./lines";
import { dropView, newView, onlyLayers, putView, viewsOf } from "./views";
import { type AreaDraft, NetworkMap } from "./NetworkMap";
import { StripMap } from "./StripMap";
import { loadWater, waterBox, type WaterLoader, type WaterShapes } from "./water";
import { withCorridors } from "./corridors";

export { EMPTY_SCHEMATIC, type SchematicArea, type SchematicDoc };

/** Where the diagram sits in its pane: moved by `x`, `y` (px) and drawn at `k` times its size. */
interface Cam {
  x: number;
  y: number;
  k: number;
}
const MIN_ZOOM = 0.05;
const MAX_ZOOM = 8;

/** Purpose: the place that shows the whole diagram in the pane, centred, with a margin (1:1 until both are measured). */
function fitCam([bw, bh]: [number, number], [w, h]: [number, number]): Cam {
  if (!bw || !bh || !w || !h) return { x: 0, y: 0, k: 1 };
  const m = 16;
  const k = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.min((bw - 2 * m) / w, (bh - 2 * m) / h)));
  return { k, x: (bw - w * k) / 2, y: Math.max(m, (bh - h * k) / 2) };
}

/** Purpose: the icon of the fit button: four corners of a frame. */
function FitIcon() {
  return (
    // In the button's text colour, which dark mode turns light.
    <span className="flex h-full w-full items-center justify-center text-slate-800" aria-hidden="true">
      <svg viewBox="0 0 24 24" width="18" height="18">
        <path
          d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </span>
  );
}

/** Colours offered for tariff zones and landmarks. */
const AREA_COLORS = ["#dc2626", "#2563eb", "#16a34a", "#9333ea", "#ea580c", "#0891b2", "#78716c"];

/**
 * Purpose: the water around a network, fetched once per box while water is switched on.
 * Output: the shapes, or null while loading, when off, or when OpenStreetMap is unavailable.
 */
function useWater(points: string, on: boolean, load: WaterLoader): WaterShapes | null {
  const [water, setWater] = useState<WaterShapes | null>(null);
  useEffect(() => {
    let live = true;
    const box = on ? waterBox(JSON.parse(points) as [number, number][]) : null;
    if (!box) {
      setWater(null);
      return;
    }
    load(box)
      .then((w) => live && setWater(w))
      .catch(() => live && setWater(null));
    return () => {
      live = false;
    };
  }, [points, on, load]);
  return water;
}

/**
 * The Schematic tab (ADR-0025, ADR-0041; FR-SCH-01..03): the network map with every line drawn schematically
 * (45° sections, lines side by side where they share a section, rounded corners), mode layers to show or hide,
 * stations to drag, click and label, status and feature symbols, water and the planner's tariff zones and
 * landmarks; a strip map per line with its connections, driving times, service, levels and ground heights
 * (exported from Project preferences). Edits are saved with the project when `onDoc` is given; without it
 * the diagram is view only.
 */
export function Schematic(props: SchematicProps) {
  const { railway, streetLines, pluginLines = [], pluginTools, prefs, doc, onDoc, projectName } = props;
  const { t } = useI18n();
  // The plugin lines arrive as a new list on every render of the workspace: compare their content.
  const pluginJson = JSON.stringify(pluginLines);
  const full = useMemo(
    () =>
      withPluginVehicles(
        schematicNetwork(railway, streetLines, JSON.parse(pluginJson) as PluginLineInput[], prefs),
        pluginVehicleFacts(pluginTools, prefs),
      ),
    [railway, streetLines, pluginJson, prefs, pluginTools],
  );
  const present = LAYERS.filter((l) => full.lines.some((x) => x.layer === l));
  const views = viewsOf(doc);
  const [viewId, setViewId] = useState<string | null>(null);
  const view = views.find((v) => v.id === viewId) ?? null;
  // A change made while the map's own edits are on their way (its layout, say) goes into the latest document.
  const latestDoc = useRef(doc);
  latestDoc.current = doc;
  const viewSet = useMemo(
    () =>
      onDoc && view
        ? (next: SchematicDoc) => onDoc(putView(latestDoc.current ?? EMPTY_SCHEMATIC, view.id, next))
        : undefined,
    [onDoc, view],
  );
  const addView = () => {
    if (!onDoc) return;
    const cur = latestDoc.current ?? EMPTY_SCHEMATIC;
    // A map of the first mode that has none of its own yet, else of every mode.
    const own = new Set(viewsOf(cur).flatMap((v) => (v.layers.length === 1 ? v.layers : [])));
    const first = present.find((l) => !own.has(l));
    const next = newView(
      cur,
      first ? [first] : present,
      first ? t(LAYER_LABEL[first]) : t("schematic.maps.defaultName", { n: viewsOf(cur).length + 2 }),
    );
    onDoc({ ...cur, views: [...viewsOf(cur), next] });
    setViewId(next.id);
  };
  const removeView = () => {
    if (!onDoc || !view || !window.confirm(t("schematic.maps.deleteConfirm", { name: view.name }))) return;
    onDoc(dropView(latestDoc.current ?? EMPTY_SCHEMATIC, view.id));
    setViewId(null);
  };
  const viewBar = (views.length > 0 || (onDoc && present.length > 0)) && (
    <fieldset className="flex flex-col gap-2">
      <legend className="caps mb-2">{t("schematic.maps")}</legend>
      <span className="field">
        <select
          aria-label={t("schematic.maps")}
          value={view?.id ?? ""}
          onChange={(e) => setViewId(e.target.value || null)}
        >
          <option value="">{t("schematic.maps.main")}</option>
          {views.map((v) => (
            <option key={v.id} value={v.id}>
              {v.name}
            </option>
          ))}
        </select>
      </span>
      {view && (
        <label className="flex flex-col gap-1.5">
          <span className="text-sm text-slate-700">{t("schematic.maps.name")}</span>
          <span className="field">
            <input
              type="text"
              value={view.name}
              maxLength={80}
              disabled={!viewSet}
              onChange={(e) => viewSet?.({ ...view, name: e.target.value } as SchematicDoc)}
            />
          </span>
        </label>
      )}
      {onDoc && (
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn" onClick={addView}>
            {t("schematic.maps.new")}
          </button>
          {view && (
            <button type="button" className="btn" onClick={removeView}>
              {t("schematic.maps.delete")}
            </button>
          )}
        </div>
      )}
      <p className="m-0 text-xs text-slate-500">{t("schematic.maps.hint")}</p>
    </fieldset>
  );
  return (
    <SchematicPane
      key={view?.id ?? ""}
      {...props}
      full={full}
      present={present}
      doc={view ?? doc}
      onDoc={view ? viewSet : onDoc}
      layers={view?.layers ?? null}
      projectName={view ? `${projectName} · ${view.name}` : projectName}
      viewBar={viewBar || null}
    />
  );
}

interface SchematicProps {
  railway: Network | null | undefined;
  /**
   * The railway the strip maps' rail details are worked out from (the railway as last calculated; null while it
   * was never calculated); `railway` when absent.
   */
  detailsRailway?: Network | null;
  streetLines: StreetLinesDoc | null | undefined;
  pluginLines?: readonly PluginLineInput[];
  /** The saved plugin tools: their cable cars and ferries count vehicles as the Tables tab does. */
  pluginTools?: Readonly<Record<string, SavedPluginLine>>;
  /** The project's preference values: how near stops must be to be one station (library's when absent). */
  prefs?: Record<string, number>;
  doc: SchematicDoc | null | undefined;
  onDoc?: (d: SchematicDoc) => void;
  projectName: string;
  /** Opens the Create tab (shown when there are no lines yet). */
  onCreate?: () => void;
  /**
   * The project's railway is not calculated yet (or its first calculation was cancelled): without lines the
   * notice above says so, and the schematic does not also say there are no lines (Webtop retest 2026-12-08).
   */
  notCalculated?: boolean;
  /** Tests inject the rail engine, the terrain heights and the water. */
  loadRail?: RailEngineLoader;
  fetchHeights?: HeightsFetcher;
  waterLoader?: WaterLoader;
}

/**
 * Purpose: one map of the Schematic tab: the main map (`layers` null) or one of the project's other maps, which
 * draws only the lines of its mode layers.
 */
function SchematicPane({
  railway,
  detailsRailway = railway,
  full,
  present: presentAll,
  doc,
  onDoc,
  projectName,
  onCreate,
  notCalculated = false,
  layers,
  viewBar,
  loadRail,
  fetchHeights,
  waterLoader = loadWater,
}: SchematicProps & {
  /** Every line of the project, with the plugin tools' vehicles. */
  full: SchematicNetwork;
  /** The mode layers the project has lines of. */
  present: Layer[];
  /** The layers this map draws; null for the main map, which draws every layer not switched off. */
  layers: Layer[] | null;
  /** Picks, adds and removes the project's maps. */
  viewBar: ReactNode;
}) {
  const { t, tn } = useI18n();
  const modeLabel = useModeLabel();
  const cvd = useColourVision();
  const d = doc ?? EMPTY_SCHEMATIC;
  const layersKey = layers?.join(",") ?? null;
  const base = useMemo(
    () =>
      withCorridors(
        layersKey === null ? full : onlyLayers(full, layersKey ? (layersKey.split(",") as Layer[]) : []),
      ),
    [full, layersKey],
  );
  // The diagram is drawn at once from the service lines; what the rail engine adds for the strip maps (driving
  // times, levels, track lengths) comes from the railway as last calculated, and the console says while it loads.
  const { net, busy } = useSchematicDetailsState(base, detailsRailway, loadRail, fetchHeights);
  useConsoleMessage("system", t("schematic.title"), busy ? t("schematic.details.loading") : null);
  const [view, setView] = useState<"network" | "line">("network");
  const [lineId, setLineId] = useState<string | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [draft, setDraft] = useState<AreaDraft | null>(null);
  // While an area is drawn, Ctrl+Z (Cmd+Z) takes back its last corner instead of undoing a change to the drawings.
  const drawingArea = draft !== null;
  useEffect(() => {
    if (!drawingArea) return;
    const onKey = (ev: KeyboardEvent) => {
      if (!(ev.metaKey || ev.ctrlKey) || ev.altKey || ev.shiftKey || ev.key.toLowerCase() !== "z") return;
      const target = ev.target as HTMLElement | null;
      if (target && (["INPUT", "SELECT", "TEXTAREA"].includes(target.tagName) || target.isContentEditable))
        return;
      ev.preventDefault();
      ev.stopImmediatePropagation();
      setDraft((d) => (d ? { points: d.points.slice(0, -1) } : d));
    };
    // Before the project's own undo, which listens on the window too.
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [drawingArea]);
  const [areaId, setAreaId] = useState<string | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  // The diagram moves like the maps: drag to pan, the wheel or two fingers zoom about the pointer, and the +, −
  // and fit buttons. `cam` is null while the diagram is fitted to the pane.
  const box = useRef<HTMLDivElement>(null);
  const hasLines = net.lines.length > 0;
  const [cam, setCam] = useState<Cam | null>(null);
  const [boxSize, setBoxSize] = useState<[number, number]>([0, 0]);
  const [svgSize, setSvgSize] = useState<[number, number]>([0, 0]);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () =>
      setBoxSize((p) =>
        p[0] === el.clientWidth && p[1] === el.clientHeight ? p : [el.clientWidth, el.clientHeight],
      );
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [hasLines]);
  // Another view or line opens fitted.
  useEffect(() => setCam(null), [view, lineId]);
  const v = cam ?? fitCam(boxSize, svgSize);
  const camNow = useRef(v);
  camNow.current = v;
  const zoomBy = (factor: number, at?: { x: number; y: number }) => {
    const el = box.current;
    const c = camNow.current;
    const ax = at?.x ?? (el?.clientWidth ?? 0) / 2;
    const ay = at?.y ?? (el?.clientHeight ?? 0) / 2;
    const k = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, c.k * factor));
    const r = k / c.k;
    setCam({ k, x: ax - (ax - c.x) * r, y: ay - (ay - c.y) * r });
  };
  const zoomNow = useRef(zoomBy);
  zoomNow.current = zoomBy;
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      // Lines and pages scroll in bigger steps than pixels.
      const dy = e.deltaY * (e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? 400 : 1);
      zoomNow.current(Math.pow(1.25, -Math.max(-300, Math.min(300, dy)) / 100), {
        x: e.clientX - r.left,
        y: e.clientY - r.top,
      });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);
  // The pointers down on the pane: one pans, two pinch.
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<{
    cam: Cam;
    at: { x: number; y: number };
    dist: number;
    moved: boolean;
  } | null>(null);
  const startGesture = () => {
    const ps = [...pointers.current.values()];
    if (!ps.length) {
      gesture.current = null;
      return;
    }
    const at = {
      x: ps.reduce((a, p) => a + p.x, 0) / ps.length,
      y: ps.reduce((a, p) => a + p.y, 0) / ps.length,
    };
    const dist = ps.length > 1 ? Math.hypot(ps[1]!.x - ps[0]!.x, ps[1]!.y - ps[0]!.y) : 0;
    gesture.current = { cam: camNow.current, at, dist, moved: gesture.current?.moved ?? false };
  };
  const onPanStart = (e: React.PointerEvent<HTMLDivElement>) => {
    const tg = e.target as Element;
    // Stations, names, area corners and the pop-up keep their own pointer.
    if (
      e.button !== 0 ||
      tg.closest("[data-station], [data-corner], [data-placed], [role=dialog], .maplibregl-ctrl")
    )
      return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    startGesture();
  };
  const onPanMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const g = gesture.current;
    if (!g || !pointers.current.has(e.pointerId)) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const ps = [...pointers.current.values()];
    const at = {
      x: ps.reduce((a, p) => a + p.x, 0) / ps.length,
      y: ps.reduce((a, p) => a + p.y, 0) / ps.length,
    };
    if (!g.moved && Math.hypot(at.x - g.at.x, at.y - g.at.y) < 5 && ps.length < 2) return;
    g.moved = true;
    let k = g.cam.k;
    if (ps.length > 1 && g.dist > 0)
      k = Math.min(
        MAX_ZOOM,
        Math.max(MIN_ZOOM, (g.cam.k * Math.hypot(ps[1]!.x - ps[0]!.x, ps[1]!.y - ps[0]!.y)) / g.dist),
      );
    const r = box.current?.getBoundingClientRect();
    const ox = r?.left ?? 0;
    const oy = r?.top ?? 0;
    // The point under the fingers at the start stays under them.
    const sx = g.at.x - ox;
    const sy = g.at.y - oy;
    const ratio = k / g.cam.k;
    setCam({ k, x: at.x - ox - (sx - g.cam.x) * ratio, y: at.y - oy - (sy - g.cam.y) * ratio });
  };
  const onPanEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!pointers.current.delete(e.pointerId)) return;
    const moved = gesture.current?.moved ?? false;
    if (pointers.current.size) {
      startGesture();
      return;
    }
    gesture.current = null;
    // A pan is not a click: it must not deselect a station, open a line or add an area corner.
    if (moved) {
      // The click comes right after the pointer is released; drop the guard if none does.
      const swallow = (ev: MouseEvent) => ev.stopPropagation();
      window.addEventListener("click", swallow, { capture: true, once: true });
      setTimeout(() => window.removeEventListener("click", swallow, { capture: true }), 0);
    }
  };
  const water = useWater(
    JSON.stringify(base.stations.map((s) => s.lonlat)),
    view === "network" && d.water !== false,
    waterLoader,
  );
  // The drawing's own size, read once it is drawn: it changes with the lines, the view and the edits, and with
  // the layout, which comes from its engine after the render that asked for it (`onLaid`).
  const measureSvg = useCallback(() => {
    const svg = svgRef.current;
    const w = Number(svg?.getAttribute("width")) || 0;
    const h = Number(svg?.getAttribute("height")) || 0;
    setSvgSize((p) => (p[0] === w && p[1] === h ? p : [w, h]));
  }, []);
  useLayoutEffect(() => measureSvg(), [measureSvg, hasLines, view, lineId, net, d, water]);

  const line = net.lines.find((l) => l.id === lineId) ?? net.lines[0] ?? null;
  const profile = useLineProfile(view === "line" ? line : null, fetchHeights);
  const present = layers ? presentAll : LAYERS.filter((l) => net.lines.some((x) => x.layer === l));
  const hidden = new Set(layers ? [] : (d.hidden ?? []));
  const set = (patch: Partial<SchematicDoc>) => {
    // The project card shows the main map: another map keeps no card picture.
    if (layers && Object.keys(patch).every((k) => k === "thumb")) return;
    onDoc?.({ ...d, ...patch });
  };
  // LOOM's layout from the server replaces the quick one when it comes, and is saved with the project; the
  // console says while it is made. The save goes through the latest doc, since the planner may edit meanwhile.
  const latestSet = useRef(set);
  useEffect(() => {
    latestSet.current = set;
  });
  const [lox, loy] = d.origin ?? defaultOrigin(net);
  const loomOrigin = useMemo((): LonLat => [lox, loy], [lox, loy]);
  const laid = useLoomLayout(
    net,
    d,
    loomOrigin,
    d.longRun ?? DEFAULT_LONG_RUN,
    onDoc ? (loom) => latestSet.current({ loom }) : undefined,
  );
  useConsoleMessage("system", t("schematic.title"), laid.busy ? t("schematic.layout.loading") : null);
  useConsoleMessage(
    "error",
    t("schematic.title"),
    laid.error !== null ? t("schematic.layout.failed", { error: laid.error }) : null,
  );
  const [logoFailed, setLogoFailed] = useState(false);
  useConsoleMessage("error", t("schematic.title"), logoFailed ? t("schematic.logo.failed") : null);
  const shownDoc = laid.loom && laid.loom !== d.loom ? { ...d, loom: laid.loom } : d;
  const areas = d.areas ?? [];
  const placed = d.placed ?? [];
  const area = areas.find((a) => a.id === areaId) ?? null;
  const setArea = (patch: Partial<SchematicArea>) =>
    set({ areas: areas.map((a) => (a.id === areaId ? { ...a, ...patch } : a)) });
  const openLine = (id: string) => {
    setLineId(id);
    setSelected(null);
    setView("line");
  };
  const finishArea = () => {
    if (!draft || draft.points.length < 3) return;
    const id = `a${Date.now().toString(36)}`;
    const next: SchematicArea = {
      id,
      name: t("schematic.area.defaultName", { n: areas.length + 1 }),
      kind: "zone",
      color: AREA_COLORS[areas.length % AREA_COLORS.length]!,
      points: draft.points,
    };
    set({ origin: d.origin ?? defaultOrigin(net), areas: [...areas, next], showAreas: true });
    setDraft(null);
    setAreaId(id);
  };

  // The chips of the mode layers: the main map switches layers off, another map picks the layers it draws.
  const layerChips = (layers ? present.length > 0 : present.length > 1) && (
    <fieldset>
      <legend className="caps mb-2">{t(layers ? "schematic.maps.layers" : "schematic.layers")}</legend>
      <div className="flex flex-wrap gap-1.5">
        {present.map((l) => (
          <button
            key={l}
            type="button"
            className="chip"
            aria-pressed={layers ? layers.includes(l) : !hidden.has(l)}
            onClick={() => {
              if (!onDoc) return;
              if (layers) {
                const next = layers.includes(l) ? layers.filter((x) => x !== l) : [...layers, l];
                set({ layers: LAYERS.filter((x) => next.includes(x)) } as Partial<SchematicDoc>);
                return;
              }
              const next = new Set(hidden);
              if (next.has(l)) next.delete(l);
              else next.add(l);
              set({ hidden: LAYERS.filter((x) => next.has(x)) });
            }}
            disabled={!onDoc}
          >
            {t(LAYER_LABEL[l])}
          </button>
        ))}
      </div>
    </fieldset>
  );

  if (!net.lines.length && layers)
    return (
      <div className="h-full overflow-y-auto bg-slate-50">
        <section
          aria-label={t("schematic.title")}
          className="mx-auto flex max-w-3xl flex-col gap-4 px-4 py-8 md:px-8"
        >
          {viewBar}
          <p className="m-0 rounded-xl border border-dashed border-slate-300 bg-white px-4 py-5 text-slate-700">
            {t("schematic.maps.empty")}
          </p>
          {layerChips}
        </section>
      </div>
    );
  if (!net.lines.length && notCalculated) return null;
  if (!net.lines.length)
    return (
      <div className="h-full overflow-y-auto bg-slate-50">
        <section aria-label={t("schematic.title")} className="mx-auto max-w-3xl px-4 py-8 md:px-8 md:py-12">
          <p className="text-slate-600">{t("schematic.intro")}</p>
          <p className="mt-6 rounded-xl border border-dashed border-slate-300 bg-white px-4 py-5 text-slate-700">
            {t("schematic.empty")}
          </p>
          {onCreate && (
            <button type="button" className="btn btn-pri mt-4" onClick={onCreate}>
              {t("schematic.toCreate")}
            </button>
          )}
        </section>
      </div>
    );

  return (
    <div className="flex h-full min-h-0 flex-col md:flex-row">
      <div
        ref={box}
        className="relative min-h-0 min-w-0 flex-1 touch-none overflow-hidden bg-slate-100 select-none"
        style={{ minHeight: 320 }}
        onPointerDown={onPanStart}
        onPointerMove={onPanMove}
        onPointerUp={onPanEnd}
        onPointerCancel={onPanEnd}
      >
        <div className="maplibregl-ctrl-top-right">
          <div className="maplibregl-ctrl maplibregl-ctrl-group">
            <button
              type="button"
              className="maplibregl-ctrl-zoom-in"
              aria-label={t("schematic.zoomIn")}
              title={t("schematic.zoomIn")}
              onClick={() => zoomBy(1.25)}
            >
              <span className="maplibregl-ctrl-icon" aria-hidden="true" />
            </button>
            <button
              type="button"
              className="maplibregl-ctrl-zoom-out"
              aria-label={t("schematic.zoomOut")}
              title={t("schematic.zoomOut")}
              onClick={() => zoomBy(1 / 1.25)}
            >
              <span className="maplibregl-ctrl-icon" aria-hidden="true" />
            </button>
            <button
              type="button"
              aria-label={t("schematic.zoomFit")}
              title={t("schematic.zoomFit")}
              aria-pressed={cam === null}
              onClick={() => setCam(null)}
            >
              <FitIcon />
            </button>
          </div>
        </div>
        <div
          className="absolute top-0 left-0 w-max origin-top-left"
          style={{ ...colourVisionStyle(cvd), transform: `translate(${v.x}px, ${v.y}px)` }}
        >
          {view === "network" ? (
            <NetworkMap
              svgRef={svgRef}
              net={net}
              doc={shownDoc}
              hidden={hidden}
              zoom={v.k}
              editable={!!onDoc}
              onDoc={set}
              title={projectName}
              modeLabel={modeLabel}
              selected={selected}
              onSelect={setSelected}
              onLine={openLine}
              water={water}
              draft={draft}
              onDraft={setDraft}
              onLaid={measureSvg}
              selectedArea={areaId}
            />
          ) : (
            line && (
              <StripMap
                svgRef={svgRef}
                net={net}
                line={line}
                doc={d}
                profile={profile}
                zoom={v.k}
                modeLabel={modeLabel}
                title={projectName}
              />
            )
          )}
        </div>
      </div>
      <aside
        aria-label={t("schematic.title")}
        className="flex max-h-[50%] shrink-0 flex-col gap-4 overflow-y-auto border-t border-slate-200 bg-white p-4 md:max-h-none md:w-80 md:border-t-0 md:border-s md:p-5"
      >
        {viewBar}
        <div className="seg" role="tablist" aria-label={t("schematic.title")}>
          <button
            type="button"
            role="tab"
            aria-selected={view === "network"}
            onClick={() => setView("network")}
          >
            {t("schematic.view.network")}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={view === "line"}
            onClick={() => {
              setDraft(null);
              setView("line");
            }}
          >
            {t("schematic.view.line")}
          </button>
        </div>

        {view === "line" && (
          <label className="flex flex-col gap-1.5">
            <span className="caps">{t("schematic.pickLine")}</span>
            <span className="field">
              <select value={line?.id ?? ""} onChange={(e) => setLineId(e.target.value)}>
                {net.lines.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name} · {modeLabel(l.mode)}
                  </option>
                ))}
              </select>
            </span>
          </label>
        )}

        {view === "network" && layerChips}
        <ColourVisionPicker />
        <fieldset className="flex flex-col gap-1">
          <legend className="caps mb-2">{t("schematic.drawing")}</legend>
          {(
            [
              ...(view === "network"
                ? ([
                    ["straighten", "schematic.straighten"],
                    ["curves", "schematic.curves"],
                    ["snap", "schematic.snap"],
                  ] as const)
                : []),
              ["symbols", "schematic.showStatuses"],
              ["features", "schematic.showFeatures"],
              ...(view === "network"
                ? ([
                    ["water", "schematic.showWater"],
                    // Straightening rivers only means something while the water is shown.
                    ...(d.water === false ? [] : ([["straightRivers", "schematic.straightRivers"]] as const)),
                    ["showAreas", "schematic.showAreas"],
                  ] as const)
                : []),
            ] as const
          ).map(([k, label]) => (
            <label key={k} className="flex min-h-9 items-center gap-2.5 text-sm">
              <input
                type="checkbox"
                className="h-4 w-4"
                checked={d[k] !== false}
                disabled={!onDoc}
                onChange={(e) => set({ [k]: e.target.checked })}
              />
              {t(label)}
            </label>
          ))}
        </fieldset>

        {view === "network" && (
          <>
            <label className="flex flex-col gap-1.5">
              <span className="caps">{t("schematic.subtitle")}</span>
              <span className="field">
                <input
                  value={d.subtitle ?? ""}
                  maxLength={120}
                  disabled={!onDoc}
                  onChange={(e) => set({ subtitle: e.target.value || undefined })}
                />
              </span>
            </label>
            <div className="flex flex-col gap-1.5">
              <label className="caps" htmlFor="schematic-logo">
                {t("schematic.logo")}
              </label>
              <input
                id="schematic-logo"
                type="file"
                accept="image/*"
                className="text-sm"
                disabled={!onDoc}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  // The latest edits, since reading the file takes a moment.
                  if (file)
                    readLogo(file).then(
                      (logo) => {
                        setLogoFailed(false);
                        latestSet.current({ logo });
                      },
                      () => setLogoFailed(true),
                    );
                }}
              />
              {d.logo && onDoc && (
                <button type="button" className="btn self-start" onClick={() => set({ logo: undefined })}>
                  {t("schematic.logo.remove")}
                </button>
              )}
            </div>
            <label className="flex flex-col gap-1.5">
              <span className="caps">{t("schematic.nameSize")}</span>
              <span className="flex items-center gap-3">
                <input
                  type="range"
                  className="min-w-0 flex-1"
                  min={LABEL_SIZE_MIN}
                  max={LABEL_SIZE_MAX}
                  step={1}
                  value={labelSizeOf(d)}
                  disabled={!onDoc}
                  aria-valuetext={`${labelSizeOf(d)} px`}
                  onChange={(e) => set({ labelSize: Number(e.target.value) })}
                />
                <span className="w-12 text-end text-sm tabular-nums">{labelSizeOf(d)} px</span>
              </span>
            </label>
            <label className="flex flex-col gap-1.5">
              <span className="caps">{t("schematic.longRuns")}</span>
              <span className="field">
                <select
                  value={d.longRun ?? DEFAULT_LONG_RUN}
                  disabled={!onDoc}
                  onChange={(e) => set({ longRun: Number(e.target.value) })}
                >
                  {LONG_RUN_CHOICES.map((n) => (
                    <option key={n} value={n}>
                      {n ? t("schematic.longRuns.max", { n }) : t("schematic.longRuns.off")}
                    </option>
                  ))}
                </select>
              </span>
            </label>
            <label className="flex flex-col gap-1.5">
              <span className="caps">{t("schematic.interchangeGap")}</span>
              <span className="field">
                <select
                  value={d.interchangeGap ?? 0}
                  disabled={!onDoc}
                  onChange={(e) => set({ interchangeGap: Number(e.target.value) || undefined })}
                >
                  {INTERCHANGE_GAPS.map((n) => (
                    <option key={n} value={n}>
                      {n ? t("schematic.outline.px", { n }) : t("schematic.interchangeGap.auto")}
                    </option>
                  ))}
                </select>
              </span>
            </label>
            {d.water !== false && (
              <label className="flex flex-col gap-1.5">
                <span className="caps">{t("schematic.riverStyle")}</span>
                <span className="field">
                  <select
                    value={d.riverStyle ?? ""}
                    disabled={!onDoc}
                    onChange={(e) => set({ riverStyle: e.target.value === "wide" ? "wide" : undefined })}
                  >
                    <option value="">{t("schematic.river.thin")}</option>
                    <option value="wide">{t("schematic.river.wide")}</option>
                  </select>
                </span>
              </label>
            )}
            <label className="flex flex-col gap-1.5">
              <span className="caps">{t("schematic.mapStyle")}</span>
              <span className="field">
                <select
                  value={d.mapStyle ?? ""}
                  disabled={!onDoc}
                  onChange={(e) =>
                    set({ mapStyle: (e.target.value || undefined) as SchematicDoc["mapStyle"] })
                  }
                >
                  <option value="">{t("schematic.mapStyle.berlin")}</option>
                  {MAP_STYLES.map((k) => (
                    <option key={k} value={k}>
                      {t(`schematic.mapStyle.${k}`)}
                    </option>
                  ))}
                </select>
              </span>
            </label>
            <label className="flex flex-col gap-1.5">
              <span className="caps">{t("schematic.stationShape")}</span>
              <span className="field">
                <select
                  value={d.stationShape ?? ""}
                  disabled={!onDoc}
                  onChange={(e) =>
                    set({ stationShape: (e.target.value || undefined) as SchematicDoc["stationShape"] })
                  }
                >
                  <option value="">{t("schematic.shape.ticks")}</option>
                  {STATION_SHAPES.map((k) => (
                    <option key={k} value={k}>
                      {t(`schematic.shape.${k}`)}
                    </option>
                  ))}
                </select>
              </span>
            </label>
            <section aria-label={t("schematic.placed")} className="flex flex-col gap-2">
              <h2 className="caps">{t("schematic.placed")}</h2>
              {placed.length > 0 && (
                <ul className="flex flex-col gap-1">
                  {placed.map((m) => {
                    const name =
                      m.kind === "icon"
                        ? t(symbolLabel(m.icon))
                        : (net.lines.find((l) => l.id === m.line)?.name ?? m.line);
                    return (
                      <li key={m.id} className="flex items-center gap-2 text-sm">
                        <span className="flex-1">{name}</span>
                        {onDoc && (
                          <button
                            type="button"
                            className="icon-btn"
                            aria-label={t("schematic.placed.remove", { name })}
                            onClick={() => set({ placed: placed.filter((x) => x.id !== m.id) })}
                          >
                            ×
                          </button>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
              {onDoc && (
                <>
                  <label className="flex flex-col gap-1">
                    <span className="text-xs text-slate-500">{t("schematic.placed.badge")}</span>
                    <span className="field">
                      <select
                        value=""
                        onChange={(e) =>
                          e.target.value &&
                          set({
                            placed: [
                              ...placed,
                              { id: `p${Date.now().toString(36)}`, kind: "badge", line: e.target.value },
                            ],
                          })
                        }
                      >
                        <option value="">…</option>
                        {net.lines.map((l) => (
                          <option key={l.id} value={l.id}>
                            {l.name}
                          </option>
                        ))}
                      </select>
                    </span>
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="text-xs text-slate-500">{t("schematic.placed.icon")}</span>
                    <span className="field">
                      <select
                        value=""
                        onChange={(e) =>
                          e.target.value &&
                          set({
                            placed: [
                              ...placed,
                              {
                                id: `p${Date.now().toString(36)}`,
                                kind: "icon",
                                icon: e.target.value as StationFeature,
                              },
                            ],
                          })
                        }
                      >
                        <option value="">…</option>
                        {STATION_FEATURES.map((f) => (
                          <option key={f} value={f}>
                            {t(symbolLabel(f))}
                          </option>
                        ))}
                      </select>
                    </span>
                  </label>
                </>
              )}
            </section>
            <section aria-label={t("schematic.areas")} className="flex flex-col gap-2">
              <h2 className="caps">{t("schematic.areas")}</h2>
              {areas.length > 0 && (
                <ul className="flex flex-col gap-1">
                  {areas.map((a) => (
                    <li key={a.id}>
                      <button
                        type="button"
                        aria-pressed={a.id === areaId}
                        className={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-start text-sm ${a.id === areaId ? "bg-blue-50 font-semibold" : "hover:bg-slate-50"}`}
                        onClick={() => setAreaId(a.id === areaId ? null : a.id)}
                      >
                        <span
                          className="h-3.5 w-5 shrink-0 rounded-sm border-2"
                          style={{ borderColor: a.color, background: `${a.color}22` }}
                        />
                        {a.name}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              {area && onDoc && (
                <div className="flex flex-col gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3">
                  <label className="flex flex-col gap-1">
                    <span className="text-xs text-slate-500">{t("schematic.area.name")}</span>
                    <span className="field">
                      <input
                        value={area.name}
                        maxLength={80}
                        onChange={(e) => setArea({ name: e.target.value })}
                      />
                    </span>
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="text-xs text-slate-500">{t("schematic.area.kind")}</span>
                    <span className="field">
                      <select
                        value={area.kind}
                        onChange={(e) => setArea({ kind: e.target.value as SchematicArea["kind"] })}
                      >
                        <option value="zone">{t("schematic.area.zone")}</option>
                        <option value="landmark">{t("schematic.area.landmark")}</option>
                      </select>
                    </span>
                  </label>
                  <div role="group" aria-label={t("schematic.area.color")} className="flex flex-wrap gap-1.5">
                    {AREA_COLORS.map((c) => (
                      <button
                        key={c}
                        type="button"
                        aria-label={c}
                        aria-pressed={area.color === c}
                        className={`h-7 w-7 rounded-full border-2 ${area.color === c ? "border-slate-900" : "border-white"}`}
                        style={{ background: c }}
                        onClick={() => setArea({ color: c })}
                      />
                    ))}
                  </div>
                  <p className="text-xs text-slate-600">{t("schematic.area.dragHint")}</p>
                  <button
                    type="button"
                    className="btn self-start"
                    onClick={() => {
                      set({ areas: areas.filter((a) => a.id !== areaId) });
                      setAreaId(null);
                    }}
                  >
                    {t("schematic.area.remove")}
                  </button>
                </div>
              )}
              {onDoc &&
                (draft ? (
                  <div className="flex flex-col gap-2 rounded-xl border border-blue-200 bg-blue-50 p-3">
                    <p className="text-sm">{t("schematic.area.drawHint")}</p>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        className="btn btn-pri"
                        disabled={draft.points.length < 3}
                        onClick={finishArea}
                      >
                        {t("schematic.area.finish")}
                      </button>
                      <button type="button" className="btn" onClick={() => setDraft(null)}>
                        {t("common.cancel")}
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    className="btn self-start"
                    onClick={() => {
                      setSelected(null);
                      setAreaId(null);
                      setDraft({ points: [] });
                    }}
                  >
                    {t("schematic.area.draw")}
                  </button>
                ))}
            </section>
            <p className="text-sm text-slate-600">
              {onDoc ? t("schematic.dragHint") : t("schematic.readOnly")}
            </p>
            {onDoc && Object.keys(d.pins).length > 0 && (
              <button
                type="button"
                className="btn"
                onClick={() => {
                  if (window.confirm(t("schematic.resetConfirm"))) set({ pins: {}, labels: {} });
                }}
              >
                {t("schematic.reset")}
              </button>
            )}
          </>
        )}

        <p className="text-xs text-slate-500">
          {tn("schematic.count", net.lines.length)} · {tn("schematic.stationCount", net.stations.length)}
        </p>
      </aside>
    </div>
  );
}
