import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { AnalysisService } from "../src/agents/analysis.service";
import { MAX_TILES, nearStopsNote, NetworkService, type TileSource } from "../src/agents/network.service";
import { applyChanges, EMPTY_DOC, type ScenarioDoc } from "../src/agents/scenario";
import { tilesFor } from "../src/street-network/street-network.service";

/** The WebAssembly kernels must be built (tools/wasm/build-api.sh); CI builds them before the tests. */
const WASM = existsSync(join(__dirname, "..", "wasm", "street-routing", "street_routing_wasm.js"));

const LON0 = 36.3;
const LAT0 = 33.5;
const DLAT = 1 / 111_195;
const DLON = 1 / (111_195 * Math.cos((LAT0 * Math.PI) / 180));
const ll = (x: number, y: number): [number, number] => [LON0 + x * DLON, LAT0 + y * DLAT];

/** Residential streets every 100 m, 1.5 km to each side of a point given in metres from the origin. */
function gridXml(cx: number, cy: number, first: number): string {
  const n = 15;
  const id = (i: number, j: number) => first + (i + n) * 100 + (j + n);
  let xml = "";
  for (let i = -n; i <= n; i++)
    for (let j = -n; j <= n; j++) {
      const [lon, lat] = ll(cx + i * 100, cy + j * 100);
      xml += `<node id="${id(i, j)}" lat="${lat}" lon="${lon}"/>`;
    }
  let w = first;
  for (let i = -n; i <= n; i++)
    for (const nodes of [
      Array.from({ length: 2 * n + 1 }, (_, j) => id(j - n, i)),
      Array.from({ length: 2 * n + 1 }, (_, j) => id(i, j - n)),
    ])
      xml += `<way id="${w++}">${nodes.map((x) => `<nd ref="${x}"/>`).join("")}<tag k="highway" v="residential"/></way>`;
  return xml;
}

/** Two towns 100 km apart, each a street grid round its station, and nothing between them. */
function services() {
  const xml = `<osm>${gridXml(0, 0, 1)}${gridXml(70_000, 70_000, 1_000_000)}</osm>`;
  const asked = new Set<string>();
  const tiles: TileSource = {
    tile: async () => xml,
    walkTile: async (x, y) => {
      asked.add(`${x}/${y}`);
      return xml;
    },
    destinationTile: async () => JSON.stringify({ destinations: [] }),
  };
  const network = new NetworkService(tiles);
  return { network, analysis: new AnalysisService(network), asked };
}

function line(stops: [string, number, number][]): ScenarioDoc {
  return applyChanges(EMPTY_DOC, [
    ...stops.map(([id, x, y]) => {
      const [lon, lat] = ll(x, y);
      return { op: "add_stop" as const, stop: { id, name: id, lon, lat } };
    }),
    {
      op: "add_line",
      line: {
        id: "R1",
        name: "R1",
        mode: "regional_rail",
        stop_ids: stops.map((s) => s[0]),
        headway_min: { peak: 60, off_peak: 120 },
      },
    },
  ] as never);
}

const people = [
  [200, 100],
  [-300, 400],
  [900, 900],
  [70_100, 69_800],
  [35_000, 35_000],
].map(([x, y]) => {
  const [lon, lat] = ll(x!, y!);
  return { lon, lat, weight: 100 };
});

describe("street analyses for a long corridor (#345)", () => {
  it("says in the result that only the streets near the stops were loaded", () => {
    expect(nearStopsNote(null, 1250)).toBeNull();
    expect(nearStopsNote({ loaded: 8, of: 1764 }, 1250)).toMatch(
      /spans 1764 street tiles.*within 1550 m of the stops only \(8 tiles\).*not of the whole area/,
    );
  });

  it.skipIf(!WASM)(
    "loads the streets within walking reach of the stops, and measures the walks as with the whole area",
    async () => {
      const { network, analysis, asked } = services();
      const doc = await network.route(
        line([
          ["A", 0, 0],
          ["B", 70_000, 70_000],
        ]),
      );
      const whole = tilesFor(analysis.studyArea(doc, 1250)).length;
      expect(whole).toBeGreaterThan(MAX_TILES);

      const r = await analysis.coverage(doc, { preset: "walk_minutes", demand: people });
      // A handful of tiles round each station instead of the box round both.
      expect(asked.size).toBeLessThanOrEqual(18);
      expect(asked.size).toBeLessThan(whole / 20);
      expect(r.streets_loaded).toMatch(/spans 1\d\d\d street tiles/);
      // Three people within 15 minutes of a station (two at A, one at B); the one 1.8 km on foot from A and
      // the one half-way along the line are not, and both still count in the total.
      expect(r.demand_total).toBe(500);
      expect(r.demand_covered).toBe(300);

      // The same walks as with each town analysed by itself, whole.
      const a = await analysis.coverage(line([["A", 0, 0]]), {
        preset: "walk_minutes",
        demand: people.slice(0, 3),
      });
      expect(a.streets_loaded).toBeUndefined();
      expect(a.demand_covered).toBe(200);
      const b = await analysis.coverage(line([["B", 70_000, 70_000]]), {
        preset: "walk_minutes",
        demand: people.slice(3, 4),
      });
      expect(b.demand_covered).toBe(100);
    },
    60_000,
  );

  it.skipIf(!WASM)("still loads a small area whole", async () => {
    const { analysis, asked } = services();
    const doc = line([
      ["A", 0, 0],
      ["C", 800, 0],
    ]);
    const r = await analysis.coverage(doc, { preset: "walk_minutes", demand: people.slice(0, 3) });
    expect(r.streets_loaded).toBeUndefined();
    expect(asked.size).toBe(tilesFor(r.study_area as [number, number, number, number]).length);
  });

  it("names both counts when even the tiles near the stops are too many", async () => {
    const { network } = services();
    // 40 stops 5 km apart on a diagonal: about four tiles each, none shared.
    const stops = Array.from({ length: 40 }, (_, i) => {
      const [lon, lat] = ll(i * 5000, i * 5000);
      return { lon, lat };
    });
    const bbox: [number, number, number, number] = [
      LON0 - 0.1,
      LAT0 - 0.1,
      stops[39]!.lon + 0.1,
      stops[39]!.lat + 0.1,
    ];
    await expect(network.walkGraphNear(bbox, stops, 1250)).rejects.toThrow(
      /needs \d+ street tiles, and \d+ of them lie within walking reach of a stop; at most 64/,
    );
  });
});
