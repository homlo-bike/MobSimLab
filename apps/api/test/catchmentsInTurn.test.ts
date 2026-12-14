import { describe, expect, it } from "vitest";
import { BenefitsService } from "../src/benefits/benefits.service";
import type { PopulationService } from "../src/population/population.service";

/** A square ring of `side` degrees with its south-west corner at `lon`, `lat`. */
const ring = (lon: number, lat: number, side = 0.01): [number, number][] => [
  [lon, lat],
  [lon + side, lat],
  [lon + side, lat + side],
  [lon, lat + side],
  [lon, lat],
];

describe("catchments over a national railway", () => {
  it("reads a few groups' grids at once and counts each area as before (retest O14)", async () => {
    let running = 0;
    let most = 0;
    const population = {
      grid: async (box: [number, number, number, number]) => {
        running++;
        most = Math.max(most, running);
        await new Promise((r) => setTimeout(r, 5));
        running--;
        // One person per 0.01° cell, over the box.
        const nx = Math.round((box[2] - box[0]) / 0.01);
        const ny = Math.round((box[3] - box[1]) / 0.01);
        return {
          status: "ready",
          grid: { x0: box[0], y0: box[1], dx: 0.01, dy: 0.01, nx, ny, people: new Array(nx * ny).fill(1) },
          source: {
            id: "x",
            name: "X",
            dataset: "d",
            url: "u",
            licence: "l",
            year: 2025,
            countries: [],
            citation: "c",
          },
        };
      },
    } as unknown as PopulationService;
    const service = new BenefitsService(null as never, population, null as never);
    // Ten stations a degree apart: ten groups.
    const areas = Array.from({ length: 10 }, (_, i) => ({ id: `s${i}`, ring: ring(30 + i, 33) }));
    const out = await service.population(areas);
    expect(most).toBeGreaterThan(1);
    expect(most).toBeLessThanOrEqual(4);
    expect(out.failed).toBe(0);
    expect(Object.keys(out.populations)).toHaveLength(10);
    for (const a of areas) expect(out.populations[a.id]).toBeGreaterThan(0);
    expect(out.year).toBe(2025);
  });
});
