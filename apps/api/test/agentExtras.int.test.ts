import type { NestExpressApplication } from "@nestjs/platform-express";
import type { AddressInfo } from "node:net";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { NOT_PROPOSABLE, OTHER_PROJECT, READ_ONLY } from "../src/agents/agent-call";
import { waitPoll } from "../src/agents/extras.tools";
import { railwayPoll } from "../src/agents/wait.tools";
import type { AppConfig } from "../src/config/env";
import { type AppLogger, LOGGER } from "../src/logging/logger";
import { ProjectsService } from "../src/projects/projects.service";
import { PopulationLayersService } from "../src/population/layers.service";
import { BadRequestException } from "@nestjs/common";
import { createApp, testConfig } from "./support/app";
import { startDatabase, type TestDatabase } from "./support/database";
import { cookieValue, signIn, startIdp, type TestIdp } from "./support/idp";

/**
 * Integration: what a person allows each agent connection (ADR-0035, agent extras): which projects it may use and how,
 * its daily run limits, and waiting for runs. Runs stay queued here (no worker), which is all these need.
 */
describe("agent connection settings", () => {
  let db: TestDatabase;
  let idp: TestIdp;
  let app: NestExpressApplication;
  let config: AppConfig;
  const browsers: Record<string, { cookie: string; csrf: string }> = {};
  const server = () => app.getHttpServer();

  async function login(sub: string) {
    const res = await signIn(app, idp, sub);
    const cookie = `msl_session=${cookieValue(res, "msl_session")}`;
    const me = (await request(server()).get("/api/auth/me").set("Cookie", cookie)).body;
    browsers[sub] = { cookie, csrf: me.csrfToken };
  }
  const as = (sub: string) => {
    const b = browsers[sub]!;
    const w = (r: request.Test) =>
      r.set("Cookie", b.cookie).set("Origin", config.publicUrl.origin).set("X-CSRF-Token", b.csrf);
    return {
      get: (p: string) => request(server()).get(p).set("Cookie", b.cookie),
      post: (p: string, body: object = {}) => w(request(server()).post(p)).send(body),
      put: (p: string, body: object) => w(request(server()).put(p)).send(body),
    };
  };
  let rpcId = 1;
  async function tool(token: string, name: string, args: object = {}) {
    const r = await request(server())
      .post("/mcp")
      .set("Authorization", `Bearer ${token}`)
      .set("Accept", "application/json, text/event-stream")
      .set("Content-Type", "application/json")
      .send({ jsonrpc: "2.0", id: rpcId++, method: "tools/call", params: { name, arguments: args } });
    expect(r.status).toBe(200);
    // A tool the connection does not have is a JSON-RPC error ("Tool … not found"), not a tool result.
    if (r.body.error) return { error: true, text: String(r.body.error.message), json: null };
    const result = r.body.result as { content: { text: string }[]; isError?: boolean };
    const text = result.content[0]?.text ?? "";
    return { error: result.isError === true, text, json: result.isError ? null : JSON.parse(text) };
  }
  /**
   * A personal access token of alice with every scope, and its connection id: a session in `projectIds`, or an
   * account session (null).
   */
  async function agent(projectIds: string[] | null) {
    const r = await as("alice").post("/api/agents/tokens", {
      name: `agent ${rpcId}`,
      scopes: ["project:read", "project:write", "simulation:run"],
      expiresInDays: 1,
      projectIds,
    });
    expect(r.status).toBe(201);
    return { token: r.body.token as string, id: r.body.id as string };
  }
  const project = async (name: string) =>
    (await as("alice").post("/api/projects", { name, modes: ["metro"] })).body.project.id as string;
  const settings = (id: string, body: object) =>
    as("alice").put(`/api/agents/connections/${id}/settings`, {
      defaultAccess: "write",
      projects: [],
      runsPerDay: null,
      computeMinutesPerDay: null,
      ...body,
    });
  const AM = { from_s: 7 * 3600, to_s: 9 * 3600 };
  const saved = async (pid: string, kind: string) =>
    (await as("alice").get(`/api/projects/${pid}/drawings?kind=${kind}`)).body.drawings[kind] as
      { version: number; doc: Record<string, unknown> } | undefined;
  const agentEdit = (token: string, pid: string, kind: string, base: number | null, doc: object) =>
    tool(token, "edit_project_data", { project_id: pid, kind, base_version: base, doc });

  beforeAll(async () => {
    db = await startDatabase();
    idp = await startIdp();
    config = testConfig({
      db: { host: db.host, port: db.port, name: "mobsimlab" },
      secrets: { ...testConfig().secrets, db_app_password: db.appPassword },
      oidc: { issuer: idp.issuer, clientId: "mobsimlab", allowInsecureHttp: true },
    });
    app = await createApp(config);
    await login("alice");
    await as("alice").post("/api/setup/finish");
  }, 180_000);

  afterAll(async () => {
    await app?.close();
    await idp?.server.stop();
    await db?.container.stop();
  });

  it("holds an account session to the projects its person allows, and to listing and making projects", async () => {
    const open = await project("Open to agents");
    const hidden = await project("Hidden from agents");
    const a = await agent(null);
    // By default an account session lists every project of the person.
    const all = await tool(a.token, "list_projects");
    expect(all.json.projects.map((p: { id: string }) => p.id)).toEqual(
      expect.arrayContaining([open, hidden]),
    );

    const set = await settings(a.id, {
      defaultAccess: "none",
      projects: [{ projectId: open, access: "write" }],
    });
    expect(set.status).toBe(200);
    expect(set.body.session).toBe("account");
    expect(set.body.defaultAccess).toBe("none");
    expect(set.body.used).toEqual({ runs: 0, computeMinutes: 0 });
    const listed = (await tool(a.token, "list_projects")).json;
    const ids = listed.projects.map((p: { id: string }) => p.id);
    expect(ids).toContain(open);
    expect(ids).not.toContain(hidden);
    // The agent is told that the project tools stay out of reach of an account session.
    expect(listed.note).toContain("This connection is an account session");
    expect(listed.note).toContain("ask your person for a connection made for that project");

    // It reads no project's data: the project tools are not there at all.
    const no = await tool(a.token, "get_project", { project_id: open });
    expect(no.error).toBe(true);

    // A project the account session makes is open to it, even when its others are hidden.
    const made = await tool(a.token, "create_project", { name: "Made by the agent", modes: ["bus"] });
    expect(made.error).toBe(false);
    const mid = made.json.project.id as string;
    const after = await as("alice").get(`/api/agents/connections/${a.id}/settings`);
    expect(after.body.projects).toContainEqual({
      projectId: mid,
      name: "Made by the agent",
      access: "write",
    });

    // The person is not held to the agent's settings, and the change is in the audit trail.
    expect((await as("alice").get(`/api/projects/${hidden}`)).status).toBe(200);
    const sql = await db.superuser();
    const audit = await sql.query(
      "SELECT after FROM audit.record WHERE action = 'agent.settings_changed' AND object_id = $1",
      [a.id],
    );
    await sql.end();
    expect(audit.rows[0].after.defaultAccess).toBe("none");
  });

  it("holds a session to its projects, each read only when its person says so", async () => {
    const readOnly = await project("Read only for agents");
    const open = await project("Also in the session");
    const other = await project("Another project");
    const a = await agent([readOnly, open]);
    const set = await settings(a.id, {
      projects: [
        { projectId: readOnly, access: "read" },
        { projectId: open, access: "write" },
      ],
    });
    expect(set.status).toBe(200);
    expect(set.body.session).toBe("projects");
    expect(set.body.projects).toEqual([
      { projectId: open, name: "Also in the session", access: "write" },
      { projectId: readOnly, name: "Read only for agents", access: "read" },
    ]);

    const listed = (await tool(a.token, "list_projects")).json.projects;
    expect(listed.map((p: { id: string }) => p.id).sort()).toEqual([readOnly, open].sort());
    expect((await tool(a.token, "get_project", { project_id: open })).error).toBe(false);
    const ro = listed.find((p: { id: string }) => p.id === readOnly);
    expect(ro.agent_access).toBe("read");
    expect(ro.can_start_runs).toBe(false);
    const roProject = await tool(a.token, "get_project", { project_id: readOnly });
    expect(roProject.error).toBe(false);
    expect(roProject.json.project.agent_access).toBe("read");
    expect(roProject.json.project.can_start_runs).toBe(false);
    expect((await tool(a.token, "get_project", { project_id: open })).json.project.agent_access).toBe(
      "write",
    );
    const elsewhere = await tool(a.token, "get_project", { project_id: other });
    expect(elsewhere.error).toBe(true);
    expect(elsewhere.text).toBe(OTHER_PROJECT);

    const refused = await tool(a.token, "edit_project_data", {
      project_id: readOnly,
      kind: "preferences",
      base_version: null,
      doc: { values: { "mode.dwell_s": 30 } },
    });
    expect(refused.error).toBe(true);
    expect(refused.text).toBe(READ_ONLY);
    const run = await tool(a.token, "start_run", {
      project_id: readOnly,
      network: { kind: "example" },
      params: AM,
    });
    expect(run.error).toBe(true);
    expect(run.text).toBe(READ_ONLY);
    // A bound session makes no projects.
    expect((await tool(a.token, "create_project", { name: "Nope", modes: ["bus"] })).error).toBe(true);
    expect((await settings(a.id, { projects: [{ projectId: readOnly, access: "write" }] })).status).toBe(200);
    const edit = await tool(a.token, "edit_project_data", {
      project_id: readOnly,
      kind: "preferences",
      base_version: null,
      doc: { values: { "mode.dwell_s": 30 } },
    });
    expect(edit.error).toBe(false);
  });

  it("adds and removes a session's projects from its settings, keeping at least one of the person's", async () => {
    const first = await project("Session first");
    const added = await project("Added later");
    const a = await agent([first]);
    expect((await tool(a.token, "get_project", { project_id: added })).text).toBe(OTHER_PROJECT);
    const grown = await settings(a.id, {
      projects: [
        { projectId: first, access: "write" },
        { projectId: added, access: "read" },
      ],
    });
    expect(grown.status).toBe(200);
    expect(grown.body.projects.map((p: { projectId: string }) => p.projectId).sort()).toEqual(
      [first, added].sort(),
    );
    expect((await tool(a.token, "get_project", { project_id: added })).error).toBe(false);
    // Removing a project takes it out of the session's reach.
    expect((await settings(a.id, { projects: [{ projectId: added, access: "read" }] })).status).toBe(200);
    expect((await tool(a.token, "get_project", { project_id: first })).text).toBe(OTHER_PROJECT);
    // A session keeps a project, and only one of its person's.
    expect((await settings(a.id, { projects: [] })).status).toBe(400);
    expect(
      (
        await settings(a.id, {
          projects: [{ projectId: "00000000-0000-4000-8000-000000000001", access: "write" }],
        })
      ).status,
    ).toBe(400);
  });

  it("refuses a session for a project its person is not a member of, and one without its choice", async () => {
    const r = await as("alice").post("/api/agents/tokens", {
      name: "elsewhere",
      scopes: ["project:read"],
      expiresInDays: 1,
      projectIds: ["00000000-0000-4000-8000-000000000001"],
    });
    expect(r.status).toBe(400);
    const none = await as("alice").post("/api/agents/tokens", {
      name: "unsaid",
      scopes: ["project:read"],
      expiresInDays: 1,
    });
    expect(none.status).toBe(400);
  });

  it("refuses settings for projects of others and connections of others", async () => {
    const a = await agent(null);
    const bad = await settings(a.id, { defaultAccess: "everything" });
    expect(bad.status).toBe(400);
    const nobody = await settings("00000000-0000-4000-8000-000000000000", {});
    expect(nobody.status).toBe(404);
    // A project id the person is not a member of gets no setting.
    const s = await settings(a.id, {
      projects: [{ projectId: "00000000-0000-4000-8000-000000000001", access: "read" }],
    });
    expect(s.status).toBe(200);
    expect(s.body.projects).toEqual([]);
  });

  it("holds an agent to its daily run limit", async () => {
    const pid = await project("Daily limit");
    const a = await agent([pid]);
    // A session lists its projects in every save of its settings.
    const own = [{ projectId: pid, access: "write" }];
    expect((await settings(a.id, { projects: own, runsPerDay: 1 })).status).toBe(200);
    const start = () =>
      tool(a.token, "start_run", { project_id: pid, network: { kind: "example" }, params: AM });
    const first = await start();
    expect(first.error).toBe(false);
    await tool(a.token, "cancel_run", { project_id: pid, run_id: first.json.run.id });
    const second = await start();
    expect(second.error).toBe(true);
    expect(second.text).toContain("daily limit is 1");
    expect((await as("alice").get(`/api/agents/connections/${a.id}/settings`)).body.used.runs).toBe(1);
    // A compute limit of 0 minutes stops every run.
    expect((await settings(a.id, { projects: own, computeMinutesPerDay: 0 })).status).toBe(200);
    const third = await start();
    expect(third.error).toBe(true);
    expect(third.text).toContain("worker minutes");
    expect((await settings(a.id, { projects: own })).status).toBe(200);
    expect((await start()).error).toBe(false);
  });

  it("waits for runs to finish instead of being asked again and again", async () => {
    waitPoll.everyMs = 100;
    const pid = await project("Waiting");
    const a = await agent([pid]);
    const r = await tool(a.token, "start_run", { project_id: pid, network: { kind: "example" }, params: AM });
    const id = r.json.run.id as string;
    // No worker here: the run stays queued, so the wait ends at its timeout.
    const t0 = Date.now();
    const still = await tool(a.token, "wait_for_run", { project_id: pid, run_ids: [id], timeout_s: 1 });
    expect(Date.now() - t0).toBeGreaterThanOrEqual(900);
    expect(still.json.finished).toBe(false);
    expect(still.json.runs[0].run.status).toBe("queued");
    expect(still.json.note).toContain("call wait_for_run again");
    // A run that ends while the agent waits answers the wait at once.
    const waiting = tool(a.token, "wait_for_run", { project_id: pid, run_ids: [id], timeout_s: 30 });
    await new Promise((ok) => setTimeout(ok, 300));
    await as("alice").post(`/api/projects/${pid}/simulation-runs/${id}/cancel`);
    const done = await waiting;
    expect(done.json.finished).toBe(true);
    expect(done.json.waited_s).toBeLessThan(10);
    expect(done.json.runs[0].run.status).toBe("cancelled");
    const unknown = await tool(a.token, "wait_for_run", {
      project_id: pid,
      run_ids: ["00000000-0000-4000-8000-000000000000"],
    });
    expect(unknown.error).toBe(true);
    expect(unknown.text).toContain("no such run");
  });

  it("sleeps until the railway is saved again (wait_for_railway_change)", async () => {
    railwayPoll.everyMs = 100;
    const pid = await project("Waiting for the railway");
    const a = await agent([pid]);
    const railway = (y: number) => ({
      origin: [36.3, 33.5],
      mode: "regional_rail",
      stations: [
        {
          id: 1,
          name: "A",
          x: 0,
          y: 0,
          level: "street",
          side_platforms: 2,
          island_platforms: 0,
          platform_length_m: 100,
        },
        {
          id: 2,
          name: "B",
          x: 0,
          y,
          level: "street",
          side_platforms: 2,
          island_platforms: 0,
          platform_length_m: 100,
        },
      ],
      tracks: [],
      switches: [],
    });
    const put = (y: number, baseVersion: number | null) =>
      as("alice").put(`/api/projects/${pid}/drawings/railway`, { doc: railway(y), baseVersion });
    // Never saved: nothing changed by the timeout.
    const none = await tool(a.token, "wait_for_railway_change", {
      project_id: pid,
      since_version: null,
      timeout_s: 1,
    });
    expect(none.json.changed).toBe(false);
    expect(none.json.railway).toEqual({ changed: false, version: null, since_version: null });
    expect(none.json.chat).toMatchObject({ changed: false, new_messages: 0 });
    expect((await put(1000, null)).status).toBe(200);
    // A save while the agent waits answers at once, with who saved it.
    const waiting = tool(a.token, "wait_for_railway_change", {
      project_id: pid,
      since_version: 1,
      timeout_s: 30,
    });
    await new Promise((ok) => setTimeout(ok, 300));
    expect((await put(2000, 1)).status).toBe(200);
    const done = await waiting;
    expect(done.error).toBe(false);
    expect(done.json.changed).toBe(true);
    expect(done.json.waited_s).toBeLessThan(10);
    expect(done.json.railway).toMatchObject({ changed: true, version: 2, since_version: 1 });
    expect(done.json.railway.saved_by).toBeTruthy();
    // An agent that proposes may give its proposal's version, or the project's own: neither wakes it at once.
    const b = await agent([pid]);
    expect((await settings(b.id, { projects: [{ projectId: pid, access: "propose" }] })).status).toBe(200);
    const proposed = await agentEdit(b.token, pid, "railway", 2, railway(3000));
    expect(proposed.json).toMatchObject({ proposed: true, version: 3 });
    for (const since of [3, 2]) {
      const w = await tool(b.token, "wait_for_railway_change", {
        project_id: pid,
        since_version: since,
        chat: "off",
        timeout_s: 1,
      });
      expect(w.json.changed).toBe(false);
      expect(w.json.railway).toMatchObject({ version: 2, your_proposal: { version: 3 } });
    }
    // Leave no open proposal behind for the tests that count them.
    expect((await as("alice").post(`/api/agents/proposals/${proposed.json.proposal_id}/reject`)).status).toBe(
      200,
    );
  });

  it("keeps what an agent changed and undoes a whole session in one go", async () => {
    const pid = await project("Undo");
    const put = (kind: string, doc: object, baseVersion: number | null) =>
      as("alice").put(`/api/projects/${pid}/drawings/${kind}`, { doc, baseVersion });
    expect((await put("preferences", { values: { "mode.dwell_s": 20 } }, null)).status).toBe(200);
    const a = await agent([pid]);
    expect((await agentEdit(a.token, pid, "preferences", 1, { values: { "mode.dwell_s": 30 } })).error).toBe(
      false,
    );
    expect((await agentEdit(a.token, pid, "preferences", 2, { values: { "mode.dwell_s": 40 } })).error).toBe(
      false,
    );
    expect((await agentEdit(a.token, pid, "benefits", null, { formulas: { riders: "1" } })).error).toBe(
      false,
    );

    const h = await as("alice").get(`/api/agents/connections/${a.id}/changes`);
    expect(h.status).toBe(200);
    expect(h.body.sessions).toHaveLength(1);
    const session = h.body.sessions[0];
    expect(session).toMatchObject({
      projectId: pid,
      projectName: "Undo",
      tools: ["edit_project_data"],
      undone: false,
    });
    expect(session.parts).toEqual(
      expect.arrayContaining([
        { kind: "preferences", saves: 2 },
        { kind: "benefits", saves: 1 },
      ]),
    );

    // Someone saved preferences since: nothing is undone until the person says to undo anyway.
    expect((await put("preferences", { values: { "mode.dwell_s": 45 } }, 3)).status).toBe(200);
    const undo = (force?: boolean) =>
      as("alice").post(`/api/agents/changes/${session.sessionId}/undo`, force ? { force } : {});
    const held = await undo();
    expect(held.status).toBe(200);
    expect(held.body.undone).toEqual([]);
    expect(held.body.conflicts).toEqual([expect.objectContaining({ kind: "preferences", version: 4 })]);
    expect(await saved(pid, "benefits")).toBeDefined();

    const done = await undo(true);
    expect(done.body.undone.sort()).toEqual(["benefits", "preferences"]);
    const prefs = await saved(pid, "preferences");
    expect(prefs?.doc).toEqual({ values: { "mode.dwell_s": 20 } });
    expect(prefs?.version).toBe(5);
    // A part the agent saved for the first time is taken away again.
    expect(await saved(pid, "benefits")).toBeUndefined();
    const after = await as("alice").get(`/api/agents/connections/${a.id}/changes`);
    expect(after.body.sessions[0].undone).toBe(true);
    expect((await undo()).body.undone).toEqual([]);
    expect(
      (await as("alice").post("/api/agents/changes/00000000-0000-4000-8000-000000000000/undo", {})).status,
    ).toBe(404);
    const sql = await db.superuser();
    const audit = await sql.query(
      "SELECT after FROM audit.record WHERE action = 'agent.session_undone' AND project_id = $1",
      [pid],
    );
    await sql.end();
    expect(audit.rows[0].after).toMatchObject({ session: session.sessionId, forced: true });
  });

  /** Runs `meanwhile` right after the next read of a project's parts, as if someone saved in between. */
  function saveAfterNextRead(meanwhile: () => Promise<unknown>) {
    const projects = app.get(ProjectsService);
    const read = projects.drawings.bind(projects);
    return vi.spyOn(projects, "drawings").mockImplementationOnce(async (...args) => {
      const r = await read(...args);
      await meanwhile();
      return r;
    });
  }

  it("undoes a session all or nothing when a part is saved during the undo (D2)", async () => {
    const pid = await project("Undo race");
    const put = (kind: string, doc: object, baseVersion: number | null) =>
      as("alice").put(`/api/projects/${pid}/drawings/${kind}`, { doc, baseVersion });
    expect((await put("preferences", { values: { "mode.dwell_s": 20 } }, null)).status).toBe(200);
    const a = await agent([pid]);
    expect((await agentEdit(a.token, pid, "preferences", 1, { values: { "mode.dwell_s": 30 } })).error).toBe(
      false,
    );
    expect((await agentEdit(a.token, pid, "benefits", null, { formulas: { riders: "1" } })).error).toBe(
      false,
    );
    const session = (await as("alice").get(`/api/agents/connections/${a.id}/changes`)).body.sessions[0];
    // The person saves benefits after the undo checked the parts and before it reached benefits.
    const spy = saveAfterNextRead(() => put("benefits", { formulas: { riders: "2" } }, 1));
    const r = await as("alice").post(`/api/agents/changes/${session.sessionId}/undo`, {});
    spy.mockRestore();
    expect(r.status).toBe(409);
    // Nothing was undone: preferences keep the agent's change, and the session can still be undone.
    expect(await saved(pid, "preferences")).toMatchObject({
      version: 2,
      doc: { values: { "mode.dwell_s": 30 } },
    });
    expect(await saved(pid, "benefits")).toMatchObject({ version: 2 });
    const after = await as("alice").get(`/api/agents/connections/${a.id}/changes`);
    expect(after.body.sessions[0].undone).toBe(false);
    // A double click undoes once: the other answer finds the session undone and changes nothing.
    const clicks = await Promise.all([
      as("alice").post(`/api/agents/changes/${session.sessionId}/undo`, { force: true }),
      as("alice").post(`/api/agents/changes/${session.sessionId}/undo`, { force: true }),
    ]);
    expect(clicks.map((c) => c.status)).toEqual([200, 200]);
    expect(clicks.map((c) => c.body.undone.length).sort()).toEqual([0, 2]);
    expect(await saved(pid, "preferences")).toMatchObject({ doc: { values: { "mode.dwell_s": 20 } } });
    expect(await saved(pid, "benefits")).toBeUndefined();
    const su = await db.superuser();
    const undos = await su.query(
      "SELECT count(*)::int AS n FROM audit.record WHERE action = 'agent.session_undone' AND project_id = $1",
      [pid],
    );
    await su.end();
    expect(undos.rows[0].n).toBe(1);
  });

  it("accepts a proposal all or nothing when a part is saved during the accept (D3)", async () => {
    const pid = await project("Accept race");
    const put = (kind: string, doc: object, baseVersion: number | null) =>
      as("alice").put(`/api/projects/${pid}/drawings/${kind}`, { doc, baseVersion });
    expect((await put("preferences", { values: { "mode.dwell_s": 20 } }, null)).status).toBe(200);
    const a = await agent([pid]);
    expect((await settings(a.id, { projects: [{ projectId: pid, access: "propose" }] })).status).toBe(200);
    expect((await agentEdit(a.token, pid, "benefits", null, { formulas: { riders: "1" } })).error).toBe(
      false,
    );
    expect((await agentEdit(a.token, pid, "preferences", 1, { values: { "mode.dwell_s": 30 } })).error).toBe(
      false,
    );
    const p = (await as("alice").get("/api/agents/proposals")).body.proposals.find(
      (x: { projectId: string }) => x.projectId === pid,
    );
    // Benefits are saved first; the person saves preferences before the accept reaches them.
    const spy = saveAfterNextRead(() => put("preferences", { values: { "mode.dwell_s": 25 } }, 1));
    const r = await as("alice").post(`/api/agents/proposals/${p.id}/accept`, {});
    spy.mockRestore();
    expect(r.status).toBe(409);
    // Neither part was saved, and the proposal is still open.
    expect(await saved(pid, "benefits")).toBeUndefined();
    expect(await saved(pid, "preferences")).toMatchObject({
      version: 2,
      doc: { values: { "mode.dwell_s": 25 } },
    });
    expect(
      (await as("alice").get("/api/agents/proposals")).body.proposals.map((x: { id: string }) => x.id),
    ).toContain(p.id);
    expect((await as("alice").post(`/api/agents/proposals/${p.id}/reject`)).status).toBe(200);
  });

  it("saves an agent's changes as a proposal the person accepts or rejects", async () => {
    const pid = await project("Proposals");
    const put = (doc: object, baseVersion: number | null) =>
      as("alice").put(`/api/projects/${pid}/drawings/preferences`, { doc, baseVersion });
    expect((await put({ values: { "mode.dwell_s": 20 } }, null)).status).toBe(200);
    const a = await agent([pid]);
    expect((await settings(a.id, { projects: [{ projectId: pid, access: "propose" }] })).status).toBe(200);

    const first = await agentEdit(a.token, pid, "preferences", 1, { values: { "mode.dwell_s": 30 } });
    expect(first.error).toBe(false);
    expect(first.json.version).toBe(2);
    // The answer says proposed, not saved, with the proposal and the project's own version.
    expect(first.json).toMatchObject({
      saved: false,
      proposed: true,
      proposal_id: expect.any(String),
      proposed_parts: [{ kind: "preferences", proposal_version: 2, live_version: 1 }],
    });
    expect(first.json.note).toContain("Proposed for review, not saved");
    expect(first.json.note).toContain("preferences version 1");
    // The agent reads its proposal, marked as such; everyone else still sees the saved part.
    const read = await tool(a.token, "read_project_data", { project_id: pid, kind: "preferences" });
    expect(read.json).toMatchObject({
      version: 2,
      from_your_proposal: true,
      proposal_id: first.json.proposal_id,
      live_version: 1,
      value: { values: { "mode.dwell_s": 30 } },
    });
    const overview = await tool(a.token, "get_project", { project_id: pid });
    expect(overview.json.saved_parts.find((x: { kind: string }) => x.kind === "preferences")).toMatchObject({
      version: 2,
      from_your_proposal: true,
      live_version: 1,
    });
    expect(await saved(pid, "preferences")).toMatchObject({
      version: 1,
      doc: { values: { "mode.dwell_s": 20 } },
    });
    expect(
      (await agentEdit(a.token, pid, "preferences", 2, { values: { "mode.dwell_s": 35 } })).json.version,
    ).toBe(3);
    // A base that is neither the proposal's version nor the project's own is refused, saying which to pass.
    const stale = await agentEdit(a.token, pid, "preferences", 2, { values: { "mode.dwell_s": 1 } });
    expect(stale.error).toBe(true);
    expect(stale.text).toContain(
      `Pass base_version 3 to change your proposal's preferences further, or 1 to start your proposal's preferences again`,
    );
    // Changes that cannot be proposed are refused, with why.
    const details = await tool(a.token, "change_project", { project_id: pid, name: "Renamed" });
    expect(details.error).toBe(true);
    expect(details.text).toBe(NOT_PROPOSABLE);
    expect(
      (await tool(a.token, "list_projects")).json.projects.find((p: { id: string }) => p.id === pid)
        .agent_access,
    ).toBe("propose");

    const list = await as("alice").get("/api/agents/proposals");
    expect(list.body.proposals).toHaveLength(1);
    const p = list.body.proposals[0];
    expect(p).toMatchObject({ projectId: pid, projectName: "Proposals", connectionId: a.id });
    expect(p.parts).toEqual([
      expect.objectContaining({
        kind: "preferences",
        conflict: false,
        tools: ["edit_project_data"],
        changes: [{ path: "values › mode.dwell_s", op: "changed", before: "20", after: "35" }],
      }),
    ]);
    const accepted = await as("alice").post(`/api/agents/proposals/${p.id}/accept`, {});
    expect(accepted.body).toEqual({ saved: ["preferences"], conflicts: [] });
    expect(await saved(pid, "preferences")).toMatchObject({
      version: 2,
      doc: { values: { "mode.dwell_s": 35 } },
    });
    expect((await as("alice").get("/api/agents/proposals")).body.proposals).toEqual([]);

    // A new proposal; the person saves meanwhile, so accepting asks first; rejecting saves nothing.
    expect((await agentEdit(a.token, pid, "preferences", 2, { values: { "mode.dwell_s": 50 } })).error).toBe(
      false,
    );
    expect((await put({ values: { "mode.dwell_s": 25 } }, 2)).status).toBe(200);
    const second = (await as("alice").get("/api/agents/proposals")).body.proposals[0];
    expect(second.parts[0].conflict).toBe(true);
    // Someone no longer in the project does not see its saved data through their open proposals (code review
    // 2026-12-21, M12).
    const sql = await db.superuser();
    const member = await sql.query("DELETE FROM project.member WHERE project_id = $1 RETURNING *", [pid]);
    try {
      expect((await as("alice").get("/api/agents/proposals")).body.proposals).toEqual([]);
    } finally {
      await sql.query(
        "INSERT INTO project.member SELECT * FROM json_populate_record(null::project.member, $1)",
        [JSON.stringify(member.rows[0])],
      );
      await sql.end();
    }
    expect((await as("alice").get("/api/agents/proposals")).body.proposals).toHaveLength(1);
    const asks = await as("alice").post(`/api/agents/proposals/${second.id}/accept`, {});
    expect(asks.body.saved).toEqual([]);
    expect(asks.body.conflicts[0]).toMatchObject({
      kind: "preferences",
      version: 3,
      objects: ["values › mode.dwell_s"],
    });
    // There is no accepting anyway: force does not replace the newer save.
    expect(
      (await as("alice").post(`/api/agents/proposals/${second.id}/accept`, { force: true })).body.saved,
    ).toEqual([]);
    expect((await as("alice").post(`/api/agents/proposals/${second.id}/reject`)).status).toBe(200);
    expect(await saved(pid, "preferences")).toMatchObject({
      version: 3,
      doc: { values: { "mode.dwell_s": 25 } },
    });
    // With the proposal gone the agent reads the saved part again, and sees what became of its proposals.
    expect(
      (await tool(a.token, "read_project_data", { project_id: pid, kind: "preferences" })).json.version,
    ).toBe(3);
    const after = (await tool(a.token, "get_project", { project_id: pid })).json;
    expect(after.saved_parts.find((x: { kind: string }) => x.kind === "preferences")).toMatchObject({
      version: 3,
      from_your_proposal: false,
      live_version: 3,
    });
    expect(after.your_proposals).toMatchObject([
      { id: second.id, status: "rejected", parts: ["preferences"] },
      { id: p.id, status: "accepted", parts: ["preferences"] },
    ]);
    expect((await as("alice").post(`/api/agents/proposals/${second.id}/reject`)).status).toBe(404);
  });

  it("merges a proposal built on an older version onto the saves made since, keeping them (Syria bug log)", async () => {
    const pid = await project("Proposal merged");
    const put = (doc: object, baseVersion: number | null) =>
      as("alice").put(`/api/projects/${pid}/drawings/preferences`, { doc, baseVersion });
    expect((await put({ values: { "mode.dwell_s": 20, "mode.layover_min": 5 } }, null)).status).toBe(200);
    const a = await agent([pid]);
    expect((await settings(a.id, { projects: [{ projectId: pid, access: "propose" }] })).status).toBe(200);
    expect(
      (
        await agentEdit(a.token, pid, "preferences", 1, {
          values: { "mode.dwell_s": 30, "mode.layover_min": 5 },
        })
      ).error,
    ).toBe(false);
    // The person saves another value meanwhile: version 2.
    expect((await put({ values: { "mode.dwell_s": 20, "mode.layover_min": 8 } }, 1)).status).toBe(200);
    const p = (await as("alice").get("/api/agents/proposals")).body.proposals.find(
      (x: { projectId: string }) => x.projectId === pid,
    );
    // The review shows what the agent changed, not the person's later save undone.
    expect(p.parts[0]).toMatchObject({
      conflict: true,
      changes: [{ path: "values › mode.dwell_s", op: "changed", before: "20", after: "30" }],
    });
    const accepted = await as("alice").post(`/api/agents/proposals/${p.id}/accept`, {});
    expect(accepted.body).toEqual({ saved: ["preferences"], conflicts: [] });
    expect(await saved(pid, "preferences")).toMatchObject({
      version: 3,
      doc: { values: { "mode.dwell_s": 30, "mode.layover_min": 8 } },
    });
  });

  it("lets an agent start its proposal's part again from the project's own version", async () => {
    const pid = await project("Proposal started again");
    const put = (doc: object, baseVersion: number | null) =>
      as("alice").put(`/api/projects/${pid}/drawings/preferences`, { doc, baseVersion });
    const a = await agent([pid]);
    expect((await settings(a.id, { projects: [{ projectId: pid, access: "propose" }] })).status).toBe(200);
    // A part the project never saved: the proposal's version, or null again for a new start.
    expect(
      (await agentEdit(a.token, pid, "preferences", null, { values: { "mode.dwell_s": 30 } })).json,
    ).toMatchObject({
      version: 1,
      proposed_parts: [{ kind: "preferences", proposal_version: 1, live_version: null }],
    });
    const again = await agentEdit(a.token, pid, "preferences", null, { values: { "mode.dwell_s": 40 } });
    expect(again.error).toBe(false);
    expect(again.json.version).toBe(2);
    // The person saves the part; the agent starts its proposal's part again from that version.
    expect((await put({ values: { "mode.dwell_s": 20 } }, null)).status).toBe(200);
    const behind = await agentEdit(a.token, pid, "preferences", 2, { values: { "mode.dwell_s": 50 } });
    expect(behind.error).toBe(false);
    let list = (await as("alice").get("/api/agents/proposals")).body.proposals;
    expect(list.find((x: { projectId: string }) => x.projectId === pid).parts[0].conflict).toBe(true);
    const fresh = await agentEdit(a.token, pid, "preferences", 1, { values: { "mode.dwell_s": 25 } });
    expect(fresh.error).toBe(false);
    expect(fresh.json).toMatchObject({
      version: 4,
      proposed_parts: [{ kind: "preferences", proposal_version: 4, live_version: 1 }],
    });
    list = (await as("alice").get("/api/agents/proposals")).body.proposals;
    expect(list.find((x: { projectId: string }) => x.projectId === pid).parts[0]).toMatchObject({
      conflict: false,
      changes: [{ path: "values › mode.dwell_s", op: "changed", before: "20", after: "25" }],
    });
    const read = await tool(a.token, "read_project_data", { project_id: pid, kind: "preferences" });
    expect(read.json).toMatchObject({
      version: 4,
      live_version: 1,
      value: { values: { "mode.dwell_s": 25 } },
    });
    // The patch route starts from the project's own document too.
    const patched = await tool(a.token, "edit_project_data", {
      project_id: pid,
      kind: "preferences",
      base_version: 1,
      patch: [{ op: "test", path: "/values/mode.dwell_s", value: 20 }],
    });
    expect(patched.error).toBe(false);
    expect(patched.json.version).toBe(5);
  });

  it("lets the person's other agents list and read an agent's open proposal, to check it (Syria checker)", async () => {
    const pid = await project("Proposal checked");
    expect(
      (
        await as("alice").put(`/api/projects/${pid}/drawings/preferences`, {
          doc: { values: { "mode.dwell_s": 20 } },
          baseVersion: null,
        })
      ).status,
    ).toBe(200);
    const maker = await agent([pid]);
    const checker = await agent([pid]);
    for (const c of [maker, checker])
      expect((await settings(c.id, { projects: [{ projectId: pid, access: "propose" }] })).status).toBe(200);
    const made = await agentEdit(maker.token, pid, "preferences", 1, { values: { "mode.dwell_s": 30 } });
    expect(made.error).toBe(false);
    const id = made.json.proposal_id as string;

    // The checker has no proposal of its own, and sees the maker's open one with what it changes.
    const seen = (await tool(checker.token, "get_project", { project_id: pid })).json;
    expect(seen.your_proposals).toEqual([]);
    expect(seen.other_agents_proposals).toEqual([
      expect.objectContaining({
        id,
        agent: expect.any(String),
        parts: [{ kind: "preferences", base_version: 1, version: 2 }],
      }),
    ]);
    // The maker does not see its own proposal there.
    expect((await tool(maker.token, "get_project", { project_id: pid })).json.other_agents_proposals).toEqual(
      [],
    );
    // The checker reads the part as the proposal has it, and the project's own without proposal_id.
    const proposed = await tool(checker.token, "read_project_data", {
      project_id: pid,
      kind: "preferences",
      proposal_id: id,
    });
    expect(proposed.json).toMatchObject({
      proposal_id: id,
      version: 2,
      base_version: 1,
      value: { values: { "mode.dwell_s": 30 } },
    });
    expect(
      (await tool(checker.token, "read_project_data", { project_id: pid, kind: "preferences" })).json,
    ).toMatchObject({ version: 1, value: { values: { "mode.dwell_s": 20 } } });
    // A part the proposal does not change, or a proposal no longer open, is refused.
    const other = await tool(checker.token, "read_project_data", {
      project_id: pid,
      kind: "fleet",
      proposal_id: id,
    });
    expect(other.error).toBe(true);
    expect(other.text).toContain("is not an open proposal of this project that changes the fleet");
    expect((await as("alice").post(`/api/agents/proposals/${id}/reject`)).status).toBe(200);
    expect(
      (await tool(checker.token, "get_project", { project_id: pid })).json.other_agents_proposals,
    ).toEqual([]);
    expect(
      (
        await tool(checker.token, "read_project_data", {
          project_id: pid,
          kind: "preferences",
          proposal_id: id,
        })
      ).error,
    ).toBe(true);
  });

  it("lets an agent that proposes its changes propose a population import, started when accepted (O89)", async () => {
    const pid = await project("Population proposal");
    const ring = [
      [6.1, 49.6],
      [6.11, 49.6],
      [6.11, 49.61],
      [6.1, 49.61],
      [6.1, 49.6],
    ];
    expect(
      (
        await as("alice").put(`/api/projects/${pid}/area`, {
          polygons: [{ id: "a1", name: "Area", detail: "full", ring }],
          import: false,
        })
      ).status,
    ).toBe(200);
    const a = await agent([pid]);
    expect((await settings(a.id, { projects: [{ projectId: pid, access: "propose" }] })).status).toBe(200);
    const asked = await tool(a.token, "import_population", {
      project_id: pid,
      request: { source: "ghsl", confidence: "medium" },
    });
    expect(asked.error).toBe(false);
    expect(asked.json).toMatchObject({ proposed: true, proposal_id: expect.any(String) });
    // Nothing is imported yet.
    expect((await as("alice").get(`/api/projects/${pid}/population`)).body.layers).toEqual([]);
    const p = (await as("alice").get("/api/agents/proposals")).body.proposals.find(
      (x: { projectId: string }) => x.projectId === pid,
    );
    expect(p.parts).toEqual([
      expect.objectContaining({ kind: "population_import", conflict: false, tools: ["import_population"] }),
    ]);
    // An import refused when accepted leaves the proposal open, to accept again.
    const refuse = vi
      .spyOn(app.get(PopulationLayersService), "startImport")
      .mockRejectedValueOnce(new BadRequestException("Draw the project area first"));
    expect((await as("alice").post(`/api/agents/proposals/${p.id}/accept`, {})).status).toBe(400);
    refuse.mockRestore();
    expect(
      (await as("alice").get("/api/agents/proposals")).body.proposals.map((x: { id: string }) => x.id),
    ).toContain(p.id);
    // A double click accepts once: one answer saves, the other finds no open proposal, and one import starts (D3).
    const clicks = await Promise.all([
      as("alice").post(`/api/agents/proposals/${p.id}/accept`, {}),
      as("alice").post(`/api/agents/proposals/${p.id}/accept`, {}),
    ]);
    expect(clicks.map((c) => c.status).sort()).toEqual([200, 404]);
    expect(clicks.find((c) => c.status === 200)!.body).toEqual({
      saved: ["population_import"],
      conflicts: [],
    });
    const layers = (await as("alice").get(`/api/projects/${pid}/population`)).body.layers;
    expect(layers).toHaveLength(1);

    // A population file is proposed too, kept with the proposal and uploaded when accepted.
    const file = await tool(a.token, "upload_population_file", {
      project_id: pid,
      file: { name: "dtm.csv", content: "lat,lon,hh\n49.605,6.105,10\n" },
      details: {
        name: "DTM sites",
        licence: "IOM DTM terms",
        sourceUrl: "https://dtm.iom.int",
        citation: "IOM DTM",
        confidence: "medium",
        referenceYear: 2026,
      },
      format: {
        format: "csv",
        mode: "points",
        lonField: "lon",
        latField: "lat",
        peopleField: "hh",
        householdSize: 5,
        spreadM: 500,
      },
    });
    expect(file.error).toBe(false);
    expect(file.json).toMatchObject({ proposed: true });
    expect((await as("alice").get(`/api/projects/${pid}/population`)).body.layers).toHaveLength(1);
    // A file that cannot be read is refused at once, not proposed.
    const bad = await tool(a.token, "upload_population_file", {
      project_id: pid,
      file: { name: "dtm.csv", content: "a,b\n1,2\n" },
      details: {
        name: "Bad",
        licence: "x",
        sourceUrl: "https://dtm.iom.int",
        citation: "x",
        confidence: "low",
        referenceYear: 2026,
      },
      format: { format: "csv", mode: "points", lonField: "lon", latField: "lat", peopleField: "hh" },
    });
    expect(bad.error).toBe(true);
    const p2 = (await as("alice").get("/api/agents/proposals")).body.proposals.find(
      (x: { projectId: string }) => x.projectId === pid,
    );
    expect(p2.parts).toEqual([
      expect.objectContaining({ kind: "population_upload", tools: ["upload_population_file"] }),
    ]);
    const ok = await as("alice").post(`/api/agents/proposals/${p2.id}/accept`, {});
    expect(ok.body).toEqual({ saved: ["population_upload"], conflicts: [] });
    const now = (await as("alice").get(`/api/projects/${pid}/population`)).body.layers;
    expect(now).toHaveLength(2);
    expect(now.find((l: { name: string }) => l.name === "DTM sites")).toMatchObject({
      kind: "points",
      peopleTotal: 50,
    });
  });

  it("logs why the MCP transport refused a request, with what the client sent", async () => {
    const a = await agent(null);
    const warn = vi.spyOn(app.get<AppLogger>(LOGGER), "warn");
    try {
      const post = () =>
        request(server())
          .post("/mcp")
          .set("Authorization", `Bearer ${a.token}`)
          .set("Accept", "application/json, text/event-stream")
          .set("Content-Type", "application/json")
          .set("User-Agent", "test-client/1.0");
      const version = await post()
        .set("MCP-Protocol-Version", "1999-01-01")
        .send({ jsonrpc: "2.0", id: rpcId++, method: "tools/list" });
      expect(version.status).toBe(400);
      const noRpc = await post().send({ hello: "world" });
      expect(noRpc.status).toBe(400);
      const lines = (warn.mock.calls as unknown as [string, object][]).filter(([m]) =>
        String(m).startsWith("MCP request refused"),
      );
      expect(lines).toHaveLength(2);
      expect(lines[0]![0]).toContain("Unsupported protocol version: 1999-01-01");
      expect(lines[0]![1]).toMatchObject({
        module: "mcp",
        status: 400,
        userAgent: "test-client/1.0",
        protocolVersion: "1999-01-01",
        rpcMethod: "tools/list",
      });
      expect(lines[1]![0]).toContain("not a valid JSON-RPC message");
      // A request the transport answers is not logged.
      expect((await tool(a.token, "list_projects")).error).toBe(false);
      expect(warn.mock.calls.filter(([m]) => String(m).startsWith("MCP request refused"))).toHaveLength(2);
    } finally {
      warn.mockRestore();
    }
  });

  it("serves agents that speak MCP 2026-07-28 and agents that speak the 2025 protocol, without refusals", async () => {
    const a = await agent(null);
    const warn = vi.spyOn(app.get<AppLogger>(LOGGER), "warn");
    const http = server();
    if (!http.listening) await new Promise<void>((done) => http.listen(0, "127.0.0.1", done));
    const { port } = http.address() as AddressInfo;
    const url = new URL(`http://127.0.0.1:${port}/mcp`);
    const connect = async (versionNegotiation?: { mode: "auto" } | { mode: { pin: "2026-07-28" } }) => {
      const client = new Client(
        { name: "era-test", version: "1.0" },
        versionNegotiation ? { versionNegotiation } : {},
      );
      await client.connect(
        new StreamableHTTPClientTransport(url, {
          requestInit: { headers: { Authorization: `Bearer ${a.token}` } },
        }),
      );
      return client;
    };
    try {
      for (const [era, client] of [
        ["modern", await connect({ mode: "auto" })],
        ["modern", await connect({ mode: { pin: "2026-07-28" } })],
        ["legacy", await connect()],
      ] as const) {
        expect(client.getProtocolEra()).toBe(era);
        expect((await client.listTools()).tools.map((t) => t.name)).toContain("list_projects");
        const r = (await client.callTool({ name: "list_projects", arguments: {} })) as {
          content: { text: string }[];
          isError?: boolean;
        };
        expect(r.isError ?? false).toBe(false);
        expect(JSON.parse(r.content[0]!.text).projects).toEqual(expect.any(Array));
        await client.close();
      }
      // A server lives for one request, so it says its lists never change, and a 2026 listen stream ends at once
      // instead of holding a connection open that nothing writes to.
      const listener = await connect({ mode: "auto" });
      expect(listener.getServerCapabilities()?.tools?.listChanged).toBe(false);
      const sub = await listener.listen({ toolsListChanged: true } as Parameters<Client["listen"]>[0]);
      const ended = await Promise.race([
        sub.closed,
        new Promise<"open">((ok) => setTimeout(() => ok("open"), 5000)),
      ]);
      expect(ended).not.toBe("open");
      await listener.close();
      // The 2026 discovery is answered, not refused with "Unsupported protocol version".
      expect(warn.mock.calls.filter(([m]) => String(m).startsWith("MCP request refused"))).toEqual([]);
    } finally {
      warn.mockRestore();
    }
  });

  it("lists a session's projects when the person has more than 500 newer ones", async () => {
    const one = await project("Session one of many");
    const two = await project("Session two of many");
    const a = await agent([one, two]);
    // 520 newer projects of the same person: the list's limit of 500 must not cut the session's two off.
    const sql = await db.superuser();
    await sql.query(
      `WITH p AS (
         INSERT INTO project.project (name, description, modes, updated_at)
         SELECT 'Newer ' || g, '', '{}', now() + interval '1 day' FROM generate_series(1, 520) g RETURNING id)
       INSERT INTO project.member (project_id, user_id, role, added_by)
       SELECT p.id, m.user_id, 'owner', m.user_id FROM p, project.member m WHERE m.project_id = $1`,
      [one],
    );
    await sql.end();
    const listed = (await tool(a.token, "list_projects")).json.projects.map((p: { id: string }) => p.id);
    expect(listed.sort()).toEqual([one, two].sort());
    // The person still sees their 500 newest.
    expect((await as("alice").get("/api/projects")).body.projects).toHaveLength(500);
  });
});
