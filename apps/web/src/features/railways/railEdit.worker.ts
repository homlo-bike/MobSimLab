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
import { viewPieces, type RestPieces } from "./editorRest";
import type { LayerName } from "./types";

/** The engine calls of the editor, by the engine's own names. */
export type EditCall =
  | { method: "build"; args: [doc: string, draft: number, quick?: boolean, layers?: BuildLayers] }
  /** A quick build of part of the drawing, redrawing the features of `refs` only (partBuild.ts). */
  | { method: "build_part"; args: [doc: string, draft: number, refs: number[]] }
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
 * The engine's `CHECK_LAYERS` (crates/rail-design/src/view.rs) lists the same: `build_parts_checks` makes only these.
 */
export const CHECK_LAYERS: ReadonlySet<string> = new Set([
  "signals",
  "level_crossings",
  "street_running",
  "existing",
]);

/** A build's answer: the view without its layers in pieces (editorRest.ts), and what changed in the layers. */
export interface BuildAnswer {
  rest: RestPieces;
  patches: LayerPatch[];
}

export type EditAnswer = { id: number } & (
  { out: string } | { built: BuildAnswer } | { part: LayerPatch[] } | { error: string; msg?: unknown }
);

let designer: Promise<RailDesigner> | null = null;
const differ = new LayerDiffer();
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
): BuildAnswer {
  // The view's text before and after its layers, then each layer's name and features (one per line). A full
  // build that sends only the checks' layers makes only those: making every layer took seconds on a national
  // network, and all but these were thrown away here (Syria, SYR-2).
  const parts = quick
    ? d.build_parts_quick(doc, draft)
    : layers === "checks"
      ? d.build_parts_checks(doc, draft)
      : d.build_parts(doc, draft);
  const send = quick && layers === "all" ? "geometry" : layers;
  const patches: LayerPatch[] = [];
  for (let i = 2; i + 1 < parts.length; i += 2) {
    const check = CHECK_LAYERS.has(parts[i]!);
    if ((send === "geometry" && check) || (send === "checks" && !check)) continue;
    const p = differ.diff(parts[i] as LayerName, parts[i + 1]!);
    if (p) patches.push(p);
  }
  return { rest: viewPieces(`${parts[0]}{}${parts[1]}`), patches };
}

/**
 * Purpose: a quick build of part of the drawing (partBuild.ts): only the features of `refs` in the layers of the
 * geometry change; every other feature stays as the build before drew it.
 */
function buildPart(d: RailDesigner, doc: string, draft: number, refs: number[]): LayerPatch[] {
  // Not kept: what is under the pointer is still found on the last whole build.
  const parts = d.build_part_quick(doc, draft);
  const want = new Set(refs);
  const patches: LayerPatch[] = [];
  for (let i = 2; i + 1 < parts.length; i += 2) {
    if (!PART_LAYERS.has(parts[i]!)) continue;
    const p = differ.replace(parts[i] as LayerName, want, parts[i + 1]!);
    if (p) patches.push(p);
  }
  return patches;
}

/**
 * The layers whose features a part build redraws: those with a `ref` to the track, station or switch drawn. Not
 * the masts, which stand where neighbouring tracks share them: they follow when the whole network is built.
 */
export const PART_LAYERS: ReadonlySet<string> = new Set([
  "tracks",
  "rails",
  "structures",
  "corridors",
  "wires",
  "markers",
  "platforms",
  "edges",
]);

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
