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
 * - `overlay:<id>` an Admin's WMS, WMTS or XYZ imagery drawn over the basemap.
 * The basemap is not a row: it is always at the bottom and picked on its own.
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
}

/** The kinds of thing a project holds, each a row of its own. */
export const ELEMENTS = [
  "stops",
  "stations",
  "serviceLines",
  "tracks",
  "depots",
  "streetSetups",
  "regions",
] as const;
export type Element = (typeof ELEMENTS)[number];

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
 * (workspace/OtherModesLayer, ids `om-`) and the elements it does not draw (workspace/PinnedLayers, ids `pin-`).
 */
export const ELEMENT_LAYERS: Record<Element, readonly string[]> = {
  stops: ["om-stops", "om-kit-stops"],
  stations: ["om-rail-platforms", "pin-stations"],
  serviceLines: ["om-lines", "pin-service-lines"],
  tracks: ["om-rail-tracks", "om-rails"],
  depots: ["om-depot-fill", "om-depot-line"],
  streetSetups: ["pin-street-setups"],
  regions: ["pin-regions-fill", "pin-regions-line"],
};

/** The tools' own layers of each element, hidden with it (they move with their tool's row). */
const ELEMENT_TOOL_LAYERS: Record<Element, RegExp | null> = {
  stops: /^(rd-line-stops-.+|sl-stop-names|sl-stop-name-selected)$/,
  stations: /^rd-(z\d-(platforms|platform-edges)|station-.+)$/,
  serviceLines: /^(rd-line-paths|sl-legs|sl-legs-casing|sl-legs-arrows|sl-others)$/,
  tracks:
    /^rd-(z\d-(track-line|sleepers|rails|structures|third-rail|edges|wires|masts|cantilevers|crossing-deck)|corridors|tram-lanes)$/,
  depots: /^sl-depot$/,
  streetSetups: /^ss-/,
  regions: null,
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
  "helper:streets",
  "helper:buildings",
];

/** Purpose: whether a row is switched on: as the person left it, else its default. */
export function isOn(stack: LayerStack, row: string): boolean {
  return stack.visible?.[row] ?? !OFF_BY_DEFAULT.has(row);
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
 * Inputs: the rows shown now (in default order for those the person never moved), and the person's order.
 */
export function orderRows(present: readonly string[], stored: readonly string[] = []): string[] {
  const here = new Set(present);
  const out = stored.filter((r, i) => here.has(r) && stored.indexOf(r) === i);
  const placed = new Set(out);
  const defaults = [...DEFAULT_ORDER, ...present.filter((r) => !DEFAULT_ORDER.includes(r))];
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
  for (const g of OVERLAY_GROUPS)
    if ("ids" in g && (g.ids as readonly string[]).includes(layerId)) out.push(`mark:${g.id}`);
  return out;
}

/** Purpose: the stack with one row's switch, opacity or blend changed (defaults are not stored). */
export function withRow(
  stack: LayerStack,
  row: string,
  change: { on?: boolean; opacity?: number; blend?: BlendMode },
): LayerStack {
  const next: LayerStack = { ...stack };
  if (change.on !== undefined) {
    const v = { ...(stack.visible ?? {}) };
    if (change.on === !OFF_BY_DEFAULT.has(row)) delete v[row];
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
 * Purpose: the rows of the layer list for what is on the map now, top first: the open tools' groups, the project's
 * elements and helper layers (in a project), and the overlays offered; plus the error and warning marks drawn.
 */
export function layerRows(
  map: MapLibreMap | null,
  elements: readonly Element[],
  helpers: boolean,
  overlayIds: readonly string[],
  stack: LayerStack,
): { rows: string[]; marks: (typeof MARKS)[number][] } {
  const groups = map ? groupsOnMap(map) : [];
  const present = [
    ...groups.filter((g) => g !== "errors" && g !== "warnings").map((g) => `tool:${g}`),
    ...elements.map((e) => `element:${e}`),
    ...(helpers ? HELPERS.map((h) => `helper:${h}`) : []),
    ...overlayIds.map((id) => `overlay:${id}`),
  ];
  return {
    rows: orderRows(present, stack.order),
    marks: MARKS.filter((m) => groups.includes(m)),
  };
}
