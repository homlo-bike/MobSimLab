import { describe, expect, it, vi } from "vitest";
import { journeyToGeoJson } from "../src/features/journey-planner/mapLayers";
import {
  railLinkLines,
  ridePath,
  streetRidePath,
  trackLayerLines,
  trackPath,
} from "../src/features/journey-planner/rides";
import {
  changeKey,
  changeWalks,
  questionTiles,
  routeWalks,
  walkKey,
  walkLegPath,
  type StreetWalkInputs,
} from "../src/features/journey-planner/walks";
import type { Journey, Leg, LonLat, Stop } from "../src/features/journey-planner/types";
import type { LineView } from "../src/features/street-lines/types";
import type { WalkEngine, WalkPath } from "../src/features/walk/types";

const leg = (index: number, from: number, to: number, coords: LonLat[]) => ({
  index,
  from,
  to,
  coords,
  length_m: 100,
  time_s: 30,
  direct_m: null,
  status: "ok" as const,
  message: null,
  ways: [],
  crossing_wait_s: 0,
  level_crossings: [],
});

/** Out along the south street 1 → 2 → 3, back along the north street 3 → 1. */
const view = {
  points: [],
  legs: [
    leg(0, 1, 2, [
      [7, 50],
      [7.001, 50],
    ]),
    leg(1, 2, 3, [
      [7.001, 50],
      [7.0015, 50.0002],
      [7.002, 50],
    ]),
    leg(2, 3, 1, [
      [7.002, 50],
      [7.001, 50.001],
      [7, 50],
    ]),
  ],
  directions: [
    { direction: 0, stops: [1, 2, 3], legs: [0, 1], length_m: 200, time_s: 60 },
    { direction: 1, stops: [3, 1], legs: [2], length_m: 100, time_s: 30 },
  ],
} as unknown as LineView;

const ride = (
  route_id: string,
  from: [string, LonLat],
  to: [string, LonLat],
): Extract<Leg, { type: "ride" }> => ({
  type: "ride",
  route_id,
  route_short_name: "7",
  mode: "bus",
  trip_id: "t",
  from: { name: "a", stop_id: from[0], lon: from[1][0], lat: from[1][1] },
  to: { name: "b", stop_id: to[0], lon: to[1][0], lat: to[1][1] },
  start_s: 0,
  end_s: 60,
  intermediate_stops: 0,
  guaranteed: false,
});

describe("where a ride is drawn", () => {
  it("follows the street line's legs in driving order", () => {
    expect(streetRidePath(view, 1, 3)).toEqual([
      [7, 50],
      [7.001, 50],
      [7.0015, 50.0002],
      [7.002, 50],
    ]);
    // Back runs along the other street, not the same way reversed.
    expect(streetRidePath(view, 3, 1)).toEqual([
      [7.002, 50],
      [7.001, 50.001],
      [7, 50],
    ]);
    expect(streetRidePath(view, 2, 1)).toBeNull();
    const sources = { street: new Map([["s0:street-7", view]]), tracks: [] };
    expect(
      ridePath(ride("s0:street-7", ["s0:street-7:2", [7.001, 50]], ["s0:street-7:3", [7.002, 50]]), sources),
    ).toHaveLength(3);
    // A line the planner has no path for stays a straight line.
    expect(ridePath(ride("gtfs:x:1", ["a", [7, 50]], ["b", [7.002, 50]]), sources)).toBeNull();
  });

  it("follows the railway's tracks from station to station, across joined tracks", () => {
    const tracks: LonLat[][] = [
      [
        [10, 50],
        [10.01, 50],
        [10.02, 50],
      ],
      // Joined at [10.02, 50], drawn the other way round.
      [
        [10.03, 50.01],
        [10.02, 50],
      ],
      // A branch that leads nowhere near.
      [
        [10.02, 50],
        [10.02, 49.9],
      ],
    ];
    const path = trackPath(tracks, [10.005, 50.0001], [10.025, 50.0051])!;
    expect(path[0]![0]).toBeCloseTo(10.005, 4);
    expect(path.slice(1, -1)).toEqual([
      [10.01, 50],
      [10.02, 50],
    ]);
    expect(path.at(-1)![0]).toBeCloseTo(10.025, 3);
    // On one track, in either direction.
    expect(trackPath(tracks, [10.015, 50], [10.005, 50])!.map((p) => p[0])).toEqual([10.015, 10.01, 10.005]);
    // The tracks' graph is made once and kept: asked again, from a station far north on a long line, a station
    // 140 m east of the track is still on it (the cells are measured where a degree is shortest).
    const long: [number, number][][] = [
      [
        [10, 40],
        [10, 60],
      ],
    ];
    expect(trackPath(long, [10.001, 40.5], [10, 41])).not.toBeNull();
    const east = 140 / (111_320 * Math.cos((59.5 * Math.PI) / 180));
    expect(trackPath(long, [10 + east, 59.5], [10, 59])).not.toBeNull();
    // A station far from every track, and tracks that do not meet.
    expect(trackPath(tracks, [11, 51], [10.01, 50])).toBeNull();
    expect(
      trackPath(
        [
          tracks[0]!,
          [
            [10.5, 50],
            [10.6, 50],
          ],
        ],
        [10.005, 50],
        [10.55, 50],
      ),
    ).toBeNull();
    expect(
      ridePath(ride("lines:S1", ["p1", [10.005, 50]], ["p2", [10.015, 50]]), { street: new Map(), tracks }),
    ).toHaveLength(3);
  });
});

const stop = (id: string, lon: number, lat: number): Stop => ({
  stop_id: id,
  stop_name: id,
  stop_lon: lon,
  stop_lat: lat,
});

describe("walks along the streets", () => {
  const a: LonLat = [10, 50];
  const b: LonLat = [10.1, 50];
  const stops = [
    stop("near-a", 10.002, 50),
    stop("far", 10.05, 50),
    stop("near-b", 10.099, 50),
    stop("off", 10.0, 50.003),
  ];
  const inputs = (walkPaths: WalkEngine["walkPaths"]): [WalkEngine, StreetWalkInputs] => [
    { walkPaths } as unknown as WalkEngine,
    {
      a,
      b,
      stops,
      maxAccessM: 1000,
      maxWalkOnlyM: 3000,
      walkSpeedKmh: 4.5,
      walkSlopeK: 0,
      loadWalk: null,
      fetchTile: async () => "",
      fetchHeights: async () => [],
    },
  ];

  it("asks the walk network for the stops in reach of A and of B and lists what it found", async () => {
    const walkPaths = vi.fn<(point: LonLat, others: LonLat[], away: boolean) => (WalkPath | null)[]>(
      (point, others) =>
        others.map((o) =>
          o[1] > 50.001 ? null : { distance_m: 200, duration_s: 160.4, path: [point, [10.001, 50.0005], o] },
        ),
    );
    const got = (await routeWalks(...inputs(walkPaths)))!;
    // From A to its two stops (A to B is too far to walk all the way), to B from its one stop.
    expect(walkPaths.mock.calls.map((c) => [c[1].length, c[2]])).toEqual([
      [2, true],
      [1, false],
    ]);
    expect(got.walks).toEqual({
      access: [{ stop_id: "near-a", distance_m: 200, duration_s: 160 }],
      egress: [{ stop_id: "near-b", distance_m: 200, duration_s: 160 }],
    });
    expect([...got.paths.keys()]).toEqual([walkKey("access", "near-a"), walkKey("egress", "near-b")]);
    // Nothing routed: the planner's estimate applies.
    expect(await routeWalks(...inputs(() => [null, null]))).toBeNull();
  });

  it("routes the walk all the way when B is within walking distance", async () => {
    const [engine, q] = inputs((point, others) =>
      others.map((o) => ({ distance_m: 900, duration_s: 720, path: [point, o] })),
    );
    const got = (await routeWalks(engine, { ...q, b: [10.01, 50] }))!;
    expect(got.walks.direct_m).toBe(900);
    expect(got.walks.direct_s).toBe(720);
    expect(got.paths.get("direct")).toEqual([a, [10.01, 50]]);
  });

  it("loads the street tiles round A and round B, and between them only for a walk all the way", () => {
    const far = questionTiles(a, b, 1000, 3000);
    const close = questionTiles(a, [10.02, 50], 1000, 3000);
    const key = (t: [number, number]) => t.join("/");
    expect(new Set(far.map(key)).size).toBe(far.length);
    // 7 km apart: two separate groups of tiles, none in the middle.
    const xs = far.map((t) => t[0]);
    expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(2);
    expect(far.length).toBeLessThan((Math.max(...xs) - Math.min(...xs) + 1) * 3);
    expect(close.length).toBeLessThanOrEqual(far.length);
  });

  it("lists the walks at a change of the planned journeys, each pair of stops once", () => {
    const place = (stop_id?: string) => ({
      name: stop_id ?? "",
      lon: 10,
      lat: 50,
      ...(stop_id && { stop_id }),
    });
    const walk = (kind: "access" | "transfer", from?: string, to?: string): Leg => ({
      type: "walk",
      kind,
      from: place(from),
      to: place(to),
      start_s: 0,
      end_s: 60,
      distance_m: 80,
    });
    const one = { legs: [walk("access", undefined, "s1"), walk("transfer", "s2", "s3")] };
    const two = {
      legs: [walk("transfer", "s2", "s3"), walk("transfer", "s4", "s4"), walk("transfer", "s3", "s2")],
    };
    expect(changeWalks([one, two])).toEqual([
      ["s2", "s3"],
      ["s3", "s2"],
    ]);
  });

  it("draws walks along their paths and rides along theirs, and the rest as straight lines", () => {
    const place = (name: string, lon: number, stop_id?: string) => ({
      name,
      lon,
      lat: 50,
      ...(stop_id && { stop_id }),
    });
    const walk = (
      kind: "access" | "transfer" | "egress",
      from: ReturnType<typeof place>,
      to: ReturnType<typeof place>,
    ) => ({ type: "walk", kind, from, to, start_s: 0, end_s: 60, distance_m: 80 }) as const;
    const legs: Leg[] = [
      walk("access", place("A", 10), place("S1", 10.002, "s1")),
      ride("r", ["s1", [10.002, 50]], ["s2", [10.05, 50]]),
      walk("transfer", place("S2", 10.05, "s2"), place("S3", 10.051, "s3")),
      walk("egress", place("S3", 10.051, "s3"), place("B", 10.06)),
    ];
    const paths = new Map<string, LonLat[]>([
      [
        "access:s1",
        [
          [10, 50],
          [10.001, 50.001],
          [10.002, 50],
        ],
      ],
      [
        changeKey("s2", "s3"),
        [
          [10.05, 50],
          [10.0505, 50.0005],
          [10.051, 50],
        ],
      ],
      [
        "egress:s3",
        [
          [10.051, 50],
          [10.055, 50.001],
          [10.06, 50],
        ],
      ],
    ]);
    const fc = journeyToGeoJson({ legs } as Journey, {
      walk: (l) => walkLegPath(l, paths),
      ride: () => [
        [10.002, 50],
        [10.02, 50.01],
        [10.05, 50],
      ],
    });
    const lengths = fc.features.map((f) => (f.geometry as { coordinates: LonLat[] }).coordinates.length);
    expect(lengths).toEqual([3, 3, 3, 3]);
    // A walk at a change that was not routed is a straight line.
    paths.delete(changeKey("s2", "s3"));
    const plain = journeyToGeoJson({ legs } as Journey, { walk: (l) => walkLegPath(l, paths) });
    expect((plain.features[2]!.geometry as { coordinates: LonLat[] }).coordinates).toHaveLength(2);
    expect(
      journeyToGeoJson({ legs } as Journey).features.every(
        (f) => (f.geometry as { coordinates: LonLat[] }).coordinates.length === 2,
      ),
    ).toBe(true);
  });

  it("joins tracks through stations and at switches part way along (load bands on the Webtop, 2026-12-10)", () => {
    // Two stretches of track that stop at the ends of a station's box (300 m long, at 10.02 E), and a passing loop
    // whose switches start part way along the second one.
    const lines = trackLayerLines({
      layers: {
        tracks: {
          features: [
            {
              geometry: {
                type: "LineString",
                coordinates: [
                  [10, 50],
                  [10.018, 50],
                ],
              },
            },
            {
              geometry: {
                type: "LineString",
                coordinates: [
                  [10.022, 50],
                  [10.06, 50],
                ],
              },
            },
            {
              geometry: {
                type: "LineString",
                coordinates: [
                  [10.03, 50],
                  [10.032, 50.0002],
                  [10.04, 50.0002],
                  [10.042, 50],
                ],
              },
            },
            { geometry: { type: "Point", coordinates: [10, 50] } },
          ],
        },
      },
    });
    expect(lines).toHaveLength(3);
    // Without the joins there is no way from the first stretch to the far end.
    expect(trackPath(lines, [10.005, 50], [10.05, 50])).toBeNull();
    const joined = railLinkLines(lines, [{ lonlat: [10.02, 50], box_length_m: 300 }]);
    const path = trackPath(joined, [10.005, 50], [10.05, 50])!;
    expect(path).not.toBeNull();
    expect(path.some((p) => p[0] === 10.02)).toBe(true);
    // Along the main track, not round the loop.
    expect(Math.max(...path.map((p) => p[1]))).toBe(50);
    // The loop is reachable: its far switch joins the main track part way along.
    const loop = trackPath(joined, [10.005, 50], [10.036, 50.0002])!;
    expect(loop.some((p) => p[0] === 10.032 && p[1] === 50.0002)).toBe(true);
  });
});
