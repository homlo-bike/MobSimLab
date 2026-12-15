import type { GeoJSONSource, LayerSpecification, Map as MapLibreMap } from "maplibre-gl";
import { useEffect, useMemo, useRef, useState } from "react";
import { loadRailEngine } from "../features/railways/engine";
import type { Level, Network, RailEngineLoader, RailView } from "../features/railways/types";
import { legsToGeoJson } from "../features/street-lines/geojson";
import type { SavedStreetLine } from "../features/street-lines/saved";
import { useI18n } from "../i18n/i18n";
import type { MessageKey } from "../i18n/messages";
import type { BuildingClashes, ClashItem } from "../projects/api";
import { engineErrorText } from "../i18n/engine";
import type { LegendEntry } from "../map/LayerPanel";
import { useMessageConsole } from "../shell/messageConsole";
import type { HelperColor } from "./preferences";

type LonLat = [number, number];
type Feature = { type: "Feature"; properties: Record<string, unknown>; geometry: object };
const fc = (features: Feature[]) => ({ type: "FeatureCollection" as const, features });

/** Where a stretch runs: below street level (tunnel or cutting), at street level, or above it (elevated). */
export type Grade = "below" | "street" | "above";

/** Purpose: the grade of a rail drawing order (`z` of the railway view: 0–1 underground, 2 cutting, 3 street, 4–5 elevated). */
export function gradeOfOrder(z: unknown): Grade {
  const n = typeof z === "number" ? z : 3;
  return n < 3 ? "below" : n > 3 ? "above" : "street";
}

/** Purpose: the grade of a station's level. */
function gradeOfLevel(l: Level | undefined): Grade {
  return l === "underground" || l === "underground2" || l === "cutting"
    ? "below"
    : l === "elevated" || l === "elevated2"
      ? "above"
      : "street";
}

/**
 * Purpose: the stretches service lines run along, each with its grade: the railway's tracks as built (by the
 * level of each stretch) and the street lines' routed legs (at street level).
 */
export function serviceStreets(view: RailView | null, streetLines: readonly SavedStreetLine[]): Feature[] {
  const out: Feature[] = [];
  for (const f of (view?.layers.tracks.features ?? []) as unknown as Feature[]) {
    if ((f.geometry as { type: string }).type !== "LineString") continue;
    out.push({ ...f, properties: { grade: gradeOfOrder(f.properties.z) } });
  }
  for (const l of streetLines)
    for (const f of legsToGeoJson(l.view).features)
      out.push({ type: "Feature", properties: { grade: "street" }, geometry: f.geometry });
  return out;
}

/**
 * Purpose: what the API checks the buildings against: track stretches with their grade, stations and bus stops,
 * and street lines' routes (which only count where they run through a building).
 */
export function clashItems(
  railway: Network | null,
  view: RailView | null,
  streetLines: readonly SavedStreetLine[],
): ClashItem[] {
  const items: ClashItem[] = [];
  const round = (p: number[]): LonLat => [Math.round(p[0]! * 1e7) / 1e7, Math.round(p[1]! * 1e7) / 1e7];
  for (const f of (view?.layers.tracks.features ?? []) as unknown as Feature[]) {
    const g = f.geometry as { type: string; coordinates: number[][] };
    if (g.type !== "LineString" || g.coordinates.length < 2) continue;
    items.push({ kind: "line", level: gradeOfOrder(f.properties.z), coords: g.coordinates.map(round) });
  }
  const levels = new Map((railway?.stations ?? []).map((s) => [s.id, s.level]));
  for (const s of view?.stations ?? [])
    items.push({ kind: "point", level: gradeOfLevel(levels.get(s.id)), coords: [round(s.lonlat)] });
  for (const l of streetLines) {
    for (const leg of l.view.legs)
      if (leg.coords.length >= 2)
        items.push({ kind: "route", level: "street", coords: leg.coords.map(round) });
    const stops = l.view.points.filter((p) => p.kind !== "via").map((p) => round(p.lonlat));
    if (stops.length) items.push({ kind: "point", level: "street", coords: stops });
  }
  return items;
}

/** Purpose: the helper layers' map layers, coloured by the project's helper colours. */
function layers(colors: Record<HelperColor, string>): Record<"buildings" | "streets", LayerSpecification[]> {
  const clash = [
    "match",
    ["get", "clash"],
    "through",
    colors.building_through,
    "touching",
    colors.building_touching,
    "under",
    colors.building_under,
    colors.building_near,
  ] as never;
  const grade = [
    "match",
    ["get", "grade"],
    "below",
    colors.street_below,
    "above",
    colors.street_above,
    colors.street_at_grade,
  ] as never;
  // About the width of a two-lane street at each zoom.
  const band = ["interpolate", ["exponential", 2], ["zoom"], 12, 3, 16, 14, 19, 90] as never;
  return {
    buildings: [
      {
        id: "hl-buildings-fill",
        type: "fill",
        source: "hl-buildings",
        paint: { "fill-color": clash, "fill-opacity": 0.45 },
      },
      {
        id: "hl-buildings-line",
        type: "line",
        source: "hl-buildings",
        filter: ["!=", ["get", "clash"], "under"],
        paint: { "line-color": clash, "line-width": 2 },
      },
      {
        // A tunnel under a building: a dashed outline.
        id: "hl-buildings-under",
        type: "line",
        source: "hl-buildings",
        filter: ["==", ["get", "clash"], "under"],
        paint: { "line-color": colors.building_under, "line-width": 2, "line-dasharray": [2, 1.5] },
      },
    ],
    streets: [
      {
        id: "hl-streets",
        type: "line",
        source: "hl-streets",
        filter: ["!=", ["get", "grade"], "below"],
        layout: { "line-join": "round", "line-cap": "round" },
        paint: { "line-color": grade, "line-width": band, "line-opacity": 0.35 },
      },
      {
        // Below street level: a dashed band, as tunnels are drawn on maps.
        id: "hl-streets-below",
        type: "line",
        source: "hl-streets",
        filter: ["==", ["get", "grade"], "below"],
        layout: { "line-join": "round" },
        paint: { "line-color": grade, "line-width": band, "line-opacity": 0.35, "line-dasharray": [1, 0.6] },
      },
    ],
  };
}

/** Purpose: the legends of the helper layers in the layer list, by row id. */
export function helperLegends(
  t: (k: MessageKey) => string,
  colors: Record<HelperColor, string>,
): Record<string, LegendEntry[]> {
  return {
    "helper:buildings": [
      { color: colors.building_through, label: t("layers.buildings.through") },
      { color: colors.building_touching, label: t("layers.buildings.touching") },
      { color: colors.building_under, label: t("layers.buildings.under") },
      { color: colors.building_near, label: t("layers.buildings.near") },
    ],
    "helper:streets": [
      { color: colors.street_at_grade, label: t("layers.streets.atGrade") },
      { color: colors.street_below, label: t("layers.streets.below") },
      { color: colors.street_above, label: t("layers.streets.above") },
    ],
  };
}

/** Wait after the network changes before asking the API again, ms. */
const ASK_DELAY_MS = 800;

/**
 * Purpose: draw the helper layers switched on in Map layers: buildings near, touching or crossed by the network
 * (worked out by the API, with a tunnel under a building shown apart), and the streets service lines use, by
 * grade. The buildings check says in the message console when it starts, ends, fails or is removed.
 * Inputs: which helpers are on, the network, the helper colours and how to ask the API.
 * Side effects: adds `hl-` sources and layers to the map (ordered, faded and hidden by the layer list); asks the API.
 */
export function HelperLayers({
  map,
  buildings,
  streets,
  railway,
  streetLines,
  colors,
  checkBuildings,
  loadRail = loadRailEngine,
}: {
  map: MapLibreMap | null;
  buildings: boolean;
  streets: boolean;
  railway: Network | null;
  streetLines: readonly SavedStreetLine[];
  colors: Record<HelperColor, string>;
  checkBuildings: ((body: { items: ClashItem[] }, signal?: AbortSignal) => Promise<BuildingClashes>) | null;
  loadRail?: RailEngineLoader;
}) {
  const { t } = useI18n();
  const messages = useMessageConsole();
  const say = useRef(messages.post);
  say.current = messages.post;
  const on = buildings || streets;
  const [view, setView] = useState<RailView | null>(null);
  useEffect(() => {
    if (!on || !railway || !(railway.tracks.length || railway.stations.length)) {
      setView(null);
      return;
    }
    let live = true;
    loadRail().then(
      (e) => {
        try {
          if (live) setView(e.build(railway, null));
        } catch {
          if (live) setView(null);
        } finally {
          e.dispose();
        }
      },
      () => live && setView(null),
    );
    return () => {
      live = false;
    };
  }, [railway, on, loadRail]);

  const spec = useMemo(() => layers(colors), [colors]);

  // Sources and layers, added while the helper is on.
  useEffect(() => {
    if (!map) return;
    const add: ("buildings" | "streets")[] = [];
    if (buildings) add.push("buildings");
    if (streets) add.push("streets");
    for (const k of add) {
      const src = `hl-${k}`;
      if (!map.getSource(src)) map.addSource(src, { type: "geojson", data: fc([]) as never });
      for (const l of spec[k]) if (!map.getLayer(l.id)) map.addLayer(l);
    }
    return () => {
      for (const k of add) {
        for (const l of [...spec[k]].reverse()) if (map.getLayer(l.id)) map.removeLayer(l.id);
        if (map.getSource(`hl-${k}`)) map.removeSource(`hl-${k}`);
      }
    };
  }, [map, buildings, streets, spec]);

  // Streets used by service lines: drawn from the network as it is.
  const streetFeatures = useMemo(
    () => (streets ? serviceStreets(view, streetLines) : []),
    [streets, view, streetLines],
  );
  useEffect(() => {
    if (!map || !streets) return;
    (map.getSource("hl-streets") as GeoJSONSource | undefined)?.setData(fc(streetFeatures) as never);
  }, [map, streets, streetFeatures, spec]);

  // Buildings: asked of the API once the network has settled.
  const items = useMemo(
    () => (buildings ? clashItems(railway, view, streetLines) : []),
    [buildings, railway, view, streetLines],
  );
  const [result, setResult] = useState<BuildingClashes | null>(null);
  const had = useRef(false);
  // The check asked last: a new one is asked only once it has ended, so the API never works on two at once for
  // this map (a long railway takes a while, and the railway can change meanwhile).
  const asking = useRef<Promise<void>>(Promise.resolve());
  const source = t("layers.buildings.source");
  useEffect(() => {
    if (!buildings || !checkBuildings) {
      if (had.current) say.current("system", source, t("layers.buildings.removed"));
      had.current = false;
      setResult(null);
      return;
    }
    if (!items.length) {
      setResult(null);
      return;
    }
    let live = true;
    const cancel = new AbortController();
    const timer = setTimeout(() => {
      asking.current = asking.current.then(() => {
        // The network changed again while the check before was still being answered: only the newest is asked.
        if (!live) return;
        say.current("system", source, t("layers.buildings.checking"));
        return checkBuildings({ items }, cancel.signal).then(
          (r) => {
            if (!live) return;
            had.current = true;
            setResult(r);
            const n = (c: string) => r.features.filter((f) => f.properties.clash === c).length;
            say.current(
              "system",
              source,
              t("layers.buildings.done", {
                through: n("through"),
                touching: n("touching"),
                under: n("under"),
                near: n("near"),
              }),
            );
            if (r.truncated) say.current("warning", source, t("layers.buildings.partly"));
          },
          (e) => {
            if (live)
              say.current("error", source, t("layers.buildings.failed", { error: engineErrorText(e) }));
          },
        );
      });
    }, ASK_DELAY_MS);
    return () => {
      live = false;
      clearTimeout(timer);
      // An answer for a network that is no longer shown is not waited for.
      cancel.abort();
    };
    // `t` and `source` follow the language, which does not ask again.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the language does not ask the API again
  }, [buildings, items, checkBuildings]);
  useEffect(() => {
    if (!map || !buildings) return;
    (map.getSource("hl-buildings") as GeoJSONSource | undefined)?.setData((result ?? fc([])) as never);
  }, [map, buildings, result, spec]);

  return null;
}
