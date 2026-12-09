import type { NestExpressApplication } from "@nestjs/platform-express";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { OTHER_PROJECT, READ_ONLY } from "../src/agents/agent-call";
import { waitPoll } from "../src/agents/extras.tools";
import type { AppConfig } from "../src/config/env";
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
    const ids = (await tool(a.token, "list_projects")).json.projects.map((p: { id: string }) => p.id);
    expect(ids).toContain(open);
    expect(ids).not.toContain(hidden);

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
        { projectId: other, access: "write" },
      ],
    });
    expect(set.status).toBe(200);
    expect(set.body.session).toBe("projects");
    // Only the session's own projects have a setting; the other project is not added to it.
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
    expect((await tool(a.token, "get_project", { project_id: readOnly })).error).toBe(false);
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
    expect((await settings(a.id, { runsPerDay: 1 })).status).toBe(200);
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
    expect((await settings(a.id, { computeMinutesPerDay: 0 })).status).toBe(200);
    const third = await start();
    expect(third.error).toBe(true);
    expect(third.text).toContain("worker minutes");
    expect((await settings(a.id, {})).status).toBe(200);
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
});
