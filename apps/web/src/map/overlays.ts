import type { Map as MapLibreMap } from "maplibre-gl";
import type { ServiceLayer } from "./basemaps";
import { BlendRasterLayer } from "./blendRaster";
import { type BlendMode, OVERLAY_OPACITY } from "./layerStack";
import { basemapLayers } from "./mapLayers";

/** Suffix of the see-through raster layer kept beside a blended overlay, so the map credits its source. */
export const CREDIT_SUFFIX = "~credit";

/** The overlay an `ogc-` layer id draws (its credit layer's too). */
const overlayOf = (layerId: string) => layerId.replace(/~.*$/, "");

/** How each overlay is drawn: its blend mode and opacity (from the layer list). */
export type OverlayLook = (id: string) => { blend: BlendMode; opacity: number };

/** The blend layers on each map, to change their look without loading their tiles again. */
const blended = new WeakMap<MapLibreMap, Map<string, BlendRasterLayer>>();

/**
 * Purpose: draw the picked WMS and WMTS overlays over the basemap and under the project's layers, and take away
 * those no longer picked or offered. Their ids start `ogc-`, so a basemap switch keeps them and the layer list
 * moves them as rows of their own. Each source carries its attribution, which the map shows. An overlay with a
 * blend mode is drawn by a custom layer (blendRaster.ts), with a see-through raster layer beside it that keeps
 * the credit; normal ones are plain raster layers (their opacity is the layer list's, applyStack.ts).
 * Inputs: the map, the overlays offered and shown, and how each looks (normal and the default opacity when absent).
 * Side effects: adds and removes the map's `ogc-` sources and layers.
 */
export function applyOverlays(
  map: MapLibreMap,
  offered: readonly ServiceLayer[],
  shown: ReadonlySet<string>,
  look: OverlayLook = () => ({ blend: "normal", opacity: OVERLAY_OPACITY }),
): void {
  const style = map.getStyle();
  if (!style) return;
  const base = basemapLayers(map);
  const want = offered.filter((l) => shown.has(l.id) && !base?.has(l.id));
  const wantIds = new Set(want.map((l) => l.id));
  let custom = blended.get(map);
  if (!custom) blended.set(map, (custom = new Map()));
  // An Admin's layer drawn as the basemap has an `ogc-` id too: it is the basemap's, not an overlay.
  const stale = (id: string) => id.startsWith("ogc-") && !wantIds.has(overlayOf(id)) && !base?.has(id);
  // A layer drawn the other way (blended or not) than it should be now is drawn again.
  const wrongWay = (id: string) => {
    if (!wantIds.has(id)) return false;
    const isBlend = custom.has(id);
    return isBlend !== (look(id).blend !== "normal");
  };
  for (const l of style.layers ?? [])
    if ((stale(l.id) || wrongWay(overlayOf(l.id))) && map.getLayer(l.id)) {
      map.removeLayer(l.id);
      custom.delete(l.id);
    }
  for (const id of Object.keys(style.sources ?? {}))
    if (stale(id) && !map.getLayer(id) && map.getSource(id)) map.removeSource(id);
  for (const l of want) {
    const { blend, opacity } = look(l.id);
    const drawn = custom.get(l.id);
    if (drawn) {
      drawn.set(blend, opacity);
      continue;
    }
    if (map.getLayer(l.id)) continue;
    if (!map.getSource(l.id))
      map.addSource(l.id, {
        type: "raster",
        tiles: l.tiles.map((t) => (t.startsWith("/") ? `${window.location.origin}${t}` : t)),
        tileSize: l.tileSize,
        minzoom: l.minzoom,
        maxzoom: l.maxzoom,
        ...(l.bounds ? { bounds: l.bounds } : {}),
        attribution: escapeHtml(l.attribution),
      });
    // Under the first of the project's own layers, so drawings stay on top (the layer list orders them after).
    const before = (map.getStyle()?.layers ?? []).find(
      (x) => !base?.has(x.id) && !x.id.startsWith("ogc-"),
    )?.id;
    if (blend === "normal") {
      map.addLayer({ id: l.id, type: "raster", source: l.id, paint: { "raster-opacity": 1 } }, before);
      continue;
    }
    // Blended: the credit layer loads the source (so the map credits it) but draws nothing.
    if (!map.getLayer(l.id + CREDIT_SUFFIX))
      map.addLayer(
        { id: l.id + CREDIT_SUFFIX, type: "raster", source: l.id, paint: { "raster-opacity": 0 } },
        before,
      );
    const layer = new BlendRasterLayer(l.id, l, blend, opacity);
    map.addLayer(layer, before);
    custom.set(l.id, layer);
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
