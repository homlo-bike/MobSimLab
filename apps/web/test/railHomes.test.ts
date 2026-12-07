/**
 * Every train and its spares can be found on the map (Homlo: vehicles never appear or disappear): the Damascus
 * trams where the timetable planner stables them overnight, and their spares on the storage tracks.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import * as railDesign from "../src/wasm/rail-design/rail_design_wasm.js";
import * as railSim from "../src/wasm/rail-sim/rail_sim_wasm.js";
import { buildDrawnNetwork } from "../src/features/capacity/drawn";
import { topologyLocator } from "../src/features/capacity/place";
import { railHomes } from "../src/features/capacity/railHomes";
import type { RailReplay } from "../src/features/capacity/types";
import { paramValue } from "../src/features/costs/params";
import { readZip } from "../src/features/gtfs/zip";
import { loadRailEngine } from "../src/features/railways/engine";
import type { Network } from "../src/features/railways/types";
import { railFeatures } from "../src/workspace/FleetLayer";

const wasm = (name: string, file: string) => readFileSync(resolve(__dirname, `../src/wasm/${name}/${file}`));
let railway: Network;
let replay: RailReplay;
let topology: string;
let lines: string;
let storage: string[];

beforeAll(async () => {
  await railDesign.default({ module_or_path: wasm("rail-design", "rail_design_wasm_bg.wasm") });
  await railSim.default({ module_or_path: wasm("rail-sim", "rail_sim_wasm_bg.wasm") });
  const file = resolve(__dirname, "../../../examples/projects/damascus-tram-and-bus-network.mslab");
  const files = await readZip(new Uint8Array(readFileSync(file)), (n) => n.startsWith("data/"));
  railway = (JSON.parse(files["data/railway.json"]!) as { doc: Network }).doc;
  const drawn = await buildDrawnNetwork(railway, loadRailEngine, async (p) => p.map(() => 0));
  if (typeof drawn === "string") throw new Error(drawn);
  ({ topology, lines } = drawn);
  const runner = new railSim.CapacityRunner(topology, lines);
  try {
    // The whole day planned, one frame at its start: each train's overnight place.
    replay = JSON.parse(runner.replay(JSON.stringify({ from_s: 0, to_s: 27 * 3600 }), 1e7)) as RailReplay;
  } finally {
    runner.free();
  }
  storage = railway.tracks.filter((t) => t.use === "storage").map((t) => String(t.id));
}, 120_000);

describe("Damascus trams: every train and spare has a place", () => {
  it("puts every train of the day where the planner stables it, and each line's spares on storage tracks", () => {
    expect(replay.frames).toBe(1);
    const homes = railHomes(replay, topology, topologyLocator(topology)!, lines, storage, undefined);
    const trains = homes.filter((h) => !h.spare);
    expect(trains).toHaveLength(replay.trains.length);
    const service = (JSON.parse(lines) as { service_lines: { id: string; mode: string }[] }).service_lines;
    for (const l of service) {
      const n = trains.filter((h) => h.line === l.id).length;
      const share = paramValue("mode.spare_share", l.mode, undefined)[1];
      expect(homes.filter((h) => h.line === l.id && h.spare)).toHaveLength(
        Math.ceil(n * (1 + share) - 1e-9) - n,
      );
    }
    // No two vehicles in the same place.
    const at = homes.map((h) => h.at.map((x) => x.toFixed(6)).join(","));
    expect(new Set(at).size).toBe(at.length);
    expect(homes.every((h) => h.problem === null)).toBe(true);
  });

  it("says when a spare finds no room, and keeps it on the map with the line's first train", () => {
    const homes = railHomes(replay, topology, topologyLocator(topology)!, lines, [], undefined);
    const spares = homes.filter((h) => h.spare);
    expect(spares.length).toBeGreaterThan(0);
    for (const s of spares) {
      expect(s.problem).toBe("capacity");
      expect(s.at).toEqual(homes.find((h) => h.line === s.line && h.vehicle === 1)!.at);
    }
    const f = railFeatures(spares);
    expect(f[0]!.properties.color).toBe("#dc2626");
    expect(f[0]!.properties.problem).toBe("rail_capacity");
    expect(f[0]!.properties.label).toMatch(/^T\d \d+$/);
  });
});
