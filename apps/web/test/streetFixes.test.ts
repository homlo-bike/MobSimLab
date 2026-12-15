import { describe, expect, it, vi } from "vitest";
import { backAlong, streetCheckFix } from "../src/features/street-lines/streetFixes";
import type { LineView } from "../src/features/street-lines/types";

const tx = { moveTo: (s: string) => `Move to ${s}`, moveBack: (d: string) => `Move back ${d}` };

/** A line of two stops 0.001° of longitude apart along the equator (about 111 m). */
function line(message: { key: string; args: Record<string, string> }): LineView {
  return {
    points: [
      {
        id: 1,
        seq: 0,
        kind: "stop",
        name: "A",
        lonlat: [0, 0],
        status: "ok",
        message: null,
        bearing_deg: null,
        bay: null,
      },
      {
        id: 2,
        seq: 1,
        kind: "stop",
        name: "B",
        lonlat: [0.001, 0],
        status: "warning",
        message: "x",
        message_msg: message,
        bearing_deg: null,
        bay: null,
      },
    ],
    legs: [
      {
        index: 0,
        from: 1,
        to: 2,
        coords: [
          [0, 0],
          [0.001, 0],
        ],
        length_m: 111,
        time_s: 20,
        direct_m: 111,
        status: "ok",
      },
    ],
  } as unknown as LineView;
}

describe("fixes of the street line checks", () => {
  it("finds the place a length back along a route", () => {
    const p = backAlong(
      [
        [0, 0],
        [0.001, 0],
      ],
      11.1,
    )!;
    expect(p[0]).toBeCloseTo(0.0009, 5);
    expect(
      backAlong(
        [
          [0, 0],
          [0.001, 0],
        ],
        500,
      ),
    ).toEqual([0, 0]);
  });

  it("moves a stop just before a junction back until it is clear of it", () => {
    const msg = { key: "street.line.stop_near_junction", args: { distance: "8 m", limit: "20 m" } };
    const v = line(msg);
    const move = vi.fn();
    const [f] = streetCheckFix(msg, 2, v, move, tx);
    expect(f!.label).toBe("Move back 14 m");
    f!.run();
    expect(move.mock.calls[0]![0]).toBe(2);
    expect(move.mock.calls[0]![1][0]).toBeCloseTo(0.001 - 14 / 111_195, 6);
  });

  it("moves a stop to the street it is served from", () => {
    const msg = {
      key: "street.line.stop_moved",
      args: { from: "Hauptstraße", to: "Bahnhofstraße", distance: "40 m" },
    };
    const move = vi.fn();
    const [f] = streetCheckFix(msg, 2, line(msg), move, tx);
    expect(f!.label).toBe("Move to Bahnhofstraße");
    f!.run();
    expect(move).toHaveBeenCalledWith(2, [0.001, 0]);
    expect(streetCheckFix({ key: "street.line.not_on_road" }, 2, line(msg), move, tx)).toEqual([]);
  });
});
