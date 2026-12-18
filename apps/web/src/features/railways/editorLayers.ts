/**
 * The map layers of the railway being edited, kept feature by feature. The engine builds in a Web Worker and
 * tells the page which features of each layer came and went since the build before (a national network has
 * 13 MB of features per build; parsing them all and handing them all to the map again after every edit held
 * the page for most of a second). The page parses only the new ones and gives the map only the difference,
 * so the map redraws only the tiles they touch.
 */
import { LAYER_NAMES, type FeatureCollection, type LayerName } from "./types";

/** A drawn feature; `id` is its number within its layer, kept while the feature stays the same. */
export type LayerFeature = FeatureCollection["features"][number] & { id: number };

/** What changed in one layer between two builds. */
export interface LayerPatch {
  layer: LayerName;
  /** Everything drawn before goes (a build in the page itself, which does not compare features). */
  reset: boolean;
  /** Ids of the features that are gone. */
  remove: number[];
  /** Ids of the new features, in the order of `add`. */
  ids: number[];
  /** The new features: JSON text from the worker, or the features themselves. */
  add: string[] | FeatureCollection["features"];
}

/**
 * Purpose: compare each layer of a build with the build before, feature by feature, by their JSON text.
 * Runs where the engine runs (the worker), so the page gets only the difference.
 */
export class LayerDiffer {
  /** Each layer as last sent: its text (null after a part was replaced) and the ids of its features. */
  private readonly last = new Map<string, { text: string | null; ids: Map<string, number[]> }>();
  private nextId = 1;

  /**
   * Purpose: what changed in a layer.
   * Inputs: the layer's name and its features as JSON text, one per line (`RailDesigner.build_parts`).
   * Output: the difference from the build before, or null when the layer is the same.
   * Side effects: remembers the layer for the next build.
   */
  diff(layer: LayerName, text: string): LayerPatch | null {
    const before = this.last.get(layer);
    if (before ? before.text === text : text === "") return null;
    const ids = new Map<string, number[]>();
    const patch: LayerPatch = { layer, reset: false, remove: [], ids: [], add: [] };
    const add = patch.add as string[];
    for (const line of text === "" ? [] : text.split("\n")) {
      // The same feature as before keeps its id; one of several equal features takes any of their ids.
      let id = before?.ids.get(line)?.pop();
      if (id === undefined) {
        id = this.nextId++;
        patch.ids.push(id);
        add.push(line);
      }
      const same = ids.get(line);
      if (same) same.push(id);
      else ids.set(line, [id]);
    }
    if (before) for (const left of before.ids.values()) patch.remove.push(...left);
    this.last.set(layer, { text, ids });
    return patch;
  }

  /**
   * Purpose: what changed in a layer when only some features were built again (a part build, partBuild.ts).
   * Inputs: the layer's name; the ids (`ref`) of the features built again; the part's features as JSON text,
   * one per line, of which only those with one of these refs are taken.
   * Output: the difference from what was sent before, or null when it is the same.
   * Side effects: remembers the layer with these features replaced, for the next build.
   */
  replace(layer: LayerName, refs: ReadonlySet<number>, text: string): LayerPatch | null {
    const before = this.last.get(layer);
    const ids = new Map(before?.ids);
    // The features of these refs drawn before, by their text, with their ids.
    const gone = new Map<string, number[]>();
    for (const [line, kept] of ids)
      if (refs.has(refOf(line))) {
        gone.set(line, [...kept]);
        ids.delete(line);
      }
    const patch: LayerPatch = { layer, reset: false, remove: [], ids: [], add: [] };
    const add = patch.add as string[];
    for (const line of text === "" ? [] : text.split("\n")) {
      if (!refs.has(refOf(line))) continue;
      let id = gone.get(line)?.pop();
      if (id === undefined) {
        id = this.nextId++;
        patch.ids.push(id);
        add.push(line);
      }
      const same = ids.get(line);
      if (same) same.push(id);
      else ids.set(line, [id]);
    }
    for (const left of gone.values()) patch.remove.push(...left);
    if (!patch.remove.length && !add.length) return null;
    this.last.set(layer, { text: null, ids });
    return patch;
  }
}

/** Purpose: the `ref` of a feature's JSON text (NaN without one); its properties come after its geometry. */
function refOf(line: string): number {
  const at = line.lastIndexOf('"ref":');
  return at < 0 ? NaN : parseInt(line.slice(at + 6, at + 26), 10);
}

/** Purpose: wait for the browser's next task, so it can paint and answer input meanwhile. */
const nextTask = () => new Promise<void>((r) => setTimeout(r, 0));
/** Features are parsed for at most this long before the page gets a turn, ms. */
const SLICE_MS = 6;
/** Differences kept per layer, for a map source that is a few builds behind. */
const KEPT_PATCHES = 8;

interface Applied {
  /** The layer's version this difference leads to (the one before is one less). */
  version: number;
  remove: number[];
  add: LayerFeature[];
}

/**
 * Purpose: the layers of the railway being edited on the page: every feature by its id, brought up to date
 * with each build's differences, and what a map source needs to catch up from the version it shows.
 */
export class RailLayers {
  private readonly features = new Map<LayerName, Map<number, LayerFeature>>();
  private readonly versions = new Map<LayerName, number>();
  private readonly applied = new Map<LayerName, Applied[]>();
  private readonly collections = new Map<LayerName, { version: number; fc: FeatureCollection }>();

  /**
   * Purpose: bring the layers up to date with a build.
   * Input: what changed per layer. Side effects: parses the new features, a few milliseconds at a time.
   */
  async apply(patches: readonly LayerPatch[]): Promise<void> {
    let since = performance.now();
    for (const p of patches) {
      const add: LayerFeature[] = [];
      for (const [i, f] of p.add.entries()) {
        const feature = (typeof f === "string" ? JSON.parse(f) : { ...f }) as LayerFeature;
        feature.id = p.ids[i]!;
        add.push(feature);
        if (typeof f === "string" && i % 64 === 63 && performance.now() - since > SLICE_MS) {
          await nextTask();
          since = performance.now();
        }
      }
      let layer = this.features.get(p.layer);
      if (!layer) this.features.set(p.layer, (layer = new Map()));
      const remove = p.reset ? [...layer.keys()] : p.remove;
      for (const id of remove) layer.delete(id);
      for (const f of add) layer.set(f.id, f);
      const version = this.version(p.layer) + 1;
      this.versions.set(p.layer, version);
      const kept = this.applied.get(p.layer) ?? [];
      kept.push({ version, remove, add });
      this.applied.set(p.layer, kept.slice(-KEPT_PATCHES));
    }
  }

  /** Purpose: a layer's version: it changes whenever the layer's features do (0 before the first build). */
  version(layer: LayerName): number {
    return this.versions.get(layer) ?? 0;
  }

  /** Purpose: a layer as GeoJSON, every feature with its id. */
  collection(layer: LayerName): FeatureCollection {
    const version = this.version(layer);
    const kept = this.collections.get(layer);
    if (kept?.version === version) return kept.fc;
    const fc: FeatureCollection = {
      type: "FeatureCollection",
      features: [...(this.features.get(layer)?.values() ?? [])],
    };
    this.collections.set(layer, { version, fc });
    return fc;
  }

  /** Purpose: every layer as GeoJSON (the `layers` of a view). */
  all(): Record<LayerName, FeatureCollection> {
    return Object.fromEntries(LAYER_NAMES.map((n) => [n, this.collection(n)])) as Record<
      LayerName,
      FeatureCollection
    >;
  }

  /**
   * Purpose: what a map source showing `version` of a layer needs to show the layer as it is now.
   * Output: null when it is up to date; the differences to apply in order; or "all" when it is too far behind
   * (or new) and takes the whole layer.
   */
  since(
    layer: LayerName,
    version: number | undefined,
  ): null | "all" | { remove: number[]; add: LayerFeature[] }[] {
    const now = this.version(layer);
    if (version === now) return null;
    const steps = (this.applied.get(layer) ?? []).filter((a) => version !== undefined && a.version > version);
    if (version === undefined || steps.length !== now - version) return "all";
    return steps.map(({ remove, add }) => ({ remove, add }));
  }
}
