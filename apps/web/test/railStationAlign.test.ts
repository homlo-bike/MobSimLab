import { describe, expect, it } from "vitest";
import { bearingOf, rotationAlongTrack, rotationOf } from "../src/features/railways/stationAlign";
import type { Network, RailView, Station } from "../src/features/railways/types";

const station = (rotation_deg: number): Station =>
  ({ id: 1, name: "S", x: 0, y: 0, rotation_deg, level: 0 }) as unknown as Station;
// Local metres are the "lon/lat" numbers themselves here.
const local = (ll: [number, number]): [number, number] => [ll[0], ll[1]];
const doc = (tracks: { id: number; start?: unknown; end?: unknown }[]) => ({ tracks }) as unknown as Network;
const view = (tracks: { id: number; centre: [number, number][] }[]) => ({ tracks }) as unknown as RailView;

describe("station bearing", () => {
  it("turns a rotation counter-clockwise from east into a compass bearing and back", () => {
    expect(bearingOf(0)).toBe(90);
    expect(bearingOf(90)).toBe(0);
    expect(bearingOf(221)).toBe(229);
    expect(rotationOf(229)).toBe(221);
    expect(rotationOf(0)).toBe(90);
  });
});

describe("aligning a station to a track", () => {
  it("lays the station along the nearest track, the way nearer to its rotation now", () => {
    // A track running north-east 20 m from the station, and one further away running north.
    const v = view([
      {
        id: 1,
        centre: [
          [-100, -80],
          [100, 120],
        ],
      },
      {
        id: 2,
        centre: [
          [50, -100],
          [50, 100],
        ],
      },
    ]);
    const d = doc([{ id: 1 }, { id: 2 }]);
    expect(rotationAlongTrack(station(10), d, v, local)).toBe(45);
    // Facing the other way, it keeps facing that way along the track.
    expect(rotationAlongTrack(station(200), d, v, local)).toBe(225);
  });

  it("leaves out the station's own tracks and tracks too far away", () => {
    const v = view([
      {
        id: 1,
        centre: [
          [0, 0],
          [100, 0],
        ],
      },
      {
        id: 2,
        centre: [
          [-100, 500],
          [100, 500],
        ],
      },
    ]);
    const d = doc([{ id: 1, start: { type: "station", station: 1, end: 0, tracks: [] } }, { id: 2 }]);
    expect(rotationAlongTrack(station(30), d, v, local)).toBeNull();
  });
});
