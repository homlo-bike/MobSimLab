import type { GeoJSONSource, Map as MapLibreMap } from "maplibre-gl";
import {
  LANE_MIN_ZOOM,
  type JunctionGeometry,
  type LaneGeometry,
  type Structure,
} from "../street-setup/lanes";
import {
  controlOf,
  defaultMain,
  effective,
  junctionSetupOf,
  priority,
  priorityCrossingsOf,
} from "../street-setup/model";
import type { JunctionControl, JunctionSetup, StreetInfo, StreetSetup } from "../street-setup/types";

/**
 * The street layout every map tab draws the same way (Simulator, Create, GIS and the plugins' map tabs), read-only:
 * the GIS tab's street setup tool adds its own editing layers (`ss-`) over it.
 *
 * Three stages by zoom, as web maps do (OSM Carto, OpenFreeMap):
 * - below STREET_MIN_ZOOM nothing of its own (the basemap draws the roads);
 * - from STREET_MIN_ZOOM the streets as lines by class (main roads wider), coloured by transit priority with the
 *   planner's setups applied (set-up streets with a dark edge), bridges with a dark casing over the streets under
 *   them, tunnels dashed and faded;
 * - from LANE_MIN_ZOOM the lanes, junctions (traffic lights amber), road markings and tram rails, bridges outlined
 *   and tunnels faded. The lines fade out as the lanes fade in, over half a zoom level. Sidewalks carry on round
 *   the junctions' corners, and each junction shows its control: signal heads, stop lines and painted crossings at
 *   traffic lights; STOP signs and stop lines on the minor streets and give-way diamonds on the main road of a
 *   two-way stop; STOP signs and stop lines on every street of an all-way stop; zebra stripes for crossings where
 *   people on foot go first.
 *
 * Ids start `st-`. Each layer belongs to one row of the layer list (map/layerStack `STREET_LAYERS`).
 */

/** Streets are drawn from this map zoom; below it the basemap's roads are enough. */
export const STREET_MIN_ZOOM = 13;
/** The lines and lanes cross-fade over this many zoom levels from LANE_MIN_ZOOM. */
const FADE = 0.5;

const LINES = "st-streets";
const LANES = "st-lanes";
const JUNCTIONS = "st-junctions";
const MARKINGS = "st-markings";
const CONTROLS = "st-controls";
const SOURCES = [LINES, LANES, JUNCTIONS, MARKINGS, CONTROLS] as const;

/** Lane colours as on the ground (asphalt, red bus lanes, green bike lanes), shared with the legend. */
export const LANE_COLOR = {
  traffic: "#9ca3af",
  bus: "#f87171",
  bike: "#4ade80",
  tram: "#c2a878",
  tram_space: "#e7e5e4",
  pavement: "#e2e8f0",
  footway: "#d6d3d1",
  shared_use: "#a7f3d0",
  parking: "#93c5fd",
  kerb: "#475569",
  buffer: "#cbd5e1",
  construction: "#fbbf24",
  island: "#d6d3d1",
  green: "#86a865",
} as const;
/** Junctions without and with traffic lights (from OSM or the planner), shared with the legend. */
export const JUNCTION_COLOR = "#a8adb6";
export const SIGNAL_JUNCTION_COLOR = "#f59e0b";
/** Street line colours by transit priority, shared with the legend. */
export const PRIORITY_COLOR = {
  separated: "#047857",
  painted: "#2563eb",
  mixed: "#d97706",
  other: "#94a3b8",
} as const;
const STREET_COLOR = [
  "match",
  ["get", "priority"],
  "separated",
  PRIORITY_COLOR.separated,
  "painted",
  PRIORITY_COLOR.painted,
  "mixed",
  PRIORITY_COLOR.mixed,
  PRIORITY_COLOR.other,
] as never;
/** The edge of a street the planner set up (GIS tab). */
const SETUP_CASING = "#0f172a";
/** A bridge's casing (OSM Carto draws bridges with a dark outline). */
export const BRIDGE_CASING = "#1e293b";
/** A tunnel's dashed casing and how much of its street shows. */
export const TUNNEL_CASING = "#64748b";
const TUNNEL_OPACITY = 0.4;

/** The layers of each street layout row, bottom first within a row. */
export const STREET_LAYER_IDS = {
  tunnels: [
    "st-tunnels-casing",
    "st-tunnels",
    "st-lanes-tunnel",
    "st-markings-tunnel-lane",
    "st-markings-tunnel-centre",
    "st-markings-tunnel-rails",
  ],
  streets: ["st-streets-casing", "st-streets"],
  junctions: ["st-junctions", "st-junctions-corners"],
  lanes: ["st-lanes"],
  markings: [
    "st-markings-lane",
    "st-markings-centre",
    "st-markings-rails",
    "st-markings-junction-zebra",
    "st-markings-junction-lines",
    "st-markings-junction-signs",
  ],
  bridges: [
    "st-bridges-casing",
    "st-bridges",
    "st-bridge-outline",
    "st-junctions-bridge",
    "st-junctions-bridge-corners",
    "st-lanes-bridge",
    "st-markings-bridge-lane",
    "st-markings-bridge-centre",
    "st-markings-bridge-rails",
  ],
} as const;
export type StreetRow = keyof typeof STREET_LAYER_IDS;

/** All layers, bottom first: tunnels, then the streets at ground level, then bridges over them. */
const ALL_LAYERS: readonly string[] = [
  ...STREET_LAYER_IDS.tunnels,
  ...STREET_LAYER_IDS.streets,
  ...STREET_LAYER_IDS.junctions,
  ...STREET_LAYER_IDS.lanes,
  ...STREET_LAYER_IDS.markings,
  ...STREET_LAYER_IDS.bridges,
];

/** Purpose: the ids of the street layout's layers, bottom first. */
export function streetLayoutLayers(): readonly string[] {
  return ALL_LAYERS;
}

const EMPTY = { type: "FeatureCollection" as const, features: [] };

type Expr = unknown[];
const isStructure = (s: Structure): Expr => ["==", ["coalesce", ["get", "structure"], "ground"], s];
const zoom = (stops: (number | Expr)[]): never => ["interpolate", ["linear"], ["zoom"], ...stops] as never;
/** Street line width by class, at zoom 13 and 16: main roads wider. */
const lineWidth = (extra: number): never =>
  zoom([
    STREET_MIN_ZOOM,
    ["case", ["get", "main"], 2.5 + extra, 1 + extra],
    LANE_MIN_ZOOM + FADE,
    ["case", ["get", "main"], 10 + extra * 2, 5 + extra * 2],
  ]);
/** Opacity of the street lines: full until the lanes take over, then fading out (where lanes are drawn). */
const linesOpacity = (o: number, lanes: boolean): never =>
  lanes ? zoom([LANE_MIN_ZOOM, o, LANE_MIN_ZOOM + FADE, 0]) : (o as never);
/** Opacity of the lanes: fading in from LANE_MIN_ZOOM. */
const lanesOpacity = (o: number): never => zoom([LANE_MIN_ZOOM, 0, LANE_MIN_ZOOM + FADE, o]);

/** The line layers and their full opacity, which make way for the lanes where those are drawn. */
const LINE_OPACITY: Record<string, number> = {
  "st-tunnels-casing": 0.8,
  "st-tunnels": TUNNEL_OPACITY,
  "st-streets-casing": 0.8,
  "st-streets": 0.95,
  "st-bridges-casing": 1,
  "st-bridges": 1,
};

/** The street lines' one colour where the transit priority colours are not shown (outside the GIS tab, O23). */
export const PLAIN_STREET_COLOR = "#cbd5e1";
/** The street line layers coloured by transit priority. */
const PRIORITY_LAYERS = ["st-tunnels", "st-streets", "st-bridges"] as const;

/**
 * Purpose: add the street layout's sources and layers when missing, the street lines coloured by transit priority,
 * or in one quiet grey with `plain` (map tabs without the priority legend, O23). Side effects: adds them to the map,
 * or sets the street lines' colour when they are there.
 */
export function ensureStreetLayout(map: MapLibreMap, plain = false): void {
  for (const id of SOURCES) if (!map.getSource(id)) map.addSource(id, { type: "geojson", data: EMPTY });
  const color = plain ? PLAIN_STREET_COLOR : STREET_COLOR;
  if (map.getLayer("st-streets")) {
    for (const id of PRIORITY_LAYERS) if (map.getLayer(id)) map.setPaintProperty(id, "line-color", color);
    return;
  }
  const add = (spec: Record<string, unknown>) => {
    if (!map.getLayer(spec.id as string)) map.addLayer(spec as never);
  };
  const lineLayout = { "line-cap": "round", "line-join": "round", "line-sort-key": ["get", "layer"] };
  const linesFrom = { minzoom: STREET_MIN_ZOOM, maxzoom: LANE_MIN_ZOOM + FADE };
  const lanePaint = (opacity: number) => ({
    "fill-color": ["match", ["get", "kind"], ...Object.entries(LANE_COLOR).flat(), LANE_COLOR.traffic],
    "fill-opacity": lanesOpacity(opacity),
  });
  const junctionPaint = (opacity: number) => ({
    "fill-color": ["case", ["get", "signals"], SIGNAL_JUNCTION_COLOR, JUNCTION_COLOR],
    "fill-opacity": lanesOpacity(opacity),
  });
  const isCorner: Expr = ["==", ["get", "part"], "corner"];
  const cornerPaint = { "fill-color": LANE_COLOR.pavement, "fill-opacity": lanesOpacity(1) };
  const markingWidth = zoom([LANE_MIN_ZOOM, 0.5, 19, 2]);
  const markings = (prefix: string, filter: Expr, opacity: number) => {
    // Road markings stay white on a dark basemap too (map/darkLayers.ts).
    add({
      id: `${prefix}-lane`,
      type: "line",
      source: MARKINGS,
      minzoom: LANE_MIN_ZOOM,
      filter: ["all", filter, ["==", ["get", "kind"], "lane"]],
      paint: {
        "line-color": "#ffffff",
        "line-width": markingWidth,
        "line-dasharray": [3, 4],
        "line-opacity": lanesOpacity(opacity),
      },
    });
    add({
      id: `${prefix}-centre`,
      type: "line",
      source: MARKINGS,
      minzoom: LANE_MIN_ZOOM,
      filter: ["all", filter, ["==", ["get", "kind"], "centre"]],
      paint: { "line-color": "#ffffff", "line-width": markingWidth, "line-opacity": lanesOpacity(opacity) },
    });
    add({
      id: `${prefix}-rails`,
      type: "line",
      source: MARKINGS,
      minzoom: LANE_MIN_ZOOM,
      filter: ["all", filter, ["==", ["get", "kind"], "rails"]],
      paint: {
        "line-color": "#57534e",
        "line-width": zoom([LANE_MIN_ZOOM, 1, 19, 3]),
        "line-opacity": lanesOpacity(opacity),
      },
    });
  };

  // Tunnels: under everything, dashed and faded.
  add({
    id: "st-tunnels-casing",
    type: "line",
    source: LINES,
    ...linesFrom,
    filter: ["get", "tunnel"],
    layout: { ...lineLayout, "line-cap": "butt" },
    paint: {
      "line-color": TUNNEL_CASING,
      "line-width": lineWidth(2),
      "line-dasharray": [1, 1],
      "line-opacity": LINE_OPACITY["st-tunnels-casing"],
    },
  });
  add({
    id: "st-tunnels",
    type: "line",
    source: LINES,
    ...linesFrom,
    filter: ["get", "tunnel"],
    layout: lineLayout,
    paint: { "line-color": color, "line-width": lineWidth(0), "line-opacity": TUNNEL_OPACITY },
  });
  add({
    id: "st-lanes-tunnel",
    type: "fill",
    source: LANES,
    minzoom: LANE_MIN_ZOOM,
    filter: isStructure("tunnel"),
    layout: { "fill-sort-key": ["get", "layer"] },
    paint: lanePaint(TUNNEL_OPACITY),
  });
  markings("st-markings-tunnel", isStructure("tunnel"), TUNNEL_OPACITY);

  // Streets at ground level.
  const ground: Expr = ["all", ["!", ["get", "tunnel"]], ["!", ["get", "bridge"]]];
  add({
    id: "st-streets-casing",
    type: "line",
    source: LINES,
    ...linesFrom,
    filter: ["all", ground, ["get", "setup"]],
    layout: lineLayout,
    paint: {
      "line-color": SETUP_CASING,
      "line-width": lineWidth(1.5),
      "line-opacity": LINE_OPACITY["st-streets-casing"],
    },
  });
  add({
    id: "st-streets",
    type: "line",
    source: LINES,
    ...linesFrom,
    filter: ground,
    layout: lineLayout,
    paint: { "line-color": color, "line-width": lineWidth(0), "line-opacity": 0.95 },
  });
  add({
    id: "st-junctions",
    type: "fill",
    source: JUNCTIONS,
    minzoom: LANE_MIN_ZOOM,
    filter: ["all", ["!", isStructure("bridge")], ["!", isCorner]],
    paint: junctionPaint(1),
  });
  add({
    id: "st-junctions-corners",
    type: "fill",
    source: JUNCTIONS,
    minzoom: LANE_MIN_ZOOM,
    filter: ["all", ["!", isStructure("bridge")], isCorner],
    paint: cornerPaint,
  });
  add({
    id: "st-lanes",
    type: "fill",
    source: LANES,
    minzoom: LANE_MIN_ZOOM,
    filter: isStructure("ground"),
    layout: { "fill-sort-key": ["get", "layer"] },
    paint: lanePaint(1),
  });
  markings("st-markings", isStructure("ground"), 1);
  addControlLayers(map, add);

  // Bridges: over the streets they cross, with a dark casing.
  const bridge: Expr = ["get", "bridge"];
  add({
    id: "st-bridges-casing",
    type: "line",
    source: LINES,
    ...linesFrom,
    filter: bridge,
    layout: { ...lineLayout, "line-cap": "butt" },
    paint: { "line-color": BRIDGE_CASING, "line-width": lineWidth(3), "line-opacity": 1 },
  });
  add({
    id: "st-bridges",
    type: "line",
    source: LINES,
    ...linesFrom,
    filter: bridge,
    layout: lineLayout,
    paint: { "line-color": color, "line-width": lineWidth(0), "line-opacity": 1 },
  });
  // A dark band under the bridge's junctions and lanes: their fills cover its middle, so only the outer edge shows.
  add({
    id: "st-bridge-outline",
    type: "line",
    source: LANES,
    minzoom: LANE_MIN_ZOOM,
    filter: isStructure("bridge"),
    layout: { "line-join": "round" },
    paint: { "line-color": BRIDGE_CASING, "line-width": 4, "line-opacity": lanesOpacity(1) },
  });
  add({
    id: "st-junctions-bridge",
    type: "fill",
    source: JUNCTIONS,
    minzoom: LANE_MIN_ZOOM,
    filter: ["all", isStructure("bridge"), ["!", isCorner]],
    paint: junctionPaint(1),
  });
  add({
    id: "st-junctions-bridge-corners",
    type: "fill",
    source: JUNCTIONS,
    minzoom: LANE_MIN_ZOOM,
    filter: ["all", isStructure("bridge"), isCorner],
    paint: cornerPaint,
  });
  add({
    id: "st-lanes-bridge",
    type: "fill",
    source: LANES,
    minzoom: LANE_MIN_ZOOM,
    filter: isStructure("bridge"),
    layout: { "fill-sort-key": ["get", "layer"] },
    paint: lanePaint(1),
  });
  markings("st-markings-bridge", isStructure("bridge"), 1);
}

/** Purpose: remove the street layout's layers and sources. */
export function removeStreetLayout(map: MapLibreMap): void {
  for (const id of ALL_LAYERS) if (map.getLayer(id)) map.removeLayer(id);
  for (const id of SOURCES) if (map.getSource(id)) map.removeSource(id);
}

/**
 * Purpose: put the street layout under the drawn network (OtherModesLayer's `om-` layers and the tools' layers), so
 * tracks, stops and lines stay on top. Inputs: the ids of the layers that must stay above it.
 */
export function sinkStreetLayout(map: MapLibreMap, isAbove: (id: string) => boolean): void {
  const first = map.getStyle?.()?.layers?.find((l) => !l.id.startsWith("st-") && isAbove(l.id))?.id;
  if (!first) return;
  for (const id of ALL_LAYERS) if (map.getLayer(id)) map.moveLayer(id, first);
}

const set = (map: MapLibreMap, id: string, features: unknown[]) =>
  (map.getSource(id) as GeoJSONSource | undefined)?.setData({ type: "FeatureCollection", features } as never);

/**
 * Purpose: draw the street lines (zoom 13 to 16) of the streets loaded, with their class, structure and transit
 * priority with the setups applied.
 */
export function drawStreetLines(
  map: MapLibreMap,
  infos: Iterable<StreetInfo>,
  setups: readonly StreetSetup[] = [],
): void {
  const by = new Map(setups.map((s) => [s.way, s]));
  const features = [...infos].map((info) => ({
    type: "Feature" as const,
    properties: {
      way: info.way,
      // Motorways are drawn as wide as the main roads.
      main: info.main_road || info.class.startsWith("motorway"),
      setup: by.has(info.way),
      priority: priority(info, effective(info, by.get(info.way))),
      bridge: info.bridge === true,
      tunnel: info.tunnel === true && info.bridge !== true,
      layer: info.layer ?? 0,
    },
    geometry: { type: "LineString" as const, coordinates: info.coords },
  }));
  // Bridges higher up drawn last (line-sort-key), so a flyover crosses over the bridge under it.
  set(map, LINES, features);
}

/** Purpose: flat `[lon, lat, …]` to GeoJSON positions. */
function positions(flat: readonly number[]): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i + 1 < flat.length; i += 2) out.push([flat[i]!, flat[i + 1]!]);
  return out;
}

/**
 * Purpose: draw the lanes, junctions and markings (or clear them with `null`). Junctions take the planner's traffic
 * lights where set, else OSM's. Where lanes are drawn the street lines fade out as they fade in; without lanes the
 * lines stay at every zoom.
 * Side effects: sets the lane sources and the line layers' zoom range and opacity.
 */
export function drawStreetLanes(
  map: MapLibreMap,
  g: LaneGeometry | null,
  junctions: readonly JunctionSetup[] = [],
  classOf?: (way: number) => string | undefined,
): void {
  set(
    map,
    LANES,
    (g?.lanes ?? []).map((l) => ({
      type: "Feature",
      properties: { kind: l.kind, way: l.way, layer: l.layer, structure: l.structure ?? "ground" },
      geometry: { type: "Polygon", coordinates: [positions(l.ring)] },
    })),
  );
  drawStreetJunctions(map, g, junctions, classOf);
  set(
    map,
    MARKINGS,
    (g?.lines ?? []).map((l) => ({
      type: "Feature",
      properties: { kind: l.kind, layer: l.layer, structure: l.structure ?? "ground" },
      geometry: { type: "LineString", coordinates: positions(l.path) },
    })),
  );
  const lanes = Boolean(g && g.lanes.length);
  for (const [id, o] of Object.entries(LINE_OPACITY))
    if (map.getLayer(id)) {
      map.setLayerZoomRange(id, STREET_MIN_ZOOM, lanes ? LANE_MIN_ZOOM + FADE : 24);
      map.setPaintProperty(id, "line-opacity", linesOpacity(o, lanes));
    }
}

/**
 * Purpose: draw the junction shapes, those with traffic lights (OSM's, or the planner's where set) in amber, their
 * sidewalk corners, and the markings and signs of each junction's control (the planner's where set, else OSM's).
 * Inputs: the shapes; the planner's junction setups; the class of each street (OSM `highway`), for a two-way stop's
 * main road where the setup names none.
 */
export function drawStreetJunctions(
  map: MapLibreMap,
  g: LaneGeometry | null,
  junctions: readonly JunctionSetup[],
  classOf: (way: number) => string | undefined = () => undefined,
): void {
  const shapes: unknown[] = [];
  const controls: unknown[] = [];
  for (const j of g?.junctions ?? []) {
    if (j.ring.length < 6) continue;
    const setup = junctionSetupOf(junctions, j.nodes);
    const osm = j.osm_control ?? (j.signals ? "signals" : "none");
    const control = j.crossing ? controlOf(setup, osm) : osm;
    const structure = j.structure ?? "ground";
    shapes.push({
      type: "Feature",
      properties: { key: j.nodes.join(","), signals: control === "signals", control, structure },
      geometry: { type: "Polygon", coordinates: [positions(j.ring)] },
    });
    for (const c of j.corners ?? [])
      if (c.length >= 8)
        shapes.push({
          type: "Feature",
          properties: { part: "corner", structure },
          geometry: { type: "Polygon", coordinates: [positions(c)] },
        });
    if (j.crossing) controls.push(...controlFeatures(j, setup, control, classOf));
  }
  set(map, JUNCTIONS, shapes);
  set(map, CONTROLS, controls);
}

/** What a junction's control draws on one street end. */
type Sign = "stop" | "give_way" | "signal";

/**
 * Purpose: the markings and signs of one junction's control, as GeoJSON features (`kind`: `stop_line`,
 * `crossing_edge`, `zebra` or `sign` with its `icon`).
 */
export function controlFeatures(
  j: JunctionGeometry,
  setup: JunctionSetup | undefined,
  control: JunctionControl,
  classOf: (way: number) => string | undefined,
): unknown[] {
  const out: unknown[] = [];
  const approaches = j.approaches ?? [];
  const zebras = control !== "signals" && priorityCrossingsOf(setup, j.osm_zebra ?? false);
  const main = new Set(
    control === "two_way_stop" ? (setup?.main?.length ? setup.main : defaultMain(approaches, classOf)) : [],
  );
  const line = (kind: string, path: readonly number[]) =>
    out.push({
      type: "Feature",
      properties: { kind },
      geometry: { type: "LineString", coordinates: positions(path) },
    });
  for (const a of approaches) {
    const sign: Sign | null =
      control === "signals"
        ? "signal"
        : control === "all_way_stop"
          ? "stop"
          : control === "two_way_stop"
            ? main.has(a.way)
              ? "give_way"
              : "stop"
            : null;
    if (sign && sign !== "give_way" && a.stop_line.length >= 4) line("stop_line", a.stop_line);
    if (sign && a.sign.length >= 2)
      out.push({
        type: "Feature",
        properties: { kind: "sign", icon: SIGN_ICON[sign] },
        geometry: { type: "Point", coordinates: [a.sign[0]!, a.sign[1]!] },
      });
    if (a.crossing.length >= 10) {
      if (zebras)
        for (const z of a.zebra)
          out.push({
            type: "Feature",
            properties: { kind: "zebra" },
            geometry: { type: "Polygon", coordinates: [positions(z)] },
          });
      else if (control === "signals") {
        // The band's two long sides: from its first corner to the second, and from the fourth to the third.
        const c = a.crossing;
        line("crossing_edge", [c[0]!, c[1]!, c[2]!, c[3]!]);
        line("crossing_edge", [c[6]!, c[7]!, c[4]!, c[5]!]);
      }
    }
  }
  return out;
}

/** The sign images, by what they show. */
const SIGN_ICON: Record<Sign, string> = {
  stop: "st-sign-stop",
  give_way: "st-sign-give-way",
  signal: "st-sign-signal",
};

/** Pixels per CSS pixel of the sign images. */
const SIGN_RATIO = 2;
/** Size of a sign image, CSS pixels. */
const SIGN_PX = 18;

/**
 * Purpose: draw one sign image: a red octagon with STOP, a yellow diamond with a white rim (main road, the others
 * give way) or a signal head (red, amber and green lights in a dark box). Null where the browser has no canvas.
 */
export function signImage(sign: Sign): ImageData | null {
  if (typeof document === "undefined") return null;
  const size = SIGN_PX * SIGN_RATIO;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext?.("2d");
  if (!ctx) return null;
  const c = size / 2;
  ctx.lineJoin = "round";
  if (sign === "stop") {
    const r = size * 0.46;
    ctx.beginPath();
    for (let k = 0; k < 8; k++) {
      const a = Math.PI / 8 + (k * Math.PI) / 4;
      ctx.lineTo(c + r * Math.cos(a), c + r * Math.sin(a));
    }
    ctx.closePath();
    ctx.fillStyle = "#dc2626";
    ctx.fill();
    ctx.lineWidth = size * 0.07;
    ctx.strokeStyle = "#ffffff";
    ctx.stroke();
    ctx.fillStyle = "#ffffff";
    ctx.font = `bold ${Math.round(size * 0.27)}px sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("STOP", c, c + size * 0.02, size * 0.7);
  } else if (sign === "give_way") {
    const r = size * 0.46;
    ctx.beginPath();
    ctx.moveTo(c, c - r);
    ctx.lineTo(c + r, c);
    ctx.lineTo(c, c + r);
    ctx.lineTo(c - r, c);
    ctx.closePath();
    ctx.fillStyle = "#ffffff";
    ctx.fill();
    ctx.lineWidth = size * 0.05;
    ctx.strokeStyle = "#334155";
    ctx.stroke();
    const q = r * 0.55;
    ctx.beginPath();
    ctx.moveTo(c, c - q);
    ctx.lineTo(c + q, c);
    ctx.lineTo(c, c + q);
    ctx.lineTo(c - q, c);
    ctx.closePath();
    ctx.fillStyle = "#facc15";
    ctx.fill();
  } else {
    const w = size * 0.42;
    const h = size * 0.92;
    ctx.fillStyle = "#1f2937";
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = size * 0.05;
    ctx.beginPath();
    ctx.roundRect?.(c - w / 2, c - h / 2, w, h, size * 0.08);
    ctx.fill();
    ctx.stroke();
    ["#ef4444", "#f59e0b", "#22c55e"].forEach((color, k) => {
      ctx.beginPath();
      ctx.arc(c, c - h / 3 + (k * h) / 3, w * 0.3, 0, 2 * Math.PI);
      ctx.fillStyle = color;
      ctx.fill();
    });
  }
  return ctx.getImageData(0, 0, size, size);
}

/** Purpose: add the sign images the map lacks (again after a basemap switch drops them). */
function addSignImages(map: MapLibreMap): void {
  for (const [sign, id] of Object.entries(SIGN_ICON) as [Sign, string][]) {
    if (map.hasImage?.(id)) continue;
    const img = signImage(sign);
    if (img) map.addImage(id, img, { pixelRatio: SIGN_RATIO });
  }
}

/** Maps whose sign images are watched for (once each). */
const watched = new WeakSet<MapLibreMap>();

/**
 * Purpose: add the layers of the junctions' controls over the lane markings: zebra stripes, stop lines and the
 * painted edges of crossings at lights, then the signs. Side effects: adds the layers and the sign images.
 */
function addControlLayers(map: MapLibreMap, add: (spec: Record<string, unknown>) => void): void {
  addSignImages(map);
  if (!watched.has(map) && typeof map.on === "function") {
    watched.add(map);
    map.on("styleimagemissing", (e: { id?: string }) => {
      if (e.id?.startsWith("st-sign-")) addSignImages(map);
    });
  }
  const kind = (k: string): Expr => ["==", ["get", "kind"], k];
  add({
    id: "st-markings-junction-zebra",
    type: "fill",
    source: CONTROLS,
    minzoom: LANE_MIN_ZOOM,
    filter: kind("zebra"),
    paint: { "fill-color": "#ffffff", "fill-opacity": lanesOpacity(0.95) },
  });
  add({
    id: "st-markings-junction-lines",
    type: "line",
    source: CONTROLS,
    minzoom: LANE_MIN_ZOOM,
    filter: ["any", kind("stop_line"), kind("crossing_edge")],
    layout: { "line-cap": "butt" },
    paint: {
      "line-color": "#ffffff",
      // About 0.4 m wide for a stop line and 0.2 m for a crossing's edge, as on the ground.
      "line-width": [
        "interpolate",
        ["exponential", 2],
        ["zoom"],
        LANE_MIN_ZOOM,
        ["case", kind("stop_line"), 0.8, 0.5],
        22,
        ["case", kind("stop_line"), 50, 25],
      ],
      "line-opacity": lanesOpacity(0.95),
    },
  });
  add({
    id: "st-markings-junction-signs",
    type: "symbol",
    source: CONTROLS,
    minzoom: LANE_MIN_ZOOM,
    filter: kind("sign"),
    layout: {
      "icon-image": ["get", "icon"],
      "icon-size": zoom([LANE_MIN_ZOOM, 0.6, 18, 1, 20, 1.6]),
      "icon-allow-overlap": true,
      "icon-ignore-placement": true,
    },
    paint: { "icon-opacity": lanesOpacity(1) },
  });
}
