import { AddPointIcon } from "../../shell/icons";
import type { GeoJSONSource, Map as MapLibreMap, MapMouseEvent } from "maplibre-gl";
import { MapToolButton, MapToolGroup } from "../../map/MapTools";
import { useEffect, useMemo, useRef, useState } from "react";
import { formatInt, useI18n } from "../../i18n/i18n";
import type { MessageKey } from "../../i18n/messages";
import { type BenefitsApi, benefitsApi, countryFigures } from "../benefits/data";
import type { Region } from "../benefits/regions";
import { estimateZones } from "../demand/bundle";
import { centreTile, loadZoneData } from "../demand/load";
import { demandValue } from "../demand/params";
import { activeZones, type DemandDoc, hexZones, linePoints } from "../demand/zones";
import { feedTimetable } from "../gtfs/toLines";
import type { GtfsFeed } from "../gtfs/types";
import { loadWasmReach } from "../journey-planner/engine";
import { mergeTimetables, prefixTimetable } from "../journey-planner/network";
import { journeySettingsFrom } from "../journey-planner/projectSettings";
import type { ReachLoader, Timetable } from "../journey-planner/types";
import { JobProgress } from "../../shell/JobProgress";
import { ConsoleLine } from "../../shell/messageConsole";
import { engineErrorText } from "../../i18n/engine";
import type { PreferencesDoc } from "../../workspace/preferences";
import {
  ACCESS_FILL,
  breaksOf,
  classOf,
  drawAccess,
  GAIN_COLORS,
  REACH_COLORS,
  removeAccess,
} from "./mapLayer";
import {
  accessWalk,
  type AccessPoint,
  type AccessZone,
  accessZones,
  type DestinationsDoc,
  gains,
  type Kind,
  kindsOf,
  LIMITS_MIN,
  type LimitIndex,
  mergedDestinations,
  POINT_CATEGORIES,
  type PointCategory,
  type Reached,
  totals,
  ZONE_KINDS,
  type ZoneKind,
} from "./model";
import { reachedOnNetwork } from "./run";

/**
 * The `demand` drawing with the destinations: uploaded ones, points added on the map, and the OpenStreetMap kinds
 * chosen for access to opportunities (all when absent).
 */
export type DemandWithDestinations = DemandDoc & {
  destinations?: DestinationsDoc;
  accessPoints?: AccessPoint[];
  accessKinds?: ZoneKind[];
};

interface Props {
  map: MapLibreMap | null;
  /** The project's own lines (street, rail and plugin lines): what the scenario adds. */
  timetable: Timetable | null;
  /** The existing network imported from GTFS feeds: the network before the scenario. */
  gtfsFeeds: readonly GtfsFeed[];
  preferences: PreferencesDoc | null;
  doc: DemandWithDestinations | null;
  /** Absent for people who may not edit the project. */
  onDoc?: (doc: DemandWithDestinations) => void;
  regions: Region[];
  /** The country chosen in the cost tables (ISO 3166 alpha-3), for its share of children and workers. */
  country: string | null;
  /** Told each finished result, for who gains in the appraisal (#306). */
  onResult?: (r: AccessResult) => void;
  /** Tests inject these. */
  api?: BenefitsApi;
  loadReach?: ReachLoader;
}

const DEFAULT_API = benefitsApi();
const PAGE = 25;

const KIND_LABEL: Record<ZoneKind, MessageKey> = {
  jobs: "acc.kind.jobs",
  shopping: "layout.acc.cat.shopping",
  schools: "acc.kind.schools",
  universities: "acc.kind.universities",
  hospitals: "acc.kind.hospitals",
  clinics: "acc.kind.clinics",
};

const CATEGORY_LABEL: Record<PointCategory, MessageKey> = {
  health: "layout.acc.cat.health",
  education: "layout.acc.cat.education",
  work: "layout.acc.cat.work",
  shopping: "layout.acc.cat.shopping",
  leisure: "layout.acc.cat.leisure",
  other: "layout.acc.cat.other",
};
/** A pin with a plus: add a destination point. */
const POINTS_SRC = "acc-points";

type Show = "after" | "before" | "gain";

interface Done {
  kind: "done";
  key: string;
  zones: AccessZone[];
  before: Reached[];
  after: Reached[];
  /** Whether "before" had an existing network (else it is walking only). */
  existing: boolean;
  notes: string[];
}

/** A finished accessibility result: the zones and what each reaches before and after the scenario. */
export interface AccessResult {
  zones: AccessZone[];
  before: Reached[];
  after: Reached[];
}

type State =
  | { kind: "idle" }
  | { kind: "busy"; step: string; index: number; steps: number; fraction: number | null }
  | Done
  | { kind: "error"; text: string };

/**
 * Purpose: accessibility to opportunities by public transport in the GIS tab (#287): for every demand zone,
 * the jobs, schools, universities, hospitals, clinics and uploaded destinations reachable within 30, 45 and
 * 60 minutes, before the scenario (the existing GTFS network, or walking only) and after it, as a map and a
 * table, with the residents who gain access.
 * Side effects: loads the zones' people, buildings and places and runs the journey planner on demand; draws
 * the zones on the map while shown; saves uploaded destinations in the `demand` drawing.
 */
export function AccessibilityAnalysis({
  map,
  timetable,
  gtfsFeeds,
  preferences,
  doc,
  onDoc,
  regions,
  country,
  onResult,
  api = DEFAULT_API,
  loadReach = loadWasmReach,
}: Props) {
  const { t } = useI18n();
  const editable = !!onDoc;
  const buffer = demandValue("demand.area_buffer_m", preferences);
  const maxZones = demandValue("demand.zone_max_count", preferences);
  const points = useMemo(() => linePoints(timetable), [timetable]);
  const auto = useMemo(() => hexZones(points, buffer, maxZones), [points, buffer, maxZones]);
  const zones = useMemo(() => activeZones(doc, auto.zones), [doc, auto.zones]);
  const chosenKinds = doc?.accessKinds ?? ZONE_KINDS;
  const accessPoints = doc?.accessPoints;
  const dest = useMemo(
    () => mergedDestinations(accessPoints, doc?.destinations, (c) => t(CATEGORY_LABEL[c])),
    [accessPoints, doc?.destinations, t],
  );
  const settings = useMemo(() => journeySettingsFrom(preferences?.values), [preferences]);
  const existing = useMemo(() => {
    const parts = gtfsFeeds.map((f) => prefixTimetable(feedTimetable(f), `gtfs:${f.id}:`));
    return parts.length ? mergeTimetables(parts) : null;
  }, [gtfsFeeds]);
  const key = useMemo(
    () =>
      JSON.stringify([
        zones.map((z) => [z.id, z.ring.length, z.ring[0], z.values]),
        timetable?.stops.length ?? 0,
        timetable?.routes.map((r) => r.route_id),
        timetable?.trips.length ?? 0,
        timetable?.frequency_patterns.map((p) => [p.pattern_id, p.periods, p.stops.length]),
        gtfsFeeds.map((f) => f.id),
        dest?.points,
        dest?.kinds,
        chosenKinds,
        settings,
        country,
      ]),
    [zones, timetable, gtfsFeeds, dest, chosenKinds, settings, country],
  );

  const [state, setState] = useState<State>({ kind: "idle" });
  useEffect(() => {
    if (state.kind === "done") onResult?.({ zones: state.zones, before: state.before, after: state.after });
  }, [state, onResult]);
  const [kind, setKind] = useState<Kind>("jobs");
  const [limit, setLimit] = useState<LimitIndex>(1);
  const [show, setShow] = useState<Show>("after");
  const [onMap, setOnMap] = useState(true);
  const [selected, setSelected] = useState<string | null>(null);
  const [page, setPage] = useState(0);
  // Adding a destination point: waiting for the click on the map, then its category and description.
  const [adding, setAdding] = useState(false);
  const [pending, setPending] = useState<AccessPoint | null>(null);
  const cancelled = useRef(false);
  const done = state.kind === "done" ? state : null;
  const kinds = useMemo(
    () => (done ? kindsOfDone(done) : kindsOf(dest, chosenKinds)),
    [done, dest, chosenKinds],
  );
  // The kind shown is one the result has (a kind left out of the choice is not offered).
  useEffect(() => {
    if (kinds.length && !kinds.includes(kind)) setKind(kinds[0]!);
  }, [kinds, kind]);
  const label = (k: Kind) =>
    k.startsWith("up:") ? (dest?.kinds[Number(k.slice(3))] ?? k) : t(KIND_LABEL[k as ZoneKind]);

  const run = async () => {
    cancelled.current = false;
    const steps = 3;
    const step = (index: number, text: MessageKey) => (fraction: number | null) =>
      setState({ kind: "busy", step: t(text), index, steps, fraction });
    try {
      step(1, "acc.step.zones")(0);
      const ind = country ? await api.indicators(country).catch(() => null) : null;
      const data = await loadZoneData(api, zones, step(1, "acc.step.zones"));
      if (cancelled.current) return setState({ kind: "idle" });
      const est = estimateZones({
        zones,
        worldpop: data.worldpop,
        buildings: data.buildings,
        places: data.places,
        covered: (z) => data.loaded.has(centreTile(z)),
        country: countryFigures(ind),
        regions,
        prefs: preferences,
      });
      const walk = accessWalk(settings);
      const rings = new Map(zones.map((z) => [z.id, z.ring]));
      const az = accessZones(est.zones, rings, dest, walk);
      const ks = kindsOf(dest, chosenKinds);
      const notes: string[] = [];
      if (data.failed) notes.push(t("dem.data.failed", { count: data.failed }));
      if (data.capped) notes.push(t("acc.note.capped", { count: data.capped }));
      for (const r of data.popReasons) notes.push(`WorldPop: ${r}`);
      if (az.outside) notes.push(t("acc.note.outside", { count: az.outside }));
      if (!ind && country) notes.push(t("acc.note.noCountry"));
      const cancel = () => cancelled.current;
      const before = await reachedOnNetwork({
        zones: az.zones,
        kinds: ks,
        timetable: existing,
        load: loadReach,
        settings,
        walk,
        onProgress: step(2, "acc.step.before"),
        cancelled: cancel,
      });
      const after = await reachedOnNetwork({
        zones: az.zones,
        kinds: ks,
        timetable: mergeTimetables([timetable, existing].filter((x): x is Timetable => x !== null)),
        load: loadReach,
        settings,
        walk,
        onProgress: step(3, "acc.step.after"),
        cancelled: cancel,
      });
      setPage(0);
      setState({ kind: "done", key, zones: az.zones, before, after, existing: !!existing, notes });
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") setState({ kind: "idle" });
      else setState({ kind: "error", text: engineErrorText(e) });
    }
  };

  const setDoc = (patch: Partial<DemandWithDestinations>) =>
    onDoc?.({ ...(doc ?? { source: "auto" }), ...patch });
  const toggleKind = (k: ZoneKind) =>
    setDoc({
      accessKinds: chosenKinds.includes(k) ? chosenKinds.filter((x) => x !== k) : [...chosenKinds, k],
    });
  const savePoint = (p: AccessPoint) => {
    setDoc({ accessPoints: [...(accessPoints ?? []).filter((x) => x.id !== p.id), p] });
    setPending(null);
  };
  const removePoint = (id: string) =>
    setDoc({ accessPoints: (accessPoints ?? []).filter((x) => x.id !== id) });

  // The next click on the map places a new destination point.
  useEffect(() => {
    if (!map || !adding) return;
    const canvas = map.getCanvas();
    canvas.style.cursor = "crosshair";
    const drop = (ev: MapMouseEvent) => {
      setPending({
        id: `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
        at: [ev.lngLat.lng, ev.lngLat.lat],
        category: "health",
        description: "",
      });
      setAdding(false);
    };
    map.once("click", drop);
    return () => {
      map.off("click", drop);
      canvas.style.cursor = "";
    };
  }, [map, adding]);
  // The destination points on the map, the one being added included.
  useEffect(() => {
    if (!map) return;
    const pts = [...(accessPoints ?? []), ...(pending ? [pending] : [])];
    const draw = () => {
      const data = {
        type: "FeatureCollection" as const,
        features: pts.map((p) => ({
          type: "Feature" as const,
          properties: { id: p.id, label: p.description || t(CATEGORY_LABEL[p.category]) },
          geometry: { type: "Point" as const, coordinates: p.at },
        })),
      };
      const src = map.getSource(POINTS_SRC) as GeoJSONSource | undefined;
      if (src) src.setData(data);
      else {
        map.addSource(POINTS_SRC, { type: "geojson", data });
        map.addLayer({
          id: POINTS_SRC,
          type: "circle",
          source: POINTS_SRC,
          paint: {
            "circle-radius": 6,
            "circle-color": "#7c3aed",
            "circle-stroke-color": "#ffffff",
            "circle-stroke-width": 2,
          },
        });
      }
    };
    if (map.isStyleLoaded()) draw();
    else map.once("load", draw);
    return () => {
      map.off("load", draw);
    };
  }, [map, accessPoints, pending, t]);
  useEffect(
    () => () => {
      if (!map?.getStyle()) return;
      if (map.getLayer(POINTS_SRC)) map.removeLayer(POINTS_SRC);
      if (map.getSource(POINTS_SRC)) map.removeSource(POINTS_SRC);
    },
    [map],
  );

  // The values shown: by zone, before, after and the gain for the chosen kind and limit.
  const rows = useMemo(() => {
    if (!done) return [];
    return done.zones.map((z, i) => {
      const b = done.before[i]?.[kind]?.[limit] ?? 0;
      const a = done.after[i]?.[kind]?.[limit] ?? 0;
      return { z, b, a, gain: a - b };
    });
  }, [done, kind, limit]);
  const sum = useMemo(
    () => (done ? totals(done.zones, done.before, done.after, kind, limit) : null),
    [done, kind, limit],
  );
  const shown = (r: { b: number; a: number; gain: number }) =>
    show === "after" ? r.a : show === "before" ? r.b : r.gain;
  const breaks = useMemo(() => breaksOf(rows.map(shown)), [rows, show]); // eslint-disable-line react-hooks/exhaustive-deps
  const colors = show === "gain" ? GAIN_COLORS : REACH_COLORS;

  useEffect(() => {
    if (!map) return;
    const draw = () => {
      if (!done || !onMap) {
        removeAccess(map);
        return;
      }
      drawAccess(
        map,
        rows.map((r) => ({ id: r.z.id, ring: r.z.ring, cls: classOf(shown(r), breaks) })),
        colors,
        selected,
      );
    };
    if (map.isStyleLoaded()) draw();
    else map.once("load", draw);
    return () => {
      map.off("load", draw);
    };
  }, [map, done, onMap, rows, breaks, colors, selected]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(
    () => () => {
      if (map?.getStyle()) removeAccess(map);
    },
    [map],
  );
  useEffect(() => {
    if (!map || !done) return;
    const onClick = (ev: MapMouseEvent) => {
      const hits = map.getLayer(ACCESS_FILL)
        ? map.queryRenderedFeatures(ev.point, { layers: [ACCESS_FILL] })
        : [];
      const id = hits[0]?.properties?.id;
      if (typeof id === "string") setSelected(id);
    };
    map.on("click", onClick);
    return () => {
      map.off("click", onClick);
    };
  }, [map, done]);
  useEffect(() => () => void (cancelled.current = true), []);

  const sorted = useMemo(() => [...rows].sort((x, y) => y.gain - x.gain || y.a - x.a), [rows]);
  const pages = Math.max(1, Math.ceil(sorted.length / PAGE));
  const fmt = (v: number) => formatInt(Math.round(v));
  const pick = (id: string, at: [number, number]) => {
    setSelected(id);
    map?.flyTo({ center: at, zoom: Math.max(map.getZoom(), 13) });
  };
  const stale = done && done.key !== key;
  const noLines = !timetable || !timetable.stops.length;
  const sel = selected ? rows.find((r) => r.z.id === selected) : undefined;

  return (
    <section className="flex flex-col gap-3" aria-label={t("acc.title")}>
      <p className="text-xs text-slate-600">{t("acc.intro")}</p>
      <p className="text-xs text-slate-600">
        {existing ? t("acc.beforeGtfs", { count: gtfsFeeds.length }) : t("acc.beforeWalk")}
      </p>

      <fieldset className="flex flex-col gap-1 rounded border border-slate-200 p-2" disabled={!editable}>
        <legend className="px-1 text-xs font-semibold text-slate-700">{t("layout.acc.osmTitle")}</legend>
        <p className="text-xs text-slate-600">{t("layout.acc.osmHint")}</p>
        {ZONE_KINDS.map((k) => (
          <label key={k} className="flex min-h-9 items-center gap-2 text-sm">
            <input type="checkbox" checked={chosenKinds.includes(k)} onChange={() => toggleKind(k)} />
            {t(KIND_LABEL[k])}
          </label>
        ))}
      </fieldset>

      <div className="flex flex-col gap-1.5 rounded border border-slate-200 p-2">
        <h4 className="text-xs font-semibold text-slate-700">{t("layout.acc.pointsTitle")}</h4>
        {editable && <p className="text-xs text-slate-600">{t("layout.acc.pointsHint")}</p>}
        {editable && (
          <MapToolGroup map={map} label={t("layout.acc.pointsTitle")} order={20}>
            <MapToolButton
              label={adding ? t("layout.acc.placing") : t("layout.acc.addPoint")}
              icon={<AddPointIcon size={17} />}
              pressed={adding}
              testId="access-point"
              onClick={() => setAdding((a) => !a)}
            />
          </MapToolGroup>
        )}
        {adding && <p className="text-xs text-violet-900">{t("layout.acc.placing")}</p>}
        {pending && (
          <form
            aria-label={t("layout.acc.newPoint")}
            className="flex flex-col gap-1.5 rounded bg-violet-50 p-2"
            onSubmit={(e) => {
              e.preventDefault();
              savePoint(pending);
            }}
          >
            <label className="flex flex-col gap-1 text-xs">
              {t("layout.acc.category")}
              <select
                className="min-h-9 rounded border border-slate-300 bg-white px-2"
                value={pending.category}
                onChange={(e) => setPending({ ...pending, category: e.target.value as PointCategory })}
              >
                {POINT_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {t(CATEGORY_LABEL[c])}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-xs">
              {t("layout.acc.description")}
              <input
                className="min-h-9 rounded border border-slate-300 bg-white px-2"
                value={pending.description}
                maxLength={200}
                autoFocus
                onChange={(e) => setPending({ ...pending, description: e.target.value })}
              />
            </label>
            <div className="flex gap-2">
              <button type="submit" className="btn btn-pri min-h-9">
                {t("layout.acc.savePoint")}
              </button>
              <button type="button" className="btn min-h-9" onClick={() => setPending(null)}>
                {t("common.cancel")}
              </button>
            </div>
          </form>
        )}
        {(accessPoints ?? []).length > 0 && (
          <ul className="flex flex-col">
            {(accessPoints ?? []).map((p) => (
              <li key={p.id} className="flex min-h-9 items-center gap-2 text-sm">
                <button
                  type="button"
                  className="min-w-0 flex-1 truncate text-start hover:underline"
                  onClick={() => map?.flyTo({ center: p.at, zoom: Math.max(map.getZoom(), 15) })}
                >
                  {p.description || t(CATEGORY_LABEL[p.category])}
                  <span className="ms-1 text-xs text-slate-500">· {t(CATEGORY_LABEL[p.category])}</span>
                </button>
                {editable && (
                  <button
                    type="button"
                    className="icon-btn h-8! w-8!"
                    aria-label={t("layout.acc.removePoint", {
                      name: p.description || t(CATEGORY_LABEL[p.category]),
                    })}
                    title={t("layout.acc.removePoint", {
                      name: p.description || t(CATEGORY_LABEL[p.category]),
                    })}
                    onClick={() => removePoint(p.id)}
                  >
                    ✕
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      {noLines ? (
        <p className="text-xs text-slate-600">{t("acc.drawFirst")}</p>
      ) : state.kind === "busy" ? (
        <JobProgress
          label={t("acc.title")}
          step={state.step}
          index={state.index}
          steps={state.steps}
          fraction={state.fraction}
          onCancel={() => (cancelled.current = true)}
        />
      ) : (
        <button type="button" className="btn min-h-10 self-start" onClick={() => void run()}>
          {t(done ? "acc.computeAgain" : "acc.compute")}
        </button>
      )}
      {state.kind === "error" && <ConsoleLine kind="error" source={t("tab.gis")} text={state.text} />}
      {stale && (
        <p className="rounded bg-amber-50 px-2 py-1 text-xs text-amber-900" role="status">
          {t("acc.stale")}
        </p>
      )}

      {done && sum && (
        <>
          <div className="flex flex-wrap items-end gap-2">
            <label className="flex flex-col gap-1 text-xs">
              {t("acc.what")}
              <select
                className="min-h-10 rounded border border-slate-300 px-2"
                value={kind}
                onChange={(e) => {
                  setKind(e.target.value as Kind);
                  setPage(0);
                }}
              >
                {kinds.map((k) => (
                  <option key={k} value={k}>
                    {label(k)}
                  </option>
                ))}
              </select>
            </label>
            <fieldset className="flex flex-col gap-1 text-xs">
              <legend className="mb-1">{t("acc.within")}</legend>
              <div className="flex gap-1">
                {LIMITS_MIN.map((m, i) => (
                  <label
                    key={m}
                    className={`flex min-h-10 cursor-pointer items-center rounded border px-2 ${
                      limit === i ? "border-blue-700 bg-blue-50 text-blue-900" : "border-slate-300"
                    }`}
                  >
                    <input
                      type="radio"
                      className="sr-only"
                      name="acc-limit"
                      checked={limit === i}
                      onChange={() => setLimit(i as LimitIndex)}
                    />
                    {t("acc.minutes", { minutes: m })}
                  </label>
                ))}
              </div>
            </fieldset>
          </div>

          <p className="text-sm text-slate-800" role="status">
            {t("acc.headline", {
              after: fmt(sum.after),
              before: fmt(sum.before),
              what: label(kind),
              minutes: LIMITS_MIN[limit],
            })}
          </p>
          <p className="text-xs text-slate-700">
            {t("acc.gaining", {
              people: fmt(sum.gaining),
              newly: fmt(sum.newly),
              total: fmt(sum.population),
            })}
          </p>

          <label className="flex items-center gap-2 text-xs">
            <input type="checkbox" checked={onMap} onChange={(e) => setOnMap(e.target.checked)} />
            {t("acc.showOnMap")}
          </label>
          {onMap && (
            <div className="flex flex-col gap-1.5">
              <div className="flex gap-1" role="radiogroup" aria-label={t("acc.mapShows")}>
                {(["after", "before", "gain"] as const).map((s) => (
                  <button
                    key={s}
                    type="button"
                    role="radio"
                    aria-checked={show === s}
                    className={`min-h-10 rounded border px-2 text-xs ${
                      show === s ? "border-blue-700 bg-blue-50 text-blue-900" : "border-slate-300"
                    }`}
                    onClick={() => setShow(s)}
                  >
                    {t(`acc.show.${s}`)}
                  </button>
                ))}
              </div>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-600">
                <span className="flex items-center gap-1">
                  <span
                    className="inline-block h-2.5 w-4 rounded-sm border border-slate-300"
                    style={{ background: colors[0] }}
                  />
                  {show === "gain" ? t("acc.legend.noGain") : t("acc.legend.none")}
                </span>
                {colors.slice(1).map((c, i) => (
                  <span key={c} className="flex items-center gap-1">
                    <span className="inline-block h-2.5 w-4 rounded-sm" style={{ background: c }} />
                    {i < 3 ? `${fmt(breaks[i]!)}–${fmt(breaks[i + 1]!)}` : `≥ ${fmt(breaks[3]!)}`}
                  </span>
                ))}
              </div>
            </div>
          )}

          {sel && (
            <p className="rounded bg-slate-50 px-2 py-1.5 text-xs text-slate-800">
              {t("acc.selected", {
                name: sel.z.name,
                people: fmt(sel.z.population),
                before: fmt(sel.b),
                after: fmt(sel.a),
                what: label(kind),
                minutes: LIMITS_MIN[limit],
              })}
            </p>
          )}

          <div className="overflow-x-auto">
            <table className="w-full text-xs" aria-label={t("acc.table")}>
              <caption className="mb-1 text-start text-xs text-slate-600">
                {t("acc.tableCaption", { what: label(kind), minutes: LIMITS_MIN[limit] })}
              </caption>
              <thead>
                <tr className="text-slate-500">
                  <th className="text-start font-normal">{t("acc.col.zone")}</th>
                  <th className="text-end font-normal">{t("acc.col.people")}</th>
                  <th className="text-end font-normal">{t("acc.col.before")}</th>
                  <th className="text-end font-normal">{t("acc.col.after")}</th>
                  <th className="text-end font-normal">{t("acc.col.gain")}</th>
                </tr>
              </thead>
              <tbody>
                {sorted.slice(page * PAGE, (page + 1) * PAGE).map((r) => (
                  <tr
                    key={r.z.id}
                    className={`border-t border-slate-100 ${r.z.id === selected ? "bg-blue-50" : ""}`}
                  >
                    <td className="py-1">
                      <button
                        type="button"
                        className="text-start underline-offset-2 hover:underline"
                        onClick={() => pick(r.z.id, r.z.at)}
                      >
                        {r.z.name}
                      </button>
                    </td>
                    <td className="text-end tabular-nums">{fmt(r.z.population)}</td>
                    <td className="text-end tabular-nums">{fmt(r.b)}</td>
                    <td className="text-end tabular-nums">{fmt(r.a)}</td>
                    <td className={`text-end tabular-nums ${gains(r.b, r.a) ? "text-green-800" : ""}`}>
                      {r.gain > 0 ? "+" : ""}
                      {fmt(r.gain)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {pages > 1 && (
            <div className="flex items-center gap-2 text-xs">
              <button
                type="button"
                className="btn min-h-10"
                disabled={page === 0}
                onClick={() => setPage((p) => p - 1)}
              >
                {t("acc.prev")}
              </button>
              <span>{t("acc.page", { page: page + 1, pages })}</span>
              <button
                type="button"
                className="btn min-h-10"
                disabled={page >= pages - 1}
                onClick={() => setPage((p) => p + 1)}
              >
                {t("acc.next")}
              </button>
            </div>
          )}
          {done.notes.map((n) => (
            <p key={n} className="rounded bg-amber-50 px-2 py-1 text-xs text-amber-900">
              {n}
            </p>
          ))}
          <p className="text-xs text-slate-500">{t("acc.note")}</p>
        </>
      )}
    </section>
  );
}

/** Purpose: the kinds a result was worked out with (they are in its zones' counts). */
function kindsOfDone(d: Done): Kind[] {
  const have = new Set(Object.keys(d.before[0] ?? {}));
  const all = Object.keys(d.zones[0]?.opp ?? {});
  return (have.size ? all.filter((k) => have.has(k)) : all) as Kind[];
}
