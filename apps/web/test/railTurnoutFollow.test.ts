import { describe, expect, it } from "vitest";
import { sideTrackAt, turnoutToward } from "../src/features/railways/turnoutFollow";

const id = (p: [number, number]) => p;

describe("a turnout that follows the pointer", () => {
  // A track drawn eastwards from (0, 0) to (200, 0).
  const centre: [number, number][] = [
    [0, 0],
    [100, 0],
    [200, 0],
  ];

  it("leaves to the side the pointer is on and faces the way it is along the track", () => {
    expect(turnoutToward(centre, 50, [120, 30])).toEqual({ side: 1, direction: 1 });
    expect(turnoutToward(centre, 50, [120, -30])).toEqual({ side: -1, direction: 1 });
    expect(turnoutToward(centre, 150, [20, 30])).toEqual({ side: 1, direction: -1 });
    expect(turnoutToward(centre, 150, [20, -30])).toEqual({ side: -1, direction: -1 });
    // On top of the turnout the pointer says nothing.
    expect(turnoutToward(centre, 50, [50.5, 0.5])).toBeNull();
  });

  it("finds the track whose side a click is on, at the same level only, leaving out the track drawn", () => {
    const views = [
      {
        id: 1,
        tracks: 1,
        length_m: 200,
        centre,
        levels: [{ from_m: 0, to_m: 200, level: "street" }],
      },
      {
        id: 2,
        tracks: 2,
        length_m: 200,
        centre: centre.map(([x, y]) => [x, y + 40] as [number, number]),
        levels: [
          { from_m: 0, to_m: 100, level: "street" },
          { from_m: 100, to_m: 200, level: "underground" },
        ],
      },
    ];
    const ids = new Set([1, 2]);
    const hit = sideTrackAt(views, ids, [60, 3], null, "street", 5, 4, id);
    expect(hit).toMatchObject({ track: 1, tracks: 1 });
    expect(hit!.s).toBeCloseTo(60, 6);
    // Too far from both.
    expect(sideTrackAt(views, ids, [60, 20], null, "street", 5, 4, id)).toBeNull();
    // A double track reaches half its spacing further.
    expect(sideTrackAt(views, ids, [50, 33], null, "street", 5, 4, id)?.track).toBe(2);
    // Where it is underground, a street-level track is not joined to it.
    expect(sideTrackAt(views, ids, [150, 38], null, "street", 5, 4, id)).toBeNull();
    expect(sideTrackAt(views, ids, [150, 38], null, "underground", 5, 4, id)?.track).toBe(2);
    // The track being drawn is left out, and so is a track not in the drawing.
    expect(sideTrackAt(views, ids, [60, 3], 1, "street", 5, 4, id)).toBeNull();
    expect(sideTrackAt(views, new Set([2]), [60, 3], null, "street", 5, 4, id)).toBeNull();
  });
});
