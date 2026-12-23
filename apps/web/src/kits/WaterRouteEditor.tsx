import { PierIcon, SpeedZoneIcon, ViaIcon } from "../shell/icons";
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
import { catalogueVessel, catalogueVessels } from "./vesselCatalogue";
import { VehicleSideView } from "../features/fleet/VehicleSideView";
import { type WaterDoc, waterSaved, waterSettingsOf } from "./lineSave";
import { fmtDur, fmtInt, fmtLen } from "./format";
import { waterIssueFixes } from "./kitFixes";
import { Issues, Stat } from "./Issues";
import { LinePicker, type LineList, sharedStop } from "./LinePicker";
import {
  drawKit,
  ensureKitLayers,
  loadLocal,
  removeKitLayers,
  saveLocal,
  setKitColor,
  stationElement,
} from "./mapLayers";
import type { SavedPluginLine } from "./saved";
import type { Kits, KitsLoader, LonLat, Pier, Surroundings, WaterView } from "./types";
import {
  type DepthFetcher,
  depthKey,
  fetchDepths as fetchDepthsDefault,
  loadSurroundings as loadSurroundingsDefault,
  type SurroundingsLoader,
  surroundingsBox,
} from "./waterSurroundings";
import { engineErrorText } from "../i18n/engine";
import { MapToolButton, MapToolGroup } from "../map/MapTools";
import { MAP_CURSOR, useMapCursor } from "../map/mapCursor";

const PREFIX = "water";

export type { WaterDoc } from "./lineSave";

type Tool = "pier" | "via" | "zone";

interface Props extends LineList {
  map: MapLibreMap | null;
  panel?: HTMLElement | null;
  /** The plugin tool (water route kit) with the modes it draws. */
  tool: PluginTool;
  /** Storage key of the drawing on this device: where it is kept without `onSave`, and read once when the
   * project has none yet (drawings made before they were saved with the project). */
  storageKey: string;
  loadKits?: KitsLoader;
  onLineChange?: (line: PluginLineInput | null) => void;
  /** The drawing saved with the project, if any. */
  initial?: Partial<WaterDoc> | null;
  /** Told about the drawing, the line and its noise shape after every change, to save with the project. */
  onSave?: (saved: SavedPluginLine) => void;
  /** OpenStreetMap water, bridges and locks around the line, for the route checks; tests inject a fake. */
  loadSurroundings?: SurroundingsLoader;
  /** GEBCO depths on open sea, for the depth check; tests inject a fake. */
  fetchDepths?: DepthFetcher;
  /** Project preferences: the project's own values of the plugin's parameters, over the library's. */
  preferences?: Readonly<Record<string, number>>;
}

/** Purpose: the pier of another line within SHARED_STOP_M of a point, or null. */
export const sharedPier = (p: LonLat, others: readonly Pier[]): Pier | null => sharedStop(p, others);

function emptyDoc(tool: PluginTool): WaterDoc {
  const mode = findMode(tool.modes[0] ?? "")?.mode;
  return {
    name: tNow("ferry.defaultName"),
    mode: mode?.id ?? "",
    vessel: mode?.defaultContext ?? "",
    piers: [],
    calls: [],
    zones: [],
    headwayMin: 15,
    layoverS: null,
    paxPerCall: null,
    speedKn: null,
  };
}

/** Purpose: the drawing with pier `i` and its calls removed; later pier indices shift down. */
export function removePier(doc: WaterDoc, i: number): WaterDoc {
  return {
    ...doc,
    piers: doc.piers.filter((_, k) => k !== i),
    calls: doc.calls
      .filter((c) => c.pier !== i)
      .map((c) => ({ ...c, pier: c.pier > i ? c.pier - 1 : c.pier })),
  };
}

/**
 * Purpose: the water route kit's editor (ADR-0036 §6, ADR-0037 §3): click piers in calling order, add via
 * points to keep a leg on the water, draw speed zones; the panel sets the vessel type, headway, berths and
 * gangways, and shows running time, vessels, capacity, the berth check and the other live checks.
 * Side effects: adds layers, markers and a click handler to the map while mounted; hands the drawing to
 * `onSave`, or without it stores it in this device's storage under `storageKey`.
 */
export function WaterRouteEditor({
  map,
  panel = null,
  tool,
  storageKey,
  loadKits: load = loadKits,
  onLineChange,
  initial = null,
  onSave,
  loadSurroundings = loadSurroundingsDefault,
  fetchDepths = fetchDepthsDefault,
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
  const [doc, setDoc] = useState<WaterDoc>(() =>
    initial ? { ...emptyDoc(tool), ...initial } : loadLocal(storageKey, emptyDoc(tool)),
  );
  const [mode, setMode] = useState<Tool>("pier");
  useMapCursor(map, "tool", mode === "pier" ? MAP_CURSOR.pin : MAP_CURSOR.draw);
  const [leg, setLeg] = useState<number | null>(null);
  // The pier whose settings show in the panel; the others are one line each.
  const [pier, setPierShown] = useState<number | null>(null);
  const [draft, setDraft] = useState<LonLat[]>([]);

  useEffect(() => {
    let alive = true;
    load().then(
      (k) => alive && setKits(k),
      (e) => setError(tNow("ferry.engineFailed", { error: engineErrorText(e) })),
    );
    return () => {
      alive = false;
    };
  }, [load]);
  const saving = !!onSave;
  useEffect(() => {
    if (!saving) saveLocal(storageKey, doc);
  }, [storageKey, doc, saving]);

  const found = findMode(doc.mode) ?? findMode(tool.modes[0] ?? "");
  const color = found?.mode.colour ?? "#0e7490";
  // The catalogue vessel the line runs, if the planner picked one of the vessel type.
  const picked = catalogueVessel(doc.vesselId, doc.vessel);
  const values = useMemo(
    () => projectValues(doc.mode, doc.vessel, preferences),
    [doc.mode, doc.vessel, preferences],
  );
  const { vessel, layover, pax } = useMemo(
    () => waterSettingsOf(doc, values),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the settings follow these fields of the drawing only
    [doc.vessel, doc.vesselId, doc.speedKn, doc.layoverS, doc.paxPerCall, values],
  );

  // The route checks' surroundings: OpenStreetMap water, bridges and locks around the piers and via points,
  // fetched again when the line moves into another hundredth of a degree.
  const area = useMemo(
    () =>
      doc.calls.length >= 2
        ? surroundingsBox([...doc.piers.map((p) => p.lonlat), ...doc.calls.flatMap((c) => c.via)])
        : null,
    [doc.piers, doc.calls],
  );
  const [around, setAround] = useState<Omit<Surroundings, "depths"> | null>(null);
  const areaKey = area?.key ?? null;
  useEffect(() => {
    if (!area) return;
    let alive = true;
    loadSurroundings(area.box).then(
      (s) => alive && setAround(s),
      () => alive && setAround(null),
    );
    return () => {
      alive = false;
    };
    // Fetched once per box key, not on every small move.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- fetched once per box key, not on every small move
  }, [areaKey, loadSurroundings]);
  // GEBCO depths fetched so far, by point; null where there is none or the request failed.
  const [depths, setDepths] = useState<ReadonlyMap<string, { lonlat: LonLat; depth_m: number | null }>>(
    () => new Map(),
  );
  const [depthsFailed, setDepthsFailed] = useState(false);

  const view: WaterView | null = useEngineValue(
    () =>
      kits
        ? kits.buildWaterLine({
            piers: doc.piers,
            calls: doc.calls,
            vessel,
            headway_s: doc.headwayMin * 60,
            layover_s: layover,
            pax_per_call: pax,
            speed_zones: doc.zones,
            surroundings: around ? { ...around, depths: [...depths.values()] } : null,
          })
        : null,
    [kits, doc.piers, doc.calls, doc.zones, doc.headwayMin, vessel, layover, pax, around, depths],
    (e) => setError(engineErrorText(e)),
  );

  // Depths the kit asks for that are not known yet.
  const asking = useRef(new Set<string>());
  useEffect(() => {
    const missing = (view?.depth_points ?? [])
      .map((p) => p.lonlat)
      .filter((p) => !depths.has(depthKey(p)) && !asking.current.has(depthKey(p)));
    if (!missing.length) return;
    missing.forEach((p) => asking.current.add(depthKey(p)));
    const done = (values: (number | null)[]) =>
      setDepths((m) => {
        const next = new Map(m);
        missing.forEach((p, i) => {
          next.set(depthKey(p), { lonlat: p, depth_m: values[i] ?? null });
          asking.current.delete(depthKey(p));
        });
        return next;
      });
    fetchDepths(missing).then(
      (v) => {
        setDepthsFailed(false);
        done(v);
      },
      () => {
        setDepthsFailed(true);
        done([]);
      },
    );
  }, [view, depths, fetchDepths]);

  const changed = useRef(onLineChange);
  changed.current = onLineChange;
  const save = useRef(onSave);
  save.current = onSave;
  // A line opened with nothing drawn is saved only once the planner changes it: opening the tool's tab saved an
  // empty line (Webtop retest 14 Dec: "Cable car 1").
  const openedEmpty = useRef(doc.piers.length === 0 ? JSON.stringify(doc) : null);
  useEffect(() => {
    // Until the kit is loaded there is nothing new to say about the line.
    if (!view) return;
    if (openedEmpty.current !== null) {
      if (JSON.stringify(doc) === openedEmpty.current) return;
      openedEmpty.current = null;
    }
    const saved = waterSaved(doc, view, color, lineId ?? tool.id);
    changed.current?.(saved.line);
    save.current?.(saved);
  }, [view, doc, color, tool.id, lineId]);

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
      lines: (view?.legs ?? []).map((l, i) => ({ coords: l.path, error: bad.has(i) })),
      points: doc.calls.flatMap((c) => c.via.map((lonlat) => ({ lonlat }))),
      zones: [...doc.zones.map((z) => z.ring), ...(draft.length ? [draft] : [])],
    });
  }, [map, view, doc.calls, doc.zones, draft]);

  // Markers are small squares until the cable car and ferry stop zoom (map/stopRules).
  const full = useZoomAtLeast(map, STOP_RULES.kit.name);
  useEffect(() => {
    if (!map) return;
    const markers = doc.piers.map((p, i) => {
      const el = stationElement(
        i + 1,
        p.name || tNow("ferry.pier", { n: i + 1 }),
        color,
        pier === i,
        !full && pier !== i,
      );
      // A pier dragged to a new place is not a click on it as well.
      let dragged = false;
      el.addEventListener("click", (e) => {
        e.stopPropagation();
        if (dragged) {
          dragged = false;
          return;
        }
        const { mode } = latest.current;
        // Adding via points or a zone, a click on a pier marker is a point where it was clicked, as on the
        // water around it: at zoom 10–11 the markers cover the water near the piers, and those clicks were lost
        // (Beirut test).
        if (mode !== "pier") {
          const box = map.getCanvasContainer().getBoundingClientRect();
          const at = map.unproject([e.clientX - box.left, e.clientY - box.top]);
          addPoint.current([at.lng, at.lat]);
          return;
        }
        setPierShown(i);
        // In pier mode, clicking an existing pier calls there again (a loop or a return visit).
        setDoc((d) => ({ ...d, calls: [...d.calls, { pier: i, via: [] }] }));
      });
      const mk = new Marker({ element: el, draggable: true }).setLngLat(p.lonlat).addTo(map);
      mk.on("dragstart", () => {
        dragged = true;
      });
      mk.on("dragend", () => {
        // The click that ends the drag comes straight after; a later click is a click again.
        setTimeout(() => {
          dragged = false;
        }, 0);
        const q = mk.getLngLat();
        setDoc((d) => ({
          ...d,
          piers: d.piers.map((x, k) => (k === i ? { ...x, lonlat: [q.lng, q.lat] } : x)),
        }));
      });
      return mk;
    });
    return () => markers.forEach((mk) => mk.remove());
  }, [map, doc.piers, color, pier, full]);

  const latest = useRef({ mode, leg, otherStops });
  latest.current = { mode, leg, otherStops };
  // A click on the map, or in via and zone mode on a pier marker: a new pier, a via point or a zone corner.
  const addPoint = useRef<(p: LonLat) => void>(() => {});
  useEffect(() => {
    if (!map) return;
    addPoint.current = (p: LonLat) => {
      const { mode, leg } = latest.current;
      if (mode === "pier")
        setDoc((d) => {
          // On a pier of another line: the same pier, so the journey planner changes there.
          const shared = sharedStop(p, latest.current.otherStops);
          return {
            ...d,
            piers: [
              ...d.piers,
              shared
                ? { name: shared.name, lonlat: shared.lonlat, berths: 1, gangways: 1 }
                : {
                    name: tNow("ferry.pier", { n: d.piers.length + 1 }),
                    // Close to a stop or station of another project shown on the map: onto it.
                    lonlat: snappedOr(map, p),
                    berths: 1,
                    gangways: 1,
                  },
            ],
            calls: [...d.calls, { pier: d.piers.length, via: [] }],
          };
        });
      else if (mode === "via")
        setDoc((d) => {
          const target = leg ?? d.calls.length - 2;
          const k = target + 1;
          if (k < 1 || k >= d.calls.length) return d;
          return { ...d, calls: d.calls.map((c, j) => (j === k ? { ...c, via: [...c.via, p] } : c)) };
        });
      else setDraft((z) => [...z, p]);
    };
    const onClick = (e: MapMouseEvent) => addPoint.current([e.lngLat.lng, e.lngLat.lat]);
    map.on("click", onClick);
    return () => {
      map.off("click", onClick);
    };
  }, [map]);

  const setPier = (i: number, patch: Partial<Pier>) =>
    setDoc((d) => ({ ...d, piers: d.piers.map((x, k) => (k === i ? { ...x, ...patch } : x)) }));
  const where = (i: { station?: number; section?: number }) =>
    i.station !== undefined
      ? doc.piers[i.station]?.name || t("ferry.pierLower", { n: i.station + 1 })
      : i.section !== undefined
        ? t("ferry.legLower", { n: i.section + 1 })
        : null;
  const modes = tool.modes.map((id) => findMode(id)?.mode).filter((x) => x !== undefined);
  const hints: Record<Tool, string> = {
    pier: t("ferry.hint.pier"),
    via: t("ferry.hint.via", { n: (leg ?? doc.calls.length - 2) + 1 }),
    zone: t("ferry.hint.zone"),
  };
  // With the message console on (App settings), the hint, start-up and errors are lines there instead.
  useConsoleMessage("tool", tool.label, hints[mode]);
  useConsoleMessage("system", tool.label, !kits && !error ? t("ferry.starting") : null);
  useConsoleMessage("error", tool.label, error);
  const num = (v: string, min = 0) => Math.max(min, Number(v) || 0);

  const body = (
    <div className="flex flex-col gap-3 px-4 pt-1 pb-5 text-sm md:px-5">
      <LinePicker
        label={t("ferry.lines", { n: lines?.length ?? 0 })}
        current={lineId ?? tool.id}
        name={doc.name}
        list={{ lines, onPickLine, onNewLine, onDeleteLine }}
      />
      <input
        aria-label={t("kit.lineName")}
        className="rounded-lg border border-slate-300 px-2.5 py-1.5"
        value={doc.name}
        onChange={(e) => setDoc({ ...doc, name: e.target.value })}
      />
      {mode === "zone" && (
        <div className="flex gap-2">
          <button
            type="button"
            className="btn min-h-9"
            disabled={draft.length < 3}
            onClick={() => {
              setDoc((d) => ({
                ...d,
                zones: [
                  ...d.zones,
                  {
                    name: tNow("ferry.zoneName", { n: d.zones.length + 1 }),
                    ring: draft,
                    max_kn: values["ferry.harbour_speed_kn"] ?? 6,
                  },
                ],
              }));
              setDraft([]);
            }}
          >
            {t("ferry.finishZone")}
          </button>
          {draft.length > 0 && (
            <button type="button" className="btn min-h-9" onClick={() => setDraft([])}>
              {t("ferry.cancel")}
            </button>
          )}
        </div>
      )}
      <label className="flex flex-col gap-1">
        <span className="text-xs font-medium text-slate-600">{t("ferry.vessel")}</span>
        <select
          className="rounded-lg border border-slate-300 px-2 py-1.5"
          value={`${doc.mode}|${doc.vessel}`}
          onChange={(e) => {
            const [m, v] = e.target.value.split("|");
            setDoc({ ...doc, mode: m!, vessel: v!, speedKn: null, paxPerCall: null, vesselId: null });
          }}
        >
          {modes.flatMap((md) =>
            (md.contexts ?? []).map((c) => (
              <option key={`${md.id}|${c}`} value={`${md.id}|${c}`}>
                {contextLabel(md.id, c)}
              </option>
            )),
          )}
        </select>
      </label>
      {catalogueVessels(doc.vessel).length > 0 && (
        <label className="flex flex-col gap-1">
          <span className="text-xs font-medium text-slate-600">{t("ferry.vesselModel")}</span>
          <select
            className="rounded-lg border border-slate-300 px-2 py-1.5"
            value={picked?.id ?? ""}
            onChange={(e) =>
              setDoc({ ...doc, vesselId: e.target.value || null, speedKn: null, paxPerCall: null })
            }
          >
            <option value="">{t("ferry.vesselTypical")}</option>
            {catalogueVessels(doc.vessel).map((v) => (
              <option key={v.id} value={v.id}>
                {v.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {picked && (
        <>
          <p className="text-xs text-slate-600">
            {t("ferry.vesselFacts", {
              pax: fmtInt(picked.passengers),
              kn: picked.service_speed_kn,
            })}
            {picked.draught_m != null && picked.air_draft_m != null && (
              <> {t("ferry.vesselDepth", { draught: picked.draught_m, air: picked.air_draft_m })}</>
            )}
          </p>
          <VehicleSideView
            vehicleId={picked.id}
            name={picked.name}
            lengthM={picked.length_m}
            colour={color}
          />
        </>
      )}
      <div className="grid grid-cols-2 gap-2">
        <label className="flex flex-col gap-1">
          <span className="text-xs font-medium text-slate-600">{t("ferry.every")}</span>
          <input
            type="number"
            min={2}
            className="rounded-lg border border-slate-300 px-2 py-1.5"
            value={doc.headwayMin}
            onChange={(e) => setDoc({ ...doc, headwayMin: num(e.target.value, 2) })}
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-xs font-medium text-slate-600">{t("ferry.speed")}</span>
          <input
            type="number"
            min={1}
            className="rounded-lg border border-slate-300 px-2 py-1.5"
            value={vessel.service_speed_kn}
            onChange={(e) => setDoc({ ...doc, speedKn: num(e.target.value, 1) })}
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-xs font-medium text-slate-600">{t("ferry.layover")}</span>
          <input
            type="number"
            min={0}
            className="rounded-lg border border-slate-300 px-2 py-1.5"
            value={Math.round(layover / 6) / 10}
            onChange={(e) => setDoc({ ...doc, layoverS: num(e.target.value) * 60 })}
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-xs font-medium text-slate-600">{t("ferry.pax")}</span>
          <input
            type="number"
            min={0}
            className="rounded-lg border border-slate-300 px-2 py-1.5"
            value={pax}
            onChange={(e) => setDoc({ ...doc, paxPerCall: num(e.target.value) })}
          />
        </label>
      </div>
      {view && view.legs.length > 0 && (
        <div className="grid grid-cols-2 gap-2" aria-label={t("kit.summary")}>
          <Stat label={t("kit.length")} value={fmtLen(view.length_m)} />
          <Stat label={t("kit.tripTime")} value={fmtDur(view.trip_time_s)} />
          <Stat label={t("ferry.vessels")} value={String(view.vessels)} />
          <Stat label={t("kit.capacity")} value={t("kit.pph", { n: fmtInt(view.capacity_pphpd) })} />
          <Stat label={t("ferry.roundTrip")} value={fmtDur(view.cycle_s)} />
          <Stat
            label={t("ferry.berthWaits")}
            value={
              view.holds ? t("ferry.holds", { n: view.holds, time: fmtDur(view.held_s) }) : t("ferry.none")
            }
          />
        </div>
      )}
      {view && (
        <Issues
          issues={view.issues}
          where={where}
          source={tool.id}
          label={tool.label}
          fixes={(i) =>
            waterIssueFixes(
              i,
              doc.piers.length,
              doc.calls,
              (keep) => setDoc((d) => ({ ...d, calls: d.calls.filter((_, k) => keep(k)) })),
              { removeCall: t("fix.removeCall") },
            )
          }
          onShow={(i) => {
            const at = i.station !== undefined ? doc.piers[i.station]?.lonlat : undefined;
            if (!at || !map) return null;
            return () => {
              setPierShown(i.station!);
              map.flyTo({ center: at, zoom: Math.max(map.getZoom(), 16) });
            };
          }}
        />
      )}
      {depthsFailed && <p className="text-xs text-amber-800">{t("ferry.depthsUnavailable")}</p>}
      <section aria-label={t("ferry.piers")} className="flex flex-col gap-2">
        <h3 className="font-semibold">{t("ferry.piers")}</h3>
        {doc.piers.length === 0 && <p className="text-slate-500">{t("ferry.noPiers")}</p>}
        {doc.piers.map((p, i) => {
          const use = view?.berths.find((b) => b.pier === i);
          if (pier !== i)
            return (
              <button
                key={i}
                type="button"
                onClick={() => setPierShown(i)}
                className="flex min-h-10 w-full items-center gap-2 rounded-lg border border-slate-200 px-2 text-start hover:bg-slate-50"
              >
                <span className="w-5 text-center font-semibold" style={{ color }}>
                  {i + 1}
                </span>
                <span className="min-w-0 flex-1 truncate">{p.name || t("ferry.pier", { n: i + 1 })}</span>
                {use && (
                  <span className={`shrink-0 text-xs ${use.holds ? "text-amber-800" : "text-slate-500"}`}>
                    {tn("ferry.upTo", use.peak)}
                  </span>
                )}
              </button>
            );
          return (
            <div key={i} className="rounded-lg border border-amber-400 p-2 ring-2 ring-amber-100">
              <div className="flex items-center gap-2">
                <span className="w-5 text-center font-semibold" style={{ color }}>
                  {i + 1}
                </span>
                <input
                  aria-label={t("ferry.pierName", { n: i + 1 })}
                  className="min-w-0 flex-1 rounded border border-slate-300 px-2 py-1"
                  value={p.name}
                  onChange={(e) => setPier(i, { name: e.target.value })}
                />
                <button
                  type="button"
                  className="btn min-h-8 px-2 text-xs"
                  onClick={() => {
                    setDoc(removePier(doc, i));
                    setPierShown(null);
                  }}
                >
                  {t("kit.delete")}
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  aria-label={t("common.close")}
                  onClick={() => setPierShown(null)}
                >
                  ✕
                </button>
              </div>
              <div className="mt-1.5 flex flex-wrap items-center gap-3 text-xs">
                <label className="flex items-center gap-1">
                  {t("ferry.berths")}
                  <input
                    type="number"
                    min={1}
                    aria-label={t("ferry.berthsOf", { n: i + 1 })}
                    className="w-14 rounded border border-slate-300 px-1.5 py-0.5"
                    value={p.berths}
                    onChange={(e) => setPier(i, { berths: num(e.target.value, 1) })}
                  />
                </label>
                <label className="flex items-center gap-1">
                  {t("ferry.gangways")}
                  <input
                    type="number"
                    min={1}
                    aria-label={t("ferry.gangwaysOf", { n: i + 1 })}
                    className="w-14 rounded border border-slate-300 px-1.5 py-0.5"
                    value={p.gangways}
                    onChange={(e) => setPier(i, { gangways: num(e.target.value, 1) })}
                  />
                </label>
                {use && (
                  <span className={use.holds ? "text-amber-800" : "text-slate-500"}>
                    {tn("ferry.upTo", use.peak)}
                  </span>
                )}
              </div>
            </div>
          );
        })}
      </section>
      {view && view.legs.length > 0 && (
        <section aria-label={t("ferry.legs")} className="flex flex-col gap-1">
          <h3 className="font-semibold">{t("ferry.legs")}</h3>
          {view.legs.map((l, i) => (
            <div key={i} className="flex flex-wrap items-center gap-2 text-xs">
              <button
                type="button"
                className={`rounded px-1.5 py-0.5 ${leg === i ? "bg-amber-100" : "bg-slate-100"}`}
                onClick={() => {
                  setLeg(i);
                  setMode("via");
                }}
              >
                {t("ferry.leg", { n: i + 1 })}
              </button>
              {fmtLen(l.length_m)}
              {t("setup.x.sep")}
              {fmtDur(l.time_s)}
              {l.slow_m > 0 && (
                <span className="text-slate-500">{t("ferry.slowed", { len: fmtLen(l.slow_m) })}</span>
              )}
              {(doc.calls[i + 1]?.via.length ?? 0) > 0 && (
                <button
                  type="button"
                  className="text-blue-700 underline"
                  onClick={() =>
                    setDoc((d) => ({
                      ...d,
                      calls: d.calls.map((c, j) => (j === i + 1 ? { ...c, via: [] } : c)),
                    }))
                  }
                >
                  {t("ferry.clearVia")}
                </button>
              )}
            </div>
          ))}
          <button
            type="button"
            className="self-start text-xs text-red-700 underline"
            onClick={() => setDoc((d) => ({ ...d, calls: d.calls.slice(0, -1) }))}
          >
            {t("ferry.removeLast")}
          </button>
        </section>
      )}
      {doc.zones.length > 0 && (
        <section aria-label={t("ferry.zones")} className="flex flex-col gap-1">
          <h3 className="font-semibold">{t("ferry.zones")}</h3>
          {doc.zones.map((z, i) => (
            <div key={i} className="flex items-center gap-2 text-xs">
              {t("ferry.zoneLimit", { name: z.name })}
              <input
                type="number"
                min={1}
                aria-label={t("ferry.zoneLimitOf", { name: z.name })}
                className="w-14 rounded border border-slate-300 px-1.5 py-0.5"
                value={z.max_kn}
                onChange={(e) =>
                  setDoc((d) => ({
                    ...d,
                    zones: d.zones.map((x, k) => (k === i ? { ...x, max_kn: num(e.target.value, 1) } : x)),
                  }))
                }
              />
              {t("ferry.kn")}
              <button
                type="button"
                className="text-red-700 underline"
                onClick={() => setDoc((d) => ({ ...d, zones: d.zones.filter((_, k) => k !== i) }))}
              >
                {t("kit.remove")}
              </button>
            </div>
          ))}
        </section>
      )}
      <p className="text-[11px] text-slate-500">
        {t("kit.valuesFrom", {
          plugin: found?.plugin.name ?? t("ferry.plugin"),
          context: contextLabel(doc.mode, doc.vessel),
        })}{" "}
        {t("ferry.carLater")} {t(onSave ? "kit.savedWithProject" : "kit.keptHere")}
      </p>
    </div>
  );
  return (
    <>
      {/* Piers, via points and speed zones are buttons under the map's zoom and north buttons. */}
      <MapToolGroup map={map} label={t("kit.tool")} order={20}>
        <MapToolButton
          label={t("ferry.piers")}
          icon={<PierIcon size={17} />}
          pressed={mode === "pier"}
          testId="ferry-pier"
          onClick={() => setMode("pier")}
        />
        <MapToolButton
          label={t("ferry.via")}
          icon={<ViaIcon size={17} />}
          pressed={mode === "via"}
          testId="ferry-via"
          onClick={() => setMode("via")}
        />
        <MapToolButton
          label={t("ferry.zone")}
          icon={<SpeedZoneIcon size={17} />}
          pressed={mode === "zone"}
          testId="ferry-zone"
          onClick={() => setMode("zone")}
        />
      </MapToolGroup>
      {panel ? createPortal(body, panel) : body}
    </>
  );
}
