import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { OsmTools } from "../src/geodata/osm-tools";

const hasOsmium = (() => {
  try {
    execFileSync("osmium", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

describe.skipIf(!hasOsmium)("street tiles cut from a project's extract", () => {
  const dir = mkdtempSync(join(tmpdir(), "msl-osm-tools-"));
  const extract = join(dir, "area-run1.osm.pbf");
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("filters the extract once and cuts each tile from the filtered copy, as cutting the whole extract would", async () => {
    execFileSync("osmium", ["cat", "-o", extract, join(__dirname, "fixtures", "small.osm")]);
    const tools = new OsmTools(60_000);
    const filters = [
      "w/highway=residential,primary,secondary,tertiary,unclassified,service",
      "r/type=restriction",
    ];
    const box: [number, number, number, number] = [6.9, 49.9, 7.1, 50.1];
    const [a, b] = await Promise.all([
      tools.filteredXml(extract, box, filters, 1e7),
      tools.filteredXml(extract, box, filters, 1e7),
    ]);
    expect(a).toBe(b);
    // The same ways as a cut of the whole extract filtered afterwards (the way the tiles were made before).
    const cut = join(dir, "cut.osm.pbf");
    execFileSync("osmium", ["extract", "-s", "complete_ways", "-b", box.join(","), "-o", cut, extract]);
    const before = execFileSync("osmium", [
      "tags-filter",
      "-f",
      "osm",
      "-o",
      "-",
      cut,
      ...filters,
    ]).toString();
    const ways = (x: string) => [...x.matchAll(/<way id="(\d+)"/g)].map((m) => m[1]).sort();
    expect(ways(a)).toEqual(ways(before));
    expect(ways(a).length).toBeGreaterThan(0);
    // One filtered copy beside the extract, and no half-written file left.
    const copies = readdirSync(dir).filter((f) => f.startsWith("area-run1.only-"));
    expect(copies).toHaveLength(1);
    expect(copies[0]!.endsWith(".osm.pbf")).toBe(true);
    expect(existsSync(join(dir, copies[0]!))).toBe(true);
  });
});
