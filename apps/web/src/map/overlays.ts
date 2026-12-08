import type { Map as MapLibreMap } from "maplibre-gl";
import type { ServiceLayer } from "./basemaps";
import { BlendRasterLayer } from "./blendRaster";
import { type BlendMode, IMAGERY_PREFIX, OVERLAY_OPACITY } from "./layerStack";
import { basemapLayers } from "./mapLayers";

/** Suffix of the see-through raster layer kept beside blended imagery, so the map credits its source. */
export const CREDIT_SUFFIX = "~credit";

/** How each imagery layer is drawn: its blend mode and opacity (from the layer list), by its id. */
export type OverlayLook = (id: string) => { blend: BlendMode; opacity: number };

/** Raster imagery the layer list draws: an overlay, or an imagery basemap. */
export interface ImageryItem {
  id: string;
  tiles: string[];
  tileSize: number;
  minzoom?: number;
  maxzoom: number;
  bounds?: [number, number, number, number];
  /** The credit the map shows while it is drawn (HTML). */
  attribution: string;
}

/** The blend layers on each map, to change their look without loading their tiles again. */
const blended = new WeakMap<MapLibreMap, Map<string, BlendRasterLayer>>();

/**
 * Purpose: draw the picked WMS and WMTS overlays over the basemap and under the project's layers, and take away
 * those no longer picked or offered. Their ids start `ogc-`, so a basemap switch keeps them and the layer list
 * moves them as rows of their own. Each source carries its attribution, which the map shows.
 * Inputs: the map, the overlays offered and shown, and how each looks (normal and the default opacity when absent).
 * Side effects: adds and removes the map's `ogc-` sources and layers.
 */
export function applyOverlays(
  map: MapLibreMap,
  offered: readonly ServiceLayer[],
  shown: ReadonlySet<string>,
  look: OverlayLook = () => ({ blend: "normal", opacity: OVERLAY_OPACITY }),
): void {
  const items = offered.map((l) => ({ ...l, attribution: escapeHtml(l.attribution) }));
  applyImagery(map, items, shown, look, "");
}

/**
 * Purpose: draw the imagery basemaps switched on in the basemap group (layer ids `bm-<id>`), and take away the
 * others. They are added at the bottom; the layer list puts them in the group's order (applyStack.ts).
 * Inputs: the map, the imagery basemaps offered (as items), the ids switched on, and how each looks.
 * Side effects: adds and removes the map's `bm-` sources and layers.
 */
export function applyBaseImagery(
  map: MapLibreMap,
  items: readonly ImageryItem[],
  shown: ReadonlySet<string>,
  look: OverlayLook,
): void {
  applyImagery(map, items, shown, look, IMAGERY_PREFIX);
}

/**
 * Purpose: add the shown imagery and remove what is no longer shown or offered. An item with a blend mode is
 * drawn by a custom layer (blendRaster.ts), with a see-through raster layer beside it that keeps the credit;
 * normal ones are plain raster layers (their opacity is the layer list's, applyStack.ts).
 * Inputs: as above, and the layer id prefix: `bm-` for basemaps; overlays keep their own `ogc-` ids.
 */
function applyImagery(
  map: MapLibreMap,
  offered: readonly ImageryItem[],
  shown: ReadonlySet<string>,
  look: OverlayLook,
  prefix: string,
): void {
  const style = map.getStyle();
  if (!style) return;
  const base = basemapLayers(map);
  const mine = prefix || "ogc-";
  const want = offered.filter((l) => shown.has(l.id) && !base?.has(prefix + l.id));
  const wantIds = new Set(want.map((l) => prefix + l.id));
  let custom = blended.get(map);
  if (!custom) blended.set(map, (custom = new Map()));
  /** The layer id an id of the map's (a credit layer too) draws. */
  const layerOf = (id: string) => id.replace(/~.*$/, "");
  const lookOf = (layerId: string) => look(layerId.slice(prefix.length));
  const stale = (id: string) => id.startsWith(mine) && !wantIds.has(layerOf(id)) && !base?.has(id);
  // A layer drawn the other way (blended or not) than it should be now is drawn again.
  const wrongWay = (id: string) => {
    if (!wantIds.has(id)) return false;
    return custom.has(id) !== (lookOf(id).blend !== "normal");
  };
  for (const l of style.layers ?? [])
    if ((stale(l.id) || wrongWay(layerOf(l.id))) && map.getLayer(l.id)) {
      map.removeLayer(l.id);
      custom.delete(l.id);
    }
  for (const id of Object.keys(style.sources ?? {}))
    if (stale(id) && !map.getLayer(id) && map.getSource(id)) map.removeSource(id);
  for (const l of want) {
    const id = prefix + l.id;
    const { blend, opacity } = lookOf(id);
    const drawn = custom.get(id);
    // A style switch drops custom layers (MapLibre does not carry them over): drawn again below.
    if (drawn && map.getLayer(id)) {
      drawn.set(blend, opacity);
      continue;
    }
    custom.delete(id);
    if (map.getLayer(id)) continue;
    const tiles = l.tiles.map((t) => (t.startsWith("/") ? `${window.location.origin}${t}` : t));
    if (!map.getSource(id))
      map.addSource(id, {
        type: "raster",
        tiles,
        tileSize: l.tileSize,
        ...(l.minzoom ? { minzoom: l.minzoom } : {}),
        maxzoom: l.maxzoom,
        ...(l.bounds ? { bounds: l.bounds } : {}),
        attribution: l.attribution,
      });
    const layers = map.getStyle()?.layers ?? [];
    // Overlays: under the first of the project's own layers, so drawings stay on top. Basemaps: at the bottom.
    // The layer list orders both after.
    const before = prefix
      ? layers[0]?.id
      : layers.find((x) => !base?.has(x.id) && !x.id.startsWith("ogc-") && !x.id.startsWith(IMAGERY_PREFIX))
          ?.id;
    if (blend === "normal") {
      map.addLayer({ id, type: "raster", source: id, paint: { "raster-opacity": 1 } }, before);
      continue;
    }
    // Blended: the credit layer loads the source (so the map credits it) but draws nothing.
    if (!map.getLayer(id + CREDIT_SUFFIX))
      map.addLayer(
        { id: id + CREDIT_SUFFIX, type: "raster", source: id, paint: { "raster-opacity": 0 } },
        before,
      );
    const layer = new BlendRasterLayer(
      id,
      { tiles, tileSize: l.tileSize, minzoom: l.minzoom ?? 0, maxzoom: l.maxzoom },
      blend,
      opacity,
    );
    map.addLayer(layer, before);
    custom.set(id, layer);
  }
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

const STORAGE_KEY = "mobsimlab.overlays";

/** Purpose: the overlays last shown in this browser (a per-viewer convenience). */
export function rememberedOverlays(): Set<string> {
  try {
    const v = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "[]") as unknown;
    return new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
  } catch {
    return new Set();
  }
}

/** Purpose: remember the overlays shown in this browser. */
export function rememberOverlays(ids: ReadonlySet<string>): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify([...ids]));
  } catch {
    // Storage blocked: the choice lasts until the page is closed.
  }
}
