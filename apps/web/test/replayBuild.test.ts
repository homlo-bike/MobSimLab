/**
 * The replay the server makes for the map (capacity/replayBuild.ts, replay.worker.ts) and the pieces of the system
 * replay it adds (capacity/systemReplay.ts: motion, sizes, resampling).
 */
import { describe, expect, it, vi } from "vitest";
import { buildReplay, railLineFacts } from "../src/features/capacity/replayBuild";
import { streetHeights } from "../src/features/capacity/replayClient";
import { STREET_RUN_DEFAULTS } from "../src/features/capacity/streetRun";
import {
  lineMotionSpec,
  lineSize,
  lineVehicleCount,
  REPLAY_FRAME_S,
  resampleRail,
} from "../src/features/capacity/systemReplay";
import type { RailReplay } from "../src/features/capacity/types";
import type { OwnVehicle } from "../src/features/fleet/model";
import { setOwnVehicles } from "../src/features/fleet/registry";
import { vehiclesAt } from "../src/features/road-sim/replay";
import { DEFAULT_TIMING } from "../src/features/street-lines/modes";
import type { SavedStreetLine } from "../src/features/street-lines/saved";
import type { LegView, LineView, PointView } from "../src/features/street-lines/types";
import { VEHICLES } from "../src/features/street-lines/vehicles";

const H = 3600;
type LonLat = [number, number];
const M_LON = 1 / (111_320 * Math.cos((47.37 * Math.PI) / 180));
/** A point x m east of (8.5, 47.37). */
const east = (x: number): LonLat => [8.5 + x * M_LON, 47.37];

/** A bus line A – B and back, 1 km each way along one street at 50 km/h, routed in 5 m pieces. */
function line(over: Partial<SavedStreetLine> = {}): SavedStreetLine {
  const points: PointView[] = (["end_stop", "end_stop"] as const).map((kind, i) => ({
    id: i + 1,
    seq: i,
    kind,
    name: "AB"[i]!,
    lonlat: east(i * 1000),
    status: "ok",
    message: null,
    bearing_deg: null,
    bay: null,
  }));
  const route = (from: number, to: number): LonLat[] =>
    Array.from({ length: 201 }, (_, k) => east(from + ((to - from) * k) / 200));
  const legs: LegView[] = [0, 1].map((i) => ({
    index: i,
    from: i + 1,
    to: 2 - i,
    coords: i === 0 ? route(0, 1000) : route(1000, 0),
    speeds_kmh: Array.from({ length: 200 }, () => 50),
    length_m: 1000,
    time_s: 120,
    direct_m: null,
    status: "ok",
    message: null,
    ways: [],
    crossing_wait_s: 0,
    level_crossings: [],
    traffic_delay_s: 0,
  }));
  const view: LineView = {
    points,
    legs,
    directions: [],
    station_groups: [],
    depot: null,
    depot_trips: [],
    issues: [],
    length_m: 2000,
    time_s: 240,
    level_crossings: [],
    crossing_wait_s: 0,
    traffic_delay_s: 0,
  };
  return {
    name: "Line 2",
    profile: {
      mode: "bus",
      height_m: 3.1,
      weight_t: 19,
      length_m: 12,
      max_speed_kmh: 80,
      battery_range_m: 0,
      doors_both_sides: false,
    },
    rules: {
      traffic_side: "right",
      detour_warn_m: 500,
      detour_warn_ratio: 0.25,
      grouping_distance_m: 150,
      max_snap_m: 150,
    },
    timing: { ...DEFAULT_TIMING, headwayMin: 10, dwellS: 20, layoverMin: 5 },
    points: points.map((p) => ({ lonlat: p.lonlat, kind: p.kind, name: p.name })),
    depot: null,
    depotStops: {},
    view,
    ...over,
  };
}

const params = { ...STREET_RUN_DEFAULTS, from_s: 7 * H, to_s: 8 * H };

describe("a street line's vehicle", () => {
  it("drives as its catalogue vehicle, else as its routing profile", () => {
    const v = VEHICLES.find((x) => x.mode === "bus" && x.power_kw && x.weight_t)!;
    const own = lineMotionSpec(line({ vehicle: v.id }));
    expect([own.topKmh, own.powerKw, own.massT]).toEqual([v.top_speed_kmh, v.power_kw, v.weight_t]);
    const plain = lineMotionSpec(line());
    expect([plain.topKmh, plain.massT]).toEqual([80, 19]);
  });

  it("is drawn at its catalogue vehicle's length and width, else its profile's length", () => {
    const v = VEHICLES.find((x) => x.mode === "bus" && x.length_m > 15)!;
    expect(lineSize(line({ vehicle: v.id }))).toEqual([v.length_m, v.width_m]);
    expect(lineSize(line())).toEqual([12, 2.55]);
  });

  it("counts the vehicles a timetable needs, and none for a line that cannot run", () => {
    // A round trip of 2 × (120 s + 20 s dwell + 5 min layover) = 880 s, every 5 min in the peak: 3 vehicles.
    expect(lineVehicleCount(line(), params)).toBe(3);
    const often = { ...DEFAULT_TIMING, headwayMin: 4, dwellS: 20, layoverMin: 5 };
    expect(lineVehicleCount(line({ timing: often }), params)).toBe(Math.ceil(880 / 120));
    const broken = line();
    expect(lineVehicleCount({ ...broken, view: { ...broken.view, legs: [] } }, params)).toBe(0);
  });
});

describe("rail replay resampling", () => {
  const rail: RailReplay = {
    begin: 7 * H,
    frame_s: 10,
    frames: 3,
    tracks: [
      ["t1", 0],
      ["t2", 0],
    ],
    lines: [["M1", "Metro 1"]],
    trains: [
      {
        vehicle: 0,
        line: 0,
        // 0 m then 100 m on t1 at 36 km/h, then 50 m on t2 having passed t1's end at 150 m.
        s: [0, 0, 0, 0, 100, 36, 1, 50, 36],
        via: { 2: [0, 100, 150, 1, 0, 50] },
        st: [],
      },
    ],
    stopped: null,
  };

  it("keeps a replay already at the frame length", () => {
    expect(resampleRail(rail, 10)).toBe(rail);
  });

  it("puts frames between the given ones along the track and through the stretches passed", () => {
    const r = resampleRail(rail, 2);
    expect(r.frame_s).toBe(2);
    expect(r.frames).toBe(11);
    const s = r.trains[0]!.s;
    // 4 s in: 40 m along t1, speeding up.
    expect(s.slice(6, 9)).toEqual([0, 40, 14.4]);
    // 16 s in: 60 % of the 100 m passed from t1's 100 m: 160 m along, so 10 m on t2.
    expect(s[24]).toBe(1);
    expect(s[25]).toBeCloseTo(10, 6);
    // At the given frames, as given.
    expect(s.slice(15, 18)).toEqual([0, 100, 36]);
    expect(r.trains[0]!.via).toBeUndefined();
  });

  it("keeps a train off the map at the nearer frame", () => {
    const off: RailReplay = {
      ...rail,
      trains: [{ ...rail.trains[0]!, s: [-1, 0, 0, 0, 100, 36, 0, 200, 36], via: undefined }],
    };
    const s = resampleRail(off, 2).trains[0]!.s;
    expect(s[3]).toBe(-1);
    expect(s[9]).toBe(0);
  });
});

describe("rail line facts", () => {
  it("gives each line's train length (all units), width and top speed", () => {
    const f = railLineFacts(
      JSON.stringify([{ id: "M1", units: 2, vehicle: { id: "nope", length_m: 60, top_speed_kmh: 80 } }]),
    );
    expect(f.M1).toMatchObject({ size: [120, 2.65], topKmh: 80 });
    // Its cars, both units: a 60 m train of no known vehicle is three cars of the usual length.
    expect(f.M1!.sections).toHaveLength(6);
    expect(f.M1!.sections.reduce((a, s) => a + s.lengthM + s.gapToNextM, 0)).toBeCloseTo(120, 6);
  });

  it("draws a line running one of the project's own trains with its cars, given with the replay", () => {
    const own = {
      id: "own-x",
      name: "Own metro",
      width_m: 3,
      articulations: 0,
      axles_m: null,
      mode: "metro",
      length_m: 100,
      cars: 4,
    } as unknown as OwnVehicle;
    const lines = JSON.stringify([{ id: "M1", units: 1, vehicle: { id: "own-x", length_m: 100 } }]);
    setOwnVehicles([own]);
    expect(railLineFacts(lines).M1!.sections).toHaveLength(4);
    setOwnVehicles([]);
    expect(railLineFacts(lines).M1!.sections).not.toHaveLength(4);
  });

  it("reads lines in an object, and gives nothing for unreadable text", () => {
    expect(
      Object.keys(railLineFacts(JSON.stringify({ lines: [{ id: "A", vehicle: { length_m: 30 } }] }))),
    ).toEqual(["A"]);
    expect(railLineFacts("not json")).toEqual({});
    expect(railLineFacts(undefined)).toEqual({});
  });
});

describe("the replay the server makes", () => {
  const streets = [{ line: line(), index: 0, color: "#d2392c" }];

  it("plays the street line's vehicles with frames 2 s apart, at their size", () => {
    const out = buildReplay({ rail: null, streetParams: params, streets, planned: true });
    const r = out.replay!;
    expect(r.frame_s).toBe(REPLAY_FRAME_S);
    expect(REPLAY_FRAME_S).toBe(2);
    expect(r.lines[0]).toMatchObject({ name: "Line 2", length_m: 12, width_m: 2.55 });
    expect(out.stopped).toBeNull();
  });

  it("speeds the bus up from a stop and brakes it into the next, within the street's limit", () => {
    const r = buildReplay({ rail: null, streetParams: params, streets, planned: true }).replay!;
    const speeds: number[] = [];
    for (let t = 7.5 * H; t < 7.5 * H + 600; t += 1) {
      const v = vehiclesAt(r, t).find((x) => !x.parked);
      if (v) speeds.push(v.speed_kmh);
    }
    expect(Math.max(...speeds)).toBeLessThanOrEqual(50 + 0.5);
    // Not one speed all the way: slow near stops, faster between.
    const moving = speeds.filter((s) => s > 0);
    expect(Math.min(...moving)).toBeLessThan(15);
    // 1 km in 120 s is 30 km/h on average: it cruises faster than that between the stops.
    expect(Math.max(...moving)).toBeGreaterThan(30);
  });

  it("finds nothing to fix in a well-formed line", () => {
    const out = buildReplay({ rail: null, streetParams: params, streets, planned: true });
    expect(out.problems).toEqual([]);
  });

  it("runs the rail engine for the railway when its replay is not given", () => {
    const topology = JSON.stringify({
      origin: [8.5, 47.37],
      sections: [
        {
          id: "t1",
          length_m: 1000,
          geometry: [
            [0, 0],
            [1000, 0],
          ],
        },
      ],
    });
    const replay: RailReplay = {
      begin: 7 * H,
      frame_s: 2,
      frames: 2,
      tracks: [["t1", 0]],
      lines: [["M1", "Metro 1"]],
      trains: [{ vehicle: 0, line: 0, s: [0, 0, 0, 0, 10, 36], st: [] }],
      stopped: "deadlock",
      stopped_msg: null,
    };
    const run = vi.fn(() => replay);
    const lines = JSON.stringify([{ id: "M1", units: 1, vehicle: { length_m: 40, top_speed_kmh: 70 } }]);
    const out = buildReplay(
      {
        rail: { topology, lines, colors: { M1: "#05a" } },
        railParams: { from_s: 7 * H, to_s: 8 * H },
        streetParams: params,
        streets: [],
      },
      run,
    );
    expect(run).toHaveBeenCalledWith(topology, lines, { from_s: 7 * H, to_s: 8 * H }, REPLAY_FRAME_S);
    expect(out.replay?.lines[0]).toMatchObject({
      name: "Metro 1",
      color: "#05a",
      mode: "rail",
      length_m: 40,
    });
    expect(out.stopped).toEqual({ text: "deadlock", msg: null });
  });

  it("shows the street lines only when the rail engine cannot plan the railway, as planned; fails after a run", () => {
    const run = () => {
      throw new Error("cannot plan");
    };
    const input = { rail: { topology: "{}", lines: "[]", colors: {} }, streetParams: params, streets };
    expect(buildReplay({ ...input, planned: true }, run).replay?.lines.map((l) => l.name)).toEqual([
      "Line 2",
    ]);
    expect(() => buildReplay({ ...input, planned: false }, run)).toThrow("cannot plan");
  });

  it("parks each vehicle in its depot slot", () => {
    const slot: LonLat = east(-200);
    const out = buildReplay({
      rail: null,
      streetParams: params,
      streets,
      planned: true,
      parking: [[0, 0, { at: slot, heading: 90 }]],
    });
    const v = out.replay!.vehicles[0]!;
    expect(v.slot_out).toEqual(slot);
    const r = out.replay!;
    const parkedAt = Array.from({ length: r.frames }, (_, f) => vehiclesAt(r, r.begin + f * r.frame_s))
      .flat()
      .filter((x) => x.id === v.id && x.parked);
    expect(parkedAt.length).toBeGreaterThan(0);
    for (const x of parkedAt) expect(x.lonlat).toEqual(slot);
  });

  it("returns no replay when nothing runs", () => {
    expect(buildReplay({ rail: null, streetParams: params, streets: [] }).replay).toBeNull();
  });
});

describe("ground heights along the street lines", () => {
  const streets = [{ line: line(), index: 3 }];

  it("asks once for every point and gives them back by line and leg", async () => {
    const fetch = vi.fn(async (pts: [number, number][]) => pts.map((_, i) => i));
    const h = (await streetHeights(streets, fetch))!;
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(h[3]!.length).toBe(2);
    expect(h[3]![0]!.length).toBe(201);
    expect(h[3]![1]![0]).toBe(201);
  });

  it("leaves a leg flat where a height is missing, and all flat when the heights do not load", async () => {
    const some = await streetHeights(streets, async (pts) => pts.map((_, i) => (i === 5 ? null : 0)));
    expect(some![3]![0]).toBeNull();
    expect(some![3]![1]).not.toBeNull();
    expect(await streetHeights(streets, async () => Promise.reject(new Error("offline")))).toBeUndefined();
    expect(await streetHeights(streets, async () => [1, 2])).toBeUndefined();
    expect(await streetHeights([], async () => [])).toBeUndefined();
  });
});

describe("a long railway's replay", () => {
  // One 200 km track drawn with 4000 points, 40 trains over 3 h at 10 s frames, standing at stops a third of
  // the time: a national rail network's morning, which took minutes to make before.
  const n = 4000;
  const L = 200_000;
  const geometry = Array.from({ length: n }, (_, i) => [(i / (n - 1)) * L, Math.sin(i / 50) * 200]);
  const topology = JSON.stringify({ origin: [36.3, 33.5], sections: [{ id: "s1", length_m: L, geometry }] });
  const frames = 3 * 360 + 1;
  const rail: RailReplay = {
    begin: 6 * H,
    frame_s: 10,
    frames,
    tracks: [["s1", 0]],
    lines: [["n1", "N1"]],
    trains: Array.from({ length: 40 }, (_, v) => {
      const s: number[] = [];
      let x = v * 4000;
      for (let f = 0; f < frames; f++) {
        const standing = Math.floor(f / 30) % 3 === 0;
        if (!standing) x = Math.min(L, x + 250);
        s.push(0, x, standing ? 0 : 90);
      }
      return { vehicle: v, line: 0, s, st: [] };
    }),
    stopped: null,
  };

  it("is made in seconds, every train placed on its track and facing the way it goes", () => {
    const t0 = performance.now();
    const out = buildReplay({
      rail: { topology, colors: {}, replay: rail },
      streetParams: { ...STREET_RUN_DEFAULTS, from_s: 7 * H, to_s: 9 * H },
      streets: [],
      planned: true,
    });
    // About 1 s here; minutes before the track's places were kept.
    expect(performance.now() - t0).toBeLessThan(15_000);
    expect(out.replay!.vehicles).toHaveLength(40);
    // A train running east along the track faces east (heading 90° ± the track's wiggle).
    const moving = vehiclesAt(out.replay!, 6 * H + 31 * 10 + 4).filter((v) => v.speed_kmh > 0);
    expect(moving.length).toBeGreaterThan(0);
    for (const v of moving) expect(Math.abs(v.heading - 90)).toBeLessThan(30);
  }, 60_000);
});
