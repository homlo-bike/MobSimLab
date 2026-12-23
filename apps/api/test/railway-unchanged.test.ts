import { describe, expect, it } from "vitest";
import { railwayUnchanged } from "../src/simulation/project-runs";

/** A railway drawing with one track, as the railway tool saves it. */
const saved = {
  origin: [36.3, 33.5],
  mode: "mainline",
  stations: [],
  tracks: [
    {
      id: 1,
      points: [
        [0, 0],
        [100, 0],
      ],
    },
  ],
  switches: [],
};

describe("railway changes that change nothing", () => {
  it("saves no version for a join that joined nothing, even when the document was tidied", () => {
    // Syria, 22 Dec 2026: join_rail_track_ends with no ends to join saved a new version each time.
    const tidied = { ...saved, last_id: 1 };
    expect(
      railwayUnchanged({ action: "join_ends" }, { joined: { joined: 0, switches: 0 } }, tidied, saved),
    ).toBe(true);
    expect(railwayUnchanged({ action: "join_ends" }, {}, tidied, saved)).toBe(true);
  });

  it("saves a version for a join that joined or added something", () => {
    const joined = {
      ...saved,
      tracks: [
        {
          id: 1,
          points: [
            [0, 0],
            [200, 0],
          ],
        },
      ],
    };
    expect(
      railwayUnchanged({ action: "join_ends" }, { joined: { joined: 1, switches: 0 } }, joined, saved),
    ).toBe(false);
    expect(
      railwayUnchanged({ action: "join_ends" }, { joined: { joined: 0, switches: 1 } }, joined, saved),
    ).toBe(false);
  });

  it("saves no version when any change leaves the document as it was, whatever the order of its keys", () => {
    const same = {
      switches: [],
      tracks: [
        {
          points: [
            [0, 0],
            [100, 0],
          ],
          id: 1,
        },
      ],
      stations: [],
      mode: "mainline",
      origin: [36.3, 33.5],
    };
    expect(railwayUnchanged({ action: "remove" }, {}, same, saved)).toBe(true);
    const moved = {
      ...saved,
      tracks: [
        {
          id: 1,
          points: [
            [0, 0],
            [100, 5],
          ],
        },
      ],
    };
    expect(railwayUnchanged({ action: "remove" }, {}, moved, saved)).toBe(false);
  });
});
