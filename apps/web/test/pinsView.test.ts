/**
 * The pinned layers are drawn from a quick build cut down to the stations and the tracks' lines (pinsView.ts).
 * They must draw the same as from the full build they were drawn from before.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import * as railDesign from "../src/wasm/rail-design/rail_design_wasm.js";
import { readZip } from "../src/features/gtfs/zip";
import { layersOf, pinsOf, thinLine } from "../src/features/railways/pinsView";
import { backdropDetail } from "../src/workspace/OtherModesLayer";
import type { Network, RailView } from "../src/features/railways/types";

const EXAMPLE = resolve(__dirname, "../../../examples/projects/damascus-tram-and-bus-network.mslab");

beforeAll(async () => {
  await railDesign.default({
    module_or_path: readFileSync(resolve(__dirname, "../src/wasm/rail-design/rail_design_wasm_bg.wasm")),
  });
});

async function damascus(): Promise<Network> {
  const files = await readZip(new Uint8Array(readFileSync(EXAMPLE)), (n) => n.startsWith("data/"));
  return (JSON.parse(files["data/railway.json"]!) as { doc: Network }).doc;
}

describe("what the pinned layers are drawn from", () => {
  it("has the full build's stations and tracks' lines", async () => {
    const docs = [
      await damascus(),
      JSON.parse(railDesign.RailDesigner.sample("regional_rail", 36.28, 33.51)),
    ];
    for (const doc of docs) {
      const text = JSON.stringify(doc);
      const full = JSON.parse(new railDesign.RailDesigner().build(text, 0)) as RailView;
      const pins = JSON.parse(pinsOf(new railDesign.RailDesigner().build_parts_quick(text, 0))) as RailView;
      expect(full.tracks.length).toBeGreaterThan(0);
      expect(pins.stations).toEqual(full.stations);
      expect(pins.tracks).toEqual(
        full.tracks.map((t) => ({
          id: t.id,
          length_m: t.length_m,
          centre: t.centre,
          ...(t.lines === undefined ? {} : { lines: t.lines }),
        })),
      );
    }
    // Damascus has double tracks: their lines of track come along.
    const d = JSON.parse(
      pinsOf(new railDesign.RailDesigner().build_parts_quick(JSON.stringify(await damascus()), 0)),
    );
    expect((d as RailView).tracks.some((t) => t.lines?.length === 2)).toBe(true);
  });

  it("has the full build's tracks, platforms and rails for the backdrop", async () => {
    const docs = [
      await damascus(),
      JSON.parse(railDesign.RailDesigner.sample("regional_rail", 36.28, 33.51)),
    ];
    const names = ["tracks", "platforms", "rails", "no_such_layer"];
    for (const doc of docs) {
      const text = JSON.stringify(doc);
      const full = JSON.parse(new railDesign.RailDesigner().build(text, 0)) as RailView;
      const light = JSON.parse(
        layersOf(new railDesign.RailDesigner().build_parts_quick(text, 0), JSON.stringify(names)),
      ) as Partial<RailView["layers"]>;
      expect(Object.keys(light).sort()).toEqual(["platforms", "rails", "tracks"]);
      expect(full.layers.tracks.features.length).toBeGreaterThan(0);
      for (const n of ["tracks", "platforms", "rails"] as const) expect(light[n]).toEqual(full.layers[n]);
    }
  });

  it("thins lines for a zoomed-out map to within the tolerance, keeping their ends", () => {
    // A curve of 1 km radius near Damascus, a point every metre.
    const [lon0, lat0] = [36.28, 33.51];
    const kx = 111_195 * Math.cos((lat0 * Math.PI) / 180);
    const pts = Array.from({ length: 1001 }, (_, i) => {
      const a = i / 1000;
      return [lon0 + (1000 * Math.sin(a)) / kx, lat0 + (1000 * (1 - Math.cos(a))) / 111_195];
    });
    const thin = thinLine(pts, 5);
    expect(thin[0]).toEqual(pts[0]);
    expect(thin.at(-1)).toEqual(pts.at(-1));
    expect(thin.length).toBeLessThan(40);
    // Every point of the curve is within 5 m of the thinned line.
    const xy = (p: number[]) => [(p[0]! - lon0) * kx, (p[1]! - lat0) * 111_195] as const;
    const dist = (p: number[]) =>
      Math.min(
        ...thin.slice(1).map((q, i) => {
          const [ax, ay] = xy(thin[i]!);
          const [bx, by] = xy(q);
          const [px, py] = xy(p);
          const [dx, dy] = [bx - ax, by - ay];
          const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
          return Math.hypot(px - ax - t * dx, py - ay - t * dy);
        }),
      );
    expect(Math.max(...pts.map(dist))).toBeLessThanOrEqual(5.001);
    expect(thinLine(pts.slice(0, 2), 5)).toEqual(pts.slice(0, 2));
    expect(thinLine(pts, 0)).toEqual(pts);
  });

  it("sends thinner tracks for a zoomed-out backdrop, the same features", async () => {
    const parts = new railDesign.RailDesigner().build_parts_quick(JSON.stringify(await damascus()), 0);
    const full = JSON.parse(layersOf(parts, '["tracks"]')) as RailView["layers"];
    const thin = JSON.parse(layersOf(parts, '["tracks"]', 5)) as RailView["layers"];
    expect(thin.tracks.features.map((f) => f.properties)).toEqual(
      full.tracks.features.map((f) => f.properties),
    );
    const count = (l: RailView["layers"]) =>
      l.tracks.features.reduce((n, f) => n + (f.geometry.coordinates as unknown[]).length, 0);
    expect(count(thin)).toBeLessThan(count(full) / 2);
  });

  it("loads more of the railway's backdrop as the map zooms in", () => {
    expect(backdropDetail(6)).toEqual({ layers: ["tracks"], toleranceM: 5 });
    expect(backdropDetail(12)).toEqual({ layers: ["tracks", "platforms"], toleranceM: 0 });
    expect(backdropDetail(15)).toEqual({ layers: ["tracks", "platforms", "rails"], toleranceM: 0 });
  });
});
