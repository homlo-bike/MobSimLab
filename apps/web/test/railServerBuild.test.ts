/**
 * The railway builds of the server's railway changes for agents (SYR-B10: 40–70 s a write on the Syria railway):
 * an engine that draws no map gives the same lists and findings as the editor's, with only the checks' map
 * layers, and terrain tiles given as numbers build as those given as lists.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import * as wasm from "../src/wasm/rail-design/rail_design_wasm.js";
import { readZip } from "../src/features/gtfs/zip";
import { loadRailEngine, loadRailEngineUnmapped } from "../src/features/railways/engine";
import { forgetDesignerAnswers, terrainValuesToken } from "../src/features/railways/designerCache";
import type { Network, RailView } from "../src/features/railways/types";

let railway: Network;

beforeAll(async () => {
  await wasm.default({
    module_or_path: readFileSync(resolve(__dirname, "../src/wasm/rail-design/rail_design_wasm_bg.wasm")),
  });
  const file = resolve(__dirname, "../../../examples/projects/damascus-tram-and-bus-network.mslab");
  const files = await readZip(new Uint8Array(readFileSync(file)), (n) => n.startsWith("data/"));
  railway = (JSON.parse(files["data/railway.json"]!) as { doc: Network }).doc;
}, 120_000);

/** The layers that hold any feature. */
const drawn = (v: RailView) =>
  Object.entries(v.layers)
    .filter(([, fc]) => fc.features.length > 0)
    .map(([k]) => k)
    .sort();

describe("a build that draws no map", () => {
  it("gives the editor's lists and findings, with only the map layers of the checks", async () => {
    forgetDesignerAnswers();
    const full = await loadRailEngine();
    const lean = await loadRailEngineUnmapped();
    try {
      const a = full.build(railway, null);
      const b = lean.build(railway, null);
      const { layers: la, ...restA } = a;
      const { layers: lb, ...restB } = b;
      expect(restB).toEqual(restA);
      // The check layers are the same; the geometry layers (beds, rails, wires, platforms…) are not made.
      for (const k of drawn(b)) expect(lb[k as keyof typeof lb]).toEqual(la[k as keyof typeof la]);
      expect(drawn(a)).toContain("rails");
      expect(drawn(b)).not.toContain("rails");
      expect(drawn(b)).not.toContain("tracks");
      expect(JSON.stringify(b).length).toBeLessThan(JSON.stringify(a).length * 0.75);
      // Its queries answer on the build kept, as the change handlers ask them.
      const line = railway.lines?.find((l) => l.stations.length > 1);
      expect(line).toBeDefined();
      expect(lean.reachable(line!.stations[0]!, line!.stations[1]!)).toEqual(
        full.reachable(line!.stations[0]!, line!.stations[1]!),
      );
    } finally {
      full.dispose();
      lean.dispose();
    }
  });
});

describe("terrain tiles as numbers", () => {
  it("builds the same gradients as the tiles given as lists, null and NaN alike", async () => {
    forgetDesignerAnswers();
    const asList = await loadRailEngineUnmapped();
    const asNumbers = await loadRailEngineUnmapped();
    try {
      asList.build(railway, null);
      const tiles = asList.missingTerrainTiles!();
      expect(tiles.length).toBeGreaterThan(0);
      // Rolling ground, with a corner of each tile without data.
      const heights = (x: number, y: number) =>
        asList.terrainTilePoints!(x, y).map(([lon, lat], i) =>
          i === 0 ? null : 700 + 40 * Math.sin(lon * 300) * Math.cos(lat * 200),
        );
      for (const [x, y] of tiles) {
        const h = heights(x, y);
        asList.addTerrainTile!(x, y, h);
        asNumbers.addTerrainTile!(
          x,
          y,
          Float64Array.from(h, (v) => v ?? NaN),
        );
      }
      const a = asList.build(railway, null);
      const b = asNumbers.build(railway, null);
      expect(b.issues).toEqual(a.issues);
      expect(b.tracks).toEqual(a.tracks);
      expect(a.issues.some((i) => i.msg?.key.startsWith("rail.terrain."))).toBe(true);
    } finally {
      asList.dispose();
      asNumbers.dispose();
    }
  });

  it("knows a tile by its numbers: the same heights the same, any other height another", () => {
    const h = Float64Array.of(1, 2, NaN, 4);
    expect(terrainValuesToken(1, 2, h)).toBe(terrainValuesToken(1, 2, Float64Array.of(1, 2, NaN, 4)));
    expect(terrainValuesToken(1, 2, h)).not.toBe(terrainValuesToken(1, 2, Float64Array.of(1, 2, 3, 4)));
    expect(terrainValuesToken(1, 2, h)).not.toBe(
      terrainValuesToken(1, 2, Float64Array.of(1, 2, NaN, 4.000001)),
    );
    expect(terrainValuesToken(1, 2, h)).not.toBe(terrainValuesToken(2, 1, h));
    // A view into a larger buffer is read from its own place.
    const big = Float64Array.of(9, 1, 2, NaN, 4);
    expect(terrainValuesToken(1, 2, big.subarray(1))).toBe(terrainValuesToken(1, 2, h));
  });
});
