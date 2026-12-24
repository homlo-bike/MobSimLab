import { describe, expect, it, vi } from "vitest";
import { CELL_DEG } from "../src/gateway/worldpop.client";
import { type Lattice, latticeOver } from "../src/population/lattice";
import { cellsOutside, fillCells, layerCoverage } from "../src/population/outside-layer";
// vi.mock below is hoisted above the imports, so the service reads the layer it gives.
import { PopulationService } from "../src/population/population.service";

// The layer's lattice as the database would give it: set per test.
const stored = vi.hoisted(() => ({ fill: (() => {}) as (l: Lattice) => void }));
vi.mock("../src/population/lattice", async (load) => {
  const real = await load<typeof import("../src/population/lattice")>();
  return {
    ...real,
    layerLattice: async (_db: unknown, _id: string, b: [number, number, number, number], d: number) => {
      const l = real.latticeOver(b, d);
      stored.fill(l);
      return l;
    },
  };
});

type Bbox = [number, number, number, number];
const ring = (b: Bbox) => [
  [b[0], b[1]],
  [b[2], b[1]],
  [b[2], b[3]],
  [b[0], b[3]],
  [b[0], b[1]],
];
/** The project area the layer was imported for: the west half of the box asked for. */
const AREA: Bbox = [6.1, 49.6, 6.11, 49.61];
const BOX: Bbox = [6.1, 49.6, 6.12, 49.61];

/** A database that answers the primary layer query with one layer row. */
function dbWith(row: Record<string, unknown> | undefined) {
  const q = {
    select: () => q,
    where: () => q,
    executeTakeFirst: async () => row,
  };
  return { selectFrom: () => q } as never;
}

/** The service over that database, with a live grid of `perCell` people in every cell. */
function serviceWith(row: Record<string, unknown> | undefined, perCell: number) {
  const svc = new PopulationService({} as never, {} as never, dbWith(row));
  const grid = vi.spyOn(svc, "grid").mockImplementation(async (b) => {
    const l = latticeOver(b, CELL_DEG);
    return {
      status: "ready",
      grid: { ...l, people: Array.from(l.people, () => perCell) },
      source: {
        id: "worldpop_r2025a",
        name: "WorldPop",
        dataset: "WorldPop",
        url: "",
        licence: "CC BY 4.0",
        year: 2025,
        countries: ["LUX"],
        citation: "",
      },
    };
  });
  return { svc, grid };
}

const layerRow = (options: Record<string, unknown>, box: Bbox | null) => ({
  id: "L1",
  name: "WorldPop 2020 (project area)",
  source: "worldpop",
  source_url: "",
  licence: "CC BY 4.0",
  reference_year: 2020,
  citation: "",
  options,
  coverage_box: box ? JSON.stringify({ type: "Polygon", coordinates: [ring(box)] }) : null,
});

/** A layer of 2 people in each cell whose centre lies in the area, none elsewhere (an import cut to it). */
const twoInArea = (l: {
  x0: number;
  y0: number;
  dx: number;
  nx: number;
  ny: number;
  people: Float64Array;
}) => {
  for (let j = 0; j < l.ny; j++)
    for (let i = 0; i < l.nx; i++) {
      const x = l.x0 + (i + 0.5) * l.dx;
      const y = l.y0 + (j + 0.5) * l.dx;
      if (x > AREA[0] && x < AREA[2] && y > AREA[1] && y < AREA[3]) l.people[j * l.nx + i] = 2;
    }
};

describe("people outside a project's population layer", () => {
  it("counts the cells past the layer's area from the live grid, not as nobody", async () => {
    stored.fill = twoInArea;
    const { svc } = serviceWith(layerRow({ polygons: [{ ring: ring(AREA) }] }, AREA), 0.5);
    const a = await svc.gridFor(BOX, "p1");
    if (a.status !== "ready") throw new Error(a.status);
    const people = a.grid.people;
    const half = people.length / 2;
    // The layer's half keeps its 2 a cell; the other half has WorldPop's 0.5, not 0.
    expect(people.filter((v) => v === 2)).toHaveLength(half);
    expect(people.filter((v) => v === 0.5)).toHaveLength(half);
    expect(a.source).toMatchObject({ id: "layer:L1", name: "WorldPop 2020 (project area)" });
    expect(a.source.outside).toMatchObject({ id: "worldpop_r2025a", year: 2025, countries: ["LUX"] });
    expect(a.source.outside!.people).toBe(Math.round(half * 0.5));
  });

  it("asks nothing live when the layer covers the whole box", async () => {
    stored.fill = twoInArea;
    const { svc, grid } = serviceWith(layerRow({ polygons: [{ ring: ring(AREA) }] }, AREA), 0.5);
    const a = await svc.gridFor(AREA, "p1");
    if (a.status !== "ready") throw new Error(a.status);
    expect(grid).not.toHaveBeenCalled();
    expect(a.source.outside).toBeUndefined();
    expect(a.grid.people.every((v) => v === 2)).toBe(true);
  });

  it("keeps the layer alone when the live grid cannot answer", async () => {
    stored.fill = twoInArea;
    const { svc, grid } = serviceWith(layerRow({ polygons: [{ ring: ring(AREA) }] }, AREA), 0.5);
    grid.mockResolvedValue({ status: "unavailable", reason: "WorldPop is down" });
    const a = await svc.gridFor(BOX, "p1");
    if (a.status !== "ready") throw new Error(a.status);
    expect(a.source.outside).toBeUndefined();
    expect(a.grid.people.filter((v: number) => v === 0)).toHaveLength(a.grid.people.length / 2);
  });

  it("waits only briefly for the live grid, and says when it is still downloading", async () => {
    stored.fill = twoInArea;
    const { svc, grid } = serviceWith(layerRow({ polygons: [{ ring: ring(AREA) }] }, AREA), 0.5);
    grid.mockResolvedValue({
      status: "loading",
      reason: "downloading",
      countries: ["LUX"],
      progress: { receivedBytes: 1, totalBytes: 2 },
    });
    const a = await svc.gridFor(BOX, "p1", 60_000);
    if (a.status !== "ready") throw new Error(a.status);
    expect(grid).toHaveBeenCalledWith(BOX, 2_000);
    expect(a.source.outside).toBeUndefined();
    expect(a.source.outsidePending).toBe(true);
  });

  it("uses the coverage box of an uploaded layer, and nothing for a layer without coverage", async () => {
    stored.fill = twoInArea;
    const box = serviceWith(layerRow({}, AREA), 0.5);
    const a = await box.svc.gridFor(BOX, "p1");
    expect(a.status === "ready" && a.source.outside?.people).toBeGreaterThan(0);
    const none = serviceWith(layerRow({}, null), 0.5);
    const b = await none.svc.gridFor(BOX, "p1");
    expect(none.grid).not.toHaveBeenCalled();
    expect(b.status === "ready" && b.source.outside).toBeUndefined();
  });

  it("falls back to the live grid when the project has no primary layer", async () => {
    const { svc, grid } = serviceWith(undefined, 0.5);
    const a = await svc.gridFor(BOX, "p1");
    expect(grid).toHaveBeenCalledOnce();
    expect(a.status === "ready" && a.source.id).toBe("worldpop_r2025a");
  });
});

describe("what a layer covers", () => {
  it("is the import's polygons, else its box, else every place", () => {
    const tri = [
      [0, 0],
      [2, 0],
      [0, 2],
      [0, 0],
    ];
    const byPolygon = layerCoverage([{ ring: tri }], [0, 0, 2, 2])!;
    expect(byPolygon(0.5, 0.5)).toBe(true);
    // Inside the box, outside the triangle.
    expect(byPolygon(1.8, 1.8)).toBe(false);
    const byBox = layerCoverage(undefined, [0, 0, 2, 2])!;
    expect(byBox(1.8, 1.8)).toBe(true);
    expect(byBox(2.5, 1)).toBe(false);
    expect(layerCoverage([], null)).toBeNull();
  });

  it("leaves the people a layer spreads past its edge, and scales a coarser live grid", () => {
    const grid = { x0: 0, y0: 0, dx: 1, dy: 1, nx: 3, ny: 1, people: [5, 1, 0] };
    const holds = (x: number) => x < 1;
    // Cell 1 lies outside but holds the layer's own people; only cell 2 is empty.
    const cells = cellsOutside(grid, holds);
    expect(cells).toEqual([2]);
    const live = { x0: 0, y0: 0, dx: 2, dy: 2, nx: 2, ny: 1, people: [8, 12] };
    expect(fillCells(grid, cells, live)).toBe(3);
    expect(grid.people).toEqual([5, 1, 3]);
  });
});
