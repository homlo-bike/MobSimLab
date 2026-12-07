import { describe, expect, it } from "vitest";
import { replayTrips, rgb } from "../src/features/road-sim/replayDeck";
import type { Replay } from "../src/features/road-sim/types";

const H = 3600;

const REPLAY: Replay = {
  version: 1,
  begin: 7 * H,
  frame_s: 10,
  frames: 5,
  lines: [{ index: 0, name: "Bus 1", color: "#123456", mode: "bus" }],
  vehicles: [
    {
      id: "L0v0",
      line: 0,
      number: 1,
      slot_out: [8.4, 47.3],
      slot_in: [8.41, 47.31],
      f0: 1,
      // Three frames: the middle one reached round a corner (via) from the first.
      s: [850000, 4737000, 0, 30, -1, 850100, 4737100, 0, 40, -1, 850200, 4737100, 90, 40, -1],
      via: { 1: [850000, 4737100] },
    },
    { id: "L0v1", line: 0, number: 2, slot_out: [8.4, 47.3], slot_in: [8.4, 47.3], f0: -1, s: [] },
  ],
  events: [],
};

describe("replay trails", () => {
  it("follows each vehicle out of its slot, through the corners it passed, and back into its slot", () => {
    const [trip, ...rest] = replayTrips(REPLAY);
    // A vehicle that never leaves its slot has no trail.
    expect(rest).toEqual([]);
    expect(trip!.path).toEqual([
      [8.4, 47.3],
      [8.5, 47.37],
      [8.5, 47.371],
      [8.501, 47.371],
      [8.502, 47.371],
      [8.41, 47.31],
    ]);
    // Seconds after the replay's start: out of the slot over the frame before its first, the corner halfway.
    [0, 10, 15, 20, 30, 40].forEach((t, i) => expect(trip!.timestamps[i]).toBeCloseTo(t, 6));
    for (let i = 1; i < trip!.timestamps.length; i++)
      expect(trip!.timestamps[i]!).toBeGreaterThan(trip!.timestamps[i - 1]!);
  });

  it("reads colours as deck.gl takes them", () => {
    expect(rgb("#123456")).toEqual([0x12, 0x34, 0x56, 255]);
    expect(rgb("#ffffff", 100)).toEqual([255, 255, 255, 100]);
    expect(rgb("teal")).toEqual([100, 116, 139, 255]);
  });
});
