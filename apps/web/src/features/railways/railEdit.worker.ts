/// <reference lib="webworker" />
/**
 * The rail engine of the railway editor in a Web Worker (see `loadEditorEngine` in editorEngine.ts): every
 * build and every question about the last build runs here, so the page keeps painting and answering input
 * while a large railway is built. Each message is one engine call, answered in the order they arrived. A
 * build is answered with only what changed since the build before, as the engine works it out
 * (`RailDesigner.build_patch`): the members of the view without its map layers that changed (editorRest.ts),
 * and the features of each layer that came and went (editorLayers.ts). The other calls are answered with their
 * answer as JSON text ("" for a call without one). An engine error comes back with its message, so the page can
 * show it in its language.
 */
import init, { RailDesigner } from "../../wasm/rail-design/rail_design_wasm.js";
import type { LayerPatch } from "./editorLayers";
import type { RestPatch } from "./editorRest";
import type { LayerName } from "./types";

/** The engine calls of the editor, by the engine's own names. */
export type EditCall =
  | { method: "build"; args: [doc: string, draft: number, quick?: boolean, layers?: BuildLayers] }
  /**
   * A quick build of part of the drawing, redrawing the features of `refs` only (partBuild.ts), for the editor
   * that is sent `layers` (those of its whole builds).
   */
  | { method: "build_part"; args: [doc: string, draft: number, refs: number[], layers: BuildLayers] }
  | {
      method: "nearest_track" | "existing_snap" | "signal_anchor";
      args: [lon: number, lat: number, maxM: number];
    }
  | { method: "chainage"; args: [track: number, lon: number, lat: number] }
  | { method: "reachable"; args: [from: number, to: number] }
  | { method: "network_check"; args: [lines: string] }
  | { method: "topology" | "missing_terrain_tiles" | "clear_streets" | "clear_rails"; args: [] }
  | { method: "add_street_tile" | "add_rail_tile"; args: [xml: string] }
  | { method: "set_street_setups" | "set_values" | "set_switch_choice"; args: [json: string] }
  | { method: "add_terrain_tile"; args: [x: number, y: number, heights: string] }
  | { method: "takeover_lines"; args: [lon: number, lat: number, area: string, filter: string] }
  | { method: "takeover_plan"; args: [lon: number, lat: number, lines: string] }
  | { method: "takeover_changes"; args: [xml: string, tracks: string, taken: string] }
  | { method: "export_alignments"; args: [format: string, project: string, fileName: string, stamp: string] }
  /** Forget what the editor sent `layers` was sent: its next build is answered whole (`RailDesigner.forget_sent`). */
  | { method: "forget_sent"; args: [layers: BuildLayers] };

/**
 * Which layers a build sends: all of them; those of the geometry (a quick build in the editor's geometry worker);
 * or those only the checks make (a full build in its checks worker).
 */
export type BuildLayers = "all" | "geometry" | "checks";

/**
 * Layers only a full build makes, from its checks: the signals, level crossings and crossings of tracks, street
 * running and the existing railways joined. The engine's `CHECK_LAYERS` (crates/rail-design/src/view/mod.rs)
 * lists the same.
 */
export const CHECK_LAYERS: ReadonlySet<string> = new Set([
  "signals",
  "level_crossings",
  "street_running",
  "existing",
]);

/** A build's answer: the view without its layers as it changed (editorRest.ts), and what changed in the layers. */
export interface BuildAnswer {
  rest: RestPatch;
  patches: LayerPatch[];
}

export type EditAnswer = { id: number } & (
  { out: string } | { built: BuildAnswer } | { part: LayerPatch[] } | { error: string; msg?: unknown }
);

let designer: Promise<RailDesigner> | null = null;
/** Calls run one after the other, in the order they arrived. */
let queue: Promise<unknown> = Promise.resolve();

/** Purpose: numbers from the engine's comma-separated list (none from ""). */
function numbers(list: string): number[] {
  return list === "" ? [] : list.split(",").map(Number);
}

/**
 * Purpose: the layer differences of an engine answer: from `from` on, for each layer that changed, its name, the
 * numbers of its features gone and of those new, and the new features' JSON text, one per line.
 */
function layerPatches(parts: string[], from: number): LayerPatch[] {
  const patches: LayerPatch[] = [];
  for (let i = from; i + 3 < parts.length; i += 4) {
    const ids = numbers(parts[i + 2]!);
    patches.push({
      layer: parts[i] as LayerName,
      reset: false,
      remove: numbers(parts[i + 1]!),
      ids,
      add: ids.length ? parts[i + 3]!.split("\n") : [],
    });
  }
  return patches;
}

/**
 * Purpose: build, and answer what changed since the build before. A quick build (`quick`) builds the geometry
 * only, for a drag, a track being drawn or the editor's geometry worker; it leaves the layers it does not make as
 * they were. `layers` says which layers to send; a full build that sends only the checks' layers makes only those:
 * making every layer took seconds on a national network, and all but these were thrown away here (Syria, SYR-2).
 */
function build(
  d: RailDesigner,
  doc: string,
  draft: number,
  quick = false,
  layers: BuildLayers = "all",
): BuildAnswer {
  const parts = d.build_patch(doc, draft, quick, layers);
  return { rest: parts[0]!, patches: layerPatches(parts, 1) };
}

/**
 * Purpose: a quick build of part of the drawing (partBuild.ts): only the features of `refs` in the layers of the
 * geometry change; every other feature stays as the build before drew it. Not the masts, which stand where
 * neighbouring tracks share them: they follow when the whole network is built (the engine's `PART_LAYERS`).
 */
function buildPart(
  d: RailDesigner,
  doc: string,
  draft: number,
  refs: number[],
  layers: BuildLayers,
): LayerPatch[] {
  // Not kept: what is under the pointer is still found on the last whole build.
  return layerPatches(d.build_part_patch(doc, draft, JSON.stringify(refs), layers), 0);
}

/** Purpose: run one call other than a build on the engine; its answer as JSON text. */
function run(d: RailDesigner, call: Exclude<EditCall, { method: "build" | "build_part" }>): string {
  switch (call.method) {
    case "nearest_track":
      return d.nearest_track(...call.args);
    case "existing_snap":
      return d.existing_snap(...call.args);
    case "takeover_lines":
      return d.takeover_lines(...call.args);
    case "takeover_plan":
      return d.takeover_plan(...call.args);
    case "takeover_changes":
      return RailDesigner.takeover_changes(...call.args);
    case "signal_anchor":
      return d.signal_anchor(...call.args);
    case "chainage":
      return JSON.stringify(d.chainage(...call.args));
    case "reachable":
      return d.reachable(...call.args);
    case "network_check":
      return d.network_check(...call.args);
    case "topology":
      return d.topology();
    case "missing_terrain_tiles":
      return d.missing_terrain_tiles();
    case "add_street_tile":
      return String(d.add_street_tile(...call.args));
    case "add_rail_tile":
      return String(d.add_rail_tile(...call.args));
    case "clear_streets":
      d.clear_streets();
      return "";
    case "clear_rails":
      d.clear_rails();
      return "";
    case "set_street_setups":
      d.set_street_setups(...call.args);
      return "";
    case "set_values":
      d.set_values(...call.args);
      return "";
    case "set_switch_choice":
      d.set_switch_choice(...call.args);
      return "";
    case "add_terrain_tile":
      d.add_terrain_tile(...call.args);
      return "";
    case "forget_sent":
      d.forget_sent(...call.args);
      return "";
    case "export_alignments":
      // The file's text, not JSON.
      return d.export_alignments(...call.args);
  }
}

self.onmessage = (e: MessageEvent<{ id: number } & EditCall>) => {
  const { id, ...rest } = e.data;
  const call = rest as EditCall;
  queue = queue.then(async () => {
    const answer = (a: EditAnswer) => self.postMessage(a);
    try {
      designer ??= init().then(() => new RailDesigner());
      const d = await designer;
      if (call.method === "build") answer({ id, built: build(d, ...call.args) });
      else if (call.method === "build_part") answer({ id, part: buildPart(d, ...call.args) });
      else answer({ id, out: run(d, call) });
    } catch (err) {
      const msg = err instanceof Error ? (err as Error & { msg?: unknown }).msg : undefined;
      answer({ id, error: err instanceof Error ? err.message : String(err), msg });
    }
  });
};
