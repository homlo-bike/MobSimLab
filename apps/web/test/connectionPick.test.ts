import { describe, expect, it } from "vitest";
import { pickConnection, type ConnectionHit } from "../src/features/railways/connectionPick";
import type { ConnectionView } from "../src/features/railways/types";

/** A connection of station 1's end 0 to `tracks`, `used` when a track joins exactly those. */
const conn = (index: number, tracks: number[], used: boolean): ConnectionView => ({
  index,
  anchor: { type: "station", station: 1, end: 0, tracks },
  lonlat: [0, 0],
  tracks: tracks.length,
  used,
  level: "street",
  bearing_deg: 0,
  mode: "regional_rail",
});

describe("pickConnection", () => {
  it("does not take a main track that a double track already joins for a branch to a loop track (O78)", () => {
    // A station with four tracks: the double main line joins tracks 1 and 2 (0-based), loops 0 and 3 are free.
    const all = [
      conn(0, [0], false),
      conn(1, [1], false),
      conn(2, [2], false),
      conn(3, [3], false),
      conn(4, [1, 2], true),
    ];
    // Zoomed so that track ends 4 m apart are a few pixels apart: the click lands between loop 0 and main 1.
    const hits: ConnectionHit[] = [
      { c: all[0]!, px: 3, at: [0, 0] },
      { c: all[1]!, px: 2, at: [0, 4] },
    ];
    expect(pickConnection(hits, all, [-200, 0])?.anchor).toEqual(all[0]!.anchor);
  });
});
