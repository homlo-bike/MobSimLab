/// <reference lib="webworker" />
/**
 * The rail engine in a Web Worker: builds a railway with its terrain and plans a day's service (see
 * `loadRailEngineAway` in engine.ts), so the page stays responsive meanwhile. Each message is one engine call,
 * answered in order with its answer as JSON text ("" for a call without one), or the error with its message.
 */
import init, { RailDesigner } from "../../wasm/rail-design/rail_design_wasm.js";
import type { AwayCall } from "./designerCache";
import { layersOf, pinsOf } from "./pinsView";

let designer: Promise<RailDesigner> | null = null;
/** Calls run one after the other, in the order they arrived. */
let queue: Promise<unknown> = Promise.resolve();

/** Purpose: run one call on the engine. */
function run(d: RailDesigner, call: AwayCall): string {
  switch (call.method) {
    case "build":
      return d.build(...call.args);
    case "build_pins":
      return pinsOf(d.build_parts_quick(call.args[0], 0));
    case "build_layers":
      return layersOf(d.build_parts_quick(call.args[0], 0), call.args[1], call.args[2] ?? 0);
    case "add_terrain_tile":
      d.add_terrain_tile(...call.args);
      return "";
    case "missing_terrain_tiles":
      return d.missing_terrain_tiles();
    case "publish_lines":
      return d.publish_lines(...call.args);
    case "publish_lines_with":
      return d.publish_lines_with(...call.args);
    case "topology":
      return d.topology();
    case "set_values":
      d.set_values(...call.args);
      return "";
    case "set_switch_choice":
      d.set_switch_choice(...call.args);
      return "";
  }
}

self.onmessage = (e: MessageEvent<{ id: number } & AwayCall>) => {
  const { id, ...call } = e.data;
  queue = queue.then(async () => {
    try {
      designer ??= init().then(() => new RailDesigner());
      self.postMessage({ id, out: run(await designer, call as AwayCall) });
    } catch (err) {
      // An engine error carries its message (engine_msg::js_error), so the page can show it in its language.
      const msg = err instanceof Error ? (err as Error & { msg?: unknown }).msg : undefined;
      self.postMessage({ id, error: err instanceof Error ? err.message : String(err), msg });
    }
  });
};
