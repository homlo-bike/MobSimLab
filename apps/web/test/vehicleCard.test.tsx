/**
 * The vehicle pop-up on the replay (road-sim/VehicleCard.tsx): the model with its coupled units and seats, what
 * the vehicle is doing and how late, its speed, next stops and trip end, the times ahead, the crowding row only
 * with saved riders, old replays without stop names, and Follow.
 */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

// deck.gl draws with WebGL, which the tests do not have: the overlay only keeps its layers.
vi.mock("@deck.gl/mapbox", () => ({
  MapboxOverlay: class {
    setProps() {}
  },
}));

import type { Map as MapLibreMap } from "maplibre-gl";
import { setOwnVehicles } from "../src/features/fleet/registry";
import { vehicleSeats } from "../src/features/fleet/seats";
import type { OwnVehicle } from "../src/features/fleet/model";
import { ReplayDeck } from "../src/features/road-sim/replayDeck";
import { CALL_FIRST, CALL_LAST, readCalls, type HourLinkRiders } from "../src/features/road-sim/replayInfo";
import { statusState, tripEnd, VehicleCard, vehicleModel } from "../src/features/road-sim/VehicleCard";
import type { Replay } from "../src/features/road-sim/types";
import { vehicleVisualsFrom } from "../src/workspace/preferences";

afterEach(() => {
  cleanup();
  setOwnVehicles([]);
});

const BEGIN = 8 * 3600; // 28 800
const visuals = vehicleVisualsFrom({ values: {}, visuals: undefined });

/** Text without the isolates round the stop names. */
const plain = (s: string | null) => (s ?? "").replace(/[\u2068\u2069]/g, "");

/** Standing samples at one place, moving at 30 km/h, no battery. */
const samples = (n: number) => Array.from({ length: n }, () => [700000, 5000000, 90, 30, -1]).flat();

/**
 * A metro train of two coupled MP 14 units: left Alpha on time and Beta 130 s late (08:01:20), then Gamma, Delta
 * and Epsilon still ahead; Epsilon ends its service. Its track runs 08:00 to 08:13:10, then it parks.
 */
function metro(over: Partial<Replay> = {}): Replay {
  return {
    version: 1,
    begin: BEGIN,
    frame_s: 10,
    frames: 100,
    lines: [{ index: 0, name: "M14", color: "#62259d", mode: "metro", length_m: 240, width_m: 2.45 }],
    vehicles: [
      {
        id: "rail:0",
        line: 0,
        number: 3,
        slot_out: null,
        slot_in: [7, 50],
        f0: 0,
        s: samples(80),
        catalogue: "alstom_mp14-paris-8-car",
        st: [
          [28850, 28850, 28860, 0, 0],
          [28950, 29070, 29080, 0, 1],
          [29100, -1, -1, 0, 2],
          [29200, -1, -1, 0, 3],
          [29400, -1, -1, CALL_LAST, 4],
        ].flat(),
      },
    ],
    stops: [
      { id: "rail:a", name: "Alpha", platform: "1", at: null },
      { id: "rail:b", name: "Beta", platform: "2", at: null },
      { id: "rail:c", name: "Gamma", platform: "1", at: null },
      { id: "rail:d", name: "Delta", at: null },
      { id: "rail:e", name: "Epsilon", at: null },
    ],
    events: [],
    ...over,
  };
}

/** A deck at a set moment that keeps its draw listeners, and a map that records where it was moved. */
function fakes(t: number) {
  const draws = new Set<() => void>();
  const deck = {
    time: () => t,
    visuals: () => visuals,
    onDraw: (f: () => void) => {
      draws.add(f);
      return () => draws.delete(f);
    },
    selectedAt: () => [7, 50] as [number, number],
  };
  const handlers = new Map<string, Set<() => void>>();
  const map = {
    getCenter: () => ({ toArray: () => [8.5, 47.37] }),
    easeTo: vi.fn(),
    on: (e: string, f: () => void) => handlers.set(e, (handlers.get(e) ?? new Set()).add(f)),
    off: (e: string, f: () => void) => handlers.get(e)?.delete(f),
    fire: (e: string) => handlers.get(e)?.forEach((f) => f()),
  };
  return { deck: deck as unknown as ReplayDeck, map, draws };
}

function card(r: Replay, t: number, riders?: HourLinkRiders) {
  const f = fakes(t);
  render(
    <VehicleCard
      replay={r}
      deck={f.deck}
      map={f.map as unknown as MapLibreMap}
      id="rail:0"
      {...(riders ? { riders } : {})}
    />,
  );
  return f;
}

describe("what the vehicle card works out", () => {
  it("ends a trip before the next trip's first stop, at a turn at the same stop, or where its service ends", () => {
    const calls = readCalls(
      [
        [0, 0, 0, CALL_FIRST, 0],
        [10, 10, 10, 0, 1],
        [20, 20, 20, 0, 2],
        [30, 30, 30, CALL_FIRST, 2],
        [40, 40, 40, 0, 1],
        [50, 50, 50, 0, 0],
        [60, 60, 60, 0, 0],
        [70, 70, 70, 0, 1],
        [80, 80, 80, CALL_LAST, 2],
        [90, 90, 90, 0, 3],
      ].flat(),
      5,
    );
    expect(tripEnd(calls, 0)?.index).toBe(2);
    // Turning at its terminus: the rail engine marks no first stops, the same stop twice ends the trip.
    expect(tripEnd(calls, 4)?.index).toBe(5);
    expect(tripEnd(calls, 6)?.index).toBe(8);
    expect(tripEnd(calls, 9)?.index).toBe(9);
    expect(tripEnd([], 0)).toBeNull();
  });

  it("colours the status as the map colours the vehicle", () => {
    expect(statusState("parked", 0, visuals)).toBe("parked");
    expect(statusState("to_service", 0, visuals)).toBe("out_of_service");
    expect(statusState("to_depot", 600, visuals)).toBe("out_of_service");
    expect(statusState("in_service", 60, visuals)).toBe("on_time");
    expect(statusState("in_service", 130, visuals)).toBe("late");
    expect(statusState("in_service", 600, visuals)).toBe("very_late");
  });

  it("finds the catalogue train and its coupled units, and nothing without a catalogue id", () => {
    const r = metro();
    const m = vehicleModel(r, r.vehicles[0]!)!;
    expect(m).toMatchObject({ id: "alstom_mp14-paris-8-car", mode: "metro", length_m: 120, units: 2 });
    expect(m.capacity).toBeGreaterThan(0);
    const bare = { ...r.vehicles[0]! };
    delete bare.catalogue;
    expect(vehicleModel(r, bare)).toBeNull();
    expect(vehicleModel(r, { ...bare, catalogue: "no-such-vehicle" })).toBeNull();
    // An old coupled-train id: its unit, three of them by the train's length.
    const s70 = metro({
      lines: [{ index: 0, name: "Blue", color: "#0055aa", mode: "light_rail", length_m: 86.22 }],
      vehicles: [{ ...r.vehicles[0]!, catalogue: "siemens_s70-twin-cities-3car" }],
    });
    expect(vehicleModel(s70, s70.vehicles[0]!)).toMatchObject({ id: "siemens_s70-twin-cities", units: 3 });
    // A replay without the line's length: one unit.
    const short = metro({ lines: [{ index: 0, name: "M14", color: "#62259d", mode: "metro" }] });
    expect(vehicleModel(short, short.vehicles[0]!)!.units).toBe(1);
  });

  it("reads the seats from the catalogue file, or from the project's own vehicle", async () => {
    expect(await vehicleSeats("alstom_mp14-paris-8-car")).toBe(184);
    expect(await vehicleSeats("no-such-vehicle")).toBeNull();
    setOwnVehicles([{ id: "own-bus", mode: "bus", seats: 28 } as OwnVehicle]);
    expect(await vehicleSeats("own-bus")).toBe(28);
  });
});

describe("the vehicle card", () => {
  it("shows the model, what the train is doing, its next stops, trip end and times", async () => {
    // 08:01:30, ten seconds after leaving Beta 130 s late.
    card(metro(), 29090);
    expect(screen.getByText(/Alstom MP 14/)).toBeTruthy();
    expect(screen.getByText(/2 units coupled/)).toBeTruthy();
    expect(screen.getByText(/240 m long/)).toBeTruthy();
    // Seats of both units, from the catalogue file.
    expect(await screen.findByText(/368 seats/)).toBeTruthy();
    expect(screen.getByTestId("vehicle-status").textContent).toBe("In service, 2 min late");
    expect(screen.getByText("30 km/h")).toBeTruthy();
    // No battery: no charge.
    expect(screen.queryByText("Charge")).toBeNull();
    const rows = screen.getAllByRole("listitem").map((li) => plain(li.textContent));
    expect(rows).toEqual([
      // Not reached in the replay: estimated from its planned departure and the delay now.
      "Gamma, platform 1in 2 min",
      "Deltain 4 min",
      // The end of the trip once, after the stops before it.
      "End station: Epsilonin 7 min",
    ]);
    expect(screen.getByText("Next arrival")).toBeTruthy();
    expect(screen.getByText("End of service")).toBeTruthy();
    // Parked in its slot after its track ends at 08:13:10.
    expect(screen.getByText("Back at depot").nextSibling?.textContent).toBe("in 9 min");
    // No riders saved with the run yet: no crowding row.
    expect(screen.queryByTestId("vehicle-crowding")).toBeNull();
    expect(screen.queryByText(/Re-run the simulation/)).toBeNull();
  });

  it("says how full it is, estimated, when the run saved the riders of each link and hour", async () => {
    const riders: HourLinkRiders = (_hour, from, to) =>
      from === 1 && to === 2 ? { riders: 500, vehicles: 1 } : null;
    card(metro(), 29090, riders);
    // 500 riders, 368 seats, 1,864 places: standing.
    expect((await screen.findByTestId("vehicle-crowding")).textContent).toContain("Standing room only");
    expect(screen.getByTestId("vehicle-crowding").textContent).toContain("estimated");
    // The bar: 500 of 1,864 places, the seats ending at 368.
    expect((screen.getByTestId("vehicle-crowding-bar") as HTMLElement).style.width).toBe("27%");
  });

  it("says parked before the train leaves, and shows no stops", () => {
    const r = metro();
    const parked = metro({ vehicles: [{ ...r.vehicles[0]!, f0: 50, slot_out: [7, 50] }] });
    card(parked, BEGIN + 100);
    expect(screen.getByTestId("vehicle-status").textContent).toBe("Parked");
    expect(screen.queryByText("Next stops")).toBeNull();
    expect(screen.getByText("0 km/h")).toBeTruthy();
  });

  it("asks for a re-run where an old replay has no stop names or vehicle model", () => {
    const r = metro();
    const st = r.vehicles[0]!.st!.filter((_, i) => i % 5 !== 4);
    const bare = { ...r.vehicles[0]!, st };
    delete bare.catalogue;
    const old = metro({ vehicles: [bare] });
    delete old.stops;
    card(old, 29090);
    expect(plain(screen.getAllByRole("listitem")[0]!.textContent)).toBe("—in 2 min");
    expect(screen.getByText("Re-run the simulation to see stop names.")).toBeTruthy();
    expect(screen.getByText(/does not record the vehicle model/)).toBeTruthy();
  });

  it("keeps the end of the trip when its terminus was passed without a recorded stop", () => {
    const r = metro();
    // Delta has no times while Epsilon, later, was reached: Epsilon still ends the trip, Delta is left out.
    const st = [
      [28850, 28850, 28860, 0, 0],
      [28950, 29070, 29080, 0, 1],
      [29100, -1, -1, 0, 2],
      [29200, -1, -1, 0, 3],
      [29300, -1, -1, 0, 3],
      [29400, -1, -1, CALL_FIRST, 4],
    ].flat();
    card(metro({ vehicles: [{ ...r.vehicles[0]!, st }] }), 29090);
    const rows = screen.getAllByRole("listitem").map((li) => plain(li.textContent));
    expect(rows.at(-1)).toMatch(/^End station: Delta/);
    expect(rows.some((x) => x.startsWith("Epsilon"))).toBe(false);
  });

  it("follows the vehicle with the map until the map is dragged", () => {
    const { map, draws } = card(metro(), 29090);
    const follow = screen.getByRole("button", { name: "Follow" });
    expect(follow.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(follow);
    expect(follow.getAttribute("aria-pressed")).toBe("true");
    expect(map.easeTo).toHaveBeenCalledWith(expect.objectContaining({ center: [7, 50], duration: 0 }));
    // The map's own move draws the replay again: no second jump to the same place.
    act(() => draws.forEach((f) => f()));
    expect(map.easeTo).toHaveBeenCalledTimes(1);
    act(() => map.fire("dragstart"));
    expect(follow.getAttribute("aria-pressed")).toBe("false");
  });

  it("follows the replay's clock, at most four times a second", () => {
    vi.useFakeTimers();
    try {
      let t = 29090;
      const draws = new Set<() => void>();
      const deck = {
        time: () => t,
        visuals: () => visuals,
        onDraw: (f: () => void) => {
          draws.add(f);
          return () => draws.delete(f);
        },
        selectedAt: () => null,
      } as unknown as ReplayDeck;
      const map = { on: vi.fn(), off: vi.fn() } as unknown as MapLibreMap;
      render(<VehicleCard replay={metro()} deck={deck} map={map} id="rail:0" />);
      expect(plain(screen.getAllByRole("listitem")[0]!.textContent)).toContain("in 2 min");
      // The replay plays on two minutes; the card catches up within a quarter of a second.
      t = 29210;
      act(() => draws.forEach((f) => f()));
      act(() => draws.forEach((f) => f()));
      act(() => vi.advanceTimersByTime(250));
      expect(plain(screen.getAllByRole("listitem")[0]!.textContent)).toBe("Gamma, platform 1in 20 s");
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("the replay overlay while a pop-up follows its vehicle", () => {
  it("draws once more for the view a draw listener moves to, and not in the middle of telling the listeners", () => {
    const handlers = new Map<string, Set<() => void>>();
    const fire = (e: string) => handlers.get(e)?.forEach((f) => f());
    let center: [number, number] = [7, 50];
    const map = {
      getZoom: () => 10,
      addControl: vi.fn(),
      removeControl: vi.fn(),
      getCenter: () => ({ toArray: () => center }),
      getBounds: () => ({ getWest: () => 6, getEast: () => 8, getSouth: () => 49, getNorth: () => 51 }),
      on: (e: string, f: () => void) => handlers.set(e, (handlers.get(e) ?? new Set()).add(f)),
      off: (e: string, f: () => void) => handlers.get(e)?.delete(f),
    };
    const deck = new ReplayDeck(map as unknown as MapLibreMap, metro());
    const order: string[] = [];
    deck.onDraw(() => order.push("draw"));
    // A follower: moves the map (a jump ends its move at once) only when the vehicle is somewhere new.
    let followed = "";
    deck.onDraw(() => {
      const at = deck.selectedAt() ?? [7, 50];
      const key = `${at[0]},${at[1]}`;
      if (key === followed) return;
      followed = key;
      center = [at[0] + 1, at[1]];
      order.push("move");
      fire("moveend");
    });
    // A far jump on the time slider while paused.
    deck.setTime(29590, visuals);
    // The move's draw comes after every listener heard the first, and only once.
    expect(order).toEqual(["draw", "move", "draw"]);
    expect(deck.time()).toBe(29590);
    expect(deck.visuals()).toBe(visuals);
    // A move of the person's own still draws again.
    fire("moveend");
    expect(order).toEqual(["draw", "move", "draw", "draw"]);
  });
});
