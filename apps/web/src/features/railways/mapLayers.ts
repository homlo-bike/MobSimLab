import type {
  ExpressionSpecification,
  FilterSpecification,
  GeoJSONSource,
  LayerSpecification,
  Map as MapLibreMap,
} from "maplibre-gl";
import { MIN_LOAD_ZOOM } from "../street-lines/tiles";
import {
  CLASS_ORDER,
  NAME_PAINT,
  nameLayout,
  STOP_RULES,
  stopFill,
  stopRadius,
  stopRing,
  type StopClass,
} from "../../map/stopRules";
import { COLORS } from "./modes";
import type { TrackEnd } from "./trackEnds";
import type { RailLayers } from "./editorLayers";
import { LAYER_NAMES, type FeatureCollection, type IssueView, type Level, type RailView } from "./types";
import { DEFAULT_LEVEL_COLORS, RAIL_LEVELS } from "../../workspace/preferences";

const P = "rd-";
const EMPTY: FeatureCollection = { type: "FeatureCollection", features: [] };
/** Rails and sleepers appear from this zoom; below it each track is one line. */
export const RAILS_ZOOM = 17.5;
/** Below this zoom each alignment is one corridor line. */
export const CORRIDOR_ZOOM = 12.5;
/** Drawing orders of the levels (crates/rail-design `Level::order`): −2, −1, cutting, street, +1, +2. */
const LEVEL_ORDERS = [0, 1, 2, 3, 4, 5];

/** Layer of signal heads (answers clicks first: a signal stands beside a track). */
export const SIGNAL_LAYER = `${P}signals`;
/** Layer of system changeover points (where tracks of two railway systems join on purpose). */
export const CHANGEOVER_LAYER = `${P}changeovers`;
/** Layers that answer clicks on signals, changeover points, track, switches, stations and platforms. */
export const HIT_LAYERS = [SIGNAL_LAYER, CHANGEOVER_LAYER].concat(
  LEVEL_ORDERS.flatMap((z) => [
    `${P}z${z}-track-line`,
    `${P}z${z}-sleepers`,
    `${P}z${z}-rails`,
    `${P}z${z}-structures`,
    `${P}z${z}-platforms`,
  ]),
  [`${P}corridors`, `${P}abandoned`],
);
/** The error and warning markers: a click on one in Select and move says what it is about. */
export const ISSUE_LAYERS = [`${P}issues-error`, `${P}issues-warn`];
export const CONNECTION_LAYER = `${P}connections`;
/** Labels of storage tracks: role and how many trains fit. */
export const STORAGE_LABEL_LAYER = `${P}storage-labels`;
/** Free ends of drawn tracks a new track can start or end at. */
export const TRACK_END_LAYER = `${P}track-ends`;
/** Stations as dots, symbols and markers, with their names (map/stopRules). */
export const STATION_MARKS = `${P}station-marks`;
/** What a track drawn or selected needs room for: straights, turnouts and ramps with their lengths. */
export const NEEDS_LAYER = `${P}needs`;
/** Name layer of the selected station (always shown); the layers below it are the classes' names. */
const SELECTED_NAME = `${P}station-name-selected`;
/** Purpose: the name layer of a station class; `hub` is the highest in the stack, `bus` the lowest. */
export const stationNameLayer = (c: StopClass) => `${P}station-name-${c}`;

/**
 * Purpose: a width given in metres as a zoom expression in pixels, so the drawing stays to scale.
 * MapLibre's zoom 0 is 512 px for the world, so one pixel is 78,271.5 · cos(lat) / 2^z metres.
 * `minPx` keeps thin features visible when zoomed out.
 */
export function metres(m: number, lat: number, minPx = 0): ExpressionSpecification {
  const k = 78271.517 * Math.cos((lat * Math.PI) / 180);
  const stops: number[] = [];
  for (let z = 8; z <= 24; z++) stops.push(z, Math.max(minPx, (m * 2 ** z) / k));
  return ["interpolate", ["exponential", 2], ["zoom"], ...stops] as ExpressionSpecification;
}

/** Purpose: the gauge of a track feature in metres (each railway system has its own). */
const GAUGE: ExpressionSpecification = ["coalesce", ["get", "gauge"], 1.435];

/**
 * Purpose: like `metres`, for a width that depends on the feature (`m` is an expression in metres),
 * so tracks of different railway systems in one drawing each keep their own gauge.
 */
export function metresBy(m: ExpressionSpecification, lat: number, minPx = 0): ExpressionSpecification {
  const k = 78271.517 * Math.cos((lat * Math.PI) / 180);
  const stops: unknown[] = [];
  for (let z = 8; z <= 24; z++) stops.push(z, ["max", minPx, ["*", m, 2 ** z / k]]);
  return ["interpolate", ["exponential", 2], ["zoom"], ...stops] as ExpressionSpecification;
}

const kindIs = (...kinds: string[]): FilterSpecification =>
  ["match", ["get", "kind"], kinds, true, false] as FilterSpecification;
const atZ = (z: number, f?: FilterSpecification): FilterSpecification =>
  (f ? ["all", ["==", ["get", "z"], z], f] : ["==", ["get", "z"], z]) as FilterSpecification;

/** The colour of a stretch a track needs room for, by its kind. */
const needColor = [
  "match",
  ["get", "kind"],
  "turnout",
  COLORS.accent,
  "ramp",
  COLORS.warn,
  COLORS.ok,
] as ExpressionSpecification;

/**
 * Purpose: add the railway sources and layers once. One stack per level, lowest level first;
 * inside a level all beds and sleepers come before all rails, so tracks that meet or cross on one
 * level merge into one piece of trackwork.
 * Inputs: the map and the latitude used for metre widths. Track widths follow each feature's gauge.
 * Side effects: adds sources and layers to the map.
 */
export function ensureRailLayers(
  map: MapLibreMap,
  lat: number,
  levelColors: Record<Level, string> = DEFAULT_LEVEL_COLORS,
): void {
  if (map.getSource(`${P}tracks`)) return setLevelColors(map, levelColors);
  for (const n of LAYER_NAMES) map.addSource(`${P}${n}`, { type: "geojson", data: EMPTY as never });
  map.addSource(`${P}issues`, { type: "geojson", data: EMPTY as never });
  map.addSource(`${P}selection`, { type: "geojson", data: EMPTY as never });
  map.addSource(TRACK_END_LAYER, { type: "geojson", data: EMPTY as never });
  map.addSource(STORAGE_LABEL_LAYER, { type: "geojson", data: EMPTY as never });
  map.addSource(OVERVIEW, { type: "geojson", data: EMPTY as never });
  map.addSource(STATION_MARKS, { type: "geojson", data: EMPTY as never });
  map.addSource(NEEDS_LAYER, { type: "geojson", data: EMPTY as never });
  const layers: LayerSpecification[] = [];
  // The overview of existing railways from the project's import, while the map is zoomed out past where the
  // railway tiles load; from there on the tiles' railways (below) take over.
  layers.push({
    id: OVERVIEW,
    type: "line",
    source: OVERVIEW,
    maxzoom: MIN_LOAD_ZOOM,
    layout: { "line-join": "round", "line-cap": "round" },
    paint: {
      "line-color": COLORS.existing,
      "line-width": ["interpolate", ["linear"], ["zoom"], 6, 1, 12, 1.5],
      // As the tiles' railways: faint when not in use, sidings fainter. An import made before lines not in use
      // were kept has no status: it is in use.
      "line-opacity": [
        "case",
        ["!=", ["coalesce", ["get", "status"], "active"], "active"],
        0.3,
        ["==", ["get", "service"], null],
        0.75,
        0.4,
      ],
      "line-dasharray": [
        "case",
        ["==", ["get", "status"], "construction"],
        ["literal", [2, 2]],
        ["==", ["get", "status"], "abandoned"],
        ["literal", [0.5, 2]],
        ["literal", [1, 0]],
      ],
    },
  });
  // Existing railways from OpenStreetMap, under the design: solid in use, dashed under
  // construction, faint when disused or preserved, faint and dotted when abandoned (track lifted).
  layers.push({
    id: `${P}existing`,
    type: "line",
    source: `${P}existing`,
    filter: ["==", ["geometry-type"], "LineString"] as FilterSpecification,
    layout: { "line-join": "round", "line-cap": "round" },
    paint: {
      "line-color": COLORS.existing,
      "line-width": ["interpolate", ["linear"], ["zoom"], 12, 1.5, 17, 4],
      "line-opacity": [
        "case",
        ["==", ["get", "status"], "active"],
        ["case", ["<", ["get", "z"], 2], 0.4, 0.75],
        0.35,
      ],
      "line-dasharray": [
        "case",
        ["==", ["get", "status"], "construction"],
        ["literal", [2, 2]],
        ["==", ["get", "status"], "abandoned"],
        ["literal", [0.5, 2]],
        ["literal", [1, 0]],
      ],
    },
  });
  layers.push({
    id: `${P}corridors`,
    type: "line",
    source: `${P}corridors`,
    maxzoom: CORRIDOR_ZOOM,
    layout: { "line-join": "round", "line-cap": "round" },
    paint: {
      "line-color": ["case", ["==", ["get", "use"], "storage"], COLORS.storage, COLORS.rail],
      "line-width": 3,
      "line-opacity": ["case", ["get", "underground"], 0.55, 1],
    },
  });
  // Abandoned tracks: out of use, drawn only, as a thin grey dashed line.
  layers.push({
    id: `${P}abandoned`,
    type: "line",
    source: `${P}abandoned`,
    layout: { "line-join": "round" },
    paint: {
      "line-color": COLORS.abandoned,
      "line-width": ["interpolate", ["linear"], ["zoom"], 10, 1.5, 17, 3],
      "line-dasharray": [3, 2],
    },
  });
  for (const z of LEVEL_ORDERS) {
    const below = z < 2;
    layers.push(
      {
        id: `${P}z${z}-structures`,
        type: "fill",
        source: `${P}structures`,
        minzoom: CORRIDOR_ZOOM,
        filter: atZ(z),
        paint: {
          "fill-color": [
            "match",
            ["get", "kind"],
            ["tunnel", "station_box"],
            COLORS.tunnel,
            "deck",
            COLORS.deck,
            "cutting",
            COLORS.cutting,
            "ramp",
            ["case", ["get", "underground"], COLORS.tunnel, COLORS.deck],
            "paving",
            COLORS.paving,
            COLORS.ballast,
          ],
          "fill-opacity": [
            "match",
            ["get", "kind"],
            ["tunnel", "station_box"],
            ["case", ["get", "deep"], 0.16, 0.1],
            "deck",
            ["case", ["get", "deep"], 0.3, 0.2],
            "cutting",
            0.35,
            "ramp",
            0.22,
            0.85,
          ],
        },
      },
      {
        id: `${P}z${z}-edges`,
        type: "line",
        source: `${P}edges`,
        minzoom: CORRIDOR_ZOOM,
        filter: atZ(z),
        layout: { "line-join": "round" },
        paint: {
          "line-color": [
            "match",
            ["get", "kind"],
            ["tunnel_wall", "portal"],
            COLORS.tunnel,
            "cutting_edge",
            COLORS.cutting,
            COLORS.deck,
          ],
          "line-width": [
            "match",
            ["get", "kind"],
            "tunnel_wall",
            ["case", ["get", "deep"], 3.6, 2.4],
            "portal",
            3,
            "cutting_edge",
            2,
            1,
          ],
          "line-opacity": ["match", ["get", "kind"], "deck_edge", 0.8, 1],
        },
      },
      {
        id: `${P}z${z}-platforms`,
        type: "fill",
        source: `${P}platforms`,
        minzoom: 14,
        filter: atZ(z, ["==", ["geometry-type"], "Polygon"] as FilterSpecification),
        // Tapered tips are too narrow to board from: drawn darker, outside the usable platform.
        paint: {
          "fill-color": ["match", ["get", "kind"], "platform_tip", "#c4b68c", COLORS.platform],
          "fill-outline-color": "#bfb38f",
        },
      },
      {
        id: `${P}z${z}-platform-edges`,
        type: "line",
        source: `${P}platforms`,
        minzoom: 15,
        filter: atZ(z, kindIs("platform_edge")),
        paint: { "line-color": COLORS.platformEdge, "line-width": metres(0.3, lat, 1) },
      },
      {
        id: `${P}z${z}-sleepers`,
        type: "line",
        source: `${P}tracks`,
        minzoom: RAILS_ZOOM,
        filter: atZ(z, ["!=", ["get", "bed"], "embedded"] as FilterSpecification),
        paint: {
          "line-color": COLORS.sleeper,
          // Sleepers 2.6 m long on standard gauge: the gauge plus 1.165 m.
          "line-width": metresBy(["+", GAUGE, 1.165], lat, 1),
          // Concrete sleepers 0.26 m wide every 0.6 m; dash lengths are in line widths.
          "line-dasharray": [0.26 / 2.6, 0.34 / 2.6],
          "line-opacity": below ? 0.6 : 1,
        },
      },
      {
        // Level crossings: the street surface over the sleepers; rails are drawn on top.
        id: `${P}z${z}-crossing-deck`,
        type: "fill",
        source: `${P}level_crossings`,
        minzoom: 15,
        filter: atZ(z, kindIs("deck")),
        paint: { "fill-color": COLORS.road, "fill-opacity": 0.85 },
      },
      {
        id: `${P}z${z}-track-line`,
        type: "line",
        source: `${P}tracks`,
        minzoom: CORRIDOR_ZOOM,
        maxzoom: RAILS_ZOOM,
        filter: atZ(z),
        layout: { "line-join": "round" },
        paint: {
          "line-color": ["case", ["==", ["get", "use"], "storage"], COLORS.storage, COLORS.rail],
          "line-width": metresBy(["+", GAUGE, 0.2], lat, 1.5),
          "line-opacity": below ? 0.6 : 1,
        },
      },
      {
        id: `${P}z${z}-rails`,
        type: "line",
        source: `${P}rails`,
        minzoom: RAILS_ZOOM,
        filter: atZ(z),
        layout: { "line-join": "round" },
        paint: {
          "line-color": ["case", ["==", ["get", "use"], "storage"], COLORS.storage, COLORS.rail],
          "line-width": metres(0.072, lat, 1),
          "line-opacity": below ? 0.7 : 1,
        },
      },
      {
        id: `${P}z${z}-third-rail`,
        type: "line",
        source: `${P}wires`,
        minzoom: 16,
        filter: atZ(z, kindIs("third_rail")),
        paint: { "line-color": COLORS.third, "line-width": metres(0.09, lat, 1.2) },
      },
      {
        id: `${P}z${z}-wires`,
        type: "line",
        source: `${P}wires`,
        minzoom: 15,
        filter: atZ(z, kindIs("contact_wire")),
        paint: {
          "line-color": COLORS.wire,
          "line-width": 1,
          "line-dasharray": [6, 3],
          "line-opacity": below ? 0.5 : 0.9,
        },
      },
      {
        id: `${P}z${z}-cantilevers`,
        type: "line",
        source: `${P}masts`,
        minzoom: 16,
        filter: atZ(z, kindIs("cantilever")),
        paint: { "line-color": COLORS.wire, "line-width": 1 },
      },
      {
        id: `${P}z${z}-masts`,
        type: "circle",
        source: `${P}masts`,
        minzoom: 16,
        filter: atZ(z, kindIs("mast")),
        paint: {
          "circle-color": COLORS.wire,
          "circle-radius": metres(0.25, lat, 2),
          "circle-stroke-color": "#ffffff",
          "circle-stroke-width": 0.5,
        },
      },
    );
  }
  layers.push(
    {
      id: `${P}selection`,
      type: "line",
      source: `${P}selection`,
      layout: { "line-join": "round", "line-cap": "round" },
      paint: { "line-color": COLORS.accent, "line-width": 7, "line-opacity": 0.35 },
    },
    {
      // A selected point (a system changeover point) as a ring.
      id: `${P}selection-points`,
      type: "circle",
      source: `${P}selection`,
      filter: ["==", ["geometry-type"], "Point"] as FilterSpecification,
      paint: {
        "circle-radius": 11,
        "circle-color": "rgba(0,0,0,0)",
        "circle-stroke-color": COLORS.accent,
        "circle-stroke-width": 4,
        "circle-stroke-opacity": 0.5,
      },
    },
    {
      id: `${P}buffers`,
      type: "line",
      source: `${P}markers`,
      minzoom: 15,
      filter: kindIs("buffer"),
      paint: { "line-color": COLORS.error, "line-width": metres(0.4, lat, 2) },
    },
    {
      id: `${P}stop-lines`,
      type: "line",
      source: `${P}level_crossings`,
      minzoom: 16,
      filter: kindIs("stop_line"),
      paint: { "line-color": COLORS.stopLine, "line-width": metres(0.3, lat, 1.5) },
    },
    {
      // Where new track joins an existing railway.
      id: `${P}existing-joins`,
      type: "circle",
      source: `${P}existing`,
      filter: kindIs("join"),
      paint: {
        "circle-radius": 5,
        "circle-color": COLORS.existing,
        "circle-stroke-color": "#ffffff",
        "circle-stroke-width": 2,
      },
    },
    {
      // Street running: edges of the tram's own lane (solid) or of its path in traffic (dashed).
      id: `${P}tram-lanes`,
      type: "line",
      source: `${P}street_running`,
      minzoom: 16,
      filter: kindIs("tram_lane", "shared_lane"),
      paint: {
        "line-color": COLORS.tramLane,
        "line-width": metres(0.2, lat, 2),
        "line-dasharray": [
          "case",
          ["==", ["get", "kind"], "shared_lane"],
          ["literal", [3, 3]],
          ["literal", [1, 0]],
        ],
      },
    },
    {
      id: `${P}barriers`,
      type: "line",
      source: `${P}level_crossings`,
      minzoom: 16,
      filter: kindIs("barrier"),
      layout: { "line-cap": "round" },
      paint: {
        "line-color": COLORS.barrier,
        "line-width": metres(0.15, lat, 2),
        "line-dasharray": [2, 1],
      },
    },
    {
      // Signals: post and an arm pointing in the direction of travel the signal governs, one line each.
      id: `${P}signal-posts`,
      type: "line",
      source: `${P}signals`,
      minzoom: 15,
      filter: ["==", ["geometry-type"], "LineString"] as FilterSpecification,
      layout: { "line-join": "round", "line-cap": "round" },
      paint: { "line-color": COLORS.signalPost, "line-width": metres(0.25, lat, 1.5) },
    },
    {
      id: SIGNAL_LAYER,
      type: "circle",
      source: `${P}signals`,
      minzoom: 15,
      filter: kindIs("signal"),
      paint: {
        "circle-radius": metres(0.9, lat, 4),
        "circle-color": [
          "case",
          ["!", ["get", "lineside"]],
          COLORS.signalMarker,
          [
            "match",
            ["get", "signal"],
            "shunting",
            COLORS.signalShunt,
            "distant",
            COLORS.signalDistant,
            ["speed", "speed_warning"],
            COLORS.signalSpeed,
            COLORS.signalMain,
          ],
        ],
        "circle-stroke-color": COLORS.signalPost,
        "circle-stroke-width": 1,
      },
    },
    {
      // System changeover points: a two-coloured disc where two railway systems join on purpose.
      id: CHANGEOVER_LAYER,
      type: "circle",
      source: `${P}markers`,
      filter: kindIs("changeover"),
      paint: {
        "circle-radius": 6,
        "circle-color": COLORS.changeover,
        "circle-stroke-color": "#ffffff",
        "circle-stroke-width": 2,
      },
    },
    {
      id: `${P}changeover-names`,
      type: "symbol",
      source: `${P}markers`,
      minzoom: 14,
      filter: kindIs("changeover"),
      layout: {
        "text-field": ["get", "name"],
        "text-size": 11,
        "text-offset": [0, 1.2],
        "text-anchor": "top",
        "text-optional": true,
      },
      paint: { "text-color": COLORS.changeover, "text-halo-color": "#ffffff", "text-halo-width": 1.5 },
    },
    {
      id: `${P}diamonds`,
      type: "circle",
      source: `${P}markers`,
      minzoom: 14,
      filter: kindIs("diamond", "clash"),
      paint: {
        "circle-radius": 4,
        "circle-color": "rgba(0,0,0,0)",
        "circle-stroke-color": ["case", ["==", ["get", "kind"], "clash"], COLORS.error, COLORS.info],
        "circle-stroke-width": 1.5,
      },
    },
    {
      // Diamonds between two tracks (the checks find them; drawn with the level crossings).
      id: `${P}crossing-diamonds`,
      type: "circle",
      source: `${P}level_crossings`,
      minzoom: 14,
      filter: kindIs("diamond", "clash"),
      paint: {
        "circle-radius": 4,
        "circle-color": "rgba(0,0,0,0)",
        "circle-stroke-color": ["case", ["==", ["get", "kind"], "clash"], COLORS.error, COLORS.info],
        "circle-stroke-width": 1.5,
      },
    },
    // Errors and warnings in layers of their own, so the layer control can hide each.
    ...(["error", "warn"] as const).map((k): LayerSpecification => ({
      id: `${P}issues-${k}`,
      type: "circle",
      source: `${P}issues`,
      filter: k === "error" ? ["==", ["get", "severity"], "error"] : ["!=", ["get", "severity"], "error"],
      paint: {
        "circle-radius": 7,
        "circle-color": "rgba(0,0,0,0)",
        "circle-stroke-color": k === "error" ? COLORS.error : COLORS.warn,
        "circle-stroke-width": 2.5,
      },
    })),
    {
      id: CONNECTION_LAYER,
      type: "circle",
      source: `${P}connections`,
      layout: { visibility: "none" },
      paint: {
        "circle-radius": ["case", ["get", "pair"], 7, 5],
        "circle-color": ["case", ["get", "used"], "#ffffff", COLORS.accent],
        "circle-stroke-color": COLORS.accent,
        "circle-stroke-width": 2,
      },
    },
    {
      // Storage tracks: what trains stand there for and how many fit.
      id: STORAGE_LABEL_LAYER,
      type: "symbol",
      source: STORAGE_LABEL_LAYER,
      minzoom: 15,
      layout: { "text-field": ["get", "label"], "text-size": 11, "text-offset": [0, 1.2] },
      paint: { "text-color": COLORS.storage, "text-halo-color": "#fff", "text-halo-width": 1.5 },
    },
    {
      // What the track drawn or selected needs room for, beside it: straights green, turnouts teal, ramps amber.
      id: NEEDS_LAYER,
      type: "line",
      source: NEEDS_LAYER,
      layout: { "line-cap": "butt" },
      paint: {
        "line-color": needColor,
        "line-width": 6,
        "line-opacity": 0.45,
        "line-offset": -9,
      },
    },
    {
      id: `${NEEDS_LAYER}-labels`,
      type: "symbol",
      source: NEEDS_LAYER,
      layout: {
        "symbol-placement": "line-center",
        "text-field": ["get", "label"],
        "text-size": 11,
        "text-offset": [0, -1.6],
        "text-allow-overlap": true,
      },
      paint: { "text-color": needColor, "text-halo-color": "#fff", "text-halo-width": 1.5 },
    },
    {
      id: TRACK_END_LAYER,
      type: "circle",
      source: TRACK_END_LAYER,
      layout: { visibility: "none" },
      paint: {
        "circle-radius": ["case", ["==", ["get", "tracks"], 2], 7, 5],
        "circle-color": "#ffffff",
        "circle-stroke-color": COLORS.accent,
        "circle-stroke-width": 2,
      },
    },
  );
  layers.push(...stationMarkLayers());
  for (const l of layers) map.addLayer(l);
  setLevelColors(map, levelColors);
}

/** The drawing order (`z`) of the street level: drawn as before, in the rails' own colours. */
const STREET_Z = 3;

/** Dashes of an underground line, in line widths. */
const UNDERGROUND_DASH = [2, 1.5];

/**
 * Purpose: colour the tracks and stations by their level (Project preferences → Visuals): the corridor lines
 * when zoomed out, the track lines, the outlines and bands of tunnels, cuttings and decks, and the station
 * marks; underground lines dashed. Street level keeps the rails' own colours (Homlo, 17 Dec: a point raised
 * from −1 to +1 looked the same).
 * Inputs: the map with the railway layers, the colour of each level. Side effects: changes layer paint.
 */
export function setLevelColors(map: MapLibreMap, colors: Record<Level, string>): void {
  const paint = (id: string, prop: string, value: unknown) => {
    if (map.getLayer(id)) map.setPaintProperty(id, prop as never, value as never);
  };
  const byZ = (otherwise: unknown) => [
    "match",
    ["get", "z"],
    ...RAIL_LEVELS.flatMap((l, z) => (z === STREET_Z ? [] : [z, colors[l]])),
    otherwise,
  ];
  const storage = ["case", ["==", ["get", "use"], "storage"], COLORS.storage, colors.street];
  paint(`${P}corridors`, "line-color", byZ(storage));
  paint(`${P}corridors`, "line-dasharray", [
    "case",
    ["<", ["get", "z"], 2],
    ["literal", UNDERGROUND_DASH],
    ["literal", [1, 0]],
  ]);
  for (const z of LEVEL_ORDERS) {
    const c = colors[RAIL_LEVELS[z]!];
    const street = z === STREET_Z;
    paint(`${P}z${z}-track-line`, "line-color", street ? storage : c);
    if (z < 2) paint(`${P}z${z}-track-line`, "line-dasharray", UNDERGROUND_DASH);
    paint(
      `${P}z${z}-edges`,
      "line-color",
      street
        ? [
            "match",
            ["get", "kind"],
            ["tunnel_wall", "portal"],
            COLORS.tunnel,
            "cutting_edge",
            COLORS.cutting,
            COLORS.deck,
          ]
        : c,
    );
    if (z < 2) paint(`${P}z${z}-edges`, "line-dasharray", UNDERGROUND_DASH);
    if (!street)
      paint(`${P}z${z}-structures`, "fill-color", [
        "match",
        ["get", "kind"],
        ["tunnel", "station_box", "deck", "cutting", "ramp"],
        c,
        "paving",
        COLORS.paving,
        COLORS.ballast,
      ]);
  }
  for (const cls of CLASS_ORDER) {
    const rule = STOP_RULES[cls];
    const c = byZ(colors.street) as ExpressionSpecification;
    paint(`${P}station-mark-${cls}`, "circle-color", stopFill(rule, c));
    paint(`${P}station-mark-${cls}`, "circle-stroke-color", c);
  }
}

/**
 * Purpose: the station layers of the rulebook (map/stopRules): per class a dot that grows into a symbol and goes
 * once the platforms show, and a name from the class's zoom on. Names never overlap:
 * MapLibre places the layers highest in the stack first, so the classes' names go in least important first and
 * the selected station's name, always shown, goes on top.
 */
function stationMarkLayers(): LayerSpecification[] {
  const out: LayerSpecification[] = [];
  const isClass = (c: StopClass): FilterSpecification =>
    ["all", ["==", ["get", "cls"], c], ["!", ["get", "selected"]]] as FilterSpecification;
  for (const c of [...CLASS_ORDER].reverse()) {
    const rule = STOP_RULES[c];
    out.push({
      id: `${P}station-mark-${c}`,
      type: "circle",
      source: STATION_MARKS,
      minzoom: rule.dot,
      // Once the platforms show, they mark the station: no dot over them.
      ...(rule.shape !== null ? { maxzoom: rule.shape } : {}),
      filter: isClass(c),
      paint: {
        "circle-radius": stopRadius(rule),
        "circle-color": stopFill(rule, COLORS.rail),
        "circle-stroke-color": COLORS.rail,
        "circle-stroke-width": stopRing(rule),
      },
    });
  }
  out.push({
    id: `${P}station-mark-selected`,
    type: "circle",
    source: STATION_MARKS,
    filter: ["==", ["get", "selected"], true] as FilterSpecification,
    paint: {
      "circle-radius": 5,
      "circle-color": "#ffffff",
      "circle-stroke-color": COLORS.accent,
      "circle-stroke-width": 2.5,
    },
  });
  for (const c of [...CLASS_ORDER].reverse()) {
    const rule = STOP_RULES[c];
    out.push({
      id: stationNameLayer(c),
      type: "symbol",
      source: STATION_MARKS,
      minzoom: rule.name,
      filter: isClass(c),
      layout: nameLayout(rule) as never,
      paint: NAME_PAINT,
    });
  }
  out.push({
    id: SELECTED_NAME,
    type: "symbol",
    source: STATION_MARKS,
    filter: ["==", ["get", "selected"], true] as FilterSpecification,
    layout: {
      ...(nameLayout(STOP_RULES.hub) as object),
      "text-size": 13,
      "text-allow-overlap": true,
    } as never,
    paint: NAME_PAINT,
  });
  return out;
}

/** The lowest station mark layer, under which the service lines' paths go. */
export const LOWEST_STATION_MARK = `${P}station-mark-${CLASS_ORDER[CLASS_ORDER.length - 1]!}`;

/** Purpose: the lowest station name layer, under which other labels go so the station names win. */
export const LOWEST_STATION_NAME = stationNameLayer(CLASS_ORDER[CLASS_ORDER.length - 1]!);

/** Purpose: draw the stations (points with `id`, `name`, `cls` and `selected`). Side effects: replaces the data. */
export function drawStationMarks(map: MapLibreMap, marks: FeatureCollection): void {
  (map.getSource(STATION_MARKS) as GeoJSONSource | undefined)?.setData(marks as never);
}

/** Purpose: remove every railway layer and source. Side effects: changes the map style. */
export function removeRailLayers(map: MapLibreMap): void {
  for (const l of map.getStyle()?.layers ?? []) if (l.id.startsWith(P)) map.removeLayer(l.id);
  for (const id of Object.keys(map.getStyle()?.sources ?? {})) if (id.startsWith(P)) map.removeSource(id);
}

/** The version of its layer each map source shows (a map whose style was loaded anew has new sources). */
const shown = new WeakMap<GeoJSONSource, number>();

/**
 * Layers drawn only from a zoom on (their map layers' `minzoom`): the rails, the masts and cantilevers, and the
 * contact wires and third rails. Most of a build's features are these; handing them to the map on every edit while
 * zoomed out made it re-tile them for nothing (Homlo: the map took a second to follow each edit).
 */
const DRAWN_FROM: Partial<Record<(typeof LAYER_NAMES)[number], number>> = {
  rails: RAILS_ZOOM,
  masts: 16,
  wires: 15,
};
/** Zoom levels before a layer shows from which its source is kept up to date, so it is there when it shows. */
const DRAWN_EARLY = 1;

/** Purpose: whether zooming from one zoom to another brings a layer drawn only from a zoom on into reach. */
export function zoomNeedsRedraw(before: number, after: number): boolean {
  return Object.values(DRAWN_FROM).some((z) => before < z - DRAWN_EARLY && after >= z - DRAWN_EARLY);
}

/**
 * Purpose: draw a built design.
 * Inputs: the map, the layers of the build, its view (for the issues) and the selection.
 * Side effects: gives every railway source the features that came and went since it was last drawn (the
 * whole layer when it is new or far behind), so the map redraws only the tiles they touch.
 */
export function drawRail(
  map: MapLibreMap,
  layers: RailLayers,
  view: RailView,
  selection: FeatureCollection,
): void {
  const zoom = map.getZoom();
  for (const n of LAYER_NAMES) {
    const source = map.getSource(`${P}${n}`) as GeoJSONSource | undefined;
    if (!source) continue;
    // Not drawn at this zoom: the map is not given the build's features to tile until it is zoomed in.
    const from = DRAWN_FROM[n];
    if (from !== undefined && zoom < from - DRAWN_EARLY) continue;
    const behind = layers.since(n, shown.get(source));
    if (behind === null) continue;
    if (behind === "all")
      void source.setData(layers.collection(n) as Parameters<GeoJSONSource["setData"]>[0]);
    else
      for (const step of behind)
        void source.updateData({ remove: step.remove, add: step.add } as Parameters<
          GeoJSONSource["updateData"]
        >[0]);
    shown.set(source, layers.version(n));
  }
  (map.getSource(`${P}issues`) as GeoJSONSource | undefined)?.setData(issuesToGeoJson(view.issues) as never);
  (map.getSource(`${P}selection`) as GeoJSONSource | undefined)?.setData(selection as never);
}

/** Source and layer of the overview of existing railways (`drawRailOverview`). */
const OVERVIEW = `${P}existing-overview`;

/** Purpose: show the overview of existing railways (GeoJSON lines with `service`), drawn below MIN_LOAD_ZOOM. */
export function drawRailOverview(map: MapLibreMap, lines: FeatureCollection): void {
  (map.getSource(OVERVIEW) as GeoJSONSource | undefined)?.setData(lines as never);
}

/** Purpose: label the storage tracks. Side effects: replaces the source's data. */
export function drawStorageLabels(map: MapLibreMap, labels: FeatureCollection): void {
  (map.getSource(STORAGE_LABEL_LAYER) as GeoJSONSource | undefined)?.setData(labels as never);
}

/** Purpose: draw what the track drawn or selected needs room for (`straightNeeds`). Side effects: replaces the data. */
export function drawNeeds(map: MapLibreMap, needs: FeatureCollection): void {
  (map.getSource(NEEDS_LAYER) as GeoJSONSource | undefined)?.setData(needs as never);
}

/** Purpose: show or hide the connection points (while drawing track). */
export function showConnections(map: MapLibreMap, on: boolean): void {
  for (const id of [CONNECTION_LAYER, TRACK_END_LAYER])
    if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", on ? "visible" : "none");
}

/** Purpose: draw the free ends of the drawn tracks as snap points. Side effects: replaces the source's data. */
export function drawTrackEnds(map: MapLibreMap, ends: TrackEnd[]): void {
  (map.getSource(TRACK_END_LAYER) as GeoJSONSource | undefined)?.setData({
    type: "FeatureCollection",
    features: ends.map((e) => ({
      type: "Feature",
      geometry: { type: "Point", coordinates: e.lonlat },
      properties: { track: e.track, end: e.end, tracks: e.tracks },
    })),
  });
}

/** Purpose: errors and warnings with a position, as map points, each with its index `n` in `issues`. */
export function issuesToGeoJson(issues: IssueView[]): FeatureCollection {
  return {
    type: "FeatureCollection",
    // `n` is the finding's place in `issues`, so a click on its marker finds its text again.
    features: issues.flatMap((i, n) =>
      i.at && (i.severity === "error" || i.severity === "warning" || i.grouped)
        ? [
            {
              type: "Feature" as const,
              geometry: { type: "Point" as const, coordinates: i.at },
              // A curve counted in its track's grouped error keeps its error marker (only errors are grouped).
              properties: { severity: i.grouped ? "error" : i.severity, ref: i.ref_id, n },
            },
          ]
        : [],
    ),
  };
}
