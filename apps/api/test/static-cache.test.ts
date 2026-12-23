import { describe, expect, it } from "vitest";
import { cacheHashedAssets, spaFallback } from "../src/static-cache";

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

describe("spaFallback", () => {
  function answer(method: string, path: string): string {
    let out = "";
    spaFallback(
      { method, path },
      { status: (c) => ({ end: () => (out = `status ${c}`) }), sendFile: (f) => (out = `file ${f}`) },
      () => (out = "next"),
      "/web/index.html",
    );
    return out;
  }

  it("answers a file of an earlier build with 404, not the web app's page", () => {
    expect(answer("GET", "/assets/Workspace-D9sNWyMb.js")).toBe("status 404");
    expect(answer("GET", "/assets/index-DqXBjYk4.css")).toBe("status 404");
  });

  it("gives the web app's page for its own routes, and leaves the API and other methods alone", () => {
    expect(answer("GET", "/")).toBe("file /web/index.html");
    expect(answer("GET", "/projects/f6e40371")).toBe("file /web/index.html");
    for (const p of ["/api/health", "/mcp", "/oauth/token", "/.well-known/openid-configuration"])
      expect(answer("GET", p), p).toBe("next");
    expect(answer("POST", "/projects")).toBe("next");
  });
});
