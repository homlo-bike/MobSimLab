/**
 * Every component whose code is downloaded on first show goes through `lazyNamed` (shell/lazy.tsx), which shows a
 * reload message when the download fails. A bare React `lazy` throws instead, and with no error boundary the whole
 * page goes blank: after an app update, GIS → Regions blanked the page with "Failed to fetch dynamically imported
 * module: …/RegionEditor-….js" (Damascus bug log, 2026-12-15 11:56Z).
 *
 * The check reads the source: no file but shell/lazy.tsx calls React's `lazy`.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const SRC = join(__dirname, "..", "src");

/** Purpose: every .ts and .tsx file under `dir`, without the generated WebAssembly bindings. */
function sources(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) {
      if (name !== "wasm") out.push(...sources(p));
    } else if (/\.tsx?$/.test(name) && !name.endsWith(".d.ts")) out.push(p);
  }
  return out;
}

describe("lazy-loaded components", () => {
  it("all go through lazyNamed, so a failed download shows a reload message", () => {
    const bare = sources(SRC)
      .map((p) => relative(SRC, p).replaceAll("\\", "/"))
      .filter((p) => p !== "shell/lazy.tsx")
      .filter((p) => /(?<![\w.])(?:React\.)?lazy\s*\(/.test(readFileSync(join(SRC, p), "utf8")));
    expect(bare).toEqual([]);
  });

  it("include the Regions editor", () => {
    expect(readFileSync(join(SRC, "workspace/GisTools.tsx"), "utf8")).toMatch(
      /lazyNamed\(\s*\(\) => import\("\.\.\/features\/benefits\/RegionEditor"\)/,
    );
  });
});
