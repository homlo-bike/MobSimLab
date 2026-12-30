/**
 * The map layers of the railway being edited, kept feature by feature. The engine builds in a Web Worker and
 * tells the page which features of each layer came and went since the build before: it keeps what it sent
 * itself (rail-design `view::ViewSent`), so neither it nor the worker writes out and compares every feature
 * again (a national network has 28 MB of features per build; parsing them all and handing them all to the map
 * again after every edit held the page for most of a second). The page parses only the new ones and gives the
 * map only the difference, so the map redraws only the tiles they touch.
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
  /** The new features: JSON text from the engine in the worker, or the features themselves. */
  add: string[] | FeatureCollection["features"];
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
