/**
 * The largest requests the web app sends fit the API's body size limits. Over the limit the API answers 413 and
 * the feature behind the request quietly has nothing: on the self-hosted instance the station catchments were
 * refused every time Tables opened, so WorldPop was not used and ridership was understated (Damascus instance
 * B1; the API then had the 100 kB default for every route).
 *
 * The limits are read from the API's set-up (apps/api/src/app.setup.ts), so a limit lowered there, or a request
 * that grows here, fails this test. The requests are made by the app's own code, worst case:
 * - station areas for the population: as many areas per request as the app sends, as circles of the app's own
 *   shape, with long ids;
 * - the log entries the page sends: a full buffer of entries at the longest message and context;
 * - every drawing of the Damascus example project, for a network twice its size.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { benefitsApi, MAX_AREAS } from "../src/features/benefits/data";
import { circle } from "../src/features/benefits/model";
import { readZip } from "../src/features/gtfs/zip";
import { projectPopulation } from "../src/features/population/api";
import { flushLogs, getLogger, setLogSession, setWebLogLevel } from "../src/logging/logger";
import { saveDrawing, type DrawingKind } from "../src/projects/drawings";

const SETUP = readFileSync(resolve(__dirname, "../../api/src/app.setup.ts"), "utf8");
const EXAMPLE = resolve(__dirname, "../../../examples/projects/damascus-tram-and-bus-network.mslab");
const PROJECT = "0b9c4a51-2d3e-4f60-8a71-92b3c4d5e6f7";

/** How much bigger than the Damascus example a project's drawings may grow and still be saved. */
const GROWTH = 2;

/** Purpose: bytes in a size such as "100kb" or "8mb", as the body parser reads it. */
function bytes(size: string): number {
  const m = /^(\d+(?:\.\d+)?)(b|kb|mb|gb)$/i.exec(size.trim());
  if (!m) throw new Error(`unknown size ${size}`);
  const unit = { b: 1, kb: 1024, mb: 1024 ** 2, gb: 1024 ** 3 }[m[2]!.toLowerCase() as "b"];
  return Math.floor(Number(m[1]) * unit);
}

/** The JSON body limits of the API: the routes with their own, in order, then the default for every other. */
function jsonLimits(): { route: RegExp; path: string; limit: number }[] {
  const out = [...SETUP.matchAll(/app\.use\(\s*"([^"]+)",\s*json\(\{\s*limit:\s*"([^"]+)"\s*\}\)\s*\)/g)].map(
    (m) => ({
      path: m[1]!,
      route: new RegExp(`^${m[1]!.replace(/:[a-zA-Z]+/g, "[^/]+")}(?:[/?]|$)`),
      limit: bytes(m[2]!),
    }),
  );
  const fallback = /app\.use\(\s*json\(\{\s*limit:\s*"([^"]+)"\s*\}\)\s*\)/.exec(SETUP);
  if (!fallback) throw new Error("the API's default JSON body limit was not found in app.setup.ts");
  out.push({ path: "(every other route)", route: /^\/api\//, limit: bytes(fallback[1]!) });
  return out;
}

/** A request the app sent, with the limit that applies to it. */
interface Sent {
  url: string;
  size: number;
  limit: number;
  limitOf: string;
}

/** Purpose: a fetch that answers OK and records the size of every body against its route's limit. */
function recorder(sent: Sent[]) {
  const limits = jsonLimits();
  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const body = typeof init?.body === "string" ? init.body : "";
    const rule = limits.find((l) => l.route.test(url.split("?")[0]!))!;
    sent.push({ url, size: new TextEncoder().encode(body).length, limit: rule.limit, limitOf: rule.path });
    const answer = url.includes("/drawings/")
      ? { drawing: { kind: "x", version: 1, doc: {} } }
      : { year: 2025, populations: {}, failed: 0, reasons: [], source: "worldpop", ok: true };
    return new Response(JSON.stringify(answer), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  });
}

/** Purpose: the requests over their limit, readable. */
const over = (sent: Sent[]) =>
  sent
    .filter((s) => s.size > s.limit)
    .map((s) => `${s.url}: ${s.size} bytes, limit ${s.limit} (${s.limitOf})`);

/** Station areas as the app makes them: a catchment circle each, with an id as long as the app's. */
function areas(n: number) {
  return Array.from({ length: n }, (_, i) => ({
    id: `line-${i}-station-0b9c4a51-2d3e-4f60-8a71-92b3c4d5e6f7-${i}`,
    ring: circle([36.2765 + (i % 40) * 0.0123456, 33.5138 + Math.floor(i / 40) * 0.0123456], 800),
  }));
}

afterEach(() => {
  vi.unstubAllGlobals();
  setLogSession(null);
});

describe("requests fit the API's body size limits", () => {
  it("reads the API's limits (the scan works)", () => {
    const l = jsonLimits();
    expect(l.length).toBeGreaterThanOrEqual(5);
    expect(l.map((x) => x.path)).toContain("/api/projects/:id/drawings");
  });

  it("station areas for the benefit tables' population", async () => {
    const sent: Sent[] = [];
    // More areas than one request takes: the app splits them.
    await benefitsApi(recorder(sent)).population(areas(MAX_AREAS * 2 + 17));
    expect(sent.length).toBe(3);
    expect(over(sent)).toEqual([]);
  });

  it("station catchments from the project's population layer", async () => {
    const sent: Sent[] = [];
    vi.stubGlobal("fetch", recorder(sent));
    await projectPopulation(PROJECT, "token").catchments(areas(MAX_AREAS));
    expect(sent.length).toBe(1);
    expect(over(sent)).toEqual([]);
  });

  // Known open bug, found by this check: the page sends up to 50 entries per request, each with a message of up to
  // 2,000 characters and a context of up to 4,000, so a burst of long warnings makes a request of up to about
  // 300 kB against the 100 kB limit of /api/logs, and those entries are lost (413). Runs as an expected failure;
  // once it is fixed this fails, and `it.fails` must become `it` so the fix stays guarded.
  it.fails("log entries the page sends", async () => {
    const sent: Sent[] = [];
    vi.stubGlobal("fetch", recorder(sent));
    setLogSession("token");
    setWebLogLevel("warn");
    const log = getLogger("request-size-check", PROJECT);
    const context = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`field${i}`, "x".repeat(90)]));
    for (let i = 0; i < 600; i++) log.warn(context, "é".repeat(5000));
    await flushLogs();
    expect(sent.length).toBeGreaterThan(0);
    expect(over(sent)).toEqual([]);
  });

  it(`every drawing of the Damascus example, at ${GROWTH} times its size`, async () => {
    const files = await readZip(new Uint8Array(readFileSync(EXAMPLE)), (n) => n.startsWith("data/"));
    const kinds = Object.keys(files).map((n) => n.replace(/^data\/|\.json$/g, ""));
    expect(kinds).toContain("street-lines");
    const sent: Sent[] = [];
    vi.stubGlobal("fetch", recorder(sent));
    for (const kind of kinds) {
      const { doc } = JSON.parse(files[`data/${kind}.json`]!) as { doc: unknown };
      // A network GROWTH times as big: the same document that many times over.
      await saveDrawing(
        "token",
        PROJECT,
        kind as DrawingKind,
        Array.from({ length: GROWTH }, () => doc),
        1,
      );
    }
    expect(sent.length).toBe(kinds.length);
    expect(over(sent)).toEqual([]);
  });
});
