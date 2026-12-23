import { cleanup, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { TRAM_COLOR, vehiclesAt, withTrams } from "../src/features/road-sim/replay";
import { TramLinesTable } from "../src/features/road-sim/RoadResults";
import type { Replay } from "../src/features/road-sim/types";
import { renderWithJobs } from "./withJobs";

/** The railway's trams in a road run: their lines in the results, their stays on the streets in the replay. */

afterEach(() => {
  cleanup();
});

const replay = (): Replay => ({
  version: 1,
  begin: 25_200,
  frame_s: 2,
  frames: 10,
  lines: [{ index: 0, name: "7", color: "#d2392c", mode: "bus" }],
  vehicles: [
    {
      id: "L0v0",
      line: 0,
      number: 1,
      slot_out: null,
      slot_in: null,
      f0: 0,
      s: [854_000, 4_737_000, 90, 30, -1],
    },
  ],
  events: [],
  // Two stays of T1 trams and one of T2: from frame 3 to 5, and so on.
  trams: [
    {
      line: "T1",
      f0: 3,
      s: [854_100, 4_737_000, 90, 20, 854_110, 4_737_000, 90, 25, 854_120, 4_737_000, 90, 0],
    },
    { line: "T2", f0: 0, s: [854_200, 4_737_100, 0, 10] },
    { line: "T1", f0: 7, s: [854_300, 4_737_000, 270, 15] },
  ],
});

describe("trams in a road run", () => {
  it("become lines and vehicles of the replay after the street lines", () => {
    const r = withTrams(replay());
    expect(r.lines.map((l) => [l.index, l.name, l.mode, l.color])).toEqual([
      [0, "7", "bus", "#d2392c"],
      [1, "T1", "tram", TRAM_COLOR],
      [2, "T2", "tram", TRAM_COLOR],
    ]);
    const trams = r.vehicles.filter((v) => v.only_on_track);
    expect(trams.map((v) => [v.line, v.number, v.f0])).toEqual([
      [1, 1, 3],
      [2, 1, 0],
      [1, 2, 7],
    ]);
    // Five numbers per frame, as the street lines' vehicles, with no battery.
    expect(trams[0]!.s).toEqual([
      854_100, 4_737_000, 90, 20, -1, 854_110, 4_737_000, 90, 25, -1, 854_120, 4_737_000, 90, 0, -1,
    ]);
    // The trams are taken in once: applied again, nothing changes.
    expect(r.trams).toBeUndefined();
    expect(withTrams(r)).toBe(r);
    // A replay without trams is left as it is.
    const plain = { ...replay(), trams: undefined };
    expect(withTrams(plain)).toBe(plain);
  });

  it("are on the map only while on a street", () => {
    const r = withTrams(replay());
    const at = (frame: number) =>
      vehiclesAt(r, r.begin + frame * r.frame_s)
        .filter((v) => v.id.startsWith("tram:"))
        .map((v) => v.id);
    expect(at(0)).toEqual(["tram:1"]);
    expect(at(2)).toEqual([]);
    expect(at(4)).toEqual(["tram:0"]);
    expect(at(5)).toEqual(["tram:0"]);
    expect(at(6)).toEqual([]);
    expect(at(7)).toEqual(["tram:2"]);
    // Halfway between two frames, it is between its two places.
    const mid = vehiclesAt(r, r.begin + 3.5 * r.frame_s).find((v) => v.id === "tram:0")!;
    expect(mid.lonlat[0]).toBeCloseTo(8.54105, 6);
    // The bus stays where its track ends, as before.
    expect(vehiclesAt(r, r.begin + 9 * r.frame_s).some((v) => v.id === "L0v0")).toBe(true);
  });

  it("list each tram line's punctuality, time lost and conflicts in the results", () => {
    renderWithJobs(
      <TramLinesTable
        lines={[
          {
            line: "T1",
            trams: 6,
            departures: 18,
            punctuality: 0.83,
            mean_delay_s: 41.4,
            lost_signals_s: 152.2,
            lost_traffic_s: 17.6,
            conflicts: 3,
          },
          {
            line: "T2",
            trams: 1,
            departures: 0,
            punctuality: null,
            mean_delay_s: null,
            lost_signals_s: 0,
            lost_traffic_s: 0,
          },
        ]}
      />,
    );
    expect(screen.getByText("Street trams")).toBeTruthy();
    expect(screen.getByText(/6 trams · 83% on time, 41 s late/)).toBeTruthy();
    expect(screen.getByText(/2.5 min at lights, 18 s in traffic · 3 conflicts/)).toBeTruthy();
    // Without departures there, no punctuality; without conflicts counted, none shown.
    expect(screen.getByText(/ 1 tram(?!s)/)).toBeTruthy();
    expect(screen.queryAllByText(/on time/)).toHaveLength(1);
    expect(screen.queryAllByText(/conflicts/)).toHaveLength(1);
  });
});
