import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import {
  OsmTools,
  TOOL_NICE,
  cpuBudget,
  oldestFirst,
  osm2pgsqlProcesses,
  runTool,
} from "../src/geodata/osm-tools";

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

  it("cuts many boxes in one run, each as cutting it alone would (SYR-B8)", async () => {
    const extract = join(dir, "area-run2.osm.pbf");
    execFileSync("osmium", ["cat", "-o", extract, join(__dirname, "fixtures", "small.osm")]);
    const tools = new OsmTools(60_000);
    const filters = ["w/highway=residential,primary,secondary,tertiary,unclassified,service"];
    const boxes: [number, number, number, number][] = [
      [6.9, 49.9, 7.1, 50.1],
      [6.95, 49.95, 7.0, 50.0],
      [10, 10, 10.1, 10.1],
    ];
    const many = await tools.filteredXmlMany(extract, boxes, filters, 1e7);
    expect(many).toHaveLength(3);
    for (const [i, b] of boxes.entries())
      expect(many[i]).toBe(await tools.filteredXml(extract, b, filters, 1e7));
    expect(many[0]).toContain("<way ");
    expect(many[2]).not.toContain("<way ");
    await expect(tools.filteredXmlMany(extract, boxes, filters, 10)).rejects.toThrow("more than 10 bytes");
    expect(await tools.filteredXmlMany(extract, [], filters, 1e7)).toEqual([]);
  });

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

describe.skipIf(!hasOsmium)(
  "merging country files that hold different versions of an object (SYR-B6)",
  () => {
    const dir = mkdtempSync(join(tmpdir(), "msl-osm-merge-"));
    afterAll(() => rmSync(dir, { recursive: true, force: true }));
    // Two countries cut on different days: both reach node 2 (same version) and relation 9, a timezone boundary,
    // which was edited in between.
    const country = (name: string, body: string) => {
      const xml = join(dir, `${name}.osm`);
      writeFileSync(xml, `<?xml version="1.0"?><osm version="0.6" generator="test">${body}</osm>`);
      const pbf = join(dir, `${name}.osm.pbf`);
      execFileSync("osmium", ["cat", "--overwrite", "-o", pbf, xml]);
      return pbf;
    };
    const older = country(
      "older",
      `<node id="1" version="1" lat="33.5" lon="36.3"/><node id="2" version="3" lat="33.6" lon="36.4"/>
     <relation id="9" version="4"><member type="node" ref="1" role=""/><tag k="name" v="old"/></relation>`,
    );
    const newer = country(
      "newer",
      `<node id="2" version="3" lat="33.6" lon="36.4"/><node id="3" version="1" lat="34.4" lon="40.9"/>
     <relation id="9" version="5"><member type="node" ref="3" role=""/><tag k="name" v="new"/></relation>`,
    );
    const objects = (file: string) =>
      [
        ...execFileSync("osmium", ["cat", "-f", "osm", "-o", "-", file])
          .toString()
          .matchAll(/<(node|way|relation) id="(\d+)" version="(\d+)"/g),
      ].map((m) => `${m[1]} ${m[2]} v${m[3]}`);

    it("osmium merge alone keeps both versions, so osm2pgsql would refuse the file", () => {
      const out = join(dir, "plain.osm.pbf");
      execFileSync("osmium", ["merge", "--overwrite", "-o", out, older, newer]);
      expect(objects(out).filter((o) => o.startsWith("relation 9"))).toHaveLength(2);
    });

    it("writes each object once, the last file's copy, and leaves no work files", async () => {
      const out = join(dir, "merged.osm.pbf");
      await new OsmTools(60_000).mergeNewest([older, newer], out);
      expect(objects(out)).toEqual(["node 1 v1", "node 2 v3", "node 3 v1", "relation 9 v5"]);
      // osm2pgsql's own check: every object once, in order.
      execFileSync("osmium", ["fileinfo", "-e", out]);
      expect(readdirSync(dir).filter((f) => f.startsWith(".merge-"))).toEqual([]);
    });

    it("keeps the newest copy across three files given oldest first", async () => {
      const newest = country(
        "newest",
        `<relation id="9" version="6"><member type="node" ref="3" role=""/><tag k="name" v="newest"/></relation>`,
      );
      const stamps = new Map([
        [older, "2026-12-20T21:00:00Z"],
        [newest, "2026-12-28T21:00:00Z"],
        [newer, "2026-12-24T21:00:00Z"],
      ]);
      const out = join(dir, "three.osm.pbf");
      await new OsmTools(60_000).mergeNewest(oldestFirst([newest, older, newer], stamps), out);
      expect(objects(out)).toEqual(["node 1 v1", "node 2 v3", "node 3 v1", "relation 9 v6"]);
    });
  },
);

describe("ordering files for a merge", () => {
  it("puts the oldest data first, files without a date before any, and keeps the order of equal dates", () => {
    const stamps = new Map([
      ["syria", "2026-12-28T21:00:00Z"],
      ["iraq", "2026-12-27T21:00:00Z"],
      ["jordan", "2026-12-28T21:00:00Z"],
    ]);
    expect(oldestFirst(["syria", "upload", "iraq", "jordan"], stamps)).toEqual([
      "upload",
      "iraq",
      "syria",
      "jordan",
    ]);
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
