import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { buildMcpServer, type ToolDeps } from "../src/agents/mcp.tools";
import type { AgentPrincipal } from "../src/agents/oauth.service";
import { fitBox, imageryTiles, MAX_IMAGERY_TILES } from "../src/agents/view.tools";
import { svgToPng } from "../src/simulation/project-runs";

// Tool answers are JSON; the tests read into them freely.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Loose = any;

const PROJECT = "11111111-1111-4111-8111-111111111111";
const SCENARIO = "44444444-4444-4444-8444-444444444444";

/**
 * A map whose streets reach far above the picture, with a part drawn with opacity (a tunnel, the scale bar), as the
 * map view draws it at a small radius. Wrapped in a nested <svg>, resvg 2.6.2 panics on it (geom.rs:27), which took
 * the whole API down on 10 Dec 2026.
 */
const FAR_STREETS =
  '<path d="M761.7 24.8L108.2 -661.6L-306.5 -1423.4L481.3 -1755.5" fill="none" stroke="#7a3e9d"/>' +
  '<path d="M-292.8 847L828.5 991.3" fill="none" stroke="#fff" opacity="0.7"/>' +
  '<rect x="8" y="998" width="120" height="20" fill="#fff" opacity="0.85"/>';

let tilePng: Buffer;
beforeAll(async () => {
  tilePng = Buffer.from(
    await svgToPng(
      '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><rect width="256" height="256" fill="#3a5f2a"/></svg>',
      1,
    ),
  );
});

async function connect(over: { imagery?: boolean; failTiles?: boolean; mapContent?: string } = {}) {
  const principal: AgentPrincipal = {
    userId: "u1",
    role: "user",
    connectionId: "c1",
    clientName: "Claude",
    clientId: "client",
    scopes: ["project:read"],
  };
  const projectRuns = {
    mapView: vi.fn(async (_a: unknown, _p: string, ask: { width: number; height: number }) => ({
      svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${ask.width}" height="${ask.height}" viewBox="0 0 ${ask.width} ${ask.height}">${over.mapContent ?? '<circle cx="10" cy="10" r="5"/>'}</svg>`,
      notes: [],
      counts: { streets: 3 },
    })),
  };
  const basemaps = {
    available: vi.fn(async () => (over.imagery === false ? [] : ["esri"])),
    esriTile: vi.fn(async () => {
      if (over.failTiles) throw new Error("down");
      return { body: tilePng, contentType: "image/png", maxAgeS: 60 };
    }),
  };
  const scenarios = {
    get: vi.fn(async () => ({
      doc: {
        stops: [
          { id: "a", name: "A", lon: 7.001, lat: 50.001 },
          { id: "b", name: "B", lon: 7.003, lat: 50.002 },
        ],
        lines: [{ id: "l", name: "T1", mode: "tram", stop_ids: ["a", "b"] }],
        routed: {},
      },
    })),
  };
  const deps = {
    scenarios,
    analysis: {},
    access: {},
    view: { projectRuns, basemaps },
    instanceName: "Test",
    listing: false,
  } as unknown as ToolDeps;
  const server = buildMcpServer(principal, deps);
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const client = new Client({ name: "test", version: "1" });
  await client.connect(b);
  const call = async (args: Record<string, unknown>) => {
    const r = (await client.callTool({ name: "view_map", arguments: args })) as {
      content: Loose[];
      isError?: boolean;
    };
    return {
      r,
      text: r.content[0]?.text ?? "",
      json: r.isError ? null : (JSON.parse(r.content[0].text) as Loose),
    };
  };
  return { call, projectRuns, basemaps, scenarios };
}

describe("the map pictures agents look at", () => {
  it("fit the box asked for to the picture's shape", () => {
    const [w, s, e, n] = fitBox({ center: [7, 50], radius_m: 500 }, 1000, 500);
    // Taller than asked is never cut: the width grows to keep 2:1.
    expect(n - s).toBeCloseTo((2 * 500) / 111_320, 4);
    expect((e - w) * Math.cos((50 * Math.PI) / 180) * 111_320).toBeCloseTo(2000, -1);
    expect(() => fitBox({ bbox: [7, 50, 6, 51] }, 100, 100)).toThrow("west < east");
  });

  it("pick imagery tiles about the picture's resolution, and refuse too many", () => {
    const box = fitBox({ center: [7, 50], radius_m: 400 }, 1024, 1024);
    const t = imageryTiles(box, 1024, 1024)!;
    expect(t.z).toBeGreaterThanOrEqual(15);
    expect(t.tiles.length).toBeLessThanOrEqual(MAX_IMAGERY_TILES);
    // The tiles cover the whole picture.
    expect(Math.min(...t.tiles.map((x) => x.left))).toBeLessThanOrEqual(0);
    expect(Math.max(...t.tiles.map((x) => x.left + x.size))).toBeGreaterThanOrEqual(1024);
    expect(imageryTiles([0, -60, 170, 60], 1600, 1600)).not.toBeNull();
  });

  it("give a PNG of the map with its box", async () => {
    const { call, projectRuns, scenarios } = await connect();
    const { r, json } = await call({
      project_id: PROJECT,
      center: [7.002, 50.0015],
      radius_m: 300,
      scenario_id: SCENARIO,
      marks: [{ at: [7.002, 50.0015], label: "here" }],
      width: 512,
      height: 512,
    });
    expect(r.isError).toBeFalsy();
    expect(json).toMatchObject({ width: 512, height: 512, background: "map", shown: { streets: 3 } });
    expect(json.bbox).toHaveLength(4);
    expect(r.content[1]).toMatchObject({ type: "image", mimeType: "image/png" });
    expect(Buffer.from(r.content[1].data, "base64").subarray(1, 4).toString()).toBe("PNG");
    expect(scenarios.get).toHaveBeenCalledWith("u1", SCENARIO);
    const ask = (projectRuns.mapView.mock.calls[0] as unknown[])[2] as Loose;
    expect(ask.scenario.lines[0].coords).toEqual([
      [
        [7.001, 50.001],
        [7.003, 50.002],
      ],
    ]);
    expect(ask.marks).toHaveLength(1);
  });

  it("draw it over aerial imagery where it is set up", async () => {
    const { call, basemaps } = await connect();
    const { r, json } = await call({
      project_id: PROJECT,
      center: [7, 50],
      background: "aerial",
      width: 400,
      height: 300,
    });
    expect(r.isError).toBeFalsy();
    expect(json.imagery.attribution).toContain("Esri");
    expect(basemaps.esriTile).toHaveBeenCalled();
    expect(r.content[1].type).toBe("image");

    const none = await connect({ imagery: false });
    const n = await none.call({ project_id: PROJECT, center: [7, 50], background: "aerial" });
    expect(n.r.isError).toBe(true);
    expect(n.text).toContain("no aerial imagery");

    const down = await connect({ failTiles: true });
    expect((await down.call({ project_id: PROJECT, center: [7, 50], background: "aerial" })).text).toContain(
      "no imagery",
    );
  });

  it("draw over aerial imagery a map whose streets reach far outside the picture", async () => {
    const { call } = await connect({ mapContent: FAR_STREETS });
    const { r, json } = await call({
      project_id: PROJECT,
      center: [36.29077805, 33.47613665],
      radius_m: 300,
      background: "aerial",
      width: 1024,
      height: 1024,
    });
    expect(r.isError).toBeFalsy();
    expect(json.imagery.attribution).toContain("Esri");
    expect(Buffer.from(r.content[1].data, "base64").subarray(1, 4).toString()).toBe("PNG");
  });

  it("need a centre or a box", async () => {
    const { call } = await connect();
    expect((await call({ project_id: PROJECT })).text).toContain("center");
  });
});

describe("svgToPng", () => {
  it("draws a PNG", async () => {
    const png = await svgToPng('<svg xmlns="http://www.w3.org/2000/svg" width="20" height="10"/>', 2);
    expect(Buffer.from(png.subarray(1, 4)).toString()).toBe("PNG");
    expect(Buffer.from(png).readUInt32BE(16)).toBe(40);
  });

  it("fails a drawing on which resvg panics, with what it said, and keeps the process", async () => {
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">' +
      `<svg x="0" y="0" width="1024" height="1024" viewBox="0 0 1024 1024">${FAR_STREETS}</svg></svg>`;
    await expect(svgToPng(svg, 1)).rejects.toThrow(/panicked at .*geom\.rs.*Option::unwrap\(\)/);
    const png = await svgToPng('<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"/>', 1);
    expect(Buffer.from(png.subarray(1, 4)).toString()).toBe("PNG");
  });

  it("fails one drawing it cannot make, and keeps the process", async () => {
    await expect(svgToPng("not an svg", 1)).rejects.toThrow(/resvg could not draw it/);
    const png = await svgToPng('<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"/>', 1);
    expect(Buffer.from(png.subarray(1, 4)).toString()).toBe("PNG");
  });
});
