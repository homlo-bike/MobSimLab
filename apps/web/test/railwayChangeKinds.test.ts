import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import * as wasm from "../src/wasm/rail-design/rail_design_wasm.js";
import { emptyNetwork, newTrack } from "../src/features/railways/doc";
import { loadRailEngine } from "../src/features/railways/engine";
import { pinSwitches } from "../src/features/railways/switchPins";
import type { Network } from "../src/features/railways/types";
import {
  railwayChange,
  railwayCheck,
  railwayPublishing,
  type RailEditAsk,
  type RailEditDone,
} from "../src/server/railEdit";

/**
 * Every kind of change `railwayChange` makes for the railway agent tools, plus `railwayCheck` and
 * `railwayPublishing`: what each gives today, so moving them into smaller files keeps them the same.
 */

beforeAll(async () => {
  const file = resolve(__dirname, "../src/wasm/rail-design/rail_design_wasm_bg.wasm");
  await wasm.default({ module_or_path: readFileSync(file) });
});

const ORIGIN: [number, number] = [7, 50.9];
const deg = (x: number, y: number): [number, number] => [
  ORIGIN[0] + x / (111_320 * Math.cos((ORIGIN[1] * Math.PI) / 180)),
  ORIGIN[1] + y / 110_574,
];
const heights = async (pts: [number, number][]) => pts.map(() => 100);
const change = (doc: Network | null, ask: RailEditAsk) => railwayChange(doc, null, ask, heights);

/** One straight double track 3 km long, drawn eastwards from the origin. */
function oneTrack(): Network {
  const base = emptyNetwork("regional_rail", ORIGIN);
  const t = {
    ...newTrack(
      base,
      { type: "free", x: 0, y: 0 },
      { tracks: 2, level: "street", power: "none", use: "running" },
    ),
    id: 10,
    end: { type: "free" as const, x: 3000, y: 0 },
  };
  return { ...base, tracks: [t] };
}

/** Two single tracks crossing at right angles on the level, at (1000, 0). */
function crossing(): Network {
  const base = emptyNetwork("regional_rail", ORIGIN);
  const opts = {
    tracks: 1 as const,
    level: "street" as const,
    power: "none" as const,
    use: "running" as const,
  };
  const a = {
    ...newTrack(base, { type: "free", x: 0, y: 0 }, opts),
    id: 10,
    end: { type: "free" as const, x: 2000, y: 0 },
  };
  const b = {
    ...newTrack(base, { type: "free", x: 1000, y: -1000 }, opts),
    id: 11,
    end: { type: "free" as const, x: 1000, y: 1000 },
  };
  return { ...base, tracks: [a, b] };
}

/** Two stations 2 km apart with a double track between them, made as an agent makes them. */
let line2: { doc: Network; a: number; b: number; track: number };
/** The two stations alone, before the track (stations 1 and 2, each with one island: station tracks 1 and 2). */
let stations2: Network;

beforeAll(async () => {
  const a = await change(null, {
    action: "add_station",
    lonlat: deg(0, 0),
    name: "West",
    network_mode: "regional_rail",
  });
  const b = await change(a.doc, { action: "add_station", lonlat: deg(2000, 0), name: "East" });
  stations2 = b.doc;
  const t = await change(b.doc, {
    action: "add_track",
    from: { station: a.made as number },
    to: { station: b.made as number },
    name: "Main",
  });
  line2 = { doc: t.doc, a: a.made as number, b: b.made as number, track: t.made as number };
});

/** The same two stations with a crossover before each, for trains to turn back, and a service line between them. */
async function withLine(): Promise<RailEditDone> {
  const west = await change(line2.doc, { action: "add_switch", kind: "crossover", near: deg(700, 0) });
  const east = await change(west.doc, { action: "add_switch", kind: "crossover", near: deg(1300, 0) });
  return change(east.doc, { action: "add_line", name: "R1", stations: [line2.a, line2.b], color: "#1d4ed8" });
}

const errors = (r: RailEditDone) => r.findings.filter((f) => f.severity === "error");

describe("stations", () => {
  it("add_station starts a railway of the asked mode with the station", async () => {
    const r = await change(null, {
      action: "add_station",
      lonlat: deg(0, 0),
      name: "First",
      network_mode: "tram",
      side_platforms: 2,
      island_platforms: 0,
    });
    expect(r.doc.mode).toBe("tram");
    expect(r.doc.stations).toHaveLength(1);
    expect(r.made).toBe(r.doc.stations[0]!.id);
    expect(r.doc.stations[0]).toMatchObject({ name: "First", side_platforms: 2, island_platforms: 0 });
    expect(r.summary).toMatchObject({ stations: 1, tracks: 0, lines: 0 });
    expect(r.line_problems).toEqual([]);
    expect(r.terrain).toBeNull();
  });

  it("add_station names a station it is not given a name for, and refuses one asked for no platforms", async () => {
    const r = await change(line2.doc, { action: "add_station", lonlat: deg(1000, 500) });
    const st = r.doc.stations.find((s) => s.id === r.made)!;
    expect(st.name.trim()).not.toBe("");
    expect(st).toMatchObject({ side_platforms: 0, island_platforms: 1 });
    await expect(
      change(line2.doc, { action: "add_station", lonlat: deg(1000, 500), island_platforms: 0 }),
    ).rejects.toThrow(/at least one platform/);
    await expect(
      change(line2.doc, {
        action: "add_station",
        lonlat: deg(1000, 500),
        side_platforms: 0,
        island_platforms: 0,
      }),
    ).rejects.toThrow(/at least one platform/);
    const side = await change(line2.doc, {
      action: "add_station",
      lonlat: deg(1000, 500),
      side_platforms: 1,
      island_platforms: 0,
    });
    expect(side.doc.stations.find((s) => s.id === side.made)).toMatchObject({
      side_platforms: 1,
      island_platforms: 0,
    });
  });

  it("add_station refuses an empty railway's first change if it is not a station or a track", async () => {
    await expect(change(null, { action: "reset_signals" })).rejects.toThrow(/no railway yet/);
  });

  it("change_station renames, moves and resizes a station", async () => {
    const r = await change(line2.doc, {
      action: "change_station",
      station: line2.a,
      name: "West Central",
      side_platforms: 2,
      island_platforms: 0,
      note: "renamed",
    });
    expect(r.made).toBe(line2.a);
    expect(r.doc.stations.find((s) => s.id === line2.a)).toMatchObject({
      name: "West Central",
      side_platforms: 2,
      island_platforms: 0,
      note: "renamed",
    });
    await expect(change(line2.doc, { action: "change_station", station: 999, name: "x" })).rejects.toThrow(
      /no station 999; its stations are: .*West.*East/,
    );
    await expect(
      change(line2.doc, {
        action: "change_station",
        station: line2.a,
        side_platforms: 0,
        island_platforms: 0,
      }),
    ).rejects.toThrow(/at least one platform/);
  });
});

describe("tracks", () => {
  it("add_track joins two stations", () => {
    const t = line2.doc.tracks.find((x) => x.id === line2.track)!;
    expect(line2.doc.tracks).toHaveLength(1);
    expect(t).toMatchObject({ name: "Main", tracks: 2 });
    expect(t.start).toMatchObject({ type: "station", station: line2.a });
    expect(t.end).toMatchObject({ type: "station", station: line2.b });
  });

  it("add_track draws from a point to a point through a via point, single and in tunnel", async () => {
    const r = await change(oneTrack(), {
      action: "add_track",
      from: { lonlat: deg(0, 500) },
      to: { lonlat: deg(2000, 500) },
      via: [deg(1000, 700)],
      tracks: 1,
      level: "underground",
    });
    const t = r.doc.tracks.find((x) => x.id === r.made)!;
    expect(r.doc.tracks).toHaveLength(2);
    expect(t).toMatchObject({ tracks: 1, level: "underground" });
    expect(t.points).toHaveLength(1);
  });

  it("add_track joins the station tracks named, double or single", async () => {
    const double = await change(stations2, {
      action: "add_track",
      from: { station: line2.a, station_tracks: [2, 1] },
      to: { station: line2.b, station_tracks: [1, 2] },
    });
    const d = double.doc.tracks.find((t) => t.id === double.made)!;
    expect(d.start).toMatchObject({ type: "station", station: line2.a, tracks: [0, 1] });
    expect(d.end).toMatchObject({ type: "station", station: line2.b, tracks: [0, 1] });
    const single = await change(stations2, {
      action: "add_track",
      tracks: 1,
      from: { station: line2.a, station_tracks: [2] },
      to: { station: line2.b, station_tracks: [1] },
    });
    const s = single.doc.tracks.find((t) => t.id === single.made)!;
    expect(s).toMatchObject({ tracks: 1 });
    expect(s.start).toMatchObject({ type: "station", station: line2.a, tracks: [1] });
    expect(s.end).toMatchObject({ type: "station", station: line2.b, tracks: [0] });
  });

  it("add_track takes a single track out of two station tracks by a short double track and a merge", async () => {
    const r = await change(stations2, {
      action: "add_track",
      tracks: 1,
      from: { station: line2.a, station_tracks: [1, 2] },
      to: { lonlat: deg(1000, 400) },
    });
    expect(r.doc.tracks).toHaveLength(2);
    expect(r.doc.switches.map((w) => w.kind)).toEqual(["merge"]);
    const t = r.doc.tracks.find((x) => x.id === r.made)!;
    expect(t.start).toMatchObject({ type: "switch", switch: r.doc.switches[0]!.id, leg: 0 });
    expect(t.end).toMatchObject({ type: "free" });
  });

  it("add_track says which station tracks there are when the ones named do not fit", async () => {
    await expect(
      change(stations2, {
        action: "add_track",
        from: { station: line2.a, station_tracks: [1] },
        to: { station: line2.b },
      }),
    ).rejects.toThrow(/a double track joins two adjacent station tracks; station_tracks names 1/);
    await expect(
      change(stations2, {
        action: "add_track",
        from: { station: line2.a, station_tracks: [5, 6] },
        to: { station: line2.b },
      }),
    ).rejects.toThrow(
      /station 1 West has no pair of adjacent station tracks 5 and 6 to join; it has 1 and 2/,
    );
    await expect(
      change(stations2, {
        action: "add_track",
        tracks: 1,
        from: { station: line2.a, station_tracks: [5, 6] },
        to: { lonlat: deg(1000, 400) },
      }),
    ).rejects.toThrow(/station 1 West has no pair of adjacent station tracks 5 and 6 to join$/);
  });

  it("add_track starts from a switch's free leg, and says when there is no such switch or leg", async () => {
    const single: Network = { ...oneTrack(), tracks: [{ ...oneTrack().tracks[0]!, tracks: 1 }] };
    const sw = await change(single, { action: "add_switch", kind: "turnout", near: deg(1500, 0) });
    const id = sw.made as number;
    const r = await change(sw.doc, {
      action: "add_track",
      tracks: 1,
      from: { switch: id, leg: 0 },
      to: { lonlat: deg(2000, 300) },
    });
    expect(r.doc.tracks).toHaveLength(2);
    expect(r.doc.tracks.find((t) => t.id === r.made)!.start).toEqual({ type: "switch", switch: id, leg: 0 });
    await expect(
      change(sw.doc, {
        action: "add_track",
        tracks: 1,
        from: { switch: 999 },
        to: { lonlat: deg(2000, 300) },
      }),
    ).rejects.toThrow(/no switch 999; its switches are: /);
    await expect(
      change(sw.doc, {
        action: "add_track",
        tracks: 1,
        from: { switch: id, leg: 2 },
        to: { lonlat: deg(2000, 300) },
      }),
    ).rejects.toThrow(`switch ${id} has no leg 2 to join`);
  });

  it("add_track carries on from a track's free end, or one line of a double track's end", async () => {
    const r = await change(oneTrack(), {
      action: "add_track",
      tracks: 1,
      from: { track: 10, end: "end", line: 0 },
      to: { lonlat: deg(4000, 300) },
    });
    expect(r.doc.tracks).toHaveLength(2);
    const t = r.doc.tracks.find((x) => x.id === r.made)!;
    expect(t).toMatchObject({ tracks: 1 });
    expect(t.start).toMatchObject({ type: "free" });
    await expect(
      change(oneTrack(), {
        action: "add_track",
        from: { track: 10, end: "end", line: 0 },
        to: { lonlat: deg(4000, 300) },
      }),
    ).rejects.toThrow(/give tracks 1/);
    const single: Network = { ...oneTrack(), tracks: [{ ...oneTrack().tracks[0]!, tracks: 1 }] };
    await expect(
      change(single, {
        action: "add_track",
        tracks: 1,
        from: { track: 10, end: "end", line: 0 },
        to: { lonlat: deg(4000, 300) },
      }),
    ).rejects.toThrow(/track 10 is a single track, with no lines to choose from/);
    await expect(
      change(line2.doc, {
        action: "add_track",
        from: { track: line2.track, end: "start" },
        to: { lonlat: deg(-1000, 300) },
      }),
    ).rejects.toThrow(/is not a free end: it is joined to a station, switch or merge/);
  });

  it("add_track refuses a track end another track already meets, instead of running that track on (SYR-B2)", async () => {
    // Syria, 23 Dec 2026: a track drawn from t677's start with other settings stayed a track of its own (t1320);
    // the same call with t677's settings later joined t677, which then ran on over t1320.
    const first = await change(oneTrack(), {
      action: "add_track",
      tracks: 2,
      level: "cutting",
      power: "none",
      from: { track: 10, end: "start" },
      to: { lonlat: deg(-2000, 0) },
    });
    expect(first.made).not.toBe(10);
    expect(first.doc.tracks).toHaveLength(2);
    await expect(
      change(first.doc, {
        action: "add_track",
        tracks: 2,
        power: "none",
        from: { track: 10, end: "start" },
        to: { lonlat: deg(-2000, 500) },
      }),
    ).rejects.toThrow(
      `the start of track 10 is not a free end: track ${String(first.made)} already meets it there`,
    );
    // Its far end is free: the line carries on from there.
    const on = await change(first.doc, {
      action: "add_track",
      tracks: 2,
      level: "cutting",
      power: "none",
      from: { track: first.made as number, end: "end" },
      to: { lonlat: deg(-4000, 0) },
    });
    expect(on.made).toBe(first.made);
    expect(on.doc.tracks.find((t) => t.id === 10)).toEqual(first.doc.tracks.find((t) => t.id === 10));
  });

  it("change_track joins a track's station end to other station tracks", async () => {
    const r = await change(stations2, {
      action: "add_track",
      tracks: 1,
      from: { station: line2.a, station_tracks: [1] },
      to: { station: line2.b, station_tracks: [1] },
    });
    const id = r.made as number;
    const c = await change(r.doc, {
      action: "change_track",
      track: id,
      start_station_tracks: [2],
      end_station_tracks: [2],
    });
    const t = c.doc.tracks.find((x) => x.id === id)!;
    expect(t.start).toMatchObject({ type: "station", station: line2.a, tracks: [1] });
    expect(t.end).toMatchObject({ type: "station", station: line2.b, tracks: [1] });
    await expect(
      change(r.doc, { action: "change_track", track: id, start_station_tracks: [1, 2] }),
    ).rejects.toThrow(/a single track joins one station track; start_station_tracks names 2/);
    await expect(
      change(r.doc, { action: "change_track", track: id, end_station_tracks: [7] }),
    ).rejects.toThrow(/station 2 has no station track 7 at this end; it has 1; 2/);
    await expect(
      change(oneTrack(), { action: "change_track", track: 10, start_station_tracks: [1, 2] }),
    ).rejects.toThrow(/start_station_tracks: the track's start is not at a station/);
  });

  it("change_track moves a track's corner points", async () => {
    const r = await change(oneTrack(), {
      action: "change_track",
      track: 10,
      corners: [{ lonlat: deg(1500, 200), radius_m: 2000 }],
    });
    const t = r.doc.tracks[0]!;
    expect(t.points).toHaveLength(1);
    expect(t.points[0]).toMatchObject({ radius_m: 2000, level: "street" });
    expect(Math.abs(t.points[0]!.y - 200)).toBeLessThan(5);
  });

  it("change_track tidies a hand-drawn line's close points within tidy_m", async () => {
    const via = Array.from({ length: 29 }, (_, i) => deg(100 * (i + 1), i % 2 ? 8 : -8));
    const drawn = await change(oneTrack(), { action: "change_track", track: 10, via });
    const bridged: Network = {
      ...drawn.doc,
      tracks: drawn.doc.tracks.map((t) => ({
        ...t,
        structures: [{ from_m: 2400, to_m: 2500, kind: "bridge" as const }],
      })),
    };
    const e = await loadRailEngine();
    // Where a chainage lies on the built track, as a longitude in metres east of the origin.
    const at = (doc: Network, s: number) => {
      const c = e
        .build(doc, null)
        .tracks.find((x) => x.id === 10)!
        .centre.map(([x, y]) => [
          (x - ORIGIN[0]) * 111_320 * Math.cos((ORIGIN[1] * Math.PI) / 180),
          (y - ORIGIN[1]) * 110_574,
        ]);
      let left = s;
      for (let i = 1; i < c.length; i++) {
        const seg = Math.hypot(c[i]![0]! - c[i - 1]![0]!, c[i]![1]! - c[i - 1]![1]!);
        if (left <= seg) return c[i - 1]![0]! + (left / seg) * (c[i]![0]! - c[i - 1]![0]!);
        left -= seg;
      }
      return c[c.length - 1]![0]!;
    };
    const r = await change(bridged, { action: "change_track", track: 10, tidy_m: 20 });
    const t = r.doc.tracks[0]!;
    expect(t.points).toHaveLength(2);
    expect(r.tidied).toMatchObject({ track: 10, dropped: 27 });
    // The bridge stays where it was on the ground (within 2 m), though the track is shorter.
    expect(Math.abs(at(r.doc, t.structures![0]!.from_m) - at(bridged, 2400))).toBeLessThan(2);
    expect(t.structures![0]!.from_m).toBeLessThan(2400);
    await expect(change(oneTrack(), { action: "change_track", track: 10, via, tidy_m: 80 })).rejects.toThrow(
      /tidy_m must be more than 0 and at most 50/,
    );
  });

  it("change_track changes a track's properties and refuses an unknown track", async () => {
    const r = await change(line2.doc, {
      action: "change_track",
      track: line2.track,
      name: "Main Line",
      tracks: 1,
      note: "single for now",
    });
    expect(r.made).toBe(line2.track);
    expect(r.doc.tracks.find((t) => t.id === line2.track)).toMatchObject({
      name: "Main Line",
      tracks: 1,
      note: "single for now",
    });
    await expect(change(line2.doc, { action: "change_track", track: 999, name: "x" })).rejects.toThrow(
      /no track 999; its tracks are: .*Main/,
    );
  });

  it("remove takes a track away, and says what an unknown id is not", async () => {
    const r = await change(line2.doc, { action: "remove", id: line2.track });
    expect(r.made).toBeNull();
    expect(r.doc.tracks).toEqual([]);
    expect(r.doc.stations).toHaveLength(2);
    await expect(change(line2.doc, { action: "remove", id: 999 })).rejects.toThrow(
      /no station, track, switch, signal or changeover point 999/,
    );
  });

  it("join_ends makes two tracks whose ends meet one track", async () => {
    const base = oneTrack();
    const t = base.tracks[0]!;
    const doc: Network = {
      ...base,
      tracks: [
        { ...t, end: { type: "free", x: 1500, y: 0 } },
        { ...t, id: 11, start: { type: "free", x: 1500, y: 0 }, end: { type: "free", x: 3000, y: 0 } },
      ],
    };
    const r = await change(doc, { action: "join_ends" });
    expect(r.joined).toEqual({ joined: 1, switches: 0 });
    expect(r.doc.tracks).toHaveLength(1);
    // A join of two tracks into one makes no new track.
    expect(r.made).toBeNull();
    await expect(change(doc, { action: "join_ends", tracks: [999] })).rejects.toThrow(/no track 999/);
  });

  it("join_ends checked without saving (a dry run) gives what it joins and the checks before and after", async () => {
    const base = oneTrack();
    const t = base.tracks[0]!;
    const doc: Network = {
      ...base,
      tracks: [
        { ...t, end: { type: "free", x: 1500, y: 0 } },
        { ...t, id: 11, start: { type: "free", x: 1500, y: 0 }, end: { type: "free", x: 3000, y: 0 } },
      ],
    };
    const plain = await change(doc, { action: "join_ends" });
    const checked = await railwayChange(doc, null, { action: "join_ends" }, heights, undefined, undefined, {
      check: true,
    });
    expect(checked.joined).toEqual({ joined: 1, switches: 0 });
    expect(checked.doc).toEqual(plain.doc);
    expect(checked.check).toMatchObject({
      errors_after: plain.summary.errors,
      warnings_after: plain.summary.warnings,
    });
  });

  it("take_over says where to get the existing railways from when the project has none", async () => {
    await expect(
      railwayChange(null, null, { action: "take_over" }, heights, async () => null),
    ).rejects.toThrow(/no OpenStreetMap import/);
    await expect(change(line2.doc, { action: "take_over" })).rejects.toThrow(/no OpenStreetMap import/);
  });

  it("take_over takes an existing line over, and names the keys no longer on offer", async () => {
    const pts: [number, number][] = [
      [0, 0],
      [800, 0],
    ];
    const nodes = pts.map((p, i) => {
      const [lon, lat] = deg(p[0], p[1]);
      return `<node id="${100 + i}" lat="${lat}" lon="${lon}"/>`;
    });
    const xml = `<osm version="0.6">${nodes.join("")}<way id="3"><nd ref="100"/><nd ref="101"/><tag k="railway" v="tram"/></way></osm>`;
    const area = [[deg(-2000, -2000), deg(3000, -2000), deg(3000, 2000), deg(-2000, 2000)]];
    const railArea = async () => ({ xml, importId: "imp-1", area });
    const r = await railwayChange(null, null, { action: "take_over", mode: "light_rail" }, heights, railArea);
    expect(r.doc.mode).toBe("light_rail");
    expect(r.doc.tracks).toHaveLength(1);
    expect(r.made).toBe(r.doc.tracks[0]!.id);
    expect(r.made_ids).toBeUndefined();
    expect(r.doc.tracks[0]).toMatchObject({ osm_ways: [3], osm_source: { osm_import: "imp-1" } });
    await expect(railwayChange(r.doc, null, { action: "take_over" }, heights, railArea)).rejects.toThrow(
      /no existing railway of the project area is left/,
    );
    await expect(
      railwayChange(null, null, { action: "take_over", lines: [123456] }, heights, railArea),
    ).rejects.toThrow(/no line on offer has the key 123456/);
  });

  it("take_over pins the switches drawn before where a build of the railway before it puts them", async () => {
    // The switches without their pins, as a railway saved without pins has them.
    const drawn = (await withLine()).doc;
    const unpinned: Network = { ...drawn, switches: drawn.switches.map((w) => ({ ...w, pin: undefined })) };
    const e = await loadRailEngine();
    let expected: Network;
    try {
      expected = pinSwitches(unpinned, e.build(unpinned, null));
    } finally {
      e.dispose();
    }
    // A line well clear of the drawn one, so the take-over leaves its tracks as they were.
    const pts: [number, number][] = [
      [0, 3000],
      [1500, 3000],
    ];
    const nodes = pts.map((p, i) => {
      const [lon, lat] = deg(p[0], p[1]);
      return `<node id="${200 + i}" lat="${lat}" lon="${lon}"/>`;
    });
    const xml = `<osm version="0.6">${nodes.join("")}<way id="7"><nd ref="200"/><nd ref="201"/><tag k="railway" v="rail"/></way></osm>`;
    const area = [[deg(-2000, -2000), deg(4000, -2000), deg(4000, 5000), deg(-2000, 5000)]];
    const r = await railwayChange(unpinned, null, { action: "take_over" }, heights, async () => ({
      xml,
      importId: "imp-2",
      area,
    }));
    expect(r.doc.tracks).toHaveLength(unpinned.tracks.length + 1);
    const before = new Set(unpinned.switches.map((w) => w.id));
    expect(r.doc.switches.filter((w) => before.has(w.id))).toEqual(expected.switches);
    expect(expected.switches.every((w) => w.pin)).toBe(true);
  });

  it("take_over pins the switches drawn before also when a line taken over joins a track drawn before", async () => {
    // Two OSM ways of one double-track line meeting at node 401; the first is taken over, then a crossover is
    // drawn on it and its pin left out, then the second is taken over and joins it.
    const pts: [number, number][] = [
      [0, 0],
      [2000, 0],
      [3500, 0],
    ];
    const nodes = pts.map((p, i) => {
      const [lon, lat] = deg(p[0], p[1]);
      return `<node id="${400 + i}" lat="${lat}" lon="${lon}"/>`;
    });
    const tags = '<tag k="railway" v="rail"/><tag k="tracks" v="2"/>';
    const way = (id: number, a: number, b: number) =>
      `<way id="${id}"><nd ref="${a}"/><nd ref="${b}"/>${tags}</way>`;
    // Each way read on its own, as two imports of neighbouring areas give them.
    const osm = (w: string) => `<osm version="0.6">${nodes.join("")}${w}</osm>`;
    const area = [[deg(-2000, -2000), deg(6000, -2000), deg(6000, 2000), deg(-2000, 2000)]];
    const railArea = (w: string) => async () => ({ xml: osm(w), importId: "imp-3", area });
    const e = await loadRailEngine();
    try {
      const a = await railwayChange(
        null,
        null,
        { action: "take_over" },
        heights,
        railArea(way(21, 400, 401)),
      );
      const withSwitch = (
        await change(a.doc, { action: "add_switch", kind: "crossover", near: deg(1000, 0) })
      ).doc;
      const first: Network = {
        ...withSwitch,
        switches: withSwitch.switches.map((w) => ({ ...w, pin: undefined })),
      };
      const expected = pinSwitches(first, e.build(first, null));
      const r = await railwayChange(
        first,
        null,
        { action: "take_over" },
        heights,
        railArea(way(22, 401, 402)),
      );
      // The second way became part of the first one's track.
      expect(r.joined?.joined).toBe(1);
      expect(r.doc.tracks).toHaveLength(1);
      const before = new Set(first.switches.map((w) => w.id));
      expect(first.switches.length).toBeGreaterThan(0);
      const after = r.doc.switches.filter((w) => before.has(w.id));
      expect(after.map((w) => [w.id, w.track, w.pin])).toEqual(
        expected.switches.map((w) => [w.id, w.track, w.pin]),
      );
    } finally {
      e.dispose();
    }
  });

  it("set_yard makes a yard of storage tracks, and remove_yard takes it away", async () => {
    await expect(change(line2.doc, { action: "set_yard", tracks: [line2.track] })).rejects.toThrow(
      /is a running track/,
    );
    const storage = await change(line2.doc, { action: "change_track", track: line2.track, use: "storage" });
    await expect(change(storage.doc, { action: "set_yard" })).rejects.toThrow(/needs its storage tracks/);
    await expect(change(storage.doc, { action: "set_yard", yard: 77 })).rejects.toThrow(/no yard 77/);
    const r = await change(storage.doc, {
      action: "set_yard",
      name: "Depot sidings",
      tracks: [line2.track],
      charging: true,
    });
    expect(typeof r.made).toBe("number");
    expect(r.doc.yards).toEqual([
      { id: r.made, name: "Depot sidings", tracks: [line2.track], charging: true, cleaning: false },
    ]);
    const renamed = await change(r.doc, { action: "set_yard", yard: r.made as number, cleaning: true });
    expect(renamed.doc.yards).toEqual([
      { id: r.made, name: "Depot sidings", tracks: [line2.track], charging: true, cleaning: true },
    ]);
    const gone = await change(r.doc, { action: "remove_yard", yard: r.made as number });
    expect(gone.made).toBeNull();
    expect(gone.doc.yards).toBeUndefined();
    await expect(change(r.doc, { action: "remove_yard", yard: 77 })).rejects.toThrow(/no yard 77/);
  });
});

describe("findings", () => {
  /** A metro track with two corner points too close together for the minimum radius. */
  const tight = (): Network => ({
    origin: ORIGIN,
    mode: "metro",
    stations: [],
    tracks: [
      {
        ...newTrack(
          emptyNetwork("metro", ORIGIN),
          { type: "free", x: 0, y: 0 },
          {
            tracks: 1,
            level: "street",
            power: "none",
            use: "running",
          },
        ),
        id: 1,
        end: { type: "free", x: 0, y: 120 },
        points: [
          { x: 100, y: 0 },
          { x: 120, y: 100 },
        ],
      },
    ],
    switches: [],
  });

  it("accept_finding accepts one finding with its reason, and withdraw_finding takes it back", async () => {
    const before = (await railwayCheck(tight(), null, heights, Infinity))!;
    const curve = before.findings.find((f) => f.accept?.kind === "curve")!;
    expect(curve).toBeDefined();
    await expect(
      change(tight(), { action: "accept_finding", finding: curve.accept!, reason: "  " }),
    ).rejects.toThrow(/say why/);
    const r = await change(tight(), {
      action: "accept_finding",
      finding: curve.accept!,
      reason: " slow here ",
    });
    expect(r.made).toBeNull();
    expect(r.doc.accepted).toHaveLength(1);
    expect(r.doc.accepted![0]).toMatchObject({ kind: "curve", track: 1, reason: "slow here" });
    const back = await change(r.doc, { action: "withdraw_finding", finding: curve.accept! });
    expect(back.doc.accepted ?? []).toEqual([]);
  });

  it("accept_findings refuses an empty list, an unknown track and an empty reason", async () => {
    await expect(change(tight(), { action: "accept_findings", findings: [] })).rejects.toThrow(
      /at least one finding/,
    );
    await expect(
      change(tight(), {
        action: "accept_findings",
        findings: [{ kind: "curve", track: 9, x: 0, y: 0, reason: "r" }],
      }),
    ).rejects.toThrow(/no track 9; nothing was accepted/);
    await expect(
      change(tight(), {
        action: "accept_findings",
        findings: [
          { kind: "curve", track: 9, x: 0, y: 0, reason: "r" },
          { kind: "switch", track: 1, x: 0, y: 0, reason: "r" },
        ],
      }),
    ).rejects.toThrow(/no track 9 or switch 1; nothing was accepted/);
    await expect(
      change(tight(), {
        action: "accept_findings",
        findings: [{ kind: "curve", track: 1, x: 100, y: 0, reason: " " }],
      }),
    ).rejects.toThrow(/a reason is empty/);
  });
});

describe("switches and signals", () => {
  it("add_switch puts a turnout on a track, and refuses a point off the tracks", async () => {
    const r = await change(oneTrack(), {
      action: "add_switch",
      kind: "turnout",
      near: deg(1500, 0),
      note: "west",
    });
    expect(r.doc.switches).toHaveLength(1);
    expect(r.made).toBe(r.doc.switches[0]!.id);
    expect(r.doc.switches[0]).toMatchObject({ kind: "turnout", track: 10, note: "west" });
    await expect(
      change(oneTrack(), { action: "add_switch", kind: "turnout", near: deg(1500, 500) }),
    ).rejects.toThrow(/no track within 30 m/);
    await expect(
      change(oneTrack(), { action: "add_switch", kind: "turnout", near: deg(1500, 0), element: "nope" }),
    ).rejects.toThrow(/no turnout "nope"/);
  });

  it("add_switch makes a double junction on single track a turnout", async () => {
    const single: Network = { ...oneTrack(), tracks: [{ ...oneTrack().tracks[0]!, tracks: 1 }] };
    const r = await change(single, { action: "add_switch", kind: "double_junction", near: deg(1500, 0) });
    expect(r.doc.switches[0]).toMatchObject({ kind: "turnout", track: 10 });
  });

  it("add_switch puts a crossover on straight double track", async () => {
    const r = await change(oneTrack(), { action: "add_switch", kind: "crossover", near: deg(1500, 0) });
    expect(r.doc.switches).toHaveLength(1);
    expect(r.doc.switches[0]).toMatchObject({ kind: "crossover", track: 10, side: 1 });
  });

  it("add_crossovers needs a point on each of two tracks", async () => {
    await expect(change(oneTrack(), { action: "add_crossovers", near: [deg(1500, 0)] })).rejects.toThrow(
      /at least two tracks/,
    );
  });

  it("change_switch changes a switch, and refuses an unknown one", async () => {
    const added = await change(oneTrack(), { action: "add_switch", kind: "turnout", near: deg(1500, 0) });
    const id = added.made as number;
    const r = await change(added.doc, {
      action: "change_switch",
      switch: id,
      side: -1,
      along_m: 1400,
      note: "moved",
    });
    expect(r.made).toBe(id);
    expect(r.doc.switches[0]).toMatchObject({ id, side: -1, note: "moved" });
    await expect(change(added.doc, { action: "change_switch", switch: 999 })).rejects.toThrow(
      /no switch 999/,
    );
  });

  it("add_signal, change_signal and reset_signals", async () => {
    await expect(change(oneTrack(), { action: "add_signal", near: deg(1500, 500) })).rejects.toThrow(
      /no track within 30 m/,
    );
    const r = await change(oneTrack(), {
      action: "add_signal",
      near: deg(1500, 0),
      kind: "main",
      facing: -1,
      name: "S1",
    });
    expect(typeof r.made).toBe("number");
    const s = r.doc.signals?.find((x) => x.id === r.made);
    expect(s).toMatchObject({ kind: "main", facing: -1, name: "S1" });
    const c = await change(r.doc, {
      action: "change_signal",
      signal: r.made as number,
      name: "S2",
      speed_kmh: 60,
    });
    expect(c.made).toBe(r.made);
    expect(c.doc.signals?.find((x) => x.id === r.made)).toMatchObject({ name: "S2", speed_kmh: 60 });
    await expect(change(r.doc, { action: "change_signal", signal: 999, name: "x" })).rejects.toThrow(
      /no signal 999/,
    );
    await expect(
      change(r.doc, { action: "change_signal", signal: r.made as number, near: deg(1500, 500) }),
    ).rejects.toThrow(/no track within 30 m/);
    const reset = await change(c.doc, { action: "reset_signals" });
    expect(reset.made).toBeNull();
    expect(reset.doc.signals ?? []).toEqual([]);
  });

  it("set_slip puts a slip on a diamond crossing and takes it off, and refuses an unknown one", async () => {
    const e = await loadRailEngine();
    let diamond: string;
    let element: string;
    try {
      const view = e.build(crossing(), null);
      diamond = view.crossings.find((x) => x.kind === "diamond")!.id;
      element = view.slip_elements[0]!.id;
    } finally {
      e.dispose();
    }
    const r = await change(crossing(), { action: "set_slip", crossing: diamond, element, side: 1 });
    expect(r.made).toBeNull();
    expect(r.doc.slips).toEqual([{ crossing: diamond, element, side: 1 }]);
    const off = await change(r.doc, { action: "set_slip", crossing: diamond, element: null });
    expect(off.doc.slips).toEqual([]);
    await expect(change(crossing(), { action: "set_slip", crossing: "nope", element })).rejects.toThrow(
      /no diamond crossing "nope"/,
    );
    await expect(
      change(crossing(), { action: "set_slip", crossing: diamond, element: "nope" }),
    ).rejects.toThrow(/no slip "nope"/);
  });

  it("add_changeover and change_changeover", async () => {
    const r = await change(oneTrack(), {
      action: "add_changeover",
      near: deg(1500, 0),
      name: "Border",
      modes: ["regional_rail", "tram"],
    });
    expect(typeof r.made).toBe("number");
    expect(r.doc.changeovers).toHaveLength(1);
    expect(r.doc.changeovers![0]).toMatchObject({
      id: r.made,
      name: "Border",
      modes: ["regional_rail", "tram"],
    });
    const c = await change(r.doc, {
      action: "change_changeover",
      changeover: r.made as number,
      near: deg(1000, 0),
      name: "Border West",
    });
    expect(c.made).toBe(r.made);
    expect(c.doc.changeovers![0]).toMatchObject({ name: "Border West" });
    expect(Math.abs(c.doc.changeovers![0]!.x - 1000)).toBeLessThan(5);
    await expect(change(r.doc, { action: "change_changeover", changeover: 999 })).rejects.toThrow(
      /no system changeover point 999/,
    );
  });
});

describe("service lines", () => {
  it("add_line makes a line between the stations", async () => {
    const r = await withLine();
    expect(r.doc.lines).toHaveLength(1);
    const l = r.doc.lines![0]!;
    expect(r.made).toBe(l.id);
    expect(l).toMatchObject({ name: "R1", stations: [line2.a, line2.b], color: "#1d4ed8" });
    expect(r.summary.lines).toBe(1);
    expect(errors(r)).toEqual([]);
  });

  it("add_line refuses a line it cannot run", async () => {
    await expect(change(line2.doc, { action: "add_line", stations: [line2.a] })).rejects.toThrow(
      /at least two stations/,
    );
    await expect(change(line2.doc, { action: "add_line", stations: [line2.a, 999] })).rejects.toThrow(
      /no station 999/,
    );
    await expect(
      change(line2.doc, { action: "add_line", stations: [line2.a, line2.b], vehicle: "nope" }),
    ).rejects.toThrow(/no train "nope"/);
    await expect(
      change(line2.doc, { action: "add_line", stations: [line2.a, line2.b], color: "blue" }),
    ).rejects.toThrow(/#rrggbb/);
  });

  it("change_line finds a line by id or by name, and empties its lists", async () => {
    const r = await withLine();
    const id = r.made as string;
    const byName = await change(r.doc, {
      action: "change_line",
      line: "r1",
      peak_headway_min: 7.5,
      bands: [],
    });
    expect(byName.made).toBe(id);
    const l = byName.doc.lines!.find((x) => x.id === id)!;
    expect(l.peak_headway_min).toBe(7.5);
    expect(l.bands).toBeUndefined();
    await expect(
      change(r.doc, {
        action: "change_line",
        line: id,
        short_turns: [{ at: line2.a, trips: { every: 2 } }],
      }),
    ).rejects.toThrow(/a short turn's station must be one of the line's stations/);
    await expect(change(r.doc, { action: "change_line", line: "nope", name: "x" })).rejects.toThrow(
      /no service line "nope"; its lines are: R1/,
    );
  });

  it("remove_line takes a line away", async () => {
    const r = await withLine();
    const gone = await change(r.doc, { action: "remove_line", line: r.made as string });
    expect(gone.made).toBeNull();
    expect(gone.doc.lines ?? []).toEqual([]);
    expect(gone.summary.lines).toBe(0);
    await expect(change(r.doc, { action: "remove_line", line: "nope" })).rejects.toThrow(
      /no service line "nope"/,
    );
  });
});

describe("railwayCheck", () => {
  it("gives nothing for an empty railway, and the summary, findings and catalogue of a drawn one", async () => {
    expect(await railwayCheck(null, null, heights)).toBeNull();
    expect(await railwayCheck(emptyNetwork("metro", ORIGIN), null, heights)).toBeNull();
    const r = (await withLine()).doc;
    const c = (await railwayCheck(r, null, heights))!;
    expect(c.summary).toMatchObject({ stations: 2, tracks: 1, lines: 1 });
    expect(c.summary.track_km).toBeGreaterThan(0);
    expect(c.line_problems).toEqual([]);
    expect(c.terrain).toBeNull();
    expect(c.streets).toBeNull();
    expect(c.catalogue).toBeDefined();
  });

  it("gives the same findings as the change that made the railway", async () => {
    const r = await withLine();
    const c = (await railwayCheck(r.doc, null, heights))!;
    expect(c.summary).toEqual(r.summary);
    expect(c.findings).toEqual(r.findings);
  });
});

describe("railwayPublishing", () => {
  it("refuses a railway with no lines", async () => {
    await expect(railwayPublishing(line2.doc, null, heights)).rejects.toThrow(
      /no tracks or no service lines/,
    );
    await expect(railwayPublishing(null, null, heights)).rejects.toThrow(/no tracks or no service lines/);
  });

  it("publishes the line's weekday timetable", async () => {
    const r = await withLine();
    const p = await railwayPublishing(r.doc, null, heights);
    expect(p.error).toBeNull();
    expect(p.timetable).not.toBeNull();
    expect(p.days).toContain("weekday");
    expect(p.lines).toHaveLength(1);
    expect(p.lines[0]).toMatchObject({ line: "R1" });
    expect(p.lines[0]!.trips).toBeGreaterThan(0);
  });
});
