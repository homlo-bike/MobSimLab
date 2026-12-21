import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  layoutBody,
  lineGraph,
  SchematicLayoutService,
  MAX_WAITING_LAYOUTS,
  stationPositions,
  type LayoutInput,
} from "../src/schematic-layout/layout.service";

const dir = process.env.MOBSIMLAB_LOOM_DIR ?? "";
const hasLoom = (() => {
  try {
    execFileSync(join(dir, "octi"), ["--help"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

/** A trunk a–b–c–d with an express line that passes b and c, and a branch c–e. */
const net: LayoutInput = {
  stations: [
    { id: "a", lonLat: [36.0, 33.0] },
    { id: "b", lonLat: [36.01, 33.002], notServing: ["X"] },
    { id: "c", lonLat: [36.02, 33.0], notServing: ["X"] },
    { id: "d", lonLat: [36.03, 33.001] },
    { id: "e", lonLat: [36.025, 33.01] },
  ],
  edges: [
    {
      from: "a",
      to: "b",
      lines: [
        { id: "S1", color: "#ff0000" },
        { id: "X", color: "#0000ff" },
      ],
    },
    {
      from: "b",
      to: "c",
      lines: [
        { id: "S1", color: "#ff0000" },
        { id: "X", color: "#0000ff" },
      ],
    },
    {
      from: "c",
      to: "d",
      lines: [
        { id: "S1", color: "#ff0000" },
        { id: "X", color: "#0000ff" },
      ],
    },
    { from: "c", to: "e", lines: [{ id: "S2", color: "00aa00" }] },
  ],
};

describe("schematic layout with LOOM", () => {
  it("writes the line graph LOOM reads", () => {
    const g = lineGraph(net) as {
      features: { geometry: { type: string }; properties: Record<string, unknown> }[];
    };
    const points = g.features.filter((f) => f.geometry.type === "Point");
    const edges = g.features.filter((f) => f.geometry.type === "LineString");
    expect(points).toHaveLength(5);
    expect(points[1]!.properties).toMatchObject({ station_id: "b", not_serving: ["X"] });
    expect(points[0]!.properties.not_serving).toBeUndefined();
    expect(edges).toHaveLength(4);
    expect(edges[0]!.properties.lines).toEqual([
      { id: "S1", label: "S1", color: "ff0000" },
      { id: "X", label: "X", color: "0000ff" },
    ]);
  });

  it("reads station positions from octi's output, by station id", () => {
    const out = JSON.stringify({
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          geometry: { type: "Point", coordinates: [1, 2] },
          properties: { station_id: "a" },
        },
        { type: "Feature", geometry: { type: "Point", coordinates: [3, 4] }, properties: {} },
        {
          type: "Feature",
          geometry: {
            type: "LineString",
            coordinates: [
              [1, 2],
              [3, 4],
            ],
          },
          properties: {},
        },
      ],
    });
    expect(stationPositions(out)).toEqual({ a: [1, 2] });
  });

  it("keeps a layout by its input and refuses oversized or malformed networks", () => {
    expect(SchematicLayoutService.keyOf(net)).toBe(SchematicLayoutService.keyOf(structuredClone(net)));
    expect(SchematicLayoutService.keyOf(net)).toMatch(/^[0-9a-f]{32}$/);
    expect(layoutBody.safeParse(net).success).toBe(true);
    expect(layoutBody.safeParse({ ...net, stations: net.stations.slice(0, 1) }).success).toBe(false);
    expect(
      layoutBody.safeParse({ ...net, edges: [{ from: "a", to: "b", lines: [{ id: "S1", color: "red" }] }] })
        .success,
    ).toBe(false);
  });

  it("answers failed when LOOM is not installed", async () => {
    const s = new SchematicLayoutService(60_000, "/nonexistent");
    const started = s.start(net);
    expect(["queued", "running"]).toContain(started.status);
    await new Promise((r) => setTimeout(r, 200));
    expect(s.status(started.key)).toMatchObject({ status: "failed" });
    expect(s.status("0".repeat(32))).toBeNull();
  });

  it("refuses more layouts than may wait, and skips one no longer kept (M9)", async () => {
    const s = new SchematicLayoutService(60_000, "/nonexistent");
    const variant = (k: number) => ({
      ...net,
      stations: net.stations.map((st) => ({
        ...st,
        lonLat: [st.lonLat[0] + k * 1e-6, st.lonLat[1]] as [number, number],
      })),
    });
    const keys = [];
    for (let k = 0; k < MAX_WAITING_LAYOUTS; k++) keys.push(s.start(variant(k)).key);
    expect(() => s.start(variant(MAX_WAITING_LAYOUTS))).toThrow(/waiting to be laid out/);
    await new Promise((r) => setTimeout(r, 300));
    for (const key of keys) expect(s.status(key)).toMatchObject({ status: "failed" });
    // Once they are done, new layouts are taken again.
    expect(s.start(variant(MAX_WAITING_LAYOUTS)).status).toBe("queued");
  });

  it.skipIf(!hasLoom)(
    "lays a network out with loom and octi",
    async () => {
      const s = new SchematicLayoutService(60_000, dir);
      const { key } = s.start(net);
      let v = s.status(key)!;
      for (let i = 0; i < 200 && (v.status === "queued" || v.status === "running"); i++) {
        await new Promise((r) => setTimeout(r, 100));
        v = s.status(key)!;
      }
      expect(v.status).toBe("done");
      expect(Object.keys(v.positions!).sort()).toEqual(["a", "b", "c", "d", "e"]);
      expect(s.start(net)).toBe(v);
    },
    30_000,
  );
});
