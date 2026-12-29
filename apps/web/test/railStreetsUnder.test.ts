/**
 * Builds away from the railway editor load the OSM streets under the drawing, so an agent's check_railway and a
 * run on the server find the same level crossings as the editor (Syria rebuild, 15 Dec 2026).
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import * as wasm from "../src/wasm/rail-design/rail_design_wasm.js";
import { emptyNetwork, newTrack } from "../src/features/railways/doc";
import { loadRailEngine } from "../src/features/railways/engine";
import { addStreetsUnder } from "../src/features/railways/streetsUnder";
import { buildWithTerrain } from "../src/features/railways/terrainTiles";
import { buildDrawnNetwork } from "../src/features/capacity/drawn";
import { railwayCheck } from "../src/server/railEdit";
import { addLine } from "../src/features/railways/serviceLines";
import type { Network } from "../src/features/railways/types";

beforeAll(async () => {
  const file = resolve(__dirname, "../src/wasm/rail-design/rail_design_wasm_bg.wasm");
  await wasm.default({ module_or_path: readFileSync(file) });
});

const ORIGIN: [number, number] = [7, 50.9];
const flat = async (p: [number, number][]) => p.map(() => 0);

/** One OSM street tile: a north–south street through the origin's longitude. */
const STREET = `<osm version="0.6">
  <node id="1" lon="${ORIGIN[0]}" lat="50.899"/>
  <node id="2" lon="${ORIGIN[0]}" lat="50.901"/>
  <way id="100"><nd ref="1"/><nd ref="2"/><tag k="highway" v="secondary"/><tag k="name" v="Station Road"/></way>
</osm>`;

/** A single street-level regional rail track along the x axis through the origin, 800 m long. */
function lineAcross(): Network {
  const net = emptyNetwork("regional_rail", ORIGIN);
  const t = newTrack(
    net,
    { type: "free", x: -400, y: 0 },
    { tracks: 1, level: "street", power: "auto", use: "storage" },
  );
  return { ...net, tracks: [{ ...t, end: { type: "free", x: 400, y: 0 } }] };
}

/** A tile source with the street in every tile, counting the tiles asked for. */
function source() {
  const asked: string[] = [];
  return {
    asked,
    fetch: async (x: number, y: number) => {
      asked.push(`${x}/${y}`);
      return STREET;
    },
  };
}

describe("streets under a railway built away from the editor", () => {
  it("reads each tile under the drawing once into the engine", async () => {
    const e = await loadRailEngine();
    try {
      const view = e.build(lineAcross(), null);
      const s = source();
      const r = await addStreetsUnder(e, view, s.fetch);
      expect(r.failed).toBeNull();
      expect(r.added).toBe(s.asked.length);
      expect(s.asked.length).toBeGreaterThan(0);
      expect(e.build(lineAcross(), null).level_crossings).toHaveLength(1);
      // The same engine asks for nothing again.
      expect(await addStreetsUnder(e, view, s.fetch)).toEqual({ added: 0, failed: null });
      expect(s.asked.length).toBe(r.added);
    } finally {
      e.dispose();
    }
  });

  it("says why tiles did not load and tries them again next time", async () => {
    const e = await loadRailEngine();
    try {
      const view = e.build(lineAcross(), null);
      const r = await addStreetsUnder(e, view, () => Promise.reject(new Error("offline")));
      expect(r).toEqual({ added: 0, failed: "offline" });
      const again = await addStreetsUnder(e, view, source().fetch);
      expect(again.added).toBeGreaterThan(0);
    } finally {
      e.dispose();
    }
  });

  it("stops asking for tiles past the budget, says how many are left, and asks for them next time (SYR-B1)", async () => {
    const e = await loadRailEngine();
    try {
      // 20 km of track: more tiles than one batch.
      const long: Network = {
        ...lineAcross(),
        tracks: [{ ...lineAcross().tracks[0]!, end: { type: "free", x: 20_000, y: 0 } }],
      };
      const view = e.build(long, null);
      // Each tile takes 10 s of the clock.
      let t = 0;
      const s = source();
      const slow = async (x: number, y: number) => {
        t += 10_000;
        return s.fetch(x, y);
      };
      const r = await addStreetsUnder(e, view, slow, 15_000, () => t);
      // Two tiles were asked for before the clock passed 15 s, then none.
      expect(r.added).toBe(2);
      const total = s.asked.length + Number(/^(\d+) of/.exec(r.failed ?? "")?.[1]);
      expect(r.failed).toBe(`${total - 2} of ${total} street tiles did not load within 15 s`);
      const rest = await addStreetsUnder(e, view, s.fetch);
      expect(rest).toEqual({ added: total - 2, failed: null });
    } finally {
      e.dispose();
    }
  });

  it("asks for many tiles at once, and stops waiting for slow ones when the budget is spent (SYR-B8)", async () => {
    const e = await loadRailEngine();
    try {
      const long: Network = {
        ...lineAcross(),
        tracks: [{ ...lineAcross().tracks[0]!, end: { type: "free", x: 20_000, y: 0 } }],
      };
      const view = e.build(long, null);
      const s = source();
      let inFlight = 0;
      let most = 0;
      // Every tile answers at once but the first, which never does (an Overpass call that hangs).
      const fetch = async (x: number, y: number) => {
        if (s.asked.length === 0) {
          s.asked.push(`${x}/${y}`);
          return new Promise<string>(() => {});
        }
        inFlight++;
        most = Math.max(most, inFlight);
        await new Promise((r) => setTimeout(r, 5));
        inFlight--;
        return s.fetch(x, y);
      };
      const started = Date.now();
      const r = await addStreetsUnder(e, view, fetch, 300);
      expect(Date.now() - started).toBeLessThan(2_000);
      expect(most).toBeGreaterThan(6);
      expect(r.added).toBe(s.asked.length - 1);
      expect(r.failed).toBe(`1 of ${s.asked.length} street tiles did not load within 0 s`);
    } finally {
      e.dispose();
    }
  });

  it("builds with terrain and the streets, and without them as before", async () => {
    const e = await loadRailEngine();
    try {
      expect((await buildWithTerrain(e, lineAcross(), flat)).level_crossings).toHaveLength(0);
      const failed: string[] = [];
      const v = await buildWithTerrain(e, lineAcross(), flat, {
        fetch: source().fetch,
        failed: (why) => failed.push(why),
      });
      expect(v.level_crossings).toHaveLength(1);
      expect(failed).toEqual([]);
    } finally {
      e.dispose();
    }
  });
});

describe("check_railway lists the level crossings", () => {
  it("gives them in the catalogue, with their findings", async () => {
    const r = await railwayCheck(lineAcross(), null, flat, undefined, source().fetch);
    expect(r?.streets).toBeNull();
    expect(r?.catalogue.level_crossings).toHaveLength(1);
    expect(r?.catalogue.level_crossings[0]).toMatchObject({
      id: "lc1-100-0",
      track: 1,
      street: "Station Road",
      class: "secondary",
      protection: "barriers",
      path: null,
      standard: true,
      special_measures: [],
    });
    expect(r?.catalogue.level_crossings[0]!.angle_deg).toBeCloseTo(90, 0);
    expect(r?.findings.some((f) => /Level crossing with Station Road/.test(f.text))).toBe(true);
  });

  it("says when streets did not load, and checks without them", async () => {
    const r = await railwayCheck(lineAcross(), null, flat, undefined, () =>
      Promise.reject(new Error("OpenStreetMap streets are unavailable right now")),
    );
    expect(r?.streets).toBe("OpenStreetMap streets are unavailable right now");
    expect(r?.catalogue.level_crossings).toEqual([]);
  });

  it("checks without streets when given no tile source", async () => {
    const r = await railwayCheck(lineAcross(), null, flat);
    expect(r?.streets).toBeNull();
    expect(r?.catalogue.level_crossings).toEqual([]);
  });
});

describe("a run's topology has the level crossings", () => {
  it("exports them when the run is built with the streets", async () => {
    // A line to run needs stations: the regional rail sample, with a street across the middle of its first track.
    const sample = addLine(
      JSON.parse(wasm.RailDesigner.sample("regional_rail", ORIGIN[0], ORIGIN[1])) as Network,
      150,
    )[0];
    const e = await loadRailEngine();
    const centre = e.build(sample, null).tracks[0]!.centre;
    e.dispose();
    const [lon, lat] = centre[Math.floor(centre.length / 2)]!;
    const street = `<osm version="0.6">
  <node id="1" lon="${lon}" lat="${lat - 0.001}"/>
  <node id="2" lon="${lon}" lat="${lat + 0.001}"/>
  <way id="100"><nd ref="1"/><nd ref="2"/><tag k="highway" v="secondary"/><tag k="name" v="Station Road"/></way>
</osm>`;
    const crossings = (built: Awaited<ReturnType<typeof buildDrawnNetwork>>) =>
      typeof built === "string"
        ? built
        : (JSON.parse(built.topology) as { level_crossings: unknown[] }).level_crossings.length;
    expect(crossings(await buildDrawnNetwork(sample, loadRailEngine, flat))).toBe(0);
    const withStreets = await buildDrawnNetwork(sample, loadRailEngine, flat, undefined, undefined, {
      fetch: async () => street,
    });
    expect(crossings(withStreets)).toBeGreaterThan(0);
  });
});
