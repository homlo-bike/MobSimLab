import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from "@nestjs/common";
import { describe, expect, it, vi } from "vitest";
import { applyPatch, PatchError, parsePointer } from "../src/agents/json-patch";
import { MAX_DRAWING_BYTES } from "../src/projects/drawings";
import { buildMcpServer, type ToolDeps } from "../src/agents/mcp.tools";
import type { AgentPrincipal } from "../src/agents/oauth.service";

// Tool answers are JSON; the tests read into them freely.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Loose = any;

const PROJECT = "11111111-1111-4111-8111-111111111111";
const OTHER = "33333333-3333-4333-8333-333333333333";
const VIEWER = "44444444-4444-4444-8444-444444444444";

const PLATFORMS = { level: "street", side_platforms: 0, island_platforms: 1, platform_length_m: 120 };
const RAILWAY = {
  origin: [36.3, 33.5],
  mode: "metro",
  stations: [
    { id: 1, name: "Central", ...PLATFORMS, x: 0, y: 0 },
    { id: 2, name: "Harbour", ...PLATFORMS, x: 800, y: 0 },
  ],
  tracks: [{ id: 1, from: 1, to: 2 }],
  switches: [],
};

async function connect(scopes: AgentPrincipal["scopes"], over: { listing?: boolean; raceTo?: number } = {}) {
  const principal: AgentPrincipal = {
    userId: "u1",
    role: "user",
    connectionId: "c1",
    clientName: "Claude",
    clientId: "client",
    scopes,
  };
  const store: Record<string, { doc: unknown; version: number }> = {
    railway: { doc: structuredClone(RAILWAY), version: 7 },
  };
  const known = (id: string) => {
    if (id !== PROJECT && id !== VIEWER) throw new NotFoundException("Project not found");
  };
  const projects = {
    access: vi.fn(async (_a: unknown, id: string) => {
      known(id);
      if (id === VIEWER) throw new ForbiddenException("your role on this project does not allow this");
    }),
    drawings: vi.fn(async (_a: unknown, id: string, kind: string) => {
      known(id);
      const s = store[kind];
      if (!s) return {};
      return {
        [kind]: {
          kind,
          schemaVersion: 1,
          doc: structuredClone(s.doc),
          version: s.version,
          updatedAt: "2026-12-02T00:00:00.000Z",
          updatedBy: { id: "u2", displayName: "Ana" },
        },
      };
    }),
    saveDrawing: vi.fn(async (_a: unknown, id: string, kind: string, doc: unknown, base: number | null) => {
      known(id);
      if (id === VIEWER) throw new ForbiddenException("your role on this project does not allow this");
      if (over.raceTo !== undefined)
        throw new ConflictException({ message: "someone else saved this drawing since you opened it" });
      const cur = store[kind];
      if ((cur?.version ?? null) !== base)
        throw new ConflictException("someone else saved this drawing since you opened it");
      store[kind] = { doc, version: (cur?.version ?? 0) + 1 };
      return {
        kind,
        schemaVersion: 1,
        doc,
        version: store[kind].version,
        updatedAt: "2026-12-09T08:00:00.000Z",
        updatedBy: { id: "u1", displayName: "Me" },
      };
    }),
  };
  const projectRuns = {
    railwayPins: vi.fn<(a: unknown, id: string, railway: unknown) => Promise<unknown>>(async () => null),
    railwayEdit: vi.fn(async (_a: unknown, id: string, ask: { action: string }, base: number | null) => {
      known(id);
      // Base 3 or 4 against an open proposal at 5 whose project's own railway is at 4.
      if (base === 3)
        throw new ConflictException({
          message: "someone else saved this drawing since you opened it",
          current: 5,
          proposal: { id: "p1", liveVersion: 4 },
        });
      if (base !== 5)
        throw new ConflictException({
          message: "someone else saved this drawing since you opened it",
          current: 5,
        });
      if (ask.action === "batch" && (ask as unknown as { changes: unknown[] }).changes.length === 2)
        throw new BadRequestException(
          "the railway could not be changed: change 2 of 2 (add_switch): no track within 30 m. Nothing was saved",
        );
      if (ask.action === "remove")
        throw new BadRequestException(
          "the railway could not be changed: the railway has no station, track, switch, signal or changeover point 99",
        );
      return {
        version: 6,
        updatedAt: "2026-12-09T09:00:00.000Z",
        made: 42,
        summary: { stations: 3, tracks: 2, lines: 1, errors: 1, warnings: 0, track_km: 2.4, route_km: 1.2 },
        findings: [
          {
            severity: "error",
            text: "Qadam rear end is a terminus with no crossover",
            element: 42,
            at: null,
          },
        ],
        line_problems: [],
        terrain: null,
        ...(ask.action === "take_over" ? { skipped: [389633560] } : {}),
        ...(ask.action === "batch"
          ? {
              made: null,
              items: [
                { action: "add_station", made: 42 },
                { action: "add_crossovers", made: 50, made_ids: [50, 51] },
                { action: "accept_finding", made: null },
              ],
            }
          : {}),
        ...((ask as { scenario?: string }).scenario
          ? { versions: [{ list: "stations", from: 42, to: 43, scenarios: ["s2", "s3"] }] }
          : {}),
      };
    }),
    projectScenarios: vi.fn(async (_a: unknown, id: string, ask: { action: string; name?: string }) => {
      known(id);
      const scenarios = [{ id: "default", name: "Stage 1" }];
      if (ask.action === "create") scenarios.push({ id: "s2", name: ask.name! });
      return {
        scenarios,
        base: "default",
        ...(ask.action === "create" ? { made: "s2" } : {}),
        saved: ask.action === "list" ? [] : [{ kind: "scenarios", version: 2 }],
      };
    }),
    railwayExisting: vi.fn(async (_a: unknown, id: string) => {
      known(id);
      return {
        osm_import: "imp-2",
        lines: [{ key: 501, name: "Valley Line", kind: "rail", status: "active", length_km: 12.3 }],
        total: 1,
        total_km: 12.3,
        osm_changes: [
          { track: 4, name: "Coast Line", deleted: [77], geometry: [], tags: [], split: [], neighbours: [] },
        ],
      };
    }),
    railwayChecks: vi.fn(async (_a: unknown, id: string) => {
      known(id);
      return {
        summary: { stations: 3 },
        findings: [],
        line_problems: [],
        terrain: "Terrain heights are unavailable",
        catalogue: { turnouts: [{ mode: "tram", id: "tram-r50" }], switches: [] },
      };
    }),
    signalCorridors: vi.fn(async (_a: unknown, _id: string, ask: { action: string }, base: number | null) => {
      if (ask.action !== "read" && base !== 2) throw new ConflictException("someone else saved this drawing");
      return {
        version: ask.action === "read" ? 2 : 3,
        updatedAt: "2026-12-09T00:00:00Z",
        corridors: [{ ask }],
      };
    }),
    schematicEdit: vi.fn(async (_a: unknown, _id: string, ask: { action: string }, base: number | null) => {
      if (ask.action !== "read" && base !== 9) throw new ConflictException("someone else saved this drawing");
      return { version: ask.action === "read" ? 9 : 10, stations: [], ask };
    }),
    tableSettings: vi.fn(async (_a: unknown, _id: string, ask: { action: string }, base: number | null) => {
      if (ask.action !== "read" && base !== 2) throw new ConflictException("someone else saved this drawing");
      return { versions: { fares: ask.action === "read" ? 2 : 3 }, ask };
    }),
    otherProjectSnapshot: vi.fn(async (_a: unknown, id: string) => ({
      name: `Project ${id.slice(0, 4)}`,
      snapshot: { lines: [], stops: [], depots: [], tracks: [] },
      counts: { lines: 0, stops: 0, stations: 0, depots: 0 },
    })),
    designChecks: vi.fn(async (_a: unknown, _id: string, ask: unknown) => ({
      rules: [],
      findings: [{ ask }],
      counts: { error: 0, warning: 0, info: 0 },
      turned_off: 0,
      notes: [],
    })),
    projectPreferences: vi.fn(
      async (_a: unknown, _id: string, ask: { action: string }, base: number | null) => {
        if (ask.action !== "read" && base !== 5)
          throw new ConflictException("someone else saved this drawing");
        return { version: ask.action === "read" ? 5 : 6, updatedAt: "2026-12-09T00:00:00Z", changed: [ask] };
      },
    ),
    fleetEdit: vi.fn(async (_a: unknown, _id: string, ask: { action: string }, base: number | null) => {
      if (ask.action !== "read" && base !== 7) throw new ConflictException("someone else saved this drawing");
      return { version: ask.action === "read" ? 7 : 8, updatedAt: "2026-12-09T00:00:00Z", fleet: { ask } };
    }),
    depotEdit: vi.fn(async (_a: unknown, _id: string, ask: { action: string }, base: number | null) => {
      if (ask.action !== "read" && base !== 3) throw new ConflictException("someone else saved this drawing");
      return {
        version: ask.action === "read" ? 3 : 4,
        updatedAt: "2026-12-09T00:00:00Z",
        depots: [{ id: "dp1", name: "North", ask }],
      };
    }),
    streetLayoutRead: vi.fn(async (_a: unknown, id: string, ask: unknown) => {
      known(id);
      return { streets: [{ way: 7, name: "Main St", bridge: true }], junctions: [], ask };
    }),
    streetLayoutChange: vi.fn(async (_a: unknown, id: string, ask: { action: string }) => {
      known(id);
      return ask.action === "set_street"
        ? { target: "street-setups", version: 2, updatedAt: "2026-12-09T09:00:00.000Z", street: { way: 7 } }
        : {
            target: "junction-setups",
            version: 1,
            updatedAt: "2026-12-09T09:00:00.000Z",
            junction: { nodes: [8] },
          };
    }),
    railwayPublish: vi.fn(async (_a: unknown, id: string, base: number | null) => {
      known(id);
      // Base 3 or 4 against an open proposal at 5 whose project's own railway is at 4.
      if (base === 3)
        throw new ConflictException({
          message: "someone else saved this drawing since you opened it",
          current: 5,
          proposal: { id: "p1", liveVersion: 4 },
        });
      if (base !== 5)
        throw new ConflictException({
          message: "someone else saved this drawing since you opened it",
          current: 5,
        });
      return {
        version: 2,
        updatedAt: "2026-12-09T09:00:00.000Z",
        trips: 174,
        error: null,
        days: ["weekday"],
        lines: [{ line: "T1", trips: 130 }],
        checks: [],
      };
    }),
    streetLineChange: vi.fn(
      async (
        _a: unknown,
        id: string,
        ask: { action: string; line?: string },
        base: number | null,
        dryRun = false,
      ) => {
        known(id);
        if (dryRun)
          return {
            version: 3,
            updatedAt: "2026-12-08T08:00:00.000Z",
            line: { id: "l1", name: "Ring", mode: "bus", stops: 3 },
            checks: [{ severity: "error", text: "After point 2: no legal path" }],
            unrouted: { legs: 2, depotRuns: 0, straightM: 900 },
          };
        if (base !== 3)
          throw new ConflictException({ message: "someone else saved this drawing since you opened it" });
        if (ask.line === "Nope")
          throw new BadRequestException(
            'the street line could not be changed: the project has no street line "Nope"',
          );
        return {
          version: 4,
          updatedAt: "2026-12-09T08:00:00.000Z",
          line: ask.action === "remove" ? null : { id: "l1", name: "Ring", mode: "bus", stops: 3 },
          checks: [{ severity: "warn", text: "Point 2: far from a street" }],
          unrouted: null,
          ...((ask as { scenario?: string }).scenario && ask.action === "change"
            ? { versions: [{ list: "street-lines", from: "l1", to: "l1b", scenarios: ["s2", "s3"] }] }
            : {}),
        };
      },
    ),
  };
  const deps = {
    scenarios: {},
    analysis: {},
    access: {},
    project: { projects, results: {}, contents: {}, plugins: {}, projectRuns },
    instanceName: "Test",
    listing: over.listing ?? false,
  } as unknown as ToolDeps;
  const server = buildMcpServer(principal, deps);
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const client = new Client({ name: "test", version: "1" });
  await client.connect(b);
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = (await client.callTool({ name, arguments: args })) as { content: Loose[]; isError?: boolean };
    const text = r.content[0]?.text ?? "";
    return { isError: r.isError ?? false, text, json: r.isError ? null : (JSON.parse(text) as Loose) };
  };
  return { client, call, projects, store, projectRuns };
}

describe("JSON Patch", () => {
  const doc = { a: [1, 2, 3], b: { "c/d": 1, "e~f": 2 } };

  it("reads JSON Pointers with their escapes", () => {
    expect(parsePointer("")).toEqual([]);
    expect(parsePointer("/b/c~1d")).toEqual(["b", "c/d"]);
    expect(parsePointer("/b/e~0f")).toEqual(["b", "e~f"]);
    expect(() => parsePointer("a")).toThrow(PatchError);
    expect(() => parsePointer("/__proto__/x")).toThrow(PatchError);
  });

  it("applies each operation to a copy", () => {
    const out = applyPatch(doc, [
      { op: "add", path: "/a/1", value: 9 },
      { op: "add", path: "/a/-", value: 4 },
      { op: "remove", path: "/a/0" },
      { op: "replace", path: "/b/c~1d", value: 5 },
      { op: "copy", from: "/b/e~0f", path: "/g" },
      { op: "move", from: "/g", path: "/h" },
      { op: "test", path: "/h", value: 2 },
    ]);
    expect(out).toEqual({ a: [9, 2, 3, 4], b: { "c/d": 5, "e~f": 2 }, h: 2 });
    expect(doc).toEqual({ a: [1, 2, 3], b: { "c/d": 1, "e~f": 2 } });
  });

  it("stops a patch that copies the document into itself before it fills the memory (H1)", () => {
    const big = { x: "a".repeat(1000) };
    // Each copy doubles the document: 40 of them would be a terabyte.
    const ops = Array.from({ length: 40 }, (_, i) => ({
      op: "copy" as const,
      from: "",
      path: `/c${i}`,
    }));
    const started = Date.now();
    expect(() => applyPatch(big, ops, 100_000)).toThrow(
      /operation \d+ \(copy\): the document would grow past 100000 bytes/,
    );
    expect(Date.now() - started).toBeLessThan(1000);
    // Adding and replacing count too; removing makes room again.
    expect(() => applyPatch(big, [{ op: "add", path: "/y", value: "b".repeat(2000) }], 2500)).toThrow(
      /grow past/,
    );
    expect(
      applyPatch(
        big,
        [
          { op: "remove", path: "/x" },
          { op: "add", path: "/y", value: "b".repeat(2000) },
          { op: "replace", path: "/y", value: "c".repeat(2000) },
          { op: "add", path: "/y", value: "d".repeat(2000) },
        ],
        2500,
      ),
    ).toEqual({ y: "d".repeat(2000) });
  });

  it("stops a patch that copies and removes a large part over and over (code review 2026-12-30, M7)", () => {
    const big = { list: Array.from({ length: 1000 }, (_, i) => ({ id: i, name: "a".repeat(80) })) };
    const pairs = Array.from({ length: 1000 }, () => [
      { op: "copy" as const, from: "/list", path: "/x" },
      { op: "remove" as const, path: "/x" },
    ]).flat();
    // The document never grows past its limit, but the work does.
    expect(() => applyPatch(big, pairs, 300_000)).toThrow(
      /copies, replaces and removes more than 2400000 bytes/,
    );
    // Many small changes of a large document stay well under it.
    const small = Array.from({ length: 1000 }, (_, i) => ({
      op: "replace" as const,
      path: `/list/${i}/name`,
      value: "b".repeat(80),
    }));
    expect((applyPatch(big, small, 300_000) as typeof big).list.at(-1)!.name).toBe("b".repeat(80));
  });

  it("names the operation that fails and changes nothing", () => {
    expect(() =>
      applyPatch(doc, [
        { op: "replace", path: "/a/0", value: 0 },
        { op: "remove", path: "/a/7" },
      ]),
    ).toThrow("operation 1 (remove): /a/7: position 7 is past the end of a list of 3");
    expect(() => applyPatch(doc, [{ op: "test", path: "/a/0", value: 2 }])).toThrow(
      "does not hold the tested value",
    );
    expect(() => applyPatch(doc, [{ op: "replace", path: "/x", value: 1 }])).toThrow(
      "/x is not in the document",
    );
    expect(() => applyPatch(doc, [{ op: "move", from: "/b", path: "/b/z" }])).toThrow("into itself");
    expect(doc.a).toEqual([1, 2, 3]);
  });

  it("never writes to an object's prototype", () => {
    expect(() => applyPatch({}, [{ op: "add", path: "/__proto__/polluted", value: 1 }])).toThrow(PatchError);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});

describe("edit_project_data", () => {
  it("is listed only with the project:write permission", async () => {
    const read = await connect(["project:read"], { listing: true });
    expect((await read.client.listTools()).tools.map((t) => t.name)).not.toContain("edit_project_data");
    const write = await connect(["project:write"], { listing: true });
    expect((await write.client.listTools()).tools.map((t) => t.name)).toContain("edit_project_data");
    const unlisted = await connect(["project:read"]);
    const r = await unlisted.call("edit_project_data", {
      project_id: PROJECT,
      kind: "railway",
      base_version: 7,
      patch: [{ op: "replace", path: "/stations/0/name", value: "Main" }],
    });
    expect(r.isError).toBe(true);
    expect(r.text).toContain("project:write");
  });

  it("saves a patch as a new version and records the agent", async () => {
    const { call, projects, store } = await connect(["project:write"]);
    const r = await call("edit_project_data", {
      project_id: PROJECT,
      kind: "railway",
      base_version: 7,
      patch: [{ op: "replace", path: "/stations/0/name", value: "Main" }],
    });
    expect(r.isError).toBe(false);
    expect(r.json).toMatchObject({ kind: "railway", saved: true, version: 8, previous_version: 7 });
    expect((store.railway!.doc as typeof RAILWAY).stations[0]!.name).toBe("Main");
    const [actor, , , , base] = projects.saveDrawing.mock.calls[0]!;
    expect(actor).toMatchObject({
      userId: "u1",
      agent: { connectionId: "c1", client: "Claude", tool: "edit_project_data" },
    });
    expect(base).toBe(7);
  });

  it("saves a railway with its switches pinned where they are built, or as it is when that fails", async () => {
    const { call, store, projectRuns } = await connect(["project:write"]);
    // The bundle gives the railway back pinned (marked here by a name, as the mock has no switches).
    projectRuns.railwayPins.mockImplementationOnce(async (_a, id, railway) => {
      expect(id).toBe(PROJECT);
      const doc = structuredClone(railway) as typeof RAILWAY;
      expect(doc.stations[0]!.name).toBe("Main");
      doc.stations[1]!.name = "Pinned";
      return doc;
    });
    const r = await call("edit_project_data", {
      project_id: PROJECT,
      kind: "railway",
      base_version: 7,
      patch: [{ op: "replace", path: "/stations/0/name", value: "Main" }],
    });
    expect(r.isError).toBe(false);
    expect((store.railway!.doc as typeof RAILWAY).stations.map((x) => x.name)).toEqual(["Main", "Pinned"]);
    // A build that fails does not stop the save.
    projectRuns.railwayPins.mockRejectedValueOnce(new Error("the rail engine was not loaded"));
    const again = await call("edit_project_data", {
      project_id: PROJECT,
      kind: "railway",
      base_version: 8,
      patch: [{ op: "replace", path: "/stations/0/name", value: "Again" }],
    });
    expect(again.isError).toBe(false);
    expect((store.railway!.doc as typeof RAILWAY).stations.map((x) => x.name)).toEqual(["Again", "Pinned"]);
  });

  it("saves a whole document for a part never saved", async () => {
    const { call, store } = await connect(["project:write"]);
    const r = await call("edit_project_data", {
      project_id: PROJECT,
      kind: "depots",
      base_version: null,
      doc: { depots: [] },
    });
    expect(r.json).toMatchObject({ kind: "depots", version: 1 });
    expect(store.depots!.doc).toEqual({ depots: [] });
  });

  it("refuses a stale version, a patch on nothing and both or neither of patch and doc", async () => {
    const { call, projects } = await connect(["project:write"]);
    const stale = await call("edit_project_data", {
      project_id: PROJECT,
      kind: "railway",
      base_version: 6,
      patch: [{ op: "remove", path: "/stations/1" }],
    });
    expect(stale.isError).toBe(true);
    expect(stale.text).toContain("railway is at version 7");
    const never = await call("edit_project_data", {
      project_id: PROJECT,
      kind: "depots",
      base_version: 3,
      doc: { depots: [] },
    });
    expect(never.text).toContain("pass base_version null");
    const patchNothing = await call("edit_project_data", {
      project_id: PROJECT,
      kind: "depots",
      base_version: null,
      patch: [{ op: "add", path: "/depots", value: [] }],
    });
    expect(patchNothing.text).toContain(
      "Send the whole document in the doc argument (an object, not inside patch) with base_version null",
    );
    const both = await call("edit_project_data", {
      project_id: PROJECT,
      kind: "railway",
      base_version: 7,
      doc: RAILWAY,
      patch: [{ op: "remove", path: "/stations/1" }],
    });
    expect(both.text).toContain("send either patch or doc");
    expect(projects.saveDrawing).not.toHaveBeenCalled();
  });

  it("checks the stations and tracks a raw railway edit adds or changes", async () => {
    const { call, projects } = await connect(["project:write"]);
    const station = {
      id: 3,
      name: "Rayak",
      x: 120,
      y: -40,
      rotation_deg: 0,
      level: "street",
      side_platforms: 0,
      island_platforms: 1,
      platform_length_m: 200,
    };
    // Fields the station format does not have, and a station given by longitude and latitude, are refused.
    const extra = await call("edit_project_data", {
      project_id: PROJECT,
      kind: "railway",
      base_version: 7,
      patch: [{ op: "add", path: "/stations/-", value: { ...station, status: "planned", name_ar: "رياق" } }],
    });
    expect(extra.isError).toBe(true);
    expect(extra.text).toContain(
      'station 3 "Rayak" has fields the station format does not have: status, name_ar (a station has id, name, x, y,',
    );
    const lonlat = await call("edit_project_data", {
      project_id: PROJECT,
      kind: "railway",
      base_version: 7,
      patch: [
        { op: "add", path: "/stations/-", value: { ...station, x: undefined, lonlat: [36.01, 33.85] } },
      ],
    });
    expect(lonlat.text).toContain('station 3 "Rayak": x: ');
    expect(lonlat.text).toContain(
      "not longitude and latitude; add and change stations and tracks with add_rail_station",
    );
    // A track point without x and y, and a track end at a station that is not there.
    const track = await call("edit_project_data", {
      project_id: PROJECT,
      kind: "railway",
      base_version: 7,
      patch: [
        {
          op: "add",
          path: "/tracks/-",
          value: {
            id: 2,
            start: { type: "station", station: 9, end: 0, tracks: [0] },
            points: [{ lonlat: [1, 2] }],
          },
        },
      ],
    });
    expect(track.text).toContain(
      "track 2: points.0 needs x and y, m from the railway's origin; start is at station 9, which the railway does not have",
    );
    expect(projects.saveDrawing).not.toHaveBeenCalled();
    // A good station is saved; that no track reaches it yet is said with the answer. Stations left as they were
    // are not checked again.
    const good = await call("edit_project_data", {
      project_id: PROJECT,
      kind: "railway",
      base_version: 7,
      patch: [{ op: "add", path: "/stations/-", value: { ...station, note: "رياق, planned" } }],
    });
    expect(good.isError).toBe(false);
    expect(good.json.warnings).toEqual([
      'station 3 "Rayak" is at no track\'s end yet: join it with add_rail_track',
    ]);
  });

  it("refuses track, switch and railway fields the format does not have (SYR-B5)", async () => {
    const { call, projects, store } = await connect(["project:write"]);
    // construction is change_rail_track's name; the saved track keeps existing_track. Saving it would change
    // nothing, so it is refused, with the right name.
    const stray = await call("edit_project_data", {
      project_id: PROJECT,
      kind: "railway",
      base_version: 7,
      patch: [{ op: "add", path: "/tracks/0/construction", value: "keep" }],
    });
    expect(stray.isError).toBe(true);
    expect(stray.text).toContain(
      "track 1 has fields the format does not have: construction (for construction use existing_track",
    );
    expect(stray.text).toContain("it would change nothing");
    // A value the field does not have is refused too.
    const value = await call("edit_project_data", {
      project_id: PROJECT,
      kind: "railway",
      base_version: 7,
      patch: [{ op: "add", path: "/tracks/0/existing_track", value: "kept" }],
    });
    expect(value.isError).toBe(true);
    expect(value.text).toContain("track 1: existing_track: ");
    const sw = await call("edit_project_data", {
      project_id: PROJECT,
      kind: "railway",
      base_version: 7,
      patch: [
        {
          op: "add",
          path: "/switches/-",
          value: {
            id: 9,
            kind: "turnout",
            track: 1,
            s: 10,
            element: "t",
            side: 1,
            direction: 1,
            flip: false,
            speed: 40,
          },
        },
      ],
    });
    expect(sw.text).toContain("switch 9 has fields the format does not have: speed");
    const top = await call("edit_project_data", {
      project_id: PROJECT,
      kind: "railway",
      base_version: 7,
      patch: [{ op: "add", path: "/notes", value: "x" }],
    });
    expect(top.text).toContain("the railway has fields the format does not have: notes");
    expect(projects.saveDrawing).not.toHaveBeenCalled();
    // The right field is saved; a field the track had before (from and to here) does not stop a change.
    const good = await call("edit_project_data", {
      project_id: PROJECT,
      kind: "railway",
      base_version: 7,
      patch: [
        { op: "add", path: "/tracks/0/existing_track", value: "keep" },
        { op: "add", path: "/tracks/0/name", value: "Border" },
      ],
    });
    expect(good.isError).toBe(false);
    expect((store.railway!.doc as { tracks: Record<string, unknown>[] }).tracks[0]).toMatchObject({
      existing_track: "keep",
      name: "Border",
      from: 1,
    });
  });

  it("refuses a patch that cannot be applied and a document that does not fit its outline", async () => {
    const { call, projects } = await connect(["project:write"]);
    const bad = await call("edit_project_data", {
      project_id: PROJECT,
      kind: "railway",
      base_version: 7,
      patch: [{ op: "remove", path: "/stations/5" }],
    });
    expect(bad.isError).toBe(true);
    expect(bad.text).toContain("the patch was not applied: operation 0 (remove)");
    const outline = await call("edit_project_data", {
      project_id: PROJECT,
      kind: "railway",
      base_version: 7,
      patch: [{ op: "remove", path: "/tracks" }],
    });
    expect(outline.isError).toBe(true);
    expect(outline.text).toContain("does not fit its outline");
    expect(outline.text).toContain("tracks");
    expect(projects.saveDrawing).not.toHaveBeenCalled();
  });

  it("refuses a document larger than a part may hold", async () => {
    const { call, projects } = await connect(["project:write"]);
    const big = await call("edit_project_data", {
      project_id: PROJECT,
      kind: "railway",
      base_version: 7,
      doc: { ...RAILWAY, tracks: [{ ...RAILWAY.tracks[0], note: "x".repeat(MAX_DRAWING_BYTES) }] },
    });
    expect(big.isError).toBe(true);
    expect(big.text).toMatch(
      /^the railway document would be \d+ bytes, more than the 8388608 a part may hold$/,
    );
    expect(projects.saveDrawing).not.toHaveBeenCalled();
  });

  it("refuses when someone saves first, and where the user may not edit", async () => {
    const race = await connect(["project:write"], { raceTo: 8 });
    const r = await race.call("edit_project_data", {
      project_id: PROJECT,
      kind: "railway",
      base_version: 7,
      patch: [{ op: "replace", path: "/mode", value: "tram" }],
    });
    expect(r.isError).toBe(true);
    expect(r.text).toContain("someone saved the railway since base_version 7, so nothing was saved");
    const { call } = await connect(["project:write"]);
    const viewer = await call("edit_project_data", {
      project_id: VIEWER,
      kind: "railway",
      base_version: 7,
      patch: [{ op: "replace", path: "/mode", value: "tram" }],
    });
    expect(viewer.text).toContain("does not allow this");
    const other = await call("edit_project_data", {
      project_id: OTHER,
      kind: "railway",
      base_version: 7,
      patch: [{ op: "replace", path: "/mode", value: "tram" }],
    });
    expect(other.text).toContain("Project not found");
  });
});

describe("tool arguments", () => {
  it("refuses an argument or a field a tool does not have, instead of dropping it (SYR-B5)", async () => {
    const { call, projectRuns } = await connect(["project:write", "project:read"]);
    const r = await call("change_rail_track", {
      project_id: PROJECT,
      base_version: 5,
      track: 3,
      existing_track: "keep",
    });
    expect(r.isError).toBe(true);
    expect(r.text).toContain('change_rail_track has no argument "existing_track", so nothing was done');
    expect(r.text).toContain("its arguments are project_id, base_version, scenario, scenarios, track,");
    // Inside an argument too.
    const nested = await call("change_rail_track", {
      project_id: PROJECT,
      base_version: 5,
      track: 3,
      structures: [{ from_m: 0, to_m: 100, kind: "bridge", height_m: 12 }],
    });
    expect(nested.isError).toBe(true);
    expect(nested.text).toContain(
      'structures.0: unknown field "height_m", so nothing was done; the fields here are from_m, to_m, kind, rail_m',
    );
    expect(projectRuns.railwayEdit).not.toHaveBeenCalled();
    // An object that was strict already names its fields too (each change of apply_rail_changes).
    const batch = await call("apply_rail_changes", {
      project_id: PROJECT,
      base_version: 5,
      changes: [{ tool: "change_rail_track", track: 3, existing_track: "keep" }],
    });
    expect(batch.isError).toBe(true);
    expect(batch.text).toContain(
      'changes.0: unknown field "existing_track", so nothing was done; the fields here are tool, track,',
    );
    // Several at once.
    const two = await call("change_rail_track", {
      project_id: PROJECT,
      base_version: 5,
      track: 3,
      reason: "x",
      dry_run: true,
    });
    expect(two.text).toContain('change_rail_track has no arguments "reason", "dry_run"');
    // A read tool says so as well.
    const read = await call("read_project_data", { project_id: PROJECT, kind: "railway", full: true });
    expect(read.isError).toBe(true);
    expect(read.text).toContain('read_project_data has no argument "full"');
    // The arguments a tool has still work.
    const ok = await call("change_rail_track", {
      project_id: PROJECT,
      base_version: 5,
      track: 3,
      construction: "keep",
    });
    expect(ok.isError).toBe(false);
  });
});

describe("street line tools", () => {
  const points = [{ lonlat: [7, 50] }, { lonlat: [7.004, 50] }];

  it("are listed only with the project:write permission", async () => {
    const read = await connect(["project:read"], { listing: true });
    const names = (await read.client.listTools()).tools.map((t) => t.name);
    expect(names).not.toContain("add_street_line");
    const write = await connect(["project:write"], { listing: true });
    expect((await write.client.listTools()).tools.map((t) => t.name)).toEqual(
      expect.arrayContaining(["add_street_line", "change_street_line", "remove_street_line"]),
    );
  });

  it("add, change and remove a line with the agent recorded", async () => {
    const { call, projectRuns } = await connect(["project:write"]);
    const added = await call("add_street_line", {
      project_id: PROJECT,
      base_version: 3,
      name: "Ring",
      mode: "brt",
      points,
      headway_min: 6,
    });
    expect(added.isError).toBe(false);
    expect(added.json).toMatchObject({
      saved: true,
      kind: "street-lines",
      version: 4,
      line: { name: "Ring" },
    });
    expect(added.json.checks[0].text).toContain("far from a street");
    const [actor, , ask, base] = projectRuns.streetLineChange.mock.calls[0]!;
    expect(actor).toMatchObject({ agent: { client: "Claude", tool: "add_street_line" } });
    expect(ask).toEqual({ action: "add", name: "Ring", mode: "brt", points, headwayMin: 6 });
    expect(base).toBe(3);
    const changed = await call("change_street_line", {
      project_id: PROJECT,
      base_version: 3,
      line: "Ring",
      off_peak_headway_min: 20,
      last_departure_min: 1500,
    });
    expect(projectRuns.streetLineChange.mock.calls[1]![2]).toEqual({
      action: "change",
      line: "Ring",
      offPeakHeadwayMin: 20,
      lastMin: 1500,
    });
    expect(changed.json.version).toBe(4);
    const removed = await call("remove_street_line", { project_id: PROJECT, base_version: 3, line: "Ring" });
    expect(removed.json.line).toBeUndefined();
    expect(removed.json.note).toContain("Removed");
  });

  it("pass a night band and short turns, and remove them with null and []", async () => {
    const { call, projectRuns } = await connect(["project:write"]);
    await call("change_street_line", {
      project_id: PROJECT,
      base_version: 3,
      line: "Ring",
      night: { from_min: 1380, to_min: 300, headway_min: 30 },
      short_turns: [
        { turn_at: 1, back_from: 3, every: 2 },
        { turn_at: 1, back_from: 3, window_from_min: 420, window_to_min: 540 },
      ],
    });
    expect(projectRuns.streetLineChange.mock.calls[0]![2]).toEqual({
      action: "change",
      line: "Ring",
      night: { fromMin: 1380, toMin: 300, headwayMin: 30 },
      shortTurns: [
        { turnAt: 1, backFrom: 3, trips: { every: 2 } },
        { turnAt: 1, backFrom: 3, trips: { fromMin: 420, toMin: 540 } },
      ],
    });
    await call("change_street_line", {
      project_id: PROJECT,
      base_version: 3,
      line: "Ring",
      night: null,
      short_turns: [],
    });
    expect(projectRuns.streetLineChange.mock.calls[1]![2]).toEqual({
      action: "change",
      line: "Ring",
      night: null,
      shortTurns: [],
    });
  });

  it("pass several bands and a share of trips, and remove the bands with []", async () => {
    const { call, projectRuns } = await connect(["project:write"]);
    await call("change_street_line", {
      project_id: PROJECT,
      base_version: 3,
      line: "Ring",
      bands: [
        { from_min: 1140, to_min: 1380, headway_min: 15 },
        { from_min: 1380, to_min: 300, headway_min: 30 },
      ],
      short_turns: [{ turn_at: 1, back_from: 3, share: 0.3 }],
    });
    expect(projectRuns.streetLineChange.mock.calls[0]![2]).toEqual({
      action: "change",
      line: "Ring",
      bands: [
        { fromMin: 1140, toMin: 1380, headwayMin: 15 },
        { fromMin: 1380, toMin: 300, headwayMin: 30 },
      ],
      shortTurns: [{ turnAt: 1, backFrom: 3, trips: { share: 0.3 } }],
    });
    await call("change_street_line", { project_id: PROJECT, base_version: 3, line: "Ring", bands: [] });
    expect(projectRuns.streetLineChange.mock.calls[1]![2]).toEqual({
      action: "change",
      line: "Ring",
      bands: [],
    });
  });

  it("check a line without saving it, and keep notes with it", async () => {
    const { call, projectRuns } = await connect(["project:write"]);
    const tried = await call("add_street_line", {
      project_id: PROJECT,
      base_version: 1,
      points,
      dry_run: true,
      note: "Feeder to T1; stops from the 2024 survey",
    });
    expect(tried.isError).toBe(false);
    expect(tried.json).toMatchObject({ saved: false, dry_run: true, version: 3, unrouted: { legs: 2 } });
    expect(tried.json.note).toContain("Not saved: a dry run. 2 legs could not be routed");
    const [, , ask, , dry] = projectRuns.streetLineChange.mock.calls[0]!;
    expect(ask).toMatchObject({ action: "add", note: "Feeder to T1; stops from the 2024 survey" });
    expect(dry).toBe(true);
    const saved = await call("change_street_line", {
      project_id: PROJECT,
      base_version: 3,
      line: "Ring",
      note: "",
    });
    expect(saved.json.saved).toBe(true);
    expect(projectRuns.streetLineChange.mock.calls[1]![2]).toEqual({
      action: "change",
      line: "Ring",
      note: "",
    });
    expect(projectRuns.streetLineChange.mock.calls[1]![4]).toBe(false);
  });

  it("pass every field of a line to the street line tool, and say what a saved line could not route", async () => {
    const { call, projectRuns } = await connect(["project:write"]);
    projectRuns.streetLineChange.mockResolvedValueOnce({
      version: 4,
      updatedAt: "2026-12-09T08:00:00.000Z",
      line: { id: "l2", name: "Cross", mode: "brt", stops: 2 },
      checks: [],
      unrouted: { legs: 1, depotRuns: 0, straightM: 300 },
    });
    const saved = await call("add_street_line", {
      project_id: PROJECT,
      base_version: 3,
      name: "Cross",
      mode: "brt",
      color: "#112233",
      points,
      headway_min: 6,
      off_peak_headway_min: 12,
      first_departure_min: 300,
      last_departure_min: 1410,
      depot: "North",
      scenarios: ["s2"],
    });
    expect(projectRuns.streetLineChange.mock.calls[0]![2]).toEqual({
      action: "add",
      name: "Cross",
      mode: "brt",
      color: "#112233",
      points,
      headwayMin: 6,
      offPeakHeadwayMin: 12,
      firstMin: 300,
      lastMin: 1410,
      depot: "North",
      scenarios: ["s2"],
    });
    expect(saved.json).toMatchObject({ saved: true, version: 4, previous_version: 3, unrouted: { legs: 1 } });
    expect(saved.json.warning).toContain("1 legs of this line could not be routed on the streets");
    projectRuns.streetLineChange.mockResolvedValueOnce({
      version: 3,
      updatedAt: "2026-12-08T08:00:00.000Z",
      line: null,
      checks: [],
      unrouted: null,
    });
    const tried = await call("change_street_line", {
      project_id: PROJECT,
      base_version: 3,
      line: "Ring",
      dry_run: true,
    });
    expect(tried.json.note).toBe(
      "Not saved: a dry run. The line routes on the streets as given; call again without dry_run (base_version from get_project) to save it.",
    );
    expect(tried.json.line).toBeUndefined();
    const removed = await call("remove_street_line", { project_id: PROJECT, base_version: 3, line: "Ring" });
    expect(removed.json.note).toBe(
      "Removed. Everyone with the project open now sees the change; it is in the project's audit trail.",
    );
  });

  it("refuse a stale version, an unknown line and a line of one point", async () => {
    const { call } = await connect(["project:write"]);
    const stale = await call("add_street_line", { project_id: PROJECT, base_version: 2, points });
    expect(stale.isError).toBe(true);
    expect(stale.text).toContain("someone saved the street lines since base_version");
    const nope = await call("remove_street_line", { project_id: PROJECT, base_version: 3, line: "Nope" });
    expect(nope.text).toContain('no street line "Nope"');
    const short = await call("add_street_line", {
      project_id: PROJECT,
      base_version: 3,
      points: [points[0]],
    });
    expect(short.isError).toBe(true);
  });
});

describe("street line tools in stages", () => {
  it("pass the stage and the scenarios a line belongs to, and give the new versions", async () => {
    const { call, projectRuns } = await connect(["project:write"]);
    const pts = [
      { lonlat: [36.72, 34.73], name: "Homs" },
      { lonlat: [38.28, 34.56], name: "Palmyra" },
    ];
    await call("add_street_line", {
      project_id: PROJECT,
      base_version: 3,
      mode: "intercity_bus",
      points: pts,
      scenario: "default",
      scenarios: ["default", "s2"],
    });
    expect(projectRuns.streetLineChange.mock.calls[0]![2]).toMatchObject({
      action: "add",
      scenario: "default",
      scenarios: ["default", "s2"],
    });
    const ch = await call("change_street_line", {
      project_id: PROJECT,
      base_version: 3,
      line: "l1",
      headway_min: 60,
      scenario: "s2",
    });
    expect(ch.json).toMatchObject({ saved: true, versions: [{ from: "l1", to: "l1b" }] });
    expect(projectRuns.streetLineChange.mock.calls[1]![2]).toEqual({
      action: "change",
      line: "l1",
      headwayMin: 60,
      scenario: "s2",
    });
    await call("remove_street_line", { project_id: PROJECT, base_version: 3, line: "l1", scenario: "s3" });
    expect(projectRuns.streetLineChange.mock.calls[2]![2]).toEqual({
      action: "remove",
      line: "l1",
      scenario: "s3",
    });
  });
});

describe("project scenario tools", () => {
  it("list, create and rename the project's scenarios", async () => {
    const read = await connect(["project:read"], { listing: true });
    const names = (await read.client.listTools()).tools.map((t) => t.name);
    expect(names).toContain("list_project_scenarios");
    expect(names).not.toContain("create_project_scenario");
    const { call, projectRuns } = await connect(["project:write", "project:read"]);
    const list = await call("list_project_scenarios", { project_id: PROJECT });
    expect(list.json).toMatchObject({ scenarios: [{ id: "default" }], base: "default" });
    const made = await call("create_project_scenario", {
      project_id: PROJECT,
      name: "Stage 2",
      copy_from: "default",
    });
    expect(made.json).toMatchObject({ made: "s2", saved: [{ kind: "scenarios", version: 2 }] });
    const [actor, , ask] = projectRuns.projectScenarios.mock.calls[1]!;
    expect(actor).toMatchObject({ agent: { tool: "create_project_scenario" } });
    expect(ask).toEqual({ action: "create", name: "Stage 2", copy_from: "default" });
    await call("rename_project_scenario", { project_id: PROJECT, scenario: "default", name: "Stage 1" });
    expect(projectRuns.projectScenarios.mock.calls[2]![2]).toEqual({
      action: "rename",
      scenario: "default",
      name: "Stage 1",
    });
  });

  it("let the railway tools work in a stage and put objects in scenarios", async () => {
    const { call, projectRuns } = await connect(["project:write", "project:read"]);
    const r = await call("change_rail_station", {
      project_id: PROJECT,
      base_version: 5,
      station: 42,
      scenario: "s2",
      island_platforms: 2,
    });
    expect(r.json).toMatchObject({ versions: [{ from: 42, to: 43 }] });
    expect(projectRuns.railwayEdit.mock.calls[0]![2]).toEqual({
      action: "change_station",
      station: 42,
      scenario: "s2",
      island_platforms: 2,
    });
    await call("add_rail_switch", {
      project_id: PROJECT,
      base_version: 5,
      kind: "turnout",
      near: [36.3, 33.48],
      scenarios: ["s2", "s3"],
    });
    expect(projectRuns.railwayEdit.mock.calls[1]![2]).toMatchObject({ scenarios: ["s2", "s3"] });
    await call("remove_rail_element", { project_id: PROJECT, base_version: 5, id: 7, scenario: "s3" });
    expect(projectRuns.railwayEdit.mock.calls[2]![2]).toEqual({ action: "remove", id: 7, scenario: "s3" });
    await call("join_rail_track_ends", {
      project_id: PROJECT,
      base_version: 5,
      scenario: "s2",
      scenarios: ["s2"],
    });
    expect(projectRuns.railwayEdit.mock.calls[3]![2]).toEqual({
      action: "join_ends",
      scenario: "s2",
      scenarios: ["s2"],
    });
    await call("check_railway", { project_id: PROJECT, scenario: "s2" });
    expect((projectRuns.railwayChecks.mock.calls[0] as unknown[])[2]).toBe("s2");
    expect((projectRuns.railwayChecks.mock.calls[0] as unknown[])[3]).toBeUndefined();
    // Findings asked for in pieces or filtered go to the check as one ask.
    await call("check_railway", {
      project_id: PROJECT,
      parts: ["findings"],
      findings_from: 60,
      findings_count: 1000,
      elements: [1226],
      severity: ["error"],
    });
    expect((projectRuns.railwayChecks.mock.calls[1] as unknown[])[3]).toEqual({
      from: 60,
      count: 1000,
      elements: [1226],
      severity: ["error"],
    });
    await call("publish_rail_timetable", { project_id: PROJECT, base_version: 5, scenario: "s2" });
    expect((projectRuns.railwayPublish.mock.calls[0] as unknown[])[3]).toBe("s2");
  });
});

describe("railway tools", () => {
  it("are listed with their permissions", async () => {
    const read = await connect(["project:read"], { listing: true });
    const names = (await read.client.listTools()).tools.map((t) => t.name);
    expect(names).toContain("check_railway");
    expect(names).not.toContain("add_rail_track");
    const write = await connect(["project:write"], { listing: true });
    expect((await write.client.listTools()).tools.map((t) => t.name)).toEqual(
      expect.arrayContaining([
        "add_rail_station",
        "change_rail_station",
        "add_rail_track",
        "change_rail_track",
        "remove_rail_element",
        "join_rail_track_ends",
        "add_rail_service_line",
        "change_rail_service_line",
        "remove_rail_service_line",
        "add_rail_switch",
        "add_rail_crossovers",
        "change_rail_switch",
        "add_rail_signal",
        "change_rail_signal",
        "reset_rail_signals",
        "set_rail_yard",
        "remove_rail_yard",
        "set_rail_slip",
        "accept_rail_finding",
        "withdraw_rail_finding",
        "publish_rail_timetable",
        "take_over_existing_railways",
      ]),
    );
    expect(names).toContain("list_existing_railways");
    expect(names).not.toContain("take_over_existing_railways");
  });

  it("list existing railways with what OSM changed, and take them over through the railway tool", async () => {
    const { call, projectRuns } = await connect(["project:write", "project:read"]);
    const list = await call("list_existing_railways", {
      project_id: PROJECT,
      statuses: ["active"],
      limit: 50,
    });
    expect(list.json).toMatchObject({
      osm_import: "imp-2",
      listed: 1,
      lines: [{ key: 501 }],
      osm_changes: [{ track: 4, deleted: [77] }],
    });
    expect((projectRuns.railwayExisting.mock.calls[0] as unknown[])[2]).toEqual({
      statuses: ["active"],
      limit: 50,
    });
    const r = await call("take_over_existing_railways", {
      project_id: PROJECT,
      base_version: 5,
      lines: [501],
      mode: "tram",
    });
    expect(r.isError).toBe(false);
    const [actor, , ask] = projectRuns.railwayEdit.mock.calls.at(-1)!;
    expect(actor).toMatchObject({ agent: { tool: "take_over_existing_railways" } });
    expect(ask).toEqual({ action: "take_over", lines: [501], mode: "tram" });
    // Keys no longer on offer are named, and the rest is saved.
    expect(r.json).toMatchObject({ saved: true, skipped: [389633560] });
    expect(r.json.skipped_note).toMatch(/left out/);
  });

  it("pass each change to the railway tool with the agent recorded", async () => {
    const { call, projectRuns } = await connect(["project:write"]);
    const r = await call("add_rail_track", {
      project_id: PROJECT,
      base_version: 5,
      from: { station: 1 },
      to: { lonlat: [36.3, 33.48] },
      via: [[36.301, 33.482]],
      tracks: 1,
      level: "underground",
    });
    expect(r.isError).toBe(false);
    expect(r.json).toMatchObject({ saved: true, kind: "railway", version: 6, made: 42 });
    expect(r.json.findings[0].text).toContain("no crossover");
    const [actor, , ask, base] = projectRuns.railwayEdit.mock.calls[0]!;
    expect(actor).toMatchObject({ agent: { tool: "add_rail_track" } });
    expect(ask).toEqual({
      action: "add_track",
      from: { station: 1 },
      to: { lonlat: [36.3, 33.48] },
      via: [[36.301, 33.482]],
      tracks: 1,
      level: "underground",
    });
    expect(base).toBe(5);
    await call("add_rail_station", {
      project_id: PROJECT,
      base_version: 5,
      lonlat: [36.3, 33.5],
      rotation_deg: 90,
    });
    expect(projectRuns.railwayEdit.mock.calls[1]![2]).toEqual({
      action: "add_station",
      lonlat: [36.3, 33.5],
      rotation_deg: 90,
    });
    await call("change_rail_service_line", {
      project_id: PROJECT,
      base_version: 5,
      line: "T1",
      peak_headway_min: 5,
    });
    expect(projectRuns.railwayEdit.mock.calls[2]![2]).toEqual({
      action: "change_line",
      line: "T1",
      peak_headway_min: 5,
    });
  });

  it("refuse a stale version and an unknown element, and check the saved railway", async () => {
    const { call } = await connect(["project:write", "project:read"]);
    const stale = await call("remove_rail_service_line", {
      project_id: PROJECT,
      base_version: 4,
      line: "T1",
    });
    expect(stale.text).toBe(
      "someone saved the railway since base_version 4, so nothing was saved: it is now at version 5. Read it " +
        "again with read_project_data and redo the change with base_version 5.",
    );
    // An agent with an open proposal is told both versions it may start from.
    const proposing = await call("remove_rail_service_line", {
      project_id: PROJECT,
      base_version: 3,
      line: "T1",
    });
    expect(proposing.text).toContain(
      "Pass base_version 5 to change your proposal's railway further, or 4 to start",
    );
    const gone = await call("remove_rail_element", { project_id: PROJECT, base_version: 5, id: 99 });
    expect(gone.isError).toBe(true);
    expect(gone.text).toContain("no station, track, switch, signal or changeover point 99");
    const bad = await call("add_rail_track", {
      project_id: PROJECT,
      base_version: 5,
      from: { station: 1 },
      to: { nowhere: 1 },
    });
    expect(bad.isError).toBe(true);
    const checks = await call("check_railway", { project_id: PROJECT });
    expect(checks.json).toMatchObject({
      railway: { stations: 3 },
      terrain: expect.stringContaining("without ground heights"),
      catalogue: { turnouts: [{ id: "tram-r50" }] },
    });
  });

  it("pass switches, signals, yards, slips, findings and track ends at a switch to the railway tool", async () => {
    const { call, projectRuns } = await connect(["project:write"]);
    const base = { project_id: PROJECT, base_version: 5 };
    const accept = { kind: "curve", track: 19, x: -361.8, y: 145.2 };
    const asks: [string, Record<string, unknown>, Record<string, unknown>][] = [
      [
        "add_rail_switch",
        { kind: "crossover", near: [36.3, 33.48], element: "tram-r50" },
        { action: "add_switch", kind: "crossover", near: [36.3, 33.48], element: "tram-r50" },
      ],
      ["change_rail_switch", { switch: 7, flip: true }, { action: "change_switch", switch: 7, flip: true }],
      [
        "add_rail_signal",
        { near: [36.3, 33.48], facing: -1 },
        { action: "add_signal", near: [36.3, 33.48], facing: -1 },
      ],
      [
        "change_rail_signal",
        { signal: 9, kind: "block" },
        { action: "change_signal", signal: 9, kind: "block" },
      ],
      ["reset_rail_signals", {}, { action: "reset_signals" }],
      ["set_rail_yard", { tracks: [3], charging: true }, { action: "set_yard", tracks: [3], charging: true }],
      ["remove_rail_yard", { yard: 8 }, { action: "remove_yard", yard: 8 }],
      ["join_rail_track_ends", { tracks: [3, 4] }, { action: "join_ends", tracks: [3, 4] }],
      [
        "set_rail_slip",
        { crossing: "x1-2-0", element: null },
        { action: "set_slip", crossing: "x1-2-0", element: null },
      ],
      [
        "accept_rail_finding",
        { finding: accept, reason: "existing street" },
        { action: "accept_finding", finding: accept, reason: "existing street" },
      ],
      ["withdraw_rail_finding", { finding: accept }, { action: "withdraw_finding", finding: accept }],
      [
        "accept_rail_findings",
        { findings: [{ ...accept, reason: "speed section km 1.2-1.9: 60 km/h" }] },
        { action: "accept_findings", findings: [{ ...accept, reason: "speed section km 1.2-1.9: 60 km/h" }] },
      ],
      [
        "add_rail_changeover",
        { near: [36.3, 33.48], name: "Hauran link", modes: ["light_rail", "regional_rail"] },
        {
          action: "add_changeover",
          near: [36.3, 33.48],
          name: "Hauran link",
          modes: ["light_rail", "regional_rail"],
        },
      ],
      [
        "change_rail_changeover",
        { changeover: 12, vehicles: [] },
        { action: "change_changeover", changeover: 12, vehicles: [] },
      ],
      [
        "add_rail_track",
        { from: { switch: 7, leg: 1 }, to: { lonlat: [36.3, 33.47] } },
        { action: "add_track", from: { switch: 7, leg: 1 }, to: { lonlat: [36.3, 33.47] } },
      ],
      [
        "change_rail_track",
        {
          track: 3,
          corners: [{ lonlat: [36.3, 33.48], radius_m: 200 }],
          directions: ["forward", "back"],
          construction: "abandoned",
        },
        {
          action: "change_track",
          track: 3,
          corners: [{ lonlat: [36.3, 33.48], radius_m: 200 }],
          directions: ["forward", "back"],
          construction: "abandoned",
        },
      ],
    ];
    for (const [tool, args, ask] of asks) {
      const r = await call(tool, { ...base, ...args });
      expect(r.isError, tool).toBe(false);
      const last = projectRuns.railwayEdit.mock.calls.at(-1)!;
      expect(last[0], tool).toMatchObject({ agent: { tool } });
      expect(last[2], tool).toEqual(ask);
    }
    const bad = await call("accept_rail_finding", {
      ...base,
      finding: { kind: "noise", track: 1, x: 0, y: 0 },
      reason: "x",
    });
    expect(bad.isError).toBe(true);
    // Each of many findings needs its reason; nothing goes to the railway tool without one.
    const calls = projectRuns.railwayEdit.mock.calls.length;
    const noReason = await call("accept_rail_findings", { ...base, findings: [accept] });
    expect(noReason.isError).toBe(true);
    const none = await call("accept_rail_findings", { ...base, findings: [] });
    expect(none.isError).toBe(true);
    expect(projectRuns.railwayEdit.mock.calls.length).toBe(calls);
  });

  it("make many railway changes in one call, each checked as its own tool checks it", async () => {
    const { call, projectRuns } = await connect(["project:write"]);
    const base = { project_id: PROJECT, base_version: 5 };
    const accept = { kind: "curve", track: 3, x: 10, y: 20 };
    const r = await call("apply_rail_changes", {
      ...base,
      scenario: "s2",
      changes: [
        { tool: "add_rail_station", lonlat: [36.3, 33.5], name: "Khirbet Ghazaleh", island_platforms: 1 },
        {
          tool: "add_rail_crossovers",
          near: [
            [36.3, 33.48],
            [36.3001, 33.48],
          ],
        },
        { tool: "accept_rail_finding", finding: accept, reason: "loop speed 40 km/h" },
      ],
    });
    expect(r.isError).toBe(false);
    const last = projectRuns.railwayEdit.mock.calls.at(-1)!;
    expect(last[0]).toMatchObject({ agent: { tool: "apply_rail_changes" } });
    expect(last[3]).toBe(5);
    expect(last[2]).toEqual({
      action: "batch",
      scenario: "s2",
      changes: [
        { action: "add_station", lonlat: [36.3, 33.5], name: "Khirbet Ghazaleh", island_platforms: 1 },
        {
          action: "add_crossovers",
          near: [
            [36.3, 33.48],
            [36.3001, 33.48],
          ],
        },
        { action: "accept_finding", finding: accept, reason: "loop speed 40 km/h" },
      ],
    });
    expect(r.json).toMatchObject({ saved: true, version: 6, previous_version: 5, made: null });
    expect(r.json.changes).toEqual([
      { change: 1, tool: "add_rail_station", made: 42 },
      { change: 2, tool: "add_rail_crossovers", made: 50, made_ids: [50, 51] },
      { change: 3, tool: "accept_rail_finding", made: null },
    ]);

    // Refused before the railway tool runs: each change is checked with its own tool's fields.
    const calls = projectRuns.railwayEdit.mock.calls.length;
    const refused = [
      [],
      Array.from({ length: 51 }, () => ({ tool: "add_rail_signal", near: [36.3, 33.5] })),
      [{ tool: "remove_rail_element", id: 3 }],
      [{ tool: "take_over_existing_railways" }],
      [{ tool: "add_rail_signal", near: [36.3, 33.5], project_id: PROJECT }],
      [{ tool: "add_rail_signal", near: [36.3, 33.5], base_version: 4 }],
      [{ tool: "add_rail_signal", near: [36.3, 33.5], scenario: "s3" }],
      [
        { tool: "add_rail_signal", near: [36.3, 33.5] },
        { tool: "add_rail_station", lonlat: [200, 33.5] },
      ],
      [{ tool: "accept_rail_finding", finding: accept }],
      [{ near: [36.3, 33.5] }],
    ];
    for (const changes of refused) {
      const bad = await call("apply_rail_changes", { ...base, changes });
      expect(bad.isError, JSON.stringify(changes).slice(0, 80)).toBe(true);
    }
    expect(projectRuns.railwayEdit.mock.calls.length).toBe(calls);
    const stale = await call("apply_rail_changes", {
      project_id: PROJECT,
      base_version: 4,
      changes: [{ tool: "add_rail_signal", near: [36.3, 33.5] }],
    });
    expect(stale.isError).toBe(true);
    // A change that fails is named by the tool the agent sent.
    const failed = await call("apply_rail_changes", {
      ...base,
      changes: [
        { tool: "add_rail_signal", near: [36.3, 33.5] },
        { tool: "add_rail_switch", kind: "turnout", near: [36.3, 33.6] },
      ],
    });
    expect(failed.isError).toBe(true);
    expect(failed.text).toContain("change 2 of 2 (add_rail_switch): no track within 30 m");
    const read = await connect(["project:read"], { listing: true });
    expect((await read.client.listTools()).tools.map((t) => t.name)).not.toContain("apply_rail_changes");
  });

  it("check many railway changes without saving them (dry run)", async () => {
    const { call, projectRuns } = await connect(["project:write"]);
    // A dry run: checked on the railway as saved now (5), whatever version was named; nothing saved.
    projectRuns.railwayEdit.mockImplementationOnce(
      async () =>
        ({
          version: 5,
          updatedAt: "2026-12-09T08:00:00.000Z",
          dry_run: true,
          made: null,
          items: [{ action: "change_track", made: 3 }],
          summary: { stations: 4, tracks: 9, lines: 1, track_km: 12, route_km: 10, errors: 1, warnings: 2 },
          findings: [],
          line_problems: [],
          terrain: null,
          check: {
            errors_before: 2,
            errors_after: 1,
            adds_no_errors: true,
            new_errors: [],
            switches_moved: [],
          },
        }) as never,
    );
    const changes = [{ tool: "change_rail_track", track: 3, corners: [{ lonlat: [36.3, 33.48] }] }];
    // An older version than the saved one is fine: a dry run checks on the railway as saved now.
    const r = await call("apply_rail_changes", {
      project_id: PROJECT,
      base_version: 2,
      dry_run: true,
      changes,
    });
    expect(r.isError).toBe(false);
    const last = projectRuns.railwayEdit.mock.calls.at(-1)! as unknown[];
    expect(last[4]).toBe(true);
    expect(last[2]).toEqual({
      action: "batch",
      changes: [{ action: "change_track", track: 3, corners: [{ lonlat: [36.3, 33.48] }] }],
    });
    expect(r.json).toMatchObject({
      saved: false,
      dry_run: true,
      checked_on_version: 5,
      check: { errors_before: 2, errors_after: 1, adds_no_errors: true },
      changes: [{ change: 1, tool: "change_rail_track", made: 3 }],
    });
    expect(r.json.note).toContain("Not saved");
    // Without dry_run the call saves as before.
    await call("apply_rail_changes", { project_id: PROJECT, base_version: 5, changes });
    expect((projectRuns.railwayEdit.mock.calls.at(-1)! as unknown[])[4]).toBe(false);
  });

  it("check a join of track ends without saving it (dry run)", async () => {
    const { call, projectRuns } = await connect(["project:write"]);
    projectRuns.railwayEdit.mockImplementationOnce(
      async () =>
        ({
          version: 5,
          updatedAt: "2026-12-09T08:00:00.000Z",
          dry_run: true,
          made: null,
          joined: { joined: 2, switches: 1 },
          summary: { stations: 4, tracks: 7, lines: 1, track_km: 12, route_km: 10, errors: 0, warnings: 2 },
          findings: [],
          line_problems: [],
          terrain: null,
          check: {
            errors_before: 2,
            errors_after: 0,
            adds_no_errors: true,
            new_errors: [],
            switches_moved: [],
          },
        }) as never,
    );
    const r = await call("join_rail_track_ends", {
      project_id: PROJECT,
      base_version: 2,
      tracks: [3, 4],
      dry_run: true,
    });
    expect(r.isError).toBe(false);
    const last = projectRuns.railwayEdit.mock.calls.at(-1)! as unknown[];
    // The change the bundle takes has no dry_run in it: the dry run is the call's own flag.
    expect(last[2]).toEqual({ action: "join_ends", tracks: [3, 4] });
    expect(last[4]).toBe(true);
    expect(r.json).toMatchObject({
      saved: false,
      dry_run: true,
      checked_on_version: 5,
      joined: { joined: 2, switches: 1 },
      check: { errors_before: 2, errors_after: 0, adds_no_errors: true },
    });
    expect(r.json.note).toContain("Not saved");
    // Without dry_run the join saves as before.
    await call("join_rail_track_ends", { project_id: PROJECT, base_version: 5, tracks: [3, 4] });
    const saved = projectRuns.railwayEdit.mock.calls.at(-1)! as unknown[];
    expect(saved[2]).toEqual({ action: "join_ends", tracks: [3, 4] });
    expect(saved[4]).toBe(false);
  });

  it("publish the timetable from the railway version the agent read", async () => {
    const { call, projectRuns } = await connect(["project:write"]);
    const r = await call("publish_rail_timetable", { project_id: PROJECT, base_version: 5 });
    expect(r.json).toMatchObject({ published: true, kind: "rail-timetable", version: 2, trips: 174 });
    expect(projectRuns.railwayPublish.mock.calls[0]![0]).toMatchObject({
      agent: { tool: "publish_rail_timetable" },
    });
    const stale = await call("publish_rail_timetable", { project_id: PROJECT, base_version: 4 });
    expect(stale.text).toContain("nothing was published");
    const read = await connect(["project:read"], { listing: true });
    expect((await read.client.listTools()).tools.map((t) => t.name)).not.toContain("publish_rail_timetable");
  });
});

describe("street layout tools", () => {
  it("read the streets of a box and change a street and a junction, with the agent recorded", async () => {
    const { call, projectRuns } = await connect(["project:write", "project:read"]);
    const r = await call("read_street_layout", {
      project_id: PROJECT,
      bbox: [7, 50, 7.01, 50.01],
      include_lanes: true,
    });
    expect(r.json.streets[0]).toMatchObject({ way: 7, bridge: true });
    expect(r.json.ask).toEqual({ action: "read", bbox: [7, 50, 7.01, 50.01], include_lanes: true });
    const s = await call("set_street_setup", {
      project_id: PROJECT,
      way: 7,
      at: [7.005, 50.005],
      bus_lane: true,
      traffic_lanes: null,
      sections: [{ kind: "lane", width: 3.25, users: ["bus"], dir: "forward" }],
    });
    expect(s.json).toMatchObject({ saved: true, kind: "street-setups", version: 2 });
    const [actor, , ask] = projectRuns.streetLayoutChange.mock.calls[0] as unknown as [
      unknown,
      string,
      Loose,
    ];
    expect(actor).toMatchObject({ agent: { tool: "set_street_setup" } });
    expect(ask).toMatchObject({ action: "set_street", way: 7, bus_lane: true, traffic_lanes: null });
    const j = await call("set_junction_setup", {
      project_id: PROJECT,
      at: [7.002, 50.002],
      control: "all_way_stop",
    });
    expect(j.json).toMatchObject({ kind: "junction-setups", junction: { nodes: [8] } });
    const bad = await call("set_street_setup", {
      project_id: PROJECT,
      way: 7,
      at: [7.005, 50.005],
      sections: [{ kind: "lane", width: 40 }],
    });
    expect(bad.isError).toBe(true);
    const ro = await connect(["project:read"]);
    expect(
      (await ro.call("set_junction_setup", { project_id: PROJECT, at: [7, 50], reset: true })).isError,
    ).toBe(true);
  });
});

describe("depot tools", () => {
  it("read depots, and make, change a lane of and remove one, with the agent recorded", async () => {
    const { call, projectRuns } = await connect(["project:write", "project:read"]);
    const r = await call("read_depots", { project_id: PROJECT, sizing: true });
    expect(r.json).toMatchObject({ version: 3, depots: [{ ask: { action: "read", sizing: true } }] });
    const s = await call("set_depot", {
      project_id: PROJECT,
      base_version: 3,
      name: "North",
      outline: [
        [7, 50],
        [7.001, 50],
        [7.001, 50.001],
      ],
      gates: [{ kind: "both", at: [7.0005, 50] }],
    });
    expect(s.json).toMatchObject({ saved: true, kind: "depots", version: 4 });
    const [actor, , ask] = projectRuns.depotEdit.mock.calls[1] as unknown as [unknown, string, Loose];
    expect(actor).toMatchObject({ agent: { tool: "set_depot" } });
    expect(ask).toMatchObject({ action: "set", name: "North" });
    expect(ask).not.toHaveProperty("zones");
    const lane = await call("change_depot_lane", {
      project_id: PROJECT,
      base_version: 3,
      depot: "dp1",
      lane: "l1",
      slots: 2,
    });
    expect(lane.json.depots[0].ask).toEqual({ action: "lane", depot: "dp1", lane: "l1", slots: 2 });
    const stale = await call("remove_depot", { project_id: PROJECT, base_version: 2, depot: "dp1" });
    expect(stale.text).toContain("nothing was saved");
    const ro = await connect(["project:read"], { listing: true });
    expect((await ro.client.listTools()).tools.map((t) => t.name)).not.toContain("set_depot");
  });
});

describe("GIS tools: corridors, regions and zone values", () => {
  it("make a signal corridor, with the agent recorded", async () => {
    const { call, projectRuns } = await connect(["project:write", "project:read"]);
    expect((await call("read_signal_corridors", { project_id: PROJECT })).json.version).toBe(2);
    const s = await call("set_signal_corridor", {
      project_id: PROJECT,
      base_version: 2,
      name: "Main",
      junctions: [
        [7, 50],
        [7.002, 50],
      ],
      wave: "cars",
      speed_kmh: 45,
    });
    expect(s.json).toMatchObject({ saved: true, kind: "signal-corridors", version: 3 });
    const [actor, , ask] = projectRuns.signalCorridors.mock.calls[1] as unknown as [unknown, string, Loose];
    expect(actor).toMatchObject({ agent: { tool: "set_signal_corridor" } });
    expect(ask).toMatchObject({ action: "set", name: "Main", speed_kmh: 45 });
    expect(
      (await call("remove_signal_corridor", { project_id: PROJECT, base_version: 1, corridor: "x" })).text,
    ).toContain("nothing was saved");
  });

  it("draw a region, change its values and remove it", async () => {
    const { call, store } = await connect(["project:write"]);
    const ring = [
      [7, 50],
      [7.01, 50],
      [7.01, 50.01],
    ];
    const a = await call("add_region", {
      project_id: PROJECT,
      base_version: null,
      name: "Old town",
      ring,
      values: { landUse: "mixed", jobs: 1200 },
      note: "Jobs from the 2023 census",
    });
    expect(a.json).toMatchObject({
      saved: true,
      kind: "regions",
      version: 1,
      region: { name: "Old town", note: "Jobs from the 2023 census" },
    });
    const saved = store.regions!.doc as Loose;
    expect(saved.regions[0]).toMatchObject({ source: "drawn", values: { landUse: "mixed", jobs: 1200 } });
    expect(saved.regions[0].ring).toHaveLength(4);
    const c = await call("change_region", {
      project_id: PROJECT,
      base_version: 1,
      region: "old town",
      values: { jobs: null, populationDensity: 8000 },
    });
    expect(c.json.region.values).toEqual({ landUse: "mixed", populationDensity: 8000 });
    expect(c.json.region.note).toBe("Jobs from the 2023 census");
    const cleared = await call("change_region", {
      project_id: PROJECT,
      base_version: 2,
      region: "old town",
      note: "",
    });
    expect(cleared.json.region.note).toBeNull();
    expect(
      (await call("change_region", { project_id: PROJECT, base_version: 3, region: "nowhere", name: "x" }))
        .text,
    ).toContain("no region nowhere");
    expect(
      (await call("remove_region", { project_id: PROJECT, base_version: 1, region: "Old town" })).text,
    ).toContain("nothing was saved");
    const r = await call("remove_region", { project_id: PROJECT, base_version: 3, region: "Old town" });
    expect(r.json.version).toBe(4);
    expect((store.regions!.doc as Loose).regions).toEqual([]);
  });

  it("set demand zone values on automatic zones and on own zones", async () => {
    const { call, store } = await connect(["project:write"]);
    const s = await call("set_zone_values", {
      project_id: PROJECT,
      base_version: null,
      zones: [{ zone: "h8.12.-4", values: { population: 900, cbd: true } }],
    });
    expect(s.json).toMatchObject({ saved: true, kind: "demand", zones_set: 1 });
    expect((store.demand!.doc as Loose).autoValues).toEqual({ "h8.12.-4": { population: 900, cbd: true } });
    const cleared = await call("set_zone_values", {
      project_id: PROJECT,
      base_version: 1,
      zones: [{ zone: "h8.12.-4", values: { population: null, cbd: null } }],
    });
    expect(cleared.isError).toBe(false);
    expect((store.demand!.doc as Loose).autoValues).toEqual({});
    expect(
      (
        await call("set_zone_values", {
          project_id: PROJECT,
          base_version: 2,
          zones: [{ zone: "z1", values: {} }],
        })
      ).text,
    ).toContain("not an automatic zone");
    store.demand = {
      doc: { source: "own", zones: [{ id: "z1", name: "A", ring: [], values: { population: 5 } }] },
      version: 2,
    };
    const own = await call("set_zone_values", {
      project_id: PROJECT,
      base_version: 2,
      zones: [{ zone: "z1", values: { workers: 3 } }],
    });
    expect(own.isError).toBe(false);
    expect((store.demand!.doc as Loose).zones[0].values).toEqual({ population: 5, workers: 3 });
  });
});

describe("project values and fleet tools", () => {
  it("read and set project values, with the agent recorded and stale saves refused", async () => {
    const { call, projectRuns } = await connect(["project:write", "project:read"]);
    const r = await call("read_project_values", { project_id: PROJECT, search: "dwell" });
    expect(r.json).toMatchObject({ version: 5, changed: [{ action: "read", search: "dwell" }] });
    const s = await call("set_project_values", {
      project_id: PROJECT,
      base_version: 5,
      values: [{ key: "dwell.base_s", value: 20, reason: "survey" }],
      currency: "CHF",
    });
    expect(s.json).toMatchObject({ saved: true, version: 6 });
    const [actor, , ask] = projectRuns.projectPreferences.mock.calls[1] as unknown as [
      unknown,
      string,
      Loose,
    ];
    expect(actor).toMatchObject({ agent: { tool: "set_project_values" } });
    expect(ask).toMatchObject({ action: "set", currency: "CHF" });
    const stale = await call("set_project_values", { project_id: PROJECT, base_version: 4, currency: "EUR" });
    expect(stale.text).toContain("nothing was saved");
  });

  it("read and change the fleet; a change names what it needs", async () => {
    const { call, projectRuns } = await connect(["project:write", "project:read"]);
    const r = await call("read_fleet", { project_id: PROJECT, catalogue: true });
    expect(r.json).toMatchObject({ version: 7, fleet: { ask: { action: "read", catalogue: true } } });
    const add = await call("change_fleet", {
      project_id: PROJECT,
      base_version: 7,
      action: "add_units",
      vehicle: "tram-a",
      count: 4,
      first_number: "201",
    });
    expect(add.json).toMatchObject({ saved: true, kind: "fleet", version: 8 });
    const [actor, , ask] = projectRuns.fleetEdit.mock.calls[1] as unknown as [unknown, string, Loose];
    expect(actor).toMatchObject({ agent: { tool: "change_fleet" } });
    expect(ask).toEqual({ action: "add_units", vehicle: "tram-a", count: 4, first_number: "201" });
    const missing = await call("change_fleet", {
      project_id: PROJECT,
      base_version: 7,
      action: "remove_units",
    });
    expect(missing.text).toContain("remove_units needs units");
    const stale = await call("change_fleet", {
      project_id: PROJECT,
      base_version: 6,
      action: "remove_units",
      units: ["201"],
    });
    expect(stale.text).toContain("nothing was saved");
    const ro = await connect(["project:read"], { listing: true });
    expect((await ro.client.listTools()).tools.map((t) => t.name)).not.toContain("change_fleet");
  });
});

describe("design checks tool", () => {
  it("passes what to check, and is open to read-only connections", async () => {
    const ro = await connect(["project:read"]);
    const r = await ro.call("check_design_rules", { project_id: PROJECT, line: "Ring", swept: true });
    expect(r.json).toMatchObject({ findings: [{ ask: { line: "Ring", swept: true } }] });
    expect(ro.projectRuns.designChecks).toHaveBeenCalledTimes(1);
  });
});

describe("story tools", () => {
  it("adds, changes, moves and removes chapters from the version read", async () => {
    const { call, projects } = await connect(["project:write", "project:read"]);
    expect((await call("read_story", { project_id: PROJECT })).json).toEqual({ version: null, chapters: [] });
    const view = { center: [7, 50], zoom: 14 };
    const one = await call("set_story_chapter", {
      project_id: PROJECT,
      base_version: null,
      title: "Today",
      text: "The bus is slow.",
      view,
      layers: { visible: { tracks: false } },
    });
    expect(one.json).toMatchObject({ saved: true, kind: "story", version: 1 });
    const two = await call("set_story_chapter", {
      project_id: PROJECT,
      base_version: 1,
      title: "The tram",
      view,
    });
    expect(two.json.chapters.map((c: Loose) => c.title)).toEqual(["Today", "The tram"]);
    const moved = await call("set_story_chapter", {
      project_id: PROJECT,
      base_version: 2,
      chapter: "the tram",
      text: "It is fast.",
      position: 1,
    });
    expect(moved.json.chapters.map((c: Loose) => c.title)).toEqual(["The tram", "Today"]);
    const read = await call("read_story", { project_id: PROJECT });
    expect(read.json.chapters[0]).toMatchObject({
      title: "The tram",
      text: "It is fast.",
      view: { center: [7, 50], zoom: 14, bearing: 0, pitch: 0 },
      layers: { visible: { tracks: false } },
    });
    expect((projects.saveDrawing.mock.calls[0] as unknown as [Loose])[0]).toMatchObject({
      agent: { tool: "set_story_chapter" },
    });
    const gone = await call("remove_story_chapter", {
      project_id: PROJECT,
      base_version: 3,
      chapter: "Today",
    });
    expect(gone.json.chapters).toHaveLength(1);
    const stale = await call("remove_story_chapter", {
      project_id: PROJECT,
      base_version: 3,
      chapter: "The tram",
    });
    expect(stale.text).toContain("nothing was saved");
    const missing = await call("set_story_chapter", {
      project_id: PROJECT,
      base_version: 4,
      title: "No view",
    });
    expect(missing.text).toContain("needs title and view");
  });
});

describe("schematic tools", () => {
  it("reads the diagram and changes it with the agent recorded", async () => {
    const { call, projectRuns } = await connect(["project:write", "project:read"]);
    const r = await call("read_schematic", { project_id: PROJECT, search: "Ring" });
    expect(r.json).toMatchObject({ version: 9, ask: { action: "read", search: "Ring" } });
    const s = await call("change_schematic", {
      project_id: PROJECT,
      base_version: 9,
      move: { Middle: [100, 200] },
      labels: { West: 2 },
    });
    expect(s.json).toMatchObject({ saved: true, kind: "schematic", version: 10 });
    const [actor, , ask] = projectRuns.schematicEdit.mock.calls[1] as unknown as [unknown, string, Loose];
    expect(actor).toMatchObject({ agent: { tool: "change_schematic" } });
    expect(ask).toEqual({ action: "set", move: { Middle: [100, 200] }, labels: { West: 2 } });
    const stale = await call("change_schematic", { project_id: PROJECT, base_version: 8, reset: true });
    expect(stale.text).toContain("nothing was saved");
  });
});

describe("Tables settings tools", () => {
  it("reads and sets one table's settings with the agent recorded", async () => {
    const { call, projectRuns } = await connect(["project:write", "project:read"]);
    expect((await call("read_table_settings", { project_id: PROJECT })).json).toMatchObject({
      versions: { fares: 2 },
    });
    const s = await call("set_table_settings", {
      project_id: PROJECT,
      table: "fares",
      base_version: 2,
      structure: "flat",
    });
    expect(s.json).toMatchObject({ saved: true, kind: "fares", versions: { fares: 3 } });
    const [actor, , ask] = projectRuns.tableSettings.mock.calls[1] as unknown as [unknown, string, Loose];
    expect(actor).toMatchObject({ agent: { tool: "set_table_settings" } });
    expect(ask).toEqual({ action: "set", table: "fares", structure: "flat" });
    const costs = await call("set_table_settings", { project_id: PROJECT, table: "costs", base_version: 2 });
    expect(costs.text).toContain("costs needs country");
    const stale = await call("set_table_settings", { project_id: PROJECT, table: "fares", base_version: 1 });
    expect(stale.text).toContain("nothing was saved");
  });
});

describe("other project layer tools", () => {
  it("shows another project, changes what shows, refreshes and removes it", async () => {
    const { call, projectRuns } = await connect(["project:write", "project:read"]);
    const add = await call("add_other_project_layer", {
      project_id: PROJECT,
      base_version: null,
      other_project_id: VIEWER,
      show: { depots: false },
    });
    expect(add.json).toMatchObject({
      saved: true,
      version: 1,
      layers: [{ project_id: VIEWER, show: { lines: true, depots: false } }],
    });
    const changed = await call("change_other_project_layer", {
      project_id: PROJECT,
      base_version: 1,
      other_project_id: VIEWER,
      show: { tracks: false },
    });
    expect(changed.json.layers[0].show).toEqual({ lines: true, stops: true, depots: false, tracks: false });
    const again = await call("add_other_project_layer", {
      project_id: PROJECT,
      base_version: 2,
      other_project_id: VIEWER,
    });
    expect(again.json.layers).toHaveLength(1);
    expect(again.json.layers[0].show.tracks).toBe(false);
    expect(projectRuns.otherProjectSnapshot).toHaveBeenCalledTimes(2);
    const self = await call("add_other_project_layer", {
      project_id: PROJECT,
      base_version: 3,
      other_project_id: PROJECT,
    });
    expect(self.text).toContain("cannot show itself");
    const gone = await call("remove_other_project_layer", {
      project_id: PROJECT,
      base_version: 3,
      other_project_id: VIEWER,
    });
    expect(gone.json.layers).toEqual([]);
    expect((await call("read_other_project_layers", { project_id: PROJECT })).json).toEqual({
      version: 4,
      layers: [],
    });
  });
});
