import { describe, expect, it } from "vitest";
import { emptyNetwork, newTrack, pickElement } from "../src/features/railways/doc";
import {
  freeTrackEnds,
  joinAtFreeEnds,
  reverseTrack,
  withTrackCount,
} from "../src/features/railways/trackEnds";
import type { ConnectionView, Network, RailView, Track } from "../src/features/railways/types";

const OPTS = {
  tracks: 2 as const,
  level: "street" as const,
  power: "auto" as const,
  use: "running" as const,
};

/** A track between two free points through the given points. */
function track(
  d: Network,
  id: number,
  from: [number, number],
  to: [number, number],
  pts: [number, number][] = [],
) {
  const t = newTrack(d, { type: "free", x: from[0], y: from[1] }, OPTS);
  return {
    ...t,
    id,
    points: pts.map(([x, y]) => ({ x, y })),
    end: { type: "free", x: to[0], y: to[1], level: "street" },
  } as Track;
}

describe("snap points on drawn tracks", () => {
  const base = emptyNetwork("metro", [7, 50.9]);

  it("lists the free ends of drawn tracks, with their map position, leaving out the draft", () => {
    const a = track(base, 1, [0, 0], [100, 0]);
    const b = track(base, 2, [0, 50], [100, 50]);
    const view = {
      handles: [
        { track: 1, kind: "start", index: null, lonlat: [7, 50.9], level: "street" },
        { track: 1, kind: "end", index: null, lonlat: [7.001, 50.9], level: "street" },
        { track: 2, kind: "end", index: null, lonlat: [7.001, 50.901], level: "street" },
      ],
    } as unknown as RailView;
    const ends = freeTrackEnds({ ...base, tracks: [a, b] }, view, 2);
    expect(ends.map((e) => [e.track, e.end, e.x, e.y])).toEqual([
      [1, "start", 0, 0],
      [1, "end", 100, 0],
    ]);
  });

  it("leaves out an end another track already meets, unless that track is the draft (SYR-B2)", () => {
    const a = track(base, 1, [0, 0], [100, 0]);
    // Meets a's start, with other settings: the two stay tracks of their own.
    const b = { ...track(base, 2, [0, 0], [-100, 0]), level: "cutting" as const };
    const view = {
      handles: [
        { track: 1, kind: "start", index: null, lonlat: [7, 50.9], level: "street" },
        { track: 1, kind: "end", index: null, lonlat: [7.001, 50.9], level: "street" },
        { track: 2, kind: "start", index: null, lonlat: [7, 50.9], level: "cutting" },
        { track: 2, kind: "end", index: null, lonlat: [6.999, 50.9], level: "cutting" },
      ],
    } as unknown as RailView;
    const d = { ...base, tracks: [a, b] };
    expect(freeTrackEnds(d, view).map((e) => [e.track, e.end])).toEqual([
      [1, "end"],
      [2, "end"],
    ]);
    // While track 2 is being drawn from a's start, a's start is still a snap point.
    expect(freeTrackEnds(d, view, 2).map((e) => [e.track, e.end])).toEqual([
      [1, "start"],
      [1, "end"],
    ]);
  });

  it("lists each line of a double track's free end as a snap point for a single track", () => {
    const a = track(base, 1, [0, 0], [100, 0]);
    // Lines 2 m either side of the end, as the view draws them.
    const dLat = 2 / 111_320;
    const view = {
      handles: [{ track: 1, kind: "end", index: null, lonlat: [7.001, 50.9], level: "street" }],
      tracks: [
        {
          id: 1,
          lines: [[[7.001, 50.9 + dLat, 100]], [[7.001, 50.9 - dLat, 100]]],
        },
      ],
    } as unknown as RailView;
    const ends = freeTrackEnds(
      { ...base, tracks: [{ ...a, start: { type: "station", station: 9, end: 0, tracks: [0, 1] } }] },
      view,
    );
    expect(ends.map((e) => [e.end, e.tracks, e.line ?? null])).toEqual([
      ["end", 2, null],
      ["end", 1, 0],
      ["end", 1, 1],
    ]);
    expect(ends[1]!.x).toBeCloseTo(100, 6);
    expect(ends[1]!.y).toBeCloseTo(2, 3);
    expect(ends[2]!.y).toBeCloseTo(-2, 3);
  });

  it("continues a track drawn from another's free end into one track that keeps the old id", () => {
    const a = track(base, 1, [0, 0], [100, 0], [[50, 0]]);
    const b = track(base, 2, [100, 0], [200, 80], [[150, 0]]);
    const [d, id] = joinAtFreeEnds({ ...base, tracks: [a, b] }, 2);
    expect(id).toBe(1);
    expect(d.tracks).toHaveLength(1);
    const t = d.tracks[0]!;
    expect(t.start).toEqual(a.start);
    expect(t.points.map((p) => [p.x, p.y])).toEqual([
      [50, 0],
      [100, 0],
      [150, 0],
    ]);
    expect(t.end).toMatchObject({ x: 200, y: 80 });
  });

  it("keeps sections drawn on from a track end as tracks of their own when their settings differ", () => {
    // Damascus, Qadam–Hijaz: an existing tunnel, then a cutting, then a new tunnel became one track with the
    // first one's settings.
    const a = { ...track(base, 1, [0, 0], [100, 0]), level: "underground" as const, existing: true };
    const b = { ...track(base, 2, [100, 0], [200, 0]), level: "cutting" as const };
    const c = {
      ...track(base, 3, [200, 0], [300, 0]),
      level: "underground" as const,
      tunnel: "tbm" as const,
    };
    const [d1, id1] = joinAtFreeEnds({ ...base, tracks: [a, b] }, 2);
    expect(id1).toBe(2);
    expect(d1.tracks).toEqual([a, b]);
    const [d2] = joinAtFreeEnds({ ...base, tracks: [b, c] }, 3);
    expect(d2.tracks).toEqual([b, c]);
    // The same settings still make one track.
    const e = { ...track(base, 4, [100, 0], [200, 0]), level: "underground" as const, existing: true };
    expect(joinAtFreeEnds({ ...base, tracks: [a, e] }, 4)[0].tracks).toHaveLength(1);
  });

  it("does not join a track drawn to where two tracks meet already (SYR-B2)", () => {
    const a = track(base, 1, [0, 0], [100, 0]);
    const b = { ...track(base, 2, [100, 0], [200, 0]), level: "cutting" as const };
    // Same settings as a, drawn to the point where a and b meet.
    const c = track(base, 3, [100, 0], [100, 100]);
    const [d, id] = joinAtFreeEnds({ ...base, tracks: [a, b, c] }, 3);
    expect(id).toBe(3);
    expect(d.tracks).toEqual([a, b, c]);
  });

  it("turns a new track round to join an end-to-end snap, and joins both ends across a gap", () => {
    const a = track(base, 1, [0, 0], [100, 0]);
    const c = track(base, 3, [300, 0], [400, 0]);
    // Drawn from c's start back to a's end.
    const b = track(base, 2, [300, 0], [100, 0], [[200, 10]]);
    const [d, id] = joinAtFreeEnds({ ...base, tracks: [a, c, b] }, 2);
    expect(d.tracks).toHaveLength(1);
    expect(id).toBe(1);
    const t = d.tracks[0]!;
    expect(t.start).toMatchObject({ x: 0, y: 0 });
    expect(t.end).toMatchObject({ x: 400, y: 0 });
    expect(t.points.map((p) => [p.x, p.y])).toEqual([
      [100, 0],
      [200, 10],
      [300, 0],
    ]);
  });

  it("keeps a track with switches as it is: the new one goes after it, or the two only meet", () => {
    const a = track(base, 1, [100, 0], [0, 0]);
    const withSwitch = {
      ...base,
      switches: [
        { id: 9, kind: "crossover", track: 1, s: 20, element: "x", side: 1, direction: 1, flip: false },
      ],
    } as Network;
    // At a's end: the new track goes after it and a keeps its id and chainages.
    const after = track(base, 2, [0, 0], [-100, 0]);
    const [d1, id1] = joinAtFreeEnds({ ...withSwitch, tracks: [a, after] }, 2);
    expect(id1).toBe(1);
    expect(d1.tracks).toHaveLength(1);
    expect(d1.tracks[0]!.start).toEqual(a.start);
    // At a's start, without the drawing's geometry: joining would move the switch's chainage by an unknown
    // length, so the two tracks only meet.
    const before = track(base, 3, [100, 0], [200, 0]);
    const [d2] = joinAtFreeEnds({ ...withSwitch, tracks: [a, before] }, 3);
    expect(d2.tracks.map((t) => t.id)).toEqual([1, 3]);
  });

  it("extends a track with switches at its start: the new part goes before it and the switches move along", () => {
    const geometry = { anchorAt: () => null, radiusM: 300 };
    const a = track(base, 1, [100, 0], [0, 0]);
    const pinned = {
      ...base,
      switches: [
        { id: 9, kind: "turnout", track: 1, s: 20, element: "x", side: 1, direction: 1, flip: false },
        { id: 8, kind: "turnout", track: 7, s: 5, element: "x", side: 1, direction: 1, flip: false },
      ],
      signals: [
        { id: 20, at: { type: "track", track: 1, line: 0, s: 60 }, facing: 1, kind: "main", name: "" },
        { id: 21, at: { type: "station", station: 4, track: 0, x: 3 }, facing: 1, kind: "main", name: "" },
      ],
    } as Network;
    // Drawn from a's start onwards (so it has to be turned round), straight on: 100 m more.
    const more = { ...track(base, 3, [100, 0], [200, 0]), name: "new part" };
    const [d, id] = joinAtFreeEnds({ ...pinned, tracks: [a, more] }, 3, geometry);
    expect(id).toBe(1);
    expect(d.tracks).toHaveLength(1);
    const t = d.tracks[0]!;
    // One track from the far end of the new part to a's end, with a's id and settings.
    expect(t.start).toMatchObject({ x: 200, y: 0 });
    expect(t.end).toEqual(a.end);
    expect(t.points.map((p) => [p.x, p.y])).toEqual([[100, 0]]);
    expect([t.id, t.name]).toEqual([1, ""]);
    // What stood on a is where it was: 100 m further along the longer track; the rest is untouched.
    expect(d.switches.map((w) => [w.id, w.s])).toEqual([
      [9, 120],
      [8, 5],
    ]);
    expect(d.signals!.map((g) => g.at)).toEqual([
      { type: "track", track: 1, line: 0, s: 160 },
      { type: "station", station: 4, track: 0, x: 3 },
    ]);
    // Round a corner, the curve at each corner point is shorter than the two straights it replaces.
    const bent = track(base, 4, [100, 300], [100, 0], [[400, 300]]);
    const [d3] = joinAtFreeEnds({ ...pinned, tracks: [a, bent] }, 4, geometry);
    const moved = d3.switches[0]!.s - 20;
    expect(moved).toBeLessThan(300 + Math.hypot(300, 300));
    expect(moved).toBeGreaterThan(300 + Math.hypot(300, 300) - 250);
    // Two tracks that both carry switches still only meet when one would have to be turned round.
    const other = track(base, 7, [100, 0], [300, 0]);
    const [d4] = joinAtFreeEnds({ ...pinned, tracks: [a, other] }, 7, geometry);
    expect(d4.tracks.map((x) => x.id)).toEqual([1, 7]);
  });

  it("turns a track round with its leads and curve radii", () => {
    const t = {
      ...track(base, 1, [0, 0], [10, 0], [[5, 1]]),
      lead_start_m: 12,
      lead_end_m: 30,
      radius_start_m: 300,
    };
    const r = reverseTrack(t);
    expect(r.start).toEqual(t.end);
    expect(r.end).toEqual(t.start);
    expect([r.lead_start_m, r.lead_end_m, r.radius_end_m]).toEqual([30, 12, 300]);
  });
});

describe("picking an element", () => {
  it("picks a switch lying over its track before the track", () => {
    const d = {
      ...emptyNetwork("metro", [7, 50.9]),
      tracks: [{ id: 1 } as Track],
      switches: [{ id: 2 } as Network["switches"][number]],
    } as Network;
    expect(pickElement(d, [1, 2])).toBe(2);
    expect(pickElement(d, [1])).toBe(1);
    expect(pickElement(d, [5])).toBeNull();
  });
});

describe("number of tracks", () => {
  // Station 6's end 0: tracks 1, 2 and 3 alone, and the pairs 1+2 and 2+3; another track joins track 3.
  const conn = (tracks: number[], used = false): ConnectionView =>
    ({
      index: 0,
      anchor: { type: "station", station: 6, end: 0, tracks },
      lonlat: [0, 0],
      tracks: tracks.length,
      used,
      level: "street",
      bearing_deg: 0,
      mode: "regional_rail",
    }) as ConnectionView;
  const conns = [conn([0]), conn([1]), conn([2], true), conn([0, 1]), conn([1, 2], true)];
  const siding = (tracks: number[]): Track =>
    ({
      id: 113,
      tracks: tracks.length,
      start: { type: "station", station: 6, end: 0, tracks },
      end: { type: "free", x: 0, y: 0 },
    }) as unknown as Track;

  it("moves a station end to as many station tracks when a siding is made double or single (B073)", () => {
    // Made double, the siding joins its station track and the free one beside it, not one another track joins.
    expect(withTrackCount(siding([1]), 2, conns).start).toEqual({
      type: "station",
      station: 6,
      end: 0,
      tracks: [0, 1],
    });
    expect(withTrackCount(siding([1]), 2, conns).tracks).toBe(2);
    // Made single, the first of its station tracks.
    expect(withTrackCount(siding([0, 1]), 1, conns).start).toEqual({
      type: "station",
      station: 6,
      end: 0,
      tracks: [0],
    });
    // No station tracks to fit: the end stays, and the design check says so.
    expect(withTrackCount(siding([1]), 2, []).start).toEqual(siding([1]).start);
    // A free end does not change.
    expect(withTrackCount(siding([1]), 2, conns).end).toEqual({ type: "free", x: 0, y: 0 });
  });
});
