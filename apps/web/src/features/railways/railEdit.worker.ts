/// <reference lib="webworker" />
/**
 * The rail engine of the railway editor in a Web Worker (see `loadEditorEngine` in editorEngine.ts): every
 * build and every question about the last build runs here, so the page keeps painting and answering input
 * while a large railway is built. Each message is one engine call, answered in the order they arrived. A
 * build is answered with the view without its map layers and with what changed in each layer since the build
 * before (editorLayers.ts); the other calls with their answer as JSON text ("" for a call without one). An
 * engine error comes back with its message, so the page can show it in its language.
 */
import init, { RailDesigner } from "../../wasm/rail-design/rail_design_wasm.js";
import { LayerDiffer, type LayerPatch } from "./editorLayers";
import { RestDiffer, type RestPatch } from "./editorRest";
import type { LayerName } from "./types";

/** The engine calls of the editor, by the engine's own names. */
export type EditCall =
  | {
      method: "build";
      /** `fresh`: the page lost track of the view, so the whole of it comes back. */
      args: [doc: string, draft: number, quick?: boolean, layers?: BuildLayers, fresh?: boolean];
    }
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
  | { method: "export_alignments"; args: [format: string, project: string, fileName: string, stamp: string] };

/**
 * Which layers a build sends: all of them; those of the geometry (a quick build in the editor's geometry worker);
 * or those only the checks make (a full build in its checks worker).
 */
export type BuildLayers = "all" | "geometry" | "checks";

/**
 * Layers only a full build makes, from its checks: the signals, level crossings and crossings of tracks, street
 * running and the existing railways joined. Every other layer is the same in a quick build (with the streets).
 */
export const CHECK_LAYERS: ReadonlySet<string> = new Set([
  "signals",
  "level_crossings",
  "street_running",
  "existing",
]);

/** A build's answer: what changed in the view without its layers (editorRest.ts), and in the layers. */
export interface BuildAnswer {
  rest: RestPatch;
  patches: LayerPatch[];
}

export type EditAnswer = { id: number } & (
  { out: string } | { built: BuildAnswer } | { error: string; msg?: unknown }
);

let designer: Promise<RailDesigner> | null = null;
const differ = new LayerDiffer();
/** The view without layers, compared per kind of build sent (each of the editor's workers sends one kind). */
const restDiffers = new Map<BuildLayers, RestDiffer>();
/** Calls run one after the other, in the order they arrived. */
let queue: Promise<unknown> = Promise.resolve();

/**
 * Purpose: build, and compare the layers with the build before. A quick build (`quick`) builds the geometry only,
 * for a drag, a track being drawn or the editor's geometry worker; it leaves the layers it does not make as they
 * were. `layers` says which layers to send.
 */
function build(
  d: RailDesigner,
  doc: string,
  draft: number,
  quick = false,
  layers: BuildLayers = "all",
  fresh = false,
): BuildAnswer {
  // The view's text before and after its layers, then each layer's name and features (one per line).
  const parts = quick ? d.build_parts_quick(doc, draft) : d.build_parts(doc, draft);
  const send = quick && layers === "all" ? "geometry" : layers;
  const patches: LayerPatch[] = [];
  for (let i = 2; i + 1 < parts.length; i += 2) {
    const check = CHECK_LAYERS.has(parts[i]!);
    if ((send === "geometry" && check) || (send === "checks" && !check)) continue;
    const p = differ.diff(parts[i] as LayerName, parts[i + 1]!);
    if (p) patches.push(p);
  }
  let rest = restDiffers.get(layers);
  if (!rest) restDiffers.set(layers, (rest = new RestDiffer()));
  if (fresh) rest.reset();
  return { rest: rest.diff(`${parts[0]}{}${parts[1]}`), patches };
}

/** Purpose: run one call other than a build on the engine; its answer as JSON text. */
function run(d: RailDesigner, call: Exclude<EditCall, { method: "build" }>): string {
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
      else answer({ id, out: run(d, call) });
    } catch (err) {
      const msg = err instanceof Error ? (err as Error & { msg?: unknown }).msg : undefined;
      answer({ id, error: err instanceof Error ? err.message : String(err), msg });
    }
  });
};
