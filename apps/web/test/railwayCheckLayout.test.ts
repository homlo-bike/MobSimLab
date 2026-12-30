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
  // check_railway builds with the engine that leaves out the map layers (SYR-B10); both counted the same.
  const counted = (load: typeof real.loadRailEngine) => async () => {
    const e = await load();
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
  };
  return {
    ...real,
    loadRailEngine: counted(real.loadRailEngine),
    loadRailEngineUnmapped: counted(real.loadRailEngineUnmapped),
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

describe("check_railway's counts and its list of findings", () => {
  // 40 separate tracks, each with two open ends: 80 warnings.
  const many = (): Network =>
    ({
      origin: [36.3, 33.5],
      mode: "regional_rail",
      stations: [],
      switches: [],
      tracks: Array.from({ length: 40 }, (_, k) => ({
        id: k + 1,
        tracks: 1,
        level: "street",
        use: "running",
        start: { type: "free", x: 0, y: k * 100 },
        end: { type: "free", x: 1000, y: k * 100 },
        points: [
          { x: 0, y: k * 100, level: "street" },
          { x: 1000, y: k * 100, level: "street" },
        ],
      })),
    }) as unknown as Network;

  it("says when the list is cut, so the summary's counts are not read as the list's (O94)", async () => {
    layout.broken = false;
    const r = await railwayCheck(many(), null, async (p) => p.map(() => 0));
    expect(r!.summary.warnings).toBeGreaterThanOrEqual(80);
    expect(r!.findings).toHaveLength(60);
    expect(r!.truncated).toBe(true);
  }, 120_000);

  it("lists every finding for the Checks list, which has its own limit", async () => {
    const r = await railwayCheck(many(), null, async (p) => p.map(() => 0), Infinity);
    expect(r!.findings.filter((f) => f.severity === "warning")).toHaveLength(r!.summary.warnings);
    expect(r!.truncated).toBeUndefined();
  }, 120_000);
});

describe("a service line needs two stations", () => {
  it("refuses an agent's line with fewer than two stations", async () => {
    const { railwayChange } = await import("../src/server/railEdit");
    const [a, b] = railway.stations;
    for (const stations of [[], [a!.id]])
      await expect(
        railwayChange(
          railway,
          null,
          { action: "add_line", stations },
          async (p) => p.map(() => 0),
          async () => null,
        ),
      ).rejects.toThrow("a service line needs at least two stations: give them in stations");
    const l = railway.lines![0]!;
    await expect(
      railwayChange(
        railway,
        null,
        { action: "change_line", line: l.id, stations: [b!.id] },
        async (p) => p.map(() => 0),
        async () => null,
      ),
    ).rejects.toThrow(/at least two stations/);
  }, 120_000);

  it("keeps the line whose stops are being picked out of the saved drawing until it has two", async () => {
    const { savable } = await import("../src/features/railways/serviceLines");
    const [a, b] = railway.stations;
    const picked = (stations: number[]): Network => ({
      ...railway,
      lines: [...(railway.lines ?? []), { ...railway.lines![0]!, id: "new", stations }],
    });
    expect(savable(picked([a!.id]), "new").lines!.some((l) => l.id === "new")).toBe(false);
    const two = picked([a!.id, b!.id]);
    expect(savable(two, "new")).toBe(two);
    expect(savable(picked([]), null).lines!.some((l) => l.id === "new")).toBe(true);
  });
});

describe("an agent's service bands and short turns on a rail line", () => {
  it("keeps them on the line, refuses a station the trips cannot turn at, and takes them away with []", async () => {
    const { railwayChange } = await import("../src/server/railEdit");
    const l = railway.lines!.find((x) => x.stations.length >= 3 && !x.reverse_at?.length)!;
    const change = (props: Record<string, unknown>, doc = railway) =>
      railwayChange(doc, null, { action: "change_line", line: l.id, ...props }, async (p) => p.map(() => 0));
    const mid = l.stations[1]!;
    const r = await change({
      bands: [{ fromMin: 23 * 60, toMin: 5 * 60, headwayMin: 30 }],
      short_turns: [{ at: mid, trips: { every: 2 } }],
    });
    const got = r.doc.lines!.find((x) => x.id === l.id)!;
    expect(got.bands).toEqual([{ fromMin: 23 * 60, toMin: 5 * 60, headwayMin: 30 }]);
    expect(got.short_turns).toEqual([{ at: mid, trips: { every: 2 } }]);
    // A terminal is no place to turn short: the trips end there anyway.
    await expect(change({ short_turns: [{ at: l.stations[0]!, trips: { every: 2 } }] })).rejects.toThrow(
      /short turn's station/,
    );
    await expect(change({ short_turns: [{ at: mid, trips: { share: 0 } }] })).rejects.toThrow(
      /every 2, 3 or 4/,
    );
    await expect(change({ bands: [{ fromMin: 60, toMin: 60, headwayMin: 30 }] })).rejects.toThrow(
      /a band needs/,
    );
    const gone = await change({ bands: [], short_turns: [] }, r.doc);
    const back = gone.doc.lines!.find((x) => x.id === l.id)!;
    expect(back).not.toHaveProperty("bands");
    expect(back).not.toHaveProperty("short_turns");
  }, 120_000);
});
