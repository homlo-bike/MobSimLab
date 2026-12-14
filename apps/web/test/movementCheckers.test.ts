/** The movement checks themselves (test/movement/movementChecks.ts) find what they are meant to find. */
import { describe, expect, it } from "vitest";
import type { Replay } from "../src/features/road-sim/types";
import {
  collisions,
  jumpsAndSpeeds,
  offPath,
  PathIndex,
  railReplayProblems,
} from "../src/features/road-sim/movementChecks";

type LonLat = [number, number];

/** A straight east-west street at latitude 50, 1 km long; 0.0001° of longitude there is about 7.2 m. */
const STREET: LonLat[] = [
  [7, 50],
  [7.014, 50],
];

/** Purpose: a replay with one line of the given mode and vehicles at the given places, frame by frame. */
function replay(mode: string, vehicles: { at: LonLat; kmh: number }[][]): Replay {
  return {
    version: 1,
    begin: 0,
    frame_s: 10,
    frames: Math.max(...vehicles.map((v) => v.length)),
    lines: [{ index: 0, name: "L", color: "#000", mode }],
    vehicles: vehicles.map((fs, i) => ({
      id: `v${i}`,
      line: 0,
      number: i + 1,
      slot_out: null,
      slot_in: null,
      f0: 0,
      s: fs.flatMap((f) => [Math.round(f.at[0] * 1e5), Math.round(f.at[1] * 1e5), 90, f.kmh, -1]),
    })),
    events: [],
  };
}

/** 36 km/h is 100 m per 10 s frame, about 0.0014° of longitude. */
const along = (k: number, kmh = 36): { at: LonLat; kmh: number } => ({ at: [7 + k * 0.0014, 50], kmh });

describe("the movement checks", () => {
  const street = new PathIndex([STREET]);

  it("pass a vehicle that drives along its street at its speed", () => {
    const r = replay("bus", [[0, 1, 2, 3].map((k) => along(k))]);
    expect(offPath(r, () => street)).toEqual([]);
    expect(
      jumpsAndSpeeds(r, {
        offPathM: 6,
        maxSpeedKmh: { bus: 50 },
        jumpSlackM: 15,
        collisionM: 2,
        substeps: 4,
      }),
    ).toEqual([]);
  });

  it("find a vehicle away from its street", () => {
    const r = replay("bus", [[along(0), { at: [7.0014, 50.0003], kmh: 36 }, along(2)]]);
    expect(offPath(r, () => street).map((p) => p.kind)).toEqual(["offPath"]);
  });

  it("find a vehicle that jumps, and one faster than its mode allows", () => {
    const jump = replay("bus", [[along(0), along(1), along(6), along(7)]]);
    expect(jumpsAndSpeeds(jump).map((p) => p.kind)).toEqual(["teleport"]);
    const fast = replay("bus", [[along(0, 90), along(1, 90)]]);
    const limits = { offPathM: 6, maxSpeedKmh: { bus: 50 }, jumpSlackM: 15, collisionM: 2, substeps: 4 };
    expect(jumpsAndSpeeds(fast, limits).map((p) => p.kind)).toContain("tooFast");
  });

  it("allow a vehicle standing at both frames to run a short leg between them, but not further", () => {
    const limits = { offPathM: 6, maxSpeedKmh: { bus: 50 }, jumpSlackM: 15, collisionM: 2, substeps: 4 };
    const stand = (k: number) => ({ at: along(k).at, kmh: 0 });
    expect(jumpsAndSpeeds(replay("bus", [[stand(0), stand(1)]]), limits)).toEqual([]);
    expect(jumpsAndSpeeds(replay("bus", [[stand(0), stand(4)]]), limits).map((p) => p.kind)).toContain(
      "teleport",
    );
  });

  it("find two moving trains at the same place", () => {
    const r = replay("rail", [
      [along(0), along(1)],
      [along(2), along(1)],
    ]);
    expect(collisions(r, () => true).map((p) => p.kind)).toEqual(["collision"]);
  });

  it("find trains that leave the track, run too fast, jump or meet on one track (rail engine replay)", () => {
    const topology = JSON.stringify({
      sections: [
        { id: "a", from: "n1", to: "n2", length_m: 1000, speed_kmh: [{ from_m: 0, to_m: 1000, value: 40 }] },
        { id: "b", from: "n2", to: "n3", length_m: 1000, speed_kmh: [{ from_m: 0, to_m: 1000, value: 40 }] },
        {
          id: "far",
          from: "n8",
          to: "n9",
          length_m: 1000,
          speed_kmh: [{ from_m: 0, to_m: 1000, value: 40 }],
        },
      ],
      links: [{ node: "n2", a: { section: "a", end: "to" }, b: { section: "b", end: "from" } }],
    });
    const lines = [{ id: "L", units: 1, vehicle: { length_m: 50, top_speed_kmh: 60 } }];
    const run = (trains: number[][]) =>
      railReplayProblems(
        {
          begin: 0,
          frame_s: 10,
          frames: trains[0]!.length / 3,
          tracks: [
            ["a", 0],
            ["b", 0],
            ["far", 0],
          ],
          lines: [["L", "L"]],
          trains: trains.map((s, i) => ({ vehicle: i, line: 0, s })),
        },
        topology,
        lines,
      ).map((p) => p.kind);
    // From a onto b at 36 km/h: fine.
    expect(run([[0, 900, 36, 0, 1000, 36, 1, 100, 36]])).toEqual([]);
    // Off the end of a track, too fast for the track, onto a track it cannot reach.
    expect(run([[0, 900, 36, 0, 1200, 36]])).toContain("offPath");
    expect(run([[0, 100, 55, 0, 250, 55]])).toContain("tooFast");
    expect(run([[0, 900, 36, 2, 10, 36]])).toEqual(["teleport"]);
    // Two trains 20 m apart on one track, and two trains passing through each other.
    expect(
      run([
        [0, 100, 36, 0, 200, 36],
        [0, 120, 36, 0, 220, 36],
      ]),
    ).toEqual(["collision"]);
    expect(
      run([
        [0, 100, 36, 0, 200, 36],
        [0, 300, 36, 0, 190, 36],
      ]),
    ).toEqual(["collision"]);
  });
});
