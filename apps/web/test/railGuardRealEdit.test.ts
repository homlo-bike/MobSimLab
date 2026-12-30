import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import * as wasm from "../src/wasm/rail-design/rail_design_wasm.js";
import type { Network } from "../src/features/railways/types";
import { type RailEditAsk, railwayChange } from "../src/server/railEdit";
import { NO_RAIL_GUARD, railGuardBreaches } from "../../api/src/projects/rail-guard";

/**
 * The API's guard rules for agents' railway saves (apps/api/src/projects/rail-guard.ts) checked against the real
 * railway changes the agent tools make: a change elsewhere must not show as a change of a protected track (the
 * engine normalising untouched tracks would refuse every agent edit), and a change to one must.
 */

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
const change = (doc: Network | null, ask: RailEditAsk) => railwayChange(doc, null, ask, heights);

/** Three stations in a row with a double track between each two, and a crossover on the eastern one. */
async function railway() {
  const a = await change(null, {
    action: "add_station",
    lonlat: deg(0, 0),
    name: "West",
    network_mode: "regional_rail",
  });
  const b = await change(a.doc, { action: "add_station", lonlat: deg(2000, 0), name: "Mid" });
  const c = await change(b.doc, { action: "add_station", lonlat: deg(4000, 0), name: "East" });
  const t1 = await change(c.doc, {
    action: "add_track",
    from: { station: a.made as number },
    to: { station: b.made as number },
  });
  const t2 = await change(t1.doc, {
    action: "add_track",
    from: { station: b.made as number },
    to: { station: c.made as number },
  });
  const sw = await change(t2.doc, { action: "add_switch", kind: "crossover", near: deg(3000, 0) });
  return { doc: sw.doc, west: t1.made as number, east: t2.made as number, sw: sw.made as number };
}

describe("guard rules against real railway changes", () => {
  it("lets a change to another track through, and refuses one to the protected track", async () => {
    const r = await railway();
    const rules = { protectedTracks: [r.west], maxSwitchMoveM: null, cooldownMin: null };
    const radius = await change(r.doc, {
      action: "change_track",
      track: r.east,
      corners: [{ lonlat: deg(3000, 150), radius_m: 3000 }],
    });
    expect(railGuardBreaches(rules, r.doc, radius.doc)).toEqual([]);
    // The corner 150 m off the line takes the crossover on it along: the move limit sees that.
    expect(railGuardBreaches({ ...rules, maxSwitchMoveM: 50 }, r.doc, radius.doc)[0]).toMatch(
      new RegExp(`switch ${r.sw} by \\d+ m`),
    );
    const renamed = await change(r.doc, { action: "change_track", track: r.east, name: "Branch" });
    expect(railGuardBreaches({ ...rules, maxSwitchMoveM: 50 }, r.doc, renamed.doc)).toEqual([]);
    const more = await change(r.doc, { action: "add_switch", kind: "crossover", near: deg(3600, 0) });
    expect(railGuardBreaches({ ...rules, maxSwitchMoveM: 50 }, r.doc, more.doc)).toEqual([]);
    const touched = await change(r.doc, {
      action: "change_track",
      track: r.west,
      corners: [{ lonlat: deg(1000, 150), radius_m: 3000 }],
    });
    expect(railGuardBreaches({ ...NO_RAIL_GUARD, protectedTracks: [r.west] }, r.doc, touched.doc)[0]).toMatch(
      new RegExp(`track ${r.west} changed`),
    );
  });

  it("sees no change of scenarios or design values in an edit elsewhere", async () => {
    const r = await railway();
    const rules = { ...NO_RAIL_GUARD, protectedTracks: [r.west] };
    const staged = {
      ...r.doc,
      tracks: r.doc.tracks.map((t) => (t.id === r.west ? { ...t, scenarios: ["default", "s1"] } : t)),
      stations: r.doc.stations.map((s) => ({ ...s, scenarios: ["default", "s1"] })),
    } as Network;
    const radius = await change(staged, {
      action: "change_track",
      track: r.east,
      corners: [{ lonlat: deg(3000, 150), radius_m: 3000 }],
    });
    expect(railGuardBreaches(rules, staged, radius.doc)).toEqual([]);
    const station = await change(staged, { action: "add_station", lonlat: deg(6000, 0), name: "Far" });
    expect(railGuardBreaches(rules, staged, station.doc)).toEqual([]);
  });
});
