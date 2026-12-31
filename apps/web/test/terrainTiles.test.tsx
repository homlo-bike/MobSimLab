import { renderHook, waitFor } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, describe, expect, it, vi } from "vitest";
import * as wasm from "../src/wasm/rail-design/rail_design_wasm.js";
import { buildDrawnNetwork } from "../src/features/capacity/drawn";
import { designSources } from "../src/features/noise/inputs";
import { loadRailEngine } from "../src/features/railways/engine";
import { addLine, engineLines } from "../src/features/railways/serviceLines";
import {
  buildWithTerrain,
  loadTerrainTiles,
  type HeightsFetcher,
  type TerrainTileAsk,
} from "../src/features/railways/terrainTiles";
import { MAX_TILES, wasmTilePoints } from "../src/features/railways/tilePoints";
import type { Network } from "../src/features/railways/types";
import { buildRailway, useRailBuild } from "../src/features/tables/railBuild";
import { projectFeed } from "../src/features/timetables/feed";
import { useRailPublications } from "../src/features/timetables/railPublish";
import { calendarFrom } from "../src/workspace/calendar";

beforeAll(async () => {
  // The engine module is built by tools/wasm/build-rail-design.sh; load its bytes from disk.
  const file = resolve(__dirname, "../src/wasm/rail-design/rail_design_wasm_bg.wasm");
  await wasm.default({ module_or_path: readFileSync(file) });
});

const ORIGIN: [number, number] = [7, 50.9];
/** The engine's metro sample with one service line between its end stations. */
const metro = (): Network =>
  addLine(JSON.parse(wasm.RailDesigner.sample("metro", ORIGIN[0], ORIGIN[1])) as Network, 115)[0];
/** Ground rising 10 % to the east (1° of longitude is about 70 km at 50.9° N): too steep for the metro. */
const steep: HeightsFetcher = async (pts) => pts.map(([lon]) => 100 + 0.1 * (lon - ORIGIN[0]) * 70_200);
const offline: HeightsFetcher = () => Promise.reject(new Error("offline"));
const REFUSED = "Ground heights failed: offline. No service planned; try again later.";

describe("building a railway with its terrain heights", () => {
  it("loads every tile before trains are planned, so they stall where the ground is too steep", async () => {
    const net = metro();
    const flat = await loadRailEngine();
    flat.build(net, null);
    expect(flat.publishLines(engineLines(net), "weekday").lines[0]!.trips).toBeGreaterThan(50);
    flat.dispose();

    const e = await loadRailEngine();
    const heights = vi.fn(steep);
    await buildWithTerrain(e, net, heights);
    expect(heights).toHaveBeenCalled();
    expect(e.missingTerrainTiles!()).toEqual([]);
    const [line] = e.publishLines(engineLines(net), "weekday").lines;
    expect(line!.trips).toBe(0);
    expect(line!.issues.join(" ")).toMatch(/stalls on a gradient too steep/);
    e.dispose();
  });

  it("reads only the tiles a kept-tile source does not hold, and builds as with heights at points", async () => {
    const net = metro();
    const kept = new Map<string, (number | null)[]>();
    const asked: { key: string; points: boolean }[][] = [];
    const tiles = {
      tiles: vi.fn(async (asks: TerrainTileAsk[]) => {
        asked.push(asks.map((a) => ({ key: a.key, points: !!a.points })));
        return Promise.all(
          asks.map(async (a) => {
            if (!a.points) return kept.get(a.key) ?? null;
            const h = await steep(a.points);
            kept.set(a.key, h);
            return h;
          }),
        );
      }),
    };
    const byPoints = await loadRailEngine();
    const want = await buildWithTerrain(byPoints, net, steep);
    byPoints.dispose();

    const first = await loadRailEngine();
    expect(await buildWithTerrain(first, net, tiles)).toEqual(want);
    first.dispose();
    expect(kept.size).toBeGreaterThan(0);
    // The first asks without points; nothing is kept yet, so every tile is read with its points.
    expect(asked[0]!.every((a) => !a.points)).toBe(true);
    expect(
      asked
        .slice(1)
        .flat()
        .every((a) => a.points),
    ).toBe(true);

    // Built again (a new thread for the next change): every tile is kept, so none is read.
    asked.length = 0;
    const e = await loadRailEngine();
    const points = vi.spyOn(e, "terrainTilePoints");
    expect(await buildWithTerrain(e, net, tiles)).toEqual(want);
    expect(asked).toHaveLength(1);
    expect(asked[0]!.every((a) => !a.points)).toBe(true);
    expect(points).not.toHaveBeenCalled();
    e.dispose();
  });

  it("builds once when the source lists the tiles it keeps, as when it reads them after a first build", async () => {
    const net = metro();
    const byPoints = await loadRailEngine();
    const want = await buildWithTerrain(byPoints, net, steep);
    byPoints.dispose();
    // Kept by an earlier build, with one tile the railway does not need.
    const kept = new Map<string, (number | null)[]>();
    const keeping = {
      tiles: async (asks: TerrainTileAsk[]) =>
        Promise.all(
          asks.map(async (a) => {
            if (!a.points) return kept.get(a.key) ?? null;
            const h = await steep(a.points);
            kept.set(a.key, h);
            return h;
          }),
        ),
    };
    const first = await loadRailEngine();
    await buildWithTerrain(first, net, keeping);
    first.dispose();
    kept.set(
      "1/1",
      Array.from({ length: 33 * 33 }, () => 5_000),
    );
    const asked: number[] = [];
    const listed = {
      tiles: async (asks: TerrainTileAsk[]) => {
        asked.push(asks.length);
        return keeping.tiles(asks);
      },
      kept: async () => [...kept.keys()],
    };
    const e = await loadRailEngine();
    const build = vi.spyOn(e, "build");
    expect(await buildWithTerrain(e, net, listed)).toEqual(want);
    expect(build).toHaveBeenCalledTimes(1);
    expect(asked).toEqual([kept.size]);
    e.dispose();

    // A listing that fails costs only a build of the geometry, to learn which tiles the railway needs.
    const failing = { ...listed, kept: () => Promise.reject(new Error("gone")) };
    const again = await loadRailEngine();
    const builds = vi.spyOn(again, "build");
    const lines = vi.spyOn(again, "buildLines");
    expect(await buildWithTerrain(again, net, failing)).toEqual(want);
    expect(builds).toHaveBeenCalledTimes(1);
    expect(lines).toHaveBeenCalledTimes(1);
    again.dispose();
  });

  it("builds an engine's first railway once on the server, with the streets under it, as in two builds", async () => {
    const net = JSON.parse(wasm.RailDesigner.sample("regional_rail", ORIGIN[0], ORIGIN[1])) as Network;
    const heights = {
      tiles: async (asks: TerrainTileAsk[]) => asks.map((a) => a.points?.map(() => 60) ?? null),
    };
    // A street across the whole drawing, in every tile asked for.
    const street = async () =>
      `<osm version="0.6"><node id="1" lat="50.8" lon="7.0021"/><node id="2" lat="51" lon="7.0022"/>` +
      `<way id="9"><nd ref="1"/><nd ref="2"/><tag k="highway" v="residential"/></way></osm>`;
    // Without the geometry build, as before: a whole build to learn the tiles, then one with them.
    const before = await loadRailEngine();
    delete before.buildLines;
    const twice = vi.spyOn(before, "build");
    const want = await buildWithTerrain(before, net, heights, { fetch: street });
    expect(twice.mock.calls.length).toBeGreaterThan(1);
    expect(want.layers.level_crossings.features.length).toBeGreaterThan(0);
    before.dispose();

    const e = await loadRailEngine();
    const build = vi.spyOn(e, "build");
    const lines = vi.spyOn(e, "buildLines");
    expect(await buildWithTerrain(e, net, heights, { fetch: street })).toEqual(want);
    expect(build).toHaveBeenCalledTimes(1);
    // A later build of the same engine has its tiles: it builds at once.
    expect(await buildWithTerrain(e, net, heights, { fetch: street })).toEqual(want);
    expect(build).toHaveBeenCalledTimes(2);
    expect(lines).toHaveBeenCalledTimes(1);
    e.dispose();
  });

  it("makes the points of a few requests at a time, and keeps the tiles' order", async () => {
    // As many tiles as a national railway has, four points each.
    const want = Array.from({ length: 2_000 }, (_, i): [number, number] => [i, 7]);
    let made = 0;
    let answered = 0;
    let most = 0;
    const added: number[] = [];
    const e = {
      terrainTilePoints: (x: number, y: number): [number, number][] => {
        made++;
        most = Math.max(most, made - answered);
        return [0, 1, 2, 3].map((k) => [x + k / 10, y]);
      },
      addTerrainTile: (x: number, _y: number, h: ArrayLike<number | null>) => {
        expect(Array.from(h)).toEqual([x, x, x, x]);
        added.push(x);
      },
    };
    let asked = 0;
    const tiles = async (asks: TerrainTileAsk[]) => {
      if (!asks[0]!.points) return asks.map(() => null);
      // Later requests are answered before earlier ones.
      await new Promise((r) => setTimeout(r, 4 - (asked++ % 4)));
      answered += asks.length;
      return asks.map((a) => a.points!.map(([lon]) => Math.floor(lon)));
    };
    expect(await loadTerrainTiles(e, want, { tiles })).toEqual({ added: 2_000, failed: null });
    expect(added).toEqual(want.map(([x]) => x));
    // All of them at once filled a build's thread with 820 MB of points (SYR-B12).
    expect(most).toBeLessThanOrEqual(8 * 18);
  });

  it("keeps the points of a limited number of tiles", () => {
    const points = vi.fn((x: number, y: number) => JSON.stringify([[x, y]]));
    const first = wasmTilePoints(-1, -1, points);
    expect(wasmTilePoints(-1, -1, points)).toBe(first);
    expect(points).toHaveBeenCalledTimes(1);
    for (let i = 0; i < MAX_TILES; i++) wasmTilePoints(-2, i, points);
    expect(wasmTilePoints(-1, -1, points)).not.toBe(first);
    expect(wasmTilePoints(-1, -1, points)).toEqual([[-1, -1]]);
  });

  it("asks once for streets that do not load, says why, and asks again on the next build", async () => {
    const net = metro();
    const heights = {
      tiles: async (asks: TerrainTileAsk[]) => asks.map((a) => a.points?.map(() => 60) ?? null),
    };
    const fetch = vi.fn(() => Promise.reject(new Error("no streets today")));
    const failed = vi.fn();
    const e = await loadRailEngine();
    await buildWithTerrain(e, net, heights, { fetch, failed });
    const asked = fetch.mock.calls.length;
    expect(new Set(fetch.mock.calls.map((c) => JSON.stringify(c))).size).toBe(asked);
    expect(failed.mock.calls).toEqual([["no streets today"]]);
    await buildWithTerrain(e, net, heights, { fetch, failed });
    expect(fetch).toHaveBeenCalledTimes(2 * asked);
    e.dispose();
  });

  it("names the stall in the capacity run and on the noise map", async () => {
    const net = metro();
    const drawn = await buildDrawnNetwork(net, loadRailEngine, steep);
    if (typeof drawn === "string") throw new Error(drawn);
    expect(drawn.cannotRun).toHaveLength(1);
    expect(drawn.cannotRun[0]).toMatch(/^M1 has no trains: .*stalls on a gradient too steep/);
    const noise = await designSources(
      { streetLines: null, railway: net },
      "timetabled",
      loadRailEngine,
      null,
      steep,
    );
    expect(noise.lines).toEqual([]);
    expect(noise.notes).toEqual(drawn.cannotRun);
  });

  it("refuses, with the reason, when the heights do not load", async () => {
    const e = await loadRailEngine();
    await expect(buildWithTerrain(e, metro(), offline)).rejects.toThrow(REFUSED);
    e.dispose();
  });

  it("is how the scenarios, capacity run, noise map and GTFS feed plan the railway", async () => {
    const net = metro();
    const built = await buildRailway(net, loadRailEngine, steep);
    expect(Object.values(built.reports)[0]!.trips).toBe(0);
    await expect(buildRailway(net, loadRailEngine, offline)).rejects.toThrow(REFUSED);
    await expect(buildDrawnNetwork(net, loadRailEngine, offline)).rejects.toThrow(REFUSED);
    await expect(
      designSources({ streetLines: null, railway: net }, "timetabled", loadRailEngine, null, offline),
    ).rejects.toThrow(REFUSED);
    await expect(
      projectFeed({
        railway: net,
        streetLines: [],
        cal: calendarFrom(null),
        loadRail: loadRailEngine,
        fetchHeights: offline,
      }),
    ).rejects.toThrow(REFUSED);
  });

  it("gives the Timetables tab no trips and the reason when the heights do not load", async () => {
    const cal = calendarFrom(null);
    const { result } = renderHook(() => useRailPublications(metro(), cal, {}, null, loadRailEngine, offline));
    await waitFor(() => expect(result.current.error).toContain(REFUSED));
    expect(result.current.publications).toEqual({});
  });

  it("gives the network tables no service and the reason when the heights do not load", async () => {
    const net = metro();
    const { result } = renderHook(() => useRailBuild(net, loadRailEngine, offline));
    await waitFor(() => expect(result.current.build?.terrain).toBe("failed"));
    expect(result.current.build!.terrainError).toBe("offline");
    expect(result.current.build!.reports).toEqual({});
    expect(result.current.build!.timetable).toBeUndefined();
  });
});
