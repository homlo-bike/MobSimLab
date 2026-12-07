import type { GeoJSONSource, Map as MapLibreMap, MapLayerMouseEvent } from "maplibre-gl";
import { Popup } from "maplibre-gl";
import { useEffect, useMemo, useRef, useState } from "react";
import { loadDepotEngine } from "../features/depots/engine";
import {
  type FleetHomes,
  type FleetInput,
  fleetInput,
  type Layer,
  type VehicleHome,
  vehicleHomes,
} from "../features/depots/fleetHomes";
import type { DepotEngineLoader, SavedDepot } from "../features/depots/types";
import type { FleetDoc } from "../features/fleet/model";
import { loadRailHomes, type RailHome } from "../features/capacity/railHomes";
import type { Network } from "../features/railways/types";
import { type SavedStreetLine, withLineColors } from "../features/street-lines/saved";
import { useI18n } from "../i18n/i18n";
import type { MessageKey } from "../i18n/messages";
import { type CheckItem, usePublishChecks } from "../shell/checks";
import type { PreferencesDoc } from "./preferences";

type LonLat = [number, number];

/** Message keys of the check layers, as the reason a vehicle has no home. */
export const LAYER_TEXT: Record<Layer, MessageKey> = {
  no_depot: "fleetHomes.layer.no_depot",
  mode: "fleetHomes.layer.mode",
  size: "fleetHomes.layer.size",
  reach: "fleetHomes.layer.reach",
  energy: "fleetHomes.layer.energy",
  capacity: "fleetHomes.layer.capacity",
};

/** Colour of a vehicle with no home, or in a depot that fails a check. */
const PROBLEM = "#dc2626";
/** Colour of Fleet spares no line needs. */
const SPARE = "#64748b";

/** Purpose: a line's short name for a vehicle's label: its number ("B1 Abbasiyeen-Jaramana" gives "B1"). */
export function shortName(name: string): string {
  const first = name.trim().split(/\s+/)[0] ?? "";
  return first.length > 0 && first.length <= 6 && first !== name.trim() ? first : name.trim();
}

/** Map layer ids (layerStack `element:vehicles`). */
export const FLEET_LAYERS = ["fv-links", "fv-homes", "fv-homes-label"] as const;

/**
 * Purpose: the map features of the vehicles' homes: a point per vehicle in its slot (else the depot's middle, or
 * for a vehicle with no home its line's terminal), and a dashed line from each depot to the terminals of the lines
 * it feeds.
 * Inputs: the vehicles, the step's input and answer, the depots, the street lines, and a label maker.
 */
export function fleetFeatures(
  homes: VehicleHome[],
  input: FleetInput,
  answer: FleetHomes,
  depots: readonly SavedDepot[],
  lines: readonly SavedStreetLine[],
  label: (h: VehicleHome) => string,
) {
  const colored = withLineColors(lines);
  const colorOf = (group: string) => {
    const m = /^street:(\d+)$/.exec(group);
    return m ? (colored[Number(m[1])]?.color ?? "#2563eb") : SPARE;
  };
  const points = homes.map((h) => ({
    type: "Feature" as const,
    geometry: { type: "Point" as const, coordinates: h.at },
    properties: {
      group: h.group,
      vehicle: h.vehicle,
      color: h.problem ? PROBLEM : colorOf(h.group),
      problem: h.problem ?? "",
      label: label(h),
    },
  }));
  const links = [];
  for (const [k, g] of input.groups.entries()) {
    for (const p of answer.groups[k]?.parts ?? []) {
      const d = depots.find((x) => x.id === p.depot);
      const from = d?.gates.find((x) => x.kind !== "entrance")?.lonlat ?? d?.gates[0]?.lonlat;
      if (!from || !g.id.startsWith("street:")) continue;
      for (const end of g.ends.slice(0, 1))
        links.push({
          type: "Feature" as const,
          geometry: { type: "LineString" as const, coordinates: [from, end] as LonLat[] },
          properties: { color: colorOf(g.id) },
        });
    }
  }
  return {
    points: { type: "FeatureCollection" as const, features: points },
    links: { type: "FeatureCollection" as const, features: links },
  };
}

/** Purpose: the map points of the rail vehicles: each train and spare at its overnight place. */
export function railFeatures(rail: readonly RailHome[]) {
  return rail.map((h) => ({
    type: "Feature" as const,
    geometry: { type: "Point" as const, coordinates: h.at },
    properties: {
      group: `rail:${h.line}`,
      vehicle: h.vehicle,
      color: h.problem ? PROBLEM : h.color,
      problem: h.problem ? "rail_capacity" : "",
      label: `${shortName(h.name)} ${h.vehicle}`,
    },
  }));
}

/**
 * Purpose: the Vehicles and depots map layer (Homlo: every vehicle can always be found on the map): every street
 * vehicle at its home as the depot step gives it, and a check for each line whose vehicles have no home, saying
 * which check stopped them, with a button that shows them on the map.
 * Inputs: the map, whether the layer is shown, the depots, street lines, Fleet and project values.
 * Side effects: adds and removes the `fv-` sources and layers; publishes the checks.
 */
export function FleetLayer({
  map,
  visible,
  depots,
  streetLines,
  fleet,
  prefs,
  railway = null,
  loadDepots = loadDepotEngine,
  loadRail = loadRailHomes,
}: {
  map: MapLibreMap | null;
  visible: boolean;
  depots: readonly SavedDepot[];
  streetLines: readonly SavedStreetLine[];
  fleet: FleetDoc | null;
  prefs: PreferencesDoc["values"] | undefined;
  /** The railway: its trains where the planner stables them overnight, and their spares. */
  railway?: Network | null;
  loadDepots?: DepotEngineLoader;
  loadRail?: typeof loadRailHomes;
}) {
  const { t } = useI18n();
  const input = useMemo(
    () => fleetInput(depots, streetLines, fleet, prefs),
    [depots, streetLines, fleet, prefs],
  );
  const [answer, setAnswer] = useState<{ input: FleetInput; homes: FleetHomes } | null>(null);
  useEffect(() => {
    if (!input.groups.length) {
      setAnswer(null);
      return;
    }
    let live = true;
    loadDepots()
      .then((e) => e.assignFleet(input))
      .then((homes) => live && setAnswer({ input, homes }))
      .catch(() => live && setAnswer(null));
    return () => {
      live = false;
    };
  }, [input, loadDepots]);
  const vehicles = useMemo(
    () => (answer ? vehicleHomes(answer.input, answer.homes, depots) : []),
    [answer, depots],
  );

  // Rail: the whole day is planned (a few seconds), so only once the railway has stopped changing for a moment.
  const [rail, setRail] = useState<RailHome[]>([]);
  useEffect(() => {
    if (!railway?.lines?.length) {
      setRail([]);
      return;
    }
    let live = true;
    const timer = setTimeout(() => {
      loadRail(railway, prefs ?? undefined)
        .then((h) => live && setRail(h))
        .catch(() => live && setRail([]));
    }, 1500);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [railway, prefs, loadRail]);

  // Checks: lines whose vehicles have no home, fixed depots that fail a check, lines split over depots.
  const items: CheckItem[] = [];
  if (answer) {
    answer.input.groups.forEach((g, k) => {
      const h = answer.homes.groups[k];
      if (!h) return;
      const show = () => {
        const v = vehicles.find((x) => x.group === g.id && (x.problem || h.parts.length > 1));
        if (v && map) map.flyTo({ center: v.at, zoom: Math.max(map.getZoom(), 16) });
      };
      if (h.unplaced > 0 && h.layer)
        items.push({
          severity: "warning",
          text: t("fleetHomes.noHome", { name: g.name, count: h.unplaced, reason: t(LAYER_TEXT[h.layer]) }),
          onShow: show,
        });
      if (h.fixed_fails)
        items.push({
          severity: "warning",
          text: t("fleetHomes.fixedFails", { name: g.name, reason: t(LAYER_TEXT[h.fixed_fails]) }),
          onShow: show,
        });
      if (h.parts.length > 1)
        items.push({
          severity: "info",
          text: t("fleetHomes.split", { name: g.name, count: h.parts.length }),
          onShow: show,
        });
    });
  }
  const railShort = new Map<string, RailHome[]>();
  for (const h of rail) if (h.problem) railShort.set(h.line, [...(railShort.get(h.line) ?? []), h]);
  for (const [, hs] of railShort) {
    const first = hs[0]!;
    items.push({
      severity: "warning",
      text: t("fleetHomes.railNoRoom", { name: first.name, count: hs.length }),
      onShow: () => map?.flyTo({ center: first.at, zoom: Math.max(map.getZoom(), 16) }),
    });
  }
  usePublishChecks("fleet-homes", t("fleetHomes.checks"), items);

  // The map layers.
  const street = useMemo(
    () =>
      answer
        ? fleetFeatures(
            vehicles,
            answer.input,
            answer.homes,
            depots,
            streetLines,
            (h) => `${shortName(h.name)} ${h.vehicle}`,
          )
        : null,
    [answer, vehicles, depots, streetLines],
  );
  const data = useMemo(() => {
    if (!street && !rail.length) return null;
    const base = street ?? {
      points: {
        type: "FeatureCollection" as const,
        features: [] as ReturnType<typeof fleetFeatures>["points"]["features"],
      },
      links: {
        type: "FeatureCollection" as const,
        features: [] as ReturnType<typeof fleetFeatures>["links"]["features"],
      },
    };
    return {
      points: { ...base.points, features: [...base.points.features, ...railFeatures(rail)] },
      links: base.links,
    };
  }, [street, rail]);
  const reasons = useRef<Record<string, string>>({});
  reasons.current = {
    ...Object.fromEntries((Object.keys(LAYER_TEXT) as Layer[]).map((l) => [l, t(LAYER_TEXT[l])])),
    rail_capacity: t("fleetHomes.layer.rail_capacity"),
  };
  useEffect(() => {
    if (!map || !visible || !data) return;
    const empty = { type: "FeatureCollection" as const, features: [] };
    if (!map.getSource("fv-homes")) map.addSource("fv-homes", { type: "geojson", data: empty as never });
    if (!map.getSource("fv-links")) map.addSource("fv-links", { type: "geojson", data: empty as never });
    (map.getSource("fv-homes") as GeoJSONSource).setData(data.points as never);
    (map.getSource("fv-links") as GeoJSONSource).setData(data.links as never);
    if (!map.getLayer("fv-links"))
      map.addLayer({
        id: "fv-links",
        type: "line",
        source: "fv-links",
        minzoom: 11,
        paint: {
          "line-color": ["get", "color"],
          "line-width": 1.5,
          "line-dasharray": [2, 2],
          "line-opacity": 0.6,
        },
      });
    if (!map.getLayer("fv-homes"))
      map.addLayer({
        id: "fv-homes",
        type: "circle",
        source: "fv-homes",
        paint: {
          "circle-color": ["get", "color"],
          "circle-radius": ["interpolate", ["linear"], ["zoom"], 10, 2, 15, 4, 18, 7],
          "circle-stroke-color": "#ffffff",
          "circle-stroke-width": ["case", ["==", ["get", "problem"], ""], 1, 2.5],
        },
      });
    if (!map.getLayer("fv-homes-label"))
      map.addLayer({
        id: "fv-homes-label",
        type: "symbol",
        source: "fv-homes",
        minzoom: 16,
        layout: {
          "text-field": ["get", "label"],
          "text-size": 11,
          "text-offset": [0, 1.1],
          "text-anchor": "top",
          "text-allow-overlap": false,
        },
        paint: { "text-color": "#111827", "text-halo-color": "#ffffff", "text-halo-width": 1.5 },
      });
    // The reason a vehicle has no home, on hover.
    const popup = new Popup({ closeButton: false, closeOnClick: false });
    const enter = (e: MapLayerMouseEvent) => {
      const f = e.features?.[0];
      const problem = f?.properties?.problem as string | undefined;
      if (!f || !problem) return;
      popup
        .setLngLat((f.geometry as unknown as { coordinates: LonLat }).coordinates)
        .setText(`${f.properties?.label ?? ""}: ${reasons.current[problem] ?? problem}`)
        .addTo(map);
    };
    const leave = () => popup.remove();
    map.on("mouseenter", "fv-homes", enter);
    map.on("mouseleave", "fv-homes", leave);
    return () => {
      map.off("mouseenter", "fv-homes", enter);
      map.off("mouseleave", "fv-homes", leave);
      popup.remove();
    };
  }, [map, visible, data]);
  // Off, or nothing to show: the layers go.
  useEffect(() => {
    if (!map || (visible && data)) return;
    for (const id of FLEET_LAYERS) if (map.getLayer(id)) map.removeLayer(id);
    for (const id of ["fv-homes", "fv-links"]) if (map.getSource(id)) map.removeSource(id);
  }, [map, visible, data]);
  useEffect(
    () => () => {
      if (!map || !map.getStyle()) return;
      for (const id of FLEET_LAYERS) if (map.getLayer(id)) map.removeLayer(id);
      for (const id of ["fv-homes", "fv-links"]) if (map.getSource(id)) map.removeSource(id);
    },
    [map],
  );
  return null;
}
