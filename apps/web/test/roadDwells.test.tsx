import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  busDwell,
  type BusDwellModel,
  busDwellModel,
  circuitPlaces,
  roadStopDwells,
} from "../src/features/road-sim/dwells";
import type { RoadRunsApi } from "../src/features/road-sim/api";
import { RoadSimulation } from "../src/features/road-sim/RoadSimulation";
import { buildScenario } from "../src/features/road-sim/scenario";
import {
  DEFAULT_TIMING,
  defaultDoorChannels,
  defaultFareCollection,
} from "../src/features/street-lines/modes";
import type { SavedStreetLine } from "../src/features/street-lines/saved";
import type { LegView, LineView, PointView } from "../src/features/street-lines/types";
import type { ServiceDay } from "../src/features/journey-planner/network";

vi.mock("../src/features/depots/engine", () => ({ loadDepotEngine: vi.fn() }));

afterEach(() => cleanup());

const H = 3600;
const DAY: ServiceDay = {
  firstS: 5 * H,
  lastS: 24 * H,
  peaks: [
    [7 * H, 9 * H],
    [16 * H, 19 * H],
  ],
};
const SHARES = { peakHour: 0.1, peakDirection: 0.6 };

/**
 * A bus line A – B – C – D: out from end stop A through B to end stop C, back through D. With `directions`, the
 * line has its two directions (A B C and C D A); without, it is a loop.
 */
function bus(directions = true, over: Partial<SavedStreetLine> = {}): SavedStreetLine {
  const kinds = ["end_stop", "stop", "end_stop", "stop"] as const;
  const names = ["A", "B", "C", "D"];
  const points: PointView[] = kinds.map((kind, i) => ({
    id: i + 10,
    seq: i,
    kind,
    name: names[i]!,
    lonlat: [8.5 + i * 0.01, 47.37],
    status: "ok",
    message: null,
    bearing_deg: null,
    bay: null,
  }));
  const legs: LegView[] = points.map((p, i) => ({
    index: i,
    from: p.id,
    to: points[(i + 1) % 4]!.id,
    coords: [p.lonlat, points[(i + 1) % 4]!.lonlat],
    length_m: 800,
    time_s: 120,
    direct_m: null,
    status: "ok",
    message: null,
    ways: [],
    crossing_wait_s: 0,
    level_crossings: [],
    traffic_delay_s: 0,
  }));
  const view = {
    points,
    legs,
    directions: directions ? [{ stops: [10, 11, 12] }, { stops: [12, 13, 10] }] : [],
    station_groups: [],
    depot: null,
    depot_trips: [],
    issues: [],
    length_m: 3200,
    time_s: 480,
    level_crossings: [],
    crossing_wait_s: 0,
    traffic_delay_s: 0,
  } as unknown as LineView;
  return {
    name: "Bus 1",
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
    timing: { ...DEFAULT_TIMING, headwayMin: 10, offPeakHeadwayMin: 20, dwellS: 20, layoverMin: 4 },
    points: points.map((p) => ({ lonlat: p.lonlat, kind: p.kind, name: p.name })),
    depot: null,
    depotStops: {},
    view,
    ...over,
  } as SavedStreetLine;
}

const MODEL: BusDwellModel = {
  door_s: 5,
  board_s: 2.5,
  board_on_board_s: 3.5,
  alight_s: 1.2,
  peaking: 1.3,
  channels: 5,
  fare: "off_board",
};

describe("bus dwell", () => {
  it("lets everyone use every door when fares are paid off board", () => {
    // 5 + 1.3 × (10 × 2.5 + 5 × 1.2) / 5 = 13.06 → 14
    expect(busDwell(10, 5, MODEL)).toBe(14);
  });

  it("boards through the front door while the others get off at the other doors when fares are paid on board", () => {
    const m = { ...MODEL, fare: "on_board" as const };
    // Boarding is the longer: 5 + 10 × 3.5 = 40.
    expect(busDwell(10, 5, m)).toBe(40);
    // Alighting is the longer: 5 + 1.3 × 40 × 1.2 / 4 = 20.6 → 21.
    expect(busDwell(1, 40, m)).toBe(21);
    // One door: one after the other.
    expect(busDwell(10, 5, { ...m, channels: 1 })).toBe(46);
  });

  it("takes the line's settings, else the mode's usual fares and door channels for the vehicle's length", () => {
    expect(defaultFareCollection("bus")).toBe("on_board");
    expect(defaultFareCollection("brt")).toBe("off_board");
    expect(defaultDoorChannels("bus", 12, undefined)).toBe(5);
    expect(defaultDoorChannels("bus", 12, { "dwell.door_channels_per_100m.bus": 25 })).toBe(3);
    expect(busDwellModel(bus(), undefined)).toMatchObject({
      channels: 5,
      fare: "on_board",
      board_on_board_s: 3.5,
    });
    const own = bus(true, { timing: { ...DEFAULT_TIMING, doorChannels: 7, fareCollection: "off_board" } });
    expect(busDwellModel(own, undefined)).toMatchObject({ channels: 7, fare: "off_board", board_s: 2.5 });
  });
});

describe("circuit places", () => {
  const pts = ["A", "B", "C", "D"].map((name, i) => ({ name, kind: i % 2 ? "stop" : "end_stop" }));

  it("follows the out direction to its end stop and the way back to the first stop", () => {
    expect(
      circuitPlaces(
        pts,
        [
          ["A", "B", "C"],
          ["C", "D", "A"],
        ],
        false,
      ),
    ).toEqual([
      [
        [0, 0],
        [1, 2],
      ],
      [[0, 1]],
      [
        [0, 2],
        [1, 0],
      ],
      [[1, 1]],
    ]);
    // The directions listed the other way round.
    expect(
      circuitPlaces(
        pts,
        [
          ["C", "D", "A"],
          ["A", "B", "C"],
        ],
        false,
      )?.[0],
    ).toEqual([
      [1, 0],
      [0, 2],
    ]);
  });

  it("turns a loop to the circuit's first stop, and gives up when the stops do not match", () => {
    expect(circuitPlaces(pts, [["C", "D", "A", "B"]], true)).toEqual([
      [[0, 2]],
      [[0, 3]],
      [[0, 0]],
      [[0, 1]],
    ]);
    expect(circuitPlaces(pts, [["A", "C", "B"]], true)).toBeNull();
    expect(circuitPlaces([...pts, { name: "E", kind: "via" }], [["A", "B", "C", "D"]], true)?.[4]).toEqual(
      [],
    );
  });
});

describe("road stop dwells", () => {
  const road = (line: SavedStreetLine) => {
    const l = buildScenario({
      lines: [line],
      depots: [],
      setups: [],
      prefs: undefined,
      from: 7 * H,
      to: 9 * H,
      warmup: 0,
      engine: null,
    }).scenario.lines[0]!;
    return l;
  };

  it("makes a busy stop take longer than the line's dwell, and never less", () => {
    const line = bus();
    const out = roadStopDwells(
      line,
      0,
      road(line),
      { A: 6000, B: 300, C: 3000, D: 300 },
      undefined,
      7 * H,
      9 * H,
      SHARES,
      DAY,
    );
    expect(out?.map((h) => h.hour_s)).toEqual([7 * H, 8 * H]);
    const [a, b, c, d] = out![0]!.dwell_s;
    expect(a).toBeGreaterThan(20);
    expect(c).toBeGreaterThan(20);
    expect(b).toBeGreaterThanOrEqual(20);
    expect(d).toBeGreaterThanOrEqual(20);
    // A: 6 000 × 0.1 per peak hour, mostly boarding at the first stop, at 6 buses an hour; paid on board at
    // 3.5 s each through the front door.
    expect(a).toBeGreaterThan(5 + ((0.5 * 600) / 6) * 3.5);
  });

  it("is shorter when fares are paid off board and people use every door", () => {
    const counts = { A: 6000, B: 300, C: 3000, D: 300 };
    const onBoard = bus();
    const offBoard = bus(true, { timing: { ...onBoard.timing, fareCollection: "off_board" } });
    const a = roadStopDwells(onBoard, 0, road(onBoard), counts, undefined, 7 * H, 8 * H, SHARES, DAY)!;
    const b = roadStopDwells(offBoard, 0, road(offBoard), counts, undefined, 7 * H, 8 * H, SHARES, DAY)!;
    expect(b[0]!.dwell_s[0]!).toBeLessThan(a[0]!.dwell_s[0]!);
  });

  it("works for a loop and leaves a line without boardings to its dwell", () => {
    const loop = bus(false);
    const out = roadStopDwells(
      loop,
      0,
      road(loop),
      { A: 4000, C: 4000 },
      undefined,
      7 * H,
      8 * H,
      SHARES,
      DAY,
    );
    expect(out![0]!.dwell_s[0]!).toBeGreaterThan(20);
    expect(roadStopDwells(loop, 0, road(loop), {}, undefined, 7 * H, 8 * H, SHARES, DAY)).toBeNull();
  });
});

describe("road run with dwells from passengers", () => {
  it("sends each line's stop dwells worked out from the planner's own boardings", async () => {
    const api = {
      list: vi.fn(async () => []),
      get: vi.fn(),
      start: vi.fn(async () => {
        throw new Error("not saved in this test");
      }),
      cancel: vi.fn(),
      rerun: vi.fn(),
      remove: vi.fn(),
      replay: vi.fn(),
      scenario: vi.fn(),
    } as unknown as RoadRunsApi;
    render(
      <RoadSimulation
        api={api}
        canRun
        streetLines={[bus()]}
        ownBoardings={{ A: 6000, B: 300, C: 3000, D: 300 }}
        loadEngine={async () => ({ analyse: vi.fn() }) as never}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Run on the server and save" }));
    await waitFor(() => expect(api.start).toHaveBeenCalledTimes(1));
    const line = vi.mocked(api.start).mock.calls[0]![1].lines[0]!;
    expect(line.stop_dwells?.length).toBeGreaterThan(0);
    expect(line.stop_dwells!.every((h) => h.dwell_s.length === line.points.length)).toBe(true);
    expect(Math.max(...line.stop_dwells!.flatMap((h) => h.dwell_s))).toBeGreaterThan(line.dwell_s);
  });

  it("keeps the line's dwell without any boardings", async () => {
    const api = {
      list: vi.fn(async () => []),
      start: vi.fn(async () => {
        throw new Error("not saved in this test");
      }),
    } as unknown as RoadRunsApi;
    render(<RoadSimulation api={api} canRun streetLines={[bus()]} loadEngine={async () => ({}) as never} />);
    fireEvent.click(screen.getByRole("button", { name: "Run on the server and save" }));
    await waitFor(() => expect(api.start).toHaveBeenCalledTimes(1));
    expect(vi.mocked(api.start).mock.calls[0]![1].lines[0]!.stop_dwells).toBeUndefined();
  });
});
