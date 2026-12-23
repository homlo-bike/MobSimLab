/**
 * The replay's station pop-up body (road-sim/StationCard.tsx): what it is merged from, its facilities, its next
 * departures following the replay's clock, the lines that call there, and the note on a replay without stops.
 */
import { act, cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { Timetable } from "../src/features/journey-planner/types";
import type { ReplayDeck } from "../src/features/road-sim/replayDeck";
import {
  ReplayNetwork,
  type ReplayNetworkValue,
  type ReplayStation,
} from "../src/features/road-sim/replayNetwork";
import { StationCard } from "../src/features/road-sim/StationCard";
import type { Replay } from "../src/features/road-sim/types";
import type { Network } from "../src/features/railways/types";
import { vehicleVisualsFrom } from "../src/workspace/preferences";

afterEach(cleanup);

const H = 3600;
const M = 60;
const T7 = 7 * H;
const visuals = vehicleVisualsFrom({ values: {}, visuals: undefined });

/** A deck whose clock a test moves, telling its listeners as the replay does each time it draws. */
function fakeDeck(t: number) {
  const listeners = new Set<() => void>();
  return {
    now: t,
    time() {
      return this.now;
    },
    onDraw(f: () => void) {
      listeners.add(f);
      return () => listeners.delete(f);
    },
    draw(next: number) {
      this.now = next;
      listeners.forEach((f) => f());
    },
  };
}

const REPLAY: Replay = {
  version: 1,
  begin: T7,
  frame_s: 10,
  frames: 360,
  lines: [
    { index: 0, name: "12", color: "#dc2626", mode: "bus" },
    { index: 1, name: "M1", color: "#1d4ed8", mode: "metro" },
  ],
  stops: [
    { id: "s0:street-12:1", name: "Central", station: "st0", at: [8.5, 47.37] },
    { id: "rail:p0.0.l", name: "Central", station: "st0", platform: "1", at: [8.5, 47.3707] },
    { id: "s0:street-12:2", name: "University", station: "st2", at: [8.545, 47.366] },
    { id: "rail:p1.0.l", name: "Airport", station: "st3", platform: "1", at: [8.57, 47.38] },
  ],
  vehicles: [
    {
      id: "street:0:0",
      line: 0,
      number: 1,
      slot_out: null,
      slot_in: null,
      f0: 0,
      s: [],
      st: [
        [T7 + 4 * M, T7 + 4 * M, T7 + 7 * M, 1, 0],
        [T7 + 15 * M, T7 + 18 * M, T7 + 19 * M, 0, 2],
        [T7 + 30 * M, -1, -1, 2, 0],
      ].flat(),
    },
    {
      id: "rail:0",
      line: 1,
      number: 7,
      slot_out: null,
      slot_in: null,
      f0: 0,
      s: [],
      st: [
        [T7 + 2 * M, T7 + M, T7 + 2 * M, 0, 1],
        [T7 + 10 * M, T7 + 10 * M, T7 + 11 * M, 2, 3],
      ].flat(),
    },
  ],
  events: [],
};

const TIMETABLE: Timetable = {
  stops: [
    { stop_id: "s0:street-12:1", stop_name: "Central", stop_lat: 47.37, stop_lon: 8.5 },
    { stop_id: "rail:p0.0.l", stop_name: "Central", stop_lat: 47.3707, stop_lon: 8.5, platform_code: "1" },
  ],
  routes: [
    { route_id: "street:0", route_short_name: "12", mode: "bus" },
    { route_id: "rail:M1", route_short_name: "M1", mode: "metro" },
  ],
  trips: [
    {
      trip_id: "m",
      route_id: "rail:M1",
      stop_times: [{ stop_id: "rail:p0.0.l", stop_sequence: 1, arrival_time: 0, departure_time: 0 }],
    },
  ],
  transfers: [],
  frequency_patterns: [
    {
      pattern_id: "p",
      route_id: "street:0",
      stops: [
        { stop_id: "s0:street-12:1", run_time: 0, dwell_time: 0 },
        { stop_id: "s0:street-12:2", run_time: 0, dwell_time: 0 },
      ],
      periods: [],
    },
  ],
};

const STATION: ReplayStation = {
  id: "st0",
  name: "Central",
  at: [8.5, 47.37],
  stopIds: ["s0:street-12:1", "rail:p0.0.l"],
  modes: ["bus", "metro"],
  lines: [
    { id: "rail:M1", name: "M1", color: "#1d4ed8", mode: "metro" },
    { id: "street:0", name: "12", color: "#dc2626", mode: "bus" },
  ],
};

/** A railway with one station, its platform edge p0.0.l, that has an elevator and is the central station. */
const RAILWAY = {
  origin: [8.5, 47.37],
  mode: "metro",
  stations: [
    {
      id: 0,
      name: "Central",
      x: 0,
      y: 0,
      rotation_deg: 0,
      level: "underground",
      side_platforms: 2,
      island_platforms: 0,
      platform_length_m: 100,
      features: ["elevator", "escalator"],
    },
    {
      id: 1,
      name: "Airport",
      x: 3000,
      y: 1000,
      rotation_deg: 0,
      level: "at_grade",
      side_platforms: 2,
      island_platforms: 0,
      platform_length_m: 100,
    },
  ],
  lines: [{ id: "M1", name: "M1", color: "#1d4ed8", stations: [0, 1] }],
} as unknown as Network;

function card(t: number, replay = REPLAY, network: Partial<ReplayNetworkValue> = {}) {
  const deck = fakeDeck(t);
  const value: ReplayNetworkValue = {
    timetable: TIMETABLE,
    sameNameM: 600,
    railway: RAILWAY,
    statuses: { central: ["central_station"] },
    ...network,
  };
  render(
    <ReplayNetwork.Provider value={value}>
      <StationCard deck={deck as unknown as ReplayDeck} replay={replay} station={STATION} visuals={visuals} />
    </ReplayNetwork.Provider>,
  );
  return deck;
}

describe("the station card", () => {
  it("shows what the station is merged from, its facilities and status, and the lines that call", () => {
    card(T7);
    expect(screen.getByText("Bus", { selector: "li > span" }).parentElement!.textContent).toBe("Bus: 1 stop");
    expect(screen.getByText("Metro", { selector: "li > span" }).parentElement!.textContent).toBe(
      "Metro: platform 1",
    );
    const facilities = screen.getByRole("list", { name: "Facilities" });
    expect(
      within(facilities)
        .getAllByRole("listitem")
        .map((li) => li.textContent),
    ).toEqual(["Central station", "Lift", "Escalator"]);
    expect(screen.getByText("Lines here")).toBeTruthy();
  });

  it("lists the next departures with line, destination, platform or stop, time and delay", () => {
    card(T7);
    const next = screen.getByRole("heading", { name: "Next departures" }).nextElementSibling!;
    const items = within(next as HTMLElement)
      .getAllByRole("listitem")
      .map((li) => li.textContent);
    expect(items).toEqual([
      "M1AirportPlatform 107:02 · in 2 minon time",
      "12UniversityBus07:07 · in 7 min3 min late",
    ]);
  });

  it("follows the replay's clock", async () => {
    const deck = card(T7);
    await act(async () => {
      deck.draw(T7 + 3 * M);
      await new Promise((r) => setTimeout(r, 300));
    });
    const next = screen.getByRole("heading", { name: "Next departures" }).nextElementSibling!;
    expect(within(next as HTMLElement).getAllByRole("listitem")).toHaveLength(1);
    expect(next.textContent).toContain("07:07 · in 4 min");
  });

  it("says when no departure is left, and asks to re-run a replay made before stops were recorded", () => {
    card(T7 + 20 * M);
    expect(screen.getByText("No more departures in this replay.")).toBeTruthy();
    cleanup();
    card(T7, { ...REPLAY, stops: undefined, vehicles: REPLAY.vehicles.map((v) => ({ ...v, st: [] })) });
    const note = screen.getByText(/Re-run the simulation to see stop names\./, { selector: "p" });
    expect(note.textContent).toBe("— Re-run the simulation to see stop names.");
  });
});
