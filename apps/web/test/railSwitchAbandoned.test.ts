/**
 * Abandoned tracks are drawn only, so the editor's nearest-track lookup never finds them. An agent's switch aimed
 * at one landed on the nearest track in use instead, up to 30 m away (Syria, 23 Dec: two turnouts meant for
 * abandoned track 688 went onto track 966, and the agent removed them by hand). It is now refused with the reason.
 */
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

/** A track in use and, 20 m north of it, an abandoned one, both drawn eastwards. */
function inUseAndAbandoned(): Network {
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
  return { ...base, tracks: [line(966, 0), { ...line(688, 20), existing_track: "abandoned" as const }] };
}

describe("an agent's switch near an abandoned track", () => {
  it("is refused with the reason instead of going onto the nearest track in use", async () => {
    await expect(
      railwayChange(
        inUseAndAbandoned(),
        null,
        { action: "add_switch", kind: "turnout", near: deg(700, 19) },
        heights,
      ),
    ).rejects.toThrow(/abandoned track 688/);
    await expect(
      railwayChange(
        inUseAndAbandoned(),
        null,
        { action: "add_crossovers", near: [deg(700, 0), deg(700, 20)] },
        heights,
      ),
    ).rejects.toThrow(/near\[1\] is on abandoned track 688/);
  });

  it("still goes onto the track in use when that is the nearer one", async () => {
    const r = await railwayChange(
      inUseAndAbandoned(),
      null,
      { action: "add_switch", kind: "turnout", near: deg(700, 2) },
      heights,
    );
    expect(r.doc.switches).toHaveLength(1);
    expect(r.doc.switches[0]).toMatchObject({ kind: "turnout", track: 966 });
  });
});
