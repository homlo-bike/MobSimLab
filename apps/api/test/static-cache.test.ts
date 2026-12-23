import { describe, expect, it } from "vitest";
import { cacheHashedAssets } from "../src/static-cache";

function headers(path: string): Record<string, string> {
  const out: Record<string, string> = {};
  cacheHashedAssets({ setHeader: (k: string, v: string) => (out[k] = v) }, path);
  return out;
}

describe("cacheHashedAssets", () => {
  it("keeps the built files named by their contents for a year", () => {
    for (const p of [
      "/app/web/assets/index-Bqt4Xf-y.js",
      "/app/web/assets/maplibre-gl-BUXW2GIc.js",
      "/app/web/assets/index-DqXBjYk4.css",
      "/app/web/assets/rail_design_wasm_bg-tTVyDo8j.wasm",
      "/app/web/assets/depot_layout_wasm_bg-C6hzhB4-.wasm",
      "/app/web/assets/maplibre-gl-worker-CMkqA50c.mjs",
    ])
      expect(headers(p)["Cache-Control"], p).toBe("public, max-age=31536000, immutable");
  });

  it("leaves files without a content hash, or outside assets, to the hour", () => {
    for (const p of [
      "/app/web/index.html",
      "/app/web/favicon.svg",
      "/app/web/manifest.webmanifest",
      "/app/web/assets/logo.svg",
    ])
      expect(headers(p)["Cache-Control"], p).toBeUndefined();
  });
});
