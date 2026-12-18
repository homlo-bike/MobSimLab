import { describe, expect, it } from "vitest";
import { drawingTiles } from "../src/features/railways/drawingTiles";
import type { LonLat, RailView } from "../src/features/railways/types";

const view = (...centres: LonLat[][]) =>
  ({ tracks: centres.map((centre) => ({ centre })) }) as Pick<RailView, "tracks">;

describe("tiles under a drawing", () => {
  const a: LonLat[] = [
    [36.2, 33.5],
    [36.3, 33.55],
  ];
  const b: LonLat[] = [
    [37.1, 34.0],
    [37.12, 34.01],
  ];

  it("is the union of each track's tiles, sorted, each once", () => {
    const both = drawingTiles(view(a, b));
    expect(both).toEqual([...new Set([...drawingTiles(view(a)), ...drawingTiles(view(b))])].sort());
    expect(drawingTiles(view(a, a))).toEqual(drawingTiles(view(a)));
    expect(drawingTiles(null)).toEqual([]);
  });

  it("follows a track that moved, and gives the same tiles again for the same line", () => {
    const first = drawingTiles(view(a));
    const moved: LonLat[] = a.map(([lon, lat]) => [lon + 0.5, lat]);
    expect(drawingTiles(view(moved))).not.toEqual(first);
    expect(drawingTiles(view(a))).toEqual(first);
    expect(drawingTiles(view(a.map((p) => [...p] as LonLat)))).toEqual(first);
  });
});
