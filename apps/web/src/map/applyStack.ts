import type { Map as MapLibreMap } from "maplibre-gl";
import { isStationNames, keptOverImagery } from "./basemaps";
import {
  BASE_LABELS,
  BASE_MAP,
  isImageryRow,
  isOn,
  type LayerStack,
  opacityOf,
  ownerOf,
  switchesOf,
} from "./layerStack";
import { basemapLayers } from "./mapLayers";

/** The paint properties that make each layer type see-through. */
const OPACITY_PROPS: Record<string, readonly string[]> = {
  fill: ["fill-opacity"],
  line: ["line-opacity"],
  circle: ["circle-opacity", "circle-stroke-opacity"],
  symbol: ["icon-opacity", "text-opacity"],
  raster: ["raster-opacity"],
  "fill-extrusion": ["fill-extrusion-opacity"],
  heatmap: ["heatmap-opacity"],
  background: ["background-opacity"],
};

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

type Layer = { id: string; type: string; "source-layer"?: string };

/**
 * Purpose: the map's layers bottom first, with the custom ones (blended imagery), which `getStyle` leaves out.
 */
function layersOf(map: MapLibreMap): Layer[] {
  const specs = (map.getStyle()?.layers ?? []) as Layer[];
  if (typeof map.getLayersOrder !== "function") return specs;
  const byId = new Map(specs.map((l) => [l.id, l]));
  return map.getLayersOrder().map((id) => byId.get(id) ?? { id, type: "custom" });
}

/**
 * Purpose: an opacity value times `f`: a number, or the outputs of a zoom curve (`interpolate`, `step`), or
 * another expression multiplied. Null when it cannot be scaled (a zoom expression nested elsewhere).
 */
export function scaleOpacity(v: unknown, f: number): unknown {
  if (v === undefined || v === null) return f;
  if (typeof v === "number") return Math.round(v * f * 1000) / 1000;
  if (!Array.isArray(v)) return null;
  const op = v[0];
  if (op === "interpolate" || op === "interpolate-hcl" || op === "interpolate-lab") {
    const out = [...v];
    for (let i = 4; i < out.length; i += 2) {
      const s = scaleOpacity(out[i], f);
      if (s === null) return null;
      out[i] = s;
    }
    return out;
  }
  if (op === "step") {
    const out = [...v];
    for (const i of [2, ...out.map((_, k) => k).filter((k) => k >= 4 && k % 2 === 0)]) {
      const s = scaleOpacity(out[i], f);
      if (s === null) return null;
      out[i] = s;
    }
    return out;
  }
  // A zoom expression must stay at the top: it cannot be multiplied.
  if (JSON.stringify(v).includes('["zoom"]')) return null;
  return ["*", f, v];
}

/** Per map: the visibility a tool gave each layer the list hid, so switching it on gives that back. */
const hiddenBy = new WeakMap<MapLibreMap, Map<string, "visible" | "none">>();
/** Per map and layer: each opacity property as the tool drew it, and as the list last set it. */
const fadedBy = new WeakMap<MapLibreMap, Map<string, Map<string, { orig: unknown; set: unknown }>>>();

/**
 * Purpose: draw the map as the layer list says: each row's layers in the list's order (top of the list on top),
 * hidden when any of their switches is off, and faded by their row's opacity; the basemap group's rows at the
 * bottom, in the group's order. Call it again whenever layers are added (tools add theirs as they open); it
 * changes nothing when the map already matches.
 * Inputs: the map, the person's list, the layer rows shown now and the basemap group's rows, each top first.
 * Side effects: moves the map's layers, and changes their visibility and opacity paint properties.
 */
export function applyStack(
  map: MapLibreMap,
  stack: LayerStack,
  rows: readonly string[],
  baseRows: readonly string[] = [],
): void {
  const layers = layersOf(map);
  const base = basemapLayers(map);
  let hidden = hiddenBy.get(map);
  if (!hidden) hiddenBy.set(map, (hidden = new Map()));
  let faded = fadedBy.get(map);
  if (!faded) fadedBy.set(map, (faded = new Map()));
  const ids = new Set<string>();

  /** The row of the basemap group a layer is drawn by, or null. */
  const baseRowOf = (l: Layer): string | null => {
    if (base?.has(l.id)) return keptOverImagery(l as never) ? BASE_LABELS : BASE_MAP;
    const o = ownerOf(l.id);
    return o && isImageryRow(o) ? o : null;
  };
  for (const l of layers) {
    ids.add(l.id);
    // Switches: overlays and imagery basemaps are added or taken away by their own switch (overlays.ts), so
    // they are never hidden here; the map and its names are.
    const switches = base?.has(l.id) ? [baseRowOf(l)!] : switchesOf(l.id);
    const off = switches.some((r) => !r.startsWith("overlay:") && !isImageryRow(r) && !isOn(stack, r));
    const now = () =>
      (map.getLayoutProperty(l.id, "visibility") as "visible" | "none" | undefined) ?? "visible";
    if (off) {
      const was = now();
      if (!hidden.has(l.id)) hidden.set(l.id, was);
      if (was !== "none") map.setLayoutProperty(l.id, "visibility", "none");
    } else if (hidden.has(l.id)) {
      const before = hidden.get(l.id)!;
      hidden.delete(l.id);
      if (now() !== before) map.setLayoutProperty(l.id, "visibility", before);
    }
    // Opacity of the row that owns the layer.
    const owner = base?.has(l.id) ? baseRowOf(l) : ownerOf(l.id);
    const f = owner ? opacityOf(stack, owner) : 1;
    const props = OPACITY_PROPS[l.type] ?? [];
    const mem = faded.get(l.id);
    if ((f === 1 && !mem) || !props.length || typeof map.getPaintProperty !== "function") continue;
    const rec = mem ?? new Map<string, { orig: unknown; set: unknown }>();
    faded.set(l.id, rec);
    for (const p of props) {
      const cur = map.getPaintProperty(l.id, p as never);
      let r = rec.get(p);
      // A tool changed the value since (or the layer is new): that is what it draws now.
      if (!r || !same(cur, r.set)) rec.set(p, (r = { orig: cur, set: cur }));
      const target = f === 1 ? r.orig : scaleOpacity(r.orig, f);
      if (target === null) continue;
      if (!same(cur, target)) map.setPaintProperty(l.id, p as never, (target ?? undefined) as never);
      r.set = target === undefined ? cur : target;
    }
  }
  for (const id of [...hidden.keys()]) if (!ids.has(id)) hidden.delete(id);
  for (const id of [...faded.keys()]) if (!ids.has(id)) faded.delete(id);

  if (typeof map.moveLayer !== "function") return;
  // The basemap group first: its layers at the bottom of the map, its bottom row first.
  if (baseRows.length) {
    const brank = new Map(baseRows.map((r, i) => [r, baseRows.length - i]));
    // The basemap's station names are not kept at the bottom: they go over the project's layers (liftStationNames).
    const inBase = layers
      .map((l, i) => ({ id: l.id, r: isStationNames(l.id) ? 0 : (brank.get(baseRowOf(l) ?? "") ?? 0), i }))
      .filter((x) => x.r > 0);
    const want = [...inBase].sort((a, b) => a.r - b.r || a.i - b.i).map((x) => x.id);
    const now = layers.slice(0, want.length).map((l) => l.id);
    if (!same(want, now)) {
      const wanted = new Set(want);
      const before = layers.find((l) => !wanted.has(l.id))?.id;
      for (const id of want) map.moveLayer(id, before);
    }
  }
  // The other rows: their layers, bottom row first, each row's layers in the order they have now.
  const rank = new Map(rows.map((r, i) => [r, rows.length - i]));
  const after = layersOf(map);
  const managed = after.filter((l) => !base?.has(l.id) && rank.has(ownerOf(l.id) ?? ""));
  const want = [...managed]
    .map((l, i) => ({ id: l.id, r: rank.get(ownerOf(l.id)!)!, i }))
    .sort((a, b) => a.r - b.r || a.i - b.i)
    .map((x) => x.id);
  if (
    !same(
      want,
      managed.map((l) => l.id),
    )
  ) {
    // The managed layers end up together, under the first other layer above the topmost of them.
    const last = after.findIndex((l) => l.id === managed[managed.length - 1]!.id);
    let before = after.slice(last + 1).find((l) => !rank.has(ownerOf(l.id) ?? ""))?.id;
    for (const id of [...want].reverse()) {
      map.moveLayer(id, before);
      before = id;
    }
  }
  liftStationNames(map, base);
}

/** The project's own station and stop names (railways/mapLayers, street-lines/mapLayers). */
const OWN_STATION_NAMES = /^(rd-station-name-.+|sl-stop-names|sl-stop-name-selected)$/;

/**
 * Purpose: draw the basemap's station and stop names (basemaps `withStationNamesApart`) over the project's
 * tracks, platforms and lines, which otherwise cover them, and under the project's own station and stop names,
 * so those keep their place where the two would overlap (MapLibre places the labels highest in the stack first).
 * Side effects: moves those basemap layers; nothing when they are already there.
 */
function liftStationNames(map: MapLibreMap, base: ReadonlySet<string> | undefined): void {
  if (!base) return;
  const all = layersOf(map);
  const names = all.filter((l) => base.has(l.id) && isStationNames(l.id)).map((l) => l.id);
  if (!names.length) return;
  const rest = all.filter((l) => !names.includes(l.id));
  let lastBase = -1;
  let lastShape = -1;
  rest.forEach((l, i) => {
    if (base.has(l.id)) lastBase = i;
    else if (l.type !== "symbol") lastShape = i;
  });
  let at = Math.max(lastBase, lastShape) + 1;
  const own = rest.findIndex((l) => OWN_STATION_NAMES.test(l.id));
  if (own > lastBase && own < at) at = own;
  const want = [...rest.slice(0, at).map((l) => l.id), ...names, ...rest.slice(at).map((l) => l.id)];
  if (
    same(
      want,
      all.map((l) => l.id),
    )
  )
    return;
  const before = rest[at]?.id;
  for (const id of names) map.moveLayer(id, before);
}
