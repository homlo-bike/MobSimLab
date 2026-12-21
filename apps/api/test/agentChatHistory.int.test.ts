import type { NestExpressApplication } from "@nestjs/platform-express";
import type { Client } from "pg";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CHAT_PER_MINUTE, deleteExpiredChat } from "../src/agents/chat.service";
import type { AppConfig } from "../src/config/env";
import { DATABASE, type Database } from "../src/db/database";
import { createApp, testConfig } from "./support/app";
import { startDatabase, type TestDatabase } from "./support/database";
import { cookieValue, signIn, startIdp, type TestIdp } from "./support/idp";

/**
 * Integration: how long a project keeps its agents chat, and deleting a chat history (migration 0048): Owners
 * choose the time limit; a person deletes their own history; Owners delete the All tab open to everyone. Nobody
 * deletes another person's private tabs.
 */
describe("agents chat history", () => {
  let db: TestDatabase;
  let su: Client;
  let idp: TestIdp;
  let app: NestExpressApplication;
  let config: AppConfig;
  const browsers: Record<string, { cookie: string; csrf: string; id: string }> = {};
  let project = "";
  const conn: Record<string, string> = {};

  async function login(sub: string): Promise<void> {
    const res = await signIn(app, idp, sub);
    const token = cookieValue(res, "msl_session");
    if (!token) throw new Error(`${sub} could not sign in`);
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
      get: (path: string) => request(server).get(path).set("Cookie", b.cookie),
      post: (path: string, body: object = {}) => write(request(server).post(path)).send(body),
      put: (path: string, body: object) => write(request(server).put(path)).send(body),
      patch: (path: string, body: object) => write(request(server).patch(path)).send(body),
    };
  };
  const chat = (rest = "") => `/api/projects/${project}/agent-chat${rest}`;

  /** Purpose: a chat message written straight to the database, `daysAgo` old. Output: its id. */
  async function message(who: string, body: string, priv = false, daysAgo = 0): Promise<string> {
    // `shared` as the API sets it: written in the All tab while the project has it open to everyone.
    const { rows } = await su.query<{ id: string }>(
      `INSERT INTO agent.chat_message (project_id, user_id, channel_id, author, body, created_at, shared)
       VALUES ($1, $2, $3, 'person', $4, now() - make_interval(days => $5),
         $3::uuid IS NULL AND (SELECT agent_chat_shared FROM project.project WHERE id = $1)) RETURNING id`,
      [project, browsers[who]!.id, priv ? conn[who] : null, body, daysAgo],
    );
    return String(rows[0]!.id);
  }
  /** Purpose: the bodies of the project's messages still stored, in order. */
  async function stored(): Promise<string[]> {
    const { rows } = await su.query<{ body: string }>(
      "SELECT body FROM agent.chat_message WHERE project_id = $1 ORDER BY id",
      [project],
    );
    return rows.map((r) => r.body);
  }
  async function summaries(): Promise<string[]> {
    const { rows } = await su.query<{ scope: string }>(
      "SELECT scope FROM agent.chat_summary WHERE project_id = $1 ORDER BY scope",
      [project],
    );
    return rows.map((r) => r.scope);
  }
  async function summary(scope: string): Promise<void> {
    await su.query(
      "INSERT INTO agent.chat_summary (project_id, scope, body, through_id) VALUES ($1, $2, 'so far', 1)",
      [project, scope],
    );
  }

  beforeAll(async () => {
    db = await startDatabase();
    su = await db.superuser();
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
    project = (await as("alice").post("/api/projects", { name: "Riverside" })).body.project.id;
    expect(
      (
        await as("alice").post(`/api/projects/${project}/members`, {
          email: "bob@example.org",
          role: "editor",
        })
      ).status,
    ).toBe(201);
    for (const who of ["alice", "bob"]) {
      const { rows } = await su.query<{ id: string }>(
        "INSERT INTO agent.connection (user_id, kind, name, scopes) VALUES ($1, 'pat', $2, '{}') RETURNING id",
        [browsers[who]!.id, `${who}'s agent`],
      );
      conn[who] = rows[0]!.id;
      await su.query("INSERT INTO agent.session_project (connection_id, project_id) VALUES ($1, $2)", [
        conn[who],
        project,
      ]);
    }
  }, 180_000);

  afterAll(async () => {
    await su?.end();
    await app?.close();
    await idp?.server.stop();
    await db?.container.stop();
  });

  it("keeps messages for good until an Owner sets a time limit, then deletes the older ones in every tab", async () => {
    await message("alice", "alice old", false, 100);
    await message("bob", "bob old private", true, 40);
    await message("alice", "alice new");
    await message("bob", "bob new private", true);
    expect((await as("alice").get(chat())).body).toMatchObject({ keepDays: null, canClearOwn: true });
    // Only Owners choose it; only the offered limits.
    expect((await as("bob").put(chat("/keep"), { days: 30 })).status).toBe(403);
    expect((await as("alice").put(chat("/keep"), { days: 7 })).status).toBe(400);
    await deleteExpiredChat(app.get<Database>(DATABASE));
    expect(await stored()).toHaveLength(4);

    expect((await as("alice").put(chat("/keep"), { days: 90 })).body).toEqual({ keepDays: 90 });
    expect(await stored()).toEqual(["bob old private", "alice new", "bob new private"]);
    expect((await as("alice").put(chat("/keep"), { days: 30 })).status).toBe(200);
    expect(await stored()).toEqual(["alice new", "bob new private"]);
    expect((await as("bob").get(chat())).body.keepDays).toBe(30);
    // The hourly upkeep deletes what grew old since.
    await message("alice", "aged since", false, 31);
    expect(await deleteExpiredChat(app.get<Database>(DATABASE))).toBe(1);
    const { rows } = await su.query(
      "SELECT before, after FROM audit.record WHERE action = 'project.agent_chat_keep_changed' ORDER BY id",
    );
    expect(rows.map((r) => [r.before, r.after])).toEqual([
      [{ days: null }, { days: 90 }],
      [{ days: 90 }, { days: 30 }],
    ]);
    expect((await as("alice").put(chat("/keep"), { days: null })).status).toBe(200);
  });

  it("lets a person delete their own chat history, never anyone else's", async () => {
    await message("bob", "bob all");
    await summary(browsers.bob!.id);
    await summary(`agent:${conn.bob}`);
    await summary(browsers.alice!.id);
    const before = (await as("bob").get(chat())).body.clearedAt;
    // Not open to everyone: no project-wide history to delete.
    expect((await as("alice").post(chat("/clear"), { chat: "shared" })).status).toBe(403);
    const res = await as("bob").post(chat("/clear"), { chat: "own" });
    expect(res.status).toBe(201);
    expect(res.body).toEqual({ deleted: 2 });
    expect(await stored()).toEqual(["alice new"]);
    expect(await summaries()).toEqual([browsers.alice!.id]);
    const after = (await as("bob").get(chat())).body.clearedAt;
    expect(after).not.toBe(before);
    expect(after).toBeTruthy();
  });

  it("while the All tab is open to everyone: own history is the person's alone; Owners delete the shared messages", async () => {
    expect((await as("alice").put(chat("/shared"), { shared: true })).status).toBe(200);
    await message("alice", "alice private", true);
    await message("bob", "bob shared");
    await message("bob", "bob private", true);
    await summary("project");
    expect((await as("bob").get(chat())).body).toMatchObject({ canClearShared: false, canClearOwn: true });
    expect((await as("alice").get(chat())).body).toMatchObject({ canClearShared: true });
    expect((await as("bob").post(chat("/clear"), { chat: "shared" })).status).toBe(403);

    // Alice's own history: her private tab, and what she wrote in the All tab while it was hers alone.
    expect((await as("alice").post(chat("/clear"), { chat: "own" })).body).toEqual({ deleted: 2 });
    expect(await stored()).toEqual(["bob shared", "bob private"]);

    expect((await as("alice").post(chat("/clear"), { chat: "shared" })).body).toEqual({ deleted: 1 });
    // Bob's private tab stays: nobody else reads or deletes it.
    expect(await stored()).toEqual(["bob private"]);
    expect(await summaries()).not.toContain("project");
    const { rows } = await su.query(
      "SELECT after FROM audit.record WHERE action = 'project.agent_chat_cleared' ORDER BY id",
    );
    expect(rows.map((r) => r.after)).toEqual([
      { chat: "own", messages: 2 },
      { chat: "own", messages: 2 },
      { chat: "shared", messages: 1 },
    ]);
    expect((await as("bob").get(chat())).body.messages.map((m: { body: string }) => m.body)).toEqual([
      "bob private",
    ]);
  });

  it("counts edits of one message and summary writes towards the limit of writes a minute", async () => {
    const id = await message("bob", "draft");
    const bob = as("bob");
    // A row written straight to the database is not counted; each edit is, even of the same message.
    for (let i = 0; i < CHAT_PER_MINUTE; i++)
      expect((await bob.patch(chat(`/${id}`), { text: `draft ${i}` })).status).toBe(200);
    expect((await bob.patch(chat(`/${id}`), { text: "one too many" })).status).toBe(429);
    expect((await bob.put(chat("/summary"), { text: "so far" })).status).toBe(429);
    // Alice writes on her own count.
    expect((await as("alice").put(chat("/summary"), { text: "so far" })).status).toBe(200);
  });

  it("opening the All tab shows only what was written while it was open (code review 2026-12-21, H8)", async () => {
    // Written by Alice: Bob's writes this minute were spent by the test above.
    const bodies = async (who: string) =>
      (await as(who).get(chat())).body.messages
        .filter((m: { channel: string | null }) => m.channel === null)
        .map((m: { body: string }) => m.body);
    expect((await as("alice").put(chat("/shared"), { shared: false })).status).toBe(200);
    expect((await as("alice").post(chat(), { text: "alice to her agents, privately" })).status).toBe(201);
    expect(await bodies("alice")).toEqual(["alice to her agents, privately"]);
    // Bob's message to his own agents (written straight to the database: his writes this minute are spent).
    await message("bob", "bob to his agents, privately");
    expect(await bodies("alice")).not.toContain("bob to his agents, privately");

    expect((await as("alice").put(chat("/shared"), { shared: true })).status).toBe(200);
    expect((await as("alice").post(chat(), { text: "alice to everyone" })).status).toBe(201);
    // Bob sees what was written while the tab was open (and his own); Alice still sees her earlier message.
    expect(await bodies("bob")).not.toContain("alice to her agents, privately");
    expect(await bodies("bob")).toContain("alice to everyone");
    expect(await bodies("bob")).toContain("bob to his agents, privately");
    // Not even an Owner reads what a member wrote while the tab was private.
    expect(await bodies("alice")).not.toContain("bob to his agents, privately");
    expect(await bodies("alice")).toEqual(
      expect.arrayContaining(["alice to her agents, privately", "alice to everyone"]),
    );
    // An Owner deleting the shared history leaves what was written while the tab was private.
    expect((await as("alice").post(chat("/clear"), { chat: "shared" })).status).toBe(201);
    expect(await stored()).toContain("alice to her agents, privately");
    expect(await stored()).not.toContain("alice to everyone");

    expect((await as("alice").put(chat("/shared"), { shared: false })).status).toBe(200);
    expect(await bodies("alice")).toEqual(["alice to her agents, privately"]);
  });
});
