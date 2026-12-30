import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { ForbiddenException } from "@nestjs/common";
import { describe, expect, it, vi } from "vitest";
import { buildMcpServer, type ToolDeps } from "../src/agents/mcp.tools";
import type { AgentPrincipal } from "../src/agents/oauth.service";

// Tool answers are JSON; the tests read into them freely.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Loose = any;

const PROJECT = "11111111-1111-4111-8111-111111111111";
const COMMENT = "33333333-3333-4333-8333-333333333333";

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

const ring = [
  [37.1, 36.2],
  [37.2, 36.2],
  [37.2, 36.3],
  [37.1, 36.2],
];

async function connect(
  scopes: AgentPrincipal["scopes"],
  over: { listing?: boolean; role?: AgentPrincipal["role"] } = {},
) {
  const principal: AgentPrincipal = {
    userId: "u1",
    role: over.role ?? "user",
    connectionId: "c1",
    clientName: "Claude",
    clientId: "client",
    scopes,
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
    setMode: vi.fn(async (_a: unknown, _id: string, body: Record<string, unknown>) => ({
      ...body,
      polygons: [],
    })),
  };
  const comments = {
    list: vi.fn(async () => [{ id: COMMENT, body: "Move this stop" }]),
    participants: vi.fn(async () => ({ people: [{ id: "u2", name: "Bo" }], agents: [] })),
    add: vi.fn(async (_a: unknown, _p: string, input: Record<string, unknown>) => ({
      id: COMMENT,
      ...input,
    })),
    edit: vi.fn(async (_a: unknown, _p: string, id: string, body: string) => ({ id, body })),
    setStatus: vi.fn(async (_a: unknown, _p: string, id: string, status: string) => {
      if (id !== COMMENT) throw new ForbiddenException("reply to the first comment of the thread");
      return { id, status };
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

describe("project and comment tools", () => {
  it("are listed with their permissions", async () => {
    const read = await connect(["project:read"], { listing: true });
    const names = (await read.client.listTools()).tools.map((t) => t.name);
    expect(names).toEqual(
      expect.arrayContaining([
        "get_project_area",
        "list_comments",
        "list_new_comments",
        "mark_comments_read",
      ]),
    );
    expect(names).not.toContain("create_project");
    expect(names).not.toContain("add_comment");
    const write = await connect(["project:write"], { listing: true });
    expect((await write.client.listTools()).tools.map((t) => t.name)).toEqual(
      expect.arrayContaining([
        "create_project",
        "change_project",
        "duplicate_project",
        "archive_project",
        "import_project_file",
        "set_project_area",
        "refresh_map_data",
        "add_comment",
        "edit_comment",
        "resolve_comment",
      ]),
    );
  });

  it("create, change, copy and archive projects with the agent recorded", async () => {
    const { call, projects, area } = await connect(["project:write"]);
    const c = await call("create_project", {
      name: "Tram study",
      area_name: "Aleppo",
      modes: ["tram", "tram"],
    });
    expect(c.json.project).toMatchObject({
      name: "Tram study",
      area: "Aleppo",
      modes: ["tram"],
      archived: false,
    });
    const [actor, input] = projects.create.mock.calls[0] as unknown[];
    expect(actor).toMatchObject({ userId: "u1", agent: { connectionId: "c1", tool: "create_project" } });
    expect(input).toEqual({ name: "Tram study", areaName: "Aleppo", modes: ["tram"] });
    // As New project does, the area follows the drawing unless it is to be drawn.
    expect(c.json.area_mode).toBe("auto");
    expect(area.setMode.mock.calls[0]).toEqual([
      expect.objectContaining({ agent: expect.objectContaining({ tool: "create_project" }) }),
      PROJECT,
      { mode: "auto" },
    ]);
    const drawn = await call("create_project", { name: "Drawn study", area_mode: "drawn" });
    expect(drawn.json.area_mode).toBe("drawn");
    expect(area.setMode).toHaveBeenCalledTimes(1);

    expect((await call("change_project", { project_id: PROJECT })).text).toContain("nothing to change");
    const ch = await call("change_project", { project_id: PROJECT, description: "Phase 1" });
    expect(ch.json.project.description).toBe("Phase 1");

    const d = await call("duplicate_project", { project_id: PROJECT });
    expect(d.json.project.name).toBe("Tram study (copy)");
    const ar = await call("archive_project", { project_id: PROJECT });
    expect(ar.json.project.archived).toBe(true);
    const back = await call("archive_project", { project_id: PROJECT, archived: false });
    expect(back.json.project.archived).toBe(false);
  });

  it("say to try again when the database gave the call up at a timeout", async () => {
    const { call, projects } = await connect(["project:write"]);
    projects.duplicate.mockRejectedValueOnce(
      Object.assign(new Error("canceling statement due to lock timeout"), { code: "55P03" }),
    );
    const r = await call("duplicate_project", { project_id: PROJECT });
    expect(r).toMatchObject({ isError: true, text: "the server is busy right now; try again in a moment" });
  });

  it("refuse new projects to an instance role that may not create them", async () => {
    const { call, projects } = await connect(["project:write"], { role: "viewer" });
    const r = await call("create_project", { name: "x" });
    expect(r.isError).toBe(true);
    expect(r.text).toContain("may not create projects");
    expect(projects.create).not.toHaveBeenCalled();
  });

  it("open a .mslab file sent in the call", async () => {
    const { call, mslab } = await connect(["project:write"]);
    const r = await call("import_project_file", {
      file: { name: "study.mslab", content: Buffer.from("PK..").toString("base64"), encoding: "base64" },
    });
    expect(r.json).toMatchObject({ project: { id: PROJECT }, skipped: ["noise: no tool"], queued: ["osm"] });
    const [, upload] = mslab.import.mock.calls[0] as unknown[];
    expect(upload).toMatchObject({ bytes: 4 });
  });

  it("read and set the project area and refresh its map data", async () => {
    const { call, area } = await connect(["project:read", "project:write"]);
    expect((await call("get_project_area", { project_id: PROJECT })).json).toEqual({ polygons: [] });
    const polygons = [{ id: "a1", name: "Centre", ring, detail: "full" }];
    const s = await call("set_project_area", { project_id: PROJECT, polygons });
    expect(s.isError).toBe(false);
    const [actor, , body] = area.set.mock.calls[0] as unknown[];
    expect(actor).toMatchObject({ agent: { tool: "set_project_area" } });
    expect(body).toMatchObject({ import: true });
    const r = await call("refresh_map_data", { project_id: PROJECT });
    expect(r.json.imports).toEqual([{ kind: "osm", status: "queued" }]);
  });

  it("let the project area follow the drawing, with its distances, or go back to the drawn one", async () => {
    const { call, area } = await connect(["project:read", "project:write"]);
    const auto = await call("set_project_area", { project_id: PROJECT, area_mode: "auto", line_m: 300 });
    expect(auto.isError).toBe(false);
    expect(area.setMode.mock.calls[0]![2]).toEqual({ mode: "auto", lineM: 300 });
    const back = await call("set_project_area", { project_id: PROJECT, area_mode: "drawn" });
    expect(back.isError).toBe(false);
    expect(area.setMode.mock.calls[1]![2]).toEqual({ mode: "drawn" });
    // Polygons are a drawn area: not with the automatic area's choice.
    const polygons = [{ id: "a1", name: "Centre", ring, detail: "full" }];
    const both = await call("set_project_area", { project_id: PROJECT, polygons, area_mode: "auto" });
    expect(both.isError).toBe(true);
    expect(both.text).toContain("not both");
    const none = await call("set_project_area", { project_id: PROJECT });
    expect(none.isError).toBe(true);
    const odd = await call("set_project_area", { project_id: PROJECT, area_mode: "drawn", station_m: 500 });
    expect(odd.isError).toBe(true);
    const far = await call("set_project_area", { project_id: PROJECT, area_mode: "auto", station_m: 50_000 });
    expect(far.isError).toBe(true);
    expect(area.setMode).toHaveBeenCalledTimes(2);
    expect(area.set).not.toHaveBeenCalled();
  });

  it("list, add, reply to, edit and resolve comments, and read the new ones", async () => {
    const { call, comments } = await connect(["project:read", "project:write"]);
    const listed = (await call("list_comments", { project_id: PROJECT })).json;
    expect(listed.comments).toHaveLength(1);
    expect(listed.participants.people).toEqual([{ id: "u2", name: "Bo" }]);
    expect((await call("add_comment", { project_id: PROJECT, body: "Hi" })).text).toContain("object_type");
    const add = await call("add_comment", {
      project_id: PROJECT,
      object_type: "station",
      object_id: "st-1",
      body: "Move this stop 50 m north",
    });
    expect(add.json.comment).toMatchObject({ objectType: "station", objectId: "st-1" });
    await call("add_comment", {
      project_id: PROJECT,
      body: "Agreed @Bo",
      parent_id: COMMENT,
      mention_people: ["00000000-0000-4000-8000-000000000002"],
    });
    expect(comments.add.mock.calls[1]?.[2]).toMatchObject({
      parentId: COMMENT,
      body: "Agreed @Bo",
      mentions: { people: ["00000000-0000-4000-8000-000000000002"], agents: [] },
    });
    // The comment names the agent that wrote it.
    expect(comments.add.mock.calls[1]?.[0]).toMatchObject({ agent: { tool: "add_comment" } });
    expect(
      (await call("edit_comment", { project_id: PROJECT, comment_id: COMMENT, body: "x" })).isError,
    ).toBe(false);
    expect(
      (await call("resolve_comment", { project_id: PROJECT, comment_id: COMMENT })).json.comment.status,
    ).toBe("resolved");
    expect(
      (await call("resolve_comment", { project_id: PROJECT, comment_id: COMMENT, status: "dismissed" })).json
        .comment.status,
    ).toBe("dismissed");
    expect(
      (await call("resolve_comment", { project_id: PROJECT, comment_id: COMMENT, resolved: false })).json
        .comment.status,
    ).toBe("open");
    expect((await call("list_new_comments")).json.total).toBe(1);
    expect((await call("mark_comments_read", {})).isError).toBe(true);
    expect((await call("mark_comments_read", { all: true })).json.marked).toBe("all");
    expect(comments.markRead).toHaveBeenCalledWith("u1", { all: true });
  });
});
