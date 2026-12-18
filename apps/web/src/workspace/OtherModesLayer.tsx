import type { GeoJSONSource, LayerSpecification, Map as MapLibreMap } from "maplibre-gl";
import { useCallback, useEffect, useRef, useState } from "react";
import type { SavedDepot } from "../features/depots/types";
import { buildRailLayers, loadRailEngine } from "../features/railways/engine";
import type { LayerName, Network, RailEngineLoader } from "../features/railways/types";
import { baysToGeoJson, sidedLegs } from "../features/street-lines/geojson";
import { type SavedStreetLine, streetLineColor } from "../features/street-lines/saved";
import type { SavedPluginLine } from "../kits/saved";
import { sideOffset } from "../map/sideBySide";
import { STOP_RULES } from "../map/stopRules";

/** Ids of the read-only layers: no tool's prefix, so no tool removes them; only the street line tool reads a click on a depot. */
const SRC = { lines: "om-lines", rail: "om-rail", rails: "om-rails", depots: "om-depots" } as const;
/**
 * From this zoom (the bus stop's shape zoom, map/stopRules) a saved stop is drawn to scale, as the street tool
 * draws it; a stop without a shape is drawn as a solid marker in its line colour.
 */
const STREET_ZOOM = STOP_RULES.bus.shape!;
/** The colour of a bus bay's recess: road surface, as the street tool draws it (street-lines/mapLayers). */
const RECESS_COLOR = "#9ca3af";
/** From this zoom the tracks are drawn rail by rail, as they lie in the street. */
const RAILS_MIN_ZOOM = 16;
/** The layer of the tracks as lines (see `railsNear`). */
const TRACKS_LAYER = "om-rail-tracks";
const LAYERS: LayerSpecification[] = [
  {
    id: "om-depot-fill",
    type: "fill",
    source: SRC.depots,
    paint: { "fill-color": "#cbd5e1", "fill-opacity": 0.3 },
  },
  {
    id: "om-depot-line",
    type: "line",
    source: SRC.depots,
    paint: { "line-color": "#64748b", "line-width": 1.5, "line-dasharray": [3, 2] },
  },
  {
    id: "om-rail-platforms",
    type: "fill",
    source: SRC.rail,
    filter: ["==", ["geometry-type"], "Polygon"],
    minzoom: 14,
    // Solid, so a platform over the street layout covers the lanes under it, as the layer list orders them
    // (see-through, the lanes showed through it and it looked drawn under them); light, as the other modes are faded.
    paint: { "fill-color": "#d5dbe4", "fill-outline-color": "#94a3b8" },
  },
  {
    id: TRACKS_LAYER,
    type: "line",
    source: SRC.rail,
    filter: ["==", ["geometry-type"], "LineString"],
    maxzoom: RAILS_MIN_ZOOM,
    layout: { "line-join": "round", "line-cap": "round" },
    paint: { "line-color": "#475569", "line-width": 2.5, "line-opacity": 0.55 },
  },
  {
    // The rails of the drawn tracks: the only rails on a street (a street layout's tram lane draws none).
    id: "om-rails",
    type: "line",
    source: SRC.rails,
    minzoom: RAILS_MIN_ZOOM,
    layout: { "line-join": "round" },
    paint: {
      "line-color": "#44403c",
      "line-width": ["interpolate", ["exponential", 2], ["zoom"], 16, 0.6, 20, 3] as never,
      "line-opacity": 0.85,
    },
  },
  {
    id: "om-lines",
    type: "line",
    source: SRC.lines,
    filter: ["==", ["geometry-type"], "LineString"],
    layout: { "line-join": "round", "line-cap": "round" },
    paint: {
      "line-color": ["get", "color"],
      "line-width": 3.5,
      "line-opacity": 0.45,
      // Lines that share a lane or track side by side (map/sideBySide).
      "line-offset": sideOffset(4),
    },
  },
  // Stops to scale, as the street tool draws them: the waiting area on the sidewalk in the line colour and, at a
  // bus bay, the recess in road colour. They take over from the dot at the bus stop's shape zoom (map/stopRules).
  {
    id: "om-stop-shapes",
    type: "fill",
    source: SRC.lines,
    filter: ["==", ["geometry-type"], "Polygon"],
    minzoom: STOP_RULES.bus.shape!,
    paint: {
      "fill-color": ["match", ["get", "part"], "recess", RECESS_COLOR, ["get", "color"]] as never,
      "fill-opacity": ["match", ["get", "part"], "recess", 0.8, 0.45] as never,
    },
  },
  {
    id: "om-stop-shape-edges",
    type: "line",
    source: SRC.lines,
    filter: ["==", ["geometry-type"], "Polygon"],
    minzoom: STOP_RULES.bus.shape!,
    paint: { "line-color": ["get", "color"], "line-width": 1 },
  },
  // Stops as the rulebook has them (map/stopRules): a dot from the class's zoom that grows into a symbol and,
  // where the stop has a shape, goes once the shape shows. A stop without one (a line not routed again since
  // stops had shapes, or a cable car or ferry stop) stays a marker in its line colour at street level.
  ...(
    [
      ["om-stops", STOP_RULES.bus, ["!", ["has", "kit"]]],
      ["om-kit-stops", STOP_RULES.kit, ["has", "kit"]],
    ] as const
  ).map(([id, rule, kind]): LayerSpecification => {
    // Seen until the stop's shape takes over; a stop without a shape stays.
    const shown = (v: number) => [
      "step",
      ["zoom"],
      v,
      STREET_ZOOM,
      ["case", ["to-boolean", ["get", "shape"]], 0, 1],
    ];
    return {
      id,
      type: "circle",
      source: SRC.lines,
      filter: ["all", ["==", ["geometry-type"], "Point"], kind] as never,
      minzoom: rule.dot,
      paint: {
        "circle-radius": [
          "interpolate",
          ["linear"],
          ["zoom"],
          rule.dot,
          rule.dotPx / 2,
          rule.name,
          rule.symbolPx / 2,
          STREET_ZOOM,
          7,
          20,
          10,
        ] as never,
        "circle-color": ["step", ["zoom"], "#ffffff", STREET_ZOOM, ["get", "color"]] as never,
        "circle-stroke-color": ["step", ["zoom"], ["get", "color"], STREET_ZOOM, "#ffffff"] as never,
        "circle-stroke-width": [
          "interpolate",
          ["linear"],
          ["zoom"],
          rule.dot,
          1.5,
          rule.name,
          2,
          STREET_ZOOM,
          2,
        ] as never,
        "circle-opacity": shown(0.8) as never,
        "circle-stroke-opacity": shown(0.6) as never,
      },
    };
  }),
];

type Feature = { type: "Feature"; properties: Record<string, unknown>; geometry: object };
const fc = (features: Feature[]) => ({ type: "FeatureCollection" as const, features });
const EMPTY = fc([]);

/**
 * Purpose: the saved street lines as routed lines and stops, in their mode colours: each stop as a point (with
 * `shape` when it has one) and its shape to scale (polygons with `part`: "recess" for a bay's, "wait" for the
 * waiting area). `stopsOnly` leaves the routes out (the street tool draws them itself).
 */
export function streetLinesGeoJson(lines: readonly SavedStreetLine[], stopsOnly = false) {
  const out: Feature[] = [];
  // Lines that share a lane side by side (`off`, map/sideBySide).
  const key = (l: SavedStreetLine, i: number) => l.id ?? `line-${i}`;
  const sided = stopsOnly ? null : sidedLegs(lines.map((l, i) => ({ id: key(l, i), view: l.view })));
  lines.forEach((l, i) => {
    const color = streetLineColor(l);
    // The line's id lets the street tool pick a line by clicking it while none is open.
    for (const f of sided?.get(key(l, i))?.features ?? [])
      out.push({ ...f, properties: { color, line: l.id ?? null, off: f.properties.off } } as Feature);
    // The recesses first, so the waiting areas are drawn over their edges.
    for (const f of baysToGeoJson(l.view).features)
      out.push({ ...f, properties: { color, part: f.properties.part } } as Feature);
    for (const p of l.view.points)
      if (p.kind !== "via")
        out.push({
          type: "Feature",
          properties: { color, shape: Boolean(p.bay?.length) },
          geometry: { type: "Point", coordinates: p.lonlat },
        });
  });
  return out;
}

/** Purpose: the plugin tools' lines (cable cars, ferries) as lines through their stops or legs. */
export function pluginLinesGeoJson(lines: Record<string, SavedPluginLine>, skip: string | null) {
  const out: Feature[] = [];
  for (const [id, saved] of Object.entries(lines)) {
    if (id === skip || !saved.line) continue;
    const color = saved.line.color;
    const legs =
      saved.noise?.kit === "water-route"
        ? saved.noise.legs.map((l) => l.path)
        : [saved.line.stops.map((s) => s.lonlat)];
    for (const path of legs)
      if (path.length >= 2)
        out.push({
          type: "Feature",
          properties: { color },
          geometry: { type: "LineString", coordinates: path },
        });
    for (const s of saved.line.stops)
      out.push({
        type: "Feature",
        properties: { color, kit: true },
        geometry: { type: "Point", coordinates: s.lonlat },
      });
  }
  return out;
}

/** Purpose: the depots' outlines. */
export function depotOutlinesGeoJson(depots: readonly SavedDepot[]) {
  return fc(
    depots
      .filter((d) => d.boundary.length >= 3)
      .map((d) => ({
        type: "Feature" as const,
        properties: { name: d.name, depot: d.id },
        geometry: { type: "Polygon", coordinates: [[...d.boundary, d.boundary[0]!]] },
      })),
  );
}

const set = (map: MapLibreMap, id: string, data: object) =>
  (map.getSource(id) as GeoJSONSource | undefined)?.setData(data as never);

/**
 * Purpose: on the map tabs, draw what the other modes hold (street lines, railway, depots, plugin lines) faded
 * under the tool in use (or everything on GIS and Simulator), so the network stays in view. Only the tool in use edits: these layers answer no clicks.
 * Inputs: the tool in use ("street", "rail", "depots" or a plugin tool's id; null draws everything) and the saved
 * drawings (in the street tool, the street lines other than the one open: only their stops are drawn). Side effects: adds `om-` sources and layers to the map, and removes them on close.
 */
/** Purpose: whether the map is zoomed in near enough to the zoom the rails show from to load them. */
export const railsNear = (zoom: number) => zoom >= RAILS_MIN_ZOOM - 1;

export function OtherModesLayer({
  map,
  active,
  railway,
  streetLines,
  depots,
  pluginLines,
  loadRail = loadRailEngine,
}: {
  map: MapLibreMap | null;
  active: string | null;
  railway: Network | null;
  streetLines: readonly SavedStreetLine[];
  depots: readonly SavedDepot[];
  pluginLines: Record<string, SavedPluginLine>;
  loadRail?: RailEngineLoader;
}) {
  const [railGeo, setRailGeo] = useState<ReturnType<typeof fc> | null>(null);
  // The rails on the map and the drawing they were built for (the last ones stay until a changed drawing's come).
  const [railsGeo, setRailsGeo] = useState<{ railway: Network; geo: ReturnType<typeof fc> } | null>(null);
  const showRail = active !== "rail" && Boolean(railway?.tracks.length || railway?.stations.length);

  useEffect(() => {
    if (!map) return;
    for (const id of Object.values(SRC))
      if (!map.getSource(id)) map.addSource(id, { type: "geojson", data: EMPTY as never });
    // Under the tools' own layers, which are added after these.
    for (const l of LAYERS) if (!map.getLayer(l.id)) map.addLayer(l);
    return () => {
      for (const l of [...LAYERS].reverse()) if (map.getLayer(l.id)) map.removeLayer(l.id);
      for (const id of Object.values(SRC)) if (map.getSource(id)) map.removeSource(id);
    };
  }, [map]);

  // Whether the map is zoomed in far enough for the rails (`railsNear`).
  const [near, setNear] = useState(() => Boolean(map && railsNear(map.getZoom())));
  useEffect(() => {
    if (!map) return;
    const onZoom = () => setNear(railsNear(map.getZoom()));
    onZoom();
    map.on("zoom", onZoom);
    return () => void map.off("zoom", onZoom);
  }, [map]);

  // The railway's tracks and platforms, built by the railway engine once per change of the drawing: only these
  // layers, from the engine's geometry, not the whole view with its checks. The rails of each track are two thirds
  // of the backdrop (Syria: 9.6 of 14.6 MB), so they are built only while the map is zoomed in far enough to draw
  // them, not when the project opens (Homlo, 18 Dec): in the same build when the map is already near, otherwise
  // when it first comes near. Built rails stay for their drawing while the map zooms out and in again; until a
  // changed drawing's rails come, the last ones stay on the map rather than flashing away.
  const railsOf = useRef<{ railway: Network; geo: ReturnType<typeof fc> } | null>(null);
  const railsFor = useRef<Network | null>(null); // the drawing whose rails are being built
  const nearNow = useRef(near);
  nearNow.current = near;
  const current = useRef(railway);
  current.current = railway;
  const buildRails = useCallback(
    (rw: Network, names: LayerName[]) => {
      const withRails = names.includes("rails");
      if (withRails) railsFor.current = rw;
      return buildRailLayers(rw, names, loadRail).then(
        (l) => {
          if (!withRails) return l;
          if (railsFor.current === rw) railsFor.current = null;
          const geo = fc((l.rails?.features ?? []) as unknown as Feature[]);
          railsOf.current = { railway: rw, geo };
          // Kept even when the map zoomed out meanwhile; drawn only while it is still the drawing shown.
          if (current.current === rw) setRailsGeo({ railway: rw, geo });
          return l;
        },
        (e: unknown) => {
          if (withRails && railsFor.current === rw) railsFor.current = null;
          // No rails for the drawing shown: none rather than an older drawing's.
          if (withRails && current.current === rw && railsOf.current?.railway !== rw) setRailsGeo(null);
          throw e;
        },
      );
    },
    [loadRail],
  );
  useEffect(() => {
    if (!showRail || !railway) {
      setRailGeo(null);
      setRailsGeo(null);
      return;
    }
    let live = true;
    const kept = railsOf.current?.railway === railway;
    if (kept) setRailsGeo(railsOf.current);
    // Zoomed out, an older drawing's rails are not drawn; they go rather than showing when the map comes near.
    else if (!nearNow.current) setRailsGeo(null);
    const names: LayerName[] =
      nearNow.current && !kept ? ["tracks", "platforms", "rails"] : ["tracks", "platforms"];
    buildRails(railway, names).then(
      (l) => {
        if (live)
          setRailGeo(
            fc([...(l.tracks?.features ?? []), ...(l.platforms?.features ?? [])] as unknown as Feature[]),
          );
      },
      () => {
        if (live) setRailGeo(null);
      },
    );
    return () => {
      live = false;
    };
  }, [railway, showRail, buildRails]);
  // The map came near a drawing whose rails are neither built nor being built.
  useEffect(() => {
    if (!near || !showRail || !railway) return;
    if (railsOf.current?.railway === railway || railsFor.current === railway) return;
    buildRails(railway, ["rails"]).catch(() => undefined);
  }, [near, railway, showRail, buildRails]);

  // The tracks are drawn as lines up to the zoom the rails take over from, and on while no rails are drawn.
  useEffect(() => {
    // An older drawing's rails stay only while zoomed in and its own are on the way (they are dropped when the
    // drawing changes zoomed out, or its build fails), so the range does not flip on each change.
    if (map?.getLayer(TRACKS_LAYER)) map.setLayerZoomRange(TRACKS_LAYER, 0, railsGeo ? RAILS_MIN_ZOOM : 24);
  }, [map, railsGeo]);

  useEffect(() => {
    if (!map) return;
    set(map, SRC.rail, showRail && railGeo ? railGeo : EMPTY);
    set(map, SRC.rails, showRail && railsGeo ? railsGeo.geo : EMPTY);
  }, [map, railGeo, railsGeo, showRail]);

  useEffect(() => {
    if (!map) return;
    set(
      map,
      SRC.lines,
      fc([
        // The street tool draws the routes of the other street lines itself; their stops are drawn here.
        ...streetLinesGeoJson(streetLines, active === "street"),
        ...pluginLinesGeoJson(pluginLines, active),
      ]),
    );
  }, [map, active, streetLines, pluginLines]);

  useEffect(() => {
    if (!map) return;
    set(map, SRC.depots, active === "depots" ? EMPTY : depotOutlinesGeoJson(depots));
  }, [map, active, depots]);

  return null;
}
