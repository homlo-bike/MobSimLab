import { readFileSync } from "node:fs";
import { join } from "node:path";
import { inflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { buildDrawnNetwork, drawnNetworkBuilt } from "../src/simulation/drawn-network";
import { overProject } from "../src/agents/run.tools";

/** Purpose: the files of a .mslab project (a zip), by name. */
function unzip(file: string): Map<string, Buffer> {
  const b = readFileSync(file);
  let end = b.length - 22;
  while (end >= 0 && b.readUInt32LE(end) !== 0x06054b50) end--;
  const count = b.readUInt16LE(end + 10);
  let at = b.readUInt32LE(end + 16);
  const out = new Map<string, Buffer>();
  for (let i = 0; i < count; i++) {
    const method = b.readUInt16LE(at + 10);
    const size = b.readUInt32LE(at + 20);
    const nameLen = b.readUInt16LE(at + 28);
    const skip = nameLen + b.readUInt16LE(at + 30) + b.readUInt16LE(at + 32);
    const name = b.toString("utf8", at + 46, at + 46 + nameLen);
    const local = b.readUInt32LE(at + 42);
    const data = local + 30 + b.readUInt16LE(local + 26) + b.readUInt16LE(local + 28);
    const raw = b.subarray(data, data + size);
    out.set(name, method === 8 ? inflateRawSync(raw) : raw);
    at += 46 + skip;
  }
  return out;
}

const example = () => {
  const files = unzip(
    join(__dirname, "..", "..", "..", "examples", "projects", "damascus-tram-and-bus-network.mslab"),
  );
  const doc = (name: string) => (JSON.parse(files.get(name)!.toString("utf8")) as { doc: unknown }).doc;
  return { railway: doc("data/railway.json"), preferences: doc("data/preferences.json") };
};

// The bundle is built by `pnpm --filter @mobsimlab/web build:server` (CI builds it before the tests).
describe.skipIf(!drawnNetworkBuilt())("a project's drawn railway for a capacity run (B080)", () => {
  it("is built with the Simulator tab's code, terrain heights asked of the API", async () => {
    const { railway, preferences } = example();
    let asked = 0;
    const r = await buildDrawnNetwork({ railway, preferences, fleet: null }, async (points) => {
      asked += points.length;
      return points.map(() => 690);
    });
    expect(asked).toBeGreaterThan(0);
    if ("problem" in r) throw new Error(r.problem);
    const topology = JSON.parse(r.topology) as { valid?: boolean; sections?: unknown[] };
    expect(topology.valid).toBe(true);
    expect(topology.sections?.length).toBeGreaterThan(0);
    const lines = (JSON.parse(r.lines) as { service_lines: { name: string; stations: string[] }[] })
      .service_lines;
    expect(lines.map((l) => l.name)).toEqual(["T1", "T2", "T3", "T4", "T5"]);
    expect(lines.every((l) => l.stations.every((s) => s.startsWith("st")))).toBe(true);
    // Builds and plans the whole Damascus railway: 7 s here, 25 to 32 s on a busy CI runner.
  }, 90_000);

  it("says what keeps a drawing from a test, and fails when the heights do not load", async () => {
    const flat = async (points: [number, number][]) => points.map(() => 0);
    expect(await buildDrawnNetwork({ railway: null, preferences: null, fleet: null }, flat)).toEqual({
      problem: "noTrack",
    });
    const { railway } = example();
    await expect(
      buildDrawnNetwork({ railway, preferences: null, fleet: null }, async () => {
        throw new Error("the terrain source cannot be reached");
      }),
    ).rejects.toThrow();
  });
});

describe("a capacity run's settings over the project's", () => {
  it("lets the run's settings win, a signalling setting one by one", () => {
    expect(
      overProject({ stability_runs: 20, spare_share: 0.2, signalling: { sighting_m: 800, release_s: 5 } }, {
        from_s: 0,
        to_s: 3600,
        spare_share: 0.1,
        signalling: { sighting_m: 500 },
      } as never),
    ).toEqual({
      from_s: 0,
      to_s: 3600,
      stability_runs: 20,
      spare_share: 0.1,
      signalling: { sighting_m: 500, release_s: 5 },
    });
  });
});
