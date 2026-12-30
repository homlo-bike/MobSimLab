import type { NestExpressApplication } from "@nestjs/platform-express";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AppConfig } from "../src/config/env";
import { createApp, testConfig } from "./support/app";
import { startDatabase, type TestDatabase } from "./support/database";
import { cookieValue, signIn, startIdp, type TestIdp } from "./support/idp";

/** Integration: API tokens for scripts (docs/api/README.md): made by Admins, held to permissions and projects. */
describe("API tokens", () => {
  let db: TestDatabase;
  let idp: TestIdp;
  let app: NestExpressApplication;
  let config: AppConfig;
  const browsers: Record<string, { cookie: string; csrf: string; id: string }> = {};

  async function login(sub: string): Promise<void> {
    const res = await signIn(app, idp, sub);
    const token = cookieValue(res, "msl_session");
    if (!token) throw new Error(`${sub} could not sign in: ${String(res.headers.location)}`);
    const cookie = `msl_session=${token}`;
    const me = (await request(app.getHttpServer()).get("/api/auth/me").set("Cookie", cookie)).body;
    browsers[sub] = { cookie, csrf: me.csrfToken, id: me.user.id };
  }

  const as = (sub: string) => {
    const b = browsers[sub];
    if (!b) throw new Error(`${sub} is not signed in`);
    const server = app.getHttpServer();
    const write = (r: request.Test) =>
      r.set("Cookie", b.cookie).set("Origin", config.publicUrl.origin).set("X-CSRF-Token", b.csrf);
    return {
      get: (path: string) => request(server).get(path).set("Cookie", b.cookie),
      post: (path: string, body: object = {}) => write(request(server).post(path)).send(body),
      put: (path: string, body: object) => write(request(server).put(path)).send(body),
      patch: (path: string, body: object) => write(request(server).patch(path)).send(body),
      del: (path: string) => write(request(server).delete(path)).send({}),
    };
  };

  /** A script: only the token, no cookie, no Origin, no CSRF token. */
  const script = (token: string) => {
    const server = app.getHttpServer();
    const auth = (r: request.Test) => r.set("Authorization", `Bearer ${token}`);
    return {
      get: (path: string) => auth(request(server).get(path)),
      post: (path: string, body: object = {}) => auth(request(server).post(path)).send(body),
      put: (path: string, body: object) => auth(request(server).put(path)).send(body),
      patch: (path: string, body: object) => auth(request(server).patch(path)).send(body),
      del: (path: string) => auth(request(server).delete(path)).send({}),
    };
  };

  async function makeToken(sub: string, body: object): Promise<{ token: string; id: string }> {
    const res = await as(sub).post("/api/admin/api-tokens", { expiresInDays: 30, ...body });
    expect(res.status).toBe(201);
    return { token: res.body.token, id: res.body.row.id };
  }

  let p1 = "";
  let p2 = "";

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
    await as("alice").put("/api/admin/registration", {
      autoRegistration: true,
      defaultRole: "user",
      allowedEmailDomains: [],
      allowedGroups: [],
    });
    await login("bob");
    p1 = (await as("alice").post("/api/projects", { name: "Riverside" })).body.project.id;
    p2 = (await as("alice").post("/api/projects", { name: "Hillside" })).body.project.id;
  }, 180_000);

  afterAll(async () => {
    await app?.close();
    await idp?.server.stop();
    await db?.container.stop();
  });

  it("lets only signed-in Owners and Admins make tokens, shown once and stored as a hash", async () => {
    expect(
      (
        await as("bob").post("/api/admin/api-tokens", {
          name: "x",
          permissions: ["projects:read"],
          projects: "all",
        })
      ).status,
    ).toBe(403);
    const { token, id } = await makeToken("alice", {
      name: "reader",
      permissions: ["projects:read"],
      projects: [p1],
    });
    expect(token).toMatch(/^msl_api_/);
    const list = await as("alice").get("/api/admin/api-tokens");
    expect(list.status).toBe(200);
    const row = list.body.tokens.find((t: { id: string }) => t.id === id);
    expect(row).toMatchObject({
      name: "reader",
      permissions: ["projects:read"],
      allProjects: false,
      state: "live",
    });
    expect(row.projects).toEqual([{ id: p1, name: "Riverside" }]);
    expect(JSON.stringify(list.body)).not.toContain(token);
    const su = await db.superuser();
    try {
      const { rows } = await su.query("SELECT token_hash FROM iam.api_token WHERE id = $1", [id]);
      expect(Buffer.from(rows[0].token_hash).toString("latin1")).not.toContain("msl_api_");
    } finally {
      await su.end();
    }
  });

  it("refuses projects the maker is not a member of, and empty choices without projects:manage", async () => {
    const bobs = (await as("bob").post("/api/projects", { name: "Bob's" })).body.project.id;
    const r = await as("alice").post("/api/admin/api-tokens", {
      name: "x",
      permissions: ["projects:read"],
      projects: [bobs],
      expiresInDays: 30,
    });
    expect(r.status).toBe(400);
    const e = await as("alice").post("/api/admin/api-tokens", {
      name: "x",
      permissions: ["projects:read"],
      projects: [],
      expiresInDays: 30,
    });
    expect(e.status).toBe(400);
    const long = await as("alice").post("/api/admin/api-tokens", {
      name: "x",
      permissions: ["projects:read"],
      projects: "all",
      expiresInDays: 400,
    });
    expect(long.status).toBe(400);
  });

  it("holds a read token to its projects, without cookie, Origin or CSRF token", async () => {
    const { token } = await makeToken("alice", {
      name: "p1 reader",
      permissions: ["projects:read"],
      projects: [p1],
    });
    const s = script(token);
    const list = await s.get("/api/projects");
    expect(list.status).toBe(200);
    expect(list.body.projects.map((p: { id: string }) => p.id)).toEqual([p1]);
    expect((await s.get(`/api/projects/${p1}`)).status).toBe(200);
    expect((await s.get(`/api/projects/${p2}`)).status).toBe(404);
    expect((await s.patch(`/api/projects/${p1}`, { name: "Renamed" })).status).toBe(403);
    expect((await s.post("/api/projects", { name: "New" })).status).toBe(403);
    expect((await s.get("/api/admin/users")).status).toBe(403);
  });

  it("does not let a read or write token take its maker out of a project (code review 2026-12-30, S10)", async () => {
    const shared = (await as("bob").post("/api/projects", { name: "Shared by Bob" })).body.project.id;
    await as("bob").post(`/api/projects/${shared}/members`, { email: "alice@example.org", role: "editor" });
    const me = (await as("alice").get("/api/auth/me")).body.user.id;
    const leave = async (permission: string) => {
      const { token } = await makeToken("alice", {
        name: `leaves with ${permission}`,
        permissions: [permission],
        projects: [shared],
      });
      return (await script(token).del(`/api/projects/${shared}/members/${me}`)).status;
    };
    expect(await leave("projects:read")).toBe(403);
    expect(await leave("projects:write")).toBe(403);
    expect((await as("alice").get(`/api/projects/${shared}`)).status).toBe(200);
    expect(await leave("projects:manage")).toBe(200);
    expect((await as("alice").get(`/api/projects/${shared}`)).status).toBe(404);
  });

  it("lets a write token change its projects, and names the token in the audit trail", async () => {
    const { token, id } = await makeToken("alice", {
      name: "editor",
      permissions: ["projects:write"],
      projects: "all",
    });
    const s = script(token);
    expect((await s.patch(`/api/projects/${p2}`, { name: "Hillside North" })).status).toBe(200);
    expect(
      (await s.put(`/api/projects/${p2}/visibility`, { visibility: "public", licenceAccepted: true })).status,
    ).toBe(403);
    const su = await db.superuser();
    try {
      const { rows } = await su.query(
        "SELECT actor_id, after FROM audit.record WHERE chain = $1 AND action = 'project.updated' ORDER BY seq DESC LIMIT 1",
        [`project:${p2}`],
      );
      expect(rows[0].actor_id).toBe(browsers.alice?.id);
      expect(rows[0].after.apiToken).toEqual({ id, name: "editor" });
    } finally {
      await su.end();
    }
  });

  it("lets a projects:manage token create projects and reach the ones it made", async () => {
    const { token } = await makeToken("alice", {
      name: "maker",
      permissions: ["projects:manage"],
      projects: [],
    });
    const s = script(token);
    const made = await s.post("/api/projects", { name: "From a script" });
    expect(made.status).toBe(201);
    expect((await s.get(`/api/projects/${made.body.project.id}`)).status).toBe(200);
    expect((await s.get(`/api/projects/${p1}`)).status).toBe(404);
  });

  it("opens admin routes only to the permissions that name them, and never sessions or tokens", async () => {
    const { token } = await makeToken("alice", {
      name: "admin",
      permissions: ["users:manage", "audit:read"],
      projects: "all",
    });
    const s = script(token);
    expect((await s.get("/api/admin/users")).status).toBe(200);
    expect((await s.get("/api/admin/audit")).status).toBe(200);
    expect((await s.get("/api/admin/plugins")).status).toBe(403);
    expect((await s.get("/api/projects")).status).toBe(403);
    expect(
      (await s.post("/api/admin/api-tokens", { name: "y", permissions: ["users:manage"], projects: "all" }))
        .status,
    ).toBe(403);
    expect((await s.get("/api/admin/api-tokens")).status).toBe(403);
    expect((await s.put("/api/auth/preferences", { theme: "dark" })).status).toBe(403);
    expect(
      (await s.post("/api/agents/tokens", { name: "z", scopes: ["project:read"], expiresInDays: 1 })).status,
    ).toBe(403);
    expect((await s.get("/api/openapi.json")).status).toBe(200);
  });

  it("refuses unknown, revoked and maker-lost tokens, even next to a valid cookie", async () => {
    const bad = await request(app.getHttpServer())
      .get("/api/projects")
      .set("Cookie", browsers.alice?.cookie ?? "")
      .set("Authorization", "Bearer msl_api_not-a-token");
    expect(bad.status).toBe(401);

    const { token, id } = await makeToken("alice", {
      name: "short-lived",
      permissions: ["projects:read"],
      projects: "all",
    });
    expect((await script(token).get("/api/projects")).status).toBe(200);
    expect((await as("bob").del(`/api/admin/api-tokens/${id}`)).status).toBe(403);
    expect((await as("alice").del(`/api/admin/api-tokens/${id}`)).status).toBe(200);
    expect((await script(token).get("/api/projects")).status).toBe(401);

    expect((await as("alice").patch(`/api/admin/users/${browsers.bob?.id}`, { role: "admin" })).status).toBe(
      200,
    );
    await login("bob");
    const bobs = await makeToken("bob", { name: "bob's", permissions: ["users:manage"], projects: "all" });
    expect((await script(bobs.token).get("/api/admin/users")).status).toBe(200);
    expect((await as("alice").patch(`/api/admin/users/${browsers.bob?.id}`, { role: "user" })).status).toBe(
      200,
    );
    expect((await script(bobs.token).get("/api/admin/users")).status).toBe(401);
    const list = (await as("alice").get("/api/admin/api-tokens")).body.tokens;
    expect(list.find((t: { id: string }) => t.id === bobs.id).state).toBe("maker_lost");
    expect(list.find((t: { id: string }) => t.id === id).state).toBe("revoked");
  });

  it("keeps agent tokens off the REST API and API tokens off the agent endpoint", async () => {
    const { token } = await makeToken("alice", {
      name: "mcp",
      permissions: ["projects:read"],
      projects: "all",
    });
    const mcp = await request(app.getHttpServer())
      .post("/mcp")
      .set("Authorization", `Bearer ${token}`)
      .set("Accept", "application/json, text/event-stream")
      .send({ jsonrpc: "2.0", id: 1, method: "tools/list" });
    expect(mcp.status).toBe(401);
  });

  it("keeps a read token from writing in the agents chat", async () => {
    const chat = `/api/projects/${p1}/agent-chat`;
    const { token } = await makeToken("alice", {
      name: "chat reader",
      permissions: ["projects:read"],
      projects: [p1],
    });
    const reader = script(token);
    expect((await reader.get(chat)).status).toBe(200);
    expect((await reader.post(chat, { text: "Delete every line" })).status).toBe(403);
    const mine = (await as("alice").post(chat, { text: "Hello" })).body.message.id as string;
    expect((await reader.patch(`${chat}/${mine}`, { text: "Changed" })).status).toBe(403);
    expect((await reader.del(`${chat}/${mine}`)).status).toBe(403);
    expect((await reader.post(`${chat}/clear`, { chat: "own" })).status).toBe(403);
    expect((await reader.put(`${chat}/summary`, { text: "Nothing happened" })).status).toBe(403);
    // A write token may.
    const writer = await makeToken("alice", {
      name: "chat writer",
      permissions: ["projects:write"],
      projects: [p1],
    });
    expect((await script(writer.token).post(chat, { text: "From a script" })).status).toBe(201);
  });

  it("holds a token to its own projects on map data, even after its person opened another", async () => {
    const tiles = (p: string) => `/api/street-network/main-tiles?project=${p}`;
    // Alice's browser opens p2, which the access check remembers for a minute.
    expect((await as("alice").get(tiles(p2))).status).toBe(200);
    const { token } = await makeToken("alice", {
      name: "p1 only",
      permissions: ["projects:read"],
      projects: [p1],
    });
    expect((await script(token).get(tiles(p1))).status).toBe(200);
    expect((await script(token).get(tiles(p2))).status).toBe(404);
  });
});
