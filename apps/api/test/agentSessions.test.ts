import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { ForbiddenException } from "@nestjs/common";
import { describe, expect, it, vi } from "vitest";
import { ACCOUNT_TOOLS, buildMcpServer, type ToolDeps } from "../src/agents/mcp.tools";
import type { AgentPrincipal } from "../src/agents/oauth.service";
import Transport from "winston-transport";
import { type AppLogger, createLogger, LOG_LINE, type LogLine } from "../src/logging/logger";

// Tool answers are JSON; the tests read into them freely.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Loose = any;

const PROJECT = "11111111-1111-4111-8111-111111111111";
const COMMENT = "33333333-3333-4333-8333-333333333333";
const OTHER = "22222222-2222-4222-8222-222222222222";
const SECOND = "44444444-4444-4444-8444-444444444444";

const summary = (over: Record<string, unknown> = {}) => ({
  id: PROJECT,
  name: "Tram study",
  description: "",
  areaName: "Aleppo",
  modes: ["tram"],
  myRole: "owner",
  viaPublic: false,
  owner: { id: "u1", displayName: "Homlo" },
  memberCount: 1,
  visibility: "private",
  createdAt: "2026-12-01T00:00:00Z",
  updatedAt: "2026-12-01T00:00:00Z",
  archivedAt: null,
  ...over,
});

async function connect(
  scopes: AgentPrincipal["scopes"],
  over: {
    listing?: boolean;
    role?: AgentPrincipal["role"];
    sessionProjects?: string[] | null;
    logger?: AppLogger;
  } = {},
) {
  const principal: AgentPrincipal = {
    userId: "u1",
    role: over.role ?? "user",
    connectionId: "c1",
    clientName: "Claude",
    clientId: "client",
    scopes,
    ...(over.sessionProjects !== undefined ? { sessionProjects: over.sessionProjects } : {}),
  };
  const projects = {
    create: vi.fn(async (_a: unknown, input: Record<string, unknown>) => summary(input)),
    update: vi.fn(async (_a: unknown, _id: string, patch: Record<string, unknown>) => summary(patch)),
    duplicate: vi.fn(async (_a: unknown, _id: string, name?: string) =>
      summary({ name: name ?? "Tram study (copy)" }),
    ),
    setArchived: vi.fn(async (_a: unknown, _id: string, archived: boolean) =>
      summary({ archivedAt: archived ? "2026-12-09T00:00:00Z" : null }),
    ),
  };
  const area = {
    get: vi.fn(async () => ({ polygons: [] })),
    set: vi.fn(async (_a: unknown, _id: string, body: Record<string, unknown>) => ({ ...body, imports: [] })),
    refresh: vi.fn(async () => [{ kind: "osm", status: "queued" }]),
  };
  const comments = {
    list: vi.fn(async () => [{ id: COMMENT, body: "Move this stop" }]),
    participants: vi.fn(async () => ({ people: [], agents: [] })),
    add: vi.fn(async (_a: unknown, _p: string, input: Record<string, unknown>) => ({
      id: COMMENT,
      ...input,
    })),
    edit: vi.fn(async (_a: unknown, _p: string, id: string, body: string) => ({ id, body })),
    resolve: vi.fn(async (_a: unknown, _p: string, id: string, resolved: boolean) => {
      if (id !== COMMENT) throw new ForbiddenException("reply to the first comment of the thread");
      return { id, resolved };
    }),
    notices: vi.fn(async () => ({ total: 1, comments: [{ id: COMMENT }] })),
    markRead: vi.fn(async () => undefined),
  };
  const mslab = {
    import: vi.fn(async () => ({
      project: summary(),
      skipped: ["noise: no tool"],
      migratedFrom: null,
      queued: ["osm"],
    })),
  };
  const deps = {
    scenarios: {},
    analysis: {},
    access: {},
    manage: { projects, area, comments, mslab },
    instanceName: "Test",
    listing: over.listing ?? false,
    ...(over.logger ? { logger: over.logger } : {}),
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
  return { client, call, projects, area, comments, mslab };
}

describe("agent sessions in chosen projects", () => {
  it("gives an account session only the tools that list, create, copy and open projects", async () => {
    const s = await connect(["project:read", "project:write"], { listing: true, sessionProjects: null });
    const names = (await s.client.listTools()).tools.map((t) => t.name);
    expect(names.length).toBeGreaterThan(0);
    for (const n of names) expect(ACCOUNT_TOOLS.has(n)).toBe(true);
    expect(names).toEqual(
      expect.arrayContaining(["create_project", "duplicate_project", "import_project_file"]),
    );
    // A project tool is not there at all.
    expect((await s.call("list_comments", { project_id: PROJECT })).isError).toBe(true);
    expect(s.comments.list).not.toHaveBeenCalled();
  });

  it("holds a session to its projects, without tools that make projects", async () => {
    const s = await connect(["project:read", "project:write"], {
      listing: true,
      sessionProjects: [PROJECT, SECOND],
    });
    const names = (await s.client.listTools()).tools.map((t) => t.name);
    expect(names).toEqual(expect.arrayContaining(["list_comments", "change_project", "archive_project"]));
    for (const n of ["create_project", "duplicate_project", "import_project_file"])
      expect(names).not.toContain(n);
    const other = await s.call("list_comments", { project_id: OTHER });
    expect(other.isError).toBe(true);
    expect(other.text).toMatch(/only in the projects its person chose/);
    expect(s.comments.list).not.toHaveBeenCalled();
    const own = await s.call("list_comments", { project_id: PROJECT });
    expect(own.isError).toBe(false);
    expect(s.comments.list).toHaveBeenCalledTimes(1);
    // Every project of the session works.
    expect((await s.call("list_comments", { project_id: SECOND })).isError).toBe(false);
  });

  it("leaves a server built without a session kind alone (tests and the web app's own use)", async () => {
    const s = await connect(["project:write"], { listing: true });
    expect((await s.client.listTools()).tools.map((t) => t.name)).toContain("create_project");
  });
});

describe("tool call log lines", () => {
  class Memory extends Transport {
    readonly lines: LogLine[] = [];
    override log(info: Record<symbol, unknown>, next: () => void): void {
      this.lines.push(info[LOG_LINE] as LogLine);
      next();
    }
  }

  it("logs a refused call with the tool and project, and keeps the listing and session limits", async () => {
    const memory = new Memory();
    const logger = createLogger({ level: "info", console: false });
    logger.add(memory);
    const s = await connect(["project:read"], { listing: true, sessionProjects: [PROJECT], logger });
    const names = (await s.client.listTools()).tools.map((t) => t.name);
    // The read scope still leaves out the tools that change things.
    expect(names).toContain("list_comments");
    expect(names).not.toContain("change_project");
    expect((await s.call("list_comments", { project_id: PROJECT })).isError).toBe(false);
    expect((await s.call("list_comments", { project_id: OTHER })).isError).toBe(true);
    expect(memory.lines).toEqual([]);
    // A call (no listing) of a tool the connection lacks the scope for answers with an error, which is logged.
    const c = await connect(["project:read"], { sessionProjects: [PROJECT], logger });
    const refused = await c.call("change_project", { project_id: PROJECT, name: "New" });
    expect(refused.isError).toBe(true);
    expect(memory.lines).toHaveLength(1);
    expect(memory.lines[0]).toMatchObject({
      level: "WARN",
      module: "mcp",
      projectId: PROJECT,
      context: { tool: "change_project", connectionId: "c1", client: "Claude" },
    });
    expect(memory.lines[0]!.message).toMatch(/lacks the project:write permission/);
  });
});
