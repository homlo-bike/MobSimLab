import { describe, expect, it } from "vitest";
import { MAX_TILE_LIST, tileCount, tilesFor, TooManyTilesError } from "../src/street-network/tiles";
import { MAX_PIECE_TILES, walkPieces } from "../src/agents/network.service";
import { applyChanges, EMPTY_DOC } from "../src/agents/scenario";

const WORLD: [number, number, number, number] = [-180, -90, 180, 90];

describe("street tiles of a box (H2)", () => {
  it("counts a world-sized box without listing it, and refuses to list it", () => {
    expect(tileCount(WORLD)).toBeGreaterThan(200_000_000);
    const started = Date.now();
    expect(() => tilesFor(WORLD)).toThrow(TooManyTilesError);
    expect(Date.now() - started).toBeLessThan(100);
  });

  it("lists a small box as before", () => {
    const box: [number, number, number, number] = [36.28, 33.5, 36.31, 33.52];
    const tiles = tilesFor(box);
    expect(tiles.length).toBe(tileCount(box));
    expect(tiles.length).toBeLessThanOrEqual(MAX_TILE_LIST);
    expect(tiles.length).toBeGreaterThan(0);
  });

  it("splits a large area into pieces without listing all of its tiles", () => {
    const wanted: [number, number][] = [[9800, 6500]];
    const huge: [number, number, number, number] = [-170, -60, 170, 60];
    expect(tileCount(huge)).toBeGreaterThan(100_000_000);
    const pieces = walkPieces(huge, wanted, 500);
    expect(pieces).toHaveLength(1);
    expect(pieces[0]!.tiles.length).toBeGreaterThan(0);
    expect(MAX_PIECE_TILES).toBeLessThan(MAX_TILE_LIST);
  });

  it("refuses a world-sized study area, and keeps a city-sized one", () => {
    expect(() => applyChanges(EMPTY_DOC, [{ op: "set_study_area", bbox: WORLD }])).toThrow(/smaller area/);
    const city: [number, number, number, number] = [36.2, 33.45, 36.4, 33.6];
    expect(applyChanges(EMPTY_DOC, [{ op: "set_study_area", bbox: city }]).study_area).toEqual(city);
  });
});
