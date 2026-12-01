import { copyFileSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

/**
 * The code of the web app the API runs itself (apps/web/src/server): one ES module for Node, with the rail
 * engine's WebAssembly file next to it, in apps/api/wasm/drawn-network. The API loads it in a worker thread
 * (apps/api/src/simulation/drawn-network.ts).
 */
const out = fileURLToPath(new URL("../api/wasm/drawn-network", import.meta.url));
const wasm = fileURLToPath(new URL("./src/wasm/rail-design/rail_design_wasm_bg.wasm", import.meta.url));

export default defineConfig({
  resolve: { alias: { "@shared": fileURLToPath(new URL("../api/src/shared", import.meta.url)) } },
  define: { __APP_VERSION__: JSON.stringify(""), __APP_BUILD__: JSON.stringify("") },
  build: {
    ssr: "src/server/drawnNetwork.ts",
    outDir: out,
    emptyOutDir: true,
    target: "node22",
    minify: false,
    rollupOptions: { output: { format: "es", entryFileNames: "drawn-network.mjs" } },
  },
  // Everything the module imports goes into it: the API's dependencies are not the web app's.
  ssr: { noExternal: true, target: "node" },
  plugins: [
    {
      name: "copy-rail-wasm",
      closeBundle() {
        mkdirSync(out, { recursive: true });
        copyFileSync(wasm, `${out}/rail_design_wasm_bg.wasm`);
      },
    },
  ],
});
