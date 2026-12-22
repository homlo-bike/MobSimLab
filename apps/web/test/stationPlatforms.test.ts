import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import * as wasm from "../src/wasm/rail-design/rail_design_wasm.js";
import { addStation, emptyNetwork, MAX_ISLAND_PLATFORMS, platformCounts } from "../src/features/railways/doc";
import { loadRailEngine } from "../src/features/railways/engine";
import { railwayChange } from "../src/server/railEdit";

beforeAll(async () => {
  const file = resolve(__dirname, "../src/wasm/rail-design/rail_design_wasm_bg.wasm");
  await wasm.default({ module_or_path: readFileSync(file) });
});

const ORIGIN: [number, number] = [7, 50.9];
const heights = async (pts: [number, number][]) => pts.map(() => 100);

describe("a station's platform counts (Homlo, 22 Dec 2026)", () => {
  it("never leaves a station with no platform", () => {
    expect(platformCounts(0, 0)).toEqual({ sides: 1, islands: 0 });
    expect(platformCounts(-3, 0)).toEqual({ sides: 1, islands: 0 });
    expect(platformCounts(0, 1)).toEqual({ sides: 0, islands: 1 });
    const [doc, id] = addStation(emptyNetwork("metro", ORIGIN), [0, 0], {
      level: "street",
      sides: 0,
      islands: 0,
      platformLength: 120,
    });
    expect(doc.stations.find((s) => s.id === id)).toMatchObject({ side_platforms: 1, island_platforms: 0 });
  });

  it("takes more than three island platforms, up to the limit", () => {
    expect(platformCounts(2, 6)).toEqual({ sides: 2, islands: 6 });
    expect(platformCounts(5, 40)).toEqual({ sides: 2, islands: MAX_ISLAND_PLATFORMS });
  });

  it("builds a station with six islands as twelve tracks", async () => {
    const r = await railwayChange(
      null,
      null,
      { action: "add_station", lonlat: ORIGIN, side_platforms: 0, island_platforms: 6 },
      heights,
    );
    expect(r.doc.stations[0]).toMatchObject({ side_platforms: 0, island_platforms: 6 });
    const view = (await loadRailEngine()).build(r.doc, null);
    expect(view.stations[0]).toMatchObject({ tracks: 12, platform_edges: 12 });
  });

  it("refuses an agent's station with no platform", async () => {
    await expect(
      railwayChange(
        null,
        null,
        { action: "add_station", lonlat: ORIGIN, side_platforms: 0, island_platforms: 0 },
        heights,
      ),
    ).rejects.toThrow(/at least one platform/);
    const one = await railwayChange(null, null, { action: "add_station", lonlat: ORIGIN }, heights);
    await expect(
      railwayChange(
        one.doc,
        null,
        { action: "change_station", station: one.made as number, island_platforms: 0 },
        heights,
      ),
    ).rejects.toThrow(/at least one platform/);
  });
});
