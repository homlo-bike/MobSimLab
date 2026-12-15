import type { Map as MapLibreMap } from "maplibre-gl";
import { groupsOnMap, OVERLAY_GROUPS, type OverlayGroup } from "./mapLayers";

/**
 * The map's layer list (Map layers panel): every layer the map can show, one row each, in the order they are
 * drawn (top of the list on top of the map), with a switch, an opacity and, for imagery, a blend mode. A row is
 * `kind:name`:
 * - `element:*` a kind of thing the project holds (tracks, stops…), shown on every map tab when switched on;
 *   off hides it everywhere, also in the tool that edits it (except the handles of the line being edited);
 * - `tool:*` the layers of the tool or result open now (railway tool, noise map…);
 * - `mark:*` the tools' error and warning marks (a switch only: they stay with their tool's layers);
 * - `helper:*` the helper layers (buildings near infrastructure, streets used by lines);
 * - `street:*` the street layout every map tab draws (features/street-layout, ids `st-`): street lines, lanes,
 *   junctions, road markings, bridges and tunnels, each shown or hidden on its own;
 * - `project:<id>` another project shown as a read-only layer (workspace/OtherProjectLayers, ids `xp-<id>~…`);
 * - `overlay:<id>` an Admin's WMS, WMTS or XYZ imagery drawn over the basemap.
 * The basemap is a group of rows of its own, always drawn under the rows above, and sorted on its own:
 * - `base:map` the OpenFreeMap map (its style picked in the row), `base:labels` its place and street names and
 *   borders, and `base:<id>` each aerial or other imagery basemap. Any number can be on at once.
 */

/** How imagery is mixed with what is drawn under it; only modes the GPU can do directly are offered. */
export const BLEND_MODES = ["normal", "multiply", "screen", "darken", "lighten", "add"] as const;
export type BlendMode = (typeof BLEND_MODES)[number];

/** One project's layer list as the person left it (account preference `mapLayers`, per project). */
export interface LayerStack {
  /** Row ids, top first; rows not listed take their default place. */
  order?: string[];
  /** Switches changed from their default. */
  visible?: Record<string, boolean>;
  /** Opacity changed from its default (1, imagery 0.85), 0 to 1. */
  opacity?: Record<string, number>;
  /** Blend modes of imagery rows changed from normal. */
  blend?: Record<string, BlendMode>;
  /** The day daily imagery shows (YYYY-MM-DD), by row; the newest day when not set. */
  day?: Record<string, string>;
}

/** The basemap group's rows of the OpenFreeMap map: the map itself and its names and borders. */
export const BASE_MAP = "base:map";
export const BASE_LABELS = "base:labels";
/** Layer id prefix of imagery basemaps drawn as rows (`bm-<basemap id>`). */
export const IMAGERY_PREFIX = "bm-";

/** Purpose: whether a row is an imagery basemap (added and taken away by its switch, like an overlay). */
export function isImageryRow(row: string): boolean {
  return row.startsWith("base:") && row !== BASE_MAP && row !== BASE_LABELS;
}

/**
 * Purpose: the basemap group's default order, top first: names over imagery over the map, so an aerial switched
 * on shows over the map with the names still on top.
 */
export function baseDefaults(imageryIds: readonly string[]): string[] {
  return [BASE_LABELS, ...imageryIds.map((id) => `base:${id}`), BASE_MAP];
}

/** The kinds of thing a project holds, each a row of its own. */
export const ELEMENTS = [
  // Comments placed on the map, on top of what they are about.
  "comments",
  "stops",
  "stations",
  "serviceLines",
  "tracks",
  "depots",
  "vehicles",
  "streetSetups",
  "regions",
] as const;
export type Element = (typeof ELEMENTS)[number];

/** The street layout's rows, top first: bridges over the streets, tunnels under them. */
export const STREET_ROWS = ["bridges", "markings", "lanes", "junctions", "streets", "tunnels"] as const;
export type StreetRow = (typeof STREET_ROWS)[number];

/**
 * Purpose: the street layout row that owns a layer (moves and fades it): a bridge's or tunnel's layers are its
 * structure's, so a bridge stays over the streets it crosses; the others by what they draw. Null for other layers.
 */
function streetOwnerOf(layerId: string): StreetRow | null {
  if (!layerId.startsWith("st-")) return null;
  if (layerId.includes("bridge")) return "bridges";
  if (layerId.includes("tunnel")) return "tunnels";
  if (layerId.startsWith("st-markings")) return "markings";
  if (layerId.startsWith("st-lanes")) return "lanes";
  if (layerId.startsWith("st-junctions")) return "junctions";
  return "streets";
}

/** Purpose: the street layout rows that also hide a bridge's or tunnel's layer: what it draws (lines, lanes…). */
function streetKindOf(layerId: string): StreetRow | null {
  if (!layerId.startsWith("st-")) return null;
  if (layerId.startsWith("st-markings")) return "markings";
  if (layerId.startsWith("st-lanes")) return "lanes";
  if (layerId.startsWith("st-junctions")) return "junctions";
  // The bridge outline under the lanes goes with the lanes; the lines from zoom 13 are the streets.
  if (layerId === "st-bridge-outline") return "lanes";
  return "streets";
}

/** Helper layers worked out from the project's network. */
export const HELPERS = ["buildings", "streets"] as const;
export type Helper = (typeof HELPERS)[number];

/** The tools' groups that are rows (errors and warnings are marks, not rows of their own). */
export const TOOL_ROWS = OVERLAY_GROUPS.map((g) => g.id).filter(
  (g): g is Exclude<OverlayGroup, "errors" | "warnings"> => g !== "errors" && g !== "warnings",
);
export const MARKS = ["errors", "warnings"] as const;

/**
 * The backdrop layers of each element, which the row owns: they move and fade with it. The network backdrop
 * (workspace/OtherModesLayer, ids `om-`), the elements it does not draw (workspace/PinnedLayers, ids `pin-`) and the
 * comments placed on the map (features/comments/MapComments, ids `cm-`).
 */
export const ELEMENT_LAYERS: Record<Element, readonly string[]> = {
  stops: ["om-stop-shapes", "om-stop-shape-edges", "om-stops", "om-kit-stops"],
  stations: ["om-rail-platforms", "pin-stations"],
  serviceLines: ["om-lines", "pin-service-lines"],
  tracks: ["om-rail-tracks", "om-rails"],
  depots: ["om-depot-fill", "om-depot-line"],
  vehicles: ["fv-links", "fv-homes", "fv-homes-label"],
  streetSetups: ["pin-street-setups"],
  regions: ["pin-regions-fill", "pin-regions-line"],
  // Map pins and comments on streets (features/comments/MapComments).
  comments: ["cm-places", "cm-places-count"],
};

/** The tools' own layers of each element, hidden with it (they move with their tool's row). */
const ELEMENT_TOOL_LAYERS: Record<Element, RegExp | null> = {
  stops: /^(rd-line-stops-.+|sl-stop-names|sl-stop-name-selected)$/,
  stations: /^rd-(z\d-(platforms|platform-edges)|station-.+)$/,
  serviceLines: /^(rd-line-paths|sl-legs|sl-legs-casing|sl-legs-arrows|sl-others)$/,
  tracks:
    /^rd-(z\d-(track-line|sleepers|rails|structures|third-rail|edges|wires|masts|cantilevers|crossing-deck)|corridors|tram-lanes)$/,
  depots: /^sl-depot$/,
  vehicles: null,
  // The GIS street tool's own layers (ids `ss-`) follow only their tool's row: Street setups is off by default
  // and listed only once the project has a setup, so tying them to it left nothing to tap in GIS → Streets.
  streetSetups: null,
  regions: null,
  comments: null,
};

/** Layer id prefix of each helper layer (workspace/HelperLayers). */
export const HELPER_PREFIX: Record<Helper, string> = { buildings: "hl-buildings", streets: "hl-streets" };

/** Elements and helpers shown until switched: the network is; regions, street setups and helpers are not. */
const OFF_BY_DEFAULT = new Set([
  "element:regions",
  "element:streetSetups",
  "helper:buildings",
  "helper:streets",
]);

/**
 * Default order, top first: the open tool and its results over the drawn network, the network over the helper
 * layers, the helper layers over imagery. Overlays come last, in the order they are offered.
 */
export const DEFAULT_ORDER: readonly string[] = [
  "tool:agents",
  "tool:journey",
  "tool:noise",
  "tool:streetLines",
  "tool:railways",
  "tool:cableFerry",
  "tool:streetSetups",
  "tool:projectArea",
  ...ELEMENTS.map((e) => `element:${e}`),
  ...STREET_ROWS.map((r) => `street:${r}`),
  "helper:streets",
  "helper:buildings",
];

/** Purpose: whether a row is switched on: as the person left it, else its default. */
export function isOn(stack: LayerStack, row: string): boolean {
  return stack.visible?.[row] ?? !offByDefault(row);
}

/** Purpose: whether a row starts switched off (imagery basemaps do: the map is the one drawn at first). */
function offByDefault(row: string): boolean {
  return OFF_BY_DEFAULT.has(row) || isImageryRow(row);
}

/** How much of the basemap shows through imagery until its opacity is changed. */
export const OVERLAY_OPACITY = 0.85;

/** Purpose: a row's opacity until it is changed: imagery lets some of the basemap through, the rest none. */
export function defaultOpacity(row: string): number {
  return row.startsWith("overlay:") ? OVERLAY_OPACITY : 1;
}

/** Purpose: a row's opacity, 0 to 1. */
export function opacityOf(stack: LayerStack, row: string): number {
  const o = stack.opacity?.[row];
  return typeof o === "number" && o >= 0 && o <= 1 ? o : defaultOpacity(row);
}

/** Purpose: a row's blend mode (normal unless imagery is set otherwise). */
export function blendOf(stack: LayerStack, row: string): BlendMode {
  const b = stack.blend?.[row];
  return b && (BLEND_MODES as readonly string[]).includes(b) ? b : "normal";
}

/**
 * Purpose: the order of the rows shown now, top first: the person's order for the rows in it, and each other row
 * in its default place (just under the nearest row above it in the default order, else at the top).
 * Inputs: the rows shown now (in default order for those the person never moved), the person's order, and the
 * default order (the layer group's unless given).
 */
export function orderRows(
  present: readonly string[],
  stored: readonly string[] = [],
  defaultOrder: readonly string[] = DEFAULT_ORDER,
): string[] {
  const here = new Set(present);
  const out = stored.filter((r, i) => here.has(r) && stored.indexOf(r) === i);
  const placed = new Set(out);
  const defaults = [...defaultOrder, ...present.filter((r) => !defaultOrder.includes(r))];
  for (const r of defaults.filter((x) => here.has(x))) {
    if (placed.has(r)) continue;
    const at = defaults.indexOf(r);
    // The nearest row above it in the default order that is already placed.
    let after = -1;
    for (let i = at - 1; i >= 0 && after < 0; i--) after = out.indexOf(defaults[i]!);
    out.splice(after + 1, 0, r);
    placed.add(r);
  }
  return out;
}

/** Purpose: the row that owns a map layer (moves and fades it), or null for the basemap's and others' layers. */
export function ownerOf(layerId: string): string | null {
  for (const e of ELEMENTS) if (ELEMENT_LAYERS[e].includes(layerId)) return `element:${e}`;
  for (const h of HELPERS) if (layerId.startsWith(HELPER_PREFIX[h])) return `helper:${h}`;
  const street = streetOwnerOf(layerId);
  if (street) return `street:${street}`;
  if (layerId.startsWith(IMAGERY_PREFIX))
    return `base:${layerId.slice(IMAGERY_PREFIX.length).replace(/[~@].*$/, "")}`;
  // Another project's layers (`xp-<project id>~<part>`).
  if (layerId.startsWith("xp-")) return `project:${layerId.slice(3).replace(/~.*$/, "")}`;
  // A blended overlay's credit layer (`~credit`) is its overlay's.
  if (layerId.startsWith("ogc-")) return `overlay:${layerId.replace(/~.*$/, "")}`;
  const g = OVERLAY_GROUPS.find((x) => (x.prefixes as readonly string[]).some((p) => layerId.startsWith(p)));
  return g ? `tool:${g.id}` : null;
}

/** Purpose: every row whose switch shows or hides a map layer: its owner, its element and its mark. */
export function switchesOf(layerId: string): string[] {
  const out: string[] = [];
  const owner = ownerOf(layerId);
  if (owner) out.push(owner);
  for (const e of ELEMENTS) {
    const re = ELEMENT_TOOL_LAYERS[e];
    if (re?.test(layerId) && !out.includes(`element:${e}`)) out.push(`element:${e}`);
  }
  const kind = streetKindOf(layerId);
  if (kind && !out.includes(`street:${kind}`)) out.push(`street:${kind}`);
  for (const g of OVERLAY_GROUPS)
    if ("ids" in g && (g.ids as readonly string[]).includes(layerId)) out.push(`mark:${g.id}`);
  return out;
}

/** Purpose: the stack with one row's switch, opacity or blend changed (defaults are not stored). */
export function withRow(
  stack: LayerStack,
  row: string,
  change: { on?: boolean; opacity?: number; blend?: BlendMode; day?: string | null },
): LayerStack {
  const next: LayerStack = { ...stack };
  if (change.on !== undefined) {
    const v = { ...(stack.visible ?? {}) };
    if (change.on === !offByDefault(row)) delete v[row];
    else v[row] = change.on;
    next.visible = v;
    if (!Object.keys(v).length) delete next.visible;
  }
  if (change.opacity !== undefined) {
    const o = { ...(stack.opacity ?? {}) };
    const val = Math.round(Math.min(1, Math.max(0, change.opacity)) * 100) / 100;
    if (val === defaultOpacity(row)) delete o[row];
    else o[row] = val;
    next.opacity = o;
    if (!Object.keys(o).length) delete next.opacity;
  }
  if (change.blend !== undefined) {
    const b = { ...(stack.blend ?? {}) };
    if (change.blend === "normal") delete b[row];
    else b[row] = change.blend;
    next.blend = b;
    if (!Object.keys(b).length) delete next.blend;
  }
  if (change.day !== undefined) {
    const d = { ...(stack.day ?? {}) };
    if (change.day === null) delete d[row];
    else d[row] = change.day;
    next.day = d;
    if (!Object.keys(d).length) delete next.day;
  }
  return next;
}

/** Purpose: whether a stored value is a layer list (not the project layers kept shown before it). */
export function asLayerStack(v: unknown): LayerStack {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as LayerStack) : {};
}

const STORAGE_KEY = "mobsimlab.layerStack";

/** Purpose: the layer list outside a project (kept in this browser). */
export function rememberedStack(): LayerStack {
  try {
    return asLayerStack(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}"));
  } catch {
    return {};
  }
}

/** Purpose: keep the layer list outside a project in this browser. */
export function rememberStack(stack: LayerStack): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(stack));
  } catch {
    // Storage blocked: the list lasts until the page is closed.
  }
}

/**
 * Purpose: the default order with the other projects' rows (`project:<id>`) just under the project's own
 * elements, so another project's network is drawn under this one's until the person moves it.
 */
export function defaultOrderWith(projectIds: readonly string[]): readonly string[] {
  if (!projectIds.length) return DEFAULT_ORDER;
  const at = DEFAULT_ORDER.indexOf(`element:${ELEMENTS[ELEMENTS.length - 1]}`) + 1;
  return [
    ...DEFAULT_ORDER.slice(0, at),
    ...projectIds.map((id) => `project:${id}`),
    ...DEFAULT_ORDER.slice(at),
  ];
}

/**
 * Purpose: the rows of the layer list for what is on the map now, top first: the open tools' groups, the project's
 * elements, the other projects shown as layers and helper layers (in a project), and the overlays offered; plus
 * the error and warning marks drawn, and the basemap group's rows (the map, its names, and the imagery basemaps
 * offered).
 */
export function layerRows(
  map: MapLibreMap | null,
  elements: readonly Element[],
  helpers: boolean,
  overlayIds: readonly string[],
  stack: LayerStack,
  imageryIds: readonly string[] = [],
  projectIds: readonly string[] = [],
): { rows: string[]; marks: (typeof MARKS)[number][]; base: string[] } {
  const groups = map ? groupsOnMap(map) : [];
  const present = [
    ...groups.filter((g) => g !== "errors" && g !== "warnings").map((g) => `tool:${g}`),
    ...elements.map((e) => `element:${e}`),
    ...projectIds.map((id) => `project:${id}`),
    // The street layout is drawn on every map tab of a project.
    ...(helpers ? STREET_ROWS.map((r) => `street:${r}`) : []),
    ...(helpers ? HELPERS.map((h) => `helper:${h}`) : []),
    ...overlayIds.map((id) => `overlay:${id}`),
  ];
  return {
    rows: orderRows(present, stack.order, defaultOrderWith(projectIds)),
    marks: MARKS.filter((m) => groups.includes(m)),
    base: orderRows(baseDefaults(imageryIds), stack.order, baseDefaults(imageryIds)),
  };
}
