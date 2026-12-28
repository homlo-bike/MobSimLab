/**
 * Safety tests for the track edits that `trackEdit.test.ts` does not reach: slips after an edit, a track's heading,
 * what a split, a join and the Join tool carry over, and double to two single tracks. They pin today's output so a
 * move of the code that changes anything fails.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import * as wasm from "../src/wasm/rail-design/rail_design_wasm.js";
import { loadRailEngine } from "../src/features/railways/engine";
import {
  doubleToSingles,
  editViewOf,
  freeEnds,
  joinSelected,
  joinTracks,
  meetingAt,
  remapSlips,
  splitTrack,
  stationOnTrack,
  trackHeadingDeg,
  type EditView,
} from "../src/features/railways/trackEdit";
import { addStation } from "../src/features/railways/doc";
import type {
  CrossingView,
  Network,
  RailEngine,
  RailView,
  Switch,
  Track,
} from "../src/features/railways/types";

beforeAll(async () => {
  const file = resolve(__dirname, "../src/wasm/rail-design/rail_design_wasm_bg.wasm");
  await wasm.default({ module_or_path: readFileSync(file) });
});

const ORIGIN: [number, number] = [7, 50.9];

/** A regional track from (0, 0) through a bend at (1500, 0) to (2600, 900), both ends free. */
function track(id: number, over: Partial<Track> = {}): Track {
  return {
    id,
    name: "Main",
    start: { type: "free", x: 0, y: 0 },
    end: { type: "free", x: 2600, y: 900 },
    points: [{ x: 1500, y: 0 }],
    tracks: 2,
    level: "street",
    power: "auto",
    use: "running",
    bed: "auto",
    lead_start_m: 30,
    lead_end_m: 30,
    ...over,
  };
}

function net(tracks: Track[], more: Partial<Network> = {}): Network {
  return { origin: ORIGIN, mode: "regional_rail", stations: [], tracks, switches: [], ...more };
}

/** A straight track from `x0` to `x1` along y = `y`. */
const straight = (id: number, x0: number, x1: number, over: Partial<Track> = {}, y = 0): Track =>
  track(id, { start: { type: "free", x: x0, y }, end: { type: "free", x: x1, y }, points: [], ...over });

const sw = (
  id: number,
  kind: Switch["kind"],
  trackId: number,
  s: number,
  more: Partial<Switch> = {},
): Switch => ({
  id,
  kind,
  track: trackId,
  s,
  element: "db-ew-300-1-9",
  side: 1,
  direction: 1,
  flip: false,
  ...more,
});

/** Numbers rounded to 4 places, so a snapshot pins the output without the last bits of floating point. */
function pinned(x: unknown): unknown {
  if (typeof x === "number") return Math.round(x * 1e4) / 1e4;
  if (Array.isArray(x)) return x.map(pinned);
  if (x && typeof x === "object")
    return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, pinned(v)]));
  return x;
}

describe("track editing, more", () => {
  let e: RailEngine;
  beforeAll(async () => {
    e = await loadRailEngine();
  });
  const local = (ll: [number, number]) => e.toLocal(ORIGIN, ll);
  const build = (doc: Network): RailView => e.build(doc, null)!;

  it("gives each track the spacing, turnout and station values of its own mode, or the network's", () => {
    const doc = net([straight(1, 0, 500), straight(2, 0, 500, { mode: "tram" }, 200)]);
    const v = build(doc);
    const ev = editViewOf(v);
    expect(ev.tracks).toBe(v.tracks);
    expect(ev.switches).toBe(v.switches);
    expect(ev.connections).toBe(v.connections);
    expect(ev.spacing!(1)).toBe(v.params.track_centre_m);
    expect(ev.spacing!(2)).toBe(v.modes.tram!.params.track_centre_m);
    expect(ev.spacing!(99)).toBe(v.params.track_centre_m);
    expect(ev.turnout!(1)).toBe(v.params.default_turnout);
    expect(ev.turnout!(2)).toBe(v.modes.tram!.params.default_turnout || v.params.default_turnout);
    expect(ev.stationParams!(null)).toBe(v.params);
    expect(ev.stationParams!("tram")).toBe(v.modes.tram!.params);
    // A mode without a default turnout falls back to the network's, and with neither there is none.
    const noTurnout: RailView = {
      ...v,
      modes: {
        ...v.modes,
        tram: { ...v.modes.tram!, params: { ...v.modes.tram!.params, default_turnout: "" } },
      },
    };
    expect(editViewOf(noTurnout).turnout!(2)).toBe(v.params.default_turnout);
    const none: RailView = { ...noTurnout, params: { ...v.params, default_turnout: "" } };
    expect(editViewOf(none).turnout!(2)).toBeNull();
  });

  it("gives a track's heading at a chainage as a station's rotation", () => {
    const doc = net([track(1)]);
    const ev = editViewOf(build(doc));
    expect(trackHeadingDeg(ev, 1, 200, local)).toBeCloseTo(0, 1);
    const len = ev.tracks[0]!.length_m;
    expect(trackHeadingDeg(ev, 1, len - 100, local)).toBeCloseTo((Math.atan2(900, 1100) * 180) / Math.PI, 0);
    // Past the end it keeps the last direction.
    expect(trackHeadingDeg(ev, 1, len + 500, local)).toBe(trackHeadingDeg(ev, 1, len - 1, local));
    expect(trackHeadingDeg(ev, 9, 200, local)).toBeNull();
    const shortView: EditView = { ...ev, tracks: [{ ...ev.tracks[0]!, centre: [ev.tracks[0]!.centre[0]!] }] };
    expect(trackHeadingDeg(shortView, 1, 0, local)).toBeNull();
    expect(
      pinned([0, 300, 1400, 1600, len / 2].map((s) => trackHeadingDeg(ev, 1, s, local))),
    ).toMatchSnapshot();
  });

  it("moves each slip to the crossing now at its place after an edit", () => {
    const c = (id: string, x: number): CrossingView =>
      ({
        id,
        kind: "diamond",
        tracks: [1, 2],
        modes: ["regional_rail", "regional_rail"],
        angle_deg: 90,
        ratio_n: 1,
        single_tracks: true,
        lonlat: [x, 0],
      }) as CrossingView;
    // The crossings' places given in local metres already.
    const flat = (ll: [number, number]): [number, number] => [ll[0], ll[1]];
    const plain = net([]);
    expect(remapSlips(plain, [], [], flat)).toBe(plain);
    const doc = net([], {
      slips: [
        { crossing: "a", element: "single" },
        { crossing: "b", element: "double" },
        { crossing: "c", element: "single", side: 1 },
        { crossing: "gone", element: "single" },
      ],
    });
    // "a" is still there; "b" was renumbered to "b2" at its place (within 2 m); "c" has nothing near now.
    const before = [c("a", 0), c("b", 100), c("c", 300)];
    const after = [c("a", 0), c("b2", 101.5), c("c2", 310)];
    const out = remapSlips(doc, before, after, flat);
    expect(out.slips).toEqual([
      { crossing: "a", element: "single" },
      { crossing: "b2", element: "double" },
      { crossing: "c", element: "single", side: 1 },
      { crossing: "gone", element: "single" },
    ]);
    expect(out.slips![0]).toBe(doc.slips![0]);
    // Nothing moved: the same document back.
    expect(remapSlips(doc, before, before, flat)).toBe(doc);
  });

  describe("split", () => {
    it("refuses an unknown track, a ramp and a single-track stretch", () => {
      const doc = net([
        straight(1, 0, 2000, {
          single: [[300, 400]],
          points: [{ x: 1500, y: 0, level: "elevated" }],
        }),
      ]);
      const v = build(doc);
      const ev = editViewOf(v);
      expect(splitTrack(doc, ev, 7, 400, local)).toEqual({ error: "rail.edit.unknownTrack" });
      expect(splitTrack(doc, ev, 1, 350, local)).toEqual({ error: "rail.edit.splitInSingle" });
      const ramp = v.tracks[0]!.levels.find((l) => l.level === "ramp")!;
      expect(ramp).toBeDefined();
      const mid = (ramp.from_m + ramp.to_m) / 2;
      expect(splitTrack(doc, ev, 1, mid, local)).toEqual({ error: "rail.edit.splitOnRamp" });
      // With room to move, it goes to the nearest place it may, and says how far.
      const moved = splitTrack(doc, ev, 1, mid, local, 1000);
      if ("error" in moved) throw new Error(moved.error);
      expect(moved.movedM).toBeGreaterThan(0);
      // With no place near enough, the first reason stands.
      expect(splitTrack(doc, ev, 1, 350, local, 3)).toEqual({ error: "rail.edit.splitInSingle" });
      expect(pinned(moved)).toMatchSnapshot();
    });

    it("cuts the design profile, and moves merges, removed signals and accepted findings past the split", () => {
      const doc = net(
        [
          straight(1, 0, 2000, {
            design_profile: {
              length_m: 2000,
              pvis: [
                { s_m: 0, z_m: 10, curve_m: 0 },
                { s_m: 600, z_m: 16, curve_m: 200 },
                { s_m: 1400, z_m: 8, curve_m: 0 },
                { s_m: 2000, z_m: 8, curve_m: 0 },
              ],
            },
            single: [
              [100, 200],
              [1500, 1600],
            ],
          }),
        ],
        {
          switches: [
            sw(5, "merge", 1, 0, { direction: 1 }),
            sw(6, "merge", 1, 0, { direction: -1 }),
            sw(7, "merge", 4, 0, { direction: 1 }),
          ],
          signals_removed: [
            { at: { type: "track", track: 1, line: 0, s: 300 }, facing: 1 },
            { at: { type: "track", track: 1, line: 1, s: 1700 }, facing: -1 },
            { at: { type: "station", station: 3, track: 0, x: 0 }, facing: 1 },
          ],
          accepted: [
            { kind: "gradient", track: 1, x: 200, y: 0, reason: "before" },
            { kind: "gradient", track: 1, x: 1800, y: 0, reason: "after" },
            { kind: "curve", track: 2, x: 1800, y: 0, reason: "other track" },
          ],
        },
      );
      const ev = editViewOf(build(doc));
      const r = splitTrack(doc, ev, 1, 1000, local);
      if ("error" in r) throw new Error(r.error);
      const [a, b] = r.doc.tracks;
      const second = r.ids[1]!;
      expect(a!.design_profile!.length_m).toBe(1000);
      expect(a!.design_profile!.pvis.at(-1)).toEqual({ s_m: 1000, z_m: 12, curve_m: 0 });
      expect(b!.design_profile!.pvis[0]).toEqual({ s_m: 0, z_m: 12, curve_m: 0 });
      expect(b!.design_profile!.pvis.slice(1, -1).map((q) => q.s_m)).toEqual([400]);
      expect([a!.single, b!.single]).toEqual([[[100, 200]], [[500, 600]]]);
      // A merge at the track's end goes with the second part; one at its start, or on another track, stays.
      expect(r.doc.switches.map((w) => [w.id, w.track])).toEqual([
        [5, second],
        [6, 1],
        [7, 4],
      ]);
      expect(r.doc.signals_removed!.map((k) => k.at)).toEqual([
        { type: "track", track: 1, line: 0, s: 300 },
        { type: "track", track: second, line: 1, s: 700 },
        { type: "station", station: 3, track: 0, x: 0 },
      ]);
      expect(r.doc.accepted!.map((f) => [f.reason, f.track])).toEqual([
        ["before", 1],
        ["after", second],
        ["other track", 2],
      ]);
      expect(pinned(r)).toMatchSnapshot();
    });

    it("cuts a profile that is flat or has no points, and leaves a track without one as it was", () => {
      const flat = net([straight(1, 0, 2000, { design_profile: { length_m: 0, pvis: [] } })]);
      const r = splitTrack(flat, editViewOf(build(flat)), 1, 1000, local);
      if ("error" in r) throw new Error(r.error);
      expect(r.doc.tracks.map((t) => t.design_profile)).toEqual([
        {
          length_m: 1000,
          pvis: [
            { s_m: 0, z_m: 0, curve_m: 0 },
            { s_m: 1000, z_m: 0, curve_m: 0 },
          ],
        },
        {
          length_m: 1000,
          pvis: [
            { s_m: 0, z_m: 0, curve_m: 0 },
            { s_m: 1000, z_m: 0, curve_m: 0 },
          ],
        },
      ]);
      const none = net([straight(1, 0, 2000, { design_profile: null })]);
      const n = splitTrack(none, editViewOf(build(none)), 1, 1000, local);
      if ("error" in n) throw new Error(n.error);
      expect(n.doc.tracks.map((t) => t.design_profile)).toEqual([null, null]);
      // A profile shorter than the split: the part past it keeps its last height.
      const short = net([
        straight(1, 0, 2000, {
          design_profile: {
            length_m: 500,
            pvis: [
              { s_m: 0, z_m: 4, curve_m: 0 },
              { s_m: 500, z_m: 6, curve_m: 0 },
            ],
          },
        }),
      ]);
      const s = splitTrack(short, editViewOf(build(short)), 1, 1000, local);
      if ("error" in s) throw new Error(s.error);
      expect(pinned(s.doc.tracks.map((t) => t.design_profile))).toMatchSnapshot();
    });
  });

  describe("join", () => {
    it("refuses an unknown track, ends that do not meet and different track counts", () => {
      const doc = net([straight(1, 0, 500), straight(2, 500, 1000), straight(3, 600, 900, {}, 100)]);
      const ev = editViewOf(build(doc));
      expect(joinTracks(doc, ev, 1, 9, local)).toEqual({ error: "rail.edit.unknownTrack" });
      expect(joinTracks(doc, ev, 1, 3, local)).toEqual({ error: "rail.edit.joinNoEnds" });
      expect(joinTracks(doc, ev, 2, 1, local)).toEqual({ error: "rail.edit.joinNoEnds" });
      const single = net([straight(1, 0, 500), straight(2, 500, 1000, { tracks: 1 })]);
      expect(joinTracks(single, editViewOf(build(single)), 1, 2, local)).toEqual({
        error: "rail.edit.joinTrackCount",
      });
      const stationEnd = net([
        straight(1, 0, 500, { end: { type: "station", station: 4, end: 0, tracks: [0, 1] } }),
        straight(2, 500, 1000),
      ]);
      expect(joinTracks(stationEnd, ev, 1, 2, local)).toEqual({ error: "rail.edit.joinNoEnds" });
    });

    it("carries over what lies on the second track, its single-track stretches and its profile", () => {
      const doc = net(
        [
          straight(1, 0, 500, {
            single: [[100, 200]],
            design_profile: {
              length_m: 500,
              pvis: [
                { s_m: 0, z_m: 1, curve_m: 0 },
                { s_m: 500, z_m: 2, curve_m: 0 },
              ],
            },
          }),
          straight(2, 500, 1000, {
            single: [[50, 150]],
            design_profile: {
              length_m: 500,
              pvis: [
                { s_m: 0, z_m: 2, curve_m: 0 },
                { s_m: 500, z_m: 3, curve_m: 0 },
              ],
            },
          }),
        ],
        {
          switches: [sw(5, "crossover", 1, 300), sw(6, "crossover", 2, 300)],
          signals: [
            { id: 7, at: { type: "track", track: 2, line: 0, s: 100 }, facing: 1, kind: "main", name: "" },
            { id: 8, at: { type: "track", track: 1, line: 0, s: 100 }, facing: 1, kind: "main", name: "" },
          ],
          signals_removed: [{ at: { type: "track", track: 2, line: 1, s: 400 }, facing: -1 }],
          accepted: [
            { kind: "gradient", track: 2, x: 800, y: 0, reason: "b" },
            { kind: "gradient", track: 1, x: 100, y: 0, reason: "a" },
          ],
          yards: [
            { id: 9, name: "", tracks: [1, 2], charging: false, cleaning: false },
            { id: 10, name: "", tracks: [2], charging: false, cleaning: false },
            { id: 11, name: "", tracks: [3], charging: false, cleaning: false },
          ],
        },
      );
      const v = build(doc);
      const ev = editViewOf(v);
      const shift = v.tracks.find((t) => t.id === 1)!.length_m;
      const r = joinTracks(doc, ev, 1, 2, local);
      if ("error" in r) throw new Error(r.error);
      expect(r.ids).toEqual([1]);
      const [j] = r.doc.tracks;
      expect(r.doc.tracks).toHaveLength(1);
      // In a straight line at one level, the joint is no point of the track.
      expect(j!.points).toEqual([]);
      expect(j!.end).toEqual(doc.tracks[1]!.end);
      expect(j!.single).toEqual([
        [100, 200],
        [50 + shift, 150 + shift],
      ]);
      expect(j!.design_profile!.length_m).toBeCloseTo(shift + v.tracks.find((t) => t.id === 2)!.length_m, 6);
      expect(r.doc.switches.map((w) => w.track)).toEqual([1, 1]);
      expect(r.doc.switches[1]!.s).toBeCloseTo(300 + shift, 0);
      expect(r.doc.signals!.map((g) => g.at)).toEqual([
        { type: "track", track: 1, line: 0, s: 100 + shift },
        { type: "track", track: 1, line: 0, s: 100 },
      ]);
      expect(r.doc.signals_removed![0]!.at).toEqual({ type: "track", track: 1, line: 1, s: 400 + shift });
      expect(r.doc.accepted!.map((f) => f.track)).toEqual([1, 1]);
      expect(r.doc.yards!.map((y) => y.tracks)).toEqual([[1], [1], [3]]);
      expect(pinned(r)).toMatchSnapshot();
    });

    it("keeps the joint as a point where the tracks bend or change level, and drops a half profile", () => {
      const doc = net([
        straight(1, 0, 500, {
          design_profile: { length_m: 500, pvis: [{ s_m: 0, z_m: 1, curve_m: 0 }] },
        }),
        track(2, {
          start: { type: "free", x: 500, y: 0 },
          end: { type: "free", x: 1500, y: 600 },
          points: [{ x: 1000, y: 0 }],
          level: "elevated",
        }),
      ]);
      const r = joinTracks(doc, editViewOf(build(doc)), 1, 2, local);
      if ("error" in r) throw new Error(r.error);
      const [j] = r.doc.tracks;
      expect(j!.points).toEqual([
        { x: 500, y: 0, level: "elevated" },
        { x: 1000, y: 0, level: "elevated" },
      ]);
      expect(j!.design_profile).toBeUndefined();
      expect(j!.single).toBeUndefined();
      // A bend at the joint on one level: the joint stays a point, with no level of its own.
      const bent = net([
        straight(1, 0, 500),
        track(2, {
          start: { type: "free", x: 500, y: 0 },
          end: { type: "free", x: 900, y: 300 },
          points: [],
        }),
      ]);
      const b = joinTracks(bent, editViewOf(build(bent)), 1, 2, local);
      if ("error" in b) throw new Error(b.error);
      expect(b.doc.tracks[0]!.points).toEqual([{ x: 500, y: 0 }]);
      // Free ends and where two of them meet.
      expect(freeEnds(bent)).toEqual([
        { track: 1, end: 0, at: [0, 0] },
        { track: 1, end: 1, at: [500, 0] },
        { track: 2, end: 0, at: [500, 0] },
        { track: 2, end: 1, at: [900, 300] },
      ]);
      expect(meetingAt(bent, [505, 0], 10)).toEqual([1, 2]);
      expect(meetingAt(bent, [505, 0], 2)).toBeNull();
      expect(meetingAt(bent, [0, 0], 10)).toBeNull();
    });
  });

  describe("Join tool", () => {
    const three = () =>
      net([straight(1, 0, 500), straight(2, 500, 1000), straight(3, 1000, 1500), straight(4, 1500, 2000)]);

    it("joins every selected track that meets another end to end, in one go", () => {
      const doc = three();
      const ev = editViewOf(build(doc));
      const r = joinSelected(doc, ev, [1, 2, 3], local);
      if ("error" in r) throw new Error(r.error);
      expect(r.ids).toEqual([1]);
      expect(r.doc.tracks.map((t) => t.id)).toEqual([1, 4]);
      expect(r.doc.tracks[0]!.end).toEqual({ type: "free", x: 1500, y: 0 });
      // Selected in another order, or with a track that is gone, the same.
      const again = joinSelected(doc, ev, [3, 1, 2, 99], local);
      if ("error" in again) throw new Error(again.error);
      expect(again.doc.tracks).toEqual(r.doc.tracks);
      expect(pinned(r)).toMatchSnapshot();
    });

    it("joins one selected track with the tracks that meet its ends", () => {
      const doc = three();
      const r = joinSelected(doc, editViewOf(build(doc)), [2], local);
      if ("error" in r) throw new Error(r.error);
      expect(r.ids).toEqual([1]);
      expect(r.doc.tracks.map((t) => t.id)).toEqual([1, 4]);
    });

    it("says why when nothing could be joined", () => {
      const doc = net([straight(1, 0, 500), straight(2, 600, 1000)]);
      const ev = editViewOf(build(doc));
      expect(joinSelected(doc, ev, [1, 2], local)).toEqual({ error: "rail.edit.joinNoEnds" });
      expect(joinSelected(doc, ev, [], local)).toEqual({ error: "rail.edit.joinNoEnds" });
      const counts = net([straight(1, 0, 500), straight(2, 500, 1000, { tracks: 1 })]);
      // A double and a single track: a merge, unless the view has no turnout for it.
      const cv = editViewOf(build(counts));
      expect(joinSelected(counts, { ...cv, turnout: () => null }, [1, 2], local)).toEqual({
        error: "rail.edit.joinTrackCount",
      });
      const modes = net([straight(1, 0, 500), straight(2, 500, 1000, { mode: "tram" })]);
      expect(joinSelected(modes, editViewOf(build(modes)), [1, 2], local)).toEqual({
        error: "rail.edit.joinModes",
      });
    });

    it("merges a double and a single track whose ends meet, selected together or the one alone", () => {
      const doc = net([straight(1, 0, 500), straight(2, 500, 1000, { tracks: 1 }), straight(3, 1000, 1400)]);
      const ev = editViewOf(build(doc));
      const both = joinSelected(doc, ev, [1, 2], local);
      if ("error" in both) throw new Error(both.error);
      expect(both.ids).toEqual([1]);
      const merge = both.doc.switches.find((w) => w.kind === "merge")!;
      expect(merge).toMatchObject({ track: 1, element: ev.turnout!(1) });
      expect(both.doc.tracks.find((t) => t.id === 2)!.start).toEqual({
        type: "switch",
        switch: merge.id,
        leg: 0,
      });
      // The single track alone: merged with the double tracks at both its ends.
      const alone = joinSelected(doc, ev, [2], local);
      if ("error" in alone) throw new Error(alone.error);
      expect(alone.ids.sort()).toEqual([1, 3]);
      expect(alone.doc.switches.filter((w) => w.kind === "merge").map((w) => w.track)).toEqual([1, 3]);
      // The double track alone: merged only at its own end.
      const one = joinSelected(doc, ev, [3], local);
      if ("error" in one) throw new Error(one.error);
      expect(one.ids).toEqual([3]);
      // Joined first, then merged: three in a row with the single track between two doubles that also meet.
      const row = net([straight(1, 0, 500), straight(2, 500, 800), straight(3, 800, 1200, { tracks: 1 })]);
      const rr = joinSelected(row, editViewOf(build(row)), [1, 2, 3], local);
      if ("error" in rr) throw new Error(rr.error);
      expect(rr.ids).toEqual([1]);
      expect(rr.doc.tracks.map((t) => t.id)).toEqual([1, 3]);
      expect(pinned(rr)).toMatchSnapshot();
    });
  });

  describe("double to two single tracks", () => {
    it("refuses what it cannot split into two lines", () => {
      const ok = net([track(1)]);
      const ev = editViewOf(build(ok));
      expect(doubleToSingles(ok, ev, 9, local)).toEqual({ error: "rail.edit.unknownTrack" });
      const cross = net([track(1)], { switches: [sw(5, "crossover", 1, 300)] });
      expect(doubleToSingles(cross, ev, 1, local)).toEqual({ error: "rail.edit.singlesSwitches" });
      const single = net([track(1, { single: [[100, 200]] })]);
      expect(doubleToSingles(single, ev, 1, local)).toEqual({ error: "rail.edit.singlesStretches" });
      const fromSwitch = net([track(1, { start: { type: "switch", switch: 5, leg: 1 } })]);
      expect(doubleToSingles(fromSwitch, ev, 1, local)).toEqual({ error: "rail.edit.singlesSwitchEnd" });
      const toSwitch = net([track(1, { end: { type: "switch", switch: 5, leg: 1 } })]);
      expect(doubleToSingles(toSwitch, ev, 1, local)).toEqual({ error: "rail.edit.singlesSwitchEnd" });
      // A station end with no single station track to take.
      const station = net([track(1, { start: { type: "station", station: 4, end: 1, tracks: [0, 1] } })]);
      expect(doubleToSingles(station, { ...ev, connections: [] }, 1, local)).toEqual({
        error: "rail.edit.singlesStationEnd",
      });
    });

    it("puts turnouts, signals, accepted findings and yards on the line of their side", () => {
      const base = net([track(1, { directions: ["both", "back"] })], {
        switches: [
          sw(5, "turnout", 1, 300, { side: 1 }),
          sw(6, "turnout", 1, 2200, { side: -1 }),
          sw(7, "turnout", 3, 10),
        ],
        signals: [
          { id: 8, at: { type: "track", track: 1, line: 0, s: 500 }, facing: 1, kind: "main", name: "" },
          { id: 9, at: { type: "track", track: 1, line: 1, s: 2000 }, facing: -1, kind: "main", name: "" },
          { id: 10, at: { type: "station", station: 2, track: 0, x: 1 }, facing: 1, kind: "main", name: "" },
        ],
        signals_removed: [{ at: { type: "track", track: 1, line: 1, s: 700 }, facing: -1 }],
        accepted: [
          { kind: "curve", track: 1, x: 500, y: 30, reason: "left" },
          { kind: "curve", track: 1, x: 500, y: -30, reason: "right" },
          { kind: "curve", track: 3, x: 0, y: 0, reason: "other" },
        ],
        yards: [
          { id: 11, name: "", tracks: [1], charging: false, cleaning: false },
          { id: 12, name: "", tracks: [3], charging: false, cleaning: false },
        ],
      });
      const v = build(base);
      const r = doubleToSingles(base, editViewOf(v), 1, local);
      if ("error" in r) throw new Error(r.error);
      const right = r.ids[1]!;
      expect(r.ids[0]).toBe(1);
      expect(r.doc.tracks.map((t) => t.directions)).toEqual([["both"], ["back"]]);
      expect(r.doc.switches.map((w) => [w.id, w.track])).toEqual([
        [5, 1],
        [6, right],
        [7, 3],
      ]);
      // Past the left-hand bend the left line is shorter and the right one longer than the centre line.
      const at = (i: number) => r.doc.signals![i]!.at as { track: number; line: number; s: number };
      expect([at(0).track, at(0).line, at(0).s]).toEqual([1, 0, 500]);
      expect([at(1).track, at(1).line]).toEqual([right, 0]);
      expect(at(1).s).toBeGreaterThan(2000);
      expect(r.doc.signals![2]!.at).toEqual(base.signals![2]!.at);
      expect(r.doc.signals_removed![0]!.at).toMatchObject({ track: right, line: 0, s: 700 });
      expect(r.doc.accepted!.map((f) => [f.reason, f.track])).toEqual([
        ["left", 1],
        ["right", right],
        ["other", 3],
      ]);
      expect(r.doc.yards!.map((y) => y.tracks)).toEqual([[1, right], [3]]);
      const s5 = r.doc.switches[0]!.s;
      const s6 = r.doc.switches[1]!.s;
      expect(s5).toBeCloseTo(v.switches.find((w) => w.id === 5)!.s0, 0);
      expect(s6).toBeGreaterThan(v.switches.find((w) => w.id === 6)!.s0);
      expect(pinned(r)).toMatchSnapshot();
    });

    it("gives each line a station end of its own and the lead out of the station", () => {
      // A double track from a station: drop a station on it and split the part after the station.
      const [doc, id] = addStation(net([straight(1, 0, 2000)]), [700, 4], {
        level: "street",
        sides: 2,
        islands: 0,
        platformLength: 120,
      });
      const v = build(doc);
      const placed = stationOnTrack(doc, editViewOf(v), id, 1, 700, local);
      if ("error" in placed) throw new Error(placed.error);
      const after = placed.ids[1]!;
      const pv = build(placed.doc);
      const r = doubleToSingles(placed.doc, editViewOf(pv), after, local);
      if ("error" in r) throw new Error(r.error);
      // Each line takes the station track nearest its end: the left line the one on its left.
      const lines = r.ids.map((x) => r.doc.tracks.find((t) => t.id === x)!);
      expect(lines.map((t) => t.start)).toEqual([
        { type: "station", station: id, end: 1, tracks: [1] },
        { type: "station", station: id, end: 1, tracks: [0] },
      ]);
      expect(lines.map((t) => t.end!.type)).toEqual(["free", "free"]);
      // The part before the station: its end goes to the station tracks the same way.
      const before = doubleToSingles(placed.doc, editViewOf(pv), placed.ids[0]!, local);
      if ("error" in before) throw new Error(before.error);
      expect(before.ids.map((x) => before.doc.tracks.find((t) => t.id === x)!.end)).toEqual([
        { type: "station", station: id, end: 0, tracks: [1] },
        { type: "station", station: id, end: 0, tracks: [0] },
      ]);
      expect(pinned([r, before])).toMatchSnapshot();
    });

    it("keeps a curve's radius on each line, inside smaller and outside larger", () => {
      const doc = net([track(1, { points: [{ x: 1500, y: 0, radius_m: 800 }] })]);
      const v = build(doc);
      const r = doubleToSingles(doc, editViewOf(v), 1, local);
      if ("error" in r) throw new Error(r.error);
      const half = v.params.track_centre_m / 2;
      const radii = r.doc.tracks.map((t) => t.points[0]!.radius_m!);
      const centre = v.tracks[0]!.curves[0]!.radius_m;
      expect(radii[0]).toBeCloseTo(centre - half, 6);
      expect(radii[1]).toBeCloseTo(centre + half, 6);
      // With no spacing in the view, the lines lie 2 m either side.
      const noSpacing = doubleToSingles(doc, { ...editViewOf(v), spacing: undefined }, 1, local);
      if ("error" in noSpacing) throw new Error(noSpacing.error);
      expect(noSpacing.doc.tracks[0]!.start).toMatchObject({ x: 0, y: 2 });
      expect(pinned(r)).toMatchSnapshot();
    });
  });

  it("puts a station with side platforms and an island on a curve, if the curve is wide enough", () => {
    const base = net([track(1, { points: [{ x: 1500, y: 0, radius_m: 2000 }] })], { mode: "metro" });
    const v = build(base);
    const bend = v.tracks[0]!.curves[0]!;
    const [doc, id] = addStation(base, [0, 0], {
      level: "street",
      sides: 2,
      islands: 1,
      platformLength: 100,
    });
    const r = stationOnTrack(doc, editViewOf(v), id, 1, (bend.s0_m! + bend.s1_m!) / 2, local);
    if ("error" in r) throw new Error(r.error);
    expect(r.doc.stations[0]!.curve_radius_m).toBe(Math.round(bend.radius_m));
    // The two middle station tracks of four carry the double track.
    expect(r.doc.tracks.find((t) => t.id === r.ids[0])!.end).toMatchObject({ tracks: [1, 2] });
    // One side platform only.
    const [one, oid] = addStation(base, [0, 0], {
      level: "street",
      sides: 1,
      islands: 1,
      platformLength: 100,
    });
    const ro = stationOnTrack(one, editViewOf(v), oid, 1, (bend.s0_m! + bend.s1_m!) / 2, local);
    if ("error" in ro) throw new Error(ro.error);
    expect(pinned([r, ro])).toMatchSnapshot();
  });
});
