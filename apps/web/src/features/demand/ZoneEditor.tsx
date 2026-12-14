import type { GeoJSONSource, Map as MapLibreMap, MapMouseEvent } from "maplibre-gl";
import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { useI18n } from "../../i18n/i18n";
import type { Timetable } from "../journey-planner/types";
import type { PreferencesDoc } from "../../workspace/preferences";
import { demandValue } from "./params";
import {
  activeZones,
  type DemandDoc,
  type DemandZone,
  hexZones,
  linePoints,
  nearestStopM,
  STOP_BANDS_M,
  stopBand,
  zoneCentre,
  zoneKm2,
} from "./zones";
import { removeLayersAndSources } from "../../geodata/draftRing";

const SRC = "demand-zones";
const FILL = "demand-zones-fill";
const LINE = "demand-zones-line";

interface FeatureCollection {
  type: "FeatureCollection";
  features: {
    type: "Feature";
    properties: Record<string, unknown>;
    geometry: { type: string; coordinates: unknown };
  }[];
}

/** Colours of the distance bands to the nearest stop (`STOP_BANDS_M`), near to far; teal without stops. */
const BAND_COLOURS = ["#15803d", "#65a30d", "#eab308", "#ea580c", "#dc2626"] as const;
const NO_BAND = "#0d9488";

function zonesGeoJson(
  zones: DemandZone[],
  selected: string | null,
  nearest: ReadonlyMap<string, number> = new Map(),
): FeatureCollection {
  return {
    type: "FeatureCollection",
    features: zones
      .filter((z) => z.ring.length >= 4)
      .map((z) => ({
        type: "Feature" as const,
        properties: {
          id: z.id,
          selected: z.id === selected,
          name: z.name,
          colour: nearest.has(z.id) ? BAND_COLOURS[stopBand(nearest.get(z.id)!)] : NO_BAND,
        },
        geometry: { type: "Polygon", coordinates: [z.ring] },
      })),
  };
}

function ensureLayers(map: MapLibreMap) {
  if (!map.getSource(SRC)) map.addSource(SRC, { type: "geojson", data: zonesGeoJson([], null) as never });
  if (!map.getLayer(FILL))
    map.addLayer({
      id: FILL,
      type: "fill",
      source: SRC,
      paint: {
        // Coloured by the distance from the zone to the nearest stop or station.
        "fill-color": ["get", "colour"],
        "fill-opacity": ["case", ["get", "selected"], 0.55, 0.3],
      },
    });
  if (!map.getLayer(LINE))
    map.addLayer({
      id: LINE,
      type: "line",
      source: SRC,
      paint: {
        "line-color": ["case", ["get", "selected"], "#b45309", "#ffffff"],
        "line-width": ["case", ["get", "selected"], 3, 0.8],
      },
    });
}

function removeLayers(map: MapLibreMap) {
  removeLayersAndSources(map, [LINE, FILL], [SRC]);
}

/**
 * The GIS tab's demand zones (ADR-0019): the automatic zones of the demand model on the map, coloured by the
 * distance to the nearest stop. A zone can be picked to see its size and that distance.
 * Side effects: draws the zones on the map.
 */
export function DemandZoneEditor({
  map,
  panel,
  timetable,
  preferences,
  doc,
}: {
  map: MapLibreMap | null;
  panel: HTMLElement | null;
  timetable: Timetable | null;
  preferences: PreferencesDoc | null;
  doc: DemandDoc | null;
  /** Kept for the callers; the zones are automatic and nothing is saved here. */
  onDoc?: (doc: DemandDoc) => void;
}) {
  const { t } = useI18n();
  const buffer = demandValue("demand.area_buffer_m", preferences);
  const maxZones = demandValue("demand.zone_max_count", preferences);
  const points = useMemo(() => linePoints(timetable), [timetable]);
  const auto = useMemo(() => hexZones(points, buffer, maxZones), [points, buffer, maxZones]);
  const zones = useMemo(() => activeZones(doc, auto.zones), [doc, auto.zones]);
  const nearest = useMemo(() => nearestStopM(zones, timetable), [zones, timetable]);
  const [selected, setSelected] = useState<string | null>(null);

  useEffect(() => {
    if (!map) return;
    const add = () => ensureLayers(map);
    if (map.isStyleLoaded()) add();
    else map.once("load", add);
    return () => {
      map.off("load", add);
      if (map.getStyle()) removeLayers(map);
    };
  }, [map]);

  useEffect(() => {
    if (!map) return;
    (map.getSource(SRC) as GeoJSONSource | undefined)?.setData(
      zonesGeoJson(zones, selected, nearest) as never,
    );
  }, [map, zones, selected, nearest]);

  useEffect(() => {
    if (!map) return;
    const onClick = (ev: MapMouseEvent) => {
      const hits = map.getLayer(FILL) ? map.queryRenderedFeatures(ev.point, { layers: [FILL] }) : [];
      const id = hits[hits.length - 1]?.properties?.id;
      setSelected(typeof id === "string" ? id : null);
    };
    map.on("click", onClick);
    return () => {
      map.off("click", onClick);
    };
  }, [map]);

  const zone = zones.find((z) => z.id === selected) ?? null;

  const body = (
    <div className="flex flex-col gap-4 px-4 pt-1 pb-6 md:px-5">
      <h2 className="text-lg font-semibold">{t("dzone.title")}</h2>
      <p className="text-sm text-slate-600" data-testid="zone-count">
        {zones.length
          ? t("dzone.auto", { count: zones.length, buffer: Math.round(buffer) })
          : t("dzone2.none")}
      </p>
      {nearest.size > 0 && (
        <section aria-label={t("dzone.distanceTitle")} className="text-sm">
          <h3 className="font-medium">{t("dzone.distanceTitle")}</h3>
          <ul className="mt-1 flex flex-col gap-1">
            {BAND_COLOURS.map((c, i) => (
              <li key={c} className="flex items-center gap-2">
                <span
                  aria-hidden="true"
                  className="inline-block h-3 w-5 rounded-sm"
                  style={{ background: c, opacity: 0.7 }}
                />
                {i === 0
                  ? t("dzone.under", { m: STOP_BANDS_M[0] })
                  : i === STOP_BANDS_M.length
                    ? t("dzone.over", { m: STOP_BANDS_M[i - 1]! })
                    : t("dzone.between", { a: STOP_BANDS_M[i - 1]!, b: STOP_BANDS_M[i]! })}
              </li>
            ))}
          </ul>
        </section>
      )}
      {zone && (
        <section
          aria-label={t("dzone.named", { name: zone.name })}
          className="rounded-xl border border-slate-200 p-3 text-sm"
        >
          <div className="flex items-start gap-2">
            <p className="min-w-0 flex-1 font-medium">{zone.name}</p>
            <button type="button" className="btn min-h-10" onClick={() => setSelected(null)}>
              {t("reg.close")}
            </button>
          </div>
          <p className="mt-1 text-xs text-slate-500">
            {t("reg.km2", { v: zoneKm2(zone) < 10 ? zoneKm2(zone).toFixed(2) : Math.round(zoneKm2(zone)) })}
          </p>
          {nearest.has(zone.id) && (
            <p className="mt-1 text-xs text-slate-500">
              {t("dzone.nearest", { m: Math.round(nearest.get(zone.id)!).toLocaleString("en") })}
            </p>
          )}
          {map && (
            <button
              type="button"
              className="mt-2 text-sm underline"
              onClick={() => map.easeTo({ center: zoneCentre(zone), zoom: Math.max(map.getZoom(), 13) })}
            >
              {t("dzone.show")}
            </button>
          )}
        </section>
      )}
    </div>
  );
  return panel ? createPortal(body, panel) : body;
}
