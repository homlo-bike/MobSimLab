import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const SRC = join(__dirname, "..", "src");

/** Purpose: every .ts and .tsx file under `dir`. */
function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return sources(p);
    return /\.tsx?$/.test(e.name) ? [p] : [];
  });
}

/**
 * Dark mode turns each Tailwind colour scale round (src/index.css), so `bg-white` is already the dark panel colour.
 * A `dark:` class turns it round a second time (slate-800 becomes near-white), and it follows the device rather than
 * the theme chosen in App settings. It made the depot editor's lane box and footer hard to read in dark mode.
 */
describe("dark mode", () => {
  it("uses no dark: classes in the app", () => {
    const found = sources(SRC).flatMap((f) =>
      readFileSync(f, "utf8")
        .split("\n")
        .flatMap((line, i) => (/(^|[\s"'`:])dark:[a-z]/.test(line) ? [`${relative(SRC, f)}:${i + 1}`] : [])),
    );
    expect(found).toEqual([]);
  });
});
