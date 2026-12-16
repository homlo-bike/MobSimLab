import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import * as wasm from "../src/wasm/rail-design/rail_design_wasm.js";
import { loadRailEngine } from "../src/features/railways/engine";
import {
  doubleToSingles,
  editViewOf,
  joinTracks,
  meetingAt,
  splitTrack,
  stationOnTrack,
} from "../src/features/railways/trackEdit";
import { addStation } from "../src/features/railways/doc";
import type { Network, RailEngine, RailView, Track } from "../src/features/railways/types";

beforeAll(async () => {
  const file = resolve(__dirname, "../src/wasm/rail-design/rail_design_wasm_bg.wasm");
  await wasm.default({ module_or_path: readFileSync(file) });
});

const ORIGIN: [number, number] = [7, 50.9];

/** A regional double track from (0, 0) through a bend at (1500, 0) to (2600, 900), both ends free. */
function line(tracks: 1 | 2 = 2): Network {
  const t: Track = {
    id: 1,
    name: "Main",
    start: { type: "free", x: 0, y: 0 },
    end: { type: "free", x: 2600, y: 900 },
    points: [{ x: 1500, y: 0 }],
    tracks,
    level: "street",
    power: "auto",
    use: "running",
    bed: "auto",
    lead_start_m: 30,
    lead_end_m: 30,
  };
  return { origin: ORIGIN, mode: "regional_rail", stations: [], tracks: [t], switches: [] };
}

const openEnds = (v: RailView) => v.issues.filter((i) => i.msg?.key.startsWith("rail.track.open")).length;

describe("track editing", () => {
  let e: RailEngine;
  beforeAll(async () => {
    e = await loadRailEngine();
  });
  const local = (ll: [number, number]) => e.toLocal(ORIGIN, ll);

  it("splits a track on a straight into two that carry on", () => {
    const doc = line();
    const v = e.build(doc, null)!;
    const total = v.tracks[0]!.length_m;
    expect(openEnds(v)).toBe(2);
    const r = splitTrack(doc, editViewOf(v), 1, 400, local);
    if ("error" in r) throw new Error(r.error);
    expect(r.ids).toEqual([1, 2]);
    const [a, b] = r.doc.tracks;
    expect(a!.end).toMatchObject({ type: "free", level: "street" });
    expect(a!.end!.type === "free" && a!.end!.x).toBeCloseTo(400, 0);
    expect(b!.start).toEqual(a!.end);
    expect(a!.points).toEqual([]);
    expect(b!.points).toEqual(doc.tracks[0]!.points);
    expect(b).toMatchObject({ name: "Main", tracks: 2, level: "street" });
    const after = e.build(r.doc, null)!;
    // The split is not an open end, and the two lengths add up to the whole.
    expect(openEnds(after)).toBe(2);
    const sum = after.tracks.reduce((s, t) => s + t.length_m, 0);
    expect(sum).toBeCloseTo(total, 0);
    // The two parts meet again: joining gives back one track of the same length.
    expect(meetingAt(r.doc, [400, 0], 5)).toEqual([1, 2]);
    const j = joinTracks(r.doc, editViewOf(after), 1, 2, local);
    if ("error" in j) throw new Error(j.error);
    expect(j.doc.tracks).toHaveLength(1);
    expect(j.doc.tracks[0]!.points).toEqual(doc.tracks[0]!.points);
    expect(e.build(j.doc, null)!.tracks[0]!.length_m).toBeCloseTo(total, 0);
    // Halves of different modes stay one running line with a warning, and are not joined into one track.
    const mixed = {
      ...r.doc,
      tracks: r.doc.tracks.map((t) => (t.id === 2 ? { ...t, mode: "tram" as const } : t)),
    };
    const mv = e.build(mixed, null)!;
    expect(mv.issues.filter((i) => i.msg?.key === "rail.track.joins_other_system_track")).toHaveLength(1);
    expect(joinTracks(mixed, editViewOf(mv), 1, 2, local)).toEqual({ error: "rail.edit.joinModes" });
  });

  it("splits at the nearest straight when the click is on a curve, and cuts the bridges and tunnels there", () => {
    const doc: Network = {
      ...line(),
      tracks: line().tracks.map((t) => ({
        ...t,
        structures: [
          { from_m: 100, to_m: 300, kind: "tunnel" as const },
          { from_m: 350, to_m: 600, kind: "bridge" as const },
        ],
      })),
    };
    const v = e.build(doc, null)!;
    const bend = v.tracks[0]!.curves[0]!;
    const mid = (bend.s0_m! + bend.s1_m!) / 2;
    // Without room to move, the curve is the reason; with it, the split goes to the straight before or after.
    expect(splitTrack(doc, editViewOf(v), 1, mid, local)).toEqual({ error: "rail.edit.splitOnCurve" });
    const r = splitTrack(doc, editViewOf(v), 1, mid, local, 2000);
    if ("error" in r) throw new Error(r.error);
    const moved = r.movedM!;
    expect(moved).toBeGreaterThan(0);
    expect(moved).toBeLessThanOrEqual(Math.max(mid - bend.s0_m!, bend.s1_m! - mid) + 6);
    // A split on a straight does not move.
    const at = splitTrack(doc, editViewOf(v), 1, 450, local, 2000);
    if ("error" in at) throw new Error(at.error);
    expect(at.movedM).toBeUndefined();
    const [a, b] = at.doc.tracks;
    expect(a!.structures).toEqual([
      { from_m: 100, to_m: 300, kind: "tunnel" },
      { from_m: 350, to_m: 450, kind: "bridge" },
    ]);
    expect(b!.structures).toEqual([{ from_m: 0, to_m: 150, kind: "bridge" }]);
  });

  it("puts a station dropped on a track onto it, with the track running through (O53)", () => {
    const [doc, id] = addStation(line(), [700, 4], {
      level: "street",
      sides: 0,
      islands: 1,
      platformLength: 120,
    });
    const v = e.build(doc, null)!;
    const r = stationOnTrack(doc, editViewOf(v), id, 1, 700, local);
    if ("error" in r) throw new Error(r.error);
    const st = r.doc.stations[0]!;
    expect(st.x).toBeCloseTo(700, 0);
    expect(st.y).toBeCloseTo(0, 0);
    expect(st.rotation_deg).toBeCloseTo(0, 1);
    const [a, b] = r.ids as [number, number];
    expect(r.doc.tracks.find((t) => t.id === a)!.end).toEqual({
      type: "station",
      station: id,
      end: 0,
      tracks: [0, 1],
    });
    expect(r.doc.tracks.find((t) => t.id === b)!.start).toEqual({
      type: "station",
      station: id,
      end: 1,
      tracks: [0, 1],
    });
    const after = e.build(r.doc, null)!;
    expect(openEnds(after)).toBe(2);
    // Too few station tracks for a double track, or too close to an end: left as placed, with the reason.
    const [one, sid] = addStation(line(), [700, 4], {
      level: "street",
      sides: 1,
      islands: 0,
      platformLength: 120,
    });
    expect(stationOnTrack(one, editViewOf(e.build(one, null)!), sid, 1, 700, local)).toEqual({
      error: "rail.edit.stationTooFewTracks",
    });
    expect(stationOnTrack(doc, editViewOf(v), id, 1, 40, local)).toEqual({ error: "rail.edit.splitNearEnd" });
  });

  it("refuses a split on a curve, near an end or in a switch, and moves switches and signals", () => {
    const doc = line();
    const v = e.build(doc, null)!;
    const bend = v.tracks[0]!.curves[0]!;
    const mid = (bend.s0_m! + bend.s1_m!) / 2;
    expect(splitTrack(doc, editViewOf(v), 1, mid, local)).toEqual({ error: "rail.edit.splitOnCurve" });
    expect(splitTrack(doc, editViewOf(v), 1, 2, local)).toEqual({ error: "rail.edit.splitNearEnd" });
    const element = v.params.default_turnout;
    const withStuff: Network = {
      ...doc,
      switches: [
        { id: 5, kind: "crossover", track: 1, s: 200, element, side: 1, direction: 1, flip: false },
        { id: 6, kind: "crossover", track: 1, s: 600, element, side: 1, direction: 1, flip: false },
      ],
      signals: [
        { id: 7, at: { type: "track", track: 1, line: 0, s: 900 }, facing: 1, kind: "main", name: "" },
      ],
      yards: [{ id: 8, name: "", tracks: [1], charging: false, cleaning: false }],
    };
    const v2 = e.build(withStuff, null)!;
    const sw = v2.switches.find((w) => w.id === 5)!;
    expect(splitTrack(withStuff, editViewOf(v2), 1, (sw.s0 + sw.s1) / 2, local)).toEqual({
      error: "rail.edit.splitInSwitch",
    });
    const r = splitTrack(withStuff, editViewOf(v2), 1, 450, local);
    if ("error" in r) throw new Error(r.error);
    expect(r.doc.switches.map((w) => [w.id, w.track, Math.round(w.s)])).toEqual([
      [5, 1, 200],
      [6, 9, 150],
    ]);
    expect(r.doc.signals![0]!.at).toEqual({ type: "track", track: 9, line: 0, s: 450 });
    expect(r.doc.yards![0]!.tracks).toEqual([1, 9]);
  });

  it("makes a double track into two single tracks side by side", () => {
    const doc = line();
    const v = e.build(doc, null)!;
    const r = doubleToSingles(doc, editViewOf(v), 1, local);
    if ("error" in r) throw new Error(r.error);
    const [l, rt] = r.doc.tracks;
    expect([l!.tracks, rt!.tracks]).toEqual([1, 1]);
    expect([l!.directions, rt!.directions]).toEqual([["back"], ["forward"]]);
    const half = v.params.track_centre_m / 2;
    // The left line lies left of the centre line (north of an eastward start), the right one right of it.
    expect(l!.start.type === "free" && l!.start.y).toBeCloseTo(half, 1);
    expect(rt!.start.type === "free" && rt!.start.y).toBeCloseTo(-half, 1);
    const after = e.build(r.doc, null)!;
    // The bend turns left: the left line runs inside on a shorter track.
    const [la, ra] = after.tracks;
    expect(la!.length_m).toBeLessThan(ra!.length_m);
    expect(after.issues.filter((i) => i.severity === "error")).toEqual([]);
    expect(doubleToSingles(r.doc, editViewOf(after), 1, local)).toEqual({ error: "rail.edit.notDouble" });
  });
});
