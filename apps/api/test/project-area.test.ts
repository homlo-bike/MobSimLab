import { describe, expect, it, vi } from "vitest";
import { areasQuery } from "../src/benefits/benefits.service";
import { areaBody, ProjectAreaService } from "../src/projects/area.service";
import { areaRoundDrawing, bufferedBox, drawnPoints, joinBoxes } from "../src/projects/project-area";

const square = (x: number, y: number, d: number): [number, number][] => [
  [x, y],
  [x + d, y],
  [x + d, y + d],
  [x, y + d],
  [x, y],
];
describe("project area body", () => {
  it("joins boxes, either of which may be missing", () => {
    expect(joinBoxes(null, null)).toBeNull();
    expect(joinBoxes([0, 0, 1, 1], null)).toEqual([0, 0, 1, 1]);
    expect(joinBoxes([0, 0, 1, 1], [0.5, -1, 2, 0.5])).toEqual([0, -1, 2, 1]);
  });

  it("counts the stops of plugin lines (ferries and other modes) as drawn, as the web app does", () => {
    const docs = {
      "plugin-lines": {
        tools: { ferry: { line: { stops: [{ lonlat: [10, 54] }, { lonlat: [10.4, 54.3] }] } } },
      },
    };
    expect(drawnPoints(docs)).toEqual([
      [10, 54],
      [10.4, 54.3],
    ]);
  });

  it("gives a project saved without an area the box round its drawing, widened by 2 km", () => {
    expect(areaRoundDrawing({}, "Damascus")).toEqual([]);
    const docs = {
      "street-lines": {
        lines: [
          { points: [{ lonlat: [36.2, 33.4] }, { lonlat: [36.5, 33.6] }] },
          { points: [{ lonlat: "x" }] },
        ],
      },
    };
    const [box] = areaRoundDrawing(docs, "  Damascus  ");
    const [w, s, e, n] = bufferedBox([36.2, 33.4, 36.5, 33.6], 2);
    expect(box).toEqual({
      id: "a1",
      name: "Damascus",
      detail: "full",
      ring: [
        [w, s],
        [e, s],
        [e, n],
        [w, n],
        [w, s],
      ],
    });
    expect(n - 33.6).toBeCloseTo(2 / 111.32, 6);
    expect(areaRoundDrawing(docs, " ")[0]!.name).toBe("Project area");
    // Never past the latitudes a polygon may have.
    expect(bufferedBox([0, 84.99, 1, 85], 5)[3]).toBe(85);
  });

  it("accepts the polygons of the area window and queues the imports only when asked to", () => {
    const p = { id: "a1", name: "Aleppo", detail: "full", ring: square(37.1, 36.1, 0.1) };
    expect(areaBody.parse({ polygons: [p] }).import).toBe(false);
    expect(areaBody.parse({ polygons: [p], import: true }).import).toBe(true);
    expect(areaBody.parse({ polygons: [] }).polygons).toEqual([]);
    expect(areaBody.safeParse({ regions: [] }).success).toBe(false);
    expect(
      areaBody.safeParse({ polygons: Array.from({ length: 51 }, (_, i) => ({ ...p, id: `a${i}` })) }).success,
    ).toBe(false);
  });

  it("asks Overpass for states and provinces only for the area picker", () => {
    expect(areasQuery(13.4, 52.5)).toContain('"^([6-9]|1[01])$"');
    expect(areasQuery(13.4, 52.5, true)).toContain('"^([4-9]|1[01])$"');
  });
});

vi.mock("../src/projects/project-area", async (orig) => ({
  ...(await orig<typeof import("../src/projects/project-area")>()),
  projectArea: vi.fn(async () => ({
    bbox: [37, 36, 37.3, 36.3],
    polygons: [],
  })),
}));

describe("queueing the imports when the area is saved", () => {
  const actor = { userId: "u", role: "member", ipHash: null, requestId: null } as never;
  const make = (o: {
    suggested?: "overpass" | "geofabrik";
    osmCovers?: boolean;
    /** The OSM import covers the area but holds more (polygons removed or made smaller since). */
    osmLarger?: boolean;
    demLatest?: string;
    layers?: unknown[];
    demFails?: boolean;
  }) => {
    const geodata = {
      status: vi.fn(async () => ({
        suggestedMethod: o.suggested ?? "overpass",
        osm: {
          coversDrawing: !!o.osmCovers || !!o.osmLarger,
          matchesDrawing: !!o.osmCovers && !o.osmLarger,
          latest: null,
        },
        dem: { coversDrawing: false, latest: o.demLatest ? { status: o.demLatest } : null },
      })),
      startOsm: vi.fn(async () => ({})),
      startDem: vi.fn(async () => {
        if (o.demFails) throw new Error("The project area is too big for an elevation import");
        return {};
      }),
      regions: vi.fn(async () => [{ id: "asia/syria", name: "Syria" }]),
    };
    const population = {
      overview: vi.fn(async () => ({ layers: o.layers ?? [] })),
      startImport: vi.fn(async () => ({})),
    };
    const svc = new ProjectAreaService({} as never, {} as never, geodata as never, population as never);
    return { svc, geodata, population };
  };

  it("queues OSM through Overpass, elevation and WorldPop", async () => {
    const { svc, geodata, population } = make({});
    expect(await svc.queueImports(actor, "p")).toEqual([
      { kind: "osm", status: "queued" },
      { kind: "dem", status: "queued" },
      { kind: "population", status: "queued" },
    ]);
    expect(geodata.startOsm).toHaveBeenCalledWith(actor, "p", { method: "overpass", planned: false });
    expect(population.startImport).toHaveBeenCalledWith(
      actor,
      "p",
      { source: "worldpop", confidence: "medium" },
      {},
    );
  });

  it("uses the smallest Geofabrik region for large areas and skips what is already there", async () => {
    const { svc, geodata, population } = make({
      suggested: "geofabrik",
      demLatest: "running",
      layers: [{ status: "ready", kind: "grid", source: "upload", coverage: [36, 35, 38, 37], options: {} }],
    });
    const out = await svc.queueImports(actor, "p");
    expect(geodata.startOsm).toHaveBeenCalledWith(actor, "p", {
      method: "geofabrik",
      region: "asia/syria",
      planned: false,
    });
    expect(out.map((x) => x.status)).toEqual(["queued", "current", "current"]);
    expect(geodata.startDem).not.toHaveBeenCalled();
    expect(population.startImport).not.toHaveBeenCalled();
  });

  it("downloads a smaller area again, so the data follows the polygons both ways", async () => {
    const { svc, geodata } = make({ osmLarger: true });
    const out = await svc.queueImports(actor, "p");
    expect(out[0]).toEqual({ kind: "osm", status: "queued" });
    expect(geodata.startOsm).toHaveBeenCalled();
  });

  const worldpop = (o: Record<string, unknown> = {}) => ({
    id: "l1",
    status: "ready",
    kind: "grid",
    source: "worldpop",
    name: "WorldPop 2024",
    confidence: "medium",
    referenceYear: 2024,
    coverage: [36, 35, 38, 37],
    options: { year: 2024, bbox: [36, 35, 38, 37] },
    ...o,
  });

  it("replaces the WorldPop layer of a larger area by one for the smaller area, for the same year", async () => {
    const { svc, population } = make({ osmCovers: true, layers: [worldpop()] });
    expect((await svc.queueImports(actor, "p"))[2]).toEqual({ kind: "population", status: "queued" });
    expect(population.startImport).toHaveBeenCalledWith(
      actor,
      "p",
      { source: "worldpop", confidence: "medium", year: 2024 },
      { replaces: "l1" },
    );
  });

  it("keeps the WorldPop layer that holds exactly the area", async () => {
    const box = [37, 36, 37.3, 36.3];
    const { svc, population } = make({
      osmCovers: true,
      layers: [worldpop({ coverage: box, options: { year: 2024, bbox: box, auto: true } })],
    });
    expect((await svc.queueImports(actor, "p"))[2]).toEqual({ kind: "population", status: "current" });
    expect(population.startImport).not.toHaveBeenCalled();
  });

  it("keeps layers the planner imported or uploaded when the area gets smaller", async () => {
    const { svc, population } = make({
      osmCovers: true,
      layers: [
        // Imported in the GIS tab, renamed, or uploaded: not the area's own download.
        worldpop({ options: { year: 2024, bbox: [36, 35, 38, 37], auto: false } }),
        worldpop({ id: "l2", name: "Census 2024" }),
        worldpop({ id: "l3", source: "upload", options: {} }),
      ],
    });
    expect((await svc.queueImports(actor, "p"))[2]).toEqual({ kind: "population", status: "current" });
    expect(population.startImport).not.toHaveBeenCalled();
  });

  it("waits for a population import under way before replacing anything", async () => {
    const { svc, population } = make({
      osmCovers: true,
      layers: [worldpop(), worldpop({ id: "l4", status: "importing" })],
    });
    expect((await svc.queueImports(actor, "p"))[2]).toEqual({ kind: "population", status: "current" });
    expect(population.startImport).not.toHaveBeenCalled();
  });

  it("says why an import could not start and still starts the others", async () => {
    const { svc } = make({ osmCovers: true, demFails: true });
    expect(await svc.queueImports(actor, "p")).toEqual([
      { kind: "osm", status: "current" },
      { kind: "dem", status: "failed", reason: "The project area is too big for an elevation import" },
      { kind: "population", status: "queued" },
    ]);
  });
});
