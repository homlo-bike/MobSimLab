import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { AccessService } from "../src/agents/access.service";
import { AnalysisService } from "../src/agents/analysis.service";
import {
  MAX_PIECE_TILES,
  MAX_TILES,
  NetworkService,
  tileBox,
  type TileSource,
  walkPieces,
} from "../src/agents/network.service";
import { applyChanges, EMPTY_DOC, type ScenarioDoc } from "../src/agents/scenario";
import { tilesFor } from "../src/street-network/street-network.service";

/** The WebAssembly kernels must be built (tools/wasm/build-api.sh); CI builds them before the tests. */
const WASM = existsSync(join(__dirname, "..", "wasm", "street-routing", "street_routing_wasm.js"));

const LON0 = 36.3;
const LAT0 = 33.5;
const DLAT = 1 / 111_195;
const DLON = 1 / (111_195 * Math.cos((LAT0 * Math.PI) / 180));
const ll = (x: number, y: number): [number, number] => [LON0 + x * DLON, LAT0 + y * DLAT];
const at = (x: number, y: number, weight = 100) => {
  const [lon, lat] = ll(x, y);
  return { lon, lat, weight };
};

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
  let most = 0;
  let asked = new Set<string>();
  const tiles: TileSource = {
    tile: async () => xml,
    walkTile: async (x, y) => {
      asked.add(`${x}/${y}`);
      return xml;
    },
    destinationTile: async () => JSON.stringify({ destinations: [] }),
  };
  const network = new NetworkService(tiles);
  // The most tiles one walk graph loaded.
  const graphOf = (network as unknown as { graphOf: (t: [number, number][], ...a: unknown[]) => unknown })
    .graphOf;
  (network as unknown as { graphOf: unknown }).graphOf = function (
    this: NetworkService,
    t: [number, number][],
    ...a: unknown[]
  ) {
    most = Math.max(most, t.length);
    return graphOf.call(this, t, ...a);
  };
  const analysis = new AnalysisService(network);
  return {
    network,
    analysis,
    access: new AccessService(network, analysis),
    most: () => most,
    asked: () => asked,
    reset: () => {
      most = 0;
      asked = new Set();
    },
  };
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
        headway_min: { peak: 10, off_peak: 20 },
      },
    },
  ] as never);
}

describe("large areas measured in pieces (#M005)", () => {
  it("cuts the tiles into pieces that each load at most the limit and count every tile once", () => {
    const area: [number, number, number, number] = [36.0, 33.0, 36.6, 33.5];
    const wanted = tilesFor(area);
    expect(wanted.length).toBeGreaterThan(MAX_TILES);
    const pieces = walkPieces(area, wanted, 1250);
    expect(pieces.length).toBeGreaterThan(1);
    for (const p of pieces) expect(p.tiles.length).toBeLessThanOrEqual(MAX_TILES);
    // Each wanted tile's centre lies in exactly one core, and its piece loads it and its neighbours.
    for (const [x, y] of wanted) {
      const b = tileBox(x, y);
      // A point of the tile inside the area (an edge tile's centre may lie outside it).
      const c = {
        lon: Math.min(Math.max((b[0] + b[2]) / 2, area[0]), area[2]),
        lat: Math.min(Math.max((b[1] + b[3]) / 2, area[1]), area[3]),
      };
      const holding = pieces.filter(
        (p) => c.lon >= p.core[0] && c.lon <= p.core[2] && c.lat >= p.core[1] && c.lat <= p.core[3],
      );
      expect(holding).toHaveLength(1);
      const loaded = new Set(holding[0]!.tiles.map(([tx, ty]) => `${tx}/${ty}`));
      for (const [dx, dy] of [
        [0, 0],
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ])
        if (wanted.some(([wx, wy]) => wx === x + dx! && wy === y + dy!))
          expect(loaded.has(`${x + dx!}/${y + dy!}`)).toBe(true);
    }
  });

  it("refuses a walk too long for any piece, and an area too large to measure in pieces", () => {
    const area: [number, number, number, number] = [36.0, 33.0, 36.6, 33.5];
    expect(() => walkPieces(area, tilesFor(area), 8000)).toThrow(/A walk of 8000 m reaches more than 64/);
    const country: [number, number, number, number] = [35.6, 32.3, 42.4, 37.3];
    expect(() => walkPieces(country, tilesFor(country), 1250, ", or give demand points")).toThrow(
      new RegExp(
        `needs \\d+ street tiles measured; at most ${MAX_PIECE_TILES}.*set_study_area\\), or give demand points\\.`,
      ),
    );
  });

  it.skipIf(!WASM)(
    "counts destinations in pieces as it does in each town alone",
    async () => {
      const s = services();
      const both = await s.network.route(
        line([
          ["A", 0, 0],
          ["A2", 1400, 0],
          ["B", 70_000, 70_000],
        ]),
      );
      const area = s.analysis.studyArea(both, 1250);
      expect(tilesFor(area).length).toBeGreaterThan(MAX_TILES);
      const grocery = (x: number, y: number) => ({ category: "grocery", lon: ll(x, y)[0], lat: ll(x, y)[1] });
      const destinations = [grocery(300, 0), grocery(1400, 100), grocery(70_300, 70_000)];
      const townA = [at(200, 100), at(-300, 400), at(-1000, -1000), at(900, 900)];
      const demand = [...townA, at(70_100, 69_800), at(35_000, 35_000)];

      const r = await s.access.destinations(both, { mode: "walk", destinations, demand });
      expect(r.pieces).toBeGreaterThan(1);
      expect(s.most()).toBeLessThanOrEqual(MAX_TILES);
      expect(r.notes.join(" ")).toMatch(/measured in \d+ pieces/);
      // Two of town A reach a shop within 15 minutes at 4.5 km/h (1125 m), two do not; the one in town B does;
      // the one between the towns has no street and is left out of the total.
      expect(r.demand_total).toBe(500);
      expect(r.origins_off_network).toBe(1);
      expect(r.categories[0]!.share_reaching_one_pct).toBe(60);
      expect(r.categories[0]!.destinations_found).toBe(3);
      expect(r.destinations_off_network).toEqual({ grocery: 0 });

      // The same counts as town A measured whole, by itself.
      const alone = await s.network.route(
        line([
          ["A", 0, 0],
          ["A2", 1400, 0],
        ]),
      );
      const a = await s.access.destinations(alone, { mode: "walk", destinations, demand: townA });
      expect(a.pieces).toBeUndefined();
      expect(a.demand_total).toBe(400);
      expect(a.categories[0]!.share_reaching_one_pct).toBe(50);
      expect(a.gaps).toEqual({
        ...r.gaps,
        features: r.gaps.features.filter((f) => f.geometry.coordinates[0]! < 37),
      });

      // On foot and by train: the pieces give the walks the journey planner continues, as the whole town does.
      const t = await s.access.destinations(both, { mode: "walk_transit", destinations, demand: townA });
      const ta = await s.access.destinations(alone, { mode: "walk_transit", destinations, demand: townA });
      expect(t.pieces).toBeGreaterThan(0);
      expect(t.categories[0]!.share_reaching_one_pct).toBe(ta.categories[0]!.share_reaching_one_pct);
      expect(t.gaps).toEqual(ta.gaps);

      // Without demand points the street-length stand-in needs every tile of the 100 km box measured.
      await expect(s.access.destinations(both, { mode: "walk", destinations })).rejects.toThrow(
        /or give demand points/,
      );
    },
    120_000,
  );

  it.skipIf(!WASM)(
    "suggests stops in pieces along a line too long to load at once",
    async () => {
      const s = services();
      // Stations at the far corners of the two towns; regional trains stop at least 3 km apart.
      const doc = await s.network.route(
        line([
          ["A", -1400, -1400],
          ["B", 71_400, 71_400],
        ]),
      );
      // One person near each station, one in each town centre: too far on foot from the station.
      const demand = [at(-1300, -1300), at(900, 900), at(69_100, 69_100), at(71_300, 71_300)];
      const r = await s.analysis.suggestStops(doc, 2, { demand });
      expect("pieces" in r && r.pieces).toBeGreaterThan(1);
      expect(s.most()).toBeLessThanOrEqual(MAX_TILES);
      expect(r.streets_loaded).toMatch(/measured in \d+ pieces/);
      expect(r.covered_before_pct).toBe(50);
      expect(r.covered_after_pct).toBe(100);
      expect(r.suggestions).toHaveLength(2);
      expect(r.suggestions.filter((x) => x.lon < LON0 + 0.1)).toHaveLength(1);
    },
    120_000,
  );
});
