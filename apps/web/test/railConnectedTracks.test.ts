import { describe, expect, it } from "vitest";
import { connectedTracks } from "../src/features/railways/trackEnds";
import type { Anchor, Network, Track } from "../src/features/railways/types";

const free = (x: number, y: number): Anchor => ({ type: "free", x, y });
const track = (id: number, start: Anchor, end: Anchor | null): Track =>
  ({ id, name: "", start, end, points: [], tracks: 1 }) as unknown as Track;

describe("select connected tracks", () => {
  it("follows free ends that meet, station ends on a shared station track and switches", () => {
    const doc = {
      stations: [{ id: 50 }],
      switches: [{ id: 60, track: 4 }],
      tracks: [
        track(1, free(0, 0), free(100, 0)),
        // Meets track 1's end.
        track(2, free(100, 0), { type: "station", station: 50, end: 0, tracks: [0] }),
        // Leaves the station's other end on the same station track.
        track(3, { type: "station", station: 50, end: 1, tracks: [0, 1] }, free(300, 0)),
        // Meets track 3 within a few millimetres.
        track(4, free(300.004, 0), free(400, 0)),
        // The branch off the switch on track 4.
        track(5, { type: "switch", switch: 60, leg: 0 }, free(450, 50)),
        // Another station track, at the other end: not the same line.
        track(6, { type: "station", station: 50, end: 1, tracks: [2] }, free(300, 100)),
        // Through the station on track 6's station track: joined to 6, not to the line through station track 0.
        track(7, { type: "station", station: 50, end: 0, tracks: [2] }, free(0, 100)),
        // Far away.
        track(8, free(1000, 0), free(1100, 0)),
      ],
    } as unknown as Network;
    expect(connectedTracks(doc, 1)).toEqual([1, 2, 3, 4, 5]);
    expect(connectedTracks(doc, 5)[0]).toBe(5);
    expect(new Set(connectedTracks(doc, 5))).toEqual(new Set([1, 2, 3, 4, 5]));
    expect(connectedTracks(doc, 8)).toEqual([8]);
    expect(connectedTracks(doc, 6)).toEqual([6, 7]);
    expect(connectedTracks(doc, 99)).toEqual([]);
  });
});
