import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  type AgentCall,
  CallerGoneError,
  callerGoneSignal,
  stopIfCallerGone,
  whileAnswering,
  withAgentCall,
} from "../src/agents/agent-call";
import { buildMcpServer, type ToolDeps } from "../src/agents/mcp.tools";
import type { AgentPrincipal } from "../src/agents/oauth.service";
import { buildInThread } from "../src/simulation/project-runs";

/**
 * An agent's change is saved only while the agent still waits for the answer: on Syria an add_rail_track timed out
 * on the agent's side after 300 s, the server saved it 10 minutes later anyway, and the agent, told nothing, nearly
 * drew it again (23 Dec 2026).
 */
const call = (signal: AbortSignal): AgentCall => ({
  connectionId: "c1",
  userId: "u1",
  defaultAccess: "write",
  projects: new Map(),
  signal,
});

describe("an agent that hung up", () => {
  it("stops nothing for a person in the web app", () => {
    expect(callerGoneSignal()).toBeUndefined();
    expect(() => stopIfCallerGone()).not.toThrow();
  });

  it("stops the change of the tool call it hung up on", async () => {
    const ended = new AbortController();
    await withAgentCall(call(ended.signal), () =>
      whileAnswering(async () => {
        expect(() => stopIfCallerGone()).not.toThrow();
        ended.abort();
        expect(() => stopIfCallerGone()).toThrow(CallerGoneError);
      }),
    );
  });

  it("does not stop work the tool left running after it answered", async () => {
    const ended = new AbortController();
    let later: Promise<void> = Promise.resolve();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    await withAgentCall(call(ended.signal), () =>
      whileAnswering(async () => {
        // A background job (an import) started by the call, which goes on after the answer.
        later = gate.then(() => stopIfCallerGone());
      }),
    );
    // The answer is sent and the request ends.
    ended.abort();
    release();
    await expect(later).resolves.toBeUndefined();
  });
});

describe("a railway build for an agent that hung up", () => {
  let dir: string;
  const before = process.env.MOBSIMLAB_WASM_DIR;

  beforeAll(() => {
    // A stand-in bundle whose build never ends, as one held up behind a busy API does.
    dir = mkdtempSync(join(tmpdir(), "caller-gone-"));
    const runs = join(dir, "project-runs");
    mkdirSync(runs);
    for (const f of [
      "depot_layout_wasm_bg.wasm",
      "rail_design_wasm_bg.wasm",
      "journey_planner_wasm_bg.wasm",
      "energy_wasm_bg.wasm",
      "gtfs_wasm_bg.wasm",
      "street_routing_wasm_bg.wasm",
      "street_geometry_wasm_bg.wasm",
      "mode_kits_wasm_bg.wasm",
      "noise_wasm_bg.wasm",
    ])
      writeFileSync(join(runs, f), "");
    writeFileSync(
      join(runs, "project-runs.mjs"),
      "export function initEngines() {}\n" +
        "export function railwayEdit() { setInterval(() => {}, 1000); return new Promise(() => {}); }\n",
    );
    process.env.MOBSIMLAB_WASM_DIR = dir;
  });

  afterAll(() => {
    if (before === undefined) delete process.env.MOBSIMLAB_WASM_DIR;
    else process.env.MOBSIMLAB_WASM_DIR = before;
    rmSync(dir, { recursive: true, force: true });
  });

  it("stops the build's thread when the agent hangs up", async () => {
    const ended = new AbortController();
    const build = withAgentCall(call(ended.signal), () =>
      whileAnswering(() => buildInThread("railwayEdit", [], async () => null)),
    );
    setTimeout(() => ended.abort(), 200);
    await expect(build).rejects.toBeInstanceOf(CallerGoneError);
  });

  it("does not start a build for an agent already gone", async () => {
    const ended = new AbortController();
    ended.abort();
    await expect(
      withAgentCall(call(ended.signal), () =>
        whileAnswering(() => buildInThread("railwayEdit", [], async () => null)),
      ),
    ).rejects.toBeInstanceOf(CallerGoneError);
  });
});

describe("an agent tool whose agent hung up", () => {
  it("answers that nothing was saved, and the change goes no further", async () => {
    const ended = new AbortController();
    const saved = vi.fn();
    const projectRuns = {
      railwayEdit: vi.fn(async () => {
        // The agent's client times out while the railway is built; the save comes after.
        ended.abort();
        stopIfCallerGone();
        saved();
        return {};
      }),
    };
    const principal: AgentPrincipal = {
      userId: "u1",
      role: "user",
      connectionId: "c1",
      clientName: "Claude",
      clientId: "client",
      scopes: ["project:read", "project:write"],
    };
    const deps = {
      scenarios: {},
      analysis: {},
      access: {},
      project: { projects: {}, results: {}, contents: {}, plugins: {}, projectRuns },
      instanceName: "Test",
      listing: false,
    } as unknown as ToolDeps;
    const server = buildMcpServer(principal, deps);
    const [a, b] = InMemoryTransport.createLinkedPair();
    await server.connect(a);
    const client = new Client({ name: "test", version: "1" });
    await client.connect(b);
    const r = (await withAgentCall(call(ended.signal), () =>
      client.callTool({
        name: "add_rail_track",
        arguments: {
          project_id: "11111111-1111-4111-8111-111111111111",
          base_version: 5,
          from: { track: 677, end: "start" },
          to: { lonlat: [35.9, 33.9] },
        },
      }),
    )) as { content: { text: string }[]; isError?: boolean };
    expect(projectRuns.railwayEdit).toHaveBeenCalledOnce();
    expect(saved).not.toHaveBeenCalled();
    expect(r.isError).toBe(true);
    expect(r.content[0]!.text).toMatch(/hung up .* nothing was saved/);
  });
});
