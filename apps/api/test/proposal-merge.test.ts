import { describe, expect, it } from "vitest";
import { mergeJson, sameJson } from "../src/agents/merge";

/** Accepting a proposal built on an older version of a part merges only the agent's changes (Syria bug log). */
describe("merging a proposal onto later saves", () => {
  const base = {
    mode: "metro",
    tracks: [
      {
        id: 1,
        name: "T1",
        points: [
          [0, 0],
          [1, 0],
        ],
      },
      {
        id: 2,
        name: "T2",
        points: [
          [0, 1],
          [1, 1],
        ],
      },
    ],
    stations: [{ id: 44, name: "Daraa", x: 0, y: 0 }],
  };

  it("keeps tracks saved since and adds the agent's station (the Nasib case)", () => {
    // Live: the take-over redo added tracks 46 and 47 and station 45 after the agent started.
    const live = {
      ...base,
      tracks: [...base.tracks, { id: 46, name: "T46", points: [] }, { id: 47, name: "T47", points: [] }],
      stations: [...base.stations, { id: 45, name: "Izra", x: 5, y: 5 }],
    };
    const mine = { ...base, stations: [...base.stations, { id: 46, name: "Nasib", x: 9, y: 9 }] };
    const r = mergeJson(base, mine, live);
    expect(r).toEqual({
      doc: {
        ...live,
        stations: [...live.stations, { id: 46, name: "Nasib", x: 9, y: 9 }],
      },
    });
  });

  it("merges changes to different objects and different fields of one object", () => {
    const mine = {
      ...base,
      tracks: [{ ...base.tracks[0]!, name: "Main" }, base.tracks[1]!],
    };
    const live = {
      ...base,
      tracks: [
        {
          ...base.tracks[0]!,
          points: [
            [0, 0],
            [2, 0],
          ],
        },
        { ...base.tracks[1]!, name: "Branch" },
      ],
    };
    expect(mergeJson(base, mine, live)).toEqual({
      doc: {
        ...base,
        tracks: [
          {
            id: 1,
            name: "Main",
            points: [
              [0, 0],
              [2, 0],
            ],
          },
          { ...base.tracks[1]!, name: "Branch" },
        ],
      },
    });
  });

  it("removes what the agent removed, and keeps what was removed since", () => {
    const mine = { ...base, tracks: [base.tracks[0]!] };
    const live = { ...base, stations: [] };
    expect(mergeJson(base, mine, live)).toEqual({
      doc: { ...base, tracks: [base.tracks[0]!], stations: [] },
    });
  });

  it("names the places both changed differently, and merges nothing then", () => {
    const mine = { ...base, stations: [{ ...base.stations[0]!, x: 1 }], mode: "tram" };
    const live = { ...base, stations: [{ ...base.stations[0]!, x: 2 }] };
    expect(mergeJson(base, mine, live)).toEqual({ conflicts: ["stations › id 44 (Daraa) › x"], more: 0 });
    // Two different objects added under the same id.
    const a = { ...base, stations: [...base.stations, { id: 46, name: "Nasib", x: 9, y: 9 }] };
    const b = { ...base, stations: [...base.stations, { id: 46, name: "Khabab", x: 3, y: 3 }] };
    expect(mergeJson(base, a, b)).toEqual({ conflicts: ["stations › id 46 (Nasib)"], more: 0 });
    // Changed by the agent, removed since; and removed by the agent, changed since.
    expect(mergeJson(base, mine, { ...base, stations: [] })).toEqual({
      conflicts: ["stations › id 44 (Daraa)"],
      more: 0,
    });
    expect(mergeJson(base, { ...base, stations: [] }, live)).toEqual({
      conflicts: ["stations › id 44 (Daraa)"],
      more: 0,
    });
  });

  it("takes arrays without ids whole from the side that changed them", () => {
    const mine = {
      ...base,
      tracks: [
        {
          ...base.tracks[0]!,
          points: [
            [0, 0],
            [3, 3],
          ],
        },
        base.tracks[1]!,
      ],
    };
    expect(mergeJson(base, mine, base)).toEqual({ doc: mine });
    const live = {
      ...base,
      tracks: [
        {
          ...base.tracks[0]!,
          points: [
            [0, 0],
            [4, 4],
          ],
        },
        base.tracks[1]!,
      ],
    };
    expect(mergeJson(base, mine, live)).toEqual({ conflicts: ["tracks › id 1 (T1) › points"], more: 0 });
  });

  it("merges onto a part first saved after the agent started, and compares regardless of key order", () => {
    expect(mergeJson(undefined, { values: { a: 1 } }, { values: { b: 2 } })).toEqual({
      doc: { values: { b: 2, a: 1 } },
    });
    expect(sameJson({ a: 1, b: [1, { c: 2, d: 3 }] }, { b: [1, { d: 3, c: 2 }], a: 1 })).toBe(true);
    expect(sameJson({ a: 1 }, { a: 1, b: 2 })).toBe(false);
  });
});
