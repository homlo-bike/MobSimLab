import { describe, expect, it } from "vitest";
import { buildingClashes, clashBody, tilesFor, type ClashItem } from "../src/street-network/building-clashes";

/** A square building of about 20 m a side with its south-west corner at (lon, lat). */
const square = (id: string, lon: number, lat: number) => {
  const d = 0.0002;
  return {
    id,
    ring: [
      [lon, lat],
      [lon + d, lat],
      [lon + d, lat + d],
      [lon, lat + d],
      [lon, lat],
    ] as [number, number][],
  };
};
const M = 1 / 111_320;

describe("buildings near infrastructure", () => {
  const lat = 33.5;
  const lon = 36.3;
  const k = Math.cos((lat * Math.PI) / 180);

  it("finds a track running through a building, and under it in a tunnel", () => {
    const through: ClashItem = {
      kind: "line",
      level: "street",
      coords: [
        [lon - 0.001, lat + 0.0001],
        [lon + 0.001, lat + 0.0001],
      ],
    };
    const tunnel: ClashItem = { ...through, level: "below" };
    const b = [square("a", lon, lat)];
    expect(buildingClashes([through], b).features[0]?.properties.clash).toBe("through");
    expect(buildingClashes([tunnel], b).features[0]?.properties.clash).toBe("under");
    // Through wins over under when both reach the building.
    expect(buildingClashes([tunnel, through], b).features[0]?.properties.clash).toBe("through");
  });

  it("finds a stop on a building's outer wall and a track near it, not a tunnel beside it", () => {
    const b = [square("a", lon, lat)];
    const stop: ClashItem = { kind: "point", level: "street", coords: [[lon - (0.5 * M) / k, lat + 0.0001]] };
    expect(buildingClashes([stop], b).features[0]?.properties.clash).toBe("touching");
    const near: ClashItem = {
      kind: "line",
      level: "above",
      coords: [
        [lon - (3 * M) / k, lat - 0.001],
        [lon - (3 * M) / k, lat + 0.001],
      ],
    };
    expect(buildingClashes([near], b).features[0]?.properties.clash).toBe("near");
    expect(buildingClashes([{ ...near, level: "below" }], b).features).toEqual([]);
    expect(buildingClashes([near], b, 2).features).toEqual([]);
  });

  it("counts a street line only when it runs through a building", () => {
    const b = [square("a", lon, lat)];
    const along: ClashItem = {
      kind: "route",
      level: "street",
      coords: [
        [lon - (0.5 * M) / k, lat - 0.001],
        [lon - (0.5 * M) / k, lat + 0.001],
      ],
    };
    expect(buildingClashes([along], b).features).toEqual([]);
    const across: ClashItem = {
      ...along,
      coords: [
        [lon - 0.001, lat + 0.0001],
        [lon + 0.001, lat + 0.0001],
      ],
    };
    expect(buildingClashes([across], b).features[0]?.properties.clash).toBe("through");
  });

  it("counts a building read from two tiles once, and leaves far buildings out", () => {
    const line: ClashItem = {
      kind: "line",
      level: "street",
      coords: [
        [lon - 0.001, lat + 0.0001],
        [lon + 0.001, lat + 0.0001],
      ],
    };
    const out = buildingClashes(
      [line],
      [square("a", lon, lat), square("a", lon, lat), square("far", lon + 0.01, lat)],
    );
    expect(out.features.map((f) => f.properties.id)).toEqual(["a"]);
  });

  it("reads the tiles along the items with a margin", () => {
    const tiles = tilesFor(
      [
        {
          kind: "line",
          level: "street",
          coords: [
            [lon, lat],
            [lon + 0.05, lat],
          ],
        },
      ],
      10,
    );
    expect(tiles.length).toBeGreaterThanOrEqual(3);
    expect(new Set(tiles).size).toBe(tiles.length);
  });

  it("refuses malformed bodies", () => {
    expect(
      clashBody.safeParse({ items: [{ kind: "line", level: "street", coords: [[200, 0]] }] }).success,
    ).toBe(false);
    expect(clashBody.safeParse({ items: [], near_m: 500 }).success).toBe(false);
    expect(
      clashBody.safeParse({ items: [{ kind: "point", level: "street", coords: [[1, 2]] }] }).success,
    ).toBe(true);
  });
});
