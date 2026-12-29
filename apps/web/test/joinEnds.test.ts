import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import * as wasm from "../src/wasm/rail-design/rail_design_wasm.js";
import { loadRailEngine } from "../src/features/railways/engine";
import { joinEnds } from "../src/features/railways/joinEnds";
import type { Network, RailEngine, Track } from "../src/features/railways/types";
import { railwayChange, railwayExisting } from "../src/server/railEdit";

beforeAll(async () => {
  const file = resolve(__dirname, "../src/wasm/rail-design/rail_design_wasm_bg.wasm");
  await wasm.default({ module_or_path: readFileSync(file) });
});

const ORIGIN: [number, number] = [7, 50.9];
const deg = (x: number, y: number): [number, number] => [
  ORIGIN[0] + x / (111_320 * Math.cos((ORIGIN[1] * Math.PI) / 180)),
  ORIGIN[1] + y / 110_574,
];

/** A single street-level track between two free points (local metres), through corner points. */
function track(
  id: number,
  from: [number, number],
  to: [number, number],
  via: [number, number][] = [],
): Track {
  return {
    id,
    name: "",
    start: { type: "free", x: from[0], y: from[1] },
    end: { type: "free", x: to[0], y: to[1] },
    points: via.map(([x, y]) => ({ x, y })),
    tracks: 1,
    level: "street",
    power: "auto",
    use: "running",
    bed: "auto",
    lead_start_m: 30,
    lead_end_m: 30,
  };
}

const net = (tracks: Track[]): Network => ({
  origin: ORIGIN,
  mode: "regional_rail",
  stations: [],
  tracks,
  switches: [],
});

const errors = (e: RailEngine, doc: Network) =>
  e
    .build(doc, null)
    .issues.filter((i) => i.severity === "error")
    .map((i) => [i.ref_id, i.text]);

describe("joining track ends that meet", () => {
  let e: RailEngine;
  beforeAll(async () => {
    e = await loadRailEngine();
  });

  it("makes two ends on one spot one track", async () => {
    const doc = net([track(1, [0, 0], [1000, 0]), track(2, [2000, 0], [1000, 0])]);
    const r = await joinEnds(doc, e, [1]);
    expect(r.made).toEqual({ joined: 1, switches: 0 });
    expect(r.doc.tracks).toHaveLength(1);
    expect(r.ids).toEqual([r.doc.tracks[0]!.id]);
    const t = r.doc.tracks[0]!;
    expect([t.start, t.end].map((a) => (a?.type === "free" ? a.x : null)).sort()).toEqual([0, 2000]);
  });

  it("leaves the third end where three meet by a turnout off the straightest two", async () => {
    const doc = net([
      track(1, [0, 0], [1000, 0]),
      track(2, [1000, 0], [2000, 0]),
      // The branch leaves eastwards at 1 in 9, to the north.
      track(3, [1000, 0], [4600, 400]),
    ]);
    const r = await joinEnds(doc, e);
    expect(r.made).toEqual({ joined: 1, switches: 1 });
    expect(r.doc.tracks).toHaveLength(2);
    const w = r.doc.switches[0]!;
    const main = r.doc.tracks.find((t) => t.id === w.track)!;
    const branch = r.doc.tracks.find((t) => t.id !== w.track)!;
    expect(branch.id).toBe(3);
    expect(branch.start).toEqual({ type: "switch", switch: w.id, leg: 0 });
    expect(w).toMatchObject({ kind: "turnout", side: 1, direction: 1 });
    expect(w.s).toBeCloseTo(1000, -1);
    expect(main.end).toMatchObject({ type: "free", x: 2000, y: 0 });
    expect(errors(e, r.doc)).toEqual([]);
  });

  it("leaves a track by a turnout where a free end lies on it", async () => {
    const doc = net([track(1, [0, 0], [3000, 0]), track(2, [4800, -400], [1200, 0])]);
    const r = await joinEnds(doc, e, [2]);
    expect(r.made).toEqual({ joined: 0, switches: 1 });
    const w = r.doc.switches[0]!;
    expect(w).toMatchObject({ track: 1, kind: "turnout", side: -1, direction: 1 });
    expect(w.s).toBeCloseTo(1200, -1);
    expect(r.doc.tracks.find((t) => t.id === 2)!.end).toEqual({ type: "switch", switch: w.id, leg: 0 });
    expect(errors(e, r.doc)).toEqual([]);
  });

  it("keeps tracks of different kinds two tracks, and puts the turnout at the end of one of them", async () => {
    const doc = net([
      track(1, [0, 0], [1000, 0]),
      { ...track(2, [1000, 0], [2000, 0]), power: "overhead" },
      track(3, [1000, 0], [4600, 400]),
    ]);
    const r = await joinEnds(doc, e);
    expect(r.made).toEqual({ joined: 0, switches: 1 });
    expect(r.doc.tracks).toHaveLength(3);
    // The branch runs on the way of track 2, so it leaves track 2 at its start.
    expect(r.doc.switches[0]).toMatchObject({ track: 2, s: 0, direction: 1, side: 1 });
    expect(r.doc.tracks.find((t) => t.id === 3)!.start).toMatchObject({ type: "switch" });
  });

  it("joins a row of tracks drawn either way round, the ends of the tracks asked for", async () => {
    const doc = net([
      track(1, [0, 0], [1000, 0]),
      track(2, [2000, 0], [1000, 0]),
      track(3, [2000, 0], [3000, 0]),
      track(4, [4000, 0], [3000, 0]),
    ]);
    // Track 2's two ends: tracks 1, 2 and 3 become one; 4 meets only 3.
    const r = await joinEnds(doc, e, [2]);
    expect(r.made).toEqual({ joined: 2, switches: 0 });
    expect(r.doc.tracks).toHaveLength(2);
    expect(r.ids).toHaveLength(1);
    const all = await joinEnds(r.doc, e);
    expect(all.made).toEqual({ joined: 1, switches: 0 });
    expect(all.doc.tracks).toHaveLength(1);
  });

  it("shortens switches made in the same change to fit a branch turnout, not the drawing's own (SYR-B9)", async () => {
    const base = net([track(1, [0, 0], [3000, 0]), track(2, [4800, -400], [1200, 0])]);
    const view = e.build(base, null);
    const longest = [...(view.modes[base.mode]?.turnouts ?? view.turnouts)]
      .filter((o) => (o.total_length_m ?? 0) > 0)
      .sort((a, b) => b.total_length_m! - a.total_length_m!)[0]!;
    // A long turnout 10 m before where the branch will leave track 1.
    const doc: Network = {
      ...base,
      switches: [
        {
          id: 10,
          kind: "turnout",
          track: 1,
          s: 1190,
          element: longest.id,
          side: 1,
          direction: 1,
          flip: false,
        },
      ],
    };
    const element = async (fresh: number[]) => {
      const r = await joinEnds(doc, e, [2], null, fresh);
      expect(r.made).toEqual({ joined: 0, switches: 1 });
      return r.doc.switches.find((w) => w.id === 10)!.element;
    };
    // Drawn by the planner: kept. Made by the same take-over (its OSM switches): shortened.
    expect(await element([])).toBe(longest.id);
    expect(await element([10])).not.toBe(longest.id);
  });

  it("changes nothing where no end meets another track", async () => {
    const doc = net([track(1, [0, 0], [1000, 0]), track(2, [0, 500], [1000, 500])]);
    const r = await joinEnds(doc, e);
    expect(r.made).toEqual({ joined: 0, switches: 0 });
    expect(r.doc.tracks).toEqual(doc.tracks);
  });
});

describe("taking over lines that meet at an OSM junction", () => {
  // Way 10 runs 3 km east; way 11 leaves it at its node 1020, 1 km along, eastwards at 1 in 9 to the north.
  const straight: [number, number][] = [];
  for (let x = 0; x <= 3000; x += 50) straight.push([x, 0]);
  const nodes: string[] = [];
  const nd = (id: number, x: number, y: number) => {
    const [lon, lat] = deg(x, y);
    nodes.push(`<node id="${id}" lat="${lat}" lon="${lon}"/>`);
    return `<nd ref="${id}"/>`;
  };
  const main = straight.map(([x, y], i) => nd(1000 + i, x, y)).join("");
  const branch = ['<nd ref="1020"/>', nd(2001, 1900, 100), nd(2002, 2800, 200), nd(2003, 4600, 400)].join("");
  const xml =
    `<osm version="0.6">${nodes.join("")}` +
    `<way id="10">${main}<tag k="railway" v="rail"/><tag k="name" v="Long Line"/></way>` +
    `<way id="11">${branch}<tag k="railway" v="rail"/><tag k="name" v="Branch"/></way></osm>`;
  const area = [[deg(-1000, -1000), deg(4000, -1000), deg(4000, 2000), deg(-1000, 2000)]];
  const railArea = async () => ({ xml, importId: "imp-1", area });
  const heights = async (pts: [number, number][]) => pts.map(() => 100);

  it("makes the main line one track and the branch leave it by a turnout", async () => {
    const r = await railwayChange(null, null, { action: "take_over" }, heights, railArea);
    expect(r.joined).toEqual({ joined: 1, switches: 1 });
    expect(r.doc.tracks).toHaveLength(2);
    const w = r.doc.switches[0]!;
    const long = r.doc.tracks.find((t) => t.id === w.track)!;
    expect(long.osm_ways).toEqual([10]);
    // Its OSM nodes run through the junction once.
    expect(long.osm_source!.nodes).toHaveLength(61);
    expect(new Set(long.osm_source!.nodes).size).toBe(61);
    expect(w.s).toBeCloseTo(1000, -1);
    const br = r.doc.tracks.find((t) => t.id !== w.track)!;
    expect(br.osm_ways).toEqual([11]);
    expect([br.start, br.end]).toContainEqual({ type: "switch", switch: w.id, leg: 0 });
    expect(r.findings.filter((f) => f.severity === "error")).toEqual([]);
    // Nothing is offered again.
    expect((await railwayExisting(r.doc, {}, railArea))!.lines).toEqual([]);
  });

  it("joins a line taken over later to the track it ends on, and joins on request", async () => {
    const listed = (await railwayExisting(null, {}, railArea))!;
    const long = listed.lines.filter((l) => l.name === "Long Line").map((l) => l.key);
    const first = await railwayChange(null, null, { action: "take_over", lines: long }, heights, railArea);
    expect(first.joined).toEqual({ joined: 1, switches: 0 });
    const rest = (await railwayExisting(first.doc, {}, railArea))!.lines.map((l) => l.key);
    const second = await railwayChange(
      first.doc,
      null,
      { action: "take_over", lines: rest },
      heights,
      railArea,
    );
    expect(second.joined).toEqual({ joined: 0, switches: 1 });
    // The join action on its own finds nothing more to join.
    const again = await railwayChange(second.doc, null, { action: "join_ends" }, heights, railArea);
    expect(again.joined).toEqual({ joined: 0, switches: 0 });
    expect(again.doc.tracks).toEqual(second.doc.tracks);
    await expect(
      railwayChange(second.doc, null, { action: "join_ends", tracks: [999] }, heights, railArea),
    ).rejects.toThrow(/no track 999/);
  });

  it("keeps the turnouts of switches elsewhere when another line is taken over (SYR-B9)", async () => {
    const listed = (await railwayExisting(null, {}, railArea))!;
    const long = listed.lines.filter((l) => l.name === "Long Line").map((l) => l.key);
    const first = await railwayChange(null, null, { action: "take_over", lines: long }, heights, railArea);
    const main = first.doc.tracks[0]!;
    // The planner's two long turnouts near the line's west end, closer together than they are long: far from
    // where the branch will join.
    const e = await loadRailEngine();
    const view = e.build(first.doc, null);
    const longest = [...(view.modes[first.doc.mode]?.turnouts ?? view.turnouts)]
      .filter((o) => (o.total_length_m ?? 0) > 0)
      .sort((a, b) => b.total_length_m! - a.total_length_m!)[0]!;
    const sw = (id: number, s: number, side: 1 | -1) => ({
      id,
      kind: "turnout" as const,
      track: main.id,
      s,
      element: longest.id,
      side,
      direction: 1 as const,
      flip: false,
      note: "upgraded",
    });
    const drawn = { ...first.doc, switches: [sw(900, 200, 1), sw(901, 220, -1)] };
    const rest = (await railwayExisting(drawn, {}, railArea))!.lines.map((l) => l.key);
    const second = await railwayChange(drawn, null, { action: "take_over", lines: rest }, heights, railArea);
    expect(second.joined).toEqual({ joined: 0, switches: 1 });
    for (const id of [900, 901])
      expect(second.doc.switches.find((w) => w.id === id)).toMatchObject({
        element: longest.id,
        note: "upgraded",
      });
  });
});
