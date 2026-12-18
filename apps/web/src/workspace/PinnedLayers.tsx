import { STOP_RULES } from "../map/stopRules";
import { projectRailRules, type ProjectRailRules } from "../features/railways/projectRules";
import type { GeoJSONSource, LayerSpecification, Map as MapLibreMap } from "maplibre-gl";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Region } from "../features/benefits/regions";
import { loadRailEngineAway } from "../features/railways/engine";
import type { Network, RailView } from "../features/railways/types";
import type { SavedStreetLine } from "../features/street-lines/saved";
import { lineRoutes } from "../features/railways/lineRoutes";
import type { LinePaths } from "../features/railways/linePaths";
import type { JunctionSetup, StreetSetup } from "../features/street-setup/types";
import type { SavedPluginLine } from "../kits/saved";
import { basemapLayers } from "../map/mapLayers";
import { ELEMENTS, type Element } from "../map/layerStack";
import { sideBySide, sideOffset } from "../map/sideBySide";

type Feature = { type: "Feature"; properties: Record<string, unknown>; geometry: object };
const fc = (features: Feature[]) => ({ type: "FeatureCollection" as const, features });

/**
 * The elements the network backdrop (OtherModesLayer) does not draw, drawn here on every map tab when switched on
 * in Map layers: rail service lines, station points, street setups and regions. Ids start `pin-`: no tool removes
 * them, and the layer list moves, fades and hides them with their element (map/layerStack).
 */
export const PINNABLE = ["serviceLines", "stations", "streetSetups", "regions"] as const;
export type PinnedLayer = (typeof PINNABLE)[number];

const LAYERS: Record<PinnedLayer, LayerSpecification[]> = {
  regions: [
    {
      id: "pin-regions-fill",
      type: "fill",
      source: "pin-regions",
      paint: { "fill-color": "#7c3aed", "fill-opacity": 0.08 },
    },
    {
      id: "pin-regions-line",
      type: "line",
      source: "pin-regions",
      paint: { "line-color": "#7c3aed", "line-width": 1.5 },
    },
  ],
  serviceLines: [
    {
      id: "pin-service-lines",
      type: "line",
      source: "pin-service-lines",
      layout: { "line-join": "round", "line-cap": "round" },
      paint: {
        "line-color": ["get", "color"],
        "line-width": 3.5,
        "line-opacity": 0.45,
        "line-offset": sideOffset(4),
      },
    },
  ],
  streetSetups: [
    {
      id: "pin-street-setups",
      type: "circle",
      source: "pin-street-setups",
      paint: {
        "circle-radius": 5,
        "circle-color": "#f59e0b",
        "circle-stroke-color": "#ffffff",
        "circle-stroke-width": 1.5,
      },
    },
  ],
  stations: [
    {
      id: "pin-stations",
      type: "circle",
      source: "pin-stations",
      // As the rulebook draws a station (map/stopRules): a dot that grows with the zoom, gone once the platforms
      // show where it is.
      maxzoom: STOP_RULES.station.shape!,
      paint: {
        "circle-radius": ["interpolate", ["linear"], ["zoom"], 9, 2.5, STOP_RULES.station.name, 5.5] as never,
        "circle-color": "#ffffff",
        "circle-stroke-color": "#0f172a",
        "circle-stroke-width": 2,
      },
    },
  ],
};
const SOURCE: Record<PinnedLayer, string> = {
  regions: "pin-regions",
  serviceLines: "pin-service-lines",
  streetSetups: "pin-street-setups",
  stations: "pin-stations",
};
/** Bottom to top: areas, then lines and points. */
const ORDER: PinnedLayer[] = ["regions", "serviceLines", "streetSetups", "stations"];

export interface ProjectContent {
  railway: Network | null;
  /** Where the railway's lines run as last published (saved with the rail timetable); absent = not published. */
  railPaths?: LinePaths | null;
  streetLines: readonly SavedStreetLine[];
  pluginLines: Record<string, SavedPluginLine>;
  setups: readonly StreetSetup[];
  junctions: readonly JunctionSetup[];
  regions: readonly Region[];
  /** The road depots (their outlines are drawn by the network backdrop). */
  depots?: readonly unknown[];
  /** The project has comments, so map pins and street comments can be shown (features/comments/MapComments). */
  comments?: boolean;
}

/** Purpose: the elements the project has something in, so the layer list offers only those (map/layerStack order). */
export function projectElements(c: ProjectContent): Element[] {
  const plugin = Object.values(c.pluginLines).some((p) => p.line);
  const has: Record<Element, boolean> = {
    serviceLines: c.streetLines.length > 0 || plugin || (c.railway?.lines?.length ?? 0) > 0,
    tracks: (c.railway?.tracks.length ?? 0) > 0,
    stations: (c.railway?.stations.length ?? 0) > 0,
    stops: c.streetLines.length > 0 || plugin,
    depots: (c.depots?.length ?? 0) > 0,
    // Street vehicles with a home in a shared depot (the Vehicles and depots layer).
    vehicles:
      (c.depots?.length ?? 0) > 0 && c.streetLines.some((l) => !l.depot && (l.depotId || l.depotAuto)),
    streetSetups: c.setups.some((s) => s.at) || c.junctions.length > 0,
    regions: c.regions.length > 0,
    comments: !!c.comments,
  };
  return ELEMENTS.filter((id) => has[id]);
}

/**
 * Purpose: the features of each layer: rail service lines (street and plugin lines are the backdrop's), station
 * points, street setups and regions. Rail service lines follow the route the published timetable picked, else
 * the drawn tracks from station to station (lineRoutes.ts), straight only between stations no track joins.
 */
export function pinnedFeatures(
  c: ProjectContent,
  view: Pick<RailView, "stations" | "tracks"> | null,
): Record<PinnedLayer, Feature[]> {
  const routes = lineRoutes(c.railway, view, c.railPaths);
  // Lines that share a track side by side (map/sideBySide): one feature per line and slot.
  const runs = sideBySide(
    (c.railway?.lines ?? []).flatMap((l) =>
      (routes.get(l.id) ?? [])
        .filter((p) => p.length >= 2)
        .map((coords) => ({ coords, group: l.id, props: { line: l.id, color: l.color } })),
    ),
  );
  const bySlot = new Map<string, Feature>();
  for (const r of runs) {
    const k = `${r.props.line}|${r.off}`;
    const f = bySlot.get(k) ?? {
      type: "Feature" as const,
      properties: { ...r.props, off: r.off },
      geometry: { type: "MultiLineString", coordinates: [] as (readonly [number, number])[][] },
    };
    (f.geometry as { coordinates: unknown[] }).coordinates.push(r.coords);
    bySlot.set(k, f);
  }
  const rail = [...bySlot.values()];
  return {
    serviceLines: rail,
    stations: (view?.stations ?? []).map((s) => ({
      type: "Feature" as const,
      properties: { name: s.name },
      geometry: { type: "Point", coordinates: s.lonlat },
    })),
    streetSetups: [
      ...c.setups.flatMap((s) =>
        s.at
          ? [{ type: "Feature" as const, properties: {}, geometry: { type: "Point", coordinates: s.at } }]
          : [],
      ),
      ...c.junctions.map((j) => ({
        type: "Feature" as const,
        properties: {},
        geometry: { type: "Point", coordinates: j.lonlat },
      })),
    ],
    regions: c.regions
      .filter((r) => r.ring.length >= 3)
      .map((r) => ({
        type: "Feature" as const,
        properties: { name: r.name },
        geometry: { type: "Polygon", coordinates: [[...r.ring, r.ring[0]!]] },
      })),
  };
}

/** What the pinned layers need of the rail engine. */
export interface PinEngine {
  /** The built stations, and each track's id, length, centre line and lines of track. */
  build(doc: Network): Promise<Pick<RailView, "stations" | "tracks">>;
  dispose(): void;
}

/**
 * Purpose: the engine the pinned layers are built on: a quick build away from the page that sends back only the
 * stations and the tracks' lines. The full build sent back the whole view (tens of MB on a national network) after
 * every edit and checked the whole network once more, only for these layers (Syria, 18 Dec).
 */
async function loadPinEngine(): Promise<PinEngine> {
  const e = await loadRailEngineAway();
  return { build: (doc) => e.buildPins(doc), dispose: () => e.dispose() };
}

/** Wait after the railway last changed before it is built again for the pinned layers. */
const PIN_BUILD_DELAY_MS = 300;

/**
 * Purpose: draw the elements switched on in Map layers that the network backdrop does not draw (PINNABLE) on every
 * map tab, whatever tool is open, under the tools' own layers. They answer no clicks.
 * Side effects: adds and removes `pin-` sources and layers on the map.
 */
export function PinnedLayers({
  map,
  pinned,
  content,
  loadRail = loadPinEngine,
}: {
  map: MapLibreMap | null;
  pinned: ReadonlySet<PinnedLayer>;
  content: ProjectContent;
  /** Starts the engine the railway is built on, in a Web Worker (tests give one of their own). */
  loadRail?: () => Promise<PinEngine>;
}) {
  const needRail = pinned.has("stations") || pinned.has("serviceLines");
  const railway = content.railway;
  const [view, setView] = useState<Pick<RailView, "stations" | "tracks"> | null>(null);
  // One engine for as long as the layers are shown: starting one for each change cost a second on a large railway.
  const engine = useRef<{
    load: () => Promise<PinEngine>;
    rules: ProjectRailRules;
    ready: Promise<PinEngine>;
  } | null>(null);
  useEffect(
    () => () => {
      void engine.current?.ready.then(
        (e) => e.dispose(),
        () => undefined,
      );
      engine.current = null;
    },
    [],
  );
  useEffect(() => {
    if (!needRail || !railway || !(railway.tracks.length || railway.stations.length)) {
      setView(null);
      return;
    }
    let live = true;
    // Built away from the page, once the railway has stopped changing for a moment: built on the page, every edit of
    // the Syria railway held it for half a second or more (17 Dec).
    const timer = setTimeout(() => {
      // A new engine when the project's design rules changed too: an engine takes them once, when it starts.
      const rules = projectRailRules();
      if (engine.current?.load !== loadRail || engine.current.rules !== rules) {
        void engine.current?.ready.then(
          (e) => e.dispose(),
          () => undefined,
        );
        engine.current = { load: loadRail, rules, ready: loadRail() };
      }
      const mine = engine.current;
      mine.ready
        .then((e) => e.build(railway))
        .then(
          (v) => live && setView(v),
          () => {
            if (live) setView(null);
            // The engine could not start or stopped: the next change starts another, and this one is ended.
            if (engine.current === mine) engine.current = null;
            void mine.ready.then(
              (e) => e.dispose(),
              () => undefined,
            );
          },
        );
    }, PIN_BUILD_DELAY_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [railway, needRail, loadRail]);

  const features = useMemo(() => pinnedFeatures(content, view), [content, view]);
  const key = [...pinned].sort().join();

  useEffect(() => {
    if (!map) return;
    const shown = ORDER.filter((id) => pinned.has(id));
    const add = () => {
      const base = basemapLayers(map);
      // Under the first tool layer (any layer that is not the basemap's, an overlay, the faded network or ours).
      const before = (map.getStyle()?.layers ?? []).find(
        (l) =>
          !base?.has(l.id) && !l.id.startsWith("ogc-") && !l.id.startsWith("om-") && !l.id.startsWith("pin-"),
      )?.id;
      for (const id of shown) {
        if (!map.getSource(SOURCE[id])) map.addSource(SOURCE[id], { type: "geojson", data: fc([]) as never });
        for (const l of LAYERS[id]) if (!map.getLayer(l.id)) map.addLayer(l, before);
      }
    };
    add();
    return () => {
      for (const id of [...shown].reverse()) {
        for (const l of [...LAYERS[id]].reverse()) if (map.getLayer(l.id)) map.removeLayer(l.id);
        if (map.getSource(SOURCE[id])) map.removeSource(SOURCE[id]);
      }
    };
    // `key` stands for `pinned`.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` stands for `pinned`
  }, [map, key]);

  useEffect(() => {
    if (!map) return;
    for (const id of ORDER)
      if (pinned.has(id))
        (map.getSource(SOURCE[id]) as GeoJSONSource | undefined)?.setData(fc(features[id]) as never);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` stands for `pinned`
  }, [map, key, features]);

  return null;
}
