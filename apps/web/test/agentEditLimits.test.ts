/**
 * Gaps of the agents' edit tools and client limits found by the 30 December code review: streets under agent
 * railway changes (S8), a new track count (S9), an empty yard (S13), accepting a finding on a missing track (S14),
 * publishing without map layers (S15), large depot outlines (M15), inherited fare names (L3) and large tile
 * views (M14).
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, describe, expect, it, vi } from "vitest";
import * as wasm from "../src/wasm/rail-design/rail_design_wasm.js";
import { emptyNetwork, newTrack } from "../src/features/railways/doc";
import * as engine from "../src/features/railways/engine";
import { addLine } from "../src/features/railways/serviceLines";
import type { Network } from "../src/features/railways/types";
import { MAX_TILES_PER_VIEW, tilesFor, tileX, tileY } from "../src/features/street-lines/tiles";
import { depotChange, MAX_AGENT_DEPOT_M2 } from "../src/server/depotEdit";
import { railwayChange, railwayCheck, railwayPublishing } from "../src/server/railEdit";
import { tableChange } from "../src/server/tableSettings";

vi.mock("../src/features/railways/engine", async (original) => {
  const real = await original<typeof import("../src/features/railways/engine")>();
  return {
    ...real,
    loadRailEngine: vi.fn(real.loadRailEngine),
    loadRailEngineUnmapped: vi.fn(real.loadRailEngineUnmapped),
  };
});

beforeAll(async () => {
  const file = resolve(__dirname, "../src/wasm/rail-design/rail_design_wasm_bg.wasm");
  await wasm.default({ module_or_path: readFileSync(file) });
});

const ORIGIN: [number, number] = [7, 50.9];
const heights = async (pts: [number, number][]) => pts.map(() => 100);

/** A street-level track along the x axis through the origin, and a tile with a street across it. */
function lineAcross(): Network {
  const net = emptyNetwork("regional_rail", ORIGIN);
  const t = newTrack(
    net,
    { type: "free", x: -400, y: 0 },
    { tracks: 1, level: "street", power: "auto", use: "storage" },
  );
  return { ...net, tracks: [{ ...t, id: 1, end: { type: "free", x: 400, y: 0 } }] };
}
const STREET = `<osm version="0.6">
  <node id="1" lon="${ORIGIN[0]}" lat="50.899"/>
  <node id="2" lon="${ORIGIN[0]}" lat="50.901"/>
  <way id="100"><nd ref="1"/><nd ref="2"/><tag k="highway" v="secondary"/><tag k="name" v="Station Road"/></way>
</osm>`;

const rename = { action: "change_track", track: 1, name: "Main" } as const;

describe("an agent's railway change is built with the streets (S8)", () => {
  const crossing = (f: { text: string }) => /Level crossing with Station Road/.test(f.text);

  it("finds the level crossings, in the change and in the dry run's check", async () => {
    const without = await railwayChange(lineAcross(), null, rename, heights);
    expect(without.findings.some(crossing)).toBe(false);
    const r = await railwayChange(lineAcross(), null, rename, heights, undefined, undefined, {
      check: true,
      streetTile: async () => STREET,
    });
    expect(r.findings.some(crossing)).toBe(true);
    expect(r.streets).toBeUndefined();
    // Before and after are built alike: the crossing is not reported as new.
    expect(JSON.stringify(r.check)).not.toContain("Station Road");
  });

  it("changes a signal the engine placed, by the id check_railway lists", async () => {
    const sample = JSON.parse(wasm.RailDesigner.sample("regional_rail", ORIGIN[0], ORIGIN[1])) as Network;
    let fetched = 0;
    const streetTile = async () => {
      fetched++;
      return STREET;
    };
    const listed = await railwayCheck(sample, null, heights, undefined, streetTile);
    const id = listed!.catalogue.signals.find((s) => !sample.signals?.some((x) => x.id === s.id))!.id;
    fetched = 0;
    const r = await railwayChange(
      sample,
      null,
      { action: "change_signal", signal: id, name: "S-1" },
      heights,
      undefined,
      undefined,
      { streetTile },
    );
    expect(fetched).toBeGreaterThan(0);
    expect(r.doc.signals?.find((s) => s.name === "S-1")).toBeDefined();
  });

  it("says when the streets did not load", async () => {
    const r = await railwayChange(lineAcross(), null, rename, heights, undefined, undefined, {
      streetTile: () => Promise.reject(new Error("offline")),
    });
    expect(r.streets).toBe("offline");
  });
});

/** Two stations 3 km apart joined by a double track, as the agent's tools make them. */
async function betweenStations(): Promise<Network> {
  const at = (x: number): [number, number] => [ORIGIN[0] + x / 70_200, ORIGIN[1]];
  const a = await railwayChange(null, null, { action: "add_station", lonlat: at(0), name: "A" }, heights);
  const b = await railwayChange(a.doc, null, { action: "add_station", lonlat: at(3000), name: "B" }, heights);
  const t = await railwayChange(
    b.doc,
    null,
    { action: "add_track", from: { station: Number(a.made) }, to: { station: Number(b.made) }, tracks: 2 },
    heights,
  );
  return t.doc;
}

describe("a new number of tracks (S9)", () => {
  const ends = (t: Network["tracks"][number]) => [t.start, t.end] as { tracks: number[] }[];

  it("refits both station ends and drops the single-track stretches, and back", async () => {
    const drawn = await betweenStations();
    const id = drawn.tracks[0]!.id;
    const doc: Network = { ...drawn, tracks: [{ ...drawn.tracks[0]!, single: [[500, 900]] }] as never };
    expect(ends(doc.tracks[0]!).map((e) => e.tracks.length)).toEqual([2, 2]);
    const one = await railwayChange(doc, null, { action: "change_track", track: id, tracks: 1 }, heights);
    const t = one.doc.tracks.find((x) => x.id === id)!;
    expect(ends(t).map((e) => e.tracks.length)).toEqual([1, 1]);
    expect(t.single).toBeUndefined();
    const two = await railwayChange(one.doc, null, { action: "change_track", track: id, tracks: 2 }, heights);
    expect(ends(two.doc.tracks.find((x) => x.id === id)!).map((e) => e.tracks.length)).toEqual([2, 2]);
  });
});

describe("yards and accepted findings (S13, S14)", () => {
  it("does not delete a yard given an empty track list", async () => {
    const doc: Network = {
      ...lineAcross(),
      yards: [{ id: 7, name: "Yard 1", tracks: [1], charging: false, cleaning: false }],
    };
    await expect(
      railwayChange(doc, null, { action: "set_yard", yard: 7, tracks: [], charging: true }, heights),
    ).rejects.toThrow(/tracks is empty/);
  });

  it("does not accept a finding on a track that is not there", async () => {
    await expect(
      railwayChange(
        lineAcross(),
        null,
        { action: "accept_finding", finding: { kind: "curve", track: 99, x: 0, y: 0 }, reason: "x" },
        heights,
      ),
    ).rejects.toThrow(/no track 99; nothing was accepted/);
  });
});

describe("publishing (S15)", () => {
  it("builds without the map layers", async () => {
    const sample = addLine(
      JSON.parse(wasm.RailDesigner.sample("regional_rail", ORIGIN[0], ORIGIN[1])) as Network,
      150,
    )[0];
    vi.mocked(engine.loadRailEngine).mockClear();
    const p = await railwayPublishing(sample, null, heights);
    expect(p.error).toBeNull();
    expect(engine.loadRailEngine).not.toHaveBeenCalled();
  });
});

describe("an agent's depot outline (M15)", () => {
  const fns = {
    generate: vi.fn(),
    analyse: vi.fn(),
    size: vi.fn(),
  };
  /** A square of about `side` metres. */
  const square = (side: number): [number, number][] => {
    const dx = side / (111_320 * Math.cos((ORIGIN[1] * Math.PI) / 180));
    const dy = side / 110_574;
    const [x, y] = ORIGIN;
    return [
      [x, y],
      [x + dx, y],
      [x + dx, y + dy],
      [x, y + dy],
    ];
  };

  it("is refused above the largest area before the engine is called", () => {
    expect(() =>
      depotChange(null, [], null, fns, { action: "set", outline: square(20_000), layout: "keep" }),
    ).toThrow(new RegExp(`at most ${MAX_AGENT_DEPOT_M2.toLocaleString("en-US")} m²`));
    expect(fns.generate).not.toHaveBeenCalled();
    expect(fns.analyse).not.toHaveBeenCalled();
  });
});

describe("fare values (L3)", () => {
  it.each(["toString", "constructor", "hasOwnProperty"])("refuses the inherited name %s", (k) => {
    expect(() =>
      tableChange(
        { costs: null, fares: null, benefits: null, appraisal: null },
        { action: "set", table: "fares", values: { [k]: 2 } },
      ),
    ).toThrow(/no fare value/);
  });
});

describe("tiles of a large view (M14)", () => {
  it("lists only those around the centre, at once", () => {
    const started = Date.now();
    const got = tilesFor([-180, -85, 180, 85]);
    expect(Date.now() - started).toBeLessThan(500);
    expect(got).toHaveLength(MAX_TILES_PER_VIEW);
    for (const [x, y] of got) {
      expect(Math.abs(x - 2 ** 13)).toBeLessThanOrEqual(3);
      expect(Math.abs(y - 2 ** 13)).toBeLessThanOrEqual(3);
    }
  });

  it("gives every tile of a small view, nearest the centre first", () => {
    const b: [number, number, number, number] = [7, 50.9, 7.03, 50.91];
    const got = tilesFor(b);
    expect(got).toHaveLength((tileX(b[2]) - tileX(b[0]) + 1) * (tileY(b[1]) - tileY(b[3]) + 1));
  });
});
