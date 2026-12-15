import { cleanup } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { explain, practicalMaximum } from "../src/features/capacity/capacityText";
import { buildDrawnNetwork, buildDrawnTopology } from "../src/features/capacity/drawn";
import type { RailEngineAway } from "../src/features/railways/engine";
import type { Point } from "../src/features/capacity/types";
import type { Network, RailEngine, RailView } from "../src/features/railways/types";

afterEach(cleanup);

function point(over: Partial<Point> = {}): Point {
  return {
    headway_s: 300,
    per_hour: 12,
    unplaced: 0,
    consumption: 0.72,
    terminal: "Westpark",
    terminal_share: 0.85,
    bottleneck: "wp1#0",
    bottleneck_share: 0.85,
    theoretical_per_hour: 14.1,
    limit_per_hour: 12,
    punctuality: 1,
    max_delay_s: 0,
    knock_on_s: 4,
    disturbed_punctuality: 0.98,
    residual_delay_s: 0,
    stable: true,
    problems: [],
    verdict: "near_limit",
    ...over,
  };
}

describe("capacity run helpers", () => {
  it("takes the highest frequency that works as the practical maximum", () => {
    expect(
      practicalMaximum([
        point(),
        point({ per_hour: 15, verdict: "not_enough_capacity" }),
        point({ per_hour: 10, verdict: "works" }),
      ]),
    ).toBe(12);
    expect(practicalMaximum([point({ verdict: "delays_pile_up" })])).toBeNull();
  });

  it("explains a verdict in a sentence", () => {
    expect(explain(point(), 0.85)).toContain("Westpark terminal platforms, in use 85 %");
    expect(explain(point({ unplaced: 2 }), 0.85)).toBe("2 trips could not be given a conflict-free path.");
    expect(explain(point({ stable: false, residual_delay_s: 75 }), 0.85)).toContain("75 s late on average");
  });
});

const METRO_TRAIN = "alstom_metropolis-amsterdam-m5-6-car";

/** A two-station metro drawn in the railway tool, with line M1 (and M2, which has one stop only). */
function drawn(): Network {
  const station = (id: number, x: number) => ({
    id,
    name: `S${id}`,
    x,
    y: 0,
    rotation_deg: 0,
    level: "street" as const,
    side_platforms: 2,
    island_platforms: 0,
    platform_length_m: 120,
  });
  const line = (id: string, stations: number[]) => ({
    id,
    name: id,
    color: "#0055aa",
    stations,
    vehicle: METRO_TRAIN,
    units: 1,
    first_min: 300,
    last_min: 1440,
    peak_headway_min: 5,
    offpeak_headway_min: 10,
  });
  return {
    origin: [4.9, 52.37],
    mode: "metro",
    stations: [station(1, 0), station(2, 2000)],
    tracks: [
      {
        id: 10,
        name: "Main",
        start: { type: "station", station: 1, end: 1, tracks: [0, 1] },
        end: { type: "station", station: 2, end: 0, tracks: [0, 1] },
        points: [],
        tracks: 2,
        level: "street",
        power: "auto",
        use: "running",
        bed: "auto",
        lead_start_m: 30,
        lead_end_m: 30,
      },
    ],
    switches: [],
    lines: [line("M1", [1, 2]), line("M2", [1])],
  } as Network;
}

function fakeRail(errors = 0): { loadRail: () => Promise<RailEngine>; engine: RailEngine } {
  const view = { counts: { errors, warnings: 0, track_km: 2, route_km: 2 } } as RailView;
  const engine = {
    build: vi.fn(() => view),
    topology: vi.fn(() => ({ version: 1, parts: [] })),
    dispose: vi.fn(),
  } as unknown as RailEngine;
  return { loadRail: vi.fn(async () => engine), engine };
}

function fakeAway(errors = 0, missing: [number, number][] = []) {
  const view = { counts: { errors, warnings: 0, track_km: 2, route_km: 2 } } as RailView;
  const engine = {
    build: vi.fn(async () => view),
    missingTerrainTiles: vi.fn(async () => missing),
    terrainTilePoints: vi.fn(() => [[36.3, 33.5]]),
    addTerrainTile: vi.fn(),
    topology: vi.fn(async () => '{"version":1,"parts":["away"]}'),
    publishLines: vi.fn(),
    dispose: vi.fn(),
  } as unknown as RailEngineAway;
  return { loadAway: vi.fn(async () => engine), engine };
}

describe("drawn railway's topology for a replay", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("is built on the server's rail engine, not in the page", async () => {
    vi.stubGlobal("Worker", class {});
    const { loadAway, engine } = fakeAway();
    const inPage = vi.fn();
    const out = await buildDrawnTopology(drawn(), loadAway, async (pts) => pts.map(() => 0), inPage);
    expect(out).toEqual({ topology: '{"version":1,"parts":["away"]}' });
    expect(engine.build).toHaveBeenCalled();
    expect(inPage).not.toHaveBeenCalled();
    expect(engine.dispose).toHaveBeenCalled();
  });

  it("says what is missing or wrong, and fails when the terrain heights do not load", async () => {
    vi.stubGlobal("Worker", class {});
    expect(await buildDrawnTopology(null)).toBe("noTrack");
    expect(await buildDrawnTopology({ ...drawn(), lines: [] })).toBe("noLines");
    expect(await buildDrawnTopology(drawn(), fakeAway(2).loadAway, async (pts) => pts.map(() => 0))).toBe(
      "errors",
    );
    const { loadAway, engine } = fakeAway(0, [[1, 2]]);
    await expect(
      buildDrawnTopology(drawn(), loadAway, async () => Promise.reject(new Error("offline"))),
    ).rejects.toThrow();
    expect(engine.dispose).toHaveBeenCalled();
  });

  it("builds in the page where there are no workers (tests, the static viewer's fallbacks)", async () => {
    vi.stubGlobal("Worker", undefined);
    const { loadRail } = fakeRail();
    const out = await buildDrawnTopology(drawn(), undefined, undefined, (r, _l, h) =>
      buildDrawnNetwork(r, loadRail, h),
    );
    expect(out).toEqual({ topology: JSON.stringify({ version: 1, parts: [] }) });
  });
});

describe("drawn railway for the test", () => {
  it("gives the topology and the service lines ready to publish", async () => {
    const { loadRail, engine } = fakeRail();
    const net = await buildDrawnNetwork(drawn(), loadRail);
    if (typeof net === "string") throw new Error(net);
    expect(JSON.parse(net.topology)).toEqual({ version: 1, parts: [] });
    const lines = JSON.parse(net.lines).service_lines;
    expect(lines.map((l: { id: string }) => l.id)).toEqual(["M1"]);
    expect(lines[0].stations).toEqual(["st1", "st2"]);
    expect(lines[0].peak_headway_s).toBe(300);
    expect(engine.dispose).toHaveBeenCalled();
  });

  it("plans the lines away from the page to say which cannot run, so a large network leaves the page free", async () => {
    // Planned in the page, the Syria N1 network held it for over a minute: the page missed the server's heartbeats,
    // every calculation on the server stopped and started again, and the project never finished opening.
    const { loadRail, engine } = fakeRail();
    const inPage = vi.fn(() => {
      throw new Error("planned in the page");
    });
    const away = vi.fn(async () => ({
      lines: [{ id: "M1", trips: 0, issues: ["the train stalls on a gradient too steep for it"] }],
    }));
    Object.assign(engine, { publishLines: inPage, publishLinesInWorker: away });
    const net = await buildDrawnNetwork(drawn(), loadRail);
    if (typeof net === "string") throw new Error(net);
    expect(away).toHaveBeenCalledTimes(1);
    expect(inPage).not.toHaveBeenCalled();
    expect(net.cannotRun).toHaveLength(1);
    expect(net.cannotRun[0]).toContain("M1");
  });

  it("says what is missing", async () => {
    expect(await buildDrawnNetwork(null)).toBe("noTrack");
    expect(await buildDrawnNetwork({ ...drawn(), lines: [] })).toBe("noLines");
    expect(await buildDrawnNetwork(drawn(), fakeRail(2).loadRail)).toBe("errors");
  });
});
