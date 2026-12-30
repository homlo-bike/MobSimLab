import { readFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync, inflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { buildInThread, projectRunsBuilt, svgToPng } from "../src/simulation/project-runs";
import { calendarParams, calendarPlan } from "../src/simulation/calendar";
import { roadScenario, roadParams } from "../src/simulation/road";
import { demandBody } from "../src/simulation/runs.controller";
import { pin } from "./projectRunsPins";
/** Purpose: the files of a zip (a .mslab project, a GTFS feed), by name. */
function unzip(file: string | Buffer): Map<string, Buffer> {
  const b = typeof file === "string" ? readFileSync(file) : file;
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

/** Data calls answered without a network: flat ground, nobody lives anywhere, no buildings, places or streets. */
const offline = (calls: string[]) => async (name: string, args: unknown[]) => {
  calls.push(name);
  if (name === "heights") return (args[0] as unknown[]).map(() => 400);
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
      await pin("roadRun", r);
      expect(r.scenario.lines.length).toBe(8);
      expect(r.scenario.depots?.length).toBe(4);
      expect(r.skipped).toEqual([]);
      expect(roadParams.safeParse(r.params).success).toBe(true);
      expect(roadScenario.safeParse(r.scenario).success).toBe(true);
      // Without streets under it, the railway runs no trams in them, and none is sent.
      expect((r.scenario as { trams?: unknown }).trams).toBeUndefined();
      // The station catchments of the ridership estimate: buildings, places and population, as the page asks;
      // and the railway built over its streets (ground heights and street tiles) for its level crossings.
      expect(new Set(calls)).toEqual(
        new Set(["buildingTile", "placeTile", "population", "heights", "streetTile"]),
      );
    }, 120_000);

    it("sends the railway along when its trams run in the streets", async () => {
      const docs = exampleDocs();
      // A wide street under the first street-level track of the drawing, in the first street tile asked for
      // (one is enough for street running; a street under every track made the build take minutes).
      const rail = docs.railway as {
        origin: [number, number];
        tracks: { level: string; points: { x: number; y: number }[] }[];
      };
      const [lon0, lat0] = rail.origin;
      const k = 111_320 * Math.cos((lat0 * Math.PI) / 180);
      let nodes = "";
      let ways = "";
      let n = 1;
      rail.tracks
        .filter((t) => t.level === "street")
        .slice(0, 1)
        .forEach((t, i) => {
          const ids = t.points.map((p) => {
            nodes += `<node id="${n}" lat="${lat0 + p.y / 111_320}" lon="${lon0 + p.x / k}"/>`;
            return n++;
          });
          const tags = ["highway=primary", "lanes=4", "width=24", `name=Street ${i}`]
            .map((x) => x.split("="))
            .map(([key, v]) => `<tag k="${key}" v="${v}"/>`)
            .join("");
          ways += `<way id="${1000 + i}">${ids.map((id) => `<nd ref="${id}"/>`).join("")}${tags}</way>`;
        });
      let sent = false;
      const streets = (calls: string[]) => async (name: string, args: unknown[]) => {
        if (name !== "streetTile") return offline(calls)(name, args);
        // The API answers a tile it keeps packed, and the build's thread unpacks it.
        const packed = !sent;
        const body = sent ? "" : `${nodes}${ways}`;
        sent = true;
        const xml = `<?xml version="1.0"?><osm version="0.6">${body}</osm>`;
        return packed ? gzipSync(xml) : xml;
      };
      const r = await buildInThread<Built & { scenario: { trams?: Record<string, unknown> } }>(
        "roadRun",
        [docs, [], null, ASK],
        streets([]),
      );
      const trams = r.scenario.trams as { topology: string; lines: string; params: unknown };
      expect(
        (JSON.parse(trams.topology) as { street_running: unknown[] }).street_running.length,
      ).toBeGreaterThan(0);
      expect((JSON.parse(trams.lines) as { service_lines: unknown[] }).service_lines.length).toBeGreaterThan(
        0,
      );
      expect(roadScenario.safeParse(r.scenario).success).toBe(true);
    }, 240_000);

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

/** A country's figures as the economy route gives them: 10 units a US$, 4 an international $, no price rise. */
const ECONOMY = {
  country: { iso3: "SYR", iso2: "SY", name: "Syria", income: "LIC" },
  ppp: { value: 4, year: 2023 },
  fx: { value: 10, year: 2023 },
  usDeflator: { base: { value: 100, year: 2023 }, latest: { value: 100, year: 2023 } },
  source: { name: "test", note: "", licence: "", url: "" },
};

/** Data calls of the cost tables answered without a network: flat ground, one country. */
const costData = (calls: string[]) => async (name: string, args: unknown[]) => {
  calls.push(name);
  if (name === "heights") return (args[0] as unknown[]).map(() => 700);
  if (name === "countryAt") return { iso3: "SYR", iso2: "SY", name: "Syria" };
  if (name === "economy") return ECONOMY;
  if (name === "indicators") return null;
  throw new Error(`unexpected data call ${name}`);
};

type Costs = {
  estimate: { items: { line: string | null; amount: number[] }[]; lines: { id: string }[]; modes: string[] };
  construction: number[];
  operating: number[];
  currency: string | null;
  country: string | null;
  income: string | null;
  notes: string[];
};

describe.skipIf(!projectRunsBuilt())(
  "a project's cost tables worked out on the server, as the Tables tab does",
  () => {
    it("prices the railway (built with its heights) and the street lines at the country's prices", async () => {
      const calls: string[] = [];
      const docs = exampleDocs();
      const r = await buildInThread<Costs>("costTables", [docs, [], null], costData(calls));
      await pin("costTables", r);
      expect(r.notes).toEqual([]);
      expect(r.country).toBe("SY");
      expect(r.currency).toBe("SYP");
      expect(r.income).toBe("LIC");
      // The tram and the bus lines, each with its own items.
      expect(r.estimate.modes).toContain("tram");
      expect(r.estimate.modes).toContain("bus");
      const street = (docs["street-lines"] as { lines: unknown[] }).lines.length;
      expect(r.estimate.lines.length).toBeGreaterThan(street);
      expect(r.construction[1]).toBeGreaterThan(0);
      expect(r.operating[1]).toBeGreaterThan(0);
      expect(r.construction[0]).toBeLessThanOrEqual(r.construction[1]!);
      expect(r.construction[1]).toBeLessThanOrEqual(r.construction[2]!);
      expect(calls).toContain("heights");
      expect(calls).toContain("economy");
    }, 120_000);

    it("shows money in the project's currency, and the country of the area before the one at the drawing", async () => {
      const calls: string[] = [];
      const docs = exampleDocs();
      const prefs = (docs.preferences ?? {}) as { values?: Record<string, number> };
      docs.preferences = { ...prefs, currency: "EUR", values: { ...prefs.values, "currency.per_usd": 0.5 } };
      const local = await buildInThread<Costs>("costTables", [exampleDocs(), [], "SY"], costData([]));
      const r = await buildInThread<Costs>("costTables", [docs, [], "SY"], costData(calls));
      expect(calls).not.toContain("countryAt");
      expect(r.currency).toBe("EUR");
      // 10 SYP a US$ and 0.5 EUR a US$: a twentieth.
      expect(r.construction[1]).toBeCloseTo(local.construction[1]! / 20, 0);
    }, 240_000);
  },
);

describe.skipIf(!projectRunsBuilt())(
  "the Tables tab's scenario comparison worked out on the server (ADR-0035, agent extras)",
  () => {
    it("gives the current design and each saved scenario, with riders, coverage and costs in the country's currency", async () => {
      const docs = exampleDocs();
      const street = docs["street-lines"] as { lines: unknown[] };
      docs.scenarios = {
        scenarios: [
          {
            id: "s1",
            name: "Buses only",
            savedAt: "2026-12-08T10:00:00Z",
            railway: null,
            streetLines: street,
          },
        ],
      };
      type Cmp = {
        designs: {
          id: string | null;
          name: string | null;
          kind: string;
          base: boolean;
          demandRidership: boolean;
          figures: Record<string, number>;
          riders: number[] | null;
          coverage: { people: number; jobs: number } | null;
        }[];
        currency: string;
        rate: number;
        notes: string[];
      };
      const r = await buildInThread<Cmp>("scenarioComparison", [docs, [], null, {}], benefitData([]));
      await pin("scenarioComparison", r);
      // The project's one scenario (it never made more), then the copy saved before scenarios.
      expect(r.designs.map((d) => [d.id, d.name, d.kind, d.base])).toEqual([
        ["default", "Default", "scenario", true],
        ["s1", "Buses only", "copy", false],
      ]);
      // Without a run, every design's riders come from the formulas.
      expect(r.designs.map((d) => d.demandRidership)).toEqual([false, false]);
      const [now, buses] = r.designs.map((d) => d.figures);
      expect(now!.railKm).toBeGreaterThan(0);
      expect(buses!.railKm).toBe(0);
      expect(buses!.streetKm).toBeCloseTo(now!.streetKm!, 6);
      expect(now!.construction).toBeGreaterThan(buses!.construction!);
      // Riders and the people within walking reach, from the benefit tables of each design.
      const [nowD, busesD] = r.designs;
      expect(nowD!.riders![1]).toBeGreaterThan(0);
      expect(busesD!.riders![1]).toBeGreaterThan(0);
      expect(nowD!.coverage!.people).toBeGreaterThan(busesD!.coverage!.people);
      // The country's currency at its rate per US$, as the page shows it.
      expect(r.currency).toBe("SYP");
      expect(r.rate).toBeCloseTo(10, 6);
    }, 480_000);

    it("gives each project scenario its own objects, and its own run's riders where it has one", async () => {
      const docs = exampleDocs();
      const rail = docs.railway as Record<string, unknown>;
      // The railway belongs to the base scenario only; the street lines to both.
      for (const f of ["stations", "tracks", "switches", "signals", "yards", "lines", "changeovers"])
        if (Array.isArray(rail[f]))
          rail[f] = (rail[f] as Record<string, unknown>[]).map((x) => ({ ...x, scenarios: ["now"] }));
      const street = docs["street-lines"] as { lines: { id: string }[] };
      street.lines = street.lines.map((l) => ({ ...l, scenarios: ["now", "buses"] }));
      docs.scenarios = {
        base: "now",
        list: [
          { id: "now", name: "Today" },
          { id: "buses", name: "Buses only" },
        ],
        scenarios: [],
      };
      // A full simulation of "buses" whose riders board the first street line (route ids as the timetable has them).
      const line = "street:0";
      const run = {
        id: "run-buses",
        finishedAt: "2026-12-27T10:00:00.000Z",
        status: "done",
        result: {
          transit: {
            lines: [{ id: line, patterns: [{ stops: ["a"], boardings: { day: [123_456] }, load: {} }] }],
            stops: { a: { name: "A", boardings: 123_456 } },
          },
          zones: [],
        },
      };
      type Cmp = {
        designs: {
          id: string;
          name: string;
          kind: string;
          base: boolean;
          demandRidership: boolean;
          figures: Record<string, number>;
          riders: number[] | null;
        }[];
      };
      const without = await buildInThread<Cmp>(
        "scenarioComparison",
        [docs, [], null, { now: null }],
        benefitData([]),
      );
      const r = await buildInThread<Cmp>(
        "scenarioComparison",
        [docs, [], null, { now: null, buses: run }],
        benefitData([]),
      );
      expect(r.designs.map((d) => [d.id, d.name, d.base, d.demandRidership])).toEqual([
        ["now", "Today", true, false],
        ["buses", "Buses only", false, true],
      ]);
      const [now, buses] = r.designs;
      // Each scenario is worked out from its own objects, as the page's columns.
      expect(now!.figures.railKm).toBeGreaterThan(0);
      expect(buses!.figures.railKm).toBe(0);
      expect(buses!.figures.streetKm).toBeCloseTo(now!.figures.streetKm!, 6);
      // The run's riders replace the formulas' for its scenario only.
      expect(now!.riders).toEqual(without.designs[0]!.riders);
      expect(buses!.riders![1]).not.toBeCloseTo(without.designs[1]!.riders![1]!, 0);
    }, 480_000);
  },
);

type Benefits = {
  estimate: { rows: { id: string; scope: string; values: Record<string, number[]> }[] } | null;
  riders: Record<string, number[]> | null;
  demandRidership: boolean;
  costs: Costs;
  notes: string[];
};

/** Data calls of the benefit tables answered without a network: one country, 2 000 people per station, no map. */
const benefitData = (calls: string[]) => async (name: string, args: unknown[]) => {
  calls.push(name);
  if (name === "population") {
    const areas = args[0] as { id: string }[];
    return {
      year: 2020,
      populations: Object.fromEntries(areas.map((a) => [a.id, 2000])),
      failed: 0,
      reasons: [],
      source: "test",
    };
  }
  if (name === "buildingTile" || name === "placeTile") return [];
  return costData([])(name, args);
};

describe.skipIf(!projectRunsBuilt())(
  "a project's benefit tables worked out on the server, as the Tables tab does",
  () => {
    it("gives each line's riders from the stations' people and the journey planner's travel times", async () => {
      const calls: string[] = [];
      const docs = exampleDocs();
      const r = await buildInThread<Benefits>("benefitTables", [docs, [], null, null], benefitData(calls));
      await pin("benefitTables", r);
      expect(r.estimate).not.toBeNull();
      expect(r.demandRidership).toBe(false);
      expect(r.costs.currency).toBe("SYP");
      const lines = r.estimate!.rows.filter((x) => x.scope === "line");
      expect(lines.length).toBeGreaterThan(0);
      expect(Object.keys(r.riders!)).toEqual(lines.map((x) => x.id));
      const total = r.estimate!.rows.find((x) => x.scope === "total")!;
      expect(total.values.ridership_daily![1]).toBeGreaterThan(0);
      for (const v of Object.values(r.riders!)) expect(v[0]).toBeLessThanOrEqual(v[2]!);
      expect(new Set(calls)).toEqual(
        new Set(["heights", "economy", "indicators", "population", "buildingTile", "placeTile"]),
      );
    }, 240_000);
  },
);

type Network = {
  facts: { id: string; fleet: number; kmPerYear: number }[];
  quantities: { rail: unknown[]; street: unknown[] };
  riders: Record<string, number[]> | null;
  energy: { lines: { id: string }[]; total: Record<string, number> } | null;
  grid: { kgPerKwh: number; year: number } | null;
  notes: string[];
};

describe.skipIf(!projectRunsBuilt())(
  "a project's network tables worked out on the server, as the Tables tab does",
  () => {
    it("gives each line's facts, the infrastructure, riders and energy with the country's grid", async () => {
      const calls: string[] = [];
      const data = async (name: string, args: unknown[]) =>
        name === "appraisal" ? { grid: { kgPerKwh: 0.6, year: 2022 } } : benefitData(calls)(name, args);
      const r = await buildInThread<Network>("networkTables", [exampleDocs(), [], null, null], data);
      await pin("networkTables", r);
      expect(r.facts.length).toBeGreaterThan(8);
      expect(r.quantities.rail.length).toBeGreaterThan(0);
      expect(r.quantities.street.length).toBe(8);
      expect(r.riders).not.toBeNull();
      expect(r.grid).toEqual({ kgPerKwh: 0.6, year: 2022 });
      expect(r.energy!.lines.map((l) => l.id)).toEqual(r.facts.map((f) => f.id));
      // The railway is built once for the network, cost and benefit tables: as many heights as the costs alone.
      const once: string[] = [];
      await buildInThread("costTables", [exampleDocs(), [], null], costData(once));
      const heights = (xs: string[]) => xs.filter((c) => c === "heights").length;
      expect(heights(calls)).toBe(heights(once));
    }, 240_000);
  },
);

type Fares = {
  structure: string;
  currency: string | null;
  zones: number;
  estimate: {
    rows: { id: string; scope: string; avgZones: number | null; gross: number[]; net: number[] }[];
    years: { year: number; net: number[] }[];
  } | null;
  notes: string[];
};

describe.skipIf(!projectRunsBuilt())(
  "a project's fare revenue table worked out on the server, as the Tables tab does",
  () => {
    it("prices each line's boardings at the project's flat fare, year by year", async () => {
      const r = await buildInThread<Fares>("fareTables", [exampleDocs(), [], null, null], benefitData([]));
      await pin("fareTables", r);
      expect(r.structure).toBe("flat");
      expect(r.zones).toBe(0);
      const rows = r.estimate!.rows;
      expect(rows.filter((x) => x.scope === "line").length).toBeGreaterThan(8);
      const total = rows.find((x) => x.id === "total")!;
      expect(total.gross[1]).toBeGreaterThan(0);
      expect(total.net[1]).toBeLessThan(total.gross[1]!);
      expect(r.estimate!.years.length).toBe(30);
    }, 240_000);

    it("counts the Schematic tab's tariff zones for a zonal fare", async () => {
      const docs = exampleDocs();
      const sd = docs.schematic as { areas?: unknown[] };
      const big = 1e7;
      sd.areas = [
        ...(sd.areas ?? []),
        {
          id: "z1",
          kind: "zone",
          points: [
            [-big, -big],
            [big, -big],
            [big, big],
            [-big, big],
          ],
        },
      ];
      docs.fares = { structure: "zonal" };
      const r = await buildInThread<Fares>("fareTables", [docs, [], null, null], benefitData([]));
      expect(r.structure).toBe("zonal");
      expect(r.zones).toBe(1);
      // Every station lies in the one zone: every trip is in one zone.
      const line = r.estimate!.rows.find((x) => x.scope === "line")!;
      expect(line.avgZones).toBeCloseTo(1, 9);
    }, 240_000);
  },
);

type AppraisalOut = {
  currency: string | null;
  rows: { id: string; scope: string; enpv: number[]; bcr: number[]; enpvDraws?: unknown }[] | null;
  years: unknown[] | null;
  tornado: unknown[] | null;
  mca: { lines: { id: string; rank: number }[] } | null;
  base: string | null;
  notes: string[];
};

describe.skipIf(!projectRunsBuilt())(
  "a project's appraisal worked out on the server, as the Tables tab does",
  () => {
    it("gives each line's ENPV and BCR, the cash flow, the tornado and the lines' ranking", async () => {
      const calls: string[] = [];
      const data = async (name: string, args: unknown[]) =>
        name === "appraisal" ? { grid: { kgPerKwh: 0.6, year: 2022 } } : benefitData(calls)(name, args);
      const r = await buildInThread<AppraisalOut>(
        "appraisalTables",
        [exampleDocs(), [], null, null, null],
        data,
      );
      await pin("appraisalTables", r);
      const rows = r.rows!;
      const lines = rows.filter((x) => x.scope === "line");
      expect(lines.length).toBeGreaterThan(8);
      const total = rows.find((x) => x.id === "total")!;
      expect(total.enpv.every(Number.isFinite)).toBe(true);
      expect(total.enpv[0]).toBeLessThanOrEqual(total.enpv[2]!);
      // The draws are left out of the answer.
      expect(total.enpvDraws).toBeUndefined();
      expect(r.years!.length).toBeGreaterThan(20);
      expect(r.tornado!.length).toBeGreaterThan(0);
      expect(r.mca!.lines.map((l) => l.rank).sort((a, b) => a - b)[0]).toBe(1);
      // No base scenario picked; access by band is not saved with the project.
      expect(r.base).toBe("none");
      expect(r.notes.some((n) => n.includes("access by income band"))).toBe(true);
      expect(calls).toContain("indicators");
    }, 240_000);
  },
);

type File = { name: string; type: string; data: string | Uint8Array; note: string | null } | null;

describe.skipIf(!projectRunsBuilt())("a project's exports made on the server, as the page makes them", () => {
  it("exports the network for GIS as GeoPackage and KML", async () => {
    const gpkg = await buildInThread<File>(
      "gisExport",
      [exampleDocs(), [], "Damascus", "gpkg"],
      costData([]),
    );
    await pin("gisExport-gpkg", gpkg);
    expect(gpkg!.name).toBe("damascus-network.gpkg");
    expect(
      Buffer.from(gpkg!.data as Uint8Array)
        .subarray(0, 15)
        .toString(),
    ).toBe("SQLite format 3");
    const kml = await buildInThread<File>("gisExport", [exampleDocs(), [], "Damascus", "kml"], costData([]));
    await pin("gisExport-kml", kml);
    for (const format of ["shp", "geojson"] as const)
      await pin(
        `gisExport-${format}`,
        await buildInThread<File>("gisExport", [exampleDocs(), [], "Damascus", format], costData([])),
      );
    expect(kml!.type).toBe("application/vnd.google-earth.kml+xml");
    expect(kml!.data as string).toContain("<kml");
    // Nothing drawn: nothing to export.
    expect(await buildInThread<File>("gisExport", [{}, [], "Empty", "geojson"], costData([]))).toBeNull();
  }, 120_000);

  it("exports the railway's alignments with their profiles from the ground heights", async () => {
    const calls: string[] = [];
    const r = await buildInThread<File>(
      "alignmentExport",
      [exampleDocs(), [], "Damascus", "landxml"],
      costData(calls),
    );
    await pin("alignmentExport-landxml", r);
    expect(r!.name).toBe("damascus-alignments.xml");
    expect(r!.data as string).toContain("<LandXML");
    expect(r!.note).toBeNull();
    expect(calls).toContain("heights");
    const failing = async (name: string) => {
      if (name === "heights") throw new Error("no terrain");
      return null;
    };
    const flat = await buildInThread<File>(
      "alignmentExport",
      [exampleDocs(), [], "Damascus", "ifc"],
      failing,
    );
    await pin("alignmentExport-ifc-no-heights", flat);
    expect(flat!.name).toBe("damascus-alignments.ifc");
    expect(flat!.note).toContain("vertical profiles are left out");
  }, 120_000);
});

describe.skipIf(!projectRunsBuilt())("a project's timetables and zones exported on the server", () => {
  // A fixed first day: the feed's year holds the holidays from that day on, so it would change with the date the
  // tests run (from 25 December the year from today holds two Christmas Days). 24 December 2026 is the day the
  // GTFS pin was made.
  const FEED = { agencyUrl: "https://example.org", timezone: "Asia/Damascus", from: "2026-12-24" };

  it("exports every stop time of every line and day type as CSV", async () => {
    const r = await buildInThread<File>(
      "timetableExport",
      [exampleDocs(), [], "Damascus", "csv", FEED],
      costData([]),
    );
    await pin("timetableExport-csv", r);
    expect(r!.name).toBe("Damascus-timetables.csv");
    const text = r!.data as string;
    expect(text.split("\n")[0]).toContain("line,mode,day_type");
    expect(text).toContain("weekday");
    expect(text).toContain("tram");
    expect(r!.note).toBeNull();
  }, 240_000);

  it("exports the project's GTFS feed of all day types", async () => {
    const r = await buildInThread<File>(
      "timetableExport",
      [exampleDocs(), [], "Damascus", "gtfs", FEED],
      costData([]),
    );
    await pin("timetableExport-gtfs", r);
    expect(r!.name).toBe("damascus-gtfs.zip");
    const zip = unzip(Buffer.from(r!.data as Uint8Array));
    const files = new Map([...zip].map(([k, v]) => [k, v.toString("utf8")]));
    expect(files.get("agency.txt")).toContain("Asia/Damascus");
    expect(files.get("stop_times.txt")!.split("\n").length).toBeGreaterThan(100);
  }, 240_000);

  it("exports the demand zones as GeoJSON", async () => {
    const r = await buildInThread<File>("demandZonesExport", [exampleDocs(), []], costData([]));
    await pin("demandZonesExport", r);
    expect(r!.name).toBe("zones.geojson");
    const g = JSON.parse(r!.data as string) as { features: unknown[] };
    expect(g.features.length).toBeGreaterThan(10);
    expect(await buildInThread<File>("demandZonesExport", [{}, []], costData([]))).toBeNull();
  }, 120_000);
});

describe.skipIf(!projectRunsBuilt())("a road run's Parquet tables made on the server", () => {
  const RESULT = {
    notes: [],
    lines: [
      {
        index: 0,
        name: "7",
        mode: "bus",
        color: "#b91c1c",
        energy: "battery",
        problem: null,
        notes: [],
        vehicles: 2,
        cycle_s: 1800,
        circuit_m: 8200,
        trips: 12,
        trips_run: 11,
        mean_delay_s: 42.5,
      },
    ],
    events: [{ kind: "gridlock", t: 30_000, vehicle: "0.1", line: 0, lonlat: [36.3, 33.51] }],
    hotspots: [{ kind: "signal", name: "", lonlat: [36.31, 33.52], lost_s: 900, lines: [0] }],
    network: null,
    traffic: null,
    run: null,
  };
  const REPLAY = {
    version: 1,
    begin: 28_800,
    frame_s: 2,
    frames: 10,
    lines: [{ index: 0, name: "7", color: "#b91c1c", mode: "bus" }],
    vehicles: [
      {
        id: "0.1",
        line: 0,
        number: 1,
        slot_out: null,
        slot_in: null,
        f0: 3,
        s: [3_630_000, 3_351_000, 90, 30, 80, 3_630_100, 3_351_000, 90, 32.5, -1],
        st: [28_800, 28_805, 28_830, 1, 29_400, -1, -1, 0],
      },
    ],
    events: [],
  };
  const PERIOD = { from_s: 7 * 3600, to_s: 9 * 3600 };

  it("zips every table as Parquet, the vehicles' with the replay", async () => {
    const r = await buildInThread<File>(
      "roadParquet",
      [RESULT, JSON.stringify(REPLAY), PERIOD],
      costData([]),
    );
    await pin("roadParquet", r);
    expect(r!.name).toBe("road-run-07-00-09-00-parquet.zip");
    expect(r!.note).toBeNull();
    const zip = unzip(Buffer.from(r!.data as Uint8Array));
    expect([...zip.keys()]).toEqual(expect.arrayContaining(["lines.parquet", "trajectories.parquet"]));
    expect(zip.get("lines.parquet")!.subarray(0, 4).toString()).toBe("PAR1");
  });

  it("leaves the vehicles out without a replay, and says so", async () => {
    const r = await buildInThread<File>("roadParquet", [RESULT, null, PERIOD], costData([]));
    const zip = unzip(Buffer.from(r!.data as Uint8Array));
    expect(zip.has("lines.parquet")).toBe(true);
    expect(zip.has("trajectories.parquet")).toBe(false);
    expect(r!.note).toContain("no replay");
  });
});

describe.skipIf(!projectRunsBuilt())("the Schematic tab's maps drawn on the server", () => {
  const mapData = (calls: string[]) => async (name: string, args: unknown[]) => {
    calls.push(name);
    if (name === "water") return { areas: [], rivers: [], sea: [] };
    return costData([])(name, args);
  };
  type Map = File & { png?: { width: number; height: number; scale: number; namePx: number } };

  it("draws the network map as a stand-alone SVG, with the water round it", async () => {
    const calls: string[] = [];
    const docs = exampleDocs();
    const r = await buildInThread<Map>(
      "schematicMap",
      [docs, [], "Damascus", { line: null, format: "svg" }],
      mapData(calls),
    );
    await pin("schematicMap-svg", r);
    expect(r!.name).toBe("damascus.svg");
    const svg = r!.data as string;
    expect(
      svg.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg"'),
    ).toBe(true);
    // As the page's file: no click targets, app classes or dark-mode colours.
    expect(svg).not.toMatch(/data-ui|class=|var\(--/);
    const stations = (docs.railway as { stations: { name: string }[] }).stations;
    expect(svg).toContain(stations[0]!.name);
    expect(calls).toContain("water");
  }, 240_000);

  it("draws a line's strip map with its height profile, and the PNG at twice its size", async () => {
    const calls: string[] = [];
    const docs = exampleDocs();
    const id = `rail:${(docs.railway as { lines: { id: string }[] }).lines[0]!.id}`;
    const r = await buildInThread<Map>(
      "schematicMap",
      [docs, [], "Damascus", { line: id, format: "png" }],
      mapData(calls),
    );
    await pin("schematicMap-png", r);
    expect(r!.name).toMatch(/^damascus-.+\.png$/);
    expect(r!.png!.scale).toBe(2);
    expect(calls).toContain("heights");
    expect(calls).not.toContain("water");
    const png = await svgToPng(r!.data as string, r!.png!.scale);
    expect(Buffer.from(png.subarray(1, 4)).toString()).toBe("PNG");
    expect(Buffer.from(png).readUInt32BE(16)).toBe(Math.round(r!.png!.width * 2));
  }, 240_000);

  it("names the project's lines when asked for one it has not", async () => {
    await expect(
      buildInThread(
        "schematicMap",
        [exampleDocs(), [], "Damascus", { line: "rail:nope", format: "svg" }],
        mapData([]),
      ),
    ).rejects.toThrow(/no line rail:nope; its lines are rail:/);
    expect(
      await buildInThread("schematicMap", [{}, [], "Empty", { line: null, format: "svg" }], mapData([])),
    ).toBeNull();
  }, 240_000);
});

type Calendar = {
  network: { kind: string; topology: string; lines: string } | null;
  params: unknown;
  plan: { mode: string; periods: { label: string }[] };
  cannotRun: string[];
  missing: string[];
  problem: string | null;
};

describe.skipIf(!projectRunsBuilt())(
  "a project's calendar run built on the server, as the Simulator tab builds it",
  () => {
    const data = (calls: string[]) => async (name: string, args: unknown[]) =>
      name === "appraisal" ? { grid: null } : benefitData(calls)(name, args);

    it("runs the drawn railway and counts the Tables tab's day figures over the simulation years", async () => {
      const r = await buildInThread<Calendar>(
        "calendarRun",
        [exampleDocs(), [], null, null, { mode: "years" }],
        data([]),
      );
      await pin("calendarRun-years", r);
      expect(r.problem).toBeNull();
      expect(r.network?.kind).toBe("files");
      expect(JSON.parse(r.network!.lines).service_lines.length).toBeGreaterThan(0);
      expect(r.missing).toEqual([]);
      expect(r.plan.mode).toBe("years");
      expect(r.plan.periods.length).toBeGreaterThan(0);
      expect(calendarPlan.safeParse(r.plan).success).toBe(true);
      expect(calendarParams.safeParse(r.params).success).toBe(true);
    }, 300_000);

    it("runs one date, and refuses a row of more dates than the page takes", async () => {
      const one = await buildInThread<Calendar>(
        "calendarRun",
        [exampleDocs(), [], null, null, { mode: "date", date: "2027-03-15" }],
        data([]),
      );
      await pin("calendarRun-date", one);
      expect(one.plan.periods).toHaveLength(1);
      expect(calendarPlan.safeParse(one.plan).success).toBe(true);
      const many = await buildInThread<Calendar>(
        "calendarRun",
        [exampleDocs(), [], null, null, { mode: "days", from: "2027-01-01", to: "2028-12-31" }],
        data([]),
      );
      expect(many.problem).toContain("at most 366 dates");
    }, 300_000);
  },
);

type Demand = {
  bundle: string;
  values: Record<string, number>;
  summary: { zones: number; stops: number; lines: number };
  problem: string | null;
};

describe.skipIf(!projectRunsBuilt())(
  "a project's demand run built on the server, as the Demand section builds it",
  () => {
    const indicators = { gdpPerCapita: { value: 1000, year: 2022 } };
    const data = (calls: string[]) => async (name: string, args: unknown[]) =>
      name === "indicators" ? (calls.push(name), indicators) : benefitData(calls)(name, args);

    it("gives the zones with their people and the network's lines, valid for the runs route", async () => {
      const calls: string[] = [];
      const r = await buildInThread<Demand>("demandRun", [exampleDocs(), [], null], data(calls));
      await pin("demandRun", r);
      expect(r.problem).toBeNull();
      expect(r.summary.zones).toBeGreaterThan(0);
      expect(r.summary.lines).toBeGreaterThan(0);
      const bundle = JSON.parse(r.bundle) as { zones: unknown[]; economy: { currency: string } };
      expect(bundle.zones.length).toBe(r.summary.zones);
      expect(bundle.economy.currency).toBe("SYP");
      expect(
        demandBody.safeParse({ kind: "demand", bundle: r.bundle, values: r.values, summary: r.summary })
          .success,
      ).toBe(true);
      expect(calls).toContain("population");
    }, 300_000);

    it("is refused as on the page without the country's figures", async () => {
      const r = await buildInThread<Demand>(
        "demandRun",
        [exampleDocs(), [], null],
        async (name: string, args: unknown[]) =>
          name === "indicators" ? Promise.reject(new Error("World Bank down")) : benefitData([])(name, args),
      );
      expect(r.problem).toContain("World Bank down");
    }, 300_000);
  },
);

/** Purpose: OSM XML of a grid of two-way residential streets, `n` by `n`, 0.002° apart, from lon 7, lat 50. */
function gridOsm(n = 6): string {
  const nodes: string[] = [];
  const ways: string[] = [];
  const id = (i: number, j: number) => 1 + i * n + j;
  for (let i = 0; i < n; i++)
    for (let j = 0; j < n; j++)
      nodes.push(
        `<node id="${id(i, j)}" lat="${(50 + i * 0.002).toFixed(4)}" lon="${(7 + j * 0.002).toFixed(4)}"/>`,
      );
  let w = 1000;
  for (let i = 0; i < n; i++) {
    const row = Array.from({ length: n }, (_, j) => `<nd ref="${id(i, j)}"/>`).join("");
    const col = Array.from({ length: n }, (_, j) => `<nd ref="${id(j, i)}"/>`).join("");
    ways.push(`<way id="${w++}">${row}<tag k="highway" v="residential"/><tag k="name" v="Row ${i}"/></way>`);
    ways.push(
      `<way id="${w++}">${col}<tag k="highway" v="residential"/><tag k="name" v="Column ${i}"/></way>`,
    );
  }
  return `<?xml version="1.0" encoding="UTF-8"?><osm version="0.6">${nodes.join("")}${ways.join("")}</osm>`;
}

describe.skipIf(!projectRunsBuilt())("street lines an agent adds, changes and removes", () => {
  const GRID = gridOsm();
  const EMPTY = '<?xml version="1.0" encoding="UTF-8"?><osm version="0.6"></osm>';
  // Tile 14 of lon 7.005, lat 50.005; every other tile is empty.
  const [tx, ty] = [8510, 5556];
  const streets = (asked: string[]) => async (name: string, args: unknown[]) => {
    if (name !== "streetTile") throw new Error(`unexpected data call ${name}`);
    asked.push(`${String(args[0])}/${String(args[1])}`);
    return Number(args[0]) === tx && Number(args[1]) === ty ? GRID : EMPTY;
  };
  type Done = {
    doc: {
      lines: {
        id: string;
        name: string;
        profile: { mode: string };
        points: { kind: string }[];
        view: { legs: { status: string }[]; length_m: number };
        routedWith?: string;
        timing: { headwayMin: number; offPeakHeadwayMin: number };
      }[];
    };
    line: {
      id: string;
      name: string;
      mode: string;
      stops: number;
      length_km: number;
      vehicles_in_peak: number;
    } | null;
    checks: { severity: string; text: string }[];
    unrouted: unknown;
  };
  const points = [{ lonlat: [7.0, 50.0] }, { lonlat: [7.004, 50.0] }, { lonlat: [7.008, 50.004] }];

  it("adds a line routed on the streets with the mode's vehicle and the project's rules", async () => {
    const asked: string[] = [];
    const r = await buildInThread<Done>(
      "streetLineChange",
      [
        { "street-lines": null, preferences: null },
        { action: "add", name: "Ring", mode: "brt", points, headwayMin: 6 },
      ],
      streets(asked),
    );
    expect(asked).toContain(`${tx}/${ty}`);
    const line = r.doc.lines[0]!;
    expect(line.name).toBe("Ring");
    expect(line.profile.mode).toBe("brt");
    expect(line.points.map((p) => p.kind)).toEqual(["end_stop", "stop", "end_stop"]);
    expect(line.timing).toMatchObject({ headwayMin: 6, offPeakHeadwayMin: 12 });
    expect(line.view.legs).toHaveLength(3);
    expect(line.view.legs.every((l) => l.status !== "error")).toBe(true);
    expect(line.view.length_m).toBeGreaterThan(1500);
    expect(line.routedWith).toBeUndefined();
    expect(r.line).toMatchObject({ name: "Ring", mode: "brt", stops: 3 });
    expect(r.line!.vehicles_in_peak).toBeGreaterThan(0);
    expect(r.unrouted).toBeNull();
  });

  it("keeps an agent's notes with a line, and removes them with an empty text", async () => {
    const added = await buildInThread<Done & { doc: { lines: { note?: string }[] } }>(
      "streetLineChange",
      [
        { "street-lines": null, preferences: null },
        { action: "add", name: "Ring", points, note: " Feeder to T1 " },
      ],
      streets([]),
    );
    expect(added.doc.lines[0]!.note).toBe("Feeder to T1");
    const asked: string[] = [];
    const cleared = await buildInThread<Done & { doc: { lines: { note?: string }[] } }>(
      "streetLineChange",
      [
        { "street-lines": added.doc, preferences: null },
        { action: "change", line: "Ring", note: "" },
      ],
      streets(asked),
    );
    expect(cleared.doc.lines[0]!.note).toBeUndefined();
    expect(asked).toEqual([]);
  });

  it("changes a line's timetable without routing it again, and its points with routing", async () => {
    const added = await buildInThread<Done>(
      "streetLineChange",
      [
        { "street-lines": null, preferences: null },
        { action: "add", name: "Ring", points },
      ],
      streets([]),
    );
    const docs = { "street-lines": added.doc, preferences: null };
    const asked: string[] = [];
    const timed = await buildInThread<Done>(
      "streetLineChange",
      [docs, { action: "change", line: "ring", headwayMin: 15, name: "Ring West" }],
      streets(asked),
    );
    expect(asked).toEqual([]);
    expect(timed.doc.lines[0]).toMatchObject({ name: "Ring West", timing: { headwayMin: 15 } });
    expect(timed.doc.lines[0]!.view).toEqual(added.doc.lines[0]!.view);
    const moved = await buildInThread<Done>(
      "streetLineChange",
      [
        docs,
        {
          action: "change",
          line: added.line!.id,
          points: [...points, { lonlat: [7.0, 50.008], kind: "via" }],
        },
      ],
      streets(asked),
    );
    expect(asked.length).toBeGreaterThan(0);
    expect(moved.doc.lines[0]!.points.map((p) => p.kind)).toEqual(["end_stop", "stop", "stop", "via"]);
    expect(moved.doc.lines[0]!.view.legs).toHaveLength(4);
  });

  it("sets the depot a line uses, by id or name, or back to auto", async () => {
    const added = await buildInThread<Done>(
      "streetLineChange",
      [
        { "street-lines": null, preferences: null },
        { action: "add", name: "Ring", points },
      ],
      streets([]),
    );
    const depots = {
      depots: [
        { id: "dp1", name: "North", modes: ["bus"], boundary: [], gates: [], zones: [], layout: null },
      ],
    };
    const docs = { "street-lines": added.doc, preferences: null, depots };
    const set = await buildInThread<{ doc: { lines: Record<string, unknown>[] } }>(
      "streetLineChange",
      [docs, { action: "change", line: "Ring", depot: "north" }],
      streets([]),
    );
    expect(set.doc.lines[0]).toMatchObject({ depotId: "dp1", depotAuto: false });
    const auto = await buildInThread<{ doc: { lines: Record<string, unknown>[] } }>(
      "streetLineChange",
      [
        { ...docs, "street-lines": set.doc },
        { action: "change", line: "Ring", depot: "auto" },
      ],
      streets([]),
    );
    expect(auto.doc.lines[0]!.depotAuto).toBe(true);
    await expect(
      buildInThread(
        "streetLineChange",
        [docs, { action: "change", line: "Ring", depot: "South" }],
        streets([]),
      ),
    ).rejects.toThrow("no depots match");
  });

  it("removes a line, and names the lines there are when one is not found", async () => {
    const added = await buildInThread<Done>(
      "streetLineChange",
      [
        { "street-lines": null, preferences: null },
        { action: "add", name: "Ring", points },
      ],
      streets([]),
    );
    const docs = { "street-lines": added.doc, preferences: null };
    const gone = await buildInThread<Done>(
      "streetLineChange",
      [docs, { action: "remove", line: "Ring" }],
      streets([]),
    );
    expect(gone.doc.lines).toEqual([]);
    expect(gone.line).toBeNull();
    await expect(
      buildInThread("streetLineChange", [docs, { action: "remove", line: "Line 9" }], streets([])),
    ).rejects.toThrow(
      `the project has no street line "Line 9"; its street lines are: Ring (${added.line!.id})`,
    );
    await expect(
      buildInThread(
        "streetLineChange",
        [docs, { action: "add", points: [{ lonlat: [7, 50] }] }],
        streets([]),
      ),
    ).rejects.toThrow("at least two points");
  });
});

describe.skipIf(!projectRunsBuilt())("the railway an agent changes, as the railway tool does", () => {
  // Ground heights everywhere 700 m (Damascus), no other data. Whole terrain tiles as TerrainService.tileHeights
  // answers them: kept between calls, null for a tile asked without points that is not kept yet.
  const tiles = new Map<string, number[]>();
  const data = async (name: string, args: unknown[]) => {
    if (name === "heights") return (args[0] as unknown[]).map(() => 700);
    if (name !== "terrainTiles") return [];
    return (args[0] as { key: string; points?: unknown[] }[]).map((a) => {
      if (!a.points) return tiles.get(a.key) ?? null;
      tiles.set(
        a.key,
        a.points.map(() => 700),
      );
      return tiles.get(a.key)!;
    });
  };
  type Rail = {
    stations: { id: number; name: string; rotation_deg: number; island_platforms: number }[];
    tracks: {
      id: number;
      start: { type: string; station?: number; end?: number };
      end: { type: string; station?: number; end?: number } | null;
      lead_start_m: number;
    }[];
    lines?:
      { id: string; name: string; stations: number[]; vehicle: string; peak_headway_min: number }[] | null;
  };
  type Done = {
    doc: Rail;
    made: number | string | null;
    summary: {
      stations: number;
      tracks: number;
      lines: number;
      errors: number;
      warnings: number;
      track_km: number;
    };
    findings: { severity: string; text: string; element: number | null }[];
    line_problems: { line: string; problem: string }[];
    terrain: string | null;
  };
  const edit = (docs: Record<string, unknown>, ask: Record<string, unknown>) =>
    buildInThread<Done>("railwayEdit", [docs, [], ask], data);

  it("checks the saved railway as the tool's Checks list does", async () => {
    const docs = exampleDocs();
    const r = await buildInThread<Omit<Done, "doc" | "made">>("railwayChecks", [docs, [], {}], data);
    expect(r.summary.stations).toBe((docs.railway as Rail).stations.length);
    expect(r.summary.errors).toBe(0);
    expect(r.findings[0]!.severity).toBe("warning");
    expect(r.terrain).toBeNull();
    expect(await buildInThread("railwayChecks", [{ ...docs, railway: null }, [], {}], data)).toBeNull();
  });

  it("adds a station and joins it with a track on the end facing it", async () => {
    const docs = exampleDocs();
    // 600 m south of Zahira (station 1), on its axis.
    const st = await edit(docs, {
      action: "add_station",
      name: "Qadam",
      lonlat: [36.3006, 33.4788],
      rotation_deg: 90,
    });
    const qadam = st.doc.stations.find((s) => s.id === st.made)!;
    expect(qadam).toMatchObject({ name: "Qadam", rotation_deg: 90, island_platforms: 1 });
    const tr = await edit(
      { ...docs, railway: st.doc },
      { action: "add_track", from: { station: 1 }, to: { station: qadam.id } },
    );
    const t = tr.doc.tracks.find((x) => x.id === tr.made)!;
    expect(t.start).toMatchObject({ type: "station", station: 1 });
    expect(t.end).toMatchObject({ type: "station", station: qadam.id });
    expect(t.lead_start_m).toBeGreaterThan(10);
    expect(tr.summary.tracks).toBe(st.summary.tracks + 1);
    expect(tr.summary.track_km).toBeGreaterThan(st.summary.track_km);
    // A double-track terminus with no crossover: the tool's error, about the new station.
    expect(tr.findings[0]).toMatchObject({ severity: "error", element: qadam.id });
    expect(tr.findings[0]!.text).toContain("no crossover");
  });

  it("works in a stage: what is added carries on into later stages, a change makes a new version", async () => {
    const example = exampleDocs();
    // Every object of the example is in all three stages, as create_project_scenario's copy_from leaves them.
    const all = ["default", "s2", "s3"];
    const inAll = (list: unknown) =>
      Array.isArray(list) ? list.map((x: Record<string, unknown>) => ({ ...x, scenarios: all })) : list;
    const rail = example.railway as Record<string, unknown>;
    const docs = {
      ...example,
      railway: Object.fromEntries(
        Object.entries(rail).map(([k, v]) => [
          k,
          ["stations", "tracks", "switches", "signals", "yards", "lines"].includes(k) ? inAll(v) : v,
        ]),
      ),
      scenarios: {
        scenarios: [],
        list: [
          { id: "default", name: "Stage 1" },
          { id: "s2", name: "Stage 2" },
          { id: "s3", name: "Stage 3" },
        ],
      },
    };
    const st = await edit(docs, {
      action: "add_station",
      name: "Qadam",
      lonlat: [36.3006, 33.4788],
      rotation_deg: 90,
      scenario: "s2",
    });
    const qadam = st.doc.stations.find((s) => s.id === st.made)! as unknown as { scenarios: string[] };
    expect(qadam.scenarios).toEqual(["s2", "s3"]);
    // Station 1 belongs to stage 1 too: stage 1 keeps it, stages 2 and 3 get a new version with two islands.
    const ch = await edit(
      { ...docs, railway: st.doc },
      { action: "change_station", station: 1, island_platforms: 2, scenario: "s2" },
    );
    const done = ch as Done & { versions: { list: string; from: number; to: number }[] };
    expect(done.made).not.toBe(1);
    expect(done.versions).toContainEqual(
      expect.objectContaining({ list: "stations", from: 1, to: done.made }),
    );
    const one = done.doc.stations.find((s) => s.id === 1)! as unknown as Record<string, unknown>;
    expect(one.scenarios).toEqual(["default"]);
    await expect(edit(docs, { action: "remove", id: 1, scenario: "s9" })).rejects.toThrow(/no scenario "s9"/);
  });

  it("joins the station tracks an agent names, and moves a track's end to others", async () => {
    const docs = exampleDocs();
    const st = await edit(docs, {
      action: "add_station",
      name: "Qadam",
      lonlat: [36.3006, 33.4788],
      rotation_deg: 90,
      side_platforms: 2,
      island_platforms: 1,
    });
    type End = { type: string; station?: number; end?: number; tracks?: number[] };
    const siding = await edit(
      { ...docs, railway: st.doc },
      {
        action: "add_track",
        from: { station: st.made, station_tracks: [4] },
        to: { lonlat: [36.3006, 33.4745] },
        tracks: 1,
        use: "storage",
      },
    );
    const t = siding.doc.tracks.find((x) => x.id === siding.made)!;
    expect(t.start as End).toMatchObject({ type: "station", station: st.made, end: 0, tracks: [3] });
    const moved = await edit(
      { ...docs, railway: siding.doc },
      { action: "change_track", track: siding.made, start_station_tracks: [1] },
    );
    expect(moved.doc.tracks.find((x) => x.id === siding.made)!.start as End).toMatchObject({
      station: st.made,
      end: 0,
      tracks: [0],
    });
    await expect(
      edit(
        { ...docs, railway: siding.doc },
        { action: "change_track", track: siding.made, start_station_tracks: [9] },
      ),
    ).rejects.toThrow(/no station track 9 at this end; it has 1; 2; 3; 4/);
    await expect(
      edit(
        { ...docs, railway: st.doc },
        {
          action: "add_track",
          from: { station: st.made, station_tracks: [2] },
          to: { lonlat: [36.3006, 33.4745] },
        },
      ),
    ).rejects.toThrow("a double track joins two adjacent station tracks");
    await expect(
      edit(
        { ...docs, railway: siding.doc },
        { action: "change_track", track: siding.made, end_station_tracks: [1] },
      ),
    ).rejects.toThrow("the track's end is not at a station");
  });

  it("adds, changes and removes a service line, and says what the timetables need", async () => {
    const docs = exampleDocs();
    const added = await edit(docs, {
      action: "add_line",
      name: "T9",
      stations: [1, 2, 3],
      peak_headway_min: 6,
    });
    const l = added.doc.lines!.find((x) => x.id === added.made)!;
    expect(l).toMatchObject({ name: "T9", stations: [1, 2, 3], peak_headway_min: 6 });
    expect(l.vehicle).not.toBe("");
    expect(added.line_problems).toEqual([]);
    // A line needs two stations (Homlo, 14 Dec): fewer are refused, not saved with a problem.
    await expect(
      edit({ ...docs, railway: added.doc }, { action: "change_line", line: "T9", stations: [1] }),
    ).rejects.toThrow("a service line needs at least two stations: give them in stations");
    await expect(edit(docs, { action: "add_line" })).rejects.toThrow("at least two stations");
    await expect(edit(docs, { action: "change_line", line: "T9" })).rejects.toThrow('no service line "T9"');
    await expect(edit(docs, { action: "add_line", stations: [1, 2], vehicle: "nope" })).rejects.toThrow(
      'no train "nope"',
    );
    await expect(edit(docs, { action: "add_line", stations: [1, 99999] })).rejects.toThrow(
      "no station 99999",
    );
    const gone = await edit({ ...docs, railway: added.doc }, { action: "remove_line", line: added.made });
    expect(gone.doc.lines!.some((x) => x.id === added.made)).toBe(false);
  });

  it("adds a crossover that the new terminus needs, and branches a track from a switch", async () => {
    const docs = exampleDocs();
    const st = await edit(docs, { action: "add_station", lonlat: [36.3006, 33.4788], rotation_deg: 90 });
    const tr = await edit(
      { ...docs, railway: st.doc },
      { action: "add_track", from: { station: 1 }, to: { station: st.made } },
    );
    expect(tr.summary.errors).toBeGreaterThan(0);
    const sw = await edit(
      { ...docs, railway: tr.doc },
      { action: "add_switch", kind: "crossover", near: [36.3006, 33.4805] },
    );
    const made = (sw.doc as Rail & { switches: { id: number; kind: string; track: number }[] }).switches.find(
      (w) => w.id === sw.made,
    )!;
    expect(made).toMatchObject({ kind: "crossover", track: tr.made });
    expect(sw.summary.errors).toBe(0);
    await expect(
      edit({ ...docs, railway: tr.doc }, { action: "add_switch", kind: "turnout", near: [36.4, 33.4] }),
    ).rejects.toThrow("no track within 30 m");
    const t = await edit(
      { ...docs, railway: tr.doc },
      { action: "add_switch", kind: "turnout", near: [36.3006, 33.4805], side: 1 },
    );
    const branch = await edit(
      { ...docs, railway: t.doc },
      { action: "add_track", from: { switch: t.made }, to: { lonlat: [36.296, 33.4795] }, tracks: 1 },
    );
    const b = branch.doc.tracks.find((x) => x.id === branch.made)!;
    expect(b.start).toMatchObject({ type: "switch" });
  });

  it("places, changes and resets signals, accepts a finding and sets a yard", async () => {
    const docs = exampleDocs();
    const sig = await edit(docs, {
      action: "add_signal",
      near: [36.3006, 33.4842],
      kind: "block",
      name: "B1",
    });
    const placed = (sig.doc as Rail & { signals: { id: number; kind: string; name: string }[] }).signals;
    expect(placed.find((x) => x.id === sig.made)).toMatchObject({ kind: "block", name: "B1" });
    const moved = await edit(
      { ...docs, railway: sig.doc },
      { action: "change_signal", signal: sig.made, kind: "main" },
    );
    expect(
      (moved.doc as Rail & { signals: { id: number; kind: string }[] }).signals.find(
        (x) => x.id === sig.made,
      )!.kind,
    ).toBe("main");
    const reset = await edit({ ...docs, railway: moved.doc }, { action: "reset_signals" });
    expect((reset.doc as Rail & { signals?: unknown[] }).signals ?? []).toEqual([]);

    const curve = (await edit(docs, { action: "reset_signals" })).findings.find((f) => "accept" in f) as
      { accept: Record<string, unknown>; at: unknown } | undefined;
    expect(curve).toBeDefined();
    const ok = await edit(docs, {
      action: "accept_finding",
      finding: curve!.accept,
      reason: "existing street",
    });
    expect(
      ok.findings.some((f) => (f as { at?: unknown }).at && JSON.stringify(f) === JSON.stringify(curve)),
    ).toBe(false);
    await expect(
      edit(docs, { action: "accept_finding", finding: curve!.accept, reason: " " }),
    ).rejects.toThrow("say why");
    const back = await edit(
      { ...docs, railway: ok.doc },
      { action: "withdraw_finding", finding: curve!.accept },
    );
    expect(back.findings).toContainEqual(curve);

    const running = (docs.railway as Rail).tracks[0]!.id;
    await expect(edit(docs, { action: "set_yard", tracks: [running] })).rejects.toThrow("running track");
  });

  it("gives the tool's catalogue with the checks, and publishes the timetable as Publish does", async () => {
    const docs = exampleDocs();
    const c = await buildInThread<{
      catalogue: {
        turnouts: { id: string }[];
        trains: { id: string }[];
        switches: unknown[];
        diamonds: unknown[];
      };
    }>("railwayChecks", [docs, [], {}], data);
    expect(c.catalogue.turnouts.map((t) => t.id)).toContain("tram-r50");
    expect(c.catalogue.trains.length).toBeGreaterThan(0);
    expect(c.catalogue.switches.length).toBeGreaterThan(0);
    expect(c.catalogue.diamonds.length).toBeGreaterThan(0);
    const p = await buildInThread<{
      timetable: { trips: unknown[]; line_paths?: unknown } | null;
      error: string | null;
      lines: { line: string; trips: number }[];
      days: string[];
    }>("railwayPublish", [docs, [], {}], data);
    expect(p.error).toBeNull();
    expect(p.days).toContain("weekday");
    expect(p.timetable!.trips.length).toBeGreaterThan(0);
    expect(p.timetable!.line_paths).toBeDefined();
    expect(p.lines[0]!.trips).toBeGreaterThan(0);
    await expect(buildInThread("railwayPublish", [{ ...docs, railway: null }, [], {}], data)).rejects.toThrow(
      "no tracks or no service lines",
    );
  }, 180_000);

  it("removes a station as the tool's Delete does, and starts a railway on an empty project", async () => {
    const docs = exampleDocs();
    const n = (docs.railway as Rail).tracks.length;
    const r = await edit(docs, { action: "remove", id: 1 });
    expect(r.doc.stations.some((s) => s.id === 1)).toBe(false);
    // The tracks that joined it keep their shape with a free end.
    expect(r.doc.tracks.length).toBe(n);
    expect(r.doc.tracks.some((t) => t.start.station === 1 || t.end?.station === 1)).toBe(false);
    const first = await edit(
      { ...docs, railway: null },
      {
        action: "add_station",
        lonlat: [36.3, 33.51],
        network_mode: "metro",
        name: "Marjeh",
      },
    );
    expect(first.doc.stations).toHaveLength(1);
    expect((first.doc as Rail & { mode: string }).mode).toBe("metro");
    await expect(edit({ ...docs, railway: null }, { action: "add_line" })).rejects.toThrow("no railway yet");
  });
});

describe.skipIf(!projectRunsBuilt())("files an agent imports, read as the page reads them", () => {
  const data = async (name: string, args: unknown[]) =>
    name === "heights" ? (args[0] as unknown[]).map(() => 700) : [];
  type Done = { target: string; doc: Record<string, unknown>; notes: string[]; read: Record<string, number> };
  const file = (name: string, text: string) => ({ name, bytes: new TextEncoder().encode(text) });
  const imp = (docs: Record<string, unknown>, ask: Record<string, unknown>) =>
    buildInThread<Done>("fileImport", [docs, [], ask], data);

  it("adds railway tracks from GeoJSON lines with the settings given", async () => {
    const docs = exampleDocs();
    const before = (docs.railway as { tracks: unknown[] }).tracks.length;
    const geo = JSON.stringify({
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          properties: { name: "Spur" },
          geometry: {
            type: "LineString",
            coordinates: [
              [36.3, 33.47],
              [36.305, 33.468],
              [36.31, 33.465],
            ],
          },
        },
      ],
    });
    const r = await imp(docs, { kind: "rail_tracks", file: file("spur.geojson", geo), tracks: 1 });
    expect(r.target).toBe("railway");
    expect(r.read.tracks).toBe(1);
    const tracks = r.doc.tracks as { tracks: number }[];
    expect(tracks).toHaveLength(before + 1);
    expect(tracks.at(-1)!.tracks).toBe(1);
    await expect(imp(docs, { kind: "rail_tracks", file: file("x.geojson", "nope") })).rejects.toThrow();
  });

  it("reads demand zones, traffic counts and own vehicles, and refuses a GTFS feed without the importer", async () => {
    const docs = exampleDocs();
    const zone = (name: string, x: number) => ({
      type: "Feature",
      properties: { name, pop: 1200, jobs: 300 },
      geometry: {
        type: "Polygon",
        coordinates: [
          [
            [x, 33.5],
            [x + 0.01, 33.5],
            [x + 0.01, 33.51],
            [x, 33.51],
            [x, 33.5],
          ],
        ],
      },
    });
    const z = await imp(docs, {
      kind: "demand_zones",
      file: file(
        "zones.geojson",
        JSON.stringify({ type: "FeatureCollection", features: [zone("A", 36.3), zone("B", 36.32)] }),
      ),
    });
    expect(z.target).toBe("demand");
    expect(z.doc.source).toBe("own");
    expect(z.read.zones).toBe(2);
    const c = await imp(
      { ...docs, "traffic-counts": null },
      {
        kind: "traffic_counts",
        file: file(
          "counts.csv",
          "name,kind,lon,lat,dir,from,to,cars\nMain St,street,36.3,33.5,N,07:00,08:00,420\n",
        ),
      },
    );
    expect(c.target).toBe("traffic-counts");
    expect((c.doc.counts as unknown[]).length).toBe(1);
    await expect(
      imp(docs, { kind: "vehicles", files: [file("v.json", '{"name":"Nothing"}')] }),
    ).rejects.toThrow(/rejected|not readable/);
    await expect(imp(docs, { kind: "gtfs", file: file("f.zip", "PK") })).rejects.toThrow();
  });
});

describe.skipIf(!projectRunsBuilt())("the street layout an agent reads and changes", () => {
  // The grid of the street line tests, with a bridge, a roundabout way and traffic lights at node 8.
  const GRID = gridOsm()
    .replace(
      '<tag k="name" v="Row 0"/>',
      '<tag k="name" v="Row 0"/><tag k="bridge" v="yes"/><tag k="layer" v="1"/>',
    )
    .replace('<tag k="name" v="Column 0"/>', '<tag k="name" v="Column 0"/><tag k="junction" v="roundabout"/>')
    .replace(/<node id="8" ([^/]*)\/>/, '<node id="8" $1><tag k="highway" v="traffic_signals"/></node>');
  const EMPTY = '<?xml version="1.0" encoding="UTF-8"?><osm version="0.6"></osm>';
  const [tx, ty] = [8510, 5556];
  const data = async (name: string, args: unknown[]) => {
    if (name !== "streetTile") throw new Error(`unexpected data call ${name}`);
    return Number(args[0]) === tx && Number(args[1]) === ty ? GRID : EMPTY;
  };
  type Street = {
    way: number;
    name: string;
    bridge: boolean;
    layer: number;
    roundabout: boolean;
    at: [number, number];
    effective: { traffic_lanes: number; bus_lane: boolean };
    lanes?: unknown[];
    verdicts?: unknown[];
  };
  type Junction = {
    nodes: number[];
    at: [number, number];
    osm_control: string;
    control: string;
    crossing: boolean;
  };
  const BOX = [7.0, 50.0, 7.012, 50.012];

  it("reads streets with bridges and roundabouts, and junctions with OSM's control", async () => {
    const r = await buildInThread<{ streets: Street[]; junctions: Junction[]; driving_side: string }>(
      "streetLayout",
      [{}, { action: "read", bbox: BOX, include_lanes: true }],
      data,
    );
    expect(r.driving_side).toBe("right");
    const row0 = r.streets.find((s) => s.name === "Row 0")!;
    expect(row0).toMatchObject({ bridge: true, layer: 1, roundabout: false });
    expect(row0.lanes!.length).toBeGreaterThan(0);
    expect(r.streets.find((s) => s.name === "Column 0")!.roundabout).toBe(true);
    expect(r.junctions.length).toBeGreaterThan(0);
    expect(r.junctions.some((j) => j.nodes.includes(8) && j.osm_control === "signals")).toBe(true);
    await expect(
      buildInThread("streetLayout", [{}, { action: "read", bbox: [6.9, 49.9, 7.2, 50.2] }], data),
    ).rejects.toThrow("street tiles");
  });

  it("changes a street and a junction as the editor does", async () => {
    const read = await buildInThread<{ streets: Street[]; junctions: Junction[] }>(
      "streetLayout",
      [{}, { action: "read", bbox: BOX }],
      data,
    );
    const row2 = read.streets.find((s) => s.name === "Row 2")!;
    const st = await buildInThread<{ target: string; doc: { way: number }[]; street: Street }>(
      "streetLayout",
      [{}, { action: "set_street", way: row2.way, at: row2.at, traffic_lanes: 1, bus_lane: true }],
      data,
    );
    expect(st.target).toBe("street-setups");
    expect(st.doc).toEqual([
      expect.objectContaining({ way: row2.way, traffic_lanes: 1, bus_lane: true, name: "Row 2" }),
    ]);
    expect(st.street.effective).toMatchObject({ traffic_lanes: 1, bus_lane: true });
    expect(st.street.verdicts!.length).toBeGreaterThan(0);
    const custom = await buildInThread<{ doc: { sections?: unknown[] }[] }>(
      "streetLayout",
      [
        { "street-setups": st.doc },
        { action: "set_street", way: row2.way, at: row2.at, template: "centreBus" },
      ],
      data,
    );
    expect(custom.doc[0]!.sections!.length).toBeGreaterThan(2);
    await expect(
      buildInThread(
        "streetLayout",
        [{}, { action: "set_street", way: row2.way, at: row2.at, sections: [{ kind: "lane", width: 3 }] }],
        data,
      ),
    ).rejects.toThrow("needs users");
    const j = read.junctions.find((x) => x.nodes.includes(8))!;
    const js = await buildInThread<{ target: string; doc: { control: string }[]; junction: Junction }>(
      "streetLayout",
      [{}, { action: "set_junction", at: j.at, control: "all_way_stop" }],
      data,
    );
    expect(js.target).toBe("junction-setups");
    expect(js.doc[0]).toMatchObject({ control: "all_way_stop" });
    expect(js.junction).toMatchObject({ osm_control: "signals", control: "all_way_stop" });
    const back = await buildInThread<{ doc: unknown[] }>(
      "streetLayout",
      [{ "junction-setups": js.doc }, { action: "set_junction", at: j.at, reset: true }],
      data,
    );
    expect(back.doc).toEqual([]);
  });

  it("changes the base scenario's setup and keeps another scenario's of the same street and junction", async () => {
    const read = await buildInThread<{ streets: Street[]; junctions: Junction[] }>(
      "streetLayout",
      [{}, { action: "read", bbox: BOX }],
      data,
    );
    const row2 = read.streets.find((s) => s.name === "Row 2")!;
    const s2 = { way: row2.way, traffic_lanes: 4, scenarios: ["s2"] };
    const st = await buildInThread<{ doc: { way: number }[]; street: Street }>(
      "streetLayout",
      [
        { "street-setups": [s2, { way: row2.way, traffic_lanes: 2 }] },
        { action: "set_street", way: row2.way, at: row2.at, traffic_lanes: 1 },
      ],
      data,
    );
    expect(st.street.effective).toMatchObject({ traffic_lanes: 1 });
    expect(st.doc).toEqual([expect.objectContaining({ way: row2.way, traffic_lanes: 1 }), s2]);
    // The base scenario is the project's own choice.
    const other = await buildInThread<{ doc: { way: number }[] }>(
      "streetLayout",
      [
        {
          "street-setups": [{ way: row2.way, traffic_lanes: 2, scenarios: ["s3"] }, s2],
          scenarios: { base: "s2" },
        },
        { action: "set_street", way: row2.way, at: row2.at, traffic_lanes: 1 },
      ],
      data,
    );
    expect(other.doc).toEqual([
      expect.objectContaining({ traffic_lanes: 1, scenarios: ["s2"] }),
      { way: row2.way, traffic_lanes: 2, scenarios: ["s3"] },
    ]);
    const j = read.junctions.find((x) => x.nodes.includes(8))!;
    // Started over, the only setup there stays in its scenario too.
    const reset = await buildInThread<{ doc: { way: number }[] }>(
      "streetLayout",
      [
        { "street-setups": [{ ...s2, bus_lane: true }] },
        { action: "set_street", way: row2.way, at: row2.at, reset: true, traffic_lanes: 3 },
      ],
      data,
    );
    expect(reset.doc).toEqual([expect.objectContaining({ traffic_lanes: 3, scenarios: ["s2"] })]);
    expect(reset.doc[0]).not.toHaveProperty("bus_lane");
    const own = { nodes: j.nodes, control: "none", signals: false, lonlat: j.at, scenarios: ["s2"] };
    const js = await buildInThread<{ doc: unknown[] }>(
      "streetLayout",
      [{ "junction-setups": [own] }, { action: "set_junction", at: j.at, control: "all_way_stop" }],
      data,
    );
    // The only setup there is the other scenario's: it is changed, and stays in that scenario.
    expect(js.doc).toEqual([expect.objectContaining({ control: "all_way_stop", scenarios: ["s2"] })]);
  });
});

describe.skipIf(!projectRunsBuilt())("the map an agent looks at", () => {
  const [tx, ty] = [8510, 5556];
  const data = async (name: string, args: unknown[]) => {
    if (name !== "streetTile") throw new Error(`unexpected data call ${name}`);
    return Number(args[0]) === tx && Number(args[1]) === ty
      ? gridOsm().replace('<tag k="name" v="Row 0"/>', '<tag k="name" v="Row 0"/><tag k="bridge" v="yes"/>')
      : '<?xml version="1.0" encoding="UTF-8"?><osm version="0.6"></osm>';
  };
  const ask = {
    bbox: [7.0, 50.0, 7.012, 50.008] as [number, number, number, number],
    width: 600,
    height: 400,
    streets: true,
    aerial: false,
    labels: true,
    scenario: {
      stops: [
        { id: "s1", name: "Market", lon: 7.002, lat: 50.002 },
        { id: "s2", name: "School", lon: 7.008, lat: 50.006 },
      ],
      lines: [
        {
          id: "l1",
          name: "T1",
          colour: "#aa3300",
          coords: [
            [
              [7.002, 50.002],
              [7.008, 50.006],
            ],
          ],
        },
      ],
    },
    marks: [{ at: [7.006, 50.004] as [number, number], label: "Candidate A" }],
  };

  it("draws the streets, a scenario and marks with a grid, and a PNG of it", async () => {
    const v = await buildInThread<{ svg: string; notes: string[]; counts: Record<string, number> }>(
      "mapView",
      [{}, [], ask],
      data,
    );
    await pin("mapView", v);
    expect(v.counts.streets).toBeGreaterThan(0);
    expect(v.counts).toMatchObject({ scenario_stops: 2, scenario_lines: 1, marks: 1 });
    expect(v.svg).toContain("Market");
    expect(v.svg).toContain("Candidate A");
    expect(v.svg).toContain("OpenStreetMap");
    expect(v.svg).toMatch(/>50\.00\d</);
    const png = await svgToPng(v.svg, 1);
    expect(Buffer.from(png.subarray(1, 4)).toString()).toBe("PNG");
  });

  it("leaves the streets out of an area too large, and says so", async () => {
    const v = await buildInThread<{ notes: string[]; counts: Record<string, number> }>(
      "mapView",
      [{}, [], { ...ask, bbox: [6.9, 49.9, 7.3, 50.2], scenario: null, marks: [] }],
      data,
    );
    expect(v.counts.streets).toBeUndefined();
    expect(v.notes[0]).toContain("smaller area");
  });
});

describe.skipIf(!projectRunsBuilt())("the depots an agent makes and changes", () => {
  const none = async (name: string) => {
    throw new Error(`unexpected data call ${name}`);
  };
  // A 120 m × 80 m plot at 7.0 E, 50.0 N, with its gate on the south side.
  const o: [number, number] = [7.0, 50.0];
  const at = (x: number, y: number): [number, number] => [
    o[0] + x / (111_320 * Math.cos((o[1] * Math.PI) / 180)),
    o[1] + y / 111_320,
  ];
  const outline = [at(0, 0), at(120, 0), at(120, 80), at(0, 80)];
  type Depot = {
    id: string;
    name: string;
    area_m2: number;
    gates: { kind: string }[];
    zones: { kind: string }[];
    layout: { lanes: { id: string; slots: number; entry: [number, number] }[] } | null;
    checks: { issues: { severity: string; message: string }[]; slots: { parking: number } } | null;
    sizing?: { area_m2: number } | null;
  };
  type Done = { doc: { depots: Depot[] } | null; depots: Depot[]; layout_issues?: unknown[] };

  it("makes a depot laid out by Auto layout, with the tool's checks", async () => {
    const r = await buildInThread<Done>(
      "depotEdit",
      [
        { depots: null, "street-lines": null, preferences: null, fleet: null },
        [],
        { action: "set", name: "North", outline, gates: [{ kind: "both", at: at(60, -3) }] },
      ],
      none,
    );
    const d = r.depots[0]!;
    expect(d.name).toBe("North");
    expect(d.area_m2).toBeGreaterThan(9000);
    expect(d.zones.map((z) => z.kind)).toEqual(["parking"]);
    expect(d.layout!.lanes.length).toBeGreaterThan(0);
    expect(d.checks!.slots.parking).toBeGreaterThan(10);
    expect(r.doc!.depots).toHaveLength(1);

    // Read with Dynamic sizing; then shrink a lane, then remove the depot.
    const docs = { depots: r.doc, "street-lines": null, preferences: null, fleet: null };
    const read = await buildInThread<Done>("depotEdit", [docs, [], { action: "read", sizing: true }], none);
    expect(read.doc).toBeNull();
    expect(read.depots[0]!).toHaveProperty("sizing");
    const lane = d.layout!.lanes[0]!;
    const fewer = await buildInThread<Done>(
      "depotEdit",
      [docs, [], { action: "lane", depot: "north", lane: lane.id, slots: 1 }],
      none,
    );
    expect(fewer.depots[0]!.layout!.lanes.find((l) => l.id === lane.id)!.slots).toBe(1);
    const gone = await buildInThread<Done>("depotEdit", [docs, [], { action: "remove", depot: d.id }], none);
    expect(gone.doc!.depots).toEqual([]);
  });

  it("refuses what the tool would not do, saying why", async () => {
    const empty = { depots: null, "street-lines": null, preferences: null, fleet: null };
    await expect(buildInThread("depotEdit", [empty, [], { action: "set", name: "X" }], none)).rejects.toThrow(
      "needs its outline",
    );
    await expect(buildInThread("depotEdit", [empty, [], { action: "set", outline }], none)).rejects.toThrow(
      "at least one gate",
    );
    await expect(
      buildInThread("depotEdit", [empty, [], { action: "remove", depot: "x" }], none),
    ).rejects.toThrow("no depot x");
  });
});

describe.skipIf(!projectRunsBuilt())("the signal corridors an agent makes", () => {
  const [tx, ty] = [8510, 5556];
  const data = async (name: string, args: unknown[]) => {
    if (name !== "streetTile") throw new Error(`unexpected data call ${name}`);
    return Number(args[0]) === tx && Number(args[1]) === ty
      ? gridOsm()
      : '<?xml version="1.0" encoding="UTF-8"?><osm version="0.6"></osm>';
  };
  type Done = {
    doc: { corridors: { id: string; junctions: { nodes: number[]; approaches: unknown[] }[] }[] } | null;
    corridors: {
      id: string;
      name: string;
      wave: string;
      junctions: { name: string | null }[];
      plan: {
        cycle_s: number;
        junctions: { offset_s: number; main_green_s: number }[];
        band_a_s: number;
      } | null;
    }[];
  };
  const empty = { "signal-corridors": null, "street-lines": null, "street-setups": null, preferences: null };

  it("picks the junctions along a street and gives the green-wave plan", async () => {
    const r = await buildInThread<Done>(
      "signalCorridors",
      [
        empty,
        {
          action: "set",
          name: "Row 2",
          junctions: [
            [7.002, 50.004],
            [7.004, 50.004],
            [7.006, 50.004],
          ],
          speed_kmh: 40,
        },
      ],
      data,
    );
    const c = r.corridors[0]!;
    expect(c.name).toBe("Row 2");
    expect(c.junctions).toHaveLength(3);
    expect(c.junctions[0]!.name).toContain("Row 2");
    expect(r.doc!.corridors[0]!.junctions.every((j) => j.approaches.length >= 3)).toBe(true);
    expect(c.plan!.cycle_s).toBeGreaterThan(0);
    expect(c.plan!.junctions).toHaveLength(3);

    const docs = { ...empty, "signal-corridors": r.doc };
    const read = await buildInThread<Done>("signalCorridors", [docs, { action: "read" }], data);
    expect(read.doc).toBeNull();
    expect(read.corridors[0]!.plan!.cycle_s).toBe(c.plan!.cycle_s);
    await expect(
      buildInThread("signalCorridors", [docs, { action: "set", corridor: "row 2", wave: "line" }], data),
    ).rejects.toThrow("needs the line");
    const gone = await buildInThread<Done>(
      "signalCorridors",
      [docs, { action: "remove", corridor: c.id }],
      data,
    );
    expect(gone.doc!.corridors).toEqual([]);
    await expect(
      buildInThread(
        "signalCorridors",
        [
          empty,
          {
            action: "set",
            junctions: [
              [7.002, 50.004],
              [7.0021, 50.0041],
            ],
          },
        ],
        data,
      ),
    ).rejects.toThrow("same junction");
  });
});

describe.skipIf(!projectRunsBuilt())("the project values and fleet an agent changes", () => {
  const none = async (name: string) => {
    throw new Error(`unexpected data call ${name}`);
  };
  type Param = {
    key: string;
    kind: string;
    library: Record<string, unknown>;
    project: Record<string, unknown>;
  };
  type Prefs = {
    doc: Record<string, unknown> | null;
    params?: Param[];
    changed?: string[];
    settings?: Record<string, unknown>;
  };

  it("reads the library's values and sets the project's own, with a reason", async () => {
    const read = await buildInThread<Prefs>(
      "projectPreferences",
      [{ preferences: null }, { action: "read" }],
      none,
    );
    expect(read.doc).toBeNull();
    const p = read.params!.find(
      (x) => x.kind === "number" && Array.isArray(x.library["*"] ?? Object.values(x.library)[0]),
    )!;
    expect(p).toBeDefined();
    const mode = "*" in p.library ? undefined : Object.keys(p.library)[0];
    const set = await buildInThread<Prefs>(
      "projectPreferences",
      [
        { preferences: null },
        {
          action: "set",
          values: [{ key: p.key, ...(mode ? { mode } : {}), value: 1.5, reason: "local survey" }],
          currency: "CHF",
          simulation_years: { first: 2030, last: 2060 },
        },
      ],
      none,
    );
    expect(set.doc).not.toBeNull();
    expect(set.changed!.length).toBeGreaterThan(0);
    expect(set.settings!.currency).toBe("CHF");
    const again = await buildInThread<Prefs>(
      "projectPreferences",
      [{ preferences: set.doc }, { action: "read", changed_only: true }],
      none,
    );
    const mine = again.params!.find((x) => x.key === p.key)!;
    expect(Object.values(mine.project)).toContain(1.5);
  });

  it("sets how the Checks panel shows a design rule, and back to as found", async () => {
    const set = await buildInThread<Prefs>(
      "projectPreferences",
      [{ preferences: null }, { action: "set", checks: { curve_radius: "off", gradient: "info" } }],
      none,
    );
    expect(set.settings!.checks).toEqual({ curve_radius: "off", gradient: "info" });
    const back = await buildInThread<Prefs>(
      "projectPreferences",
      [{ preferences: set.doc }, { action: "set", checks: { curve_radius: null } }],
      none,
    );
    expect(back.settings!.checks).toEqual({ gradient: "info" });
    await expect(
      buildInThread(
        "projectPreferences",
        [{ preferences: null }, { action: "set", checks: { no_rule: "off" } }],
        none,
      ),
    ).rejects.toThrow(/no design rule no_rule/);
  });

  it("refuses a parameter the library does not have", async () => {
    await expect(
      buildInThread(
        "projectPreferences",
        [{ preferences: null }, { action: "set", values: [{ key: "no.such.key", value: 1 }] }],
        none,
      ),
    ).rejects.toThrow();
  });

  type Fleet = {
    doc: { units: { id: string; number: string; status: string }[] } | null;
    fleet: {
      units: { id: string; number: string; status: string }[];
      by_vehicle: { vehicle: string; count: number; active: number }[];
    };
    catalogue?: { id: string; mode: string }[];
    added?: number;
  };
  const docs = (fleet: unknown) => ({ fleet, depots: null, preferences: null });

  it("adds, changes and removes fleet vehicles", async () => {
    const read = await buildInThread<Fleet>(
      "fleetEdit",
      [docs(null), [], { action: "read", catalogue: true }],
      none,
    );
    const vehicle = read.catalogue![0]!.id;
    const add = await buildInThread<Fleet>(
      "fleetEdit",
      [docs(null), [], { action: "add_units", vehicle, count: 3, first_number: "101", year: 2028 }],
      none,
    );
    expect(add.added).toBe(3);
    expect(add.fleet.units.map((u) => u.number)).toEqual(["101", "102", "103"]);
    const change = await buildInThread<Fleet>(
      "fleetEdit",
      [docs(add.doc), [], { action: "change_units", units: ["102"], status: "reserve" }],
      none,
    );
    expect(change.fleet.by_vehicle[0]).toMatchObject({ vehicle, count: 3, active: 2 });
    const remove = await buildInThread<Fleet>(
      "fleetEdit",
      [docs(change.doc), [], { action: "remove_units", units: ["101"] }],
      none,
    );
    expect(remove.fleet.units.map((u) => u.number)).toEqual(["102", "103"]);
  });

  it("refuses a vehicle type the project does not have", async () => {
    await expect(
      buildInThread(
        "fleetEdit",
        [docs(null), [], { action: "add_units", vehicle: "no-such-tram", count: 1, first_number: "1" }],
        none,
      ),
    ).rejects.toThrow(/no-such-tram/);
  });
});

describe.skipIf(!projectRunsBuilt())("the design checks an agent reads", () => {
  const GRID = gridOsm();
  const EMPTY = '<?xml version="1.0" encoding="UTF-8"?><osm version="0.6"></osm>';
  const [tx, ty] = [8510, 5556];
  const streets = async (name: string, args: unknown[]) => {
    if (name !== "streetTile") throw new Error(`unexpected data call ${name}`);
    return Number(args[0]) === tx && Number(args[1]) === ty ? GRID : EMPTY;
  };
  const points = [{ lonlat: [7.0, 50.0] }, { lonlat: [7.004, 50.0] }, { lonlat: [7.008, 50.004] }];
  type Line = { timing: { firstMin: number; lastMin: number } };
  type Finding = {
    part: string;
    about: string;
    severity: string;
    found_as?: string;
    rule?: string;
    off?: true;
    text: string;
  };
  type Checked = {
    rules: { id: string; setting: string; found: number; cite: string }[];
    findings: Finding[];
    counts: Record<string, number>;
    turned_off: number;
    notes: string[];
  };
  const ring = async () =>
    (
      await buildInThread<{ doc: { lines: Line[] } }>(
        "streetLineChange",
        [
          { "street-lines": null, preferences: null },
          { action: "add", name: "Ring", mode: "brt", points },
        ],
        streets,
      )
    ).doc;
  const check = (docs: Record<string, unknown>, ask: Record<string, unknown>) =>
    buildInThread<Checked>(
      "designChecks",
      [docs, [], { modes: ["brt"], parts: ["street_lines"], ...ask }],
      streets,
    );

  it("lists the rules of the project's modes and the street line tool's findings with their rules", async () => {
    const lines = await ring();
    lines.lines[0]!.timing = { ...lines.lines[0]!.timing, firstMin: 600, lastMin: 300 };
    const r = await check({ "street-lines": lines, preferences: null }, {});
    expect(r.rules.map((x) => x.id)).toEqual(
      expect.arrayContaining(["dedicated_lanes", "line_directness", "swept_path"]),
    );
    expect(r.rules.map((x) => x.id)).not.toContain("curve_radius");
    expect(r.rules.every((x) => x.setting === "as found" && x.cite.length > 0)).toBe(true);
    const timing = r.findings.find((f) => f.text.includes("last departure"));
    expect(timing).toMatchObject({ part: "street_lines", about: "Ring", severity: "error" });
    expect(timing!.rule).toBeUndefined();
    expect(r.counts.error).toBeGreaterThan(0);
    expect(r.notes).toEqual([]);
  });

  it("shows each rule as the project's settings want it, and lists rules turned off only when asked", async () => {
    const lines = (await ring()) as unknown as {
      lines: { view: { points: Record<string, unknown>[] } }[];
    };
    // The line's engine said its route is indirect (the line directness rule), as a warning at its first point.
    Object.assign(lines.lines[0]!.view.points[0]!, {
      status: "warning",
      message: "The route is indirect",
      message_msg: {
        key: "street.line.indirect",
        args: { from: "A", to: "B", length: "3 km", straight: "1 km", ratio: "3", limit: "1.4" },
      },
    });
    const plain = await check({ "street-lines": lines, preferences: null }, {});
    expect(plain.findings.find((f) => f.rule === "line_directness")).toMatchObject({ severity: "warning" });
    expect(plain.rules.find((x) => x.id === "line_directness")).toMatchObject({
      found: 1,
      setting: "as found",
    });
    const prefs = (s: string) => ({ values: {}, checks: { line_directness: s } });
    const off = await check({ "street-lines": lines, preferences: prefs("off") }, {});
    expect(off.findings.some((f) => f.rule === "line_directness")).toBe(false);
    expect(off.turned_off).toBe(1);
    expect(off.rules.find((x) => x.id === "line_directness")).toMatchObject({ setting: "off" });
    const listed = await check({ "street-lines": lines, preferences: prefs("off") }, { include_off: true });
    expect(listed.findings.find((f) => f.rule === "line_directness")).toMatchObject({ off: true });
    const error = await check({ "street-lines": lines, preferences: prefs("error") }, {});
    expect(error.findings.find((f) => f.rule === "line_directness")).toMatchObject({
      severity: "error",
      found_as: "warning",
    });
    expect(error.findings[0]!.rule).toBe("line_directness");
  });

  it("names a street line finding's point by its position in the line, not the engine's point id", async () => {
    const lines = (await ring()) as unknown as {
      lines: { view: { points: Record<string, unknown>[] } }[];
    };
    const pts = lines.lines[0]!.view.points;
    // Points added in the street line tool keep their ids, so ids no longer follow the positions.
    pts.forEach((p, i) => Object.assign(p, { id: 100 + (pts.length - i) }));
    Object.assign(pts[1]!, { status: "warning", message: "The stop is close to a junction" });
    const r = await check({ "street-lines": lines, preferences: null }, {});
    const f = r.findings.find((x) => x.text.includes("close to a junction")) as Finding & { point?: number };
    expect(f.point).toBe(1);
    expect(f.text).toContain("2");
  });

  it("checks stop spacing against the project's own range of the line's mode", async () => {
    const lines = await ring();
    const prefs = { values: { "check.stop_spacing_min_m.brt": 5000, "check.stop_spacing_max_m.brt": 8000 } };
    const r = await check({ "street-lines": lines, preferences: prefs }, { parts: ["stop_spacing"] });
    const spacing = r.findings.filter((f) => f.rule === "stop_spacing");
    expect(spacing.length).toBeGreaterThan(0);
    expect(spacing[0]).toMatchObject({ part: "stop_spacing", about: "Ring", severity: "warning" });
    expect(r.rules.find((x) => x.id === "stop_spacing")).toMatchObject({ found: spacing.length });
    const fine = await check({ "street-lines": lines, preferences: null }, { parts: ["stop_spacing"] });
    expect(fine.findings.filter((f) => f.severity === "warning")).toEqual([]);
  });

  it("checks one line's swept paths, and refuses a line the project does not have", async () => {
    const lines = await ring();
    const r = await check({ "street-lines": lines, preferences: null }, { line: "ring", swept: true });
    expect(r.notes).toEqual([]);
    expect(r.findings.every((f) => f.about === "Ring")).toBe(true);
    await expect(check({ "street-lines": lines, preferences: null }, { line: "Tram 9" })).rejects.toThrow(
      /no street line Tram 9/,
    );
  });

  it("gives an empty check for a project with nothing drawn", async () => {
    const r = await buildInThread<Checked>(
      "designChecks",
      [
        { "street-lines": null, railway: null, depots: null, preferences: null },
        [],
        { modes: ["tram", "brt"] },
      ],
      streets,
    );
    expect(r.findings).toEqual([]);
    expect(r.rules.map((x) => x.id)).toContain("curve_radius");
  });
});

describe.skipIf(!projectRunsBuilt())("the schematic an agent reads and changes", () => {
  const GRID = gridOsm();
  const EMPTY = '<?xml version="1.0" encoding="UTF-8"?><osm version="0.6"></osm>';
  const streets = async (name: string, args: unknown[]) => {
    if (name !== "streetTile") throw new Error(`unexpected data call ${name}`);
    return Number(args[0]) === 8510 && Number(args[1]) === 5556 ? GRID : EMPTY;
  };
  const points = [
    { lonlat: [7.0, 50.0], name: "West" },
    { lonlat: [7.004, 50.0], name: "Middle" },
    { lonlat: [7.008, 50.004], name: "East" },
  ];
  type Done = {
    doc: Record<string, unknown> | null;
    unit_m: number;
    stations: {
      key: string;
      name: string;
      at: [number, number];
      moved: boolean;
      label?: number;
      statuses?: string[];
    }[];
    areas: { id: string; name: string }[];
    settings: Record<string, unknown>;
  };

  it("lists the diagram's stations, and moves one, places a label, sets a status and adds a zone", async () => {
    const lines = (
      await buildInThread<{ doc: unknown }>(
        "streetLineChange",
        [
          { "street-lines": null, preferences: null },
          { action: "add", name: "Ring", mode: "brt", points },
        ],
        streets,
      )
    ).doc;
    const docs = { "street-lines": lines, preferences: null, schematic: null };
    const read = await buildInThread<Done>("schematicEdit", [docs, [], { action: "read" }], streets);
    expect(read.doc).toBeNull();
    expect(read.stations.length).toBeGreaterThanOrEqual(3);
    expect(read.unit_m).toBeGreaterThan(0);
    const middle = read.stations.find((s) => s.name === "Middle")!;
    const to: [number, number] = [middle.at[0] + 200, middle.at[1] + 300];
    const set = await buildInThread<Done>(
      "schematicEdit",
      [
        docs,
        [],
        {
          action: "set",
          move: { Middle: to },
          labels: { West: 2 },
          statuses: { East: ["airport"] },
          switches: { curves: false },
          areas: [
            {
              name: "Zone A",
              kind: "zone",
              color: "#336699",
              points: [
                [0, 0],
                [500, 0],
                [500, 500],
              ],
            },
          ],
        },
      ],
      streets,
    );
    expect(set.doc).toMatchObject({ pins: { [middle.key]: to }, curves: false, showAreas: true });
    expect(set.stations.find((s) => s.name === "Middle")).toMatchObject({ at: to, moved: true });
    expect(set.stations.find((s) => s.name === "West")).toMatchObject({ label: 2 });
    expect(set.stations.find((s) => s.name === "East")).toMatchObject({ statuses: ["airport"] });
    expect(set.areas.map((a) => a.name)).toEqual(["Zone A"]);
    const back = await buildInThread<Done>(
      "schematicEdit",
      [{ ...docs, schematic: set.doc }, [], { action: "set", move: { Middle: null } }],
      streets,
    );
    expect(back.stations.find((s) => s.name === "Middle")!.moved).toBe(false);
    await expect(
      buildInThread("schematicEdit", [docs, [], { action: "set", labels: { Nowhere: 1 } }], streets),
    ).rejects.toThrow(/no station Nowhere/);
  });
});

describe.skipIf(!projectRunsBuilt())("the Tables settings an agent changes", () => {
  const none = async (name: string) => {
    throw new Error(`unexpected data call ${name}`);
  };
  const empty = { costs: null, fares: null, benefits: null, appraisal: null };
  type Read = {
    kind: string | null;
    doc: Record<string, unknown> | null;
    fares: { fare_values: { key: string }[]; values: Record<string, number> };
    benefits: { formulas: { id: string; default: string; own: string | null }[] };
    appraisal: { criteria: { id: string; name: string; scores: Record<string, number> }[] };
  };
  const step = (docs: Record<string, unknown>, ask: Record<string, unknown>) =>
    buildInThread<Read>("tableSettings", [docs, ask], none);

  it("reads the settings, and sets fares, a formula and an own criterion", async () => {
    const read = await step(empty, { action: "read" });
    expect(read.doc).toBeNull();
    const key = read.fares.fare_values[0]!.key;
    const fares = await step(empty, {
      action: "set",
      table: "fares",
      structure: "zonal",
      values: { [key]: 2.5 },
    });
    expect(fares).toMatchObject({ kind: "fares", doc: { structure: "zonal", values: { [key]: 2.5 } } });
    const f = read.benefits.formulas[0]!;
    const own = `(${f.default}) * 1.1`;
    const ben = await step(empty, { action: "set", table: "benefits", formulas: { [f.id]: own } });
    expect(ben.benefits.formulas[0]!.own).toBe(own);
    await expect(
      step(empty, { action: "set", table: "benefits", formulas: { [f.id]: "no_such_var * 2" } }),
    ).rejects.toThrow(new RegExp(f.id));
    const app = await step(empty, {
      action: "set",
      table: "appraisal",
      criteria: [{ name: "Heritage impact", weight: 2, higher: false, scores: { "Tram 1": 3 } }],
    });
    expect(app.appraisal.criteria).toEqual([
      expect.objectContaining({ name: "Heritage impact", scores: { "Tram 1": 3 } }),
    ]);
    await expect(step(empty, { action: "set", table: "fares", values: { "no.such": 1 } })).rejects.toThrow(
      /no fare value no.such/,
    );
  });
});

describe.skipIf(!projectRunsBuilt())("the snapshot of another project an agent shows", () => {
  const GRID = gridOsm();
  const EMPTY = '<?xml version="1.0" encoding="UTF-8"?><osm version="0.6"></osm>';
  const streets = async (name: string, args: unknown[]) => {
    if (name !== "streetTile") throw new Error(`unexpected data call ${name}`);
    return Number(args[0]) === 8510 && Number(args[1]) === 5556 ? GRID : EMPTY;
  };
  it("takes the lines and stops of the other project's street lines", async () => {
    const points = [
      { lonlat: [7.0, 50.0], name: "West" },
      { lonlat: [7.004, 50.0], name: "Middle" },
      { lonlat: [7.008, 50.004], name: "East" },
    ];
    const lines = (
      await buildInThread<{ doc: unknown }>(
        "streetLineChange",
        [
          { "street-lines": null, preferences: null },
          { action: "add", name: "Ring", mode: "brt", points },
        ],
        streets,
      )
    ).doc;
    const r = await buildInThread<{
      snapshot: { lines: unknown[]; stops: unknown[] };
      counts: { lines: number; stops: number };
    }>("otherProjectSnapshot", [{ "street-lines": { doc: lines } }], streets);
    expect(r.counts.lines).toBe(1);
    expect(r.counts.stops).toBeGreaterThanOrEqual(3);
    expect(r.snapshot.lines.length).toBeGreaterThan(0);
  });
});
