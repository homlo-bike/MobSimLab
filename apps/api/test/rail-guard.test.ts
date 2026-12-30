import { describe, expect, it } from "vitest";
import {
  NO_RAIL_GUARD,
  normalRailGuard,
  railGuardBreaches,
  railGuardOn,
  storedRailGuard,
  switchMoveM,
} from "../src/projects/rail-guard";

const track = (id: number, extra: Record<string, unknown> = {}) => ({
  id,
  name: "",
  points: [{ x: 0, y: 0 }],
  ...extra,
});
const sw = (id: number, trackId: number, s: number, pin?: { x: number; y: number; s: number }) => ({
  id,
  kind: "turnout",
  track: trackId,
  s,
  element: "EW 60-300",
  ...(pin ? { pin } : {}),
});
const net = (tracks: unknown[], switches: unknown[] = []) => ({
  origin: [0, 0],
  mode: "tram",
  tracks,
  switches,
});

describe("agent railway guard rules", () => {
  it("is off until a rule is set, and reads anything unreadable as no rule", () => {
    expect(railGuardOn(NO_RAIL_GUARD)).toBe(false);
    expect(storedRailGuard(null)).toEqual(NO_RAIL_GUARD);
    expect(storedRailGuard({ protectedTracks: "x" })).toEqual(NO_RAIL_GUARD);
    expect(railGuardOn({ ...NO_RAIL_GUARD, cooldownMin: 15 })).toBe(true);
    expect(normalRailGuard({ ...NO_RAIL_GUARD, protectedTracks: [567, 1084, 567] }).protectedTracks).toEqual([
      567, 1084,
    ]);
  });

  it("refuses a change, removal or split of a protected track, and lets others through", () => {
    const g = { ...NO_RAIL_GUARD, protectedTracks: [1084] };
    const before = net([track(1084), track(5)]);
    expect(railGuardBreaches(g, before, net([track(1084), track(5, { name: "B" })]))).toEqual([]);
    // The same track with its keys in another order is no change.
    expect(
      railGuardBreaches(g, before, net([{ points: [{ y: 0, x: 0 }], name: "", id: 1084 }, track(5)])),
    ).toEqual([]);
    const changed = railGuardBreaches(g, before, net([track(1084, { points: [{ x: 5, y: 0 }] }), track(5)]));
    expect(changed).toHaveLength(1);
    expect(changed[0]).toMatch(/protects tracks 1084.*track 1084 changed/);
    expect(railGuardBreaches(g, before, net([track(5)]))[0]).toMatch(/track 1084 removed/);
  });

  it("refuses a switch added, changed or removed on a protected track, but not a pin taken again", () => {
    const g = { ...NO_RAIL_GUARD, protectedTracks: [1084] };
    const before = net([track(1084), track(5)], [sw(1, 1084, 100, { x: 1, y: 2, s: 100 }), sw(2, 5, 10)]);
    const repinned = net([track(1084), track(5)], [sw(1, 1084, 100, { x: 1.2, y: 2, s: 100 }), sw(2, 5, 10)]);
    expect(railGuardBreaches(g, before, repinned)).toEqual([]);
    const added = net([track(1084), track(5)], [...before.switches, sw(3, 1084, 200)]);
    expect(railGuardBreaches(g, before, added)[0]).toMatch(/switch 3 added on track 1084/);
    const removed = net([track(1084), track(5)], [sw(2, 5, 10)]);
    expect(railGuardBreaches(g, before, removed)[0]).toMatch(/switch 1 removed from track 1084/);
    // Moved off the protected track onto another: still a change on the protected one.
    const movedOff = net([track(1084), track(5)], [sw(1, 5, 30), sw(2, 5, 10)]);
    expect(railGuardBreaches(g, before, movedOff)[0]).toMatch(/switch 1 on track 1084 changed/);
  });

  it("measures a switch move by its pins, else along its track", () => {
    expect(switchMoveM(sw(1, 5, 100, { x: 0, y: 0, s: 100 }), sw(1, 9, 3, { x: 30, y: 40, s: 3 }))).toBe(50);
    expect(switchMoveM(sw(1, 5, 100), sw(1, 5, 160))).toBe(60);
    // A pin taken at another chainage no longer holds: measured along the track.
    expect(switchMoveM(sw(1, 5, 100, { x: 0, y: 0, s: 90 }), sw(1, 5, 120, { x: 500, y: 0, s: 120 }))).toBe(
      20,
    );
    // To another track without pins: cannot be told.
    expect(switchMoveM(sw(1, 5, 100), sw(1, 6, 10))).toBeNull();
  });

  it("refuses a switch moved further than the rule allows", () => {
    const g = { ...NO_RAIL_GUARD, maxSwitchMoveM: 50 };
    const before = net([track(5)], [sw(1, 5, 100), sw(2, 5, 300)]);
    expect(railGuardBreaches(g, before, net([track(5)], [sw(1, 5, 140), sw(2, 5, 300)]))).toEqual([]);
    const far = railGuardBreaches(g, before, net([track(5)], [sw(1, 5, 100), sw(2, 5, 466)]));
    expect(far).toHaveLength(1);
    expect(far[0]).toMatch(/at most 50 m in one save.*switch 2 by 166 m/);
    // A new switch is no move.
    expect(railGuardBreaches(g, before, net([track(5)], [...before.switches, sw(3, 5, 900)]))).toEqual([]);
  });

  it("refuses a signal changed on a protected track or its switch, and a yard taking it in or out", () => {
    const g = { ...NO_RAIL_GUARD, protectedTracks: [1084] };
    const sig = (id: number, at: unknown, name = "") => ({ id, at, facing: 1, kind: "main", name });
    const before = {
      ...net([track(1084), track(5)], [sw(1, 1084, 100), sw(2, 5, 10)]),
      signals: [
        sig(1, { type: "track", track: 1084, line: 0, s: 50 }),
        sig(2, { type: "leg", switch: 1, leg: 1, x: 5 }),
      ],
      yards: [{ id: 1, name: "Y", tracks: [5], charging: false, cleaning: false }],
    };
    const elsewhere = {
      ...before,
      signals: [...before.signals, sig(3, { type: "track", track: 5, line: 0, s: 1 })],
    };
    expect(railGuardBreaches(g, before, elsewhere)).toEqual([]);
    const renamed = {
      ...before,
      signals: [before.signals[0], sig(2, { type: "leg", switch: 1, leg: 1, x: 9 })],
    };
    expect(railGuardBreaches(g, before, renamed)[0]).toMatch(/signal 2 changed/);
    expect(railGuardBreaches(g, before, { ...before, signals: [before.signals[1]] })[0]).toMatch(
      /signal 1 removed/,
    );
    const yard = { ...before, yards: [{ ...before.yards[0], tracks: [5, 1084] }] };
    expect(railGuardBreaches(g, before, yard)[0]).toMatch(/yard 1 takes protected tracks in or out/);
  });

  it("refuses a change to the stations and switches a protected track starts or ends at", () => {
    const g = { ...NO_RAIL_GUARD, protectedTracks: [1084] };
    const st = (id: number, x: number, name = "") => ({ id, name, x, y: 0, rotation_deg: 0 });
    const t = track(1084, {
      start: { type: "station", station: 1, end: 1, tracks: [0] },
      end: { type: "switch", switch: 7, leg: 1 },
    });
    const before = { ...net([t, track(5)], [sw(7, 5, 100)]), stations: [st(1, 0), st(2, 0)] };
    // Renamed, or another station moved: no change to the track.
    expect(railGuardBreaches(g, before, { ...before, stations: [st(1, 0, "Homs"), st(2, 99)] })).toEqual([]);
    expect(railGuardBreaches(g, before, { ...before, stations: [st(1, 40), st(2, 0)] })[0]).toMatch(
      /station 1, which a protected track starts or ends at, changed/,
    );
    const moved = { ...before, switches: [sw(7, 5, 160)] };
    expect(railGuardBreaches(g, before, moved)[0]).toMatch(
      /switch 7, which a protected track starts or ends at, changed/,
    );
    expect(railGuardBreaches(g, before, { ...before, switches: [] })[0]).toMatch(/switch 7.*removed/);
  });

  it("refuses generated signals removed and slips changed on a protected track", () => {
    const g = { ...NO_RAIL_GUARD, protectedTracks: [1084] };
    const before = net([track(1084), track(5)]);
    const removed = {
      ...before,
      signals_removed: [{ at: { type: "track", track: 1084, line: 0, s: 10 }, facing: 1 }],
    };
    expect(railGuardBreaches(g, before, removed)[0]).toMatch(/signals_removed/);
    const elsewhere = {
      ...before,
      signals_removed: [{ at: { type: "track", track: 5, line: 0, s: 10 }, facing: 1 }],
    };
    expect(railGuardBreaches(g, before, elsewhere)).toEqual([]);
    expect(
      railGuardBreaches(g, before, {
        ...before,
        slips: [{ crossing: "x5-1084-0", element: "single_slip_1_9" }],
      })[0],
    ).toMatch(/slips/);
    expect(
      railGuardBreaches(g, before, { ...before, slips: [{ crossing: "x5-6-0", element: "s" }] }),
    ).toEqual([]);
  });

  it("takes no change of scenario membership, name or note as a change of a protected track", () => {
    const g = { ...NO_RAIL_GUARD, protectedTracks: [1084] };
    const before = net([track(1084)], [sw(1, 1084, 10)]);
    const staged = net(
      [track(1084, { scenarios: ["s1"], name: "Main", note: "kept" })],
      [{ ...sw(1, 1084, 10), scenarios: ["s1"] }],
    );
    expect(railGuardBreaches(g, before, staged)).toEqual([]);
  });

  it("refuses a switch removed and added again under a new id far from where it was", () => {
    const g = { ...NO_RAIL_GUARD, maxSwitchMoveM: 50 };
    const before = net([track(5)], [sw(1, 5, 100, { x: 0, y: 0, s: 100 })]);
    const far = net([track(5)], [sw(2, 5, 800, { x: 700, y: 0, s: 800 })]);
    expect(railGuardBreaches(g, before, far)[0]).toMatch(
      /switch 1 removed while switch 2 added more than 50 m from it/,
    );
    const near = net([track(5)], [sw(2, 5, 120, { x: 20, y: 0, s: 120 })]);
    expect(railGuardBreaches(g, before, near)).toEqual([]);
    // Only removed, or only added: no move.
    expect(railGuardBreaches(g, before, net([track(5)]))).toEqual([]);
  });

  it("refuses a switch moved without pins onto another existing track, not onto a track new in the save", () => {
    const g = { ...NO_RAIL_GUARD, maxSwitchMoveM: 50 };
    const before = net([track(5), track(9)], [sw(1, 5, 100)]);
    expect(railGuardBreaches(g, before, net([track(5), track(9)], [sw(1, 9, 3000)]))[0]).toMatch(
      /switch 1 from track 5 to track 9 \(how far cannot be told\)/,
    );
    // Track 5 split into 5 and 12: the switch goes with the new half.
    expect(railGuardBreaches(g, before, net([track(5), track(9), track(12)], [sw(1, 12, 20)]))).toEqual([]);
  });

  it("checks a first save against nothing saved", () => {
    const g = { ...NO_RAIL_GUARD, protectedTracks: [7], maxSwitchMoveM: 10 };
    expect(railGuardBreaches(g, null, net([track(5)], [sw(1, 5, 0)]))).toEqual([]);
    expect(railGuardBreaches(g, null, net([track(7)]))[0]).toMatch(/track 7 added/);
  });
});
