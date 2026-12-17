import { describe, expect, it } from "vitest";
import { CLASS_ORDER, nearAny, railStationClass, STOP_RULES, stopRadius } from "../src/map/stopRules";
import { shapeZooms, stationMarks } from "../src/features/railways/stationMarks";
import type { StationView } from "../src/features/railways/types";

const tram = { id: 1, mode: "tram", platform_edges: 2 };
const metro = { id: 1, mode: "metro", platform_edges: 2 };

describe("station classes", () => {
  it("makes a plain tram stop a tram stop and a plain metro station a station", () => {
    expect(railStationClass(tram, [], false)).toBe("tram");
    expect(railStationClass({ ...tram, mode: "light_rail" }, [], false)).toBe("tram");
    expect(railStationClass(metro, [], false)).toBe("station");
  });

  it("makes a line's end, two lines or a big heavy rail station main", () => {
    expect(railStationClass(tram, [{ stations: [1, 2, 3] }], false)).toBe("main");
    expect(railStationClass(tram, [{ stations: [0, 1, 3] }, { stations: [4, 1, 5] }], false)).toBe("main");
    expect(railStationClass({ ...metro, platform_edges: 4 }, [], false)).toBe("main");
    // Four faces make no tram stop main.
    expect(railStationClass({ ...tram, platform_edges: 4 }, [], false)).toBe("tram");
  });

  it("makes three lines or a stop of another mode a hub", () => {
    const through = [0, 1, 2];
    expect(
      railStationClass(tram, [{ stations: through }, { stations: through }, { stations: through }], false),
    ).toBe("hub");
    expect(railStationClass(tram, [], true)).toBe("hub");
  });

  it("counts a stop within the distance as the same place", () => {
    expect(nearAny([36.3, 33.5], [[36.3005, 33.5]], 100)).toBe(true);
    expect(nearAny([36.3, 33.5], [[36.31, 33.5]], 100)).toBe(false);
  });
});

describe("the rulebook", () => {
  it("shows a dot before the name and the name before the real shape, for every class", () => {
    for (const c of CLASS_ORDER) {
      const r = STOP_RULES[c];
      expect(r.dot).toBeLessThan(r.name);
      if (r.shape !== null) expect(r.name).toBeLessThan(r.shape);
      expect(r.dotPx).toBeLessThan(r.symbolPx);
      expect(r.textPx).toBeGreaterThanOrEqual(11);
    }
  });

  it("brings more important rail and street classes in no later than less important ones", () => {
    // Cable car and ferry stops rank with tram stops (the rulebook's priority 4), so they are left out here.
    const chain = CLASS_ORDER.filter((c) => c !== "kit");
    for (let i = 1; i < chain.length; i++) {
      const more = STOP_RULES[chain[i - 1]!];
      const less = STOP_RULES[chain[i]!];
      expect(more.dot).toBeLessThanOrEqual(less.dot);
    }
  });

  it("grows the mark from dot to symbol", () => {
    expect(stopRadius(STOP_RULES.tram)).toEqual(["interpolate", ["linear"], ["zoom"], 13, 2, 15, 3.5]);
    expect(stopRadius(STOP_RULES.bus)).toEqual(["interpolate", ["linear"], ["zoom"], 14, 2, 16, 3.5]);
  });
});

describe("stationMarks", () => {
  const st = (id: number, lonlat: [number, number]): StationView =>
    ({ id, name: `S${id}`, mode: "tram", platform_edges: 2, lonlat }) as StationView;

  it("gives each station its class, the selected flag and an interchange with a street stop", () => {
    const marks = stationMarks(
      [st(1, [36.3, 33.5]), st(2, [36.31, 33.5]), st(3, [36.32, 33.5])],
      [{ stations: [1, 2] }],
      [[36.3201, 33.5]],
      150,
      2,
    );
    expect(marks.features.map((f) => f.properties)).toEqual([
      { id: 1, name: "S1", cls: "main", selected: false, z: 3 },
      { id: 2, name: "S2", cls: "main", selected: true, z: 3 },
      { id: 3, name: "S3", cls: "hub", selected: false, z: 3 },
    ]);
  });
});

describe("shapeZooms", () => {
  it("gives each station the zoom its platforms take over from, by its class", () => {
    const marks = stationMarks(
      [
        { id: 1, name: "A", mode: "tram", platform_edges: 2, lonlat: [36.3, 33.5] },
        { id: 2, name: "B", mode: "tram", platform_edges: 2, lonlat: [36.31, 33.5] },
        { id: 3, name: "C", mode: "tram", platform_edges: 2, lonlat: [36.32, 33.5] },
      ] as StationView[],
      [{ stations: [1, 2, 3] }],
      [],
      150,
      null,
    );
    // The ends of the line are main stations (15), the stop between them a tram stop (16).
    expect([...shapeZooms(marks)]).toEqual([
      [1, 15],
      [2, 16],
      [3, 15],
    ]);
  });
});
