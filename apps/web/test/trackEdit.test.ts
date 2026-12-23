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
    // Close to an end it moves along the track until it fits; on a track shorter than the station it does not fit.
    const near = stationOnTrack(doc, editViewOf(v), id, 1, 40, local);
    if ("error" in near) throw new Error(near.error);
    const reach = 60 + v.params.track_beyond_platform_m;
    expect(near.doc.stations[0]!.x).toBeCloseTo(reach + 5, 0);
    expect(near.movedM).toBe(Math.round(reach + 5 - 40));
    const short: Network = {
      ...doc,
      tracks: [{ ...doc.tracks[0]!, points: [], end: { type: "free", x: 150, y: 0 } }],
    };
    expect(stationOnTrack(short, editViewOf(e.build(short, null)!), id, 1, 75, local)).toEqual({
      error: "rail.edit.splitNearEnd",
    });
  });

  it("keeps what lies past a station dropped on a track where it was: switches, bridges, single track (Syria test)", () => {
    // A switch and a bridge 300 m past, and a single-track stretch 400 m past, where the station goes, on the straight.
    const base: Network = {
      ...line(),
      tracks: [
        {
          ...line().tracks[0]!,
          structures: [{ from_m: 950, to_m: 1050, kind: "bridge" }],
          single: [[1100, 1200]],
        },
      ],
      switches: [
        {
          id: 9,
          kind: "turnout",
          track: 1,
          s: 1000,
          element: "db-ew-300-1-9",
          side: 1,
          direction: 1,
          flip: false,
        },
      ],
    };
    const v = e.build(base, null)!;
    const before = v.switches.find((w) => w.id === 9)!;
    const [doc, id] = addStation(base, [700, 4], {
      level: "street",
      sides: 0,
      islands: 1,
      platformLength: 120,
    });
    const r = stationOnTrack(doc, editViewOf(v), id, 1, 700, local);
    if ("error" in r) throw new Error(r.error);
    const reach = 60 + v.params.track_beyond_platform_m;
    const b = r.doc.tracks.find((t) => t.id === r.ids[1])!;
    // The second track begins at the station's far end, so all of it is measured from there.
    expect(r.doc.switches[0]).toMatchObject({ track: b.id });
    expect(r.doc.switches[0]!.s).toBeCloseTo(1000 - 700 - reach, 6);
    expect(b.structures).toEqual([{ from_m: 950 - 700 - reach, to_m: 1050 - 700 - reach, kind: "bridge" }]);
    expect(b.single).toEqual([[1100 - 700 - reach, 1200 - 700 - reach]]);
    // Built, the switch is where it was along the line (the track runs along x from 0).
    const after = e.build(r.doc, null)!;
    const moved = after.switches.find((w) => w.id === 9)!;
    expect(moved.track).toBe(b.id);
    const startX = local(after.tracks.find((t) => t.id === b.id)!.centre[0]!)[0];
    expect(startX + moved.s0).toBeCloseTo(before.s0, 0);
  });

  it("keeps the switches before and after a station dropped on a curve where they were", () => {
    for (const point of [
      { radius_m: 600 },
      { radius_m: 600, transition_m: 80 },
      { radius_m: 600, transition_m: 0 },
    ]) {
      const plain: Network = {
        ...line(),
        mode: "metro",
        tracks: [{ ...line().tracks[0]!, points: [{ x: 1500, y: 0, ...point }] }],
      };
      const length = e.build(plain, null)!.tracks[0]!.length_m;
      const sw = (id: number, s: number): Network["switches"][number] => ({
        id,
        kind: "turnout",
        track: 1,
        s,
        element: "db-ew-300-1-9",
        side: 1,
        direction: 1,
        flip: false,
      });
      const base: Network = { ...plain, switches: [sw(8, 300), sw(9, length - 300)] };
      const v = e.build(base, null)!;
      // How far a switch lies from the start of its track, and back from its end: the track's ends stay where
      // they were, so a switch that stays put keeps one of the two.
      const place = (view: RailView, id: number) => {
        const w = view.switches.find((x) => x.id === id)!;
        const t = view.tracks.find((x) => x.id === w.track)!;
        return { track: w.track, fromStart: w.s0, toEnd: t.length_m - w.s0 };
      };
      const was = [place(v, 8), place(v, 9)];
      const bend = v.tracks[0]!.curves[0]!;
      const [doc, id] = addStation(base, [0, 0], {
        level: "street",
        sides: 0,
        islands: 1,
        platformLength: v.params.platform_length_m,
      });
      const r = stationOnTrack(doc, editViewOf(v), id, 1, (bend.s0_m! + bend.s1_m!) / 2, local);
      if ("error" in r) throw new Error(r.error);
      const after = e.build(r.doc, null)!;
      const [before8, after9] = [place(after, 8), place(after, 9)];
      const what = JSON.stringify(point);
      expect(before8.track, what).toBe(r.ids[0]);
      expect(before8.fromStart, what).toBeCloseTo(was[0]!.fromStart, 1);
      expect(after9.track, what).toBe(r.ids[1]);
      expect(after9.toEnd, what).toBeCloseTo(was[1]!.toEnd, 1);
    }
  });

  it("puts a station dropped on a curve onto it, following the curve and keeping the rest of it (Homlo)", () => {
    // The mode's transitions, and the planner's own: longer, shorter, none.
    const cases = [
      { mode: "metro", radius_m: 600 },
      { mode: "regional_rail", radius_m: null },
      { mode: "metro", radius_m: 600, transition_m: 80 },
      { mode: "metro", radius_m: 600, transition_m: 10 },
      { mode: "metro", radius_m: 600, transition_m: 0 },
    ] as const;
    for (const { mode, ...point } of cases) {
      const base: Network = {
        ...line(),
        mode,
        tracks: [{ ...line().tracks[0]!, points: [{ x: 1500, y: 0, ...point }] }],
      };
      const v = e.build(base, null)!;
      const bend = v.tracks[0]!.curves[0]!;
      const [doc, id] = addStation(base, [0, 0], {
        level: "street",
        sides: 0,
        islands: 1,
        platformLength: v.params.platform_length_m,
      });
      const mid = (bend.s0_m! + bend.s1_m!) / 2;
      const r = stationOnTrack(doc, editViewOf(v), id, 1, mid, local);
      const what = `${mode} ${JSON.stringify(point)}`;
      if ("error" in r) throw new Error(`${what}: ${r.error}`);
      // On the curve's radius, turning left like it, and along it: half the bend at its middle.
      const st = r.doc.stations[0]!;
      expect(st.curve_radius_m).toBe(Math.round(bend.radius_m));
      expect(st.rotation_deg).toBeCloseTo(bend.deflection_deg / 2, 1);
      expect(r.movedM).toBeUndefined();
      // The curve's point goes: past each end the tracks keep the curve, then ease out onto the old straights.
      const [a, b] = r.ids.map((x) => r.doc.tracks.find((t) => t.id === x)!);
      expect([a!.points, b!.points]).toEqual([[], []]);
      expect(a!.station_curve_end_m, what).toBeGreaterThan(0);
      expect(b!.station_curve_start_m).toBeCloseTo(a!.station_curve_end_m!, 1);
      expect(a!.lead_end_m).toBeCloseTo(a!.station_curve_end_m! + bend.transition_m + 1, 1);
      const after = e.build(r.doc, null)!;
      expect(
        after.issues.map((i) => i.msg?.key),
        what,
      ).toEqual(["rail.track.open_start", "rail.track.open_end"]);
      // The tracks lie where the curve was, to a few decimetres (the map's line has 20 m chords on the curve).
      const was = v.tracks[0]!.centre.map(local);
      const off = (p: [number, number]) =>
        Math.min(
          ...was.slice(1).map((q, i) => {
            const o = was[i]!;
            const [dx, dy] = [q[0] - o[0], q[1] - o[1]];
            const u = Math.max(
              0,
              Math.min(1, ((p[0] - o[0]) * dx + (p[1] - o[1]) * dy) / (dx * dx + dy * dy || 1)),
            );
            return Math.hypot(o[0] + dx * u - p[0], o[1] + dy * u - p[1]);
          }),
        );
      for (const t of after.tracks)
        for (const p of t.centre.map(local).filter((q) => Math.hypot(q[0] - 1500, q[1]) < 900))
          expect(off(p), `${what} track ${t.id} at ${p.map(Math.round).join(", ")}`).toBeLessThan(0.4);
    }
  });

  it("moves a station dropped near a curve's end onto the curve's constant part or the straight, if it fits", () => {
    const base: Network = {
      ...line(),
      mode: "metro",
      tracks: [{ ...line().tracks[0]!, points: [{ x: 1500, y: 0, radius_m: 600 }] }],
    };
    const v = e.build(base, null)!;
    const bend = v.tracks[0]!.curves[0]!;
    const [doc, id] = addStation(base, [0, 0], {
      level: "street",
      sides: 0,
      islands: 1,
      platformLength: 120,
    });
    const reach = 60 + v.params.track_beyond_platform_m;
    // A little into the curve: onto its constant part, the station's end where the transition ends.
    const into = stationOnTrack(doc, editViewOf(v), id, 1, bend.s0_m! + 20, local);
    if ("error" in into) throw new Error(into.error);
    expect(into.doc.stations[0]!.curve_radius_m).toBe(600);
    expect(into.movedM).toBe(Math.round(bend.transition_m + reach - 20));
    // Just before it: onto the straight, clear of the curve, with the lead up to the curve where it starts.
    const before = stationOnTrack(doc, editViewOf(v), id, 1, bend.s0_m! - 10, local);
    if ("error" in before) throw new Error(before.error);
    expect(before.doc.stations[0]!.curve_radius_m).toBeUndefined();
    expect(before.doc.stations[0]!.rotation_deg).toBeCloseTo(0, 2);
    const next = before.doc.tracks.find((t) => t.id === before.ids[1])!;
    expect(next.points).toEqual(base.tracks[0]!.points);
    expect(next.lead_start_m).toBeLessThanOrEqual(5.5);
    const built = e.build(before.doc, null)!;
    expect(built.tracks.find((t) => t.id === next.id)!.curves[0]!.radius_m).toBeCloseTo(600, 0);
    // A curve tighter than the station may be (the mode's minimum for its innermost track): never curved onto it.
    const tight: Network = {
      ...base,
      tracks: [{ ...base.tracks[0]!, points: [{ x: 1500, y: 0, radius_m: v.params.min_radius_m + 1 }] }],
    };
    const tv = e.build(tight, null)!;
    const tb = tv.tracks[0]!.curves[0]!;
    const [td, tid] = addStation(tight, [0, 0], {
      level: "street",
      sides: 0,
      islands: 1,
      platformLength: 120,
    });
    const onTight = stationOnTrack(td, editViewOf(tv), tid, 1, (tb.s0_m! + tb.s1_m!) / 2, local);
    expect("error" in onTight ? undefined : onTight.doc.stations[0]!.curve_radius_m).toBeUndefined();
    // A curve whose constant part is shorter than the station, with long transitions to the straights: left beside
    // the track.
    const long: Network = {
      ...base,
      tracks: [{ ...base.tracks[0]!, points: [{ x: 1500, y: 0, radius_m: 300, transition_m: 80 }] }],
    };
    const lv = e.build(long, null)!;
    const lb = lv.tracks[0]!.curves[0]!;
    const [ld, lid] = addStation(long, [0, 0], {
      level: "street",
      sides: 0,
      islands: 1,
      platformLength: 140,
    });
    expect(stationOnTrack(ld, editViewOf(lv), lid, 1, (lb.s0_m! + lb.s1_m!) / 2, local)).toEqual({
      error: "rail.edit.stationNoRoom",
    });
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
