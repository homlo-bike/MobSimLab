import { describe, expect, it } from "vitest";
import { emptyNetwork, newTrack } from "../src/features/railways/doc";
import {
  mergeAt,
  mergeAtFreeEnds,
  mergeEnds,
  mergeLengthM,
  stationStub,
  stubLengthM,
  withoutMerges,
} from "../src/features/railways/merges";
import { freeEnds, joinSelected, type EditView } from "../src/features/railways/trackEdit";
import type { Network, Track } from "../src/features/railways/types";

/** A track between two free points. */
function track(d: Network, id: number, from: [number, number], to: [number, number], tracks: 1 | 2): Track {
  const t = newTrack(
    d,
    { type: "free", x: from[0], y: from[1] },
    {
      tracks,
      level: "street",
      power: "auto",
      use: "running",
    },
  );
  return { ...t, id, end: { type: "free", x: to[0], y: to[1], level: "street" } } as Track;
}

const base = emptyNetwork("regional_rail", [7, 50.9]);
const turnout = () => "db-ew-190-1-9";

describe("merging a double track into a single track (Homlo, 18 and 20 Dec 2026)", () => {
  it("merges a single track drawn to a double track's middle snap point at the double track's end", () => {
    const d: Network = {
      ...base,
      tracks: [track(base, 1, [0, 0], [1000, 0], 2), track(base, 2, [1000, 0], [1500, 0], 1)],
    };
    const out = mergeAtFreeEnds(d, 2, turnout);
    const w = mergeAt(out, 1, "end");
    expect(w).toMatchObject({ kind: "merge", track: 1, direction: 1, element: "db-ew-190-1-9" });
    expect(out.tracks.find((t) => t.id === 2)!.start).toEqual({ type: "switch", switch: w!.id, leg: 0 });
    // The double track keeps its free end: the merge sits there.
    expect(out.tracks.find((t) => t.id === 1)!.end).toMatchObject({ type: "free", x: 1000, y: 0 });
  });

  it("merges a double track drawn from a single track's end, facing back at the double track's start", () => {
    const d: Network = {
      ...base,
      tracks: [track(base, 1, [0, 0], [500, 0], 1), track(base, 2, [500, 0], [1500, 0], 2)],
    };
    const out = mergeAtFreeEnds(d, 2, turnout);
    const w = mergeAt(out, 2, "start");
    expect(w).toMatchObject({ kind: "merge", track: 2, direction: -1 });
    expect(out.tracks.find((t) => t.id === 1)!.end).toEqual({ type: "switch", switch: w!.id, leg: 0 });
  });

  it("leaves ends of the same number of tracks, and an end that already has a merge, alone", () => {
    const same: Network = {
      ...base,
      tracks: [track(base, 1, [0, 0], [1000, 0], 2), track(base, 2, [1000, 0], [1500, 0], 2)],
    };
    expect(mergeAtFreeEnds(same, 2, turnout)).toBe(same);
    const d: Network = {
      ...base,
      tracks: [track(base, 1, [0, 0], [1000, 0], 2), track(base, 2, [1000, 0], [1500, 0], 1)],
    };
    const once = mergeEnds(d, { track: 1, end: "end" }, { track: 2, end: "start" }, "x")![0];
    expect(mergeEnds(once, { track: 1, end: "end" }, { track: 2, end: "start" }, "x")).toBeNull();
  });

  it("takes the merges off a double track made single, the single track ending where the merge was", () => {
    const d: Network = {
      ...base,
      tracks: [track(base, 1, [0, 0], [1000, 0], 2), track(base, 2, [1000, 0], [1500, 0], 1)],
    };
    const merged = mergeAtFreeEnds(d, 2, turnout);
    const out = withoutMerges(merged, 1);
    expect(out.switches).toEqual([]);
    expect(out.tracks.find((t) => t.id === 2)!.start).toMatchObject({ type: "free", x: 1000, y: 0 });
  });

  it("joins a double and a single track whose ends meet with a merge (Join tool)", () => {
    const d: Network = {
      ...base,
      tracks: [track(base, 1, [0, 0], [1000, 0], 2), track(base, 2, [1000, 0], [1500, 0], 1)],
    };
    const view: EditView = {
      tracks: [],
      switches: [],
      turnout: () => "db-ew-190-1-9",
    };
    const r = joinSelected(d, view, [2], (ll) => ll as [number, number]);
    expect("error" in r).toBe(false);
    if ("error" in r) return;
    expect(r.ids).toEqual([1]);
    const w = mergeAt(r.doc, 1, "end")!;
    expect(r.doc.tracks.find((t) => t.id === 2)!.start).toEqual({ type: "switch", switch: w.id, leg: 0 });
  });

  it("takes as much double track for a merge as the engine does", () => {
    const opt = (radius_m: number, crossing_ratio_n: number) => ({
      id: "x",
      label: "x",
      radius_m,
      crossing_ratio_n,
      diverging_speed_kmh: null,
      total_length_m: null,
      length_a_m: null,
    });
    expect(mergeLengthM(opt(190, 9), 4.5)).toBeCloseTo(61.66, 1);
    expect(mergeLengthM(opt(50, 6), 3.0)).toBeCloseTo(26.39, 1);
    expect(mergeLengthM(undefined, 4.5)).toBe(62);
    // A stub: the spread from the station's centres to the line's, the merge, and 10 m.
    expect(stubLengthM(4.5, 4.5, 600, 61.66)).toBeCloseTo(71.66, 2);
    expect(stubLengthM(8.5, 4.5, 600, 61.66)).toBeCloseTo(2 * Math.sqrt(600 * 2) + 71.66, 2);
  });

  it("draws a short double track out of a station's two tracks that merges at its far end", () => {
    const anchor = { type: "station" as const, station: 7, end: 1, tracks: [0, 1] };
    const [d, leg] = stationStub(
      base,
      { anchor, p: [100, 0], dir: [1, 0] },
      72,
      { level: "street", power: "auto", use: "running" },
      "db-ew-190-1-9",
      20,
    );
    const stub = d.tracks[0]!;
    expect(stub).toMatchObject({ id: 20, tracks: 2, start: anchor, end: { type: "free", x: 172, y: 0 } });
    const w = mergeAt(d, 20, "end")!;
    expect(w.id).toBe(21);
    expect(leg).toEqual({ type: "switch", switch: 21, leg: 0 });
  });

  it("no longer offers a merged end as a free end to snap to or join", () => {
    const d: Network = {
      ...base,
      tracks: [track(base, 1, [0, 0], [1000, 0], 2), track(base, 2, [1000, 0], [1500, 0], 1)],
    };
    const merged = mergeAtFreeEnds(d, 2, turnout);
    expect(freeEnds(merged).map((e) => [e.track, e.end])).toEqual([
      [1, 0],
      [2, 1],
    ]);
    // A third, single track drawn to the merged end gets no second merge there.
    const third: Network = {
      ...merged,
      tracks: [...merged.tracks, track(base, 3, [1000, 0], [1000, 400], 1)],
    };
    expect(mergeAtFreeEnds(third, 3, turnout).switches).toHaveLength(1);
  });
});
