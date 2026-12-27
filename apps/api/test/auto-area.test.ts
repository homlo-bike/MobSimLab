import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  areaPolygon,
  MAX_AREA_POLYGONS,
  MAX_POLYGON_POINTS,
  pointInRing,
  polygonsKm2,
} from "../src/projects/area-polygons";
import { autoArea, autoAreaTiles, drawnNetwork } from "../src/projects/auto-area";

type LonLat = [number, number];

const street = (points: { lonlat: LonLat; kind: "via" | "stop" | "end_stop" }[]) => ({
  "street-lines": { lines: [{ name: "1", points: points.map((p) => ({ ...p, name: null })) }] },
});
const inside = (polys: ReturnType<typeof autoArea>, p: LonLat, detail?: "full" | "main") =>
  polys.some((x) => (!detail || x.detail === detail) && pointInRing(p, x.ring));

/** About `m` metres east of a point near Damascus. */
const east = (p: LonLat, m: number): LonLat => [
  p[0] + m / (111_320 * Math.cos((p[1] * Math.PI) / 180)),
  p[1],
];
const A: LonLat = [36.29, 33.51];

describe("the automatic project area", () => {
  it("is empty when nothing is drawn", () => {
    expect(autoArea(drawnNetwork({}))).toEqual([]);
  });

  it("holds a circle round each stop at full detail and a band along the line at main detail", () => {
    const B = east(A, 6000);
    const polys = autoArea(
      drawnNetwork(
        street([
          { lonlat: A, kind: "end_stop" },
          { lonlat: east(A, 3000), kind: "via" },
          { lonlat: B, kind: "end_stop" },
        ]),
      ),
    );
    for (const p of polys) expect(areaPolygon.safeParse(p).success).toBe(true);
    // 900 m from a stop: inside its circle; 1,100 m: not.
    expect(inside(polys, [A[0], A[1] + 900 / 110_574], "full")).toBe(true);
    expect(inside(polys, [A[0], A[1] + 1100 / 110_574], "full")).toBe(false);
    // Halfway along, 400 m off the line: in the band; 600 m: outside the area.
    const mid = east(A, 3000);
    expect(inside(polys, [mid[0], mid[1] + 400 / 110_574], "main")).toBe(true);
    expect(inside(polys, [mid[0], mid[1] + 600 / 110_574])).toBe(false);
    // Two far-apart stops: two circles; the band is one.
    expect(polys.filter((p) => p.detail === "full")).toHaveLength(2);
    expect(polys.filter((p) => p.detail === "main")).toHaveLength(1);
  });

  it("groups stops close together into one outline", () => {
    const polys = autoArea(
      drawnNetwork(
        street([
          { lonlat: A, kind: "stop" },
          { lonlat: east(A, 800), kind: "stop" },
          { lonlat: east(A, 1600), kind: "stop" },
        ]),
      ),
    );
    expect(polys.filter((p) => p.detail === "full")).toHaveLength(1);
  });

  it("shrinks when a station goes, and gives the same polygons for the same network", () => {
    const pts = [
      { lonlat: A, kind: "stop" as const },
      { lonlat: east(A, 5000), kind: "stop" as const },
      { lonlat: east(A, 10000), kind: "stop" as const },
    ];
    const before = autoArea(drawnNetwork(street(pts)));
    expect(autoArea(drawnNetwork(street(pts)))).toEqual(before);
    const after = autoArea(drawnNetwork(street(pts.slice(0, 2))));
    expect(polygonsKm2(after)).toBeLessThan(polygonsKm2(before));
    expect(inside(after, east(A, 10000))).toBe(false);
  });

  it("covers the demand band too when map data is downloaded", () => {
    const net = drawnNetwork(street([{ lonlat: A, kind: "stop" }]));
    const plain = autoArea(net);
    const wide = autoArea(net, { stationM: 1000, lineM: 500, demandM: 2000 });
    expect(inside(plain, [A[0], A[1] + 1500 / 110_574])).toBe(false);
    expect(inside(wide, [A[0], A[1] + 1500 / 110_574], "main")).toBe(true);
  });

  it("uses each depot's middle at the station distance", () => {
    const ring: LonLat[] = [A, east(A, 200), [east(A, 200)[0], A[1] + 0.002], [A[0], A[1] + 0.002], A];
    const polys = autoArea(drawnNetwork({ depots: { depots: [{ boundary: ring }] } }));
    expect(polys).toHaveLength(1);
    expect(polys[0]!.detail).toBe("full");
    expect(inside(polys, [A[0], A[1] - 800 / 110_574])).toBe(true);
  });

  it("stays within the limits of a drawn area however scattered the network is", () => {
    // 120 stops 5 km apart on a grid: more groups than an area may hold.
    const pts = Array.from({ length: 120 }, (_, i) => ({
      lonlat: [36 + (i % 12) * 0.06, 33 + Math.floor(i / 12) * 0.05] as LonLat,
      kind: "stop" as const,
    }));
    const lines = pts.map((p) => ({ name: "x", points: [{ ...p, name: null }] }));
    const polys = autoArea(drawnNetwork({ "street-lines": { lines } }));
    expect(polys.length).toBeLessThanOrEqual(MAX_AREA_POLYGONS);
    for (const p of polys) {
      expect(p.ring.length).toBeLessThanOrEqual(MAX_POLYGON_POINTS);
      expect(areaPolygon.safeParse(p).success).toBe(true);
    }
    // Every stop is still covered, and the groups add little ground: corridors, not hulls, join far-apart stops.
    for (const p of pts) expect(inside(polys, p.lonlat)).toBe(true);
    expect(polygonsKm2(polys)).toBeLessThan(120 * Math.PI * 1.1);
  });

  it("is quick for Syria's national railway, and covers every station", () => {
    const railway = JSON.parse(
      readFileSync(join(__dirname, "../../web/test/fixtures/syria-n1/railway.json"), "utf8"),
    ) as unknown;
    const net = drawnNetwork({ railway });
    expect(net.places.length).toBeGreaterThan(10);
    const t0 = performance.now();
    const polys = autoArea(net);
    const ms = performance.now() - t0;
    expect(ms).toBeLessThan(1000);
    expect(polys.length).toBeGreaterThan(0);
    for (const p of polys) expect(areaPolygon.safeParse(p).success).toBe(true);
    for (const s of net.places) expect(inside(polys, s, "full")).toBe(true);
    // The tiles the downloads would need, each once.
    const tiles = autoAreaTiles(polys);
    expect(new Set(tiles.map((t) => `${t.x}/${t.y}`)).size).toBe(tiles.length);
    expect(tiles.some((t) => t.detail === "full")).toBe(true);
  });

  it("never fails on dense, crossing networks, and still covers every stop", () => {
    // A seeded generator, so a failure can be found again.
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
    for (let n = 0; n < 6; n++) {
      const lines = Array.from({ length: 12 }, () => ({
        name: "x",
        points: Array.from({ length: 15 }, (_, i) => ({
          lonlat: [36.2 + rnd() * 0.2, 33.4 + rnd() * 0.2] as LonLat,
          kind: i % 3 === 0 ? ("stop" as const) : ("via" as const),
          name: null,
        })),
      }));
      const net = drawnNetwork({ "street-lines": { lines } });
      const polys = autoArea(net, { stationM: 1000, lineM: 500, demandM: n % 2 ? 2000 : null });
      expect(polys.length).toBeLessThanOrEqual(MAX_AREA_POLYGONS);
      for (const p of net.places) expect(inside(polys, p)).toBe(true);
    }
  });

  it("holds the whole of each railway track, from station to station and from a switch", () => {
    // Two stations 10 km apart joined by a straight track with no corners between its ends, and a branch from a
    // switch 4 km along it to a free end 5 km north.
    const railway = {
      origin: A,
      stations: [
        { id: 1, x: 0, y: 0 },
        { id: 2, x: 10_000, y: 0 },
      ],
      switches: [{ id: 9, track: 5, s: 4000 }],
      tracks: [
        { id: 5, start: { type: "station", station: 1 }, end: { type: "station", station: 2 }, points: [] },
        { id: 6, start: { type: "switch", switch: 9 }, end: { type: "free", x: 4000, y: 5000 }, points: [] },
      ],
    };
    const net = drawnNetwork({ railway });
    expect(net.lines).toHaveLength(2);
    const polys = autoArea(net);
    const at = (x: number, y: number): LonLat => [
      A[0] + x / (111_320 * Math.cos((A[1] * Math.PI) / 180)),
      A[1] + y / 110_574,
    ];
    // Halfway between the stations, and along the branch.
    expect(inside(polys, at(5000, 0), "main")).toBe(true);
    expect(inside(polys, at(4000, 2500), "main")).toBe(true);
    expect(inside(polys, at(4000, 4900), "main")).toBe(true);
    expect(inside(polys, at(7000, 2500))).toBe(false);
  });

  it("keeps its corners within the latitudes an area may hold", () => {
    const polys = autoArea(drawnNetwork(street([{ lonlat: [10, 84.995], kind: "stop" }])));
    expect(polys.length).toBeGreaterThan(0);
    for (const p of polys) {
      expect(p.ring.every(([, y]) => y <= 85)).toBe(true);
      expect(areaPolygon.safeParse(p).success).toBe(true);
    }
  });

  it("cuts a long, narrow band into polygons that keep its shape, not its convex hull", () => {
    // A winding line 300 km long with the narrowest band (100 m): no outline of it fits 2,000 corners.
    const pts: LonLat[] = [];
    for (let k = 0; k <= 3000; k++) {
      const p = east(A, k * 100);
      pts.push([p[0], p[1] + 0.01 * Math.sin(k / 3)]);
    }
    const polys = autoArea(
      drawnNetwork({
        "street-lines": {
          lines: [{ name: "1", points: pts.map((lonlat) => ({ lonlat, kind: "via", name: null })) }],
        },
      }),
      { stationM: 1000, lineM: 100 },
    );
    for (const p of polys) {
      expect(areaPolygon.safeParse(p).success).toBe(true);
      expect(p.ring.length).toBeLessThanOrEqual(MAX_POLYGON_POINTS);
    }
    expect(polys.length).toBeLessThanOrEqual(MAX_AREA_POLYGONS);
    // About the band's own ground (the line's length by 200 m); its convex hull would be some 660 km².
    let km = 0;
    for (let k = 1; k < pts.length; k++)
      km += Math.hypot(
        (pts[k]![0] - pts[k - 1]![0]) * 111.32 * Math.cos((A[1] * Math.PI) / 180),
        (pts[k]![1] - pts[k - 1]![1]) * 110.574,
      );
    expect(polygonsKm2(polys)).toBeLessThan(km * 0.2 * 1.25);
    for (let k = 0; k <= 3000; k += 37) expect(inside(polys, pts[k]!)).toBe(true);
  });

  it("holds the cargo bike route's start and destination at full detail", () => {
    const B = east(A, 5000);
    const polys = autoArea(drawnNetwork({ "cargo-bike": { start: A, destination: B } }));
    expect(inside(polys, A, "full")).toBe(true);
    expect(inside(polys, B, "full")).toBe(true);
  });
});
