import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import * as wasm from "../src/wasm/rail-design/rail_design_wasm.js";
import { loadRailEngine } from "../src/features/railways/engine";
import { needsPins, pinSwitches } from "../src/features/railways/switchPins";
import { editViewOf, splitTrack } from "../src/features/railways/trackEdit";
import { railwayChange, railwayPinned } from "../src/server/railEdit";
import type { Network, RailEngine, RailView } from "../src/features/railways/types";

beforeAll(async () => {
  const file = resolve(__dirname, "../src/wasm/rail-design/rail_design_wasm_bg.wasm");
  await wasm.default({ module_or_path: readFileSync(file) });
});

const ORIGIN: [number, number] = [38, 35];

/** A long line with three bends and a turnout near its far end (Syria test, 23 Dec 2026). */
function line(): Network {
  return {
    origin: ORIGIN,
    mode: "long_distance_rail",
    stations: [],
    tracks: [
      {
        id: 1,
        name: "Main",
        start: { type: "free", x: 0, y: 0 },
        end: { type: "free", x: 20000, y: 3000 },
        points: [
          { x: 4000, y: 1500 },
          { x: 8000, y: 0 },
          { x: 12000, y: 2000 },
        ],
        tracks: 1,
        level: "street",
        power: "auto",
        use: "running",
        bed: "auto",
        lead_start_m: 30,
        lead_end_m: 30,
      },
    ],
    switches: [
      {
        id: 2,
        kind: "turnout",
        track: 1,
        s: 18000,
        element: "db-ew-500-1-12",
        side: 1,
        direction: 1,
        flip: false,
      },
    ],
  };
}

/** Where the turnout's start is built, local m: along the last straight, back from the track's end. */
function toe(e: RailEngine, v: RailView): [number, number] {
  const w = v.switches.find((x) => x.id === 2)!;
  const t = v.tracks.find((x) => x.id === w.track)!;
  const c = t.centre.map((ll) => e.toLocal(ORIGIN, ll));
  const [end, before] = [c[c.length - 1]!, c[c.length - 2]!];
  const d = Math.hypot(before[0] - end[0], before[1] - end[1]);
  const back = (t.length_m - w.s0) / d;
  return [end[0] + (before[0] - end[0]) * back, end[1] + (before[1] - end[1]) * back];
}

const tram = (d: Network): Network => ({
  ...d,
  tracks: d.tracks.map((t) => ({ ...t, mode: "tram" as const })),
});
const apart = (a: [number, number], b: [number, number]) => Math.hypot(a[0] - b[0], a[1] - b[1]);

describe("switch pins", () => {
  let e: RailEngine;
  beforeAll(async () => {
    e = await loadRailEngine();
  });

  it("keeps a pinned turnout where it was when its track's curves change", () => {
    const doc = line();
    const v = e.build(doc, null)!;
    const was = toe(e, v);
    // Unpinned, the turnout moves with the length the new curves take.
    expect(apart(toe(e, e.build(tram(doc), null)!), was)).toBeGreaterThan(5);
    expect(needsPins(doc)).toBe(true);
    const pinned = pinSwitches(doc, v);
    expect(needsPins(pinned)).toBe(false);
    expect(pinned.switches[0]!.pin).toMatchObject({ s: 18000 });
    expect(pinned.switches[0]!.pin!.x).toBeCloseTo(was[0], 0);
    // Pinned, it stays; pinning that build again takes the chainage it has there now, and then nothing changes.
    const reshaped = tram(pinned);
    const after = e.build(reshaped, null)!;
    expect(apart(toe(e, after), was)).toBeLessThan(0.5);
    const again = pinSwitches(reshaped, after);
    expect(Math.abs(again.switches[0]!.s - 18000)).toBeGreaterThan(5);
    expect(again.switches[0]!.pin!.s).toBe(again.switches[0]!.s);
    expect(pinSwitches(again, e.build(again, null)!)).toBe(again);
  });

  it("moves a turnout by its chainage when something changed it without its pin, and pins it there", () => {
    const pinned = pinSwitches(line(), e.build(line(), null)!);
    const moved: Network = { ...pinned, switches: [{ ...pinned.switches[0]!, s: 17000 }] };
    expect(needsPins(moved)).toBe(true);
    const v = e.build(moved, null)!;
    expect(v.switches[0]!.s0).toBeCloseTo(17000, 6);
    const repinned = pinSwitches(moved, v);
    expect(repinned.switches[0]).toMatchObject({ s: 17000, pin: { s: 17000 } });
  });

  it("pins a turnout again where it was built when the build did not follow its pin", () => {
    const pinned = pinSwitches(line(), e.build(line(), null)!);
    const w = pinned.switches[0]!;
    // A pin 500 m off the track is not followed: the turnout is built at its chainage, and pinned there.
    const off: Network = { ...pinned, switches: [{ ...w, pin: { ...w.pin!, y: w.pin!.y + 500 } }] };
    expect(needsPins(off)).toBe(false);
    const repinned = pinSwitches(off, e.build(off, null)!);
    expect(repinned).not.toBe(off);
    expect(repinned.switches[0]!.pin).toEqual(w.pin);
  });

  it("saves an agent's change with each switch's chainage where the build put it", async () => {
    const heights = async (pts: [number, number][]) => pts.map(() => 100);
    // An unpinned drawing is pinned first, then the change reshapes the curves and the turnout stays by its pin.
    const r = await railwayChange(line(), null, { action: "change_track", track: 1, mode: "tram" }, heights);
    const w = r.doc.switches[0]!;
    const built = e.build(r.doc, null)!.switches[0]!;
    expect(Math.abs(w.s - 18000)).toBeGreaterThan(5);
    expect(w.pin!.s).toBe(w.s);
    expect(built.s0).toBeCloseTo(w.s, 6);
    expect(needsPins(r.doc)).toBe(false);
  });

  it("pins a railway saved by hand, and gives nothing when it is pinned already", async () => {
    const heights = async (pts: [number, number][]) => pts.map(() => 100);
    const pinned = await railwayPinned(line(), heights);
    expect(pinned!.switches[0]).toMatchObject({ s: 18000, pin: { s: 18000 } });
    expect(await railwayPinned(pinned, heights)).toBeNull();
    expect(await railwayPinned(null, heights)).toBeNull();
  });

  it("leaves switches on abandoned tracks unpinned and does not ask for pins for them", () => {
    const doc = line();
    const gone: Network = { ...doc, tracks: [{ ...doc.tracks[0]!, existing_track: "abandoned" }] };
    expect(needsPins(gone)).toBe(false);
    expect(needsPins({ ...doc, switches: [{ ...doc.switches[0]!, track: 99 }] })).toBe(false);
  });

  it("keeps a pinned turnout put when its reshaped track is split before its chainage is pinned again", () => {
    const pinned = pinSwitches(line(), e.build(line(), null)!);
    const was = toe(e, e.build(pinned, null)!);
    // The curves change; the turnout stays by its pin, but its saved chainage still says 18000 m.
    const reshaped = tram(pinned);
    const v = e.build(reshaped, null)!;
    expect(apart(toe(e, v), was)).toBeLessThan(0.5);
    const r = splitTrack(reshaped, editViewOf(v), 1, 10000, (ll) => e.toLocal(ORIGIN, ll));
    if ("error" in r) throw new Error(r.error);
    const w = r.doc.switches[0]!;
    expect(w.track).toBe(r.ids[1]);
    expect(w.pin!.s).toBe(w.s);
    // Where the build puts it (the split line's sampled centre stops short of its end, so not measured from there).
    const built = e.build(r.doc, null)!.switches[0]!.pin!;
    expect(apart([built.x, built.y], was)).toBeLessThan(0.5);
  });
});
