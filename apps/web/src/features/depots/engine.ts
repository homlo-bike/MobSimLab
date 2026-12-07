import { canRunAway } from "../../shell/awayCalls";
import { serverJson } from "../../shell/serverEngines";
import type { DepotEngine, DepotEngineLoader } from "./types";

let wasmModule: Promise<typeof import("../../wasm/depot-layout/depot_layout_wasm.js")> | null = null;

/** Purpose: load and instantiate the WebAssembly module once. */
function initWasm() {
  wasmModule ??= import("../../wasm/depot-layout/depot_layout_wasm.js").then(async (wasm) => {
    await wasm.default();
    return wasm;
  });
  return wasmModule;
}

/**
 * Purpose: load the depot layout WebAssembly module (auto layout, checks, sizing, swept envelopes).
 * Dependencies: apps/web/src/wasm/depot-layout, built by tools/wasm/build-depot-layout.sh.
 */
export const loadDepotEngine: DepotEngineLoader = async () => {
  // On the server (shell/serverEngines.ts); in the page only where there are no workers (tests).
  if (canRunAway())
    return {
      generate: (input) => serverJson("depot.generate", JSON.stringify(input)),
      analyse: (input) => serverJson("depot.analyse", JSON.stringify(input)),
      size: (input) => serverJson("depot.size", JSON.stringify(input)),
      envelope: (input, lane) => serverJson("depot.envelope", JSON.stringify(input), lane),
      assignFleet: (input) => serverJson("depot.assign_fleet", JSON.stringify(input)),
    } satisfies DepotEngine;
  const wasm = await initWasm();
  return {
    generate: (input) => JSON.parse(wasm.generate_layout(JSON.stringify(input))),
    analyse: (input) => JSON.parse(wasm.analyse_depot(JSON.stringify(input))),
    size: (input) => JSON.parse(wasm.size_depot(JSON.stringify(input))),
    envelope: (input, lane) => JSON.parse(wasm.lane_envelope(JSON.stringify(input), lane)),
    assignFleet: (input) => JSON.parse(wasm.assign_fleet(JSON.stringify(input))),
  } satisfies DepotEngine;
};
