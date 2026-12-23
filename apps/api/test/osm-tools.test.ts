import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { OsmTools, TOOL_NICE, cpuBudget, osm2pgsqlProcesses, runTool } from "../src/geodata/osm-tools";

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

describe.skipIf(!hasOsmium)("cutting one file to several polygon sets", () => {
  const dir = mkdtempSync(join(tmpdir(), "msl-osm-cuts-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const square = (w: number, s: number, e: number, n: number) =>
    JSON.stringify({
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          properties: {},
          geometry: {
            type: "Polygon",
            coordinates: [
              [
                [w, s],
                [e, s],
                [e, n],
                [w, n],
                [w, s],
              ],
            ],
          },
        },
      ],
    });
  const opl = (file: string) => execFileSync("osmium", ["cat", "-f", "opl", file]).toString("utf8");

  it("makes in one read the same cuts as one read per set", async () => {
    const source = join(dir, "source.osm.pbf");
    execFileSync("osmium", ["cat", "-o", source, join(__dirname, "fixtures", "small.osm")]);
    const tools = new OsmTools(60_000);
    const sets = [square(6.999, 49.999, 7.0015, 50.0015), square(7.0035, 50.0035, 7.02, 50.02)];
    const files = sets.map((g, i) => {
      const f = join(dir, `set-${i}.geojson`);
      writeFileSync(f, g);
      return f;
    });
    for (const [i, f] of files.entries())
      await tools.extractPolygons(source, f, join(dir, `one-${i}.osm.pbf`));
    const config = join(dir, "cuts.json");
    await tools.extractPolygonsTogether(
      source,
      files.map((f, i) => ({ polygonFile: f, output: join(dir, `together-${i}.osm.pbf`) })),
      config,
    );
    for (const i of [0, 1]) {
      const one = opl(join(dir, `one-${i}.osm.pbf`));
      expect(one).toMatch(/^w/m);
      expect(opl(join(dir, `together-${i}.osm.pbf`))).toBe(one);
    }
    expect(opl(join(dir, "one-0.osm.pbf"))).not.toBe(opl(join(dir, "one-1.osm.pbf")));
    // The config file is removed after the run.
    expect(existsSync(config)).toBe(false);
  });
});

describe("the tools' share of the CPU", () => {
  it("runs a tool below the API's priority (Webtop, 23 Dec)", async () => {
    // The child's own nice value, as `ps` reports it for itself.
    const out = await runTool("sh", ["-c", "ps -o ni= -p $$"], { timeoutMs: 10_000 });
    expect(Number(out.toString("utf8").trim())).toBe(TOOL_NICE);
  });

  it("leaves the API a core: osm2pgsql takes one fewer than the container's CPU limit", () => {
    const cores = availableParallelism();
    expect(cpuBudget("max 100000")).toBe(cores);
    expect(cpuBudget(null)).toBe(cores);
    expect(cpuBudget("100000 100000")).toBe(1);
    expect(cpuBudget("50000 100000")).toBe(1);
    expect(cpuBudget(`${cores * 200000} 100000`)).toBe(cores);
    expect(osm2pgsqlProcesses(4)).toBe(3);
    expect(osm2pgsqlProcesses(1)).toBe(1);
  });
});
