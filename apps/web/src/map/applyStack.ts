import type { Map as MapLibreMap } from "maplibre-gl";
import { isOn, type LayerStack, opacityOf, ownerOf, switchesOf } from "./layerStack";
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
 * hidden when any of their switches is off, and faded by their row's opacity. Call it again whenever layers are
 * added (tools add theirs as they open); it changes nothing when the map already matches.
 * Inputs: the map, the person's list and the rows shown now, top first.
 * Side effects: moves the project's layers, and changes their visibility and opacity paint properties. The
 * basemap's own layers are never touched.
 */
export function applyStack(map: MapLibreMap, stack: LayerStack, rows: readonly string[]): void {
  const layers = map.getStyle()?.layers ?? [];
  const base = basemapLayers(map);
  let hidden = hiddenBy.get(map);
  if (!hidden) hiddenBy.set(map, (hidden = new Map()));
  let faded = fadedBy.get(map);
  if (!faded) fadedBy.set(map, (faded = new Map()));
  const ids = new Set<string>();

  for (const l of layers) {
    ids.add(l.id);
    if (base?.has(l.id)) continue;
    // Switches: an overlay is added or taken away by its own switch (overlays.ts), so it is never hidden here.
    const off = switchesOf(l.id).some((r) => !r.startsWith("overlay:") && !isOn(stack, r));
    const now = (map.getLayoutProperty(l.id, "visibility") as "visible" | "none" | undefined) ?? "visible";
    if (off) {
      if (!hidden.has(l.id)) hidden.set(l.id, now);
      if (now !== "none") map.setLayoutProperty(l.id, "visibility", "none");
    } else if (hidden.has(l.id)) {
      const before = hidden.get(l.id)!;
      hidden.delete(l.id);
      if (now !== before) map.setLayoutProperty(l.id, "visibility", before);
    }
    // Opacity of the row that owns the layer.
    const owner = ownerOf(l.id);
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

  // Order: the layers of the rows, bottom row first, each row's layers in the order they have now.
  if (typeof map.moveLayer !== "function") return;
  const rank = new Map(rows.map((r, i) => [r, rows.length - i]));
  const managed = layers.filter((l) => !base?.has(l.id) && rank.has(ownerOf(l.id) ?? ""));
  const want = [...managed]
    .map((l, i) => ({ id: l.id, r: rank.get(ownerOf(l.id)!)!, i }))
    .sort((a, b) => a.r - b.r || a.i - b.i)
    .map((x) => x.id);
  if (
    same(
      want,
      managed.map((l) => l.id),
    )
  )
    return;
  // The managed layers end up together, under the first other layer above the topmost of them.
  const last = layers.findIndex((l) => l.id === managed[managed.length - 1]!.id);
  let before = layers.slice(last + 1).find((l) => !rank.has(ownerOf(l.id) ?? ""))?.id;
  for (const id of [...want].reverse()) {
    map.moveLayer(id, before);
    before = id;
  }
}
