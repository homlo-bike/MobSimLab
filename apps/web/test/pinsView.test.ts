/**
 * The pinned layers are drawn from a quick build cut down to the stations and the tracks' lines (pinsView.ts).
 * They must draw the same as from the full build they were drawn from before.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import * as railDesign from "../src/wasm/rail-design/rail_design_wasm.js";
import { readZip } from "../src/features/gtfs/zip";
import { layersOf, pinsOf } from "../src/features/railways/pinsView";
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
});
