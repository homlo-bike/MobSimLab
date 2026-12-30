import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync, inflateRawSync } from "node:zlib";
import { BadRequestException } from "@nestjs/common";
import { format, resolveConfig } from "prettier";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ProjectRunsService } from "../src/simulation/project-runs";
import { changedSinceRun } from "../src/simulation/project-runs/tables";
import { runSource } from "../src/agents/extras.tools";

/**
 * The API side of the project runs bundle, pinned before it is split into parts (refactor lane A): what each
 * public method of ProjectRunsService hands the bundle's thread (the function, the drawings by kind and the other
 * arguments), which drawings it reads and saves from which version, how it answers the thread's data calls, and
 * how it reports a failed build. The thread is a fake: no bundle or WebAssembly is needed.
 */

/** What the fake thread does with one build: its result, or a throw for the thread's error. */
type Script = (
  fn: string,
  args: unknown[],
  call: (name: string, args: unknown[]) => Promise<unknown>,
) => unknown;

const threads: { fn: string; args: unknown[] }[] = [];
let script: Script = () => null;

vi.mock("node:worker_threads", async (orig) => {
  const real = await orig<typeof import("node:worker_threads")>();
  class FakeWorker extends EventEmitter {
    private next = 1;
    private readonly asked = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
    constructor(_code: string, opts: { workerData: { fn: string; args: unknown[] } }) {
      super();
      const { fn, args } = opts.workerData;
      threads.push({ fn, args });
      const call = (name: string, a: unknown[]) =>
        new Promise<unknown>((resolve, reject) => {
          const id = this.next++;
          this.asked.set(id, { resolve, reject });
          this.emit("message", { call: id, name, args: a });
        });
      setImmediate(() => {
        Promise.resolve()
          .then(() => script(fn, args, call))
          .then(
            (done) => this.emit("message", { done }),
            (e: unknown) => this.emit("message", { error: e instanceof Error ? e.message : String(e) }),
          );
      });
    }
    postMessage(m: { call: number; value?: unknown; error?: string }): void {
      const w = this.asked.get(m.call);
      if (!w) return;
      this.asked.delete(m.call);
      if (m.error !== undefined) w.reject(new Error(m.error));
      else w.resolve(m.value);
    }
    terminate(): Promise<number> {
      return Promise.resolve(0);
    }
  }
  return { ...real, default: { ...real, Worker: FakeWorker }, Worker: FakeWorker };
});

/** Purpose: the files of a zip (the example .mslab project), by name. */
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

/** The example project's saved documents, by drawing kind, each with a version of its own. */
const EXAMPLE: Record<string, { doc: unknown; version: number; updatedAt: string }> = {};
{
  const f = unzip(
    join(__dirname, "..", "..", "..", "examples", "projects", "damascus-tram-and-bus-network.mslab"),
  );
  let v = 10;
  for (const [k, b] of [...f].sort(([a], [c]) => a.localeCompare(c)))
    if (k.startsWith("data/") && k.endsWith(".json"))
      EXAMPLE[k.slice(5, -5)] = {
        doc: (JSON.parse(b.toString("utf8")) as { doc: unknown }).doc,
        version: v++,
        updatedAt: "2026-12-20T08:00:00.000Z",
      };
}
const VERSION = (kind: string) => EXAMPLE[kind]!.version;
/** Purpose: a value as JSON written the way the repository's Prettier writes .json files, for a file snapshot. */
const asJson = async (v: unknown) =>
  format(JSON.stringify(v), { ...(await resolveConfig(__filename)), parser: "json" });

const ACTOR = { userId: "u1", role: "user", ipHash: null, requestId: null } as never;

/** Purpose: a value as the snapshot shows it: the example's documents by name, long texts and bytes cut short. */
function shown(v: unknown, depth = 0): unknown {
  if (v === ACTOR) return "<actor>";
  for (const [k, d] of Object.entries(EXAMPLE)) if (v === d.doc) return `<${k} doc>`;
  if (v instanceof Uint8Array || Buffer.isBuffer(v)) return `<${v.length} bytes>`;
  if (typeof v === "string") return v.length > 200 ? `<text of ${v.length}>` : v;
  if (Array.isArray(v)) return depth > 6 ? "<array>" : v.map((x) => shown(x, depth + 1));
  if (v && typeof v === "object")
    return depth > 6
      ? "<object>"
      : Object.fromEntries(Object.entries(v).map(([k, x]) => [k, shown(x, depth + 1)]));
  return v;
}

const P = "p1";

/** The services ProjectRunsService calls, as fakes that note each call. */
function fakes() {
  const log: unknown[][] = [];
  const note =
    <T>(name: string, answer: (...a: unknown[]) => T) =>
    (...a: unknown[]) => {
      log.push([name, ...a.map((x) => shown(x))]);
      return answer(...a);
    };
  const projects = {
    get: note("projects.get", async () => ({ id: P, name: "Damascus", modes: ["bus", "tram"] })),
    access: note("projects.access", async () => undefined),
    drawings: note("projects.drawings", async (_a, _p, only?: unknown) =>
      only ? { [only as string]: EXAMPLE[only as string] } : { ...EXAMPLE },
    ),
    // The saved document by its hash: it is the bundle's document after the drawing kind's schema.
    saveDrawing: async (a: unknown, p: unknown, kind: unknown, doc: unknown, base?: unknown) => {
      const hash = createHash("sha256").update(JSON.stringify(doc)).digest("hex").slice(0, 16);
      log.push(["projects.saveDrawing", shown(a), p, kind, `<doc ${hash}>`, base]);
      return { version: ((base as number | null) ?? 0) + 1, updatedAt: "2026-12-23T09:00:00.000Z" };
    },
  };
  const run = {
    id: "r1",
    kind: "road",
    status: "done",
    params: { from_s: 25_200, to_s: 32_400 },
    result: { lines: [] },
  };
  const runs = {
    get: note("runs.get", async () => run),
    replay: note("runs.replay", async () => gzipSync(Buffer.from(JSON.stringify({ version: 1, frames: 0 })))),
    roadScenario: note("runs.roadScenario", async () => JSON.stringify({ lines: [] })),
    latestRidership: note("runs.latestRidership", async () => ({
      id: "d1",
      finishedAt: null,
      status: "done",
      result: {},
      scenario: "2030 network",
      chosen: true,
    })),
  };
  const benefits = {
    indicators: note("benefits.indicators", async () => ({ gdp: 1 })),
    population: note("benefits.population", async () => ({ year: 2020, populations: {} })),
    areasAt: note("benefits.areasAt", async () => [{ name: "Damascus" }]),
  };
  const streets = {
    water: note("streets.water", async () => JSON.stringify({ areas: [] })),
    waterCrossings: note("streets.waterCrossings", async () => JSON.stringify({ crossings: [] })),
    railAreaWithImport: note("streets.railAreaWithImport", async () => ({ ways: [] })),
    keptTile: note("streets.keptTile", async () => ({ streets: [] })),
    buildingTile: note("streets.buildingTile", async () => JSON.stringify({ buildings: [{ id: 1 }] })),
    placeTile: note("streets.placeTile", async () => JSON.stringify({ places: [{ id: 2 }] })),
  };
  const plugins = { forProject: note("plugins.forProject", async () => ["cable-car"]) };
  const details = { isMain: note("details.isMain", async (_p, x: unknown) => x === 9) };
  const economy = {
    countryAt: note("economy.countryAt", async () => ({ iso2: "SY", name: "Syria" })),
    economy: note("economy.economy", async () => ({ currency: "SYP" })),
    appraisalFacts: note("economy.appraisalFacts", async () => ({ grid: null })),
  };
  const terrain = {
    points: note("terrain.points", async (pts: unknown) => (pts as unknown[]).map(() => 700)),
    tileHeights: note("terrain.tileHeights", async () => [{ key: "t", heights: [1] }]),
    keptTileKeys: note("terrain.keptTileKeys", () => ["700/5090"]),
    profilesWithSources: note("terrain.profilesWithSources", async () => ({
      profiles: [[{ distM: 0 }, { distM: 120 }]],
    })),
    buildings: note("terrain.buildings", async () => [[{ id: 3 }]]),
  };
  const gebco = { depths: note("gebco.depths", async (pts: unknown) => (pts as unknown[]).map(() => -12)) };
  const people = { gridFor: note("people.gridFor", async () => ({ cells: [] })) };
  const results = {
    set: note("results.set", async () => ({ computedAt: new Date("2026-12-23T09:30:00.000Z") })),
  };
  return {
    log,
    projects,
    runs,
    benefits,
    streets,
    plugins,
    details,
    economy,
    terrain,
    gebco,
    people,
    results,
  };
}

function service(f: ReturnType<typeof fakes>) {
  return new ProjectRunsService(
    f.projects as never,
    f.runs as never,
    f.benefits as never,
    f.streets as never,
    f.plugins as never,
    undefined,
    f.details as never,
    f.economy as never,
    f.terrain as never,
    undefined,
    undefined,
    f.results as never,
    f.gebco as never,
    f.people as never,
  );
}

/** What the fake thread gives back for each of the bundle's functions: enough for the service to go on. */
function answer(fn: string, args: unknown[]): unknown {
  const docs = (args[0] ?? {}) as Record<string, unknown>;
  switch (fn) {
    case "streetLineChange":
      return { doc: docs["street-lines"], line: { id: "L1" }, checks: [], unrouted: [] };
    case "fleetEdit":
    case "schematicEdit":
    case "pluginLineEdit":
    case "projectPreferences": {
      const kind = (
        { fleetEdit: "fleet", schematicEdit: "schematic", pluginLineEdit: "plugin-lines" } as Record<
          string,
          string
        >
      )[fn];
      return { doc: kind ? (docs[kind] ?? null) : docs.preferences, said: fn };
    }
    case "signalCorridors":
      return { doc: null, corridors: [] };
    case "depotEdit":
      return { doc: docs.depots, depots: [{ id: "D1" }], layout_issues: ["tight"] };
    case "tableSettings":
      return { kind: null, doc: null, costs: { country: null } };
    case "railwayEdit":
      return {
        doc: docs.railway,
        made: "S1",
        summary: "added",
        findings: [],
        line_problems: [],
        terrain: null,
      };
    case "scenarioEdit":
      return { scenarios: [], base: null, save: {} };
    case "railwayPublish":
      return { timetable: docs["rail-timetable"] ?? null, lines: [], findings: [], error: null };
    case "fileImport":
      return { target: "preferences", doc: docs.preferences, notes: [], read: { rows: 1 } };
    case "streetLayout":
      return (args[1] as { action: string }).action === "read"
        ? { streets: [] }
        : { target: "preferences", doc: docs.preferences, street: { id: "s" } };
    case "noiseMap":
      return { saved: "{}", inputs: "in", summary: { lden: 55 } };
    case "gisExport":
    case "alignmentExport":
    case "timetableExport":
    case "demandZonesExport":
    case "roadParquet":
      return {
        name: `${fn}.bin`,
        type: "application/octet-stream",
        data: new Uint8Array([1, 2, 3]),
        note: null,
      };
    case "schematicMap":
      return { name: "map.svg", type: "image/svg+xml", data: "<svg/>", note: null };
    case "scenarioComparison":
      return {
        designs: [
          { id: "default", name: "Default", kind: "scenario", base: true, demandRidership: true },
          { id: "c1", name: "Old copy", kind: "copy", base: false, demandRidership: false },
        ],
        currency: "SYP",
        rate: 1,
        notes: [],
      };
    case "otherProjectSnapshot":
      return { snapshot: { lines: [] }, counts: { lines: 0 } };
    default:
      return { built: fn };
  }
}

let dir: string;
const env = process.env.MOBSIMLAB_WASM_DIR;
beforeAll(() => {
  // The service looks for the bundle before it starts a thread.
  dir = mkdtempSync(join(tmpdir(), "project-runs-"));
  mkdirSync(join(dir, "project-runs"));
  writeFileSync(join(dir, "project-runs", "project-runs.mjs"), "");
  process.env.MOBSIMLAB_WASM_DIR = dir;
});
afterAll(() => {
  if (env === undefined) delete process.env.MOBSIMLAB_WASM_DIR;
  else process.env.MOBSIMLAB_WASM_DIR = env;
  rmSync(dir, { recursive: true, force: true });
});
beforeEach(() => {
  threads.length = 0;
  script = (fn, args) => answer(fn, args);
});

type Svc = InstanceType<typeof ProjectRunsService>;

/** Every public method, called as the agent tools call it. */
const CALLS: [string, (s: Svc) => Promise<unknown>][] = [
  [
    "roadRun",
    (s) => s.roadRun(ACTOR, P, { from_s: 25_200, to_s: 32_400, warmup_s: 900, seed: 1, conflicts: false }),
  ],
  ["costTables", (s) => s.costTables(ACTOR, P)],
  ["scenarioComparison", (s) => s.scenarioComparison(ACTOR, P)],
  ["benefitTables", (s) => s.benefitTables(ACTOR, P)],
  ["networkTables", (s) => s.networkTables(ACTOR, P)],
  ["fareTables", (s) => s.fareTables(ACTOR, P)],
  ["appraisalTables", (s) => s.appraisalTables(ACTOR, P)],
  ["fitReport", (s) => s.fitReport(ACTOR, P)],
  ["gisExport", (s) => s.gisExport(ACTOR, P, "kml")],
  ["alignmentExport", (s) => s.alignmentExport(ACTOR, P, "landxml")],
  [
    "timetableExport",
    (s) =>
      s.timetableExport(ACTOR, P, "gtfs", { agencyUrl: "https://example.org", timezone: "Asia/Damascus" }),
  ],
  ["demandZonesExport", (s) => s.demandZonesExport(ACTOR, P)],
  ["roadParquet", (s) => s.roadParquet(ACTOR, P, "r1")],
  ["schematicMap", (s) => s.schematicMap(ACTOR, P, { line: null, format: "svg" })],
  [
    "streetLineChange",
    (s) =>
      s.streetLineChange(ACTOR, P, { action: "change", line: "L1", headwayMin: 10 }, VERSION("street-lines")),
  ],
  ["fleetEdit read", (s) => s.fleetEdit(ACTOR, P, { action: "read" }, null)],
  ["noiseMap", (s) => s.noiseMap(ACTOR, P, { level: "simulated", run_ids: ["r1", ""] })],
  [
    "pluginLineEdit",
    (s) => s.pluginLineEdit(ACTOR, P, { action: "change", line: "c1" }, VERSION("plugin-lines")),
  ],
  ["pluginLineEdit zone", (s) => s.pluginLineEdit(ACTOR, P, { action: "zone" }, null)],
  ["otherProjectSnapshot", (s) => s.otherProjectSnapshot(ACTOR, "p2")],
  ["tableSettings read", (s) => s.tableSettings(ACTOR, P, { action: "read" }, null)],
  ["schematicEdit", (s) => s.schematicEdit(ACTOR, P, { action: "move" }, VERSION("schematic"))],
  ["projectPreferences", (s) => s.projectPreferences(ACTOR, P, { action: "set" }, VERSION("preferences"))],
  ["signalCorridors read", (s) => s.signalCorridors(ACTOR, P, { action: "read" }, null)],
  ["depotEdit", (s) => s.depotEdit(ACTOR, P, { action: "layout", depot: "D1" }, VERSION("depots"))],
  ["railwayEdit", (s) => s.railwayEdit(ACTOR, P, { action: "add_station" }, VERSION("railway"))],
  ["projectScenarios", (s) => s.projectScenarios(ACTOR, P, { action: "list" })],
  ["railwayExisting", (s) => s.railwayExisting(ACTOR, P, { limit: 5 })],
  ["railwayPins", (s) => s.railwayPins(ACTOR, P, { note: "the railway to save, not the saved one" })],
  ["railwayChecks", (s) => s.railwayChecks(ACTOR, P, "stage-2", { from: 0, count: 10 } as never)],
  [
    "railwayCornerMoves",
    (s) => s.railwayCornerMoves(ACTOR, P, { scenario: "stage-2", tracks: [3], max_move_m: 30 }),
  ],
  ["designChecks", (s) => s.designChecks(ACTOR, P, { parts: ["street"], line: "L1" })],
  ["railwayPublish", (s) => s.railwayPublish(ACTOR, P, VERSION("railway"), "stage-2")],
  ["fileImport", (s) => s.fileImport(ACTOR, P, { kind: "vehicles", file: "abc" })],
  [
    "streetLayoutRead",
    (s) => s.streetLayoutRead(ACTOR, P, { action: "read", bbox: [36.2, 33.4, 36.3, 33.5] }),
  ],
  [
    "mapView",
    (s) =>
      s.mapView(ACTOR, P, {
        bbox: [36.2, 33.4, 36.3, 33.5],
        width: 800,
        height: 600,
        streets: true,
        aerial: false,
        labels: true,
      }),
  ],
  ["streetLayoutChange", (s) => s.streetLayoutChange(ACTOR, P, { action: "set_street", street: "s" })],
  ["calendarRun", (s) => s.calendarRun(ACTOR, P, { mode: "date", date: "2027-03-01" })],
  ["demandRun", (s) => s.demandRun(ACTOR, P)],
];

describe("the project runs service's contract with the bundle", () => {
  it("hands each method's drawings and asks to the bundle's function, and saves what it gives back", async () => {
    const seen: Record<string, unknown> = {};
    for (const [name, call] of CALLS) {
      const f = fakes();
      threads.length = 0;
      const out = await call(service(f));
      seen[name] = {
        threads: threads.map((t) => ({ fn: t.fn, args: shown(t.args) })),
        calls: f.log,
        out: shown(out),
      };
    }
    // Every public method of the service is in the list above.
    const methods = Object.getOwnPropertyNames(ProjectRunsService.prototype).filter(
      (m) =>
        m !== "constructor" &&
        !["keptFact", "data", "areaCountry", "simulatedRidership", "testArchive", "exportOf"].includes(m),
    );
    expect(new Set(CALLS.map(([n]) => n.split(" ")[0]))).toEqual(new Set(methods));
    await expect(await asJson(seen)).toMatchFileSnapshot(
      "./__snapshots__/project-runs-service-contract.json",
    );
  });

  it("answers the thread's data calls from the API's services", async () => {
    const asks: [string, unknown[]][] = [
      ["indicators", ["SY"]],
      ["countryAt", [[36.3, 33.5]]],
      ["economy", ["SY", 2024]],
      ["appraisal", ["SY"]],
      [
        "heights",
        [
          [
            [36.3, 33.5],
            [36.31, 33.5],
          ],
        ],
      ],
      ["terrainTiles", [[{ key: "t" }]]],
      ["terrainTilesKept", []],
      ["water", [[36.2, 33.4, 36.3, 33.5]]],
      ["waterCrossings", [[36.2, 33.4, 36.3, 33.5]]],
      [
        "profiles",
        [
          [
            [
              [36.3, 33.5],
              [36.31, 33.5],
            ],
          ],
          20,
          true,
        ],
      ],
      [
        "profiles",
        [
          [
            [
              [36.3, 33.5],
              [36.31, 33.5],
            ],
          ],
          20,
          false,
        ],
      ],
      [
        "depths",
        [
          [
            [35.5, 33.9],
            [35.5, 33.9],
          ],
        ],
      ],
      ["populationGrid", [[36.2, 33.4, 36.3, 33.5]]],
      ["railArea", []],
      ["streetTile", [4, 5]],
      ["population", [[{ id: "z", ring: [] }]]],
      ["buildingTile", [4, 5]],
      ["buildingTile", [9, 5]],
      ["placeTile", [4, 5]],
      ["osmAreas", [[36.3, 33.5]]],
    ];
    const f = fakes();
    const got: unknown[] = [];
    script = async (_fn, _args, call) => {
      for (const [name, a] of asks) got.push({ name, answer: await call(name, a) });
      got.push({ name: "nope", error: await call("nope", []).catch((e: Error) => e.message) });
      return { built: true };
    };
    await service(f).costTables(ACTOR, P);
    await expect(await asJson({ got, calls: f.log })).toMatchFileSnapshot(
      "./__snapshots__/project-runs-service-data.json",
    );
  });

  it("says which service is missing when a data call needs one", async () => {
    const f = fakes();
    const bare = new ProjectRunsService(
      f.projects as never,
      f.runs as never,
      f.benefits as never,
      f.streets as never,
      f.plugins as never,
    );
    const errors: Record<string, string> = {};
    script = async (_fn, _args, call) => {
      for (const name of [
        "countryAt",
        "economy",
        "appraisal",
        "heights",
        "terrainTiles",
        "profiles",
        "depths",
        "populationGrid",
      ])
        errors[name] = await call(name, name === "depths" ? [[[35.5, 33.9]]] : [[36.3, 33.5], 1]).then(
          () => "answered",
          (e: Error) => e.message,
        );
      return null;
    };
    await bare.costTables(ACTOR, P);
    expect(errors).toEqual({
      countryAt: "country look-up is not available",
      economy: "country figures are not available",
      appraisal: "country figures are not available",
      heights: "terrain heights are not available",
      terrainTiles: "terrain heights are not available",
      profiles: "terrain heights are not available",
      depths: "water depths are turned off on this instance",
      populationGrid: "population data is not available",
    });
  });

  it("names the run the tables' riders come from, and none when the formulas gave them (provenance)", async () => {
    const run = { run_id: "d1", finished_at: null, scenario: "2030 network", chosen_in_sim_lab: true };
    script = (fn) =>
      fn === "networkTables"
        ? { benefits: { demandRidership: true } }
        : { demandRidership: fn !== "fareTables" };
    const s = service(fakes());
    expect((await s.benefitTables(ACTOR, P)).ridershipRun).toEqual(run);
    expect((await s.networkTables(ACTOR, P)).ridershipRun).toEqual(run);
    expect((await s.appraisalTables(ACTOR, P)).ridershipRun).toEqual(run);
    expect((await s.fareTables(ACTOR, P)).ridershipRun).toBeNull();
  });

  it("reads each scenario's own run for the comparison, and says whether it is out of date or missing", async () => {
    const f = fakes();
    const scenarios = {
      doc: { base: "now", list: [{ id: "now" }, { id: "y2030" }, { id: "y2040" }], scenarios: [] },
      version: 5,
      updatedAt: "2026-12-20T08:00:00.000Z",
    };
    f.projects.drawings = async () => ({ ...EXAMPLE, scenarios });
    // The run each scenario reads: "now" ran on the parts saved now, "y2030" before the railway was saved
    // again, and "y2040" never ran.
    const kept = (railway: number) =>
      Object.entries(EXAMPLE).map(([kind, d]) => ({
        kind,
        version: kind === "railway" ? railway : d.version,
      }));
    const asked: unknown[] = [];
    f.runs.latestRidership = (async (_a: unknown, _p: unknown, scenario?: string) => {
      asked.push(scenario);
      if (scenario === "y2040") return null;
      return {
        id: `run-${scenario}`,
        finishedAt: "2026-12-27T10:00:00.000Z",
        status: "done",
        result: { transit: {}, zones: [] },
        scenario: scenario === "now" ? "Today" : "2030 network",
        chosen: scenario === "y2030",
        drawings: kept(scenario === "now" ? VERSION("railway") : VERSION("railway") - 1),
      };
    }) as never;
    script = (fn, args) => {
      expect(fn).toBe("scenarioComparison");
      // Each scenario's run goes to the bundle by its id, with the riders only.
      expect(Object.keys(args[3] as object)).toEqual(["now", "y2030", "y2040"]);
      expect((args[3] as Record<string, unknown>).y2040).toBeNull();
      expect(Object.keys((args[3] as Record<string, object>).now!).sort()).toEqual([
        "finishedAt",
        "id",
        "result",
        "status",
      ]);
      return {
        designs: [
          { id: "now", name: "Today", kind: "scenario", base: true, demandRidership: true },
          { id: "y2030", name: "2030", kind: "scenario", base: false, demandRidership: true },
          { id: "y2040", name: "2040", kind: "scenario", base: false, demandRidership: false },
          { id: "c1", name: "Old copy", kind: "copy", base: false, demandRidership: false },
        ],
        currency: "SYP",
        rate: 1,
        notes: [],
      };
    };
    const c = await service(f).scenarioComparison(ACTOR, P);
    expect(asked).toEqual(["now", "y2030", "y2040"]);
    const [now, y2030, y2040, copy] = c.designs;
    expect(now!.source).toEqual({
      state: "up_to_date",
      run: {
        run_id: "run-now",
        finished_at: "2026-12-27T10:00:00.000Z",
        scenario: "Today",
        chosen_in_sim_lab: false,
        changed_since: [],
      },
      riders_from_run: true,
    });
    expect(y2030!.source).toMatchObject({
      state: "out_of_date",
      run: { run_id: "run-y2030", chosen_in_sim_lab: true, changed_since: ["railway"] },
    });
    expect(y2040!.source).toEqual({ state: "missing", run: null, riders_from_run: false });
    // A copy saved before scenarios has no runs.
    expect(copy!.source).toBeUndefined();
  });

  it("says a run from before run records cannot be dated, and when its riders were not read", async () => {
    const f = fakes();
    // The fake run kept no record (no `drawings`).
    script = () => ({
      designs: [{ id: "default", name: "Default", kind: "scenario", base: true, demandRidership: false }],
      currency: "SYP",
      rate: 1,
      notes: [],
    });
    const [d] = (await service(f).scenarioComparison(ACTOR, P)).designs;
    expect(d!.source).toMatchObject({ state: "unknown", run: { run_id: "d1" }, riders_from_run: false });
    expect(runSource(d!.source)).toEqual({
      state: "unknown",
      run_id: "d1",
      finished_at: null,
      chosen_in_sim_lab: true,
      note: "the run's riders were not read: the design has no service",
    });
    expect(runSource(undefined)).toMatchObject({ state: "missing" });
  });

  it("tells a run it cannot date from one whose parts changed, part by part", () => {
    const now = { railway: { version: 4 }, preferences: { version: 2 }, scenarios: { version: 9 } };
    // A run from before runs kept their record.
    expect(changedSinceRun(null, now)).toBeNull();
    // The list of scenarios and the published timetable do not count; a part saved first since the run does.
    expect(
      changedSinceRun(
        [
          { kind: "railway", version: 4 },
          { kind: "preferences", version: 2 },
          { kind: "scenarios", version: 1 },
          { kind: "rail-timetable", version: 1 },
        ],
        now,
      ),
    ).toEqual([]);
    expect(changedSinceRun([{ kind: "railway", version: 3 }], now)).toEqual(["railway", "preferences"]);
    // A part deleted since the run counts too.
    expect(
      changedSinceRun(
        [
          { kind: "railway", version: 4 },
          { kind: "preferences", version: 2 },
          { kind: "fleet", version: 7 },
        ],
        now,
      ),
    ).toEqual(["fleet"]);
  });

  it("turns a failed build into a 400 that says what failed, and a missing bundle into a 503", async () => {
    script = () => {
      throw new Error("no lines to run");
    };
    const f = fakes();
    await expect(service(f).costTables(ACTOR, P)).rejects.toThrow(
      new BadRequestException("the cost estimate could not be worked out: no lines to run"),
    );
    await expect(service(f).railwayEdit(ACTOR, P, { action: "x" }, VERSION("railway"))).rejects.toThrow(
      "the railway could not be changed: no lines to run",
    );
    await expect(service(f).projectScenarios(ACTOR, P, { action: "list" })).rejects.toThrow(
      /^no lines to run$/,
    );
    process.env.MOBSIMLAB_WASM_DIR = join(dir, "missing");
    try {
      await expect(service(f).costTables(ACTOR, P)).rejects.toMatchObject({ status: 503 });
      await expect(
        service(f).railwayEdit(ACTOR, P, { action: "x" }, VERSION("railway")),
      ).rejects.toMatchObject({
        status: 503,
      });
    } finally {
      process.env.MOBSIMLAB_WASM_DIR = dir;
    }
  });

  it("refuses a change from an older version with 409, before the bundle runs", async () => {
    const changes: [string, (s: Svc) => Promise<unknown>][] = [
      ["streetLineChange", (s) => s.streetLineChange(ACTOR, P, { action: "remove", line: "L1" }, 1)],
      ["fleetEdit", (s) => s.fleetEdit(ACTOR, P, { action: "add" }, 1)],
      ["pluginLineEdit", (s) => s.pluginLineEdit(ACTOR, P, { action: "remove" }, 1)],
      ["schematicEdit", (s) => s.schematicEdit(ACTOR, P, { action: "move" }, 1)],
      ["projectPreferences", (s) => s.projectPreferences(ACTOR, P, { action: "set" }, 1)],
      ["signalCorridors", (s) => s.signalCorridors(ACTOR, P, { action: "add" }, 1)],
      ["depotEdit", (s) => s.depotEdit(ACTOR, P, { action: "add" }, 1)],
      ["railwayEdit", (s) => s.railwayEdit(ACTOR, P, { action: "add" }, 1)],
      ["railwayPublish", (s) => s.railwayPublish(ACTOR, P, 1)],
      ["tableSettings", (s) => s.tableSettings(ACTOR, P, { action: "set", table: "costs" }, 1)],
    ];
    for (const [name, call] of changes) {
      const f = fakes();
      threads.length = 0;
      const e = await call(service(f)).then(
        () => null,
        (x: { status?: number }) => x,
      );
      expect(e, name).toMatchObject({ status: 409 });
      expect(threads, name).toEqual([]);
      expect(
        f.log.some(([n]) => n === "projects.saveDrawing"),
        name,
      ).toBe(false);
    }
  });

  it("refuses a second railway change or publication of a project at once with 429, before it loads anything", async () => {
    const f = fakes();
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    script = async (fn, args) => {
      if (fn === "railwayEdit") await held;
      return answer(fn, args);
    };
    threads.length = 0;
    const first = service(f).railwayEdit(ACTOR, P, { action: "accept_findings" }, VERSION("railway"));
    // The first has the project's railway once its access check passed.
    await vi.waitFor(() => expect(threads.map((t) => t.fn)).toEqual(["railwayEdit"]));
    const reads = f.log.filter(([n]) => n === "projects.drawings").length;
    for (const second of [
      () => service(f).railwayEdit(ACTOR, P, { action: "accept_findings" }, VERSION("railway")),
      () => service(f).railwayPublish(ACTOR, P, VERSION("railway")),
    ]) {
      const e = await second().then(
        () => null,
        (x: { status?: number; message?: string }) => x,
      );
      expect(e).toMatchObject({ status: 429 });
      expect(e?.message).toMatch(
        /^nothing was done: a railway change of this project's railway started \d+ s ago/,
      );
    }
    // Neither loaded the railway nor built it.
    expect(f.log.filter(([n]) => n === "projects.drawings").length).toBe(reads);
    expect(threads.map((t) => t.fn)).toEqual(["railwayEdit"]);
    release();
    await expect(first).resolves.toMatchObject({ version: expect.any(Number) });
    // Once the first has answered, the project's railway is free again, also after a refused or failed write.
    await expect(service(f).railwayPublish(ACTOR, P, VERSION("railway"))).resolves.toBeDefined();
    script = () => {
      throw new Error("no lines to run");
    };
    await expect(service(f).railwayEdit(ACTOR, P, { action: "x" }, VERSION("railway"))).rejects.toThrow(
      "the railway could not be changed",
    );
    script = answer;
    await expect(
      service(f).railwayEdit(ACTOR, P, { action: "add" }, VERSION("railway")),
    ).resolves.toBeDefined();
  });

  it("asks for edit access before a change, and not for a read", async () => {
    const f = fakes();
    await service(f).fleetEdit(ACTOR, P, { action: "read" }, null);
    await service(f).depotEdit(ACTOR, P, { action: "read" }, null);
    await service(f).tableSettings(ACTOR, P, { action: "read" }, null);
    await service(f).projectScenarios(ACTOR, P, { action: "list" });
    expect(f.log.filter(([n]) => n === "projects.access")).toEqual([]);
    threads.length = 0;
    f.projects.access = vi.fn(async () => {
      throw new Error("not an editor");
    });
    await expect(service(f).fleetEdit(ACTOR, P, { action: "add" }, null)).rejects.toThrow("not an editor");
    await expect(service(f).noiseMap(ACTOR, P, { level: "sketch" })).rejects.toThrow("not an editor");
    expect(threads).toEqual([]);
  });

  it("routes and checks a street line on a dry run, and saves nothing", async () => {
    const f = fakes();
    const r = await service(f).streetLineChange(ACTOR, P, { action: "change", line: "L1" }, null, true);
    expect(r).toMatchObject({ version: VERSION("street-lines"), line: { id: "L1" } });
    expect(f.log.some(([n]) => n === "projects.saveDrawing")).toBe(false);
  });

  it("checks a railway change on a dry run against the railway as saved now, and saves nothing", async () => {
    const f = fakes();
    threads.length = 0;
    script = (fn, args) => ({
      ...(answer(fn, args) as object),
      check: { errors_before: 3, errors_after: 2 },
    });
    // An older version than the saved one: a dry run checks on what is saved now instead of refusing.
    const r = await service(f).railwayEdit(ACTOR, P, { action: "batch" }, VERSION("railway") - 2, true);
    expect(r).toMatchObject({
      version: VERSION("railway"),
      dry_run: true,
      check: { errors_before: 3, errors_after: 2 },
    });
    expect(f.log.some(([n]) => n === "projects.saveDrawing")).toBe(false);
    expect(threads.map((t) => t.fn)).toEqual(["railwayEdit"]);
    expect((threads[0]!.args[2] as { check?: boolean }).check).toBe(true);
  });

  it("does not save a railway change that changes nothing, nor a publish that failed", async () => {
    const f = fakes();
    script = (fn, args) =>
      fn === "railwayEdit"
        ? { ...(answer(fn, args) as object), made: null }
        : { timetable: null, lines: [], findings: [], error: "no service lines" };
    const edit = await service(f).railwayEdit(ACTOR, P, { action: "join" }, VERSION("railway"));
    const pub = await service(f).railwayPublish(ACTOR, P, VERSION("railway"));
    expect(edit).toEqual({
      version: VERSION("railway"),
      updatedAt: "2026-12-20T08:00:00.000Z",
      unchanged: true,
      made: null,
      summary: "added",
      findings: [],
      line_problems: [],
      terrain: null,
    });
    expect(pub).toEqual({
      lines: [],
      findings: [],
      error: "no service lines",
      version: null,
      updatedAt: null,
      trips: 0,
    });
    expect(f.log.some(([n]) => n === "projects.saveDrawing")).toBe(false);
  });

  it("refuses a road run's tables before it has finished, and a simulated noise map without a run", async () => {
    const f = fakes();
    f.runs.get = vi.fn(async () => ({
      id: "r1",
      kind: "road",
      status: "running",
      params: {},
      result: null,
    })) as never;
    await expect(service(f).roadParquet(ACTOR, P, "r1")).rejects.toThrow(
      "the road run is running: only a finished run has tables to download",
    );
    f.runs.get = vi.fn(async () => ({
      id: "r1",
      kind: "rail",
      status: "done",
      params: {},
      result: {},
    })) as never;
    await expect(service(f).roadParquet(ACTOR, P, "r1")).rejects.toThrow("no such road run");
    await expect(service(f).noiseMap(ACTOR, P, { level: "simulated" })).rejects.toThrow(
      /the simulated level needs a finished road run/,
    );
    expect(threads).toEqual([]);
  });

  it("refuses a table that is not one of the Tables tab's settings", async () => {
    const f = fakes();
    await expect(
      service(f).tableSettings(ACTOR, P, { action: "set", table: "railway" }, null),
    ).rejects.toThrow("no table railway");
  });
});
