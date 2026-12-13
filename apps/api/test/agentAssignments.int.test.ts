import type { NestExpressApplication } from "@nestjs/platform-express";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AppConfig } from "../src/config/env";
import { createApp, testConfig } from "./support/app";
import { startDatabase, type TestDatabase } from "./support/database";
import { cookieValue, signIn, startIdp, type TestIdp } from "./support/idp";

/**
 * Integration: agents an Admin sets up for a person or a group (ADR-0035, migration 0037). The Admin never gets a
 * token; each person accepts the agent, picks projects they are a member of and gets the token themselves.
 */
describe("agents Admins set up for people", () => {
  let db: TestDatabase;
  let idp: TestIdp;
  let app: NestExpressApplication;
  let config: AppConfig;
  const browsers: Record<string, { cookie: string; csrf: string; id: string }> = {};

  async function login(sub: string, extra: Record<string, unknown> = {}) {
    const res = await signIn(app, idp, sub, extra);
    const token = cookieValue(res, "msl_session");
    if (!token) return;
    const cookie = `msl_session=${token}`;
    const me = (await request(app.getHttpServer()).get("/api/auth/me").set("Cookie", cookie)).body;
    browsers[sub] = { cookie, csrf: me.csrfToken, id: me.user.id };
  }
  const as = (sub: string) => {
    const b = browsers[sub]!;
    const server = app.getHttpServer();
    const write = (r: request.Test) =>
      r.set("Cookie", b.cookie).set("Origin", config.publicUrl.origin).set("X-CSRF-Token", b.csrf);
    return {
      get: (p: string) => request(server).get(p).set("Cookie", b.cookie),
      post: (p: string, body: object = {}) => write(request(server).post(p)).send(body),
      patch: (p: string, body: object) => write(request(server).patch(p)).send(body),
      del: (p: string) => write(request(server).delete(p)),
    };
  };
  /** Purpose: sign a person in as an active user with the given role and sign-in provider groups. */
  async function person(sub: string, role: string, groups: string[]) {
    await login(sub, { groups });
    const sql = await db.superuser();
    await sql.query(
      "UPDATE iam.user SET status = 'active', instance_role = $2, role_override = true WHERE email = $1",
      [`${sub}@example.org`, role],
    );
    await sql.query(
      "UPDATE iam.identity SET groups = $2::jsonb WHERE user_id = (SELECT id FROM iam.user WHERE email = $1)",
      [`${sub}@example.org`, JSON.stringify(groups)],
    );
    await sql.end();
    await login(sub, { groups });
  }
  const mcpList = (token: string) =>
    request(app.getHttpServer())
      .post("/mcp")
      .set("Authorization", `Bearer ${token}`)
      .set("Accept", "application/json, text/event-stream")
      .set("Content-Type", "application/json")
      .send({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} });

  let home = "";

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
    home = (await as("alice").post("/api/projects", { name: "Alice's own", modes: ["bus"] })).body.project
      .id as string;
    await person("bob", "user", ["planners"]);
    await person("carol", "user", []);
    await person("victor", "viewer", ["planners"]);
  }, 180_000);

  afterAll(async () => {
    await app?.close();
    await idp?.server.stop();
    await db?.container.stop();
  });

  const agent = { name: "Planning helper", scopes: ["project:read"], expiresInDays: 30 };

  it("lets a person rename their own agent tokens, and only theirs", async () => {
    const made = await as("bob").post("/api/agents/tokens", {
      name: "CI script",
      scopes: ["project:read"],
      expiresInDays: 1,
      projectIds: null,
    });
    expect(made.status).toBe(201);
    const id = made.body.id as string;
    expect((await as("bob").patch(`/api/agents/connections/${id}`, { name: "  " })).status).toBe(400);
    expect((await as("carol").patch(`/api/agents/connections/${id}`, { name: "Mine now" })).status).toBe(404);
    const renamed = await as("bob").patch(`/api/agents/connections/${id}`, { name: " Nightly export " });
    expect(renamed.status).toBe(200);
    expect(renamed.body.name).toBe("Nightly export");
    const mine = (await as("bob").get("/api/agents/connections")).body.connections as {
      id: string;
      name: string;
    }[];
    expect(mine.find((c) => c.id === id)?.name).toBe("Nightly export");
    const audit = (await as("alice").get("/api/admin/audit?limit=50")).body.records as { action: string }[];
    expect(audit.some((r) => r.action === "agent.renamed")).toBe(true);
    await as("bob").del(`/api/agents/connections/${id}`);
  });

  it("lets only Admins disconnect anyone's agent", async () => {
    const made = await as("carol").post("/api/agents/tokens", {
      name: "Carol's agent",
      scopes: ["project:read"],
      expiresInDays: 1,
      projectIds: null,
    });
    const id = made.body.id as string;
    expect((await as("bob").del(`/api/agents/admin/connections/${id}`)).status).toBe(403);
    expect((await as("alice").del(`/api/agents/admin/connections/${id}`)).status).toBe(200);
    expect((await as("alice").del(`/api/agents/admin/connections/${id}`)).status).toBe(404);
    expect((await mcpList(made.body.token as string)).status).toBe(401);
    const all = (await as("alice").get("/api/agents/admin/connections")).body.connections as { id: string }[];
    expect(all.some((c) => c.id === id)).toBe(false);
    const mine = (await as("carol").get("/api/agents/connections")).body.connections as { id: string }[];
    expect(mine.some((c) => c.id === id)).toBe(false);
  });

  it("lets only Admins set up agents, for a person who may use agents or a group", async () => {
    expect(
      (
        await as("bob").post("/api/agents/admin/assignments", {
          ...agent,
          userId: browsers.bob!.id,
          group: null,
        })
      ).status,
    ).toBe(403);
    expect((await as("bob").get("/api/agents/admin/connections")).status).toBe(403);
    expect(
      (
        await as("alice").post("/api/agents/admin/assignments", {
          ...agent,
          userId: browsers.victor!.id,
          group: null,
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await as("alice").post("/api/agents/admin/assignments", {
          ...agent,
          userId: browsers.bob!.id,
          group: "x",
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await as("alice").post("/api/agents/admin/assignments", {
          ...agent,
          userId: browsers.bob!.id,
          group: null,
        })
      ).status,
    ).toBe(201);
    expect(
      (
        await as("alice").post("/api/agents/admin/assignments", {
          ...agent,
          name: "Group helper",
          userId: null,
          group: "planners",
        })
      ).status,
    ).toBe(201);
    expect((await as("alice").get("/api/agents/admin/groups")).body.groups).toContain("planners");
  });

  it("offers the agent to its person and the group's members only, with no token until they accept", async () => {
    const bob = (await as("bob").get("/api/agents/offers")).body.offers as {
      id: string;
      name: string;
      group: string | null;
    }[];
    expect(bob.map((o) => o.name).sort()).toEqual(["Group helper", "Planning helper"]);
    expect((await as("carol").get("/api/agents/offers")).body.offers).toEqual([]);
    // Viewers may not use agents at all.
    expect((await as("victor").get("/api/agents/offers")).status).toBe(403);
    expect((await as("bob").get("/api/agents/connections")).body.connections).toEqual([]);
    // Nothing the Admin sees is a token.
    const list = await as("alice").get("/api/agents/admin/assignments");
    expect(JSON.stringify(list.body)).not.toContain("msl_");
  });

  it("keeps the agent within its person's projects, and makes one token per person", async () => {
    const offer = (
      (await as("bob").get("/api/agents/offers")).body.offers as { id: string; name: string }[]
    ).find((o) => o.name === "Planning helper")!;
    // Alice's project is not Bob's: the agent cannot be pointed at it.
    const foreign = await as("bob").post(`/api/agents/offers/${offer.id}/accept`, { projectIds: [home] });
    expect(foreign.status).toBe(400);
    const mine = (await as("bob").post("/api/projects", { name: "Bob's", modes: ["bus"] })).body.project
      .id as string;
    const ok = await as("bob").post(`/api/agents/offers/${offer.id}/accept`, { projectIds: [mine] });
    expect(ok.status).toBe(201);
    expect(ok.body.token).toMatch(/^msl_pat_/);
    expect((await mcpList(ok.body.token)).status).toBe(200);
    expect(
      (await as("bob").post(`/api/agents/offers/${offer.id}/accept`, { projectIds: [mine] })).status,
    ).toBe(404);
    // Carol cannot answer an offer that is not hers.
    expect((await as("carol").post(`/api/agents/offers/${offer.id}/decline`)).status).toBe(404);
    const conns = (await as("bob").get("/api/agents/connections")).body.connections;
    expect(conns).toHaveLength(1);
    expect(conns[0]).toMatchObject({ name: "Planning helper", projects: [{ id: mine, name: "Bob's" }] });
  });

  it("lets a person decline, and reaches people who join the group later", async () => {
    const group = ((await as("bob").get("/api/agents/offers")).body.offers as { id: string }[])[0]!;
    expect((await as("bob").post(`/api/agents/offers/${group.id}/decline`)).status).toBe(200);
    expect((await as("bob").get("/api/agents/offers")).body.offers).toEqual([]);
    await person("carol", "user", ["planners"]);
    expect(
      ((await as("carol").get("/api/agents/offers")).body.offers as { id: string }[]).map((o) => o.id),
    ).toEqual([group.id]);
  });

  it("shows Admins every connected agent, its person and who set it up, without project names", async () => {
    await as("alice").post("/api/agents/tokens", {
      name: "Alice's own",
      scopes: ["project:read"],
      expiresInDays: 1,
      projectIds: [home],
    });
    const all = (await as("alice").get("/api/agents/admin/connections")).body.connections as {
      name: string;
      user: { email: string };
      projectCount: number | null;
      assignedBy: { email: string; group: string | null } | null;
    }[];
    expect(all.map((c) => c.name).sort()).toEqual(["Alice's own", "Planning helper"]);
    const bob = all.find((c) => c.name === "Planning helper")!;
    expect(bob).toMatchObject({
      user: { email: "bob@example.org" },
      projectCount: 1,
      assignedBy: { email: "alice@example.org", group: null },
    });
    expect(JSON.stringify(all)).not.toContain("Bob's");
    expect(all.find((c) => c.name === "Alice's own")!.assignedBy).toBeNull();
    const assignments = (await as("alice").get("/api/agents/admin/assignments")).body.assignments as {
      name: string;
      accepted: number;
      declined: number;
    }[];
    expect(assignments.find((a) => a.name === "Planning helper")).toMatchObject({ accepted: 1, declined: 0 });
    expect(assignments.find((a) => a.name === "Group helper")).toMatchObject({ accepted: 0, declined: 1 });
    const sql = await db.superuser();
    const { rows } = await sql.query<{ action: string }>(
      "SELECT action FROM audit.record WHERE action LIKE 'agent.assignment_%' ORDER BY seq",
    );
    await sql.end();
    expect(rows.map((r) => r.action)).toEqual([
      "agent.assignment_created",
      "agent.assignment_created",
      "agent.assignment_accepted",
      "agent.assignment_declined",
    ]);
  });
});
