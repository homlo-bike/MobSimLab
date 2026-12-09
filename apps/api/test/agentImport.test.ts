import { Readable } from "node:stream";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { BadRequestException, NotFoundException } from "@nestjs/common";
import { describe, expect, it, vi } from "vitest";
import { AgentFileError, readAgentFile, streamAgentFile } from "../src/agents/agent-file";
import { buildMcpServer, type ToolDeps } from "../src/agents/mcp.tools";
import type { AgentPrincipal } from "../src/agents/oauth.service";
import { NotPublicError } from "../src/gateway/public-fetch";

// Tool answers are JSON; the tests read into them freely.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Loose = any;

const PROJECT = "11111111-1111-4111-8111-111111111111";
const LAYER = "22222222-2222-4222-8222-222222222222";

/** A fetch that answers from a table of links: a body, a redirect, or a failure. */
function fakeFetch(table: Record<string, { status?: number; body?: string; location?: string } | "private">) {
  return vi.fn(async (input: Parameters<typeof fetch>[0]) => {
    const url = String(input);
    const a = table[url];
    if (a === "private") throw new NotPublicError();
    if (!a) return new Response("not found", { status: 404 });
    const headers = new Headers(a.location ? { location: a.location } : {});
    return new Response(a.body ?? null, { status: a.status ?? 200, headers });
  }) as unknown as typeof fetch & ReturnType<typeof vi.fn>;
}

const text = async (r: Readable) => {
  const parts: Buffer[] = [];
  for await (const c of r) parts.push(Buffer.from(c as Uint8Array));
  return Buffer.concat(parts).toString("utf8");
};

describe("files agents hand to imports", () => {
  it("reads a file sent in the call as text or base64", async () => {
    expect(await readAgentFile({ name: "a.csv", content: "x,y\n1,2" }, 100, "f")).toEqual({
      name: "a.csv",
      bytes: Buffer.from("x,y\n1,2"),
    });
    const b64 = Buffer.from([0, 1, 2, 255]).toString("base64");
    expect(
      (await readAgentFile({ name: "a.bin", content: b64, encoding: "base64" }, 100, "f")).bytes,
    ).toEqual(Buffer.from([0, 1, 2, 255]));
    await expect(
      readAgentFile({ name: "a.bin", content: "**", encoding: "base64" }, 100, "f"),
    ).rejects.toThrow("not base64");
    await expect(readAgentFile({ name: "a.csv", content: "x".repeat(101) }, 100, "f")).rejects.toThrow(
      AgentFileError,
    );
  });

  it("downloads a public link, following redirects only to public https links", async () => {
    const fetchImpl = fakeFetch({
      "https://feeds.example.org/gtfs": { status: 302, location: "/files/city.zip" },
      "https://feeds.example.org/files/city.zip": { body: "PK..." },
      "https://feeds.example.org/to-http": { status: 301, location: "http://feeds.example.org/x" },
      "https://feeds.example.org/inside": "private",
      "https://feeds.example.org/big": { body: "x".repeat(50) },
    });
    const r = await readAgentFile({ url: "https://feeds.example.org/gtfs" }, 100, "feed.zip", { fetchImpl });
    expect(r).toEqual({ name: "city.zip", bytes: Buffer.from("PK...") });
    await expect(
      readAgentFile({ url: "http://feeds.example.org/a" }, 100, "f", { fetchImpl }),
    ).rejects.toThrow("public https address");
    await expect(readAgentFile({ url: "https://10.0.0.1/a" }, 100, "f", { fetchImpl })).rejects.toThrow(
      "public https address",
    );
    await expect(
      readAgentFile({ url: "https://feeds.example.org/to-http" }, 100, "f", { fetchImpl }),
    ).rejects.toThrow("redirects to");
    await expect(
      readAgentFile({ url: "https://feeds.example.org/inside" }, 100, "f", { fetchImpl }),
    ).rejects.toThrow("not a public server");
    await expect(
      readAgentFile({ url: "https://feeds.example.org/nope" }, 100, "f", { fetchImpl }),
    ).rejects.toThrow("answered 404");
    await expect(
      readAgentFile({ url: "https://feeds.example.org/big" }, 10, "f", { fetchImpl }),
    ).rejects.toThrow("larger than");
    const loop = fakeFetch({
      "https://a.example.org/x": { status: 302, location: "https://a.example.org/x" },
    });
    await expect(
      readAgentFile({ url: "https://a.example.org/x" }, 10, "f", { fetchImpl: loop }),
    ).rejects.toThrow("more than 5 times");
  });

  it("streams a link or a sent file for imports that stream to disk", async () => {
    const fetchImpl = fakeFetch({ "https://download.example.org/area.osm.pbf": { body: "pbf" } });
    const s = await streamAgentFile({ url: "https://download.example.org/area.osm.pbf" }, "upload.osm.pbf", {
      fetchImpl,
    });
    expect(s.name).toBe("area.osm.pbf");
    expect(await text(s.body)).toBe("pbf");
    const sent = await streamAgentFile({ name: "a.tif", content: "tif" }, "x");
    expect(await text(sent.body)).toBe("tif");
  });
});

async function connect(scopes: AgentPrincipal["scopes"], over: { listing?: boolean } = {}) {
  const principal: AgentPrincipal = {
    userId: "u1",
    role: "user",
    connectionId: "c1",
    clientName: "Claude",
    clientId: "client",
    scopes,
  };
  const known = (id: string) => {
    if (id !== PROJECT) throw new NotFoundException("Project not found");
  };
  const run = (kind: string, method: string) => ({ id: "i1", kind, method, status: "queued" });
  const geodata = {
    status: vi.fn(async (_a: unknown, id: string) => {
      known(id);
      return { canImport: true, suggestedMethod: "overpass" };
    }),
    startOsm: vi.fn(async (_a: unknown, id: string, o: { method: string }) => {
      known(id);
      return run("osm", o.method);
    }),
    uploadPbf: vi.fn(async (_a: unknown, id: string, body: Readable) => {
      known(id);
      await text(body);
      return run("osm", "upload");
    }),
    startDem: vi.fn(async () => run("dem", "copernicus")),
    uploadDem: vi.fn(async (_a: unknown, _id: string, body: Readable) => {
      await text(body);
      return run("dem_upload", "geotiff");
    }),
    cancel: vi.fn(async () => ({ ...run("osm", "overpass"), status: "cancelled" })),
    remove: vi.fn(async () => undefined),
  };
  const layers = {
    overview: vi.fn(async () => ({ layers: [{ id: LAYER, name: "WorldPop 2020" }] })),
    startImport: vi.fn(async () => ({ id: LAYER, status: "importing" })),
    upload: vi.fn(async (_a: unknown, _id: string, details: { name: string }, _m: unknown, bytes: Buffer) => {
      if (!bytes.length) throw new BadRequestException("The file is empty");
      return { id: LAYER, name: details.name, status: "ready" };
    }),
    update: vi.fn(async () => ({ id: LAYER, name: "New" })),
    setPrimary: vi.fn(async () => [{ id: LAYER, primary: true }]),
    remove: vi.fn(async () => undefined),
  };
  const fetchImpl = fakeFetch({ "https://download.example.org/city.osm.pbf": { body: "pbf" } });
  const deps = {
    scenarios: {},
    analysis: {},
    access: {},
    imports: { geodata, layers, files: { fetchImpl } },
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
    const t = r.content[0]?.text ?? "";
    return { isError: r.isError ?? false, text: t, json: r.isError ? null : (JSON.parse(t) as Loose) };
  };
  return { client, call, geodata, layers };
}

describe("import tools", () => {
  it("are listed with their permissions", async () => {
    const read = await connect(["project:read"], { listing: true });
    const names = (await read.client.listTools()).tools.map((t) => t.name);
    expect(names).toEqual(expect.arrayContaining(["get_map_data_status", "list_population_layers"]));
    expect(names).not.toContain("import_osm");
    const write = await connect(["project:write"], { listing: true });
    expect((await write.client.listTools()).tools.map((t) => t.name)).toEqual(
      expect.arrayContaining([
        "import_osm",
        "import_elevation",
        "cancel_map_data_import",
        "remove_map_data_import",
        "import_population",
        "upload_population_file",
        "change_population_layer",
        "set_primary_population_layer",
        "remove_population_layer",
      ]),
    );
  });

  it("import OpenStreetMap from Overpass or from a downloaded .osm.pbf, with the agent recorded", async () => {
    const { call, geodata } = await connect(["project:write"]);
    const r = await call("import_osm", { project_id: PROJECT, source: "overpass" });
    expect(r.json).toEqual({ import: { id: "i1", kind: "osm", method: "overpass", status: "queued" } });
    expect((geodata.startOsm.mock.calls[0] as unknown[])[0]).toMatchObject({ agent: { tool: "import_osm" } });
    expect((geodata.startOsm.mock.calls[0] as unknown[])[2]).toEqual({ method: "overpass", planned: false });
    const f = await call("import_osm", {
      project_id: PROJECT,
      source: "file",
      file: { url: "https://download.example.org/city.osm.pbf" },
      planned: true,
    });
    expect(f.json.import.method).toBe("upload");
    expect((geodata.uploadPbf.mock.calls[0] as unknown[])[3]).toEqual({
      fileName: "city.osm.pbf",
      planned: true,
    });
    const none = await call("import_osm", { project_id: PROJECT, source: "file" });
    expect(none.text).toContain("needs the .osm.pbf file");
    const local = await call("import_osm", {
      project_id: PROJECT,
      source: "file",
      file: { url: "https://localhost/x.osm.pbf" },
    });
    expect(local.isError).toBe(true);
    expect(local.text).toContain("public https address");
  });

  it("import elevation and population, and manage the layers", async () => {
    const { call, geodata, layers } = await connect(["project:write"]);
    await call("import_elevation", {
      project_id: PROJECT,
      source: "file",
      file: { name: "lidar.tif", content: Buffer.from("tif").toString("base64"), encoding: "base64" },
      crs: "EPSG:32637",
      accuracy_m: 0.2,
    });
    expect((geodata.uploadDem.mock.calls[0] as unknown[])[3]).toMatchObject({
      fileName: "lidar.tif",
      crs: "EPSG:32637",
      accuracyM: 0.2,
    });
    await call("import_population", { project_id: PROJECT, request: { source: "worldpop", year: 2020 } });
    expect((layers.startImport.mock.calls[0] as unknown[])[2]).toMatchObject({
      source: "worldpop",
      year: 2020,
    });
    const up = await call("upload_population_file", {
      project_id: PROJECT,
      file: { name: "zones.geojson", content: '{"type":"FeatureCollection","features":[]}' },
      details: { name: "Census 2021", confidence: "high", referenceYear: 2021 },
      format: { format: "geojson", peopleField: "pop" },
    });
    expect(up.json.layer).toMatchObject({ name: "Census 2021" });
    expect((layers.upload.mock.calls[0] as unknown[])[0]).toMatchObject({
      agent: { tool: "upload_population_file" },
    });
    const empty = await call("change_population_layer", {
      project_id: PROJECT,
      layer_id: LAYER,
      details: {},
    });
    expect(empty.text).toContain("nothing to change");
    await call("change_population_layer", { project_id: PROJECT, layer_id: LAYER, details: { name: "New" } });
    expect((layers.update.mock.calls[0] as unknown[])[3]).toEqual({ name: "New" });
    await call("set_primary_population_layer", { project_id: PROJECT, layer_id: null });
    expect((layers.setPrimary.mock.calls[0] as unknown[])[2]).toBeNull();
    expect((await call("remove_population_layer", { project_id: PROJECT, layer_id: LAYER })).json).toEqual({
      removed: LAYER,
    });
  });

  it("refuse writes to a connection with only project:read", async () => {
    const { call } = await connect(["project:read"]);
    const r = await call("import_osm", { project_id: PROJECT, source: "overpass" });
    expect(r.isError).toBe(true);
    expect((await call("get_map_data_status", { project_id: PROJECT })).json).toMatchObject({
      canImport: true,
    });
  });
});
