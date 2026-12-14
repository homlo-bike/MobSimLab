/**
 * The railway check an agent calls (check_railway) still answers when the operations model cannot use the track
 * layout: each service line names the problem instead of the whole check failing (Syria railway, v864 to v866).
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, describe, expect, it, vi } from "vitest";
import * as railDesign from "../src/wasm/rail-design/rail_design_wasm.js";
import { readZip } from "../src/features/gtfs/zip";
import type { Network } from "../src/features/railways/types";
import { railwayCheck } from "../src/server/railEdit";

const layout = { broken: false, calls: 0 };

vi.mock("../src/features/railways/engine", async (importOriginal) => {
  const real = await importOriginal<typeof import("../src/features/railways/engine")>();
  return {
    ...real,
    loadRailEngine: async () => {
      const e = await real.loadRailEngine();
      return new Proxy(e, {
        get(target, key, receiver) {
          if (key !== "reachable") return Reflect.get(target, key, receiver) as unknown;
          return (from: number, to: number) => {
            layout.calls++;
            if (!layout.broken) return target.reachable(from, to);
            const err = new Error("the track layout cannot be used: track w157.0 end B is used by 3 nodes");
            Object.assign(err, {
              msg: {
                key: "rail.plan.layout_unusable",
                args: { errors: { text: "track w157.0 end B is used by 3 nodes" } },
              },
            });
            throw err;
          };
        },
      });
    },
  };
});

let railway: Network;

beforeAll(async () => {
  const wasm = readFileSync(resolve(__dirname, "../src/wasm/rail-design/rail_design_wasm_bg.wasm"));
  await railDesign.default({ module_or_path: wasm });
  const file = resolve(__dirname, "../../../examples/projects/damascus-tram-and-bus-network.mslab");
  const files = await readZip(new Uint8Array(readFileSync(file)), (n) => n.startsWith("data/"));
  railway = (JSON.parse(files["data/railway.json"]!) as { doc: Network }).doc;
}, 120_000);

describe("check_railway on a track layout the operations model cannot use", () => {
  it("checks every pair of stops of a usable layout", async () => {
    layout.broken = false;
    layout.calls = 0;
    const r = await railwayCheck(railway, null, async (p) => p.map(() => 0));
    expect(r).not.toBeNull();
    const pairs = (railway.lines ?? []).reduce((n, l) => n + Math.max(0, l.stations.length - 1), 0);
    expect(pairs).toBeGreaterThan(0);
    expect(layout.calls).toBe(pairs);
    expect(r!.line_problems).toEqual([]);
  }, 120_000);

  it("gives the findings and one problem per line instead of failing", async () => {
    layout.broken = true;
    layout.calls = 0;
    const r = await railwayCheck(railway, null, async (p) => p.map(() => 0));
    expect(r).not.toBeNull();
    expect(r!.summary.tracks).toBe(railway.tracks.length);
    const lines = railway.lines ?? [];
    expect(r!.line_problems.map((p) => p.line)).toEqual(lines.map((l) => l.name));
    expect(r!.line_problems[0]!.problem).toMatch(/track layout cannot be used/);
    expect(layout.calls).toBe(lines.length);
  }, 120_000);
});
