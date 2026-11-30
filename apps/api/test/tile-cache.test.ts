import { describe, expect, it } from "vitest";
import { TileCache } from "../src/basemaps/tile-cache";

const tile = (bytes: number, maxAgeS: number) => ({
  body: Buffer.alloc(bytes, 1),
  contentType: "image/png",
  maxAgeS,
});

describe("map layer tiles kept in memory (code review P5)", () => {
  it("keeps a tile only as long as its service allows, at most an hour, and tells how long is left", () => {
    let now = 0;
    const c = new TileCache(1000, () => now);
    c.set("a", tile(10, 600));
    c.set("forbidden", tile(10, 0));
    c.set("long", tile(10, 86_400));
    expect(c.get("forbidden")).toBeUndefined();
    now = 100_000;
    expect(c.get("a")?.maxAgeS).toBe(500);
    expect(c.get("long")?.maxAgeS).toBe(3_500);
    now = 600_000;
    expect(c.get("a")).toBeUndefined();
    now = 3_600_000;
    expect(c.get("long")).toBeUndefined();
  });

  it("drops the tiles read longest ago when memory is full, and leaves out a tile too large to keep", () => {
    const c = new TileCache(80, () => 0);
    for (const k of "abcdefgh") c.set(k, tile(10, 60));
    expect(c.get("a")).toBeDefined();
    c.set("i", tile(10, 60));
    expect(c.get("b")).toBeUndefined();
    expect(c.get("a")).toBeDefined();
    expect(c.get("i")).toBeDefined();
    c.set("huge", tile(11, 60));
    expect(c.get("huge")).toBeUndefined();
    c.clear();
    expect(c.get("a")).toBeUndefined();
  });
});
