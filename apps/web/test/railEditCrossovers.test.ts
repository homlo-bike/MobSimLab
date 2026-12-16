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

const ORIGIN: [number, number] = [7, 50.9];
const deg = (x: number, y: number): [number, number] => [
  ORIGIN[0] + x / (111_320 * Math.cos((ORIGIN[1] * Math.PI) / 180)),
  ORIGIN[1] + y / 110_574,
];
const heights = async (pts: [number, number][]) => pts.map(() => 100);

/** Three single tracks drawn eastwards, 5 m apart. */
function threeTracks(): Network {
  const base = emptyNetwork("regional_rail", ORIGIN);
  const opts = {
    tracks: 1 as const,
    level: "street" as const,
    power: "none" as const,
    use: "running" as const,
  };
  const line = (id: number, y: number) => ({
    ...newTrack(base, { type: "free", x: 0, y }, opts),
    id,
    end: { type: "free" as const, x: 1500, y },
  });
  return { ...base, tracks: [line(10, 0), line(11, 5), line(12, 10)] };
}

describe("an agent's crossovers between separate tracks", () => {
  it("places a ladder across three tracks, as the Crossover tool does", async () => {
    const r = await railwayChange(
      threeTracks(),
      null,
      { action: "add_crossovers", near: [deg(700, 0), deg(700, 5), deg(700, 10)] },
      heights,
    );
    expect(r.doc.switches).toHaveLength(4);
    const [a, b, c, d] = r.doc.switches;
    expect(a).toMatchObject({ kind: "turnout", track: 10, side: 1, direction: 1 });
    expect(b).toMatchObject({ kind: "turnout", track: 11, side: -1, direction: -1 });
    expect(c).toMatchObject({ kind: "turnout", track: 11, side: 1, direction: 1 });
    expect(d).toMatchObject({ kind: "turnout", track: 12, side: -1, direction: -1 });
    expect(c!.s).toBeCloseTo(b!.s + 1, 6);
    expect(r.made_ids).toHaveLength(2);
    expect(r.made).toBe(r.made_ids![0]);
    const errors = r.findings.filter((f) => f.severity === "error");
    expect(errors).toEqual([]);
  });

  it("says why a crossover cannot go where it was asked", async () => {
    await expect(
      railwayChange(threeTracks(), null, { action: "add_crossovers", near: [deg(700, 0)] }, heights),
    ).rejects.toThrow(/at least two tracks/);
    await expect(
      railwayChange(
        threeTracks(),
        null,
        { action: "add_crossovers", near: [deg(700, 0), deg(700, 0.5)] },
        heights,
      ),
    ).rejects.toThrow(/more than once/);
  });
});
