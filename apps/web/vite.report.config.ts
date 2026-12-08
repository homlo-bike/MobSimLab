import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

/**
 * The assumptions report of Project preferences as one ES module for Node, in apps/api/wasm/assumptions-report.
 * The API imports it for the MCP tool `get_assumptions_report` (apps/api/src/agents/report.ts), so agents read
 * the same report as the Preferences tab.
 */
const out = fileURLToPath(new URL("../api/wasm/assumptions-report", import.meta.url));

export default defineConfig({
  resolve: { alias: { "@shared": fileURLToPath(new URL("../api/src/shared", import.meta.url)) } },
  define: { __APP_VERSION__: JSON.stringify(""), __APP_BUILD__: JSON.stringify("") },
  build: {
    ssr: "src/server/assumptionsReport.ts",
    outDir: out,
    emptyOutDir: true,
    target: "node22",
    minify: false,
    rollupOptions: { output: { format: "es", entryFileNames: "assumptions-report.mjs" } },
  },
  // Everything the module imports goes into it: the API's dependencies are not the web app's.
  ssr: { noExternal: true, target: "node" },
});
