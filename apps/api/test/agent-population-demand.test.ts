import { describe, expect, it } from "vitest";
import { AnalysisService } from "../src/agents/analysis.service";
import { NetworkService, type TileSource } from "../src/agents/network.service";
import { EMPTY_DOC, type ScenarioDoc } from "../src/agents/scenario";
import type { Lattice } from "../src/population/lattice";
import { latticePoints, type PopulationLayersService } from "../src/population/layers.service";

const tiles: TileSource = {
  tile: async () => "<osm></osm>",
  walkTile: async () => "<osm></osm>",
  destinationTile: async () => JSON.stringify({ destinations: [] }),
};
const AREA: [number, number, number, number] = [7, 50, 7.01, 50.01];
const linked: ScenarioDoc = { ...EMPTY_DOC, project_id: "11111111-1111-4111-8111-111111111111" };

/** A fake layers service whose primary layer gives the points listed (null: no ready layer). */
function layers(points: { lon: number; lat: number; weight: number }[] | null) {
  const asked: string[] = [];
  const fake = {
    primaryPoints: async (projectId: string) => {
      asked.push(projectId);
      return points ? { name: "WorldPop 2025", cellM: 93, points } : null;
    },
  } as unknown as PopulationLayersService;
  return { fake, asked };
}

describe("agent analyses weigh the project's population layer", () => {
  it("keeps the demand points the agent gave", async () => {
    const { fake, asked } = layers([{ lon: 7, lat: 50, weight: 9 }]);
    const a = new AnalysisService(new NetworkService(tiles), fake);
    const d = await a.demandFor(linked, AREA, [{ lon: 7.005, lat: 50.005 }]);
    expect(d).toMatchObject({ source: "given", points: [{ lon: 7.005, lat: 50.005, weight: 1 }] });
    expect(asked).toEqual([]);
  });

  it("uses the residents of the linked project's primary layer", async () => {
    const { fake, asked } = layers([{ lon: 7.001, lat: 50.001, weight: 120 }]);
    const a = new AnalysisService(new NetworkService(tiles), fake);
    const d = await a.demandFor(linked, AREA);
    expect(asked).toEqual([linked.project_id]);
    expect(d.source).toBe("population_layer");
    expect(d.points).toEqual([{ lon: 7.001, lat: 50.001, weight: 120 }]);
    expect(d.label).toContain('"WorldPop 2025"');
  });

  it("falls back to street length, saying why", async () => {
    const network = new NetworkService(tiles);
    const none = await new AnalysisService(network, layers(null).fake).demandFor(linked, AREA);
    expect(none).toMatchObject({ source: "streets", points: null });
    expect(none.note).toContain("no ready population layer");
    const empty = await new AnalysisService(network, layers([]).fake).demandFor(linked, AREA);
    expect(empty.note).toContain("nobody in the study area");
    const unlinked = await new AnalysisService(network, layers([]).fake).demandFor(EMPTY_DOC, AREA);
    expect(unlinked.note).toContain("not linked");
  });
});

describe("population lattice as demand points", () => {
  /** A lattice of cell size `d` over the area with `per` people in every cell. */
  const lattice = (d: number, per: number): Lattice => {
    const nx = Math.ceil((AREA[2] - AREA[0]) / d);
    const ny = Math.ceil((AREA[3] - AREA[1]) / d);
    const people = new Float64Array(nx * ny).fill(per);
    people[0] = 0;
    return { x0: AREA[0], y0: AREA[1], dx: d, dy: d, nx, ny, people };
  };

  it("gives one point per cell with people, at the cell centre", async () => {
    const r = await latticePoints(AREA, 20_000, async (d) => lattice(d, 5));
    // 0.01° at 3 arc seconds: 12 × 12 cells, the first empty.
    expect(r.points).toHaveLength(143);
    expect(r.points[0]).toEqual({ lon: AREA[0] + 1.5 / 1200, lat: AREA[1] + 0.5 / 1200, weight: 5 });
    expect(r.cellM).toBe(93);
  });

  it("uses larger cells when the area would give too many points", async () => {
    const sizes: number[] = [];
    const r = await latticePoints(AREA, 40, async (d) => (sizes.push(d), lattice(d, 1)));
    expect(r.points.length).toBeLessThanOrEqual(40);
    expect(sizes[0]).toBeCloseTo(2 / 1200, 9);
  });
});
