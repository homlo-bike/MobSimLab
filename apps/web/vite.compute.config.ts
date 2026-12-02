import { copyFileSync, mkdirSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

/**
 * The page's engines as the API runs them (apps/web/src/server/computeWorkers.ts): ES modules for Node, with the
 * engines' WebAssembly files next to them, in apps/api/wasm/compute. The API loads them in a thread per engine
 * the page opens (apps/api/src/compute/compute.threads.ts).
 */
const out = fileURLToPath(new URL("../api/wasm/compute", import.meta.url));
const wasmDir = fileURLToPath(new URL("./src/wasm", import.meta.url));

export default defineConfig({
  resolve: { alias: { "@shared": fileURLToPath(new URL("../api/src/shared", import.meta.url)) } },
  define: { __APP_VERSION__: JSON.stringify(""), __APP_BUILD__: JSON.stringify("") },
  build: {
    ssr: "src/server/computeWorkers.ts",
    outDir: out,
    emptyOutDir: true,
    target: "node22",
    minify: false,
    // The WebAssembly files are copied as they are (below); the modules find them next to themselves.
    assetsInlineLimit: 0,
    rollupOptions: {
      output: { format: "es", entryFileNames: "compute.mjs", chunkFileNames: "[name]-[hash].mjs" },
    },
  },
  // Everything the modules import goes into them: the API's dependencies are not the web app's.
  ssr: { noExternal: true, target: "node" },
  plugins: [
    {
      name: "copy-engine-wasm",
      closeBundle() {
        mkdirSync(out, { recursive: true });
        for (const dir of readdirSync(wasmDir, { withFileTypes: true })) {
          if (!dir.isDirectory()) continue;
          for (const f of readdirSync(`${wasmDir}/${dir.name}`))
            if (f.endsWith("_bg.wasm")) copyFileSync(`${wasmDir}/${dir.name}/${f}`, `${out}/${f}`);
        }
      },
    },
  ],
});
