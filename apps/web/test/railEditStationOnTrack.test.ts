import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import * as wasm from "../src/wasm/rail-design/rail_design_wasm.js";
import { emptyNetwork, newTrack } from "../src/features/railways/doc";
import { railwayChange } from "../src/server/railEdit";
import type { Network } from "../src/features/railways/types";

beforeAll(async () => {
  const file = resolve(__dirname, "../src/wasm/rail-design/rail_design_wasm_bg.wasm");
  await wasm.default({ module_or_path: readFileSync(file) });
});

const ORIGIN: [number, number] = [36.3, 33.5];
const deg = (x: number, y: number): [number, number] => [
  ORIGIN[0] + x / (111_320 * Math.cos((ORIGIN[1] * Math.PI) / 180)),
  ORIGIN[1] + y / 110_574,
];
const heights = async (pts: [number, number][]) => pts.map(() => 100);

/** One straight double track, 3 km long unless said, heading `angle` degrees counter-clockwise from east. */
function oneTrack(angle: number, length = 3000): Network {
  const base = emptyNetwork("regional_rail", ORIGIN);
  const a = (angle * Math.PI) / 180;
  const t = {
    ...newTrack(
      base,
      { type: "free", x: 0, y: 0 },
      { tracks: 2, level: "street", power: "none", use: "running" },
    ),
    id: 10,
    end: { type: "free" as const, x: length * Math.cos(a), y: length * Math.sin(a) },
  };
  return { ...base, tracks: [t] };
}

const along = (angle: number, m: number, side = 0) => {
  const a = (angle * Math.PI) / 180;
  return deg(m * Math.cos(a) - side * Math.sin(a), m * Math.sin(a) + side * Math.cos(a));
};

/** Rotation as a direction: a station turned 180° lies along the same line. */
const sameLine = (rot: number, angle: number) => {
  const d = (((rot - angle) % 180) + 180) % 180;
  return Math.min(d, 180 - d);
};

describe("an agent's station on a drawn track (Syria, 23 Dec 2026)", () => {
  it("goes on the track, turned along it, with the track running through it", async () => {
    const r = await railwayChange(
      oneTrack(30),
      null,
      { action: "add_station", lonlat: along(30, 1500, 8), name: "Midway" },
      heights,
    );
    const st = r.doc.stations.find((s) => s.id === r.made)!;
    expect(sameLine(st.rotation_deg, 30)).toBeLessThan(0.5);
    // On the track's centre line, not 8 m beside it.
    const a = (30 * Math.PI) / 180;
    expect(Math.abs(-st.x * Math.sin(a) + st.y * Math.cos(a))).toBeLessThan(0.5);
    // The track split in two, each part joined to the station.
    expect(r.made_ids).toHaveLength(2);
    expect(r.doc.tracks).toHaveLength(2);
    for (const t of r.doc.tracks)
      expect([t.start, t.end].some((x) => x?.type === "station" && x.station === st.id)).toBe(true);
    expect(r.findings.filter((f) => f.severity === "error")).toEqual([]);
  });

  it("takes the track's exact direction over a rotation_deg near it, and drops an asked curve", async () => {
    const r = await railwayChange(
      oneTrack(-60),
      null,
      { action: "add_station", lonlat: along(-60, 1500), rotation_deg: -50, curve_radius_m: 800 },
      heights,
    );
    const st = r.doc.stations.find((s) => s.id === r.made)!;
    expect(sameLine(st.rotation_deg, -60)).toBeLessThan(0.5);
    // A straight track: no curve, whatever was asked.
    expect(st.curve_radius_m ?? null).toBeNull();
  });

  it("on a track too short for it, stays where asked but turned along the track", async () => {
    const r = await railwayChange(
      oneTrack(45, 100),
      null,
      { action: "add_station", lonlat: along(45, 50, 5) },
      heights,
    );
    const st = r.doc.stations.find((s) => s.id === r.made)!;
    expect(r.doc.tracks).toHaveLength(1);
    expect(r.made_ids).toBeUndefined();
    expect(sameLine(st.rotation_deg, 45)).toBeLessThan(0.5);
  });

  it("on a track too short for it, keeps a rotation_deg the agent gave", async () => {
    const r = await railwayChange(
      oneTrack(45, 100),
      null,
      { action: "add_station", lonlat: along(45, 50, 5), rotation_deg: 10 },
      heights,
    );
    expect(r.doc.stations.find((s) => s.id === r.made)!.rotation_deg).toBe(10);
  });

  it("beside a track (another line's station 20 m off), stays its own but turned along it", async () => {
    const r = await railwayChange(
      oneTrack(30),
      null,
      { action: "add_station", lonlat: along(30, 1500, 20) },
      heights,
    );
    const st = r.doc.stations.find((s) => s.id === r.made)!;
    expect(r.doc.tracks).toHaveLength(1);
    expect(r.made_ids).toBeUndefined();
    expect(sameLine(st.rotation_deg, 30)).toBeLessThan(0.5);
  });

  it("with a rotation_deg across the track (an interchange), stays its own as asked", async () => {
    const r = await railwayChange(
      oneTrack(30),
      null,
      { action: "add_station", lonlat: along(30, 1500), rotation_deg: 120 },
      heights,
    );
    const st = r.doc.stations.find((s) => s.id === r.made)!;
    expect(r.doc.tracks).toHaveLength(1);
    expect(st.rotation_deg).toBe(120);
  });

  it("with a rotation_deg along the track the other way, goes on it", async () => {
    const r = await railwayChange(
      oneTrack(30),
      null,
      { action: "add_station", lonlat: along(30, 1500), rotation_deg: 215 },
      heights,
    );
    expect(r.made_ids).toHaveLength(2);
  });

  it("away from every track, is placed as before", async () => {
    const r = await railwayChange(
      oneTrack(30),
      null,
      { action: "add_station", lonlat: along(30, 1500, 200) },
      heights,
    );
    const st = r.doc.stations.find((s) => s.id === r.made)!;
    expect(st.rotation_deg).toBe(0);
    expect(r.doc.tracks).toHaveLength(1);
  });
});
