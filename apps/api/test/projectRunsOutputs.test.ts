import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { inflateRawSync } from "node:zlib";
import { format, resolveConfig } from "prettier";
import { describe, expect, it } from "vitest";
import { buildInThread, projectRunsBuilt, projectRunsDir } from "../src/simulation/project-runs";

/**
 * The project runs bundle's outputs for the example project, pinned before the bundle is split into parts
 * (refactor lane A): the names it exports, and a fingerprint of what each run, table, export and map gives, so a
 * move that changed any of them fails here. The other tests of the bundle (projectRuns.test.ts) say what the
 * outputs mean; these only say that they stay the same.
 */

/** Purpose: the files of a zip, by name. */
function unzip(b: Buffer): Map<string, Buffer> {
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
    readFileSync(
      join(__dirname, "..", "..", "..", "examples", "projects", "damascus-tram-and-bus-network.mslab"),
    ),
  );
  const docs: Record<string, unknown> = {};
  for (const [k, v] of f)
    if (k.startsWith("data/") && k.endsWith(".json"))
      docs[k.slice(5, -5)] = (JSON.parse(v.toString("utf8")) as { doc: unknown }).doc;
  return docs;
}

const ECONOMY = {
  country: { iso3: "SYR", iso2: "SY", name: "Syria", income: "LIC" },
  ppp: { value: 4, year: 2023 },
  fx: { value: 10, year: 2023 },
  usDeflator: { base: { value: 100, year: 2023 }, latest: { value: 100, year: 2023 } },
  source: { name: "test", note: "", licence: "", url: "" },
};

/** Every data call answered without a network: flat ground, one country, 2,000 people a zone, no water. */
async function offline(name: string, args: unknown[]): Promise<unknown> {
  switch (name) {
    case "heights":
      return (args[0] as unknown[]).map(() => 700);
    case "countryAt":
      return { iso3: "SYR", iso2: "SY", name: "Syria" };
    case "economy":
      return ECONOMY;
    case "indicators":
      return { gdpPerCapita: { value: 1000, year: 2022 } };
    case "appraisal":
      return { grid: { kgPerKwh: 0.6, year: 2022 } };
    case "population": {
      const areas = args[0] as { id: string }[];
      return {
        year: 2020,
        populations: Object.fromEntries(areas.map((a) => [a.id, 2000])),
        failed: 0,
        reasons: [],
        source: "test",
      };
    }
    case "water":
      return { areas: [], rivers: [], sea: [] };
    default:
      return [];
  }
}

/**
 * Purpose: a text with the stamps of when it was made taken out, and nothing else: the ISO stamp in a GeoPackage's
 * contents and an IFC header, and the LandXML header's date and time. Stop times, service dates asked for and ids
 * stay as they are.
 */
const unstamped = (t: string) =>
  t
    .replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:?\d{2})?/g, "<stamp>")
    .replace(/(<LandXML\b[^>]*?) date="[^"]*" time="[^"]*"/, '$1 date="<date>" time="<time>"');

/** The GTFS files whose dates run for a year from the day the feed is made. */
const FROM_TODAY = new Set(["feed_info.txt", "calendar.txt", "calendar_dates.txt"]);

/** Purpose: a value as JSON written the way the repository's Prettier writes .json files, for a file snapshot. */
const asJson = async (v: unknown) =>
  format(JSON.stringify(v), { ...(await resolveConfig(__filename)), parser: "json" });

/** Purpose: a short hash of a text (as UTF-8) or of bytes, with their made-at stamps taken out. */
const hash = (b: string | Uint8Array) =>
  typeof b === "string"
    ? createHash("sha256").update(unstamped(b), "utf8").digest("hex").slice(0, 16)
    : createHash("sha256")
        .update(unstamped(Buffer.from(b).toString("latin1")), "latin1")
        .digest("hex")
        .slice(0, 16);

/**
 * Purpose: a stable fingerprint of a build's output: the outline of its first levels, below that a hash; texts and
 * bytes by hash, a zip by its files' hashes.
 */
function fingerprint(v: unknown, depth = 0): unknown {
  if (v instanceof Uint8Array) {
    const b = Buffer.from(v);
    if (b.readUInt32LE(0) === 0x04034b50)
      return Object.fromEntries(
        [...unzip(b)]
          .sort(([a], [c]) => a.localeCompare(c))
          .map(([k, x]) => [
            k,
            FROM_TODAY.has(k) ? hash(x.toString("utf8").replace(/\b20\d{6}\b/g, "<date>")) : hash(x),
          ]),
      );
    return `<${b.length} bytes ${hash(b)}>`;
  }
  if (typeof v === "string") return v.length > 120 ? `<${v.length} chars ${hash(v)}>` : v;
  if (v && typeof v === "object" && depth >= 2)
    return `<${Array.isArray(v) ? "array" : "object"} ${hash(JSON.stringify(v))}>`;
  if (Array.isArray(v)) return v.map((x) => fingerprint(x, depth + 1));
  if (v && typeof v === "object")
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fingerprint(x, depth + 1)]));
  return v;
}

const FEED = { agencyUrl: "https://example.org", timezone: "Asia/Damascus" };
const ROAD = { from_s: 7 * 3600, to_s: 9 * 3600, warmup_s: 1800, seed: 1, conflicts: false };

/** The builds pinned: the bundle's function and its arguments after the documents and plugins. */
const BUILDS: [string, string, unknown[]][] = [
  ["roadRun", "roadRun", [null, ROAD]],
  ["costTables", "costTables", [null]],
  ["benefitTables", "benefitTables", [null, null]],
  ["networkTables", "networkTables", [null, null]],
  ["fareTables", "fareTables", [null, null]],
  ["appraisalTables", "appraisalTables", [null, null, null]],
  ["calendarRun", "calendarRun", [null, null, { mode: "date", date: "2027-03-15" }]],
  ["demandRun", "demandRun", [null]],
  ["gisExport gpkg", "gisExport", ["Damascus", "gpkg"]],
  ["gisExport shp", "gisExport", ["Damascus", "shp"]],
  ["gisExport geojson", "gisExport", ["Damascus", "geojson"]],
  ["gisExport kml", "gisExport", ["Damascus", "kml"]],
  ["alignmentExport landxml", "alignmentExport", ["Damascus", "landxml"]],
  ["alignmentExport ifc", "alignmentExport", ["Damascus", "ifc"]],
  ["timetableExport csv", "timetableExport", ["Damascus", "csv", FEED]],
  ["timetableExport gtfs", "timetableExport", ["Damascus", "gtfs", FEED]],
  ["demandZonesExport", "demandZonesExport", []],
  ["schematicMap svg", "schematicMap", ["Damascus", { line: null, format: "svg" }]],
  [
    "mapView",
    "mapView",
    [
      {
        bbox: [36.25, 33.48, 36.33, 33.54],
        width: 800,
        height: 600,
        streets: false,
        aerial: false,
        labels: true,
      },
    ],
  ],
];

describe.skipIf(!projectRunsBuilt())("the project runs bundle, pinned before it is split", () => {
  it("exports the same names", async () => {
    const m = (await import(
      /* @vite-ignore */ pathToFileURL(join(projectRunsDir(), "project-runs.mjs")).href
    )) as Record<string, unknown>;
    const names = Object.fromEntries(
      Object.keys(m)
        .sort()
        .map((k) => [k, typeof m[k]]),
    );
    await expect(await asJson(names)).toMatchFileSnapshot("./__snapshots__/project-runs-bundle-exports.json");
  });

  it("makes a page's SVG a stand-alone file, and sets up its engines once however often it is asked", async () => {
    const svg = await buildInThread<string>(
      "standaloneSvg",
      [
        '<div class="panel"><svg class="map" viewBox="0 0 10 10" style="cursor:pointer">' +
          '<path class="line" stroke="var(--ink, #1f2937)" d="M0 0L10 10"/>' +
          '<g data-ui="ring"><circle r="2"/><g><circle r="3"/></g></g><circle data-ui="hit" r="4"/>' +
          "<text>Marjeh</text></svg></div>",
      ],
      offline,
    );
    expect(svg).toBe(
      '<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10">' +
        '<path stroke="#1f2937" d="M0 0L10 10"/><text>Marjeh</text></svg>',
    );
    const dir = projectRunsDir();
    const read = (f: string) => new Uint8Array(readFileSync(join(dir, f)));
    expect(
      await buildInThread(
        "initEngines",
        [read("depot_layout_wasm_bg.wasm"), read("rail_design_wasm_bg.wasm")],
        offline,
      ),
    ).toBeUndefined();
  });

  it(
    "gives the same runs, tables, exports and maps for the example project",
    async () => {
      const docs = exampleDocs();
      const seen: Record<string, unknown> = {};
      for (const [name, fn, rest] of BUILDS) {
        seen[name] = fingerprint(await buildInThread(fn, [docs, [], ...rest], offline));
      }
      await expect(await asJson(seen)).toMatchFileSnapshot(
        "./__snapshots__/project-runs-bundle-outputs.json",
      );
    },
    30 * 60_000,
  );
});
