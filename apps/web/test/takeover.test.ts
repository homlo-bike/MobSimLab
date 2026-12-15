import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import * as wasm from "../src/wasm/rail-design/rail_design_wasm.js";
import { loadRailEngine } from "../src/features/railways/engine";
import {
  importRefreshed,
  markChecked,
  powerOf,
  summary,
  takenTracks,
  takeOver,
  takeOverWithPlan,
  takenWays,
} from "../src/features/railways/takeover";
import type { Network, RailEngine } from "../src/features/railways/types";
import { railwayChange, railwayExisting } from "../src/server/railEdit";

beforeAll(async () => {
  const file = resolve(__dirname, "../src/wasm/rail-design/rail_design_wasm_bg.wasm");
  await wasm.default({ module_or_path: readFileSync(file) });
});

const ORIGIN: [number, number] = [7, 50.9];
/** Local metres to degrees near the origin (close enough over a few kilometres). */
const deg = (x: number, y: number): [number, number] => [
  ORIGIN[0] + x / (111_320 * Math.cos((ORIGIN[1] * Math.PI) / 180)),
  ORIGIN[1] + y / 110_574,
];

/** OSM XML of ways given as [id, first node id, tags, points in local metres]. */
function osm(ways: [number, number, Record<string, string>, [number, number][]][]): string {
  const nodes: string[] = [];
  const ws: string[] = [];
  for (const [id, first, tags, pts] of ways) {
    const refs = pts.map((p, i) => {
      const [lon, lat] = deg(p[0], p[1]);
      nodes.push(`<node id="${first + i}" lat="${lat}" lon="${lon}"/>`);
      return `<nd ref="${first + i}"/>`;
    });
    const t = Object.entries(tags).map(([k, v]) => `<tag k="${k}" v="${v}"/>`);
    ws.push(`<way id="${id}">${refs.join("")}${t.join("")}</way>`);
  }
  return `<osm version="0.6">${nodes.join("")}${ws.join("")}</osm>`;
}

/** A straight 1 km, a curve of 800 m radius through 30°, and a straight, offset sideways by `o` m. */
function bend(o: number): [number, number][] {
  const pts: [number, number][] = [];
  for (let x = -1000; x <= 0; x += 50) pts.push([x, -o]);
  const a = (30 * Math.PI) / 180;
  const r = 800 + o;
  for (let k = 1; k <= 20; k++) {
    const t = (a * k) / 20;
    pts.push([r * Math.sin(t), 800 - r * Math.cos(t)]);
  }
  const [ex, ey] = pts[pts.length - 1]!;
  for (let d = 50; d <= 1000; d += 50) pts.push([ex + d * Math.cos(a), ey + d * Math.sin(a)]);
  return pts;
}

const empty = (): Network => ({
  origin: ORIGIN,
  mode: "regional_rail",
  stations: [],
  tracks: [],
  switches: [],
});

describe("taking existing railways over", () => {
  let e: RailEngine;
  beforeAll(async () => {
    e = await loadRailEngine();
    const main = { railway: "rail", usage: "main", name: "Rhine Line", electrified: "contact_line" };
    e.addRailTile(
      osm([
        [1, 100, main, bend(0)],
        [2, 300, main, bend(4.5).reverse()],
        [
          3,
          500,
          { railway: "tram" },
          [
            [0, 3000],
            [800, 3000],
          ],
        ],
        [
          4,
          600,
          { railway: "disused", "disused:railway": "rail" },
          [
            [0, -3000],
            [900, -3000],
          ],
        ],
      ]),
    );
  });

  it("finds the lines, pairs the double track and fits its curve", () => {
    const lines = e.takeoverLines!(ORIGIN, [], {});
    expect(lines.map((l) => [l.ways, l.kind, l.status, l.tracks])).toEqual([
      [[1, 2], "rail", "active", 2],
      [[3], "tram", "active", 1],
      [[4], "rail", "disused", 1],
    ]);
    const main = lines[0]!;
    expect(main.mode).toBe("long_distance_rail");
    expect(main.corners).toHaveLength(1);
    expect(main.corners[0]!.radius_m).toBeGreaterThan(740);
    expect(main.corners[0]!.radius_m).toBeLessThan(870);
    expect(main.max_offset_m).toBeLessThan(3);
    expect(main.guessed).toEqual(["gauge", "speed"]);
    expect(lines[1]!.mode).toBe("tram");
    // The filter and the area choose.
    expect(e.takeoverLines!(ORIGIN, [], { statuses: ["disused"] }).map((l) => l.ways)).toEqual([[4]]);
    const box = [deg(-500, 2500), deg(1500, 2500), deg(1500, 3500), deg(-500, 3500)];
    expect(e.takeoverLines!(ORIGIN, [box], {}).map((l) => l.ways)).toEqual([[3]]);
    expect(summary(lines)).toMatchObject({ lines: 3, double: 1 });
  });

  it("makes them tracks that replace the OSM background under them", () => {
    const lines = e.takeoverLines!(ORIGIN, [], { statuses: ["active"] });
    const before = e.build(empty(), null)!;
    expect(before.existing_count).toBe(4);
    const r = takeOver(empty(), lines, null, "2026-12-09");
    expect(r.ids).toEqual([1, 2]);
    const [main, tram] = r.doc.tracks;
    expect(main).toMatchObject({
      tracks: 2,
      power: "overhead",
      mode: "long_distance_rail",
      name: "Rhine Line",
      osm_ways: [1, 2],
      osm_source: { taken: "2026-12-09", status: "active", guessed: ["gauge", "speed"] },
    });
    expect(tram).toMatchObject({ mode: "tram", osm_ways: [3], power: "auto" });
    expect([...takenWays(r.doc)].sort()).toEqual([1, 2, 3]);
    const after = e.build(r.doc, null)!;
    // Only the disused line is still drawn as existing railway; nothing lies on top of anything.
    expect(after.existing_count).toBe(1);
    expect(after.issues.some((i) => i.msg?.key.startsWith("rail.existing.on_top"))).toBe(false);
    expect(after.tracks.map((t) => t.tracks)).toEqual([2, 1]);
    // One mode for all.
    expect(
      takeOver(empty(), lines, "tram", "2026-12-09").doc.tracks.every((t) => t.mode === "tram" || !t.mode),
    ).toBe(true);
    expect(powerOf("rail")).toBe("third_rail");
  });

  it("lists what a refreshed OSM import changed under taken-over tracks, and changes nothing", () => {
    const main = { railway: "rail", usage: "main", name: "Rhine Line", electrified: "contact_line" };
    const before = osm([
      [1, 100, main, bend(0)],
      [2, 300, main, bend(4.5).reverse()],
      [
        3,
        500,
        { railway: "tram" },
        [
          [0, 3000],
          [800, 3000],
        ],
      ],
    ]);
    const lines = e.takeoverLines!(ORIGIN, [], { statuses: ["active"] });
    const { doc } = takeOver(empty(), lines, null, "2026-12-09", "import-1");
    expect(doc.tracks[0]!.osm_source).toMatchObject({ osm_import: "import-1" });
    expect(doc.tracks[0]!.osm_source!.marks).toHaveLength(2);
    expect(importRefreshed(doc, "import-1")).toBe(false);
    expect(importRefreshed(doc, "import-2")).toBe(true);
    const taken = [...takenWays(doc)];
    // The same import lists nothing.
    expect(e.takeoverChanges!(before, takenTracks(doc), taken)).toEqual([]);
    // The new import: way 2 deleted, the tram is disused now, and a siding joins the main line half way.
    const pts = bend(0);
    const after = osm([
      [1, 100, main, pts],
      [
        3,
        500,
        { railway: "disused", "disused:railway": "tram" },
        [
          [0, 3000],
          [800, 3000],
        ],
      ],
      [9, 900, { railway: "rail", service: "siding" }, [pts[10]!, [pts[10]![0], -200]]],
    ])
      .replace('<node id="900"', '<node id="110"')
      .replace('<nd ref="900"/>', '<nd ref="110"/>');
    const changes = e.takeoverChanges!(after, takenTracks(doc), taken);
    expect(changes.map((c) => [c.track, c.deleted, c.tags, c.neighbours, c.now])).toEqual([
      [1, [2], [], [9], {}],
      [2, [], [3], [], { status: "disused" }],
    ]);
    // Checked: compared with the new import from then on; the tracks themselves stay as they were.
    const checked = markChecked(doc, changes, "import-2", true);
    expect(checked.tracks.map((t) => [t.points, t.tracks, t.mode])).toEqual(
      doc.tracks.map((t) => [t.points, t.tracks, t.mode]),
    );
    expect(checked.tracks[1]!.osm_source).toMatchObject({ status: "disused", osm_import: "import-2" });
    expect(importRefreshed(checked, "import-2")).toBe(false);
    expect(e.takeoverChanges!(after, takenTracks(checked), taken)).toEqual([]);
  });

  it("are listed and taken over for an agent as the tool does", async () => {
    const main = { railway: "rail", usage: "main", name: "Rhine Line", electrified: "contact_line" };
    const xml = osm([
      [1, 100, main, bend(0)],
      [2, 300, main, bend(4.5).reverse()],
      [
        3,
        500,
        { railway: "tram" },
        [
          [0, 3000],
          [800, 3000],
        ],
      ],
    ]);
    const area = [[deg(-2000, -2000), deg(3000, -2000), deg(3000, 4000), deg(-2000, 4000)]];
    const railArea = async () => ({ xml, importId: "imp-1", area });
    const listed = (await railwayExisting(null, {}, railArea))!;
    expect(listed.osm_import).toBe("imp-1");
    expect(listed.lines.map((l) => [l.name, l.kind, l.tracks])).toEqual([
      ["Rhine Line", "rail", 2],
      ["", "tram", 1],
    ]);
    const tram = listed.lines[1]!.key;
    const heights = async (pts: [number, number][]) => pts.map(() => 100);
    const r = await railwayChange(
      null,
      null,
      { action: "take_over", lines: [tram], mode: "light_rail" },
      heights,
      railArea,
    );
    expect(r.doc.mode).toBe("light_rail");
    expect(r.doc.tracks).toHaveLength(1);
    expect(r.doc.tracks[0]).toMatchObject({ osm_ways: [3], osm_source: { osm_import: "imp-1" } });
    // Taken over: not offered again, and nothing has changed under it.
    const again = (await railwayExisting(r.doc, {}, railArea))!;
    expect(again.lines.map((l) => l.kind)).toEqual(["rail"]);
    expect(again.osm_changes).toEqual([]);
    // An agent marks the track abandoned: kept in the drawing, drawn on its own, out of the tracks trains use.
    const id = r.doc.tracks[0]!.id;
    const gone = await railwayChange(
      r.doc,
      null,
      { action: "change_track", track: id, construction: "abandoned" },
      heights,
      railArea,
    );
    expect(gone.doc.tracks[0]!.existing_track).toBe("abandoned");
    const view = e.build(gone.doc, null);
    expect(view.tracks.map((t) => t.id)).not.toContain(id);
    expect(view.layers.abandoned.features.map((f) => f.properties?.ref)).toEqual([id]);
    expect(view.issues.filter((i) => i.ref_id === id)).toEqual([]);
    const back = await railwayChange(
      gone.doc,
      null,
      { action: "change_track", track: id, construction: "new" },
      heights,
      railArea,
    );
    expect(back.doc.tracks[0]!.existing_track).toBeUndefined();
    await expect(
      railwayChange(r.doc, null, { action: "take_over", lines: [tram] }, heights, railArea),
    ).rejects.toThrow(/no line on offer/);
    // A batch with a key taken over since it was listed takes the others and names the key as skipped.
    const rhine = listed.lines[0]!.key;
    const rest = await railwayChange(
      r.doc,
      null,
      { action: "take_over", lines: [tram, rhine, tram] },
      heights,
      railArea,
    );
    expect(rest.skipped).toEqual([tram]);
    expect(rest.doc.tracks.map((t) => t.osm_ways)).toEqual([[3], [1, 2]]);
    expect(r.skipped).toBeUndefined();
    await expect(
      railwayChange(null, null, { action: "take_over" }, heights, async () => null),
    ).rejects.toThrow(/no OpenStreetMap import/);
  });
});

describe("taking over a line in use that runs on into an abandoned one", () => {
  // Way 20 is in use for 800 m; way 21, abandoned, carries on straight from its end for 1.2 km.
  const xml = osm([
    [
      20,
      3000,
      { railway: "rail", name: "Coast Line" },
      [
        [0, 0],
        [800, 0],
      ],
    ],
    [
      21,
      3001,
      { railway: "abandoned", name: "Coast Line" },
      [
        [800, 0],
        [2000, 0],
      ],
    ],
  ]).replace(/<node id="3001"[^>]*\/><node id="3002"/, '<node id="3002"');

  it("gives each its own status and takes the abandoned one over as abandoned track", async () => {
    const e = await loadRailEngine();
    e.addRailTile(xml);
    const lines = e.takeoverLines!(ORIGIN, [], {});
    expect(lines.map((l) => [l.ways, l.status]).sort()).toEqual([
      [[20], "active"],
      [[21], "abandoned"],
    ]);
    const r = takeOver(empty(), lines, null, "2026-12-15");
    expect(r.doc.tracks.map((t) => [t.osm_ways, t.existing_track, t.osm_source?.status]).sort()).toEqual([
      [[20], "keep", "active"],
      [[21], "abandoned", "abandoned"],
    ]);
    // Only the line in use is track trains run on.
    const view = e.build(r.doc, null)!;
    const gone = r.doc.tracks.find((t) => t.existing_track === "abandoned")!.id;
    expect(view.tracks.map((t) => t.id)).not.toContain(gone);
    expect(view.layers.abandoned.features.map((f) => f.properties?.ref)).toEqual([gone]);
  });
});

describe("taking over one OSM way cut at junctions into several lines", () => {
  // Way 10 runs 3 km east; way 11 leaves it at its node 1020, 1 km along, so way 10 gives two lines.
  const straight: [number, number][] = [];
  for (let x = 0; x <= 3000; x += 50) straight.push([x, 0]);
  const xml = osm([
    [10, 1000, { railway: "rail", usage: "main", name: "Long Line" }, straight],
    [
      11,
      2000,
      { railway: "rail", name: "Branch" },
      [
        [1000, 0],
        [1000, 400],
        [1000, 800],
      ],
    ],
  ])
    .replace('<node id="2000"', '<node id="9999"')
    .replace('<nd ref="2000"/>', '<nd ref="1020"/>')
    .replace(/<node id="9999"[^>]*\/>/, "");
  const area = [[deg(-1000, -1000), deg(4000, -1000), deg(4000, 2000), deg(-1000, 2000)]];
  const railArea = async () => ({ xml, importId: "imp-1", area });
  const heights = async (pts: [number, number][]) => pts.map(() => 100);

  it("gives each line its own key and takes every one of them over as its own track", async () => {
    const listed = (await railwayExisting(null, {}, railArea))!;
    const long = listed.lines.filter((l) => l.name === "Long Line");
    expect(long.map((l) => Math.round(l.length_km))).toEqual([2, 1]);
    expect(new Set(listed.lines.map((l) => l.key)).size).toBe(listed.lines.length);
    const r = await railwayChange(
      null,
      null,
      { action: "take_over", lines: long.map((l) => l.key) },
      heights,
      railArea,
    );
    expect(r.doc.tracks.map((t) => t.osm_ways)).toEqual([[10], [10]]);
    expect(r.doc.tracks.map((t) => t.osm_source!.nodes.length).sort((a, b) => a - b)).toEqual([21, 41]);
    const again = (await railwayExisting(r.doc, {}, railArea))!;
    expect(again.lines.map((l) => l.name)).toEqual(["Branch"]);
  });

  it("still offers the rest of a way when only one of its lines was taken over", async () => {
    const listed = (await railwayExisting(null, {}, railArea))!;
    const short = listed.lines.find((l) => l.name === "Long Line" && Math.round(l.length_km) === 1)!;
    const r = await railwayChange(null, null, { action: "take_over", lines: [short.key] }, heights, railArea);
    const again = (await railwayExisting(r.doc, {}, railArea))!;
    expect(again.lines.map((l) => [l.name, Math.round(l.length_km)])).toEqual([
      ["Long Line", 2],
      ["Branch", 1],
    ]);
    // A track kept without its OSM nodes still hides its whole way.
    const bare = {
      ...r.doc,
      tracks: r.doc.tracks.map((t) => ({ ...t, osm_source: { ...t.osm_source!, nodes: [] } })),
    };
    expect((await railwayExisting(bare, {}, railArea))!.lines.map((l) => l.name)).toEqual(["Branch"]);
  });
});

describe("taking stations and switches over with the lines", () => {
  let e: RailEngine;
  beforeAll(async () => {
    e = await loadRailEngine();
    // A main line west to east (nodes 100…140, every 100 m), a branch leaving it at x = 1000 to the north-east,
    // and a station at x = 2500 with a side platform on each side of the line.
    const pts = (x0: number, x1: number, y: number): [number, number][] => {
      const out: [number, number][] = [];
      for (let x = x0; x <= x1; x += 100) out.push([x, y]);
      return out;
    };
    const main = { railway: "rail", name: "Valley Line" };
    const xml = osm([
      [1, 100, main, pts(0, 4000, 0)],
      [9, 900, { railway: "platform" }, pts(2400, 2600, -4)],
      [8, 800, { railway: "platform" }, pts(2400, 2600, 4)],
    ]);
    // The branch starts on node 110 (x = 1000), tagged as a switch, and leaves to the north at 1 in 9, as a
    // turnout does; then the station node.
    const arc: string[] = [];
    const refs = ['<nd ref="110"/>'];
    for (let k = 1; k <= 20; k++) {
      const [lon, lat] = deg(1000 + 100 * k, (100 * k) / 9);
      arc.push(`<node id="${700 + k}" lat="${lat}" lon="${lon}"/>`);
      refs.push(`<nd ref="${700 + k}"/>`);
    }
    const [slon, slat] = deg(2500, -30);
    const extra =
      arc.join("") +
      `<node id="799" lat="${slat}" lon="${slon}"><tag k="railway" v="station"/><tag k="name" v="Mill Lane"/></node>` +
      `<way id="2">${refs.join("")}<tag k="railway" v="rail"/></way>`;
    e.addRailTile(
      xml
        .replace(/<node id="110" ([^/]*)\/>/, '<node id="110" $1><tag k="railway" v="switch"/></node>')
        .replace("</osm>", `${extra}</osm>`),
    );
  });

  it("cuts the line at the station, starts the branch at a turnout and builds without broken joins", () => {
    const lines = e.takeoverLines!(ORIGIN, [], { through: true });
    expect(lines.map((l) => l.ways)).toEqual([[1], [2]]);
    const plan = e.takeoverPlan!(ORIGIN, lines);
    expect(plan.stations).toHaveLength(1);
    // OSM has a platform on each side, but one track runs there: a station with one side platform.
    expect(plan.stations[0]).toMatchObject({
      name: "Mill Lane",
      side_platforms: 1,
      platforms_from_osm: true,
    });
    expect(plan.stations[0]!.platform_length_m).toBe(200);
    expect(plan.switches).toHaveLength(1);
    expect(plan.switches[0]).toMatchObject({ kind: "turnout", side: 1, direction: 1 });
    const r = takeOverWithPlan(empty(), lines, plan, null, "2026-12-09");
    expect(r.made).toEqual({ stations: 1, switches: 1, leftOut: [] });
    expect(r.doc.stations[0]).toMatchObject({ name: "Mill Lane", existing: true });
    // The main line in two parts at the station, the branch from the turnout.
    expect(r.doc.tracks).toHaveLength(3);
    const [before, after, branch] = r.doc.tracks;
    expect(before!.end).toMatchObject({ type: "station", end: 0 });
    expect(after!.start).toMatchObject({ type: "station", end: 1 });
    expect(branch!.start).toEqual({ type: "switch", switch: r.doc.switches[0]!.id, leg: 0 });
    expect(r.doc.switches[0]!.track).toBe(before!.id);
    const view = e.build(r.doc, null)!;
    const errors = view.issues.filter((i) => i.severity === "error");
    expect(errors.map((i) => [i.ref_id, i.text])).toEqual([]);
  });
});
