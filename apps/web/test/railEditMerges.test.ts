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

/** A double track drawn eastwards from (0, 0) to (1000, 0). */
function doubleTrack(): Network {
  const base = emptyNetwork("regional_rail", ORIGIN);
  const t = newTrack(
    base,
    { type: "free", x: 0, y: 0 },
    { tracks: 2, level: "street", power: "none", use: "running" },
  );
  return { ...base, tracks: [{ ...t, id: 10, end: { type: "free", x: 1000, y: 0 } }] };
}

describe("an agent's merges of a double track into a single track (Homlo, 20 Dec 2026)", () => {
  it("merges a single track drawn from a double track's end on its centre line", async () => {
    const r = await railwayChange(
      doubleTrack(),
      null,
      { action: "add_track", from: { track: 10, end: "end" }, to: { lonlat: deg(1600, 0) }, tracks: 1 },
      heights,
    );
    const merge = r.doc.switches.find((w) => w.kind === "merge");
    expect(merge).toMatchObject({ track: 10, direction: 1 });
    const single = r.doc.tracks.find((t) => t.id === r.made);
    expect(single?.start).toEqual({ type: "switch", switch: merge!.id, leg: 0 });
    expect(r.findings.filter((f) => f.severity === "error")).toEqual([]);

    // Only its element and note change.
    await expect(
      railwayChange(r.doc, null, { action: "change_switch", switch: merge!.id, side: -1 }, heights),
    ).rejects.toThrow(/only its element and note/);

    // Made single, the double track loses its merge and the single track ends where it was.
    const one = await railwayChange(r.doc, null, { action: "change_track", track: 10, tracks: 1 }, heights);
    expect(one.doc.switches).toEqual([]);
    expect(one.doc.tracks.find((t) => t.id === r.made)?.start).toMatchObject({ type: "free", x: 1000, y: 0 });
  });
});
