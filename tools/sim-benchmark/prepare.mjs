#!/usr/bin/env node
/**
 * The page's half of a full Run in Sim Lab, timed step by step: what the Test tab works out before it sends the
 * simulation (the Tables tab's figures, each day type's rail service, the drawn railway for the worker, the
 * calendar plan, and the street lines' scenario of the street peaks). It runs the same code the page runs, from
 * the project runs bundle (apps/web/src/server/projectRuns.ts, built with `pnpm --filter @mobsimlab/web
 * build:runs`), on the main thread and offline: flat ground, one country, 2,000 people per area, no buildings,
 * places or street tiles.
 *
 * Usage: node tools/sim-benchmark/prepare.mjs <out dir> [syria-n1|damascus ...]
 * Writes <out dir>/<fixture>.input.json (the simulation as the page sends it, for run.py) and
 * <out dir>/<fixture>.prepare.json (the timings, ms, and sizes, bytes).
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath, pathToFileURL } from "node:url";
import { inflateRawSync } from "node:zlib";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const BUNDLE_DIR = process.env.MOBSIMLAB_WASM_DIR
  ? join(process.env.MOBSIMLAB_WASM_DIR, "project-runs")
  : join(ROOT, "apps/api/wasm/project-runs");

const H = 3600;
/** As the Test tab has them (features/capacity/loadPlans.ts PERIODS, sim-lab/SimLabTest.tsx STREET_PEAKS). */
const PERIODS = [
  { id: "am", from_s: 7 * H, to_s: 9 * H },
  { id: "midday", from_s: 11 * H, to_s: 13 * H },
  { id: "pm", from_s: 16 * H, to_s: 18 * H },
  { id: "evening", from_s: 20 * H, to_s: 22 * H },
];
const STREET_PEAKS = [
  { id: "am", from_s: 7 * H, to_s: 9 * H },
  { id: "pm", from_s: 16 * H, to_s: 18 * H },
];
const ROAD_WARMUP_S = 1800;

/** The files of a zip, by name (stored or deflated entries). */
function unzip(file) {
  const b = readFileSync(file);
  let end = b.length - 22;
  while (end >= 0 && b.readUInt32LE(end) !== 0x06054b50) end--;
  const count = b.readUInt16LE(end + 10);
  let at = b.readUInt32LE(end + 16);
  const out = new Map();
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

const FIXTURES = {
  "syria-n1": () => {
    const dir = join(ROOT, "apps/web/test/fixtures/syria-n1");
    const json = (n) => JSON.parse(readFileSync(join(dir, `${n}.json`), "utf8"));
    return { railway: json("railway"), preferences: json("preferences"), fleet: json("fleet") };
  },
  damascus: () => {
    const docs = {};
    for (const [k, v] of unzip(join(ROOT, "examples/projects/damascus-tram-and-bus-network.mslab")))
      if (k.startsWith("data/") && k.endsWith(".json")) docs[k.slice(5, -5)] = JSON.parse(v.toString("utf8")).doc;
    return docs;
  },
};

/** The data calls answered offline (as apps/api/test/projectRuns.test.ts answers them). */
const ECONOMY = {
  country: { iso3: "SYR", iso2: "SY", name: "Syria", income: "LIC" },
  ppp: { value: 4, year: 2023 },
  fx: { value: 10, year: 2023 },
  usDeflator: { base: { value: 100, year: 2023 }, latest: { value: 100, year: 2023 } },
  source: { name: "benchmark", note: "", licence: "", url: "" },
};
function offlineApi(calls) {
  const count = (name, f) => async (...args) => {
    calls[name] = (calls[name] ?? 0) + 1;
    return f(...args);
  };
  const empty = async () => [];
  return {
    heights: count("heights", (points) => points.map(() => 700)),
    countryAt: count("countryAt", () => ({ iso3: "SYR", iso2: "SY", name: "Syria" })),
    economy: count("economy", () => ECONOMY),
    indicators: count("indicators", () => null),
    appraisal: count("appraisal", () => ({ grid: null })),
    population: count("population", (areas) => ({
      year: 2020,
      populations: Object.fromEntries(areas.map((a) => [a.id, 2000])),
      failed: 0,
      reasons: [],
      source: "benchmark",
    })),
    buildingTile: count("buildingTile", () => []),
    placeTile: count("placeTile", () => []),
    streetTile: count("streetTile", () => `<?xml version="1.0"?><osm version="0.6"></osm>`),
    osmAreas: empty,
    terrainTiles: empty,
    water: empty,
    waterCrossings: empty,
    profiles: empty,
    depths: empty,
    populationGrid: empty,
    railArea: empty,
  };
}

/** Milliseconds `f` took, and what it gave. */
async function timed(f) {
  const t = performance.now();
  const value = await f();
  return [Math.round(performance.now() - t), value];
}

async function prepare(m, name, out) {
  const docs = FIXTURES[name]();
  const calls = {};
  const api = offlineApi(calls);
  const ms = {};
  // The page works out the Tables tab first (Run first recalculates the tabs).
  [ms.tables] = await timed(() => m.networkTables(docs, [], null, null, api));
  // The rail half: each day type's service, the drawn railway with its level crossings, the calendar plan.
  // calendarRun works the Tables tab out again inside, from the answers the engines kept, as the page's Run does
  // after the tabs were worked out.
  const [calMs, cal] = await timed(() => m.calendarRun(docs, [], null, null, { mode: "years" }, api));
  ms.rail_and_plan = calMs;
  if (cal.problem) throw new Error(`${name}: ${cal.problem}`);
  // The street half: the street lines' scenario of the two street peaks, with the railway's trams.
  let scenario = null;
  const streetLines = docs["street-lines"]?.lines ?? [];
  if (streetLines.length) {
    const [roadMs, road] = await timed(() =>
      m.roadRun(
        docs,
        [],
        null,
        {
          from_s: STREET_PEAKS[0].from_s,
          to_s: STREET_PEAKS[0].to_s,
          second: { from_s: STREET_PEAKS[1].from_s, to_s: STREET_PEAKS[1].to_s },
          warmup_s: ROAD_WARMUP_S,
          seed: 1,
          conflicts: true,
        },
        api,
      ),
    );
    ms.road_scenario = roadMs;
    scenario = road.scenario.lines.length ? road.scenario : null;
  }
  const simulation = {
    scope: { kind: "full" },
    checks: { max_capacity: true, ridership: false, street_peaks: scenario !== null, conflicts: scenario !== null },
    periods: PERIODS,
    street_peaks: scenario ? STREET_PEAKS : [],
    road: { warmup_s: ROAD_WARMUP_S, seed: 1 },
  };
  const body = { kind: "simulation", network: cal.network, params: cal.params, plan: cal.plan, simulation, scenario, tag: null };
  const [sendMs, text] = await timed(() => JSON.stringify(body));
  ms.serialise = sendMs;
  ms.total = Object.values(ms).reduce((a, b) => a + b, 0);
  const sizes = {
    request: Buffer.byteLength(text),
    topology: cal.network ? Buffer.byteLength(cal.network.topology) : 0,
    lines: cal.network ? Buffer.byteLength(cal.network.lines) : 0,
    plan: Buffer.byteLength(JSON.stringify(cal.plan)),
    scenario: scenario ? Buffer.byteLength(JSON.stringify(scenario)) : 0,
  };
  const facts = {
    plan_periods: cal.plan.periods.length,
    service_lines: cal.network ? JSON.parse(cal.network.lines).service_lines.length : 0,
    street_lines: scenario ? scenario.lines.length : 0,
    cannot_run: cal.cannotRun,
  };
  writeFileSync(join(out, `${name}.input.json`), text);
  const report = { fixture: name, ms, sizes, facts, data_calls: calls };
  writeFileSync(join(out, `${name}.prepare.json`), JSON.stringify(report, null, 2));
  return report;
}

const [out, ...asked] = process.argv.slice(2);
if (!out) {
  console.error("usage: node tools/sim-benchmark/prepare.mjs <out dir> [syria-n1|damascus ...]");
  process.exit(2);
}
mkdirSync(out, { recursive: true });
const m = await import(pathToFileURL(join(BUNDLE_DIR, "project-runs.mjs")).href);
const wasm = (f) => readFileSync(join(BUNDLE_DIR, f));
m.initEngines(
  wasm("depot_layout_wasm_bg.wasm"),
  wasm("rail_design_wasm_bg.wasm"),
  wasm("journey_planner_wasm_bg.wasm"),
  wasm("energy_wasm_bg.wasm"),
  wasm("gtfs_wasm_bg.wasm"),
  wasm("street_routing_wasm_bg.wasm"),
  wasm("street_geometry_wasm_bg.wasm"),
  wasm("mode_kits_wasm_bg.wasm"),
  wasm("noise_wasm_bg.wasm"),
);
for (const name of asked.length ? asked : Object.keys(FIXTURES)) {
  if (!FIXTURES[name]) throw new Error(`no fixture ${name} (${Object.keys(FIXTURES).join(", ")})`);
  const r = await prepare(m, name, out);
  console.log(JSON.stringify({ fixture: name, ms: r.ms, sizes: r.sizes, facts: r.facts }));
}
