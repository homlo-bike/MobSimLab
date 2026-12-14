import type { Map as MapLibreMap, MapMouseEvent } from "maplibre-gl";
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
  type AccessZone,
  accessZones,
  type DestinationsDoc,
  destinationsFromGeoJson,
  gains,
  type Kind,
  kindsOf,
  LIMITS_MIN,
  type LimitIndex,
  type Reached,
  totals,
  type ZoneKind,
} from "./model";
import { reachedOnNetwork } from "./run";

/** The `demand` drawing with the uploaded destinations. */
export type DemandWithDestinations = DemandDoc & { destinations?: DestinationsDoc };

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
  schools: "acc.kind.schools",
  universities: "acc.kind.universities",
  hospitals: "acc.kind.hospitals",
  clinics: "acc.kind.clinics",
};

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
  const dest = doc?.destinations ?? null;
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
        dest?.points.length ?? 0,
        dest?.kinds,
        settings,
        country,
      ]),
    [zones, timetable, gtfsFeeds, dest, settings, country],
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
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadNote, setUploadNote] = useState<string | null>(null);
  const cancelled = useRef(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const done = state.kind === "done" ? state : null;
  const kinds = useMemo(() => kindsOf(done ? destOfDone(done) : dest), [done, dest]);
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
      const ks = kindsOf(dest);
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

  const upload = async (f: File) => {
    setUploadError(null);
    setUploadNote(null);
    const r = destinationsFromGeoJson(await f.text(), f.name);
    if ("error" in r) {
      setUploadError(t(r.error));
      return;
    }
    if (r.skipped) setUploadNote(t("acc.upload.skipped", { count: r.skipped }));
    onDoc?.({ ...(doc ?? { source: "auto" }), destinations: r.doc });
  };
  const removeDest = () => {
    if (!doc) return;
    const rest = { ...doc };
    delete rest.destinations;
    onDoc?.(rest);
  };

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

      <div className="flex flex-col gap-1.5 rounded border border-slate-200 p-2">
        <h4 className="text-xs font-semibold text-slate-700">{t("acc.upload.title")}</h4>
        <p className="text-xs text-slate-600">{t("acc.upload.hint")}</p>
        {dest && (
          <p className="text-xs text-slate-700">
            {t("acc.upload.loaded", {
              name: dest.name,
              count: dest.points.length,
              kinds: dest.kinds.join(", "),
            })}
          </p>
        )}
        {editable && (
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn min-h-10" onClick={() => fileInput.current?.click()}>
              {t(dest ? "acc.upload.replace" : "acc.upload.button")}
            </button>
            {dest && (
              <button type="button" className="btn min-h-10" onClick={removeDest}>
                {t("acc.upload.remove")}
              </button>
            )}
            <input
              ref={fileInput}
              type="file"
              accept=".geojson,.json,application/geo+json,application/json"
              className="hidden"
              aria-label={t("acc.upload.title")}
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void upload(f);
                e.target.value = "";
              }}
            />
          </div>
        )}
        <ConsoleLine kind="error" source={t("tab.gis")} text={uploadError} />
        {uploadNote && <p className="text-xs text-amber-900">{uploadNote}</p>}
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

/** Purpose: the uploaded destinations a result was worked out with (their kinds are in its zones). */
function destOfDone(d: Done): DestinationsDoc | null {
  const ups = Object.keys(d.zones[0]?.opp ?? {}).filter((k) => k.startsWith("up:")).length;
  return ups ? { name: "", kinds: Array.from({ length: ups }, (_, i) => `${i}`), points: [] } : null;
}
