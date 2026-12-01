import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import * as wasm from "../src/wasm/rail-design/rail_design_wasm.js";
import { loadRailEngine } from "../src/features/railways/engine";
import { railValues, setProjectRailRules } from "../src/features/railways/projectRules";
import type { Network } from "../src/features/railways/types";
import { forgetDesignerAnswers } from "../src/features/railways/designerCache";

beforeAll(async () => {
  const file = resolve(__dirname, "../src/wasm/rail-design/rail_design_wasm_bg.wasm");
  await wasm.default({ module_or_path: readFileSync(file) });
});
afterEach(() => {
  setProjectRailRules(null);
  forgetDesignerAnswers();
});

const tram = () => JSON.parse(wasm.RailDesigner.sample("tram", 7, 50.9)) as Network;

/** Purpose: the errors of a railway built by an engine loaded the way the Tables and exports load one. */
async function errors(net: Network): Promise<number> {
  const e = await loadRailEngine();
  try {
    return e.build(net, null).issues.filter((i) => i.severity === "error").length;
  } finally {
    e.dispose();
  }
}

describe("the project's railway rules", () => {
  it("are what every rail engine of the page builds with, not only the editor's (#49)", async () => {
    expect(await errors(tram())).toBe(0);
    // A minimum radius far above the sample's curves: an engine loaded now checks against it.
    setProjectRailRules({ values: railValues({ "tram.min_radius_m": 5000 }, {}, null), switchChoice: null });
    expect(await errors(tram())).toBeGreaterThan(0);
    // The project closed: the library's values again.
    setProjectRailRules(null);
    expect(await errors(tram())).toBe(0);
  });

  it("gives the delays in traffic under the names the engine reads", () => {
    expect(
      railValues({ "tram.min_radius_m": 25 }, { "tram.x": "y" }, { mixed_traffic: 0.2, bus_lane: 0.1 }),
    ).toEqual({
      street_mixed_traffic_delay_share: 0.2,
      street_bus_lane_delay_share: 0.1,
      "tram.x": "y",
      "tram.min_radius_m": 25,
    });
  });
});
