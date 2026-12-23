/**
 * What the replay pop-ups show about a vehicle at a moment, computed from the replay alone: what it is doing
 * (parked, on its way to service, in service, or returning to the depot), its next calls, how long until its
 * next arrival, the end of its service and its return to the depot, and an estimate of the riders on board.
 *
 * A vehicle's calls come from its `st` (see `Replay.vehicles[].st`). A replay with a stop table (`Replay.stops`)
 * carries five numbers per call, the fifth the call's stop, so the pop-ups can name the stops (`callStop`) and
 * look up the riders of each link; a replay made before stops were recorded carries four, and a call's `stop` is
 * null. `readCalls(st, callStride(replay))` reads either.
 * Nothing here draws anything.
 */
import { callStride } from "./replay";
import type { Replay, ReplayStop } from "./types";

/** Call kinds in a replay vehicle's `st`. */
export const CALL_ALONG = 0;
/** First stop of a trip (street lines; the rail engine does not mark it). */
export const CALL_FIRST = 1;
/** The call that ends the vehicle's service: the last call of its last trip, or back at the first stop after it. */
export const CALL_LAST = 2;

type ReplayVehicle = Replay["vehicles"][number];

/** One planned call of a vehicle. */
export interface Call {
  /** Position in the vehicle's calls, from 0. */
  index: number;
  /** Planned departure, s after midnight. */
  planned_s: number;
  /** When it arrived and left, s after midnight; null when it did not get there within the replay. */
  arrive_s: number | null;
  depart_s: number | null;
  kind: number;
  /** Index of the stop in the replay's stop table; null in replays without stop references. */
  stop: number | null;
}

/**
 * Purpose: a vehicle's calls from its `st`, `stride` numbers each (`callStride`: 5 with the stop of each call, 4 in
 * replays made before stops were recorded). A trailing incomplete call is ignored. Empty without `st`.
 */
export function readCalls(st: readonly number[] | undefined, stride: 4 | 5 = 4): Call[] {
  if (!st) return [];
  const out: Call[] = [];
  const n = Math.floor(st.length / stride);
  for (let i = 0; i < n; i++) {
    const o = i * stride;
    const time = (x: number) => (x >= 0 ? x : null);
    const stop = stride === 5 ? st[o + 4]! : -1;
    out.push({
      index: i,
      planned_s: st[o]!,
      arrive_s: time(st[o + 1]!),
      depart_s: time(st[o + 2]!),
      kind: st[o + 3]!,
      stop: stop >= 0 ? stop : null,
    });
  }
  return out;
}

/** Purpose: a vehicle's calls, read as the replay records them (`callStride`). */
export function vehicleCalls(r: Replay, v: ReplayVehicle): Call[] {
  return readCalls(v.st, callStride(r));
}

/**
 * Purpose: the stop of a call in the replay's stop table, to name it, give its platform and place it; null in a
 * replay made before stops were recorded, or where the producer did not know the call's stop.
 */
export function callStop(r: Pick<Replay, "stops">, call: Pick<Call, "stop">): ReplayStop | null {
  return call.stop === null ? null : (r.stops?.[call.stop] ?? null);
}

/**
 * Purpose: the calls the vehicle has passed without a recorded stop by time `t`: calls it did not get to in the
 * replay (no arrival) while a later call already has an arrival at or before `t`. The worker writes no times for a
 * stop missing from its stop log, so such a call can sit in the middle of a run.
 */
export function skippedCalls(calls: readonly Call[], t: number): Set<number> {
  const out = new Set<number>();
  let later = false;
  for (let i = calls.length - 1; i >= 0; i--) {
    const c = calls[i]!;
    if (later && c.arrive_s === null) out.add(c.index);
    if (c.arrive_s !== null && c.arrive_s <= t) later = true;
  }
  return out;
}

/** What a vehicle is doing. */
export type VehicleStatus = "parked" | "to_service" | "in_service" | "to_depot";

/**
 * Purpose: the frames of a vehicle's track as clock times, as the map moves it (`replay.ts` `vehiclesAt`): when it
 * starts moving out of its depot slot (one frame before its first, where it has a slot), when its track ends, and
 * when it stands parked in its slot again (one frame after; null without a slot to park in, where the map leaves
 * it standing where its track ends). `reaches_end` says the track runs to the end of the replay, so the vehicle
 * may not be back yet. Null for a vehicle that never left.
 */
export function trackTimes(
  r: Replay,
  v: ReplayVehicle,
): { out_s: number; first_s: number; last_s: number; parked_s: number | null; reaches_end: boolean } | null {
  const n = Math.floor(v.s.length / 5);
  if (v.f0 < 0 || n === 0) return null;
  const at = (f: number) => r.begin + f * r.frame_s;
  const last = v.f0 + n - 1;
  return {
    out_s: at(v.slot_out ? v.f0 - 1 : v.f0),
    first_s: at(v.f0),
    last_s: at(last),
    parked_s: v.slot_in ? at(last + 1) : null,
    reaches_end: last >= r.frames - 1,
  };
}

/**
 * Purpose: what a vehicle is doing at time `t`. It is parked when the map draws it parked (`replay.ts`
 * `vehiclesAt`): never out, in its depot slot until it starts out (or, without a slot, until its first frame),
 * and back in its slot after its track ends. A vehicle without a slot to park in stays where its track ends, out
 * of service, as on the map. Otherwise it is in service from reaching its first call until it leaves the call that ends
 * its service, as the map's colours have it (`replay.ts` `serviceAt`); before that it is on its way to service,
 * after that returning to the depot. Null while it moves in a replay without stop times.
 */
export function vehicleStatus(
  r: Replay,
  v: ReplayVehicle,
  t: number,
  calls: readonly Call[] = readCalls(v.st, callStride(r)),
): VehicleStatus | null {
  const track = trackTimes(r, v);
  if (!track) return "parked";
  if (v.slot_out ? t <= track.out_s : t < track.first_s) return "parked";
  if (track.parked_s !== null && !track.reaches_end && t >= track.parked_s) return "parked";
  if (calls.length === 0) return null;
  const start = calls[0]!.arrive_s;
  if (start === null || t < start) return "to_service";
  for (const c of calls)
    if (c.kind === CALL_LAST && c.depart_s !== null && c.depart_s <= t) return "to_depot";
  return "in_service";
}

/**
 * Purpose: how late the vehicle is at time `t`, s (negative: early), as the map's colours have it (`replay.ts`
 * `serviceAt`): the delay of its last departure, or, once the planned departure of the call it is heading to or
 * standing at has passed, the time since then if that is more. Calls it passed without a recorded stop
 * (`skippedCalls`) do not count. 0 before its first departure.
 */
export function delayAt(calls: readonly Call[], t: number): number {
  const skipped = skippedCalls(calls, t);
  let delay = 0;
  for (const c of calls) {
    if (skipped.has(c.index)) continue;
    if (c.depart_s !== null && c.depart_s <= t) delay = c.depart_s - c.planned_s;
    else {
      delay = Math.max(delay, t - c.planned_s);
      break;
    }
  }
  return delay;
}

/** A call still ahead of the vehicle at a moment. */
export interface NextCall extends Call {
  /** Standing at this call now (arrived, not left). */
  here: boolean;
  /**
   * When it arrives, s after midnight: from the replay when it got there, else its planned departure plus the
   * delay now (`estimated`). Null when it is standing here.
   */
  arrive_at: number | null;
  /** Seconds from now to `arrive_at`; null when it is standing here. */
  arrive_in: number | null;
  /** The arrival was not in the replay and is estimated from the delay now. */
  estimated: boolean;
}

/**
 * Purpose: the vehicle's next `count` calls at time `t`, in plan order: the call it is standing at, if any,
 * then the calls it has not reached. A call it did not get to within the replay counts as not reached, with an
 * estimated arrival, unless a later call has been reached (`skippedCalls`). Empty once it has left its last call.
 */
export function nextCalls(calls: readonly Call[], t: number, count = 3): NextCall[] {
  const out: NextCall[] = [];
  const delay = delayAt(calls, t);
  const skipped = skippedCalls(calls, t);
  for (const c of calls) {
    if (out.length >= count) break;
    if (skipped.has(c.index)) continue;
    if (c.depart_s !== null && c.depart_s <= t) continue;
    if (c.arrive_s !== null && c.arrive_s <= t) {
      out.push({ ...c, here: true, arrive_at: null, arrive_in: null, estimated: false });
      continue;
    }
    const estimated = c.arrive_s === null;
    // Planned departures are the only planned times in a replay; a late vehicle arrives at least that late.
    const at = c.arrive_s ?? Math.max(t, c.planned_s + Math.max(0, delay));
    out.push({ ...c, here: false, arrive_at: at, arrive_in: at - t, estimated });
  }
  return out;
}

/** Purpose: the call that ends the vehicle's service: its last call of kind `CALL_LAST`, else its last call. */
export function endCall(calls: readonly Call[]): Call | null {
  for (let i = calls.length - 1; i >= 0; i--) if (calls[i]!.kind === CALL_LAST) return calls[i]!;
  return calls.at(-1) ?? null;
}

/** A moment ahead: when, s after midnight, and in how many seconds from now. */
export interface Ahead {
  at: number;
  in_s: number;
  /** Not in the replay: estimated from the delay now. */
  estimated: boolean;
}

/** The times a vehicle pop-up counts down to; null where the moment has passed or is not known. */
export interface VehicleTimes {
  /** Its next arrival at a call. */
  next_arrival: Ahead | null;
  /** The end of its service: when it leaves the call that ends it. */
  end_of_service: Ahead | null;
  /** When it stands parked in the depot again. */
  depot: Ahead | null;
}

/**
 * Purpose: how long until the vehicle's next arrival, the end of its service and its return to the depot, at
 * time `t`. Times come from the replay where the vehicle got there; a call it did not reach within the replay
 * is estimated from its planned departure and the delay now. The depot time is when it stands parked in its
 * slot again; unknown without a slot to park in, or when the track runs to the end of the replay.
 */
export function vehicleTimes(
  r: Replay,
  v: ReplayVehicle,
  t: number,
  calls: readonly Call[] = readCalls(v.st, callStride(r)),
): VehicleTimes {
  const status = vehicleStatus(r, v, t, calls);
  const ahead = (at: number, estimated: boolean): Ahead => ({ at, in_s: at - t, estimated });
  let next_arrival: Ahead | null = null;
  let end_of_service: Ahead | null = null;
  if (status === "to_service" || status === "in_service") {
    const next = nextCalls(calls, t, calls.length).find((c) => !c.here);
    if (next && next.arrive_at !== null) next_arrival = ahead(next.arrive_at, next.estimated);
    const end = endCall(calls);
    if (end) {
      if (end.depart_s !== null) {
        if (end.depart_s > t) end_of_service = ahead(end.depart_s, false);
      } else {
        const at = Math.max(t, end.planned_s + Math.max(0, delayAt(calls, t)));
        end_of_service = ahead(at, true);
      }
    }
  }
  let depot: Ahead | null = null;
  const track = trackTimes(r, v);
  if (track && track.parked_s !== null && status !== "parked" && !track.reaches_end && track.parked_s > t)
    depot = ahead(track.parked_s, false);
  return { next_arrival, end_of_service, depot };
}

/**
 * Purpose: the stretch the vehicle is on at time `t`, between two of its calls: from the call it last left to
 * the next it has not left; when it stands at a call, from that call to the next (the riders already aboard).
 * Calls it passed without a recorded stop (`skippedCalls`) are left out. Null before it has reached its first
 * call, when it stands at its last, or after it has left its last.
 */
export function currentLeg(all: readonly Call[], t: number): { from: Call; to: Call } | null {
  const skipped = skippedCalls(all, t);
  const calls = all.filter((c) => !skipped.has(c.index));
  for (let i = 0; i + 1 < calls.length; i++) {
    const a = calls[i]!;
    const b = calls[i + 1]!;
    const arrived = a.arrive_s !== null && a.arrive_s <= t;
    const leftB = b.depart_s !== null && b.depart_s <= t;
    if (arrived && !leftB) {
      // Standing at b: the leg after it.
      if (b.arrive_s !== null && b.arrive_s <= t)
        return i + 2 < calls.length ? { from: b, to: calls[i + 2]! } : null;
      return { from: a, to: b };
    }
  }
  return null;
}

/** Riders on one link (stop to next stop, one direction) in one hour, and the vehicles that ran it then. */
export interface HourLink {
  riders: number;
  vehicles: number;
}

/**
 * The riders of a link in the hour starting at `hourS`, by the replay stops at its ends (`capacity/loads.ts`
 * riders per link and hour, saved with the result); null where the result has none.
 */
export type HourLinkRiders = (hourS: number, fromStop: number, toStop: number) => HourLink | null;

/** A vehicle's places: all of them (seats and standing at the planning density), and the seats where known. */
export interface Places {
  places: number;
  seats?: number | null;
}

/** How full a vehicle is, as the pop-up shows it (no number of riders). */
export type Crowding = "seats_free" | "standing" | "full";

/**
 * Purpose: how full a vehicle is with `riders` on board: seats free while fewer than its seats, standing while
 * fewer than all its places, full from there. Null when it cannot be told: no places, or no seats and some
 * riders but fewer than places (seats free and standing cannot be told apart).
 */
export function crowding(riders: number, places: Places): Crowding | null {
  if (!(places.places > 0)) return null;
  if (riders >= places.places) return "full";
  const seats = places.seats != null && places.seats > 0 ? places.seats : null;
  if (seats === null) return riders <= 0 ? "seats_free" : null;
  return riders < seats ? "seats_free" : "standing";
}

/** An estimate of the riders on board a vehicle. */
export interface RidersEstimate {
  /** How full the vehicle is: what the pop-up shows. */
  level: Crowding | null;
  /** Riders on board: the link's riders in the hour over the vehicles that ran it then (for `level` only). */
  riders: number;
  places: number;
  seats: number | null;
  /** riders / places; null without places. */
  share_of_places: number | null;
  /** riders / seats; null without seats. */
  share_of_seats: number | null;
  /** Start of the hour it is for, s after midnight. */
  hour_s: number;
  /** Always true: an hourly average per link, not a count of the people on this vehicle. */
  estimated: true;
}

/** Purpose: the start of the hour that holds time `t`, s after midnight. */
export const hourOf = (t: number) => Math.floor(t / 3600) * 3600;

/**
 * Purpose: riders on board one vehicle from a link's hourly riders, as `capacity/loads.ts` counts `per_trip`:
 * the riders on the link in the hour over the vehicles that ran it in the hour. Null when no vehicle ran it.
 */
export function ridersPerVehicle(link: HourLink, places: Places, hourS: number): RidersEstimate | null {
  if (!(link.vehicles > 0) || !(link.riders >= 0)) return null;
  const riders = link.riders / link.vehicles;
  const seats = places.seats != null && places.seats > 0 ? places.seats : null;
  return {
    level: crowding(riders, places),
    riders,
    places: places.places,
    seats,
    share_of_places: places.places > 0 ? riders / places.places : null,
    share_of_seats: seats ? riders / seats : null,
    hour_s: hourS,
    estimated: true,
  };
}

/**
 * Purpose: the estimated riders on board a vehicle at time `t`: on the leg it is on (`currentLeg`), the riders
 * of that link in the hour over the vehicles that ran it. None (zero riders) on its way to service or back to
 * the depot, standing at its last call, or between two trips (heading to the first stop of the next, or on a
 * leg from a stop to the same stop). Null when it cannot be estimated:
 * parked, a replay without stop references, or no riders saved for that link and hour.
 */
export function ridersOnBoard(
  calls: readonly Call[],
  t: number,
  status: VehicleStatus | null,
  riders: HourLinkRiders,
  places: Places,
): RidersEstimate | null {
  const hour = hourOf(t);
  const empty = ridersPerVehicle({ riders: 0, vehicles: 1 }, places, hour);
  if (status === "to_service" || status === "to_depot") return empty;
  if (status !== "in_service") return null;
  const leg = currentLeg(calls, t);
  if (!leg) {
    // Standing at its last call: everyone has got off.
    const last = calls.at(-1);
    return last?.arrive_s != null && last.arrive_s <= t ? empty : null;
  }
  // Heading to the first stop of its next trip, or a leg from a stop to itself (the rail engine marks no first
  // stops, so a train turning at its terminus shows this way): between two trips, empty.
  if (leg.to.kind === CALL_FIRST) return empty;
  if (leg.from.stop !== null && leg.from.stop === leg.to.stop) return empty;
  if (leg.from.stop === null || leg.to.stop === null) return null;
  const link = riders(hour, leg.from.stop, leg.to.stop);
  return link ? ridersPerVehicle(link, places, hour) : null;
}
