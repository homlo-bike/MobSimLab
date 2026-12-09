import { copyFileSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

/**
 * The page's run builders and table calculations the API runs itself (apps/web/src/server/projectRuns.ts): one ES
 * module for Node, with the depot layout, rail design, journey planner, energy, GTFS, street, mode kit and noise engines' WebAssembly files next to it, in
 * apps/api/wasm/project-runs. The API loads it in a
 * worker thread (apps/api/src/simulation/project-runs.ts) for agents' runs, so they are the runs the page starts.
 */
const out = fileURLToPath(new URL("../api/wasm/project-runs", import.meta.url));
const depot = fileURLToPath(new URL("./src/wasm/depot-layout/depot_layout_wasm_bg.wasm", import.meta.url));
const rail = fileURLToPath(new URL("./src/wasm/rail-design/rail_design_wasm_bg.wasm", import.meta.url));
const energy = fileURLToPath(new URL("./src/wasm/energy/energy_wasm_bg.wasm", import.meta.url));
const gtfs = fileURLToPath(new URL("./src/wasm/gtfs/gtfs_wasm_bg.wasm", import.meta.url));
const geometry = fileURLToPath(
  new URL("./src/wasm/street-geometry/street_geometry_wasm_bg.wasm", import.meta.url),
);
const streets = fileURLToPath(
  new URL("./src/wasm/street-routing/street_routing_wasm_bg.wasm", import.meta.url),
);
const noise = fileURLToPath(new URL("./src/wasm/noise/noise_wasm_bg.wasm", import.meta.url));
const kits = fileURLToPath(new URL("./src/wasm/mode-kits/mode_kits_wasm_bg.wasm", import.meta.url));
const planner = fileURLToPath(
  new URL("./src/wasm/journey-planner/journey_planner_wasm_bg.wasm", import.meta.url),
);

export default defineConfig({
  resolve: { alias: { "@shared": fileURLToPath(new URL("../api/src/shared", import.meta.url)) } },
  define: { __APP_VERSION__: JSON.stringify(""), __APP_BUILD__: JSON.stringify("") },
  build: {
    ssr: "src/server/projectRuns.ts",
    outDir: out,
    emptyOutDir: true,
    target: "node22",
    minify: false,
    rollupOptions: { output: { format: "es", entryFileNames: "project-runs.mjs" } },
  },
  // Everything the module imports goes into it: the API's dependencies are not the web app's.
  ssr: { noExternal: true, target: "node" },
  plugins: [
    {
      name: "copy-engine-wasm",
      closeBundle() {
        mkdirSync(out, { recursive: true });
        copyFileSync(depot, `${out}/depot_layout_wasm_bg.wasm`);
        copyFileSync(rail, `${out}/rail_design_wasm_bg.wasm`);
        copyFileSync(planner, `${out}/journey_planner_wasm_bg.wasm`);
        copyFileSync(energy, `${out}/energy_wasm_bg.wasm`);
        copyFileSync(gtfs, `${out}/gtfs_wasm_bg.wasm`);
        copyFileSync(streets, `${out}/street_routing_wasm_bg.wasm`);
        copyFileSync(geometry, `${out}/street_geometry_wasm_bg.wasm`);
        copyFileSync(kits, `${out}/mode_kits_wasm_bg.wasm`);
        copyFileSync(noise, `${out}/noise_wasm_bg.wasm`);
      },
    },
  ],
});
