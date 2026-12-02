import type { Map as MapLibreMap, StyleSpecification } from "maplibre-gl";
import { type Basemap, basemapStyle } from "./basemaps";

/**
 * The project's layers in the layer control, by the id prefix their tools give them, or by their exact ids
 * (the error and warning marks of the tools, which the control hides on their own). Ids that match no group
 * (the basemap's own) are never hidden by the control.
 */
export const OVERLAY_GROUPS = [
  { id: "projectArea", prefixes: ["pa-"] },
  { id: "streetLines", prefixes: ["sl-"] },
  { id: "railways", prefixes: ["rd-"] },
  { id: "cableFerry", prefixes: ["spans-", "water-"] },
  { id: "streetSetups", prefixes: ["ss-"] },
  { id: "noise", prefixes: ["noise-"] },
  { id: "journey", prefixes: ["jp-"] },
  { id: "agents", prefixes: ["ag-"] },
  // The railway's error rings, a street line's legs it could not route and its stretches along closed streets.
  { id: "errors", prefixes: [], ids: ["rd-issues-error", "sl-legs-error", "sl-closed"] },
  // The railway's warning rings and the amber band under a street line's legs with a warning.
  { id: "warnings", prefixes: [], ids: ["rd-issues-warn", "sl-legs-warn"] },
] as const satisfies readonly { id: string; prefixes: readonly string[]; ids?: readonly string[] }[];
export type OverlayGroup = (typeof OVERLAY_GROUPS)[number]["id"];

/**
 * Purpose: the overlay groups a layer id belongs to: its tool's (by prefix), then errors or warnings for the
 * marks listed by id. Empty for basemap layers.
 */
export function groupsOf(layerId: string): OverlayGroup[] {
  const tool = OVERLAY_GROUPS.find((g) =>
    (g.prefixes as readonly string[]).some((p) => layerId.startsWith(p)),
  )?.id;
  const marks = OVERLAY_GROUPS.filter(
    (g) => "ids" in g && (g.ids as readonly string[]).includes(layerId),
  ).map((g) => g.id);
  return tool ? [tool, ...marks] : marks;
}

/** Purpose: the overlay group a layer id belongs to (its marks group for errors and warnings), or null. */
export function groupOf(layerId: string): OverlayGroup | null {
  const all = groupsOf(layerId);
  return all[all.length - 1] ?? null;
}

/** Purpose: the overlay groups that have at least one layer on the map now, in control order. */
export function groupsOnMap(map: MapLibreMap): OverlayGroup[] {
  const present = new Set((map.getStyle()?.layers ?? []).flatMap((l) => groupsOf(l.id)));
  return OVERLAY_GROUPS.map((g) => g.id).filter((g) => present.has(g));
}

/** The basemap's own sources and layers, so a switch keeps everything else (the project's drawings). */
const baseOf = new WeakMap<MapLibreMap, { sources: Set<string>; layers: Set<string> }>();

/** Purpose: note what belongs to the basemap once its style has loaded. Call on the map's first `load`. */
export function markBasemap(map: MapLibreMap): void {
  const s = map.getStyle();
  baseOf.set(map, {
    sources: new Set(Object.keys(s?.sources ?? {})),
    layers: new Set((s?.layers ?? []).map((l) => l.id)),
  });
}

/** Purpose: the ids of the basemap's own layers (not those tools added); undefined before `markBasemap`. */
export function basemapLayers(map: MapLibreMap): ReadonlySet<string> | undefined {
  return baseOf.get(map)?.layers;
}

/**
 * Purpose: draw another basemap under the project's layers.
 * Inputs: the map (style loaded, `markBasemap` called), the basemap, and a callback once it has loaded.
 * Side effects: replaces the basemap's sources and layers; the project's sources, layers and images (those
 * named like its layers) stay.
 */
export function switchBasemap(map: MapLibreMap, basemap: Basemap, onLoaded?: () => void): void {
  const base = baseOf.get(map) ?? { sources: new Set<string>(), layers: new Set<string>() };
  // A style still loading (another switch a moment ago) has no images to list yet; MapLibre throws then.
  let listed: string[];
  try {
    listed = typeof map.listImages === "function" ? map.listImages() : [];
  } catch {
    listed = [];
  }
  const images = listed
    .filter((id) => groupOf(id) !== null)
    .map((id) => [id, map.getImage(id)] as const)
    .filter(([, img]) => !!img);
  map.setStyle(basemap.styleUrl, {
    diff: false,
    transformStyle: (prev, next) => {
      const style: StyleSpecification = basemapStyle(basemap, next);
      const ownSources = Object.fromEntries(
        Object.entries(prev?.sources ?? {}).filter(([id]) => !base.sources.has(id) && !(id in style.sources)),
      );
      const ownLayers = (prev?.layers ?? []).filter((l) => !base.layers.has(l.id));
      baseOf.set(map, {
        sources: new Set(Object.keys(style.sources)),
        layers: new Set(style.layers.map((l) => l.id)),
      });
      return {
        ...style,
        sources: { ...style.sources, ...ownSources },
        layers: [...style.layers, ...ownLayers],
      };
    },
  });
  map.once("style.load", () => {
    for (const [id, img] of images)
      if (!map.hasImage(id)) map.addImage(id, img!.data, { pixelRatio: img!.pixelRatio, sdf: img!.sdf });
    onLoaded?.();
  });
}
