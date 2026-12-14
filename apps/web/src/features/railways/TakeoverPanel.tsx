import type { GeoJSONSource, Map as MapLibreMap, MapLayerMouseEvent } from "maplibre-gl";
import { useEffect, useMemo, useRef, useState } from "react";
import { engineErrorText } from "../../i18n/engine";
import { useI18n } from "../../i18n/i18n";
import type { MessageKey } from "../../i18n/messages";
import type { RailEditorEngine } from "./editorEngine";
import { RAIL_MODES } from "./modes";
import { field, Section } from "./panelControls";
import { lineKey, railAreaXml, summary, TAKEOVER_STATUSES, takenWays } from "./takeover";
import type { LonLat, Network, RailMode, TakeoverLine, TakeoverPlan } from "./types";

const SOURCE = "rail-takeover";
const LAYER = "rail-takeover-lines";
/** Lines listed one by one at most; the rest are counted. */
const LISTED = 200;

/** The railway kinds the filter offers, as message keys. */
const KINDS: { id: string; label: MessageKey }[] = [
  { id: "rail", label: "rail.takeover.kind.rail" },
  { id: "narrow_gauge", label: "rail.takeover.kind.narrow_gauge" },
  { id: "light_rail", label: "rail.takeover.kind.light_rail" },
  { id: "tram", label: "rail.takeover.kind.tram" },
  { id: "subway", label: "rail.takeover.kind.subway" },
];

/** Whether the project's railways (read once per project, import and page) are in the engine. */
const loaded = new Map<string, Promise<boolean>>();

/** Purpose: draw the lines on offer, the chosen ones bold, the others faint; null removes them. */
function drawLines(map: MapLibreMap, lines: readonly TakeoverLine[] | null, off: ReadonlySet<number>): void {
  if (!lines) {
    if (map.getLayer(LAYER)) map.removeLayer(LAYER);
    if (map.getSource(SOURCE)) map.removeSource(SOURCE);
    return;
  }
  const data = {
    type: "FeatureCollection" as const,
    features: lines.map((l) => ({
      type: "Feature" as const,
      properties: { key: lineKey(l), chosen: !off.has(lineKey(l)) },
      geometry: { type: "LineString" as const, coordinates: l.osm_lonlat },
    })),
  };
  const src = map.getSource(SOURCE) as GeoJSONSource | undefined;
  if (src) src.setData(data);
  else map.addSource(SOURCE, { type: "geojson", data });
  if (!map.getLayer(LAYER))
    map.addLayer({
      id: LAYER,
      type: "line",
      source: SOURCE,
      paint: {
        "line-color": ["case", ["get", "chosen"], "#0f766e", "#94a3b8"],
        "line-width": ["case", ["get", "chosen"], 5, 3],
        "line-opacity": 0.85,
      },
    });
}

/**
 * Purpose: the "OSM rail" tool's panel: the existing railways of the project area from its
 * OpenStreetMap import, filtered by status and kind, shown on the map and listed with what OSM tags and how well the
 * curves fit; a click on a line on the map (or its box in the list) leaves it out or takes it in again; one mode for
 * all, or each line's own proposed from OSM; whether the stations and switches OSM has on them come too (then
 * lines run on through junctions, and the panel counts the stations and switches); and the button that takes them
 * over as tracks.
 * Inputs: the map, the engine, the drawing, the project area's rings, the key the railways are read once under
 * (the project and its OSM import),
 * how to read them (null: none), and `onTakeOver` with the chosen lines, the mode and the plan of stations and
 * switches (null: tracks only).
 * `onNoImport` is told whether the project has no import to read railways from.
 * Side effects: reads the project's railways into the engine; draws the lines on the map while open.
 */
export function TakeoverPanel({
  map,
  engine,
  doc,
  area,
  areaKey,
  fetchArea,
  onTakeOver,
  onNoImport,
}: {
  map: MapLibreMap | null;
  engine: RailEditorEngine | null;
  doc: Network;
  area: readonly (readonly LonLat[])[];
  areaKey: string;
  fetchArea: () => Promise<string | null>;
  onTakeOver: (lines: TakeoverLine[], mode: RailMode | null, plan: TakeoverPlan | null) => void;
  /** Told whether the project has no OSM import to take railways from (true), once that is known. */
  onNoImport?: (none: boolean) => void;
}) {
  const { t } = useI18n();
  const [state, setState] = useState<"loading" | "ready" | "none" | { error: string }>("loading");
  const [statuses, setStatuses] = useState<string[]>([...TAKEOVER_STATUSES]);
  const [kinds, setKinds] = useState<string[]>(KINDS.map((k) => k.id));
  const [found, setFound] = useState<TakeoverLine[] | null>(null);
  const [off, setOff] = useState<ReadonlySet<number>>(new Set());
  const [mode, setMode] = useState<RailMode | "osm">("osm");
  const [places, setPlaces] = useState(true);
  const [plan, setPlan] = useState<{ of: readonly TakeoverLine[]; plan: TakeoverPlan } | null>(null);

  // Read the project's railways into the engine, once.
  useEffect(() => {
    if (!engine) return;
    let alive = true;
    let p = loaded.get(areaKey);
    if (!p) {
      p = railAreaXml(areaKey, fetchArea).then(async (xml) => {
        if (xml == null) return false;
        await engine.addRailTile(xml);
        return true;
      });
      p.catch(() => loaded.delete(areaKey));
      loaded.set(areaKey, p);
    }
    p.then(
      (ok) => alive && setState(ok ? "ready" : "none"),
      (err: unknown) => alive && setState({ error: engineErrorText(err) }),
    );
    return () => {
      alive = false;
    };
  }, [engine, areaKey, fetchArea]);

  // The editor's hint must not say the railways are shown when there are none to show (O25).
  const onNoImportRef = useRef(onNoImport);
  onNoImportRef.current = onNoImport;
  useEffect(() => {
    if (state === "none" || state === "ready") onNoImportRef.current?.(state === "none");
  }, [state]);

  // The lines the filter keeps, without those already taken over.
  const taken = useMemo(() => takenWays(doc), [doc]);
  useEffect(() => {
    if (state !== "ready" || !engine) return;
    let alive = true;
    engine.takeoverLines(doc.origin, area, { statuses, kinds, through: places }).then(
      (ls) => alive && setFound(ls.filter((l) => !l.ways.some((w) => taken.has(w)))),
      (err: unknown) => alive && setState({ error: engineErrorText(err) }),
    );
    return () => {
      alive = false;
    };
  }, [state, engine, doc.origin, area, statuses, kinds, taken, places]);

  // On the map: drawn while the panel is open; a click on a line leaves it out or takes it in.
  useEffect(() => {
    if (map) drawLines(map, found, off);
  }, [map, found, off]);
  useEffect(() => {
    if (!map) return;
    const onClick = (e: MapLayerMouseEvent) => {
      const key = Number(e.features?.[0]?.properties?.key);
      if (Number.isFinite(key)) toggle(key);
    };
    map.on("click", LAYER, onClick);
    return () => {
      map.off("click", LAYER, onClick);
      drawLines(map, null, new Set());
    };
  }, [map]);
  const setOffRef = useRef(setOff);
  setOffRef.current = setOff;
  function toggle(key: number) {
    setOffRef.current((was) => {
      const now = new Set(was);
      if (!now.delete(key)) now.add(key);
      return now;
    });
  }

  const chosen = useMemo(() => (found ?? []).filter((l) => !off.has(lineKey(l))), [found, off]);

  // The stations and switches the chosen lines bring, worked out again when the choice changes.
  useEffect(() => {
    if (!places || !engine || !chosen.length) return;
    let alive = true;
    engine.takeoverPlan(doc.origin, chosen).then(
      (p) => alive && setPlan({ of: chosen, plan: p }),
      (err: unknown) => alive && setState({ error: engineErrorText(err) }),
    );
    return () => {
      alive = false;
    };
  }, [places, engine, doc.origin, chosen]);
  const planned = places && plan?.of === chosen ? plan.plan : null;
  const sum = summary(chosen);
  const pct = (v: number) => `${Math.round(v * 100)}%`;
  const flip = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

  return (
    <Section title={t("rail.takeover.title")}>
      {state === "loading" && <p className="text-slate-600">{t("rail.takeover.loading")}</p>}
      {state === "none" && <p className="text-slate-600">{t("rail.takeover.noImport")}</p>}
      {typeof state === "object" && <p className="text-red-700">{state.error}</p>}
      {state === "ready" && (
        <>
          <fieldset className="flex flex-wrap gap-x-3 gap-y-1">
            <legend className="mb-1 text-slate-700">{t("rail.takeover.status")}</legend>
            {TAKEOVER_STATUSES.map((s) => (
              <label key={s} className="flex items-center gap-1">
                <input
                  type="checkbox"
                  checked={statuses.includes(s)}
                  onChange={() => setStatuses(flip(statuses, s))}
                />
                {t(`rail.takeover.status.${s}` as MessageKey)}
              </label>
            ))}
          </fieldset>
          <fieldset className="flex flex-wrap gap-x-3 gap-y-1">
            <legend className="mb-1 text-slate-700">{t("rail.takeover.kind")}</legend>
            {KINDS.map((k) => (
              <label key={k.id} className="flex items-center gap-1">
                <input
                  type="checkbox"
                  checked={kinds.includes(k.id)}
                  onChange={() => setKinds(flip(kinds, k.id))}
                />
                {t(k.label)}
              </label>
            ))}
          </fieldset>
          {found && (
            <>
              <p className="text-slate-700">
                {t("rail.takeover.summary", {
                  lines: sum.lines,
                  km: sum.km.toFixed(1),
                  double: sum.double,
                })}
              </p>
              {sum.lines > 0 && (
                <p className="text-xs text-slate-600">
                  {t("rail.takeover.quality", {
                    speed: pct(sum.speed),
                    gauge: pct(sum.gauge),
                    power: pct(sum.power),
                    offset: sum.maxOffset.toFixed(1),
                  })}
                </p>
              )}
              <label className="flex items-center justify-between gap-2">
                <span className="text-slate-700">{t("rail.takeover.mode")}</span>
                <select
                  className={field}
                  value={mode}
                  onChange={(e) => setMode(e.target.value as RailMode | "osm")}
                >
                  <option value="osm">{t("rail.takeover.modeFromOsm")}</option>
                  {RAIL_MODES.map((m) => (
                    <option key={m.id} value={m.id}>
                      {t(m.label)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex items-center gap-1">
                <input type="checkbox" checked={places} onChange={() => setPlaces(!places)} />
                {t("rail.takeover.places")}
              </label>
              {planned && (
                <p className="text-xs text-slate-600">
                  {t("rail.takeover.placesSummary", {
                    stations: planned.stations.length,
                    switches: planned.switches.length,
                  })}
                </p>
              )}
              {planned && planned.stations_left_out.length > 0 && (
                <p className="text-xs text-amber-800">
                  {t("rail.takeover.noRoom", { names: planned.stations_left_out.join(", ") })}
                </p>
              )}
              <p className="text-xs text-slate-500">{t("rail.takeover.clickHint")}</p>
              {found.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    className="btn min-h-9"
                    disabled={off.size === 0}
                    onClick={() => setOff(new Set())}
                  >
                    {t("rail.takeover.selectAll")}
                  </button>
                  <button
                    type="button"
                    className="btn min-h-9"
                    disabled={chosen.length === 0}
                    onClick={() => setOff(new Set(found.map(lineKey)))}
                  >
                    {t("rail.takeover.unselectAll")}
                  </button>
                </div>
              )}
              <ul className="flex max-h-64 flex-col gap-0.5 overflow-y-auto text-xs">
                {found.slice(0, LISTED).map((l) => (
                  <li key={lineKey(l)}>
                    <label className="flex items-center gap-1">
                      <input
                        type="checkbox"
                        checked={!off.has(lineKey(l))}
                        onChange={() => toggle(lineKey(l))}
                      />
                      <span className="flex-1 truncate">
                        {l.name || t(KINDS.find((k) => k.id === l.kind)?.label ?? "rail.takeover.kind.rail")}
                      </span>
                      <span className="text-slate-500">
                        {(l.length_m / 1000).toFixed(1)} km · {l.tracks === 2 ? "2×" : "1×"} ·{" "}
                        {t(`rail.takeover.status.${l.status}` as MessageKey)}
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
              {found.length > LISTED && (
                <p className="text-xs text-slate-500">
                  {t("rail.takeover.more", { count: found.length - LISTED })}
                </p>
              )}
              <button
                type="button"
                disabled={!chosen.length || (places && !planned)}
                className="self-start rounded bg-emerald-800 px-3 py-1.5 text-white disabled:opacity-50"
                onClick={() => onTakeOver(chosen, mode === "osm" ? null : mode, places ? planned : null)}
              >
                {t("rail.takeover.button", { count: chosen.length })}
              </button>
            </>
          )}
        </>
      )}
    </Section>
  );
}
