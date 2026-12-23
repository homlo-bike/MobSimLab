import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { Worker } from "node:worker_threads";
import { gunzipSync, gzipSync } from "node:zlib";
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Optional,
  ServiceUnavailableException,
} from "@nestjs/common";
import { BenefitsService } from "../benefits/benefits.service";
import { EconomyService, namesCountry } from "../economy/economy.service";
import { AreaFactsService } from "../projects/area-facts";
import { projectArea } from "../projects/project-area";
import { GebcoClient } from "../gateway/gebco.client";
import { PopulationService } from "../population/population.service";
import { TerrainService } from "../terrain/terrain.service";
import { DATABASE, type Database } from "../db/database";
import { AreaDetailService } from "../geodata/area-detail";
import { mainRoadsOnlyIn } from "../geodata/main-roads";
import { factKey, keptCountryFact, ProjectDataCache } from "../projects/data-cache";
import { type ProjectActor, ProjectsService, savedSince } from "../projects/projects.service";
import { PluginsService } from "../plugins/plugins.service";
import { StreetNetworkService } from "../street-network/street-network.service";
import { sameJson } from "../agents/merge";
import { wasmDir } from "../agents/wasm";
import { CallerGoneError, callerGoneSignal } from "../agents/agent-call";
import { RunsService } from "./runs.service";
import { ProjectResultsService } from "../projects/results";
import { DRAWING_KINDS, type DrawingKind, MAX_DRAWING_BYTES } from "../projects/drawings";

/**
 * The Simulator tab's runs and the Tables tab's calculations as the page makes them, made on the server for agents
 * (MCP `start_road_run`, `start_calendar_run`, `start_demand_run` and the Tables tab tools): the code is the web app's own (apps/web/src/server/projectRuns.ts),
 * bundled for Node with the depot layout, rail design, journey planner, energy and GTFS engines into `<wasm dir>/project-runs` by
 * `vite build -c vite.runs.config.ts`. Each build runs in a worker thread
 * of its own, so the seconds a large network takes do not hold other requests. The data the page asks the API
 * for over HTTP (country figures, population, the buildings and places of a tile, terrain heights) the thread asks
 * this one for,
 * answered by the same services with the same project-kept figures, so an agent's run reads what the page reads.
 */

const BUNDLE = "project-runs.mjs";
const DEPOT = "depot_layout_wasm_bg.wasm";
const RAIL = "rail_design_wasm_bg.wasm";
const PLANNER = "journey_planner_wasm_bg.wasm";
const ENERGY = "energy_wasm_bg.wasm";
const GTFS = "gtfs_wasm_bg.wasm";
const STREETS = "street_routing_wasm_bg.wasm";
const GEOMETRY = "street_geometry_wasm_bg.wasm";
const KITS = "mode_kits_wasm_bg.wasm";
const NOISE = "noise_wasm_bg.wasm";

/** Heights read in one call of the terrain service (as the terrain endpoint takes at most). */
const HEIGHTS_PER_CALL = 20_000;

/** Longest one build may take, data included, before its thread is stopped. */
const BUILD_TIMEOUT_MS = 5 * 60_000;

/** What a road run asks for (apps/web/src/server/projectRuns.ts `RoadRunAsk`). */
export interface RoadRunAsk {
  from_s: number;
  to_s: number;
  second?: { from_s: number; to_s: number };
  warmup_s: number;
  seed: number;
  conflicts: boolean;
  lines?: string[];
}

/** What the build gives back (apps/web/src/server/projectRuns.ts `RoadRunBuilt`). */
export interface RoadRunBuilt {
  params: {
    from_s: number;
    to_s: number;
    warmup_s: number;
    seed: number;
    second?: { from_s: number; to_s: number };
  };
  scenario: unknown;
  skipped: { index: number; name: string; problem: string }[];
  noDepot: { index: number; name: string }[];
  unknownLines: string[];
  dwellNote: string | null;
  /** Why some or all level crossings are left out of the run, when they are. */
  crossingsNote?: string | null;
}

/** A street line change (apps/web/src/server/projectRuns.ts `StreetLineAsk`). */
export interface StreetLineAsk {
  action: "add" | "change" | "remove";
  line?: string;
  name?: string;
  mode?: "bus" | "brt" | "trolleybus" | "intercity_bus";
  color?: string | null;
  points?: { lonlat: [number, number]; kind?: "via" | "stop" | "end_stop"; name?: string | null }[];
  headwayMin?: number;
  offPeakHeadwayMin?: number;
  firstMin?: number;
  lastMin?: number;
  /** The weekday service bands, minutes after midnight; [] removes them. */
  bands?: { fromMin: number; toMin: number; headwayMin: number }[];
  /** One weekday night band (the bands become just this one); null removes them. */
  night?: { fromMin: number; toMin: number; headwayMin: number } | null;
  /** Trips that turn back before the end, by index into the line's points; [] removes them. */
  shortTurns?: {
    turnAt: number;
    backFrom: number;
    trips: { every: 2 | 3 | 4 } | { share: number } | { fromMin: number; toMin: number };
  }[];
  depot?: string;
  /** The line's notes (reasoning, sources); "" removes them. */
  note?: string;
  /** The project scenario (stage) worked in: the change applies from it on (apps/web/src/server/streetStages.ts). */
  scenario?: string;
  /** The scenarios the line added or changed belongs to, exactly. */
  scenarios?: string[];
}

/** The line a street line change gives (apps/web/src/server/projectRuns.ts `StreetLineDone`). */
export interface StreetLineDone {
  doc: unknown;
  line: Record<string, unknown> | null;
  checks: { severity: string; text: string }[];
  unrouted: { legs: number; depotRuns: number; straightM: number } | null;
  /** New versions made for the stage worked in and the later ones. */
  versions?: { list: string; from: string; to: string; scenarios: string[] }[];
}

/** A street line change as saved (for a dry run: the version and time of the street lines as they stay). */
export interface StreetLineSaved {
  version: number | null;
  updatedAt: string | null;
  line: StreetLineDone["line"];
  checks: StreetLineDone["checks"];
  unrouted: StreetLineDone["unrouted"];
  versions?: StreetLineDone["versions"];
}

/** What a railway change gives (apps/web/src/server/railEdit.ts `RailEditDone`). */
export interface RailwayDone {
  doc: unknown;
  made: number | string | null;
  summary: Record<string, number>;
  findings: { severity: string; text: string; element: number | null; at: [number, number] | null }[];
  line_problems: { line: string; problem: string }[];
  terrain: string | null;
  /** Set when the findings were cut to the first 60: the summary still counts them all. */
  truncated?: boolean;
  /** Every track a take-over made, when it made several. */
  made_ids?: number[];
  /** Keys a take-over was given that no line on offer has: left out. */
  skipped?: number[];
  /** Track ends a take-over or a join joined: pairs of tracks made one track, and switches added. */
  joined?: { joined: number; switches: number };
  /** New versions made for the stage worked in and the later ones (apps/web/src/features/scenarios/stages.ts). */
  versions?: { list: string; from: number | string; to: number | string; scenarios: string[] }[];
}

/** The existing railways on offer to take over (apps/web/src/server/railEdit.ts `RailExisting`). */
export interface RailwayExisting {
  osm_import: string | null;
  lines: Record<string, unknown>[];
  total: number;
  total_km: number;
  osm_changes: Record<string, unknown>[];
}

/**
 * Purpose: whether a railway change left the saved railway as it was, so no new version is saved: a join that
 * joined nothing, or a document the same as the saved one.
 * Inputs: the ask, what the bundle gave, the new document (parsed) and the saved one.
 */
export function railwayUnchanged(
  ask: { action: string },
  done: Pick<RailwayDone, "joined">,
  doc: unknown,
  saved: unknown,
): boolean {
  if (ask.action === "join_ends" && !done.joined?.joined && !done.joined?.switches) return true;
  // A saved document the schema no longer reads is not the same as the new one: it is saved.
  const was = DRAWING_KINDS.railway.schema.safeParse(saved);
  return was.success && sameJson(doc, was.data);
}

/** A railway change as saved. */
export type RailwaySaved = Omit<RailwayDone, "doc"> & {
  version: number;
  updatedAt: string;
  /** Set when the change changed nothing, so no new version was saved: `version` is the one already saved. */
  unchanged?: boolean;
};

/** The railway's checks with what the railway tool offers to build with (`railEdit.ts` `railwayCheck`). */
export type RailwayChecked = Omit<RailwayDone, "doc" | "made"> & {
  /** Why some street tiles did not load, so level crossings may be missing there; null when they all did. */
  streets?: string | null;
  catalogue: Record<string, unknown>;
  /** Present when the findings were asked for in pieces: how many match, the first one's position, the next's. */
  findings_page?: { total: number; from: number; next_from?: number };
  /** The saved railway's version these checks are of, so pieces read across a change can be told apart. */
  version?: number | null;
};

/** Which of the railway's findings to give (apps/web/src/server/railEdit.ts `FindingsPage`). */
export interface RailFindingsPage {
  from?: number;
  count?: number;
  elements?: number[];
  severity?: string[];
  within?: [number, number, number, number];
}

/** What publishing the railway's timetable gives (apps/web/src/server/railEdit.ts `RailPublishDone`). */
export interface RailwayPublishDone {
  timetable: unknown;
  error: string | null;
  lines: Record<string, unknown>[];
  checks: { layer: number; severity: string; text: string; element: number | null }[];
  days: string[];
}

/** What a file import gives (apps/web/src/server/importFiles.ts `FileImportDone`). */
export interface FileImportDone {
  target: "gtfs-network" | "railway" | "demand" | "traffic-counts" | "fleet";
  doc: unknown;
  notes: string[];
  read: Record<string, number>;
}

/** A file import as saved. */
export type FileImported = Omit<FileImportDone, "doc"> & { version: number; updatedAt: string };

/** A published timetable as saved. */
export type RailwayPublished = Omit<RailwayPublishDone, "timetable"> & {
  version: number | null;
  updatedAt: string | null;
  trips: number;
};

/** The page's data calls a build makes, by name. */
export type DataCall = (name: string, args: unknown[]) => Promise<unknown>;

type FromThread = { call: number; name: string; args: unknown[] } | { done: unknown } | { error: string };

/** The thread: loads the bundle and the engine, builds, and asks for data by message. */
const THREAD = `
const { parentPort, workerData } = require("node:worker_threads");
const { readFileSync } = require("node:fs");
let next = 1;
const asked = new Map();
parentPort.on("message", (m) => {
  const w = asked.get(m.call);
  if (!w) return;
  asked.delete(m.call);
  if (m.error !== undefined) w.reject(new Error(m.error));
  else w.resolve(m.value);
});
const call = (name) => (...args) =>
  new Promise((resolve, reject) => {
    const id = next++;
    asked.set(id, { resolve, reject });
    parentPort.postMessage({ call: id, name, args });
  });
const api = {
  indicators: call("indicators"),
  population: call("population"),
  buildingTile: call("buildingTile"),
  placeTile: call("placeTile"),
  osmAreas: call("osmAreas"),
  countryAt: call("countryAt"),
  economy: call("economy"),
  heights: call("heights"),
  terrainTiles: call("terrainTiles"),
  appraisal: call("appraisal"),
  water: call("water"),
  waterCrossings: call("waterCrossings"),
  profiles: call("profiles"),
  depths: call("depths"),
  populationGrid: call("populationGrid"),
  streetTile: call("streetTile"),
  railArea: call("railArea"),
};
(async () => {
  try {
    const m = await import(workerData.bundle);
    m.initEngines(
      readFileSync(workerData.depot),
      readFileSync(workerData.rail),
      readFileSync(workerData.planner),
      readFileSync(workerData.energy),
      readFileSync(workerData.gtfs),
      readFileSync(workerData.streets),
      readFileSync(workerData.geometry),
      readFileSync(workerData.kits),
      readFileSync(workerData.noise),
    );
    const done = await m[workerData.fn](...workerData.args, api);
    parentPort.postMessage({ done });
  } catch (e) {
    parentPort.postMessage({ error: e instanceof Error ? e.message : String(e) });
  }
})();
`;

/** Purpose: the folder with the bundle: `MOBSIMLAB_WASM_DIR/project-runs`, else apps/api/wasm/project-runs. */
export function projectRunsDir(): string {
  return join(wasmDir(), "project-runs");
}

/** Purpose: whether the bundle and its engine are there (tests ask). */
export function projectRunsBuilt(): boolean {
  return [BUNDLE, DEPOT, RAIL, PLANNER, ENERGY, GTFS, STREETS, GEOMETRY, KITS, NOISE].every((f) =>
    existsSync(join(projectRunsDir(), f)),
  );
}

/**
 * Purpose: run one build function of the bundle in a thread of its own.
 * Inputs: the function's name, its arguments (structured-cloneable), and the data calls it may make.
 * Output: what it returns. Throws when the bundle is missing, the build failed or took too long, or
 * {@link CallerGoneError} when the agent the build is for hung up (the thread is stopped).
 */
export function buildInThread<T>(fn: string, args: unknown[], data: DataCall): Promise<T> {
  const dir = projectRunsDir();
  const bundle = join(dir, BUNDLE);
  if (!existsSync(bundle))
    throw new ServiceUnavailableException(
      `the run build for agents is missing (${bundle}); build it with pnpm --filter @mobsimlab/web build:runs`,
    );
  // An agent that hung up waits for nothing: no build starts for it, and one running stops with its change.
  const gone = callerGoneSignal();
  if (gone?.aborted) return Promise.reject(new CallerGoneError());
  const t = new Worker(THREAD, {
    eval: true,
    workerData: {
      bundle: pathToFileURL(bundle).href,
      depot: join(dir, DEPOT),
      rail: join(dir, RAIL),
      planner: join(dir, PLANNER),
      energy: join(dir, ENERGY),
      gtfs: join(dir, GTFS),
      streets: join(dir, STREETS),
      geometry: join(dir, GEOMETRY),
      kits: join(dir, KITS),
      noise: join(dir, NOISE),
      fn,
      args,
    },
  });
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const finish = (f: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      gone?.removeEventListener("abort", hungUp);
      void t.terminate();
      f();
    };
    const timer = setTimeout(
      () => finish(() => reject(new Error("building the run took too long and was stopped"))),
      BUILD_TIMEOUT_MS,
    );
    const hungUp = () => finish(() => reject(new CallerGoneError()));
    gone?.addEventListener("abort", hungUp);
    t.on("message", (m: FromThread) => {
      if ("call" in m)
        data(m.name, m.args).then(
          (value) => t.postMessage({ call: m.call, value }),
          (e: unknown) => t.postMessage({ call: m.call, error: e instanceof Error ? e.message : String(e) }),
        );
      else if ("done" in m) finish(() => resolve(m.done as T));
      else finish(() => reject(new Error(m.error)));
    });
    t.on("error", (e) => finish(() => reject(e)));
    t.on("exit", () => finish(() => reject(new Error("the run build stopped"))));
  });
}

/** Drawing kinds a road run reads. */
const ROAD_DOCS = [
  "railway",
  "street-lines",
  "depots",
  "street-setups",
  "junction-setups",
  "preferences",
  "fleet",
  "rail-timetable",
  "plugin-lines",
  "regions",
  "benefits",
  "costs",
  "demand",
] as const;

/** Drawing kinds the cost tables read. */
const COST_DOCS = [
  "railway",
  "street-lines",
  "plugin-lines",
  "preferences",
  "fleet",
  "regions",
  "costs",
] as const;

/** What the cost tables work out (apps/web/src/server/projectRuns.ts `CostTablesBuilt`). */
export interface CostTablesBuilt {
  estimate: {
    items: { category: string; mode: string; line: string | null; amount: [number, number, number] }[];
    lines: unknown[];
    modes: string[];
    notes: string[];
  };
  construction: [number, number, number];
  operating: [number, number, number];
  currency: string | null;
  country: string | null;
  income: string | null;
  rate: number;
  prices: Record<string, unknown>;
  perIntl: number;
  perUsd: number;
  notes: string[];
}

/** What the scenario comparison works out (apps/web/src/server/projectRuns.ts `ScenarioComparisonBuilt`). */
export interface ScenarioComparisonBuilt {
  designs: {
    id: string | null;
    name: string | null;
    savedAt: string | null;
    figures: Record<string, number>;
    riders: [number, number, number] | null;
    coverage: { people: number; jobs: number } | null;
  }[];
  currency: string;
  rate: number;
  notes: string[];
}

/** Drawing kinds the benefit tables read (with the cost tables' own). */
const BENEFIT_DOCS = [...COST_DOCS, "rail-timetable", "benefits", "demand"] as const;

/** Drawing kinds the scenario comparison reads: the benefit tables' own and the saved scenarios. */
const SCENARIO_DOCS = [...BENEFIT_DOCS, "scenarios"] as const;

/** What the benefit tables work out (apps/web/src/server/projectRuns.ts `BenefitTablesBuilt`). */
export interface BenefitTablesBuilt {
  estimate: {
    rows: {
      id: string;
      scope: string;
      name: string;
      mode: string | null;
      values: Record<string, number[]>;
    }[];
    draws: number;
    stations: Record<string, Record<string, number>>;
    gdpPerCapita?: number | null;
  } | null;
  riders: Record<string, [number, number, number]> | null;
  demandRidership: boolean;
  costs: CostTablesBuilt;
  notes: string[];
}

/** What the network tables work out (apps/web/src/server/projectRuns.ts `NetworkTablesBuilt`). */
export interface NetworkTablesBuilt {
  facts: Record<string, unknown>[];
  quantities: { rail: unknown[]; street: unknown[] };
  riders: Record<string, [number, number, number]> | null;
  energy: { lines: unknown[]; by_mode: Record<string, unknown>; total: unknown } | null;
  grid: { kgPerKwh: number; year: number } | null;
  benefits: BenefitTablesBuilt;
  notes: string[];
}

/** Drawing kinds the fare revenue table reads (with the benefit tables' own). */
const FARE_DOCS = [...BENEFIT_DOCS, "schematic", "fares"] as const;

/** What the fare revenue table works out (apps/web/src/server/projectRuns.ts `FareTablesBuilt`). */
export interface FareTablesBuilt {
  structure: string;
  currency: string | null;
  perIntl: number;
  zones: number;
  estimate: { rows: Record<string, unknown>[]; years: Record<string, unknown>[]; draws: number } | null;
  notes: string[];
}

/** Drawing kinds the appraisal reads (with the fare revenue table's own). */
const APPRAISAL_DOCS = [...FARE_DOCS, "appraisal", "scenarios"] as const;

/** Largest saved archive of system tests read for the appraisal, bytes of JSON. */
const MAX_ARCHIVE_TEXT = 64 * 1024 * 1024;

/** What the appraisal works out (apps/web/src/server/projectRuns.ts `AppraisalTablesBuilt`). */
export interface AppraisalTablesBuilt {
  currency: string | null;
  rows: Record<string, unknown>[] | null;
  years: Record<string, unknown>[] | null;
  tornado: Record<string, unknown>[] | null;
  switching: Record<string, unknown>[] | null;
  tests: Record<string, unknown>[] | null;
  draws: number | null;
  mca: Record<string, unknown> | null;
  whoGains: Record<string, unknown> | null;
  affordability: Record<string, unknown> | null;
  confidence: Record<string, unknown> | null;
  units: Record<string, unknown> | null;
  previousModes: Record<string, unknown>[] | null;
  base: string | null;
  uncosted: string[];
  notes: string[];
}

/** Drawing kinds the network's GIS export and the railway's alignments read. */
const EXPORT_DOCS = ["railway", "street-lines", "rail-timetable", "depots", "preferences", "fleet"] as const;

/** Drawing kinds the timetable downloads read. */
const TIMETABLE_DOCS = [...EXPORT_DOCS, "plugin-lines"] as const;

/** Drawing kinds the demand zones read. */
const ZONE_DOCS = [
  "street-lines",
  "rail-timetable",
  "plugin-lines",
  "preferences",
  "fleet",
  "demand",
] as const;

/** Drawing kinds the Schematic tab's maps read. */
/** What a file import reads: the documents it adds to, with the rules, vehicles and plugins of the project. */
const IMPORT_DOCS = ["gtfs-network", "railway", "demand", "traffic-counts", "fleet", "preferences"] as const;

/** What the street setup reads: the setups and the driving side. */
const LAYOUT_DOCS = ["street-setups", "junction-setups", "preferences"] as const;

/** A street layout change as the bundle gives it (apps/web/src/server/streetLayout.ts `StreetLayoutChange`). */
export interface StreetLayoutChange {
  target: "street-setups" | "junction-setups";
  doc: unknown;
  street?: unknown;
  junction?: unknown;
}

/** What a railway edit reads: the railway with the rules, vehicles and plugins of the project. */
const RAIL_DOCS = ["railway", "preferences", "fleet", "scenarios"] as const;
/** What the agent's design checks read: the drawings the Checks panel checks, with their settings. */
const CHECK_DOCS = ["railway", "street-lines", "depots", "street-setups", "preferences", "fleet"] as const;
/** The drawings whose objects belong to scenarios (apps/web/src/features/scenarios/model.ts), and the list. */
const MEMBER_DOCS = [
  "railway",
  "street-lines",
  "depots",
  "plugin-lines",
  "street-setups",
  "junction-setups",
  "scenarios",
] as const;

/** The project's scenarios as an agent reads or changes them (apps/web/src/server/scenarioEdit.ts). */
export interface ProjectScenariosDone {
  scenarios: { id: string; name: string; archived?: boolean }[];
  base: string;
  made?: string;
  /** The drawings saved, with their new versions. */
  saved: { kind: string; version: number }[];
}

/** What the signal corridors read: the corridors, the street lines a wave follows, the setups and values. */
const CORRIDOR_DOCS = ["signal-corridors", "street-lines", "street-setups", "preferences"] as const;

/** What a snapshot of another project is taken from (features/other-projects/snapshot.ts sourceOf). */
const SNAPSHOT_DOCS = ["railway", "rail-timetable", "street-lines", "plugin-lines", "depots"] as const;
/** The Tables tab's settings an agent reads and changes. */
const TABLE_DOCS = ["costs", "fares", "benefits", "appraisal"] as const;
/** What the schematic tools read. */
const SCHEMATIC_DOCS = [
  "railway",
  "street-lines",
  "plugin-lines",
  "preferences",
  "fleet",
  "schematic",
] as const;
/** What the fleet tools read. */
const FLEET_DOCS = ["fleet", "depots", "preferences"] as const;
/** What the noise map reads: the designs, the scenarios, the cable car and ferry lines and the values. */
const NOISE_DOCS = ["street-lines", "railway", "plugin-lines", "scenarios", "preferences", "fleet"] as const;
/** What the plugin line tools read: the lines, and the values and vehicles of the project. */
const PLUGIN_LINE_DOCS = ["plugin-lines", "preferences", "fleet"] as const;

/** What the depot tool reads: the depots, the street lines that use them and the vehicles and values. */
const DEPOT_DOCS = ["depots", "street-lines", "preferences", "fleet"] as const;

const MAP_DOCS = ["railway", "street-lines", "plugin-lines", "preferences", "fleet", "schematic"] as const;

/** Font the PNG's text is drawn with where the map's own (the system's sans-serif) is not installed. */
const PNG_FONT = "DejaVu Sans";

/** How long one PNG may take to draw before it is stopped. */
const PNG_TIMEOUT_MS = 60_000;

/** The largest PNG a drawing may give back (a 1600 px map at 4x is about 40 MB raw; PNGs are far smaller). */
const PNG_MAX_BYTES = 64 * 1024 * 1024;

/**
 * The drawing process: reads the SVG from stdin and writes the PNG to stdout. resvg is native code, and a panic in it
 * aborts the whole process (it cannot be caught in JavaScript), so it never runs in the API's own process.
 */
const PNG_PROCESS = `
const { Resvg } = require(process.env.MOBSIMLAB_RESVG);
const parts = [];
process.stdin.on("data", (c) => parts.push(c));
process.stdin.on("end", () => {
  const r = new Resvg(Buffer.concat(parts).toString("utf8"), {
    background: "#ffffff",
    fitTo: { mode: "zoom", value: Number(process.env.MOBSIMLAB_PNG_SCALE) },
    font: { loadSystemFonts: true, defaultFontFamily: process.env.MOBSIMLAB_PNG_FONT, sansSerifFamily: process.env.MOBSIMLAB_PNG_FONT },
  });
  process.stdout.write(r.render().asPng());
});
`;

/** Purpose: the first line of what resvg said when it failed, without Rust's backtrace hint. */
function pngFailure(stderr: string, code: number | null, signal: NodeJS.Signals | null): string {
  const said = stderr
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("note:") && !/^at |^\^|^Node\.js v/.test(l));
  const panic = said.find((l) => /panicked at|Error:/.test(l));
  const i = panic ? said.indexOf(panic) : -1;
  // A Rust panic says where on one line and what on the next.
  const what = i >= 0 ? [said[i], said[i + 1]].filter(Boolean).join(" ") : said[0];
  return what ?? (signal ? `the drawing stopped (${signal})` : `the drawing stopped (exit code ${code})`);
}

/** An `href` resvg may follow: a part of the drawing itself (`#id`) or a raster picture carried in the drawing. */
const INSIDE_HREF = /^(?:#|data:image\/(?:png|jpeg|gif|webp);)/i;

/**
 * Purpose: the SVG with every link to a picture outside it emptied. resvg reads an `<image href="/a/path">` from the
 * server's own disk, so a path saved in a project (a logo, say) would put a server file into the PNG. Only links to
 * the drawing's own parts and raster data URLs are kept; an SVG data URL is dropped too, as it could link further.
 * Inputs: the SVG text. Output: the same text with those `href` values (under any prefix) made empty.
 * Throws: when the SVG declares a document type.
 */
export function withoutOutsideImages(svg: string): string {
  // A document type could declare entities that spell a path only once resvg parses them; no drawing has one.
  if (/<!(?:DOCTYPE|ENTITY)/i.test(svg))
    throw new Error("the drawing holds a document type, which is not drawn");
  return svg.replace(
    // `href` under any namespace prefix (xlink:, or another bound to the xlink namespace).
    /(\s(?:[^\s=:"'<>]+:)?href\s*=\s*)(?:"([^"]*)"|'([^']*)')/gi,
    (all: string, attr: string, dq: string | undefined, sq: string | undefined) =>
      INSIDE_HREF.test((dq ?? sq ?? "").trim()) ? all : `${attr}""`,
  );
}

/**
 * Purpose: an SVG drawn as a PNG on white, at `scale` times its size, as the page draws it on a canvas.
 * The drawing runs in a process of its own, so an SVG resvg cannot draw fails this one call and never the API.
 * Inputs: the SVG text and the scale. Output: the PNG's bytes.
 * Throws: when the drawing failed, crashed or took too long, with what resvg said.
 */
export function svgToPng(svg: string, scale: number): Promise<Uint8Array> {
  if (!Number.isFinite(scale) || scale <= 0)
    return Promise.reject(new Error(`the PNG's scale must be a positive number, not ${scale}`));
  try {
    svg = withoutOutsideImages(svg);
  } catch (e) {
    return Promise.reject(e instanceof Error ? e : new Error(String(e)));
  }
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["-e", PNG_PROCESS], {
      env: {
        ...process.env,
        MOBSIMLAB_RESVG: require.resolve("@resvg/resvg-js"),
        MOBSIMLAB_PNG_SCALE: String(scale),
        MOBSIMLAB_PNG_FONT: PNG_FONT,
        RUST_BACKTRACE: "0",
      },
      stdio: ["pipe", "pipe", "pipe"],
    });
    const out: Buffer[] = [];
    let size = 0;
    let stderr = "";
    let settled = false;
    const finish = (f: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
      f();
    };
    const timer = setTimeout(
      () => finish(() => reject(new Error(`drawing the PNG took longer than ${PNG_TIMEOUT_MS / 1000} s`))),
      PNG_TIMEOUT_MS,
    );
    child.stdout.on("data", (c: Buffer) => {
      size += c.length;
      if (size > PNG_MAX_BYTES)
        finish(() => reject(new Error("the PNG is too large; ask for a smaller image")));
      else out.push(c);
    });
    child.stderr.on("data", (c: Buffer) => {
      if (stderr.length < 8192) stderr += c.toString("utf8");
    });
    child.on("error", (e) => finish(() => reject(e)));
    child.on("close", (code, signal) => {
      const png = Buffer.concat(out);
      if (code === 0 && png.length > 8 && png.subarray(1, 4).toString() === "PNG")
        finish(() => resolve(new Uint8Array(png)));
      else finish(() => reject(new Error(`resvg could not draw it: ${pngFailure(stderr, code, signal)}`)));
    });
    // The process may already have failed and closed its stdin; its exit says why.
    child.stdin.on("error", () => undefined);
    child.stdin.end(svg, "utf8");
  });
}

/** A file the page would download, made on the server (apps/web/src/server/projectRuns.ts `ExportedFile`). */
export interface ExportedFile {
  name: string;
  type: string;
  data: string | Uint8Array;
  note: string | null;
}

/** What an agent's picture of the map draws (apps/web/src/server/mapView.ts `MapViewAsk`). */
export interface MapViewAsk {
  bbox: [number, number, number, number];
  width: number;
  height: number;
  streets: boolean;
  aerial: boolean;
  scenario?: {
    stops: { id: string; name: string; lon: number; lat: number }[];
    lines: { id: string; name: string; colour: string | null; coords: [number, number][][] }[];
  } | null;
  marks?: { at: [number, number]; label?: string }[];
  labels: boolean;
}

/** The picture the bundle draws (apps/web/src/server/mapView.ts `MapView`). */
export interface MapView {
  svg: string;
  notes: string[];
  counts: Record<string, number>;
}

/** What a calendar run asks for (apps/web/src/server/projectRuns.ts `CalendarRunAsk`). */
export interface CalendarRunAsk {
  mode: "years" | "date" | "days";
  date?: string;
  from?: string;
  to?: string;
}

/** What the calendar run's build gives back (apps/web/src/server/projectRuns.ts `CalendarRunBuilt`). */
export interface CalendarRunBuilt {
  network: { kind: "files"; topology: string; topologyName: string; lines: string; linesName: string } | null;
  params: unknown;
  plan: unknown;
  cannotRun: string[];
  missing: string[];
  problem: string | null;
  notes: string[];
}

/** Drawing kinds a demand run reads. */
const DEMAND_DOCS = [...BENEFIT_DOCS, "street-setups"] as const;

/** What the demand run's build gives back (apps/web/src/server/projectRuns.ts `DemandRunBuilt`). */
export interface DemandRunBuilt {
  bundle: string;
  values: Record<string, number>;
  summary: { zones: number; stops: number; lines: number };
  gbfsUrl?: string;
  observed?: unknown;
  problem: string | null;
  notes: string[];
}

/** Builds the page's runs and table calculations of a project on the server, for agents. */
@Injectable()
export class ProjectRunsService {
  constructor(
    private readonly projects: ProjectsService,
    private readonly runs: RunsService,
    private readonly benefits: BenefitsService,
    private readonly streets: StreetNetworkService,
    private readonly plugins: PluginsService,
    @Optional() private readonly kept?: ProjectDataCache,
    @Optional() private readonly details?: AreaDetailService,
    @Optional() private readonly economy?: EconomyService,
    @Optional() private readonly terrain?: TerrainService,
    @Optional() private readonly facts?: AreaFactsService,
    @Optional() @Inject(DATABASE) private readonly db?: Database,
    @Optional() private readonly results?: ProjectResultsService,
    @Optional() private readonly gebco?: GebcoClient | null,
    @Optional() private readonly people?: PopulationService,
  ) {}

  /** Purpose: a figure kept with the project as the page's route keeps it (live without the cache). */
  private async keptFact<T>(
    projectId: string,
    key: string,
    live: () => Promise<T>,
    keep?: (body: string) => boolean,
  ): Promise<T> {
    if (!this.kept) return live();
    const r = await this.kept.through(
      projectId,
      "facts",
      key,
      async () => JSON.stringify(await live()),
      keep,
    );
    return JSON.parse(r.body) as T;
  }

  /**
   * Purpose: the page's data calls for one project, answered as the API's routes answer the page: country
   * figures kept with the project, WorldPop population, and the buildings and places of a tile from the project's
   * import (none for a tile held at main roads only).
   */
  private data(projectId: string): DataCall {
    return async (name, args) => {
      switch (name) {
        case "indicators": {
          const code = String(args[0]);
          return keptCountryFact(this.kept, projectId, code, factKey.benefitIndicators, () =>
            this.benefits.indicators(code),
          );
        }
        case "countryAt": {
          const economy = this.economy;
          if (!economy) throw new Error("country look-up is not available");
          const [lon, lat] = args[0] as [number, number];
          return this.keptFact(
            projectId,
            factKey.countryAt(lon, lat),
            () => economy.countryAt(lon, lat),
            namesCountry,
          );
        }
        case "economy": {
          const economy = this.economy;
          if (!economy) throw new Error("country figures are not available");
          const [code, base] = [String(args[0]), Number(args[1])];
          return keptCountryFact(
            this.kept,
            projectId,
            code,
            (c) => factKey.economy(c, base),
            () => economy.economy(code, base),
          );
        }
        case "appraisal": {
          const economy = this.economy;
          if (!economy) throw new Error("country figures are not available");
          const code = String(args[0]);
          return keptCountryFact(this.kept, projectId, code, factKey.appraisalFacts, () =>
            economy.appraisalFacts(code),
          );
        }
        case "heights": {
          const terrain = this.terrain;
          if (!terrain) throw new Error("terrain heights are not available");
          const points = args[0] as [number, number][];
          const out: (number | null)[] = [];
          for (let i = 0; i < points.length; i += HEIGHTS_PER_CALL)
            out.push(...(await terrain.points(points.slice(i, i + HEIGHTS_PER_CALL), projectId)));
          return out;
        }
        case "terrainTiles": {
          // Whole tiles of the rail engine, kept between the agents' railway changes (TerrainService).
          const terrain = this.terrain;
          if (!terrain) throw new Error("terrain heights are not available");
          return terrain.tileHeights(projectId, args[0] as { key: string; points?: [number, number][] }[]);
        }
        case "water": {
          const [w, so, e, n] = (args[0] as number[]).map(Number);
          return JSON.parse(await this.streets.water([w!, so!, e!, n!], projectId)) as unknown;
        }
        case "waterCrossings": {
          const [w, so, e, n] = (args[0] as number[]).map(Number);
          return JSON.parse(await this.streets.waterCrossings([w!, so!, e!, n!])) as unknown;
        }
        case "profiles": {
          // As the terrain profile route answers the page's cable car tool.
          const terrain = this.terrain;
          if (!terrain) throw new Error("terrain heights are not available");
          const lines = args[0] as [number, number][][];
          const spacingM = Number(args[1]);
          const [{ profiles }, crossings] = await Promise.all([
            terrain.profilesWithSources(lines, spacingM, projectId),
            args[2] ? terrain.buildings(lines, projectId) : null,
          ]);
          return {
            spacingM,
            lines: profiles.map((samples, i) => ({
              lengthM: samples[samples.length - 1]?.distM ?? 0,
              samples,
              ...(crossings ? { buildings: crossings[i] } : {}),
            })),
          };
        }
        case "depths": {
          // As the depth route answers the page's ferry tool: depths the project asked for before are kept with it.
          const points = args[0] as [number, number][];
          const keys = points.map(([lon, lat]) => factKey.depth(lon, lat));
          const have = this.kept
            ? await this.kept.getMany(projectId, "facts", [...new Set(keys)])
            : new Map<string, string>();
          const missing = points.filter((_, i) => !have.has(keys[i]!));
          if (missing.length) {
            if (!this.gebco) throw new Error("water depths are turned off on this instance");
            const got = await this.gebco.depths(missing);
            const fresh = new Map<string, string>();
            missing.forEach(([lon, lat], i) =>
              fresh.set(factKey.depth(lon, lat), JSON.stringify(got[i] ?? null)),
            );
            if (this.kept) await this.kept.putMany(projectId, "facts", [...fresh]);
            for (const [k, v] of fresh) have.set(k, v);
          }
          return keys.map((k) => JSON.parse(have.get(k) ?? "null") as number | null);
        }
        case "populationGrid": {
          // As the project's population grid route answers the page's noise map.
          if (!this.people) throw new Error("population data is not available");
          const b = (args[0] as number[]).map(Number) as [number, number, number, number];
          return await this.people.gridFor(b, projectId);
        }
        case "railArea": {
          // As the rail area route answers the page's take-over tool, with the import and the project area.
          const got = await this.streets.railAreaWithImport(projectId);
          const area = this.db ? await projectArea(this.db, projectId) : null;
          return got ? { ...got, area: (area?.polygons ?? []).map((p) => p.ring) } : null;
        }
        case "streetTile": {
          const [x, y] = [Number(args[0]), Number(args[1])];
          const main = (await this.details?.isMain(projectId, x, y)) ?? false;
          return await this.streets.tile(x, y, projectId, undefined, main);
        }
        case "population":
          return this.benefits.population(args[0] as { id: string; ring: [number, number][] }[]);
        case "buildingTile":
        case "placeTile": {
          const [x, y] = [Number(args[0]), Number(args[1])];
          const building = name === "buildingTile";
          if (await this.details?.isMain(projectId, x, y)) return [];
          const text = building
            ? await this.streets.buildingTile(x, y, projectId, () => undefined)
            : await this.streets.placeTile(x, y, projectId, () => undefined);
          const body = JSON.parse(text) as { buildings?: unknown[]; places?: unknown[] };
          return (building ? body.buildings : body.places) ?? [];
        }
        case "osmAreas": {
          const [lon, lat] = args[0] as [number, number];
          return this.keptFact(projectId, factKey.osmAreas(lon, lat, false), () =>
            this.benefits.areasAt(lon, lat, false),
          );
        }
        default:
          throw new Error(`no data call ${name}`);
      }
    };
  }

  /**
   * Purpose: a road run of the project, built as the Simulator tab's Run button builds it (its street lines,
   * depots, street and junction setups, and dwells from passengers), ready for `RunsService.start`.
   * Inputs: the caller (must be able to read the project), the project and what to run.
   * Throws: the projects service's refusal; 400 when the build failed; 503 when the bundle is missing.
   */
  async roadRun(actor: ProjectActor, projectId: string, ask: RoadRunAsk): Promise<RoadRunBuilt> {
    const all = await this.projects.drawings(actor, projectId);
    const docs = Object.fromEntries(ROAD_DOCS.map((k) => [k, all[k]?.doc ?? null]));
    const plugins = await this.plugins.forProject(actor, projectId);
    const demand = await this.simulatedRidership(actor, projectId);
    try {
      return await buildInThread<RoadRunBuilt>("roadRun", [docs, plugins, demand, ask], this.data(projectId));
    } catch (e) {
      if (e instanceof ServiceUnavailableException || e instanceof CallerGoneError) throw e;
      throw new BadRequestException(
        `the road run could not be built: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }

  /**
   * Purpose: the Tables tab's cost estimate of the project, worked out as the cost tables work it out from the
   * project's saved drawing (as after Recalculate): the railway built with its terrain heights, the street and
   * plugin lines, and the country's prices in the project's currency.
   * Inputs: the caller (must be able to read the project) and the project.
   * Throws: the projects service's refusal; 400 when the estimate failed; 503 when the bundle is missing.
   */
  async costTables(actor: ProjectActor, projectId: string): Promise<CostTablesBuilt> {
    const all = await this.projects.drawings(actor, projectId);
    const docs = Object.fromEntries(COST_DOCS.map((k) => [k, all[k]?.doc ?? null]));
    const plugins = await this.plugins.forProject(actor, projectId);
    const areaCountry = await this.areaCountry(projectId);
    try {
      return await buildInThread<CostTablesBuilt>(
        "costTables",
        [docs, plugins, areaCountry],
        this.data(projectId),
      );
    } catch (e) {
      if (e instanceof ServiceUnavailableException || e instanceof CallerGoneError) throw e;
      throw new BadRequestException(
        `the cost estimate could not be worked out: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }

  /**
   * Purpose: the Tables tab's Compare scenarios table, worked out as the page works it out from the project's
   * saved data, with each design's weekday riders and walking coverage from the benefit tables: the current
   * design and each saved scenario, each railway built with its terrain heights, with the medium costs in the
   * project's currency (ADR-0035, agent extras). Takes minutes: the benefit tables run once per design.
   * Inputs: the caller (must be able to read the project) and the project.
   * Throws: the projects service's refusal; 400 when the comparison failed; 503 when the bundle is missing.
   */
  async scenarioComparison(actor: ProjectActor, projectId: string): Promise<ScenarioComparisonBuilt> {
    const all = await this.projects.drawings(actor, projectId);
    const docs = Object.fromEntries(SCENARIO_DOCS.map((k) => [k, all[k]?.doc ?? null]));
    const plugins = await this.plugins.forProject(actor, projectId);
    const areaCountry = await this.areaCountry(projectId);
    try {
      return await buildInThread<ScenarioComparisonBuilt>(
        "scenarioComparison",
        [docs, plugins, areaCountry],
        this.data(projectId),
      );
    } catch (e) {
      if (e instanceof ServiceUnavailableException || e instanceof CallerGoneError) throw e;
      throw new BadRequestException(
        `the scenario comparison could not be worked out: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }

  /** Purpose: the main country of the project area (ISO alpha-2) as kept for it, or null. */
  private async areaCountry(projectId: string): Promise<string | null> {
    if (!this.facts || !this.db) return null;
    try {
      const area = await projectArea(this.db, projectId);
      const c = await this.facts.countries(projectId, area?.bbox ?? null);
      return c?.main?.iso2 ?? null;
    } catch {
      return null;
    }
  }

  /**
   * Purpose: the project's ridership from the demand model: the riders of the latest full simulation with its
   * Ridership step, or null before one has run. The page takes the same (Workspace `runRidership`).
   */
  private simulatedRidership(
    actor: ProjectActor,
    projectId: string,
  ): Promise<{ id: string; finishedAt: string | null; status: string; result: unknown } | null> {
    return this.runs.latestRidership(actor, projectId);
  }

  /**
   * Purpose: the Tables tab's benefit estimate of the project, worked out as the benefit tables work it out from
   * the project's saved data (as after Recalculate), with the cost estimate it builds on: each station's zone from
   * the buildings, places, population and regions, the travel times with and without each line from the journey
   * planner, and the riders of the latest full simulation.
   * Inputs: the caller (must be able to read the project) and the project.
   * Throws: the projects service's refusal; 400 when the estimate failed; 503 when the bundle is missing.
   */
  async benefitTables(actor: ProjectActor, projectId: string): Promise<BenefitTablesBuilt> {
    const all = await this.projects.drawings(actor, projectId);
    const docs = Object.fromEntries(BENEFIT_DOCS.map((k) => [k, all[k]?.doc ?? null]));
    const plugins = await this.plugins.forProject(actor, projectId);
    const [areaCountry, demand] = await Promise.all([
      this.areaCountry(projectId),
      this.simulatedRidership(actor, projectId),
    ]);
    try {
      return await buildInThread<BenefitTablesBuilt>(
        "benefitTables",
        [docs, plugins, areaCountry, demand],
        this.data(projectId),
      );
    } catch (e) {
      if (e instanceof ServiceUnavailableException || e instanceof CallerGoneError) throw e;
      throw new BadRequestException(
        `the benefit estimate could not be worked out: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }

  /**
   * Purpose: the Tables tab's network tables of the project (Summary, Infrastructure, Service and fleet with each
   * line's riders, Energy), worked out as the page works them out from the project's saved data, with the benefit
   * and cost estimates they read; the railway is built once for all of them.
   * Inputs: the caller (must be able to read the project) and the project.
   * Throws: the projects service's refusal; 400 when the tables failed; 503 when the bundle is missing.
   */
  async networkTables(actor: ProjectActor, projectId: string): Promise<NetworkTablesBuilt> {
    const all = await this.projects.drawings(actor, projectId);
    const docs = Object.fromEntries(BENEFIT_DOCS.map((k) => [k, all[k]?.doc ?? null]));
    const plugins = await this.plugins.forProject(actor, projectId);
    const [areaCountry, demand] = await Promise.all([
      this.areaCountry(projectId),
      this.simulatedRidership(actor, projectId),
    ]);
    try {
      return await buildInThread<NetworkTablesBuilt>(
        "networkTables",
        [docs, plugins, areaCountry, demand],
        this.data(projectId),
      );
    } catch (e) {
      if (e instanceof ServiceUnavailableException || e instanceof CallerGoneError) throw e;
      throw new BadRequestException(
        `the network tables could not be worked out: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }

  /**
   * Purpose: the Tables tab's fare revenue table of the project, worked out as the page works it out from the
   * project's saved data (as after Recalculate): the benefit tables' boardings, the fare structure and values the
   * project set, the Schematic tab's tariff zones and the cost tables' currency.
   * Inputs: the caller (must be able to read the project) and the project.
   * Throws: the projects service's refusal; 400 when the table failed; 503 when the bundle is missing.
   */
  async fareTables(actor: ProjectActor, projectId: string): Promise<FareTablesBuilt> {
    const all = await this.projects.drawings(actor, projectId);
    const docs = Object.fromEntries(FARE_DOCS.map((k) => [k, all[k]?.doc ?? null]));
    const plugins = await this.plugins.forProject(actor, projectId);
    const [areaCountry, demand] = await Promise.all([
      this.areaCountry(projectId),
      this.simulatedRidership(actor, projectId),
    ]);
    try {
      return await buildInThread<FareTablesBuilt>(
        "fareTables",
        [docs, plugins, areaCountry, demand],
        this.data(projectId),
      );
    } catch (e) {
      if (e instanceof ServiceUnavailableException || e instanceof CallerGoneError) throw e;
      throw new BadRequestException(
        `the fare revenue table could not be worked out: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }

  /** Purpose: the project's saved archive of system tests as JSON text, or null (none, or it cannot be read). */
  private async testArchive(actor: ProjectActor, projectId: string): Promise<string | null> {
    if (!this.results) return null;
    try {
      const got = await this.results.get(actor, projectId, "test-archive");
      if (!got) return null;
      return gunzipSync(got.body, { maxOutputLength: MAX_ARCHIVE_TEXT }).toString("utf8");
    } catch {
      return null;
    }
  }

  /**
   * Purpose: the Tables tab's appraisal of the project, worked out as the page works it out from the project's
   * saved data (as after Recalculate): the cost, benefit, fare and energy tables, the country's facts, the latest
   * full simulation's riders, the appraisal settings, and the saved system tests for the base scenario.
   * Inputs: the caller (must be able to read the project) and the project.
   * Throws: the projects service's refusal; 400 when the appraisal failed; 503 when the bundle is missing.
   */
  async appraisalTables(actor: ProjectActor, projectId: string): Promise<AppraisalTablesBuilt> {
    const all = await this.projects.drawings(actor, projectId);
    const docs = Object.fromEntries(APPRAISAL_DOCS.map((k) => [k, all[k]?.doc ?? null]));
    const plugins = await this.plugins.forProject(actor, projectId);
    const [areaCountry, demand, archive] = await Promise.all([
      this.areaCountry(projectId),
      this.simulatedRidership(actor, projectId),
      this.testArchive(actor, projectId),
    ]);
    try {
      return await buildInThread<AppraisalTablesBuilt>(
        "appraisalTables",
        [docs, plugins, areaCountry, demand, archive],
        this.data(projectId),
      );
    } catch (e) {
      if (e instanceof ServiceUnavailableException || e instanceof CallerGoneError) throw e;
      throw new BadRequestException(
        `the appraisal could not be worked out: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }

  /** Purpose: an export of the bundle with the project's documents, plugins and name, made in a thread. */
  private async exportOf(
    actor: ProjectActor,
    projectId: string,
    fn: string,
    args: unknown[],
    what: string,
    kinds: readonly string[] = EXPORT_DOCS,
    named = true,
  ): Promise<ExportedFile | null> {
    const project = await this.projects.get(actor, projectId);
    const all = await this.projects.drawings(actor, projectId);
    const docs = Object.fromEntries(kinds.map((k) => [k, all[k as keyof typeof all]?.doc ?? null]));
    const plugins = await this.plugins.forProject(actor, projectId);
    try {
      const f = await buildInThread<ExportedFile | null>(
        fn,
        [docs, plugins, ...(named ? [project.name] : []), ...args],
        this.data(projectId),
      );
      // Bytes come back from the thread as a Uint8Array of its own.
      return f && typeof f.data !== "string" ? { ...f, data: new Uint8Array(f.data) } : f;
    } catch (e) {
      if (e instanceof ServiceUnavailableException || e instanceof CallerGoneError) throw e;
      throw new BadRequestException(
        `${what} could not be made: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }

  /**
   * Purpose: the GIS tab's export of the project's network (street lines and stops, railway lines, stations and
   * tracks, road depots) as the page makes it, as GeoPackage, Shapefile (zip), GeoJSON (zip) or KML.
   * Inputs: the caller (must be able to read the project), the project and the format.
   * Output: the file, or null when there is nothing to export.
   * Throws: the projects service's refusal; 400 when the export failed; 503 when the bundle is missing.
   */
  gisExport(
    actor: ProjectActor,
    projectId: string,
    format: "gpkg" | "shp" | "geojson" | "kml",
  ): Promise<ExportedFile | null> {
    return this.exportOf(actor, projectId, "gisExport", [format], "the network's GIS export");
  }

  /**
   * Purpose: the railway's alignments as Project preferences' Export section makes them: every track and station
   * track as LandXML 1.2 or IFC 4.3, with its vertical profile from the ground heights.
   * Inputs: the caller (must be able to read the project), the project and the format.
   * Output: the file, or null without tracks or stations.
   * Throws: the projects service's refusal; 400 when the export failed; 503 when the bundle is missing.
   */
  alignmentExport(
    actor: ProjectActor,
    projectId: string,
    format: "landxml" | "ifc",
  ): Promise<ExportedFile | null> {
    return this.exportOf(actor, projectId, "alignmentExport", [format], "the railway's alignments");
  }

  /**
   * Purpose: the Tables tab's timetable downloads as the page makes them: every stop time as CSV, or the project's
   * GTFS feed of all day types for a year from today with the calendar's holidays and weekend.
   * Inputs: the caller (must be able to read the project), the project, the format and the feed's agency and time
   * zone. Output: the file, or null when no line runs.
   * Throws: the projects service's refusal; 400 when the export failed; 503 when the bundle is missing.
   */
  async timetableExport(
    actor: ProjectActor,
    projectId: string,
    format: "csv" | "gtfs",
    feed: { agencyUrl: string; timezone: string },
  ): Promise<ExportedFile | null> {
    return this.exportOf(
      actor,
      projectId,
      "timetableExport",
      [format, feed],
      "the timetables",
      TIMETABLE_DOCS,
    );
  }

  /**
   * Purpose: the Demand section's zones as the page downloads them (GeoJSON).
   * Inputs: the caller (must be able to read the project) and the project. Output: the file, or null without zones.
   * Throws: the projects service's refusal; 400 when the export failed; 503 when the bundle is missing.
   */
  async demandZonesExport(actor: ProjectActor, projectId: string): Promise<ExportedFile | null> {
    return this.exportOf(actor, projectId, "demandZonesExport", [], "the demand zones", ZONE_DOCS, false);
  }

  /**
   * Purpose: a finished road run's results as the Simulator tab downloads them: a zip of Parquet tables, with the
   * vehicles' trajectories and stop times from the replay when the run has one.
   * Inputs: the caller (must be able to read the project), the project and the run.
   * Throws: the runs service's refusal or 404; 400 when the run is not a finished road run or the file failed;
   * 503 when the bundle is missing.
   */
  async roadParquet(actor: ProjectActor, projectId: string, runId: string): Promise<ExportedFile> {
    const run = await this.runs.get(actor, projectId, runId);
    if (run.kind !== "road") throw new BadRequestException("no such road run");
    if (run.status !== "done" || !run.result)
      throw new BadRequestException(
        `the road run is ${run.status}: only a finished run has tables to download`,
      );
    // No replay, or one too large: the tables without the vehicles, as on the page.
    const replay = await this.runs
      .replay(actor, projectId, runId)
      .then((b) => gunzipSync(b, { maxOutputLength: MAX_ARCHIVE_TEXT }).toString("utf8"))
      .catch(() => null);
    const params = run.params as { from_s: number; to_s: number };
    try {
      const f = await buildInThread<ExportedFile>(
        "roadParquet",
        [run.result, replay, { from_s: params.from_s, to_s: params.to_s }],
        this.data(projectId),
      );
      return { ...f, data: typeof f.data === "string" ? f.data : new Uint8Array(f.data) };
    } catch (e) {
      if (e instanceof ServiceUnavailableException || e instanceof CallerGoneError) throw e;
      throw new BadRequestException(
        `the road run's Parquet tables could not be made: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }

  /**
   * Purpose: the Schematic tab's network map or a line's strip map as Project preferences' Export section draws
   * it, as SVG or PNG (the SVG drawn on white at twice its size, or more so names are 10 px; less for a very large
   * map).
   * Inputs: the caller (must be able to read the project), the project and what to draw.
   * Output: the file, or null when the project has no lines (or not the one asked for).
   * Throws: the projects service's refusal; 400 when the map failed; 503 when the bundle is missing.
   */
  async schematicMap(
    actor: ProjectActor,
    projectId: string,
    ask: { line: string | null; format: "svg" | "png" },
  ): Promise<ExportedFile | null> {
    const drawn = (await this.exportOf(actor, projectId, "schematicMap", [ask], "the map", MAP_DOCS)) as
      (ExportedFile & { png?: { scale: number; namePx: number } }) | null;
    if (!drawn?.png) return drawn;
    const { png, ...file } = drawn;
    try {
      const data = await svgToPng(file.data as string, png.scale);
      const px = Math.round(png.namePx * png.scale * 10) / 10;
      const small =
        px < 10 ? `the station names are ${px} px in the image: use the SVG for a sharper map` : null;
      return { ...file, data, note: [file.note, small].filter(Boolean).join("; ") || null };
    } catch (e) {
      throw new BadRequestException(
        `the map could not be drawn as a PNG: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }

  /**
   * Purpose: add, change or remove one street line of the project as the street line tool does (the bundle's
   * `streetLineChange`: the mode's vehicle, the project's street rules, the points routed on the streets by the
   * tool's engine), and save the project's street lines.
   * Inputs: the caller (Owner or Editor, with the agent acting for them), the project, the change, and the version
   * of the street lines the caller read (null when none were saved); `dryRun` routes and checks the change and
   * saves nothing (the version is not compared then).
   * Output: the saved version (a dry run: the version as it stays), the line as routed and the tool's checks of it.
   * Throws: the projects service's refusal (404, 403, 409 when someone saved first); 400 when the change could
   * not be made; 503 when the bundle is missing.
   */
  async streetLineChange(
    actor: ProjectActor,
    projectId: string,
    ask: StreetLineAsk,
    baseVersion: number | null,
    dryRun = false,
  ): Promise<StreetLineSaved> {
    await this.projects.access(actor, projectId, "edit");
    const all = await this.projects.drawings(
      actor,
      projectId,
      undefined,
      !dryRun ? { kind: "street-lines", version: baseVersion } : undefined,
    );
    const have = all["street-lines"]?.version ?? null;
    if (!dryRun && have !== baseVersion) throw savedSince(all["street-lines"]);
    const docs = {
      "street-lines": all["street-lines"]?.doc ?? null,
      preferences: all.preferences?.doc ?? null,
      depots: all.depots?.doc ?? null,
      scenarios: all.scenarios?.doc ?? null,
    };
    let done: StreetLineDone;
    try {
      done = await buildInThread<StreetLineDone>("streetLineChange", [docs, ask], this.data(projectId));
    } catch (e) {
      if (e instanceof ServiceUnavailableException || e instanceof CallerGoneError) throw e;
      throw new BadRequestException(
        `the street line could not be changed: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
    const doc = DRAWING_KINDS["street-lines"].schema.parse(done.doc);
    if (Buffer.byteLength(JSON.stringify(doc)) > MAX_DRAWING_BYTES)
      throw new BadRequestException("the drawing is too large to save");
    // A dry run routes and checks the line as a save would, and saves nothing.
    if (dryRun)
      return {
        version: have,
        updatedAt: all["street-lines"]?.updatedAt ?? null,
        line: done.line,
        checks: done.checks,
        unrouted: done.unrouted,
        ...(done.versions ? { versions: done.versions } : {}),
      };
    const saved = await this.projects.saveDrawing(actor, projectId, "street-lines", doc, baseVersion);
    return {
      version: saved.version,
      updatedAt: saved.updatedAt,
      line: done.line,
      checks: done.checks,
      unrouted: done.unrouted,
      ...(done.versions ? { versions: done.versions } : {}),
    };
  }

  /**
   * Purpose: the fleet for an agent (the bundle's `fleetEdit`): read it, or add, change or remove fleet vehicles or
   * an own vehicle type and save the fleet from the version read here. A read is open to every member; a change
   * to Owners and Editors. Throws: the projects service's refusal (404, 403, 409); 400 when refused.
   */
  async fleetEdit(
    actor: ProjectActor,
    projectId: string,
    ask: Record<string, unknown> & { action: string },
    baseVersion: number | null,
  ): Promise<{ version: number | null; updatedAt: string | null } & Record<string, unknown>> {
    const reading = ask.action === "read";
    if (!reading) await this.projects.access(actor, projectId, "edit");
    const all = await this.projects.drawings(
      actor,
      projectId,
      undefined,
      !reading ? { kind: "fleet", version: baseVersion } : undefined,
    );
    const have = all.fleet?.version ?? null;
    if (!reading && have !== baseVersion) throw savedSince(all.fleet);
    const docs = Object.fromEntries(FLEET_DOCS.map((k) => [k, all[k]?.doc ?? null]));
    const plugins = await this.plugins.forProject(actor, projectId);
    let done: { doc: unknown } & Record<string, unknown>;
    try {
      done = await buildInThread("fleetEdit", [docs, plugins, ask], this.data(projectId));
    } catch (e) {
      if (e instanceof ServiceUnavailableException || e instanceof CallerGoneError) throw e;
      throw new BadRequestException(
        `the fleet could not be changed: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
    const { doc: next, ...rest } = done;
    if (!next) return { version: have, updatedAt: all.fleet?.updatedAt ?? null, ...rest };
    const doc = DRAWING_KINDS.fleet.schema.parse(next);
    if (Buffer.byteLength(JSON.stringify(doc)) > MAX_DRAWING_BYTES)
      throw new BadRequestException("the drawing is too large to save");
    const saved = await this.projects.saveDrawing(actor, projectId, "fleet", doc, baseVersion);
    return { version: saved.version, updatedAt: saved.updatedAt, ...rest };
  }
  /**
   * Purpose: the GIS tab's Noise map for an agent (the bundle's `noiseMap`): the current design or a scenario at
   * a level of detail, compared to another when asked, worked out as the panel works it out and kept with the
   * project as the panel keeps it, so it shows on the page. Owners and Editors (as the panel saves it).
   * Inputs: the caller, the project, the panel's choices (`run_ids` for the simulated level).
   * Output: the summary, and whether the map was kept. Throws: the projects service's refusal (404, 403); 400
   * when refused or nothing can be computed; 503 when the bundle is missing.
   */
  async noiseMap(
    actor: ProjectActor,
    projectId: string,
    ask: Record<string, unknown> & { level: string; run_ids?: [string, string]; compare?: string | null },
  ): Promise<Record<string, unknown>> {
    await this.projects.access(actor, projectId, "edit");
    const all = await this.projects.drawings(actor, projectId);
    const docs = Object.fromEntries(NOISE_DOCS.map((k) => [k, all[k]?.doc ?? null]));
    const plugins = await this.plugins.forProject(actor, projectId);
    let runs: [unknown, unknown] | undefined;
    if (ask.level === "simulated") {
      const ids = ask.run_ids ?? ["", ""];
      if (!ids[0] || (ask.compare && !ids[1]))
        throw new BadRequestException(
          "the simulated level needs a finished road run for the design (and one for the design compared to); list_runs gives them",
        );
      const one = async (id: string) => {
        if (!id) return null;
        const run = await this.runs.get(actor, projectId, id);
        if (run.kind !== "road" || run.status !== "done")
          throw new BadRequestException(`run ${id} is not a finished road run`);
        const replay = await this.runs
          .replay(actor, projectId, id)
          .then(
            (b) =>
              JSON.parse(gunzipSync(b, { maxOutputLength: MAX_ARCHIVE_TEXT }).toString("utf8")) as unknown,
          )
          .catch(() => {
            throw new BadRequestException(
              `run ${id} has no replay of its vehicles, which the simulated level needs`,
            );
          });
        const scenario = JSON.parse(await this.runs.roadScenario(actor, projectId, id)) as unknown;
        const params = run.params as { from_s: number; to_s: number };
        return {
          name: `road run ${id}`,
          scenario,
          replay,
          params: { from_s: params.from_s, to_s: params.to_s },
        };
      };
      runs = [await one(ids[0]), await one(ids[1])];
    }
    let done: { saved: string | null; inputs: string | null; summary: unknown; error?: string };
    try {
      done = await buildInThread("noiseMap", [docs, plugins, { ...ask, runs }], this.data(projectId));
    } catch (e) {
      if (e instanceof ServiceUnavailableException || e instanceof CallerGoneError) throw e;
      throw new BadRequestException(
        `the noise map could not be worked out: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
    if (done.error || !done.saved || done.inputs === null)
      throw new BadRequestException(done.error ?? "nothing to compute");
    let kept: string | null = null;
    if (this.results)
      try {
        const r = await this.results.set(
          actor,
          projectId,
          "noise",
          done.inputs,
          gzipSync(Buffer.from(done.saved)),
        );
        kept = r.computedAt.toISOString();
      } catch (e) {
        if (!(e instanceof BadRequestException)) throw e;
        return { saved: false, not_saved_because: e.message, ...(done.summary as object) };
      }
    return { saved: kept !== null, computed_at: kept, ...(done.summary as object) };
  }

  /**
   * Purpose: the Create tab's cable car, ferry and service zone tools for an agent (the bundle's
   * `pluginLineEdit`): read the lines, draw, change or remove one and save the "plugin-lines" drawing from the
   * version read here, or estimate a service zone (not saved, as on the page). A read or an estimate is open to
   * every member; a change to Owners and Editors. Throws: the projects service's refusal (404, 403, 409); 400 when
   * refused.
   */
  async pluginLineEdit(
    actor: ProjectActor,
    projectId: string,
    ask: Record<string, unknown> & { action: string },
    baseVersion: number | null,
  ): Promise<{ version: number | null; updatedAt: string | null } & Record<string, unknown>> {
    const saving = ask.action !== "read" && ask.action !== "zone";
    if (saving) await this.projects.access(actor, projectId, "edit");
    const all = await this.projects.drawings(
      actor,
      projectId,
      undefined,
      saving ? { kind: "plugin-lines", version: baseVersion } : undefined,
    );
    const have = all["plugin-lines"]?.version ?? null;
    if (saving && have !== baseVersion) throw savedSince(all["plugin-lines"]);
    const docs = Object.fromEntries(PLUGIN_LINE_DOCS.map((k) => [k, all[k]?.doc ?? null]));
    const plugins = await this.plugins.forProject(actor, projectId);
    let done: { doc: unknown } & Record<string, unknown>;
    try {
      done = await buildInThread("pluginLineEdit", [docs, plugins, ask], this.data(projectId));
    } catch (e) {
      if (e instanceof ServiceUnavailableException || e instanceof CallerGoneError) throw e;
      throw new BadRequestException(
        `the plugin lines could not be changed: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
    const { doc: next, ...rest } = done;
    const updatedAt = all["plugin-lines"]?.updatedAt ?? null;
    if (!next || !saving) return { version: have, updatedAt, ...rest };
    const doc = DRAWING_KINDS["plugin-lines"].schema.parse(next);
    if (Buffer.byteLength(JSON.stringify(doc)) > MAX_DRAWING_BYTES)
      throw new BadRequestException("the drawing is too large to save");
    const saved = await this.projects.saveDrawing(actor, projectId, "plugin-lines", doc, baseVersion);
    return { version: saved.version, updatedAt: saved.updatedAt, ...rest };
  }

  /**
   * Purpose: a snapshot of another project for the GIS tab's other projects layers (the bundle's
   * `otherProjectSnapshot`). Inputs: the caller, who must be able to read the other project, and its id.
   * Output: the snapshot, what it holds, and the project's name now. Throws: the projects service's refusal (404,
   * 403); 400 when the snapshot fails; 503 when the bundle is missing.
   */
  async otherProjectSnapshot(
    actor: ProjectActor,
    otherId: string,
  ): Promise<{ name: string; snapshot: unknown; counts: Record<string, number> }> {
    const project = await this.projects.get(actor, otherId);
    const all = await this.projects.drawings(actor, otherId);
    const drawings = Object.fromEntries(
      SNAPSHOT_DOCS.flatMap((k) => (all[k] ? [[k, { doc: all[k].doc }]] : [])),
    );
    try {
      const r = await buildInThread<{ snapshot: unknown; counts: Record<string, number> }>(
        "otherProjectSnapshot",
        [drawings],
        this.data(otherId),
      );
      return { name: project.name, ...r };
    } catch (e) {
      if (e instanceof ServiceUnavailableException || e instanceof CallerGoneError) throw e;
      throw new BadRequestException(
        `the other project could not be read: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }

  /**
   * Purpose: the Tables tab's own settings for an agent (the bundle's `tableSettings`): read the cost tables'
   * country, the fares, the benefit formulas and boardings and the appraisal's own criteria with each one's
   * version, or change one table's settings and save it from the version read. A read is open to every member; a
   * change to Owners and Editors. Throws: the projects service's refusal (404, 403, 409); 400 when refused.
   */
  async tableSettings(
    actor: ProjectActor,
    projectId: string,
    ask: Record<string, unknown> & { action: string; table?: string },
    baseVersion: number | null,
  ): Promise<Record<string, unknown>> {
    const reading = ask.action === "read";
    if (!reading) await this.projects.access(actor, projectId, "edit");
    const all = await this.projects.drawings(actor, projectId);
    const kind = (reading ? null : ask.table) as (typeof TABLE_DOCS)[number] | null;
    if (kind && !TABLE_DOCS.includes(kind)) throw new BadRequestException(`no table ${String(kind)}`);
    if (kind && (all[kind]?.version ?? null) !== baseVersion)
      throw new ConflictException({
        message: "someone else saved this drawing since you opened it",
        current: all[kind]?.version ?? null,
      });
    const docs = Object.fromEntries(TABLE_DOCS.map((k) => [k, all[k]?.doc ?? null]));
    let done: { kind: string | null; doc: unknown } & Record<string, unknown>;
    try {
      done = await buildInThread("tableSettings", [docs, ask], this.data(projectId));
    } catch (e) {
      if (e instanceof ServiceUnavailableException || e instanceof CallerGoneError) throw e;
      throw new BadRequestException(
        `the table settings could not be changed: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
    const { doc: next, ...withKind } = done;
    const rest: Record<string, unknown> = { ...withKind };
    delete rest.kind;
    const versions = Object.fromEntries(TABLE_DOCS.map((k) => [k, all[k]?.version ?? null]));
    if (!kind || !next) return { versions, ...rest };
    const doc = DRAWING_KINDS[kind].schema.parse(next);
    if (Buffer.byteLength(JSON.stringify(doc)) > MAX_DRAWING_BYTES)
      throw new BadRequestException("the drawing is too large to save");
    const saved = await this.projects.saveDrawing(actor, projectId, kind, doc, baseVersion);
    return { versions: { ...versions, [kind]: saved.version }, ...rest };
  }

  /**
   * Purpose: the Schematic tab for an agent (the bundle's `schematicEdit`): the diagram's stations where the layout
   * puts them, or the planner's edits changed and saved from the version read here. A read is open to every member; a change
   * to Owners and Editors. Throws: the projects service's refusal (404, 403, 409); 400 when refused.
   */
  async schematicEdit(
    actor: ProjectActor,
    projectId: string,
    ask: Record<string, unknown> & { action: string },
    baseVersion: number | null,
  ): Promise<{ version: number | null; updatedAt: string | null } & Record<string, unknown>> {
    const reading = ask.action === "read";
    if (!reading) await this.projects.access(actor, projectId, "edit");
    const all = await this.projects.drawings(
      actor,
      projectId,
      undefined,
      !reading ? { kind: "schematic", version: baseVersion } : undefined,
    );
    const have = all.schematic?.version ?? null;
    if (!reading && have !== baseVersion) throw savedSince(all.schematic);
    const docs = Object.fromEntries(SCHEMATIC_DOCS.map((k) => [k, all[k]?.doc ?? null]));
    const plugins = await this.plugins.forProject(actor, projectId);
    let done: { doc: unknown } & Record<string, unknown>;
    try {
      done = await buildInThread("schematicEdit", [docs, plugins, ask], this.data(projectId));
    } catch (e) {
      if (e instanceof ServiceUnavailableException || e instanceof CallerGoneError) throw e;
      throw new BadRequestException(
        `the schematic could not be changed: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
    const { doc: next, ...rest } = done;
    if (!next) return { version: have, updatedAt: all.schematic?.updatedAt ?? null, ...rest };
    const doc = DRAWING_KINDS.schematic.schema.parse(next);
    if (Buffer.byteLength(JSON.stringify(doc)) > MAX_DRAWING_BYTES)
      throw new BadRequestException("the drawing is too large to save");
    const saved = await this.projects.saveDrawing(actor, projectId, "schematic", doc, baseVersion);
    return { version: saved.version, updatedAt: saved.updatedAt, ...rest };
  }

  /**
   * Purpose: Project preferences for an agent (the bundle's `projectPreferences`): read the library's parameters
   * with the project's values, or change them and the other sections and save the preferences from the version
   * read here (the value history records each change with its reason). A read is open to every member; a change
   * to Owners and Editors. Throws: the projects service's refusal (404, 403, 409); 400 when refused.
   */
  async projectPreferences(
    actor: ProjectActor,
    projectId: string,
    ask: Record<string, unknown> & { action: string },
    baseVersion: number | null,
  ): Promise<{ version: number | null; updatedAt: string | null } & Record<string, unknown>> {
    const reading = ask.action === "read";
    if (!reading) await this.projects.access(actor, projectId, "edit");
    const cur = (
      await this.projects.drawings(
        actor,
        projectId,
        "preferences",
        !reading ? { kind: "preferences", version: baseVersion } : undefined,
      )
    ).preferences;
    const have = cur?.version ?? null;
    if (!reading && have !== baseVersion) throw savedSince(cur);
    let done: { doc: unknown } & Record<string, unknown>;
    try {
      done = await buildInThread(
        "projectPreferences",
        [{ preferences: cur?.doc ?? null }, ask],
        this.data(projectId),
      );
    } catch (e) {
      if (e instanceof ServiceUnavailableException || e instanceof CallerGoneError) throw e;
      throw new BadRequestException(
        `the preferences could not be changed: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
    const { doc: next, ...rest } = done;
    if (!next) return { version: have, updatedAt: cur?.updatedAt ?? null, ...rest };
    const doc = DRAWING_KINDS.preferences.schema.parse(next);
    const saved = await this.projects.saveDrawing(actor, projectId, "preferences", doc, baseVersion);
    return { version: saved.version, updatedAt: saved.updatedAt, ...rest };
  }

  /**
   * Purpose: the GIS tab's signal corridors for an agent (the bundle's `signalCorridors`): read them with their
   * plans, or make, change or remove one and save the corridors from the version read here. A read is open to
   * every member; a change to Owners and Editors.
   * Output: the corridors with their plans (with the saved version after a change).
   * Throws: the projects service's refusal (404, 403, 409); 400 when the step could not be done.
   */
  async signalCorridors(
    actor: ProjectActor,
    projectId: string,
    ask: Record<string, unknown> & { action: string },
    baseVersion: number | null,
  ): Promise<{ version: number | null; updatedAt: string | null; corridors: unknown }> {
    const reading = ask.action === "read";
    if (!reading) await this.projects.access(actor, projectId, "edit");
    const all = await this.projects.drawings(
      actor,
      projectId,
      undefined,
      !reading ? { kind: "signal-corridors", version: baseVersion } : undefined,
    );
    const cur = all["signal-corridors"];
    const have = cur?.version ?? null;
    if (!reading && have !== baseVersion) throw savedSince(cur);
    const docs = Object.fromEntries(CORRIDOR_DOCS.map((k) => [k, all[k]?.doc ?? null]));
    let done: { doc: unknown; corridors: unknown };
    try {
      done = await buildInThread("signalCorridors", [docs, ask], this.data(projectId));
    } catch (e) {
      if (e instanceof ServiceUnavailableException || e instanceof CallerGoneError) throw e;
      throw new BadRequestException(
        `the corridor step could not be done: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
    if (!done.doc) return { version: have, updatedAt: cur?.updatedAt ?? null, corridors: done.corridors };
    const doc = DRAWING_KINDS["signal-corridors"].schema.parse(done.doc);
    if (Buffer.byteLength(JSON.stringify(doc)) > MAX_DRAWING_BYTES)
      throw new BadRequestException("the drawing is too large to save");
    const saved = await this.projects.saveDrawing(actor, projectId, "signal-corridors", doc, baseVersion);
    return { version: saved.version, updatedAt: saved.updatedAt, corridors: done.corridors };
  }

  /**
   * Purpose: the Create tab's depot tool for an agent (the bundle's `depotEdit`): read the depots with the tool's
   * checks, or make, change, lay out or remove one and save the depots from the version read here. A read is open
   * to every member; a change to Owners and Editors.
   * Output: the depots as they are now (with the saved version after a change).
   * Throws: the projects service's refusal (404, 403, 409); 400 when the step could not be done.
   */
  async depotEdit(
    actor: ProjectActor,
    projectId: string,
    ask: Record<string, unknown> & { action: string },
    baseVersion: number | null,
  ): Promise<{ version: number | null; updatedAt: string | null; depots: unknown; layout_issues?: unknown }> {
    const reading = ask.action === "read";
    if (!reading) await this.projects.access(actor, projectId, "edit");
    const all = await this.projects.drawings(
      actor,
      projectId,
      undefined,
      !reading ? { kind: "depots", version: baseVersion } : undefined,
    );
    const have = all.depots?.version ?? null;
    if (!reading && have !== baseVersion) throw savedSince(all.depots);
    const docs = Object.fromEntries(DEPOT_DOCS.map((k) => [k, all[k]?.doc ?? null]));
    const plugins = await this.plugins.forProject(actor, projectId);
    let done: { doc: unknown; depots: unknown; layout_issues?: unknown };
    try {
      done = await buildInThread("depotEdit", [docs, plugins, ask], this.data(projectId));
    } catch (e) {
      if (e instanceof ServiceUnavailableException || e instanceof CallerGoneError) throw e;
      throw new BadRequestException(
        `the depot step could not be done: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
    if (!done.doc) return { version: have, updatedAt: all.depots?.updatedAt ?? null, depots: done.depots };
    const doc = DRAWING_KINDS.depots.schema.parse(done.doc);
    if (Buffer.byteLength(JSON.stringify(doc)) > MAX_DRAWING_BYTES)
      throw new BadRequestException("the drawing is too large to save");
    const saved = await this.projects.saveDrawing(actor, projectId, "depots", doc, baseVersion);
    return {
      version: saved.version,
      updatedAt: saved.updatedAt,
      depots: done.depots,
      ...(done.layout_issues ? { layout_issues: done.layout_issues } : {}),
    };
  }

  /**
   * Purpose: change the project's railway as the railway tool does (the bundle's `railwayEdit`: stations, tracks
   * and service lines through the tool's own document functions and engine), and save it.
   * Inputs: the caller (Owner or Editor, with the agent acting for them), the project, the change, and the version
   * of the railway the caller read (null when none was saved).
   * Output: the saved version, the id made and the railway tool's findings.
   * Throws: the projects service's refusal (404, 403, 409 when someone saved first); 400 when the change could
   * not be made; 503 when the bundle is missing.
   */
  async railwayEdit(
    actor: ProjectActor,
    projectId: string,
    ask: Record<string, unknown> & { action: string },
    baseVersion: number | null,
  ): Promise<RailwaySaved> {
    await this.projects.access(actor, projectId, "edit");
    const all = await this.projects.drawings(actor, projectId, undefined, {
      kind: "railway",
      version: baseVersion,
    });
    const have = all.railway?.version ?? null;
    if (have !== baseVersion) throw savedSince(all.railway);
    const docs = Object.fromEntries(RAIL_DOCS.map((k) => [k, all[k]?.doc ?? null]));
    const plugins = await this.plugins.forProject(actor, projectId);
    let done: RailwayDone;
    try {
      done = await buildInThread<RailwayDone>("railwayEdit", [docs, plugins, ask], this.data(projectId));
    } catch (e) {
      if (e instanceof ServiceUnavailableException || e instanceof CallerGoneError) throw e;
      throw new BadRequestException(
        `the railway could not be changed: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
    const doc = DRAWING_KINDS.railway.schema.parse(done.doc);
    if (Buffer.byteLength(JSON.stringify(doc)) > MAX_DRAWING_BYTES)
      throw new BadRequestException("the drawing is too large to save");
    // A change that changes nothing saves no new version: a join with no ends to join saved one each time, and
    // every later change had to name it (Syria, 22 Dec 2026).
    const before = all.railway;
    const unchanged = !!before && railwayUnchanged(ask, done, doc, before.doc);
    const saved = unchanged
      ? { version: before.version, updatedAt: before.updatedAt }
      : await this.projects.saveDrawing(actor, projectId, "railway", doc, baseVersion);
    return {
      version: saved.version,
      updatedAt: saved.updatedAt,
      ...(unchanged ? { unchanged: true } : {}),
      made: done.made,
      ...(done.made_ids ? { made_ids: done.made_ids } : {}),
      ...(done.skipped ? { skipped: done.skipped } : {}),
      ...(done.joined ? { joined: done.joined } : {}),
      ...(done.versions && !unchanged ? { versions: done.versions } : {}),
      summary: done.summary,
      findings: done.findings,
      line_problems: done.line_problems,
      terrain: done.terrain,
    };
  }

  /**
   * Purpose: list, create or rename the project's scenarios (stages) as Project preferences → Scenarios does (the
   * bundle's `scenarioEdit`). A new scenario made with the objects of another saves each drawing with objects in
   * it, then the list.
   * Inputs: the caller (any member to list; Owner or Editor to change), the project and the ask.
   * Output: the scenarios in order, the base scenario, the one made or renamed, and the drawings saved.
   * Throws: the projects service's refusal (404, 403, 409 when someone saved a drawing meanwhile); 400 when the
   * ask could not be done; 503 when the bundle is missing.
   */
  async projectScenarios(
    actor: ProjectActor,
    projectId: string,
    ask:
      | { action: "list" }
      | { action: "create"; name: string; copy_from?: string | null }
      | { action: "rename"; scenario: string; name: string },
  ): Promise<ProjectScenariosDone> {
    if (ask.action !== "list") await this.projects.access(actor, projectId, "edit");
    const all = await this.projects.drawings(actor, projectId);
    const docs = Object.fromEntries(MEMBER_DOCS.map((k) => [k, all[k]?.doc ?? null]));
    let done: Omit<ProjectScenariosDone, "saved"> & { save: Partial<Record<DrawingKind, unknown>> };
    try {
      done = await buildInThread("scenarioEdit", [docs, ask], this.data(projectId));
    } catch (e) {
      if (e instanceof ServiceUnavailableException || e instanceof CallerGoneError) throw e;
      throw new BadRequestException(e instanceof Error ? e.message : String(e));
    }
    const { save, ...rest } = done;
    const saved: { kind: string; version: number }[] = [];
    // The objects first, then the list, so a scenario is never listed without the objects it was given.
    for (const kind of MEMBER_DOCS) {
      if (!(kind in save)) continue;
      const doc = DRAWING_KINDS[kind].schema.parse(save[kind]);
      if (Buffer.byteLength(JSON.stringify(doc)) > MAX_DRAWING_BYTES)
        throw new BadRequestException("the drawing is too large to save");
      const r = await this.projects.saveDrawing(actor, projectId, kind, doc, all[kind]?.version ?? null);
      saved.push({ kind, version: r.version });
    }
    return { ...rest, saved };
  }

  /**
   * Purpose: the existing railways of the project's OpenStreetMap import that the railway tool's "Take over
   * existing railway" offers (the bundle's `railwayExisting`), with its filters, and what changed in OSM under the
   * tracks taken over before. Output: null without an OSM import.
   * Throws: the projects service's refusal; 400 when it could not be read; 503 when the bundle is missing.
   */
  async railwayExisting(
    actor: ProjectActor,
    projectId: string,
    ask: { statuses?: string[]; kinds?: string[]; limit?: number },
  ): Promise<RailwayExisting | null> {
    const all = await this.projects.drawings(actor, projectId);
    const docs = Object.fromEntries(RAIL_DOCS.map((k) => [k, all[k]?.doc ?? null]));
    const plugins = await this.plugins.forProject(actor, projectId);
    try {
      return await buildInThread("railwayExisting", [docs, plugins, ask], this.data(projectId));
    } catch (e) {
      if (e instanceof ServiceUnavailableException || e instanceof CallerGoneError) throw e;
      throw new BadRequestException(
        `the existing railways could not be read: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }

  /**
   * Purpose: the railway tool's checks of the project's saved railway (built with its terrain heights).
   * Output: the findings and the service lines that cannot run yet; null without a railway.
   * Throws: the projects service's refusal; 400 when the build failed; 503 when the bundle is missing.
   */
  async railwayChecks(
    actor: ProjectActor,
    projectId: string,
    scenario?: string,
    findings?: RailFindingsPage,
  ): Promise<RailwayChecked | null> {
    const all = await this.projects.drawings(actor, projectId);
    const docs = Object.fromEntries(RAIL_DOCS.map((k) => [k, all[k]?.doc ?? null]));
    const plugins = await this.plugins.forProject(actor, projectId);
    try {
      const r = await buildInThread<RailwayChecked | null>(
        "railwayChecks",
        [docs, plugins, { ...(scenario ? { scenario } : {}), ...(findings ? { findings } : {}) }],
        this.data(projectId),
      );
      return r && { ...r, version: all.railway?.version ?? null };
    } catch (e) {
      if (e instanceof ServiceUnavailableException || e instanceof CallerGoneError) throw e;
      throw new BadRequestException(
        `the railway could not be checked: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }

  /**
   * Purpose: a railway about to be saved by hand (edit_project_data) with its switches pinned where they are built,
   * as the railway tools and the editor save them (the bundle's `railwayPins`), so they stay put when their tracks'
   * curves change. Inputs: the caller, the project (its other drawings and plugins) and the railway to save.
   * Output: the pinned railway, or null when nothing needed pinning. Throws: the projects service's refusal; the
   * build's failure (the caller saves the railway as it is); 503 when the bundle is missing.
   */
  async railwayPins(actor: ProjectActor, projectId: string, railway: unknown): Promise<unknown> {
    const all = await this.projects.drawings(actor, projectId);
    const docs = Object.fromEntries(RAIL_DOCS.map((k) => [k, all[k]?.doc ?? null]));
    docs.railway = railway as (typeof docs)[string];
    const plugins = await this.plugins.forProject(actor, projectId);
    return buildInThread<unknown>("railwayPins", [docs, plugins, {}], this.data(projectId));
  }

  /**
   * Purpose: the Checks panel for an agent (the bundle's `designChecks`): the street line, railway and depot tools'
   * findings of the saved drawings, each with its design rule, shown as the project's rule settings want them.
   * Inputs: the caller (any member), the project, and what to check (parts, one street line, swept paths, rules
   * turned off). Output: the rules that apply with their settings, and the findings. Throws: the projects service's
   * refusal (404, 403); 400 when the check fails (an unknown street line); 503 when the bundle is missing.
   */
  async designChecks(
    actor: ProjectActor,
    projectId: string,
    ask: {
      parts?: string[];
      line?: string;
      swept?: boolean;
      include_off?: boolean;
      from?: number;
      count?: number;
    },
  ): Promise<Record<string, unknown>> {
    const project = await this.projects.get(actor, projectId);
    const all = await this.projects.drawings(actor, projectId);
    const docs = Object.fromEntries(CHECK_DOCS.map((k) => [k, all[k]?.doc ?? null]));
    const plugins = await this.plugins.forProject(actor, projectId);
    try {
      return await buildInThread(
        "designChecks",
        [docs, plugins, { ...ask, modes: project.modes }],
        this.data(projectId),
      );
    } catch (e) {
      if (e instanceof ServiceUnavailableException || e instanceof CallerGoneError) throw e;
      throw new BadRequestException(
        `the project could not be checked: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }

  /**
   * Purpose: publish the railway's timetable as the railway tool's Publish does (the bundle's `railwayPublish`:
   * built with every terrain height, the network check, each day type planned) and save it as the project's
   * `rail-timetable`, which the Timetables tab, the runs and the exports read.
   * Inputs: the caller (Owner or Editor), the project, and the version of the railway the caller read, so that the
   * timetable published is of the railway the caller checked.
   * Output: the saved timetable's version and size, the line reports and the findings; version null when
   * publishing failed (with why), and nothing is saved then.
   * Throws: the projects service's refusal (404, 403, 409 when someone saved the railway or the timetable first);
   * 400 when there is nothing to publish; 503 when the bundle is missing.
   */
  async railwayPublish(
    actor: ProjectActor,
    projectId: string,
    baseVersion: number | null,
    scenario?: string,
  ): Promise<RailwayPublished> {
    await this.projects.access(actor, projectId, "edit");
    const all = await this.projects.drawings(actor, projectId, undefined, {
      kind: "railway",
      version: baseVersion,
    });
    const have = all.railway?.version ?? null;
    if (have !== baseVersion) throw savedSince(all.railway);
    const docs = Object.fromEntries(RAIL_DOCS.map((k) => [k, all[k]?.doc ?? null]));
    const plugins = await this.plugins.forProject(actor, projectId);
    let done: RailwayPublishDone;
    try {
      done = await buildInThread<RailwayPublishDone>(
        "railwayPublish",
        [docs, plugins, scenario ? { scenario } : {}],
        this.data(projectId),
      );
    } catch (e) {
      if (e instanceof ServiceUnavailableException || e instanceof CallerGoneError) throw e;
      throw new BadRequestException(
        `the timetable could not be published: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
    const { timetable, ...report } = done;
    if (!timetable || done.error) return { ...report, version: null, updatedAt: null, trips: 0 };
    const doc = DRAWING_KINDS["rail-timetable"].schema.parse(timetable);
    if (Buffer.byteLength(JSON.stringify(doc)) > MAX_DRAWING_BYTES)
      throw new BadRequestException("the drawing is too large to save");
    const saved = await this.projects.saveDrawing(
      actor,
      projectId,
      "rail-timetable",
      doc,
      all["rail-timetable"]?.version ?? null,
    );
    return { ...report, version: saved.version, updatedAt: saved.updatedAt, trips: doc.trips.length };
  }

  /**
   * Purpose: import a file into the project as the page's panel does (the bundle's `fileImport`: GTFS feeds,
   * railway tracks, demand zones, destinations, observed counts, traffic counts, a car matrix, own vehicles), and
   * save the document it changes, from the version read here (a save by someone else meanwhile gives 409).
   * Inputs: the caller (Owner or Editor, with the agent acting for them), the project and the import with its
   * file bytes. Output: the saved document's kind and version, and what was read.
   * Throws: the projects service's refusal (404, 403, 409); 400 when the file could not be read; 503 when the
   * bundle is missing.
   */
  async fileImport(
    actor: ProjectActor,
    projectId: string,
    ask: Record<string, unknown> & { kind: string },
  ): Promise<FileImported> {
    await this.projects.access(actor, projectId, "edit");
    const all = await this.projects.drawings(actor, projectId);
    const docs = Object.fromEntries(IMPORT_DOCS.map((k) => [k, all[k]?.doc ?? null]));
    const plugins = await this.plugins.forProject(actor, projectId);
    let done: FileImportDone;
    try {
      done = await buildInThread<FileImportDone>("fileImport", [docs, plugins, ask], this.data(projectId));
    } catch (e) {
      if (e instanceof ServiceUnavailableException || e instanceof CallerGoneError) throw e;
      throw new BadRequestException(
        `the file could not be imported: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
    const doc = DRAWING_KINDS[done.target].schema.parse(done.doc);
    if (Buffer.byteLength(JSON.stringify(doc)) > MAX_DRAWING_BYTES)
      throw new BadRequestException("the drawing is too large to save");
    const saved = await this.projects.saveDrawing(
      actor,
      projectId,
      done.target,
      doc,
      all[done.target]?.version ?? null,
    );
    return {
      target: done.target,
      notes: done.notes,
      read: done.read,
      version: saved.version,
      updatedAt: saved.updatedAt,
    };
  }

  /**
   * Purpose: the streets and junctions of a box as the GIS tab's street setup shows them (the bundle's
   * `streetLayout` with `read`). Every member. Throws: the projects service's refusal; 400 when the box is too
   * large or the streets could not be read; 503 when the bundle is missing.
   */
  async streetLayoutRead(
    actor: ProjectActor,
    projectId: string,
    ask: { action: "read"; bbox: [number, number, number, number]; include_lanes?: boolean },
  ): Promise<unknown> {
    const all = await this.projects.drawings(actor, projectId);
    const docs = Object.fromEntries(LAYOUT_DOCS.map((k) => [k, all[k]?.doc ?? null]));
    try {
      const read = await buildInThread<Record<string, unknown>>(
        "streetLayout",
        [docs, ask],
        this.data(projectId),
      );
      // Where the project's import has main roads only in a full-detail area, the streets there are missing from
      // the data, not from the place (O87).
      const only = this.db ? await mainRoadsOnlyIn(this.db, projectId, ask.bbox) : [];
      return only.length
        ? {
            ...read,
            main_roads_only: only,
            main_roads_only_note:
              "In these parts of the box ([west, south, east, north] tiles) the project's imported map data has " +
              "main roads only, so local streets are missing there. Import a fuller OpenStreetMap file to get them.",
          }
        : read;
    } catch (e) {
      if (e instanceof ServiceUnavailableException || e instanceof CallerGoneError) throw e;
      throw new BadRequestException(
        `the streets could not be read: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }

  /**
   * Purpose: a picture of a part of the map for an agent, drawn in the bundle (`apps/web/src/server/mapView.ts`):
   * the project's network, the streets, an agent scenario and marked points, as SVG. Every member.
   * Output: the SVG, notes and counts. Throws: the projects service's refusal; 400 when it could not be drawn.
   */
  async mapView(actor: ProjectActor, projectId: string, ask: MapViewAsk): Promise<MapView> {
    const all = await this.projects.drawings(actor, projectId);
    const docs = Object.fromEntries(EXPORT_DOCS.map((k) => [k, all[k]?.doc ?? null]));
    const plugins = await this.plugins.forProject(actor, projectId);
    try {
      return await buildInThread<MapView>("mapView", [docs, plugins, ask], this.data(projectId));
    } catch (e) {
      if (e instanceof ServiceUnavailableException || e instanceof CallerGoneError) throw e;
      throw new BadRequestException(
        `the map could not be drawn: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }

  /**
   * Purpose: change a street's or a junction's setup as the GIS tab's street setup does, and save the setups from
   * the version read here. Owners and Editors. Output: the saved kind and version, and the street or junction as
   * it is now. Throws: the projects service's refusal (404, 403, 409); 400 when the change could not be made.
   */
  async streetLayoutChange(
    actor: ProjectActor,
    projectId: string,
    ask: Record<string, unknown> & { action: string },
  ): Promise<Omit<StreetLayoutChange, "doc"> & { version: number; updatedAt: string }> {
    await this.projects.access(actor, projectId, "edit");
    const all = await this.projects.drawings(actor, projectId);
    const docs = Object.fromEntries(LAYOUT_DOCS.map((k) => [k, all[k]?.doc ?? null]));
    let done: StreetLayoutChange;
    try {
      done = await buildInThread<StreetLayoutChange>("streetLayout", [docs, ask], this.data(projectId));
    } catch (e) {
      if (e instanceof ServiceUnavailableException || e instanceof CallerGoneError) throw e;
      throw new BadRequestException(
        `the street setup could not be changed: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
    const doc = DRAWING_KINDS[done.target].schema.parse(done.doc);
    const saved = await this.projects.saveDrawing(
      actor,
      projectId,
      done.target,
      doc,
      all[done.target]?.version ?? null,
    );
    return {
      target: done.target,
      ...(done.street ? { street: done.street } : {}),
      ...(done.junction ? { junction: done.junction } : {}),
      version: saved.version,
      updatedAt: saved.updatedAt,
    };
  }

  /**
   * Purpose: a calendar run of the project, built as the Simulator tab's calendar run builds it: the Tables tab's
   * figures from the saved data, each day type's rail service, the day counts of the project calendar with its
   * climate, and the drawn railway for the worker's rail runs; ready for `RunsService.start`.
   * Inputs: the caller (must be able to read the project), the project and what to run.
   * Throws: the projects service's refusal; 400 when the build failed; 503 when the bundle is missing.
   */
  async calendarRun(actor: ProjectActor, projectId: string, ask: CalendarRunAsk): Promise<CalendarRunBuilt> {
    const all = await this.projects.drawings(actor, projectId);
    const docs = Object.fromEntries(BENEFIT_DOCS.map((k) => [k, all[k]?.doc ?? null]));
    const plugins = await this.plugins.forProject(actor, projectId);
    const [areaCountry, demand] = await Promise.all([
      this.areaCountry(projectId),
      this.simulatedRidership(actor, projectId),
    ]);
    try {
      return await buildInThread<CalendarRunBuilt>(
        "calendarRun",
        [docs, plugins, areaCountry, demand, ask],
        this.data(projectId),
      );
    } catch (e) {
      if (e instanceof ServiceUnavailableException || e instanceof CallerGoneError) throw e;
      throw new BadRequestException(
        `the calendar run could not be built: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }

  /**
   * Purpose: a demand run of the project, built as the Tables tab's Demand section builds it (zones with their
   * people, jobs and students, the network's lines, the country's figures, street setups, the shared-bike feed
   * and the observed figures), ready for `RunsService.start`.
   * Inputs: the caller (must be able to read the project) and the project.
   * Throws: the projects service's refusal; 400 when the build failed; 503 when the bundle is missing.
   */
  async demandRun(actor: ProjectActor, projectId: string): Promise<DemandRunBuilt> {
    const all = await this.projects.drawings(actor, projectId);
    const docs = Object.fromEntries(DEMAND_DOCS.map((k) => [k, all[k]?.doc ?? null]));
    const plugins = await this.plugins.forProject(actor, projectId);
    const areaCountry = await this.areaCountry(projectId);
    try {
      return await buildInThread<DemandRunBuilt>(
        "demandRun",
        [docs, plugins, areaCountry],
        this.data(projectId),
      );
    } catch (e) {
      if (e instanceof ServiceUnavailableException || e instanceof CallerGoneError) throw e;
      throw new BadRequestException(
        `the demand run could not be built: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }
}
