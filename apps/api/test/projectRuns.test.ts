import { readFileSync } from "node:fs";
import { join } from "node:path";
import { inflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { buildInThread, projectRunsBuilt } from "../src/simulation/project-runs";
import { roadScenario, roadParams } from "../src/simulation/road";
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
/** The example project's saved documents, by drawing kind. */
function exampleDocs(): Record<string, unknown> {
  const f = unzip(
    join(__dirname, "..", "..", "..", "examples", "projects", "damascus-tram-and-bus-network.mslab"),
  );
  const docs: Record<string, unknown> = {};
  for (const [k, v] of f)
    if (k.startsWith("data/") && k.endsWith(".json"))
      docs[k.slice(5, -5)] = (JSON.parse(v.toString("utf8")) as { doc: unknown }).doc;
  return docs;
}

const ASK = { from_s: 7 * 3600, to_s: 9 * 3600, warmup_s: 1800, seed: 1, conflicts: false };

/** Data calls answered without a network: nobody lives anywhere, no buildings, no places. */
const offline = (calls: string[]) => async (name: string) => {
  calls.push(name);
  if (name === "population") return { year: 2020, populations: {}, failed: 0, reasons: [], source: "test" };
  if (name === "indicators") return null;
  return [];
};

type Built = {
  params: unknown;
  scenario: { lines: { name: string }[]; depots?: unknown[] };
  skipped: unknown[];
  unknownLines: string[];
};

// The bundle is built by `pnpm --filter @mobsimlab/web build:runs` (CI builds it before the tests).
describe.skipIf(!projectRunsBuilt())(
  "a project's road run built on the server, as the Simulator tab builds it",
  () => {
    it("runs every street line with its depots, asking the API for the ridership estimate's data", async () => {
      const calls: string[] = [];
      const r = await buildInThread<Built>("roadRun", [exampleDocs(), [], null, ASK], offline(calls));
      expect(r.scenario.lines.length).toBe(8);
      expect(r.scenario.depots?.length).toBe(4);
      expect(r.skipped).toEqual([]);
      expect(roadParams.safeParse(r.params).success).toBe(true);
      expect(roadScenario.safeParse(r.scenario).success).toBe(true);
      // The station catchments of the ridership estimate: buildings, places and population, as the page asks.
      expect(new Set(calls)).toEqual(new Set(["buildingTile", "placeTile", "population"]));
    }, 120_000);

    it("runs only the lines asked for, and names the ones the project does not have", async () => {
      const docs = exampleDocs();
      const lines = (docs["street-lines"] as { lines: { id?: string }[] }).lines;
      const key = lines[0]!.id ?? "#0";
      const r = await buildInThread<Built>(
        "roadRun",
        [docs, [], null, { ...ASK, lines: [key, "no-such-line"] }],
        offline([]),
      );
      expect(r.scenario.lines.length).toBe(1);
      expect(r.unknownLines).toEqual(["no-such-line"]);
    }, 120_000);
  },
);
