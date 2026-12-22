import { gunzipSync } from "node:zlib";
import { BadRequestException } from "@nestjs/common";
import { describe, expect, it } from "vitest";
import { tileOf } from "../src/simulation/road";
import { demandBody } from "../src/simulation/runs.controller";
import {
  demandTiles,
  gzipList,
  MAX_DEMAND_TILES,
  RESTARTED_WHILE_LOADING,
  RunsService,
} from "../src/simulation/runs.service";

const bundle = (centroids: unknown[]) =>
  JSON.stringify({ version: 1, zones: centroids.map((c, i) => ({ id: `z${i}`, centroid: c })) });

describe("demand run street tiles", () => {
  it("packs tiles that arrive out of order into one gzipped list, in order", async () => {
    const list = gzipList();
    list.put(2, "<osm>c</osm>");
    list.put(0, '<osm a="1">a</osm>');
    list.put(1, "<osm>b</osm>");
    const text = gunzipSync(await list.finish()).toString();
    expect(JSON.parse(text)).toEqual(['<osm a="1">a</osm>', "<osm>b</osm>", "<osm>c</osm>"]);
    const empty = gzipList();
    expect(JSON.parse(gunzipSync(await empty.finish()).toString())).toEqual([]);
  });

  it("takes the tile of every zone centre and the tiles around it, once each", () => {
    const tiles = demandTiles(
      bundle([
        [8.54, 47.37],
        [8.5401, 47.3701],
      ]),
    );
    expect(tiles).toHaveLength(9);
    const [x, y] = tileOf(8.54, 47.37);
    expect(tiles).toContainEqual([x, y]);
    expect(tiles).toContainEqual([x - 1, y - 1]);
    expect(tiles).toContainEqual([x + 1, y + 1]);
  });

  it("grows with zones further apart and skips zones without a usable centre", () => {
    const near = demandTiles(bundle([[8.54, 47.37]]));
    const far = demandTiles(bundle([[8.54, 47.37], [8.7, 47.37], null, ["x", 1], [1, 89]]));
    expect(near).toHaveLength(9);
    expect(far).toHaveLength(18);
  });

  it("has nothing for a bundle without zones and refuses text that is not JSON", () => {
    expect(demandTiles(JSON.stringify({ version: 1 }))).toEqual([]);
    expect(() => demandTiles("not json")).toThrow(BadRequestException);
  });

  it("stops counting well past the limit", () => {
    const many = Array.from({ length: 2000 }, (_, i) => [8 + i * 0.05, 47]);
    const tiles = demandTiles(bundle(many));
    expect(tiles.length).toBeGreaterThan(MAX_DEMAND_TILES);
    expect(tiles.length).toBeLessThanOrEqual(4 * MAX_DEMAND_TILES + 9);
  });
});

describe("runs left loading their streets when the server stopped", () => {
  it("are settled as failed on start, so Saved runs does not show them queued for good", async () => {
    const calls: unknown[][] = [];
    const chain = {
      set: (v: unknown) => (calls.push(["set", v]), chain),
      where: (...a: unknown[]) => (calls.push(["where", ...a]), chain),
      execute: async () => [],
    };
    const db = { updateTable: (t: string) => (calls.push(["table", t]), chain) };
    const runs = new RunsService(
      db as never,
      null as never,
      null as never,
      null as never,
      null as never,
      null as never,
    );
    await runs.onApplicationBootstrap();
    expect(calls[0]).toEqual(["table", "simulation.run"]);
    expect(calls).toContainEqual(["where", "status", "=", "queued"]);
    expect(calls).toContainEqual(["where", "job_id", "is", null]);
    expect(calls).toContainEqual(["where", "kind", "in", ["demand", "road", "simulation"]]);
    const set = calls.find((c) => c[0] === "set")![1] as { status: string; error: string };
    expect(set.status).toBe("failed");
    expect(set.error).toBe(RESTARTED_WHILE_LOADING);
  });
});

describe("a quick demand run", () => {
  const body = (summary: Record<string, unknown>) => ({
    kind: "demand",
    bundle: bundle([[8.54, 47.37]]),
    values: {},
    summary: { zones: 1, stops: 0, lines: 0, ...summary },
  });

  it("is asked for in the summary, with true or not at all", () => {
    expect(demandBody.safeParse(body({ quick: true })).success).toBe(true);
    expect(demandBody.safeParse(body({})).success).toBe(true);
    expect(demandBody.safeParse(body({ quick: false })).success).toBe(false);
    expect(demandBody.safeParse(body({ quick: "yes" })).success).toBe(false);
  });
});
