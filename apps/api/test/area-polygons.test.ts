import { describe, expect, it } from "vitest";
import {
  AreaIndex,
  type AreaPolygon,
  areaPolygon,
  areaPolygons,
  areaTiles,
  BYTES_PER_TILE,
  closeRing,
  AreaTooLargeError,
  checkAreaTiles,
  estimateArea,
  largestPolygon,
  pointInRing,
  polygonsCover,
  polygonsKm2,
  polygonsGeoJson,
  ringAreaKm2,
  ringMeetsBox,
  storedPolygons,
  tileBox,
  tileOf,
} from "../src/projects/area-polygons";

const square = (x: number, y: number, d: number): [number, number][] => [
  [x, y],
  [x + d, y],
  [x + d, y + d],
  [x, y + d],
  [x, y],
];
const e = (p: AreaPolygon) => areaTiles([p]).length;
const poly = (id: string, ring: [number, number][], detail: "full" | "main" = "full"): AreaPolygon => ({
  id,
  name: id,
  detail,
  ring,
});

describe("project area polygons (large-area projects, step 1)", () => {
  it("closes rings and works out their area on the sphere", () => {
    expect(
      closeRing([
        [0, 0],
        [1, 0],
        [1, 1],
      ]),
    ).toEqual([
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 0],
    ]);
    expect(closeRing(square(0, 0, 1))).toHaveLength(5);
    // 0.1° × 0.1° at Damascus (33.5° N): 11.13 km × 9.28 km ≈ 103 km².
    expect(ringAreaKm2(square(36.25, 33.45, 0.1))).toBeCloseTo(103.3, 0);
    // The direction of the ring does not matter.
    expect(ringAreaKm2([...square(36.25, 33.45, 0.1)].reverse())).toBeCloseTo(103.3, 0);
  });

  it("finds the largest polygon, which decides whether Overpass is used (each polygon up to the limit)", () => {
    // Three corridors of about 103 km² each: 310 km² together, the largest 103 km².
    const corridors = [0, 1, 2].map((i) => ({ name: `C${i}`, ring: square(36.25 + i * 0.2, 33.45, 0.1) }));
    const big = { name: "Big", ring: square(36.25, 34, 0.2) };
    expect(largestPolygon(corridors)!.km2).toBeCloseTo(103.3, 0);
    expect(largestPolygon([...corridors, big])).toMatchObject({ name: "Big" });
    expect(largestPolygon([...corridors, big])!.km2).toBeGreaterThan(400);
    expect(largestPolygon([])).toBeNull();
  });

  it("accepts polygons as the area window sends them and refuses broken ones", () => {
    const ok = areaPolygon.parse({
      id: "a1",
      name: " Homs ",
      detail: "full",
      ring: square(36.7, 34.7, 0.1).slice(0, 4),
    });
    expect(ok.name).toBe("Homs");
    expect(ok.ring).toHaveLength(5);
    expect(
      areaPolygon.safeParse({ id: "a1", name: "x", detail: "some", ring: square(0, 0, 1) }).success,
    ).toBe(false);
    expect(
      areaPolygon.safeParse({ id: "x1", name: "x", detail: "full", ring: square(0, 0, 1) }).success,
    ).toBe(false);
    // Three points on a line enclose nothing.
    expect(
      areaPolygon.safeParse({
        id: "a1",
        name: "x",
        detail: "full",
        ring: [
          [0, 0],
          [1, 1],
          [2, 2],
        ],
      }).success,
    ).toBe(false);
    expect(areaPolygons.safeParse([poly("a1", square(0, 0, 1)), poly("a1", square(2, 2, 1))]).success).toBe(
      false,
    );
    expect(storedPolygons([poly("a1", square(0, 0, 1)), { id: "a2" }, null])).toHaveLength(1);
  });

  it("finds the tiles a polygon touches, not the box round it", () => {
    // A thin diagonal corridor touches far fewer tiles than its box holds.
    const corridor: [number, number][] = [
      [36.29, 33.5],
      [37.16, 36.19],
      [37.18, 36.2],
      [36.31, 33.51],
      [36.29, 33.5],
    ];
    const tiles = areaTiles([poly("a1", corridor, "main")]);
    const [x0, y1] = tileOf([36.29, 33.5], 14);
    const [x1, y0] = tileOf([37.18, 36.2], 14);
    const boxTiles = (x1 - x0 + 1) * (y1 - y0 + 1);
    expect(tiles.length).toBeGreaterThan(100);
    expect(tiles.length).toBeLessThan(boxTiles / 20);
    expect(tiles.every((t) => t.detail === "main")).toBe(true);
  });

  it("finds the same tiles as testing every tile of the box, also for odd shapes", () => {
    // What areaTiles found before it worked row by row: each tile of the box tested on its own.
    const byBox = (ring: [number, number][], z: number) => {
      const [x0, y1] = tileOf([Math.min(...ring.map((p) => p[0])), Math.min(...ring.map((p) => p[1]))], z);
      const [x1, y0] = tileOf([Math.max(...ring.map((p) => p[0])), Math.max(...ring.map((p) => p[1]))], z);
      const out: string[] = [];
      for (let y = y0; y <= y1; y++)
        for (let x = x0; x <= x1; x++) if (ringMeetsBox(ring, tileBox(x, y, z))) out.push(`${x}/${y}`);
      return out.sort();
    };
    let seed = 3;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
    for (let k = 0; k < 40; k++) {
      // A star-shaped ring with 3 to 30 corners round Homs, some sides crossing others.
      const corners = 3 + Math.floor(rnd() * 28);
      const ring: [number, number][] = [];
      for (let i = 0; i < corners; i++) {
        const a = (i / corners) * 2 * Math.PI + (k % 3 === 0 ? rnd() * 3 : 0);
        const r = 0.005 + rnd() * 0.06;
        ring.push([36.72 + r * Math.cos(a), 34.73 + r * Math.sin(a)]);
      }
      ring.push(ring[0]!);
      const z = k % 2 ? 14 : 12;
      const got = areaTiles([poly("a1", ring)], z)
        .map((t) => `${t.x}/${t.y}`)
        .sort();
      expect(got, `ring ${k}`).toEqual(byBox(ring, z));
    }
  });

  it("estimates a national area of 50 polygons quickly", () => {
    // Syria, 15 Dec: a corridor round the railways (main detail) and 49 station circles (full) took 20 to 40 s.
    const spine: [number, number][] = [
      [36.3, 33.5],
      [36.7, 34.7],
      [37.1, 36.2],
      [38.0, 35.9],
      [40.1, 35.3],
      [41.2, 37.0],
    ];
    const left: [number, number][] = [];
    const right: [number, number][] = [];
    for (let i = 0; i + 1 < spine.length; i++) {
      const [a, b] = [spine[i]!, spine[i + 1]!];
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const [nx, ny] = [(-(b[1] - a[1]) / l) * 0.04, ((b[0] - a[0]) / l) * 0.04];
      for (let k = 0; k < 25; k++) {
        const [x, y] = [a[0] + ((b[0] - a[0]) * k) / 25, a[1] + ((b[1] - a[1]) * k) / 25];
        left.push([x + nx, y + ny]);
        right.push([x - nx, y - ny]);
      }
    }
    const corridor = [...left, ...right.reverse()];
    corridor.push(corridor[0]!);
    const stations = Array.from({ length: 49 }, (_, i) => {
      const [x, y] = [36.3 + (i % 7) * 0.7, 33.5 + Math.floor(i / 7) * 0.5];
      const ring: [number, number][] = Array.from({ length: 24 }, (_, k) => [
        x + 0.03 * Math.cos((k / 24) * 2 * Math.PI),
        y + 0.025 * Math.sin((k / 24) * 2 * Math.PI),
      ]);
      ring.push(ring[0]!);
      return poly(`a${i + 1}`, ring);
    });
    const area = [poly("a0", corridor, "main"), ...stations];
    const t = performance.now();
    const est = estimateArea(area, 1000, area);
    expect(performance.now() - t).toBeLessThan(3000);
    expect(est.tiles.full + est.tiles.main).toBe(areaTiles(area).length);
    expect(est.tiles.full).toBeGreaterThan(500);
    expect(est.added).toEqual({ tiles: 0, bytes: 0 });
  });

  it("estimates an area round the world by counting its tiles, and refuses to list them", () => {
    const world = poly("a1", [
      [-180, -85],
      [180, -85],
      [180, 85],
      [-180, 85],
      [-180, -85],
    ]);
    const t = performance.now();
    const est = estimateArea([world], 5000, [world], { preview: true });
    expect(performance.now() - t).toBeLessThan(3000);
    // Every column, and every row but the few between 85° and the map's edge at 85.05°.
    expect(est.tiles.full).toBeGreaterThan(16_384 * 16_300);
    expect(est.tiles.full).toBeLessThanOrEqual(16_384 * 16_384);
    expect(est.overLimit).toBe(true);
    expect(est.added).toEqual({ tiles: 0, bytes: 0 });
    expect(() => areaTiles([world])).toThrow(AreaTooLargeError);
    expect(() => checkAreaTiles([world])).toThrow(/more than 1,000,000 map tiles/);
    expect(() => checkAreaTiles([poly("a1", square(36, 33, 1))])).not.toThrow();
  });

  it("refuses an area whose sides cross millions of tile rows", () => {
    const zigzag: [number, number][] = Array.from({ length: 1999 }, (_, i) => [i * 0.01, i % 2 ? 84 : -84]);
    zigzag.push(zigzag[0]!);
    const t = performance.now();
    expect(() => estimateArea([poly("a1", zigzag)], 5000)).toThrow(AreaTooLargeError);
    expect(performance.now() - t).toBeLessThan(500);
  });

  it("counts an edited area of overlapping polygons as listing their tiles does", () => {
    const now = [
      poly("a1", square(36.2, 33.4, 0.3), "main"),
      poly("a2", square(36.3, 33.5, 0.1), "full"),
      poly("a3", square(36.45, 33.35, 0.2), "full"),
    ];
    const had = [
      poly("a1", square(36.25, 33.45, 0.12), "main"),
      poly("a2", square(36.5, 33.4, 0.05), "full"),
      poly("a3", square(36.1, 33.3, 0.15), "full"),
    ];
    const est = estimateArea(now, 1000, had);
    const tiles = areaTiles(now);
    expect(est.tiles.full).toBe(tiles.filter((t) => t.detail === "full").length);
    expect(est.tiles.main).toBe(tiles.filter((t) => t.detail === "main").length);
    const held = new Map(areaTiles(had).map((t) => [`${t.x}/${t.y}`, t.detail]));
    const fresh = tiles.filter((t) => {
      const d = held.get(`${t.x}/${t.y}`);
      return !d || (d === "main" && t.detail === "full");
    });
    expect(est.added).toEqual({
      tiles: fresh.length,
      bytes: fresh.reduce((s, t) => s + BYTES_PER_TILE[t.detail], 0),
    });
  });

  it("holds a tile at the highest detail of the polygons touching it", () => {
    const city = poly("a1", square(36.25, 33.45, 0.05), "full");
    const corridor = poly("a2", square(36.27, 33.47, 0.2), "main");
    const tiles = areaTiles([corridor, city]);
    const full = new Set(areaTiles([city]).map((t) => `${t.x}/${t.y}`));
    for (const t of tiles) expect(t.detail).toBe(full.has(`${t.x}/${t.y}`) ? "full" : "main");
  });

  it("tests rings against boxes and points against rings", () => {
    const ring = square(0, 0, 1);
    expect(pointInRing([0.5, 0.5], ring)).toBe(true);
    expect(pointInRing([1.5, 0.5], ring)).toBe(false);
    expect(ringMeetsBox(ring, [0.2, 0.2, 0.3, 0.3])).toBe(true); // box inside the ring
    expect(ringMeetsBox(ring, [-1, -1, 2, 2])).toBe(true); // ring inside the box
    expect(ringMeetsBox(ring, [0.5, -1, 0.6, 2])).toBe(true); // edges cross
    expect(ringMeetsBox(ring, [2, 2, 3, 3])).toBe(false);
    const [w, s, e, n] = tileBox(9867, 6451, 14);
    expect(e - w).toBeCloseTo(360 / 2 ** 14, 9);
    expect(n).toBeGreaterThan(s);
    expect(tileOf([(w + e) / 2, (s + n) / 2], 14)).toEqual([9867, 6451]);
  });

  it("estimates the map data and checks it against the limit", () => {
    const city = poly("a1", square(36.25, 33.45, 0.1));
    const e = estimateArea([city], 1000);
    expect(e.tiles.main).toBe(0);
    expect(e.bytes).toBe(e.tiles.full * BYTES_PER_TILE.full);
    expect(e.areaKm2).toBeCloseTo(103.3, 0);
    expect(e.polygons).toEqual([{ id: "a1", areaKm2: e.areaKm2, bytes: e.bytes }]);
    expect(e.overLimit).toBe(false);
    expect(estimateArea([city], 1).overLimit).toBe(true);
    // The same land as a main-roads corridor holds a fraction of the data.
    expect(estimateArea([{ ...city, detail: "main" }]).bytes).toBeLessThan(e.bytes / 10);
  });

  it("says what an edited area adds to the saved one", () => {
    const city = poly("a1", square(36.25, 33.45, 0.1));
    const tartus = poly("a2", square(35.85, 34.85, 0.05));
    expect(estimateArea([city], 1000, [city]).added).toEqual({ tiles: 0, bytes: 0 });
    const more = estimateArea([city, tartus], 1000, [city]);
    expect(more.added!.bytes).toBe(estimateArea([tartus]).bytes);
    // Raising a main-roads polygon to full detail adds its tiles again; removing parts adds nothing.
    expect(estimateArea([city], 1000, [{ ...city, detail: "main" }]).added!.tiles).toBe(e(city));
    expect(estimateArea([city], 1000, [city, tartus]).added!.bytes).toBe(0);
    expect(estimateArea([city]).added).toBeUndefined();
  });
});

describe("what follows the polygons", () => {
  it("tells points inside the polygons from those outside, row by row", () => {
    const tri: [number, number][] = [
      [0, 0],
      [2, 0],
      [0, 2],
      [0, 0],
    ];
    const idx = new AreaIndex([{ ring: tri }, { ring: square(5, 5, 1) }]);
    const probes: [number, number][] = [];
    for (let x = -0.95; x < 7; x += 0.1) for (let y = -0.95; y < 7; y += 0.1) probes.push([x, y]);
    for (const [x, y] of probes)
      expect(idx.contains(x, y)).toBe(pointInRing([x, y], tri) || pointInRing([x, y], square(5, 5, 1)));
  });

  it("says whether an earlier import's polygons still cover the area", () => {
    const big = { ring: square(0, 0, 1) };
    expect(polygonsCover([big], [big])).toBe(true);
    expect(polygonsCover([big], [{ ring: square(0.2, 0.2, 0.5) }])).toBe(true);
    expect(polygonsCover([big], [big, { ring: square(3, 3, 1) }])).toBe(false);
    expect(polygonsCover([], [big])).toBe(false);
  });

  it("checks the largest area against an import quickly once it was edited (review of PR 869)", () => {
    // 50 polygons of 2,000 corners, each changed a little after the import: every corner is tested.
    const wavy = (cx: number, cy: number, r: number): [number, number][] => {
      const out: [number, number][] = [];
      for (let i = 0; i < 2000; i++) {
        const t = (2 * Math.PI * i) / 2000;
        const rr = r * (1 + 0.04 * Math.sin(t * 41));
        out.push([cx + rr * Math.cos(t), cy + rr * Math.sin(t)]);
      }
      out.push(out[0]!);
      return out;
    };
    const earlier = Array.from({ length: 50 }, (_, i) => ({
      ring: wavy(30 + (i % 10), 30 + Math.floor(i / 10), 0.45),
    }));
    // Each polygon drawn again a little smaller round its centre: inside the import, but not the same ring.
    const now = earlier.map((p, i) => {
      const cx = 30 + (i % 10);
      const cy = 30 + Math.floor(i / 10);
      return {
        ring: p.ring.map(([x, y]) => [cx + (x - cx) * 0.98, cy + (y - cy) * 0.98] as [number, number]),
      };
    });
    const t0 = performance.now();
    expect(polygonsCover(earlier, now)).toBe(true);
    // One polygon moved out by more than the waves: no longer covered.
    const moved = [
      ...now.slice(0, 49),
      { ring: now[49]!.ring.map(([x, y]) => [x + 0.1, y] as [number, number]) },
    ];
    expect(polygonsCover(earlier, moved)).toBe(false);
    // Plain corner-by-edge testing took 67 s here.
    expect(performance.now() - t0).toBeLessThan(2000);
    // The same answer as testing every edge, corner by corner, for a sample.
    for (const c of moved[49]!.ring.slice(0, 200))
      expect(earlier.some((e) => pointInRing(c, e.ring))).toBe(
        polygonsCover(earlier, [{ ring: [c, [c[0] + 1e-9, c[1]], [c[0], c[1] + 1e-9], c] }]),
      );
  });

  it("writes the polygons as the GeoJSON osmium cuts with", () => {
    const g = JSON.parse(polygonsGeoJson([{ ring: square(0, 0, 1) }, { ring: square(3, 3, 1) }]));
    expect(g.features[0].geometry.type).toBe("MultiPolygon");
    expect(g.features[0].geometry.coordinates).toHaveLength(2);
    expect(g.features[0].geometry.coordinates[1][0][0]).toEqual([3, 3]);
  });

  it("counts ground under several polygons once in the total area (#321)", () => {
    const corridor = square(36, 33, 1);
    const whole = ringAreaKm2(corridor);
    // A city box wholly inside the corridor adds nothing; the estimate's total follows.
    const inside = square(36.4, 33.4, 0.2);
    expect(polygonsKm2([{ ring: corridor }, { ring: inside }])).toBeCloseTo(whole, 1);
    expect(estimateArea([poly("a1", corridor), poly("a2", inside)]).areaKm2).toBeCloseTo(whole, 1);
    // Half inside, half outside: the outside half is added.
    const half = square(36.9, 33.4, 0.2);
    const added = polygonsKm2([{ ring: corridor }, { ring: half }]) - whole;
    expect(added / ringAreaKm2(half)).toBeCloseTo(0.5, 2);
    // Apart: exactly the sum. Each polygon still reports its own area.
    const apart = square(38, 33, 0.5);
    expect(polygonsKm2([{ ring: corridor }, { ring: apart }])).toBe(whole + ringAreaKm2(apart));
    const est = estimateArea([poly("a1", corridor), poly("a2", inside)]);
    expect(est.polygons[1]!.areaKm2).toBeCloseTo(ringAreaKm2(inside), 1);
    // Three on top of one another count once.
    expect(polygonsKm2([{ ring: corridor }, { ring: corridor }, { ring: corridor }])).toBeCloseTo(whole, 1);
  });
});

describe("answers kept for areas asked about again", () => {
  // A national area of many corners, as Syria's (48 polygons, 3,000 corners): slow to estimate and measure.
  const ring = (cx: number, cy: number, n: number): [number, number][] => {
    const r: [number, number][] = [];
    for (let i = 0; i < n; i++) {
      const a = (2 * Math.PI * i) / n;
      const k = 1 + 0.3 * Math.sin(a * 17);
      r.push([cx + 0.8 * k * Math.cos(a), cy + 0.6 * k * Math.sin(a)]);
    }
    r.push(r[0]!);
    return r;
  };
  const national = (): AreaPolygon[] =>
    [0, 1, 2].map((i) => ({
      id: `p${i}`,
      name: `P${i}`,
      detail: i === 0 ? "full" : "main",
      ring: ring(37 + i, 34.5 + i * 0.4, 600),
    }));

  it("gives the same estimate and size again, from its own copy", () => {
    const first = estimateArea(national(), 2000);
    const kept = structuredClone(first);
    const km2 = polygonsKm2(national());
    // A caller that changes its answer does not change the next caller's.
    first.polygons[0]!.areaKm2 = -1;
    expect(estimateArea(national(), 2000)).toEqual(kept);
    expect(polygonsKm2(national())).toBe(km2);
  });

  it("answers again at once", () => {
    estimateArea(national(), 2000);
    polygonsKm2(national());
    const t = performance.now();
    for (let i = 0; i < 20; i++) {
      estimateArea(national(), 2000);
      polygonsKm2(national());
    }
    // Working them out takes hundreds of ms for this area; a kept answer a few ms (a generous bound for busy runners).
    expect((performance.now() - t) / 20).toBeLessThan(25);
  });

  it("keeps the estimates of areas being drawn apart from the saved areas'", () => {
    const saved = national();
    estimateArea(saved, 2000);
    // More drawing changes than answers are kept.
    for (let i = 0; i < 70; i++)
      estimateArea(
        [{ id: "d", name: "D", detail: "main", ring: ring(30 + i * 0.01, 30, 8) }],
        2000,
        undefined,
        {
          preview: true,
        },
      );
    const t = performance.now();
    estimateArea(saved, 2000);
    expect(performance.now() - t).toBeLessThan(25);
  });

  it("works the answer out again for other polygons, another limit or another earlier area", () => {
    const a = national();
    const moved = national().map((p) => ({
      ...p,
      ring: p.ring.map(([x, y]) => [x + 1, y] as [number, number]),
    }));
    expect(polygonsKm2(moved)).not.toBe(polygonsKm2(a));
    expect(estimateArea(a, 10).limitBytes).toBe(10 * 1024 * 1024);
    expect(estimateArea(a, 20).limitBytes).toBe(20 * 1024 * 1024);
    expect(estimateArea(a, 2000, moved).added).toBeDefined();
    expect(estimateArea(a, 2000).added).toBeUndefined();
  });
});
