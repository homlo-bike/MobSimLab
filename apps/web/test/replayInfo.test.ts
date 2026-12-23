/** What the replay pop-ups compute about a vehicle at a moment (road-sim/replayInfo.ts). */
import { describe, expect, it } from "vitest";
import { serviceAt, vehiclesAt } from "../src/features/road-sim/replay";
import {
  CALL_FIRST,
  crowding,
  currentLeg,
  delayAt,
  endCall,
  hourOf,
  nextCalls,
  readCalls,
  ridersOnBoard,
  ridersPerVehicle,
  skippedCalls,
  trackTimes,
  vehicleStatus,
  vehicleTimes,
  type HourLinkRiders,
} from "../src/features/road-sim/replayInfo";
import type { Replay } from "../src/features/road-sim/types";

type Vehicle = Replay["vehicles"][number];

const BEGIN = 8 * 3600; // 28 800
const FRAME = 10;

/** `n` samples standing at one place. */
const samples = (n: number) => Array.from({ length: n }, () => [700000, 5000000, 90, 30, -1]).flat();

/**
 * Two trips: first stop at 28 950, along the way at 29 070 (20 s late) and 29 170, the next trip's first stop at
 * 29 250 and back at the end at 29 380 (30 s late), leaving at 29 400.
 */
const ST = [
  [28950, 28950, 28960, 1],
  [29050, 29070, 29080, 0],
  [29150, 29170, 29180, 0],
  [29250, 29250, 29260, 1],
  [29350, 29380, 29400, 2],
].flat();

/** A vehicle with depot slots whose track runs frames 10 to 69: out at 28 890, first at 28 900, last at 29 490, parked at 29 500. */
function vehicle(over: Partial<Vehicle> = {}): Vehicle {
  return {
    id: "street:0:1",
    line: 0,
    number: 1,
    slot_out: [7, 50],
    slot_in: [7, 50],
    f0: 10,
    s: samples(60),
    st: ST,
    ...over,
  };
}

function replay(v: Vehicle, frames = 100): Replay {
  return {
    version: 1,
    begin: BEGIN,
    frame_s: FRAME,
    frames,
    lines: [{ index: 0, name: "Line 2", color: "#f00", mode: "bus" }],
    vehicles: [v],
    events: [],
  };
}

describe("readCalls", () => {
  it("reads four numbers per call with no stop, and -1 as not reached", () => {
    const c = readCalls([100, -1, -1, 2]);
    expect(c).toEqual([{ index: 0, planned_s: 100, arrive_s: null, depart_s: null, kind: 2, stop: null }]);
  });

  it("reads the stop as a fifth number when the replay has stop references", () => {
    const c = readCalls([100, 110, 120, 1, 7, 200, 210, 220, 0, -1], 5);
    expect(c.map((x) => x.stop)).toEqual([7, null]);
    expect(c[1]!.arrive_s).toBe(210);
  });

  it("is empty for a replay without stop times and ignores a cut-off call", () => {
    expect(readCalls(undefined)).toEqual([]);
    expect(readCalls([1, 2, 3])).toEqual([]);
  });
});

describe("trackTimes", () => {
  it("gives the clock times of a track with depot slots", () => {
    expect(trackTimes(replay(vehicle()), vehicle())).toEqual({
      out_s: 28890,
      first_s: 28900,
      last_s: 29490,
      parked_s: 29500,
      reaches_end: false,
    });
  });

  it("without slots starts and stops on the track, and is null for a vehicle that never left", () => {
    const v = vehicle({ slot_out: null, slot_in: null });
    const t = trackTimes(replay(v), v)!;
    expect([t.out_s, t.parked_s]).toEqual([28900, null]);
    expect(trackTimes(replay(vehicle({ f0: -1 })), vehicle({ f0: -1 }))).toBeNull();
  });
});

describe("vehicleStatus", () => {
  const v = vehicle();
  const r = replay(v);
  it.each([
    [28800, "parked"],
    [28889, "parked"],
    [28890, "parked"],
    [28891, "to_service"],
    [28949, "to_service"],
    [28950, "in_service"],
    [29200, "in_service"],
    [29399, "in_service"],
    [29400, "to_depot"],
    [29499, "to_depot"],
    [29500, "parked"],
    [29790, "parked"],
  ])("at %i is %s", (t, status) => {
    expect(vehicleStatus(r, v, t)).toBe(status);
  });

  it("is parked exactly when the map draws it parked, with and without depot slots", () => {
    const cases = [
      vehicle(),
      vehicle({ slot_out: null }),
      vehicle({ slot_in: null }),
      vehicle({ slot_out: null, slot_in: null }),
      vehicle({ f0: 40 }),
    ];
    for (const v2 of cases) {
      const r2 = replay(v2);
      for (let t = BEGIN; t <= 29790; t += 5)
        expect(vehicleStatus(r2, v2, t) === "parked", `t ${t}`).toBe(vehiclesAt(r2, t)[0]!.parked);
    }
  });

  it("agrees with the map's in-service colour at every second of the track", () => {
    for (let t = 28890; t < 29500; t++)
      expect(vehicleStatus(r, v, t) === "in_service").toBe(serviceAt(ST, t)!.in_service);
  });

  it("is parked when it never left, and null while it moves in a replay without stop times", () => {
    expect(vehicleStatus(replay(vehicle({ f0: -1 })), vehicle({ f0: -1 }), 29000)).toBe("parked");
    const old = vehicle({ st: undefined });
    expect(vehicleStatus(replay(old), old, 29000)).toBeNull();
    expect(vehicleStatus(replay(old), old, 28800)).toBe("parked");
  });

  it("leaves a vehicle without a slot to park in out of service where its track ends, as the map does", () => {
    const v2 = vehicle({ slot_in: null });
    expect(vehicleStatus(replay(v2), v2, 29700)).toBe("to_depot");
    expect(vehicleTimes(replay(v2), v2, 29450).depot).toBeNull();
  });

  it("does not park a vehicle without a slot whose track runs to the end of the replay", () => {
    const v2 = vehicle({ slot_in: null, f0: 40, s: samples(60) });
    const r2 = replay(v2);
    expect(trackTimes(r2, v2)!.reaches_end).toBe(true);
    expect(vehicleStatus(r2, v2, 29790)).toBe("to_depot");
  });

  it("is never in service when it did not reach its first call", () => {
    const v2 = vehicle({ st: [28950, -1, -1, 1, 29350, -1, -1, 2] });
    expect(vehicleStatus(replay(v2), v2, 29200)).toBe("to_service");
  });
});

/** The calls of ST with the second call missing from the stop log. */
const SKIPPED = [
  [28950, 28950, 28960, 1],
  [29050, -1, -1, 0],
  [29150, 29170, 29180, 0],
  [29250, 29250, 29260, 1],
  [29350, 29380, 29400, 2],
].flat();

describe("skippedCalls", () => {
  it("counts a call without times as passed once a later call is reached", () => {
    const calls = readCalls(SKIPPED);
    expect([...skippedCalls(calls, 29100)]).toEqual([]);
    expect([...skippedCalls(calls, 29170)]).toEqual([1]);
  });
});

describe("delayAt", () => {
  it("leaves out a call passed without a recorded stop, as the map does", () => {
    const calls = readCalls(SKIPPED);
    expect(delayAt(calls, 29175)).toBe(25);
    expect(serviceAt(SKIPPED, 29175)!.delay_s).toBe(25);
  });

  it("matches the map's delay at every second", () => {
    const calls = readCalls(ST);
    for (let t = 28800; t < 29500; t += 7) {
      const s = serviceAt(ST, t)!;
      if (s.in_service) expect(delayAt(calls, t)).toBe(s.delay_s);
    }
  });
});

describe("nextCalls", () => {
  const calls = readCalls(ST);

  it("lists the three calls ahead with their arrivals and countdowns", () => {
    const n = nextCalls(calls, 29000);
    expect(n.map((c) => c.index)).toEqual([1, 2, 3]);
    expect(n.map((c) => c.arrive_in)).toEqual([70, 170, 250]);
    expect(n.every((c) => !c.here && !c.estimated)).toBe(true);
  });

  it("leaves out a call passed without a recorded stop", () => {
    const n = nextCalls(readCalls(SKIPPED), 29175);
    expect(n.map((c) => c.index)).toEqual([2, 3, 4]);
    expect(n[0]!.here).toBe(true);
    // Before a later call is reached the missing call is still ahead, estimated.
    expect(nextCalls(readCalls(SKIPPED), 29000)[0]).toMatchObject({ index: 1, estimated: true });
  });

  it("puts the call it stands at first", () => {
    const n = nextCalls(calls, 29075);
    expect(n[0]).toMatchObject({ index: 1, here: true, arrive_at: null, arrive_in: null });
    expect(n.map((c) => c.index)).toEqual([1, 2, 3]);
  });

  it("is short near the end and empty once it has left its last call", () => {
    expect(nextCalls(calls, 29300).map((c) => c.index)).toEqual([4]);
    expect(nextCalls(calls, 29400)).toEqual([]);
  });

  it("estimates a call it did not reach within the replay from the delay now", () => {
    const cut = readCalls([28950, 28950, 28960, 1, 29050, 29100, 29110, 0, 29150, -1, -1, 2]);
    // At 29 120 it left the second call 60 s late.
    const [c] = nextCalls(cut, 29120);
    expect(c).toMatchObject({ index: 2, estimated: true, arrive_at: 29210, arrive_in: 90 });
  });

  it("never estimates an arrival before now", () => {
    const cut = readCalls([28950, 28950, 28960, 1, 29000, -1, -1, 2]);
    expect(nextCalls(cut, 29100)[0]!.arrive_in).toBeGreaterThanOrEqual(0);
  });

  it("counts past midnight", () => {
    const late = readCalls([86000, 86000, 86010, 1, 86500, 86530, 86540, 2]);
    expect(nextCalls(late, 86300)[0]).toMatchObject({ arrive_at: 86530, arrive_in: 230 });
  });
});

describe("endCall", () => {
  it("is the last call of kind 2, else the last call", () => {
    expect(endCall(readCalls(ST))!.index).toBe(4);
    expect(endCall(readCalls([1, 1, 1, 0, 2, 2, 2, 0]))!.index).toBe(1);
    expect(endCall([])).toBeNull();
  });
});

describe("vehicleTimes", () => {
  const v = vehicle();
  const r = replay(v);

  it("counts down to the next arrival, the end of service and the depot", () => {
    expect(vehicleTimes(r, v, 29000)).toEqual({
      next_arrival: { at: 29070, in_s: 70, estimated: false },
      end_of_service: { at: 29400, in_s: 400, estimated: false },
      depot: { at: 29500, in_s: 500, estimated: false },
    });
  });

  it("on the way to service counts to the first stop", () => {
    expect(vehicleTimes(r, v, 28900).next_arrival).toEqual({ at: 28950, in_s: 50, estimated: false });
  });

  it("returning to the depot has only the depot left, and parked nothing", () => {
    expect(vehicleTimes(r, v, 29450)).toEqual({
      next_arrival: null,
      end_of_service: null,
      depot: { at: 29500, in_s: 50, estimated: false },
    });
    expect(vehicleTimes(r, v, 29600)).toEqual({ next_arrival: null, end_of_service: null, depot: null });
  });

  it("does not know the depot time when the track runs to the end of the replay", () => {
    const v2 = vehicle({ f0: 40 });
    expect(vehicleTimes(replay(v2), v2, 29000).depot).toBeNull();
  });

  it("estimates the end of service the replay does not reach", () => {
    const v2 = vehicle({ st: [28950, 28950, 28960, 1, 29050, 29100, 29110, 0, 29150, -1, -1, 2] });
    expect(vehicleTimes(replay(v2), v2, 29120).end_of_service).toEqual({
      at: 29210,
      in_s: 90,
      estimated: true,
    });
  });
});

describe("currentLeg", () => {
  const calls = readCalls(ST);
  const leg = (t: number) => {
    const l = currentLeg(calls, t);
    return l && [l.from.index, l.to.index];
  };

  it("is the stretch between two calls, or after the call it stands at", () => {
    expect(leg(28955)).toEqual([0, 1]);
    expect(leg(29000)).toEqual([0, 1]);
    expect(leg(29075)).toEqual([1, 2]);
    expect(leg(29390)).toBeNull();
  });

  it("goes past a call passed without a recorded stop", () => {
    const l = currentLeg(readCalls(SKIPPED), 29100);
    expect(l && [l.from.index, l.to.index]).toEqual([0, 1]);
    const l2 = currentLeg(readCalls(SKIPPED), 29175);
    expect(l2 && [l2.from.index, l2.to.index]).toEqual([2, 3]);
  });

  it("is null before the first call and after the last", () => {
    expect(leg(28900)).toBeNull();
    expect(leg(29400)).toBeNull();
  });
});

describe("crowding", () => {
  const places = { places: 80, seats: 30 };
  it.each([
    [0, "seats_free"],
    [29.9, "seats_free"],
    [30, "standing"],
    [79.9, "standing"],
    [80, "full"],
    [200, "full"],
  ])("with %d riders in 30 seats and 80 places is %s", (riders, level) => {
    expect(crowding(riders, places)).toBe(level);
  });

  it("tells only full without seats, and nothing without places", () => {
    expect(crowding(80, { places: 80 })).toBe("full");
    expect(crowding(10, { places: 80, seats: null })).toBeNull();
    expect(crowding(0, { places: 80 })).toBe("seats_free");
    expect(crowding(10, { places: 0, seats: 30 })).toBeNull();
  });
});

describe("ridersPerVehicle", () => {
  it("divides the link's riders in the hour by the vehicles that ran it", () => {
    const e = ridersPerVehicle({ riders: 600, vehicles: 6 }, { places: 80, seats: 40 }, 28800)!;
    expect(e).toMatchObject({
      level: "full",
      riders: 100,
      share_of_places: 1.25,
      share_of_seats: 2.5,
      estimated: true,
    });
  });

  it("has no estimate without vehicles, and no seat share without seats", () => {
    expect(ridersPerVehicle({ riders: 600, vehicles: 0 }, { places: 80 }, 0)).toBeNull();
    expect(ridersPerVehicle({ riders: 60, vehicles: 6 }, { places: 0 }, 0)).toMatchObject({
      share_of_places: null,
      share_of_seats: null,
    });
  });
});

describe("ridersOnBoard", () => {
  const withStops = readCalls(
    [
      [28950, 28950, 28960, 1, 10],
      [29050, 29070, 29080, 0, 11],
      [29150, 29170, 29180, 0, 12],
      [29250, 29250, 29260, 1, 10],
      [29350, 29380, 29400, 2, 12],
    ].flat(),
    5,
  );
  const lookup: HourLinkRiders = (h, a, b) =>
    h === 28800 && a === 10 && b === 11
      ? { riders: 300, vehicles: 6 }
      : a === 11 && b === 12
        ? { riders: 120, vehicles: 4 }
        : null;
  const places = { places: 80, seats: 30 };

  it("estimates the riders of the link it is on in that hour", () => {
    expect(ridersOnBoard(withStops, 29000, "in_service", lookup, places)).toMatchObject({
      level: "standing",
      riders: 50,
      hour_s: 28800,
    });
    expect(ridersOnBoard(withStops, 29100, "in_service", lookup, places)).toMatchObject({
      level: "standing",
      riders: 30,
    });
    expect(ridersOnBoard(withStops, 28900, "to_service", lookup, places)!.level).toBe("seats_free");
  });

  it("is zero on the way to service, back to the depot, and between two trips", () => {
    expect(ridersOnBoard(withStops, 28900, "to_service", lookup, places)!.riders).toBe(0);
    expect(ridersOnBoard(withStops, 29450, "to_depot", lookup, places)!.riders).toBe(0);
    expect(currentLeg(withStops, 29200)!.to.kind).toBe(CALL_FIRST);
    expect(ridersOnBoard(withStops, 29200, "in_service", lookup, places)!.riders).toBe(0);
  });

  it("is zero standing at its last call", () => {
    expect(ridersOnBoard(withStops, 29390, "in_service", lookup, places)!.riders).toBe(0);
  });

  it("is zero for a train turning at its terminus (no first-stop marks, a leg from a stop to itself)", () => {
    const rail = readCalls(
      [
        [28950, 28950, 28960, 0, 10],
        [29050, 29070, 29080, 0, 11],
        [29150, 29170, 29200, 0, 11],
        [29250, 29260, 29270, 0, 10],
        [29350, 29380, 29400, 2, 10],
      ].flat(),
      5,
    );
    const any: HourLinkRiders = () => ({ riders: 300, vehicles: 6 });
    expect(ridersOnBoard(rail, 29000, "in_service", any, places)!.riders).toBe(50);
    expect(ridersOnBoard(rail, 29120, "in_service", any, places)!.riders).toBe(0);
  });

  it("has no level without places", () => {
    expect(ridersOnBoard(withStops, 29000, "in_service", lookup, { places: 0 })).toMatchObject({
      level: null,
      share_of_places: null,
    });
  });

  it("has no estimate parked, without stop references, or without riders for the link", () => {
    expect(ridersOnBoard(withStops, 28800, "parked", lookup, places)).toBeNull();
    expect(ridersOnBoard(readCalls(ST), 29000, "in_service", lookup, places)).toBeNull();
    expect(ridersOnBoard(withStops, 29300, "in_service", lookup, places)).toBeNull();
  });

  it("uses the hour the moment falls in", () => {
    expect(hourOf(29000)).toBe(28800);
    expect(hourOf(32400)).toBe(32400);
  });
});
