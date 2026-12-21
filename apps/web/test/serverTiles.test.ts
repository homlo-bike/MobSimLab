import { describe, expect, it } from "vitest";
import { tileSpan } from "../src/features/street-lines/tiles";
import { viewTiles } from "../src/server/mapView";
import { tilesOf } from "../src/server/streetLayout";

const WORLD: [number, number, number, number] = [-180, -90, 180, 90];

describe("street tiles of an agent's box (H2)", () => {
  it("counts a world-sized box from its ranges, poles included", () => {
    const { count } = tileSpan(WORLD);
    expect(count).toBe(2 ** 14 * 2 ** 14);
  });

  it("refuses a world-sized box at once instead of listing its tiles", () => {
    const started = Date.now();
    expect(viewTiles(WORLD)).toBeNull();
    expect(() => tilesOf(WORLD)).toThrow(/street tiles, more than/);
    expect(Date.now() - started).toBeLessThan(100);
  });

  it("lists a street-sized box", () => {
    const box: [number, number, number, number] = [36.29, 33.5, 36.3, 33.51];
    const tiles = viewTiles(box)!;
    expect(tiles.length).toBe(tileSpan(box).count);
    expect(tilesOf(box)).toEqual(tiles);
  });
});
