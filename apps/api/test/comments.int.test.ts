import type { NestExpressApplication } from "@nestjs/platform-express";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CommentsService } from "../src/comments/comments.service";
import type { AppConfig } from "../src/config/env";
import { createApp, testConfig } from "./support/app";
import { startDatabase, type TestDatabase } from "./support/database";
import { cookieValue, signIn, startIdp, type TestIdp } from "./support/idp";

/** Integration: comments on project objects and the project roles that may write them. */
describe("comments", () => {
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

  let project = "";
  const url = (rest = "") => `/api/projects/${project}/comments${rest}`;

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
    for (const who of ["bob", "carol", "dave", "erin"]) await login(who);
    project = (await as("alice").post("/api/projects", { name: "Riverside" })).body.project.id;
    const roles = { bob: "editor", carol: "commenter", dave: "viewer" } as const;
    for (const [who, role] of Object.entries(roles))
      expect(
        (await as("alice").post(`/api/projects/${project}/members`, { email: `${who}@example.org`, role }))
          .status,
      ).toBe(201);
  }, 180_000);

  afterAll(async () => {
    await app?.close();
    await idp?.server.stop();
    await db?.container.stop();
  });

  let thread = "";

  it("lets a Commenter start a thread on an object and everyone with access read it", async () => {
    const res = await as("carol").post(url(), {
      objectType: "station",
      objectId: "7",
      body: "  Too close to 6?  ",
    });
    expect(res.status).toBe(201);
    expect(res.body.comment).toMatchObject({
      objectType: "station",
      objectId: "7",
      parentId: null,
      body: "Too close to 6?",
      author: { id: browsers.carol?.id },
      resolvedAt: null,
    });
    thread = res.body.comment.id;
    for (const who of ["alice", "bob", "carol", "dave"]) {
      const list = await as(who).get(url());
      expect(list.status).toBe(200);
      expect(list.body.comments.map((c: { id: string }) => c.id)).toEqual([thread]);
    }
  });

  it("keeps Viewers and outsiders from writing, and outsiders from reading", async () => {
    expect((await as("dave").post(url(), { objectType: "track", objectId: "1", body: "hi" })).status).toBe(
      403,
    );
    expect((await as("erin").get(url())).status).toBe(404);
    expect((await as("erin").post(url(), { objectType: "track", objectId: "1", body: "hi" })).status).toBe(
      404,
    );
  });

  it("checks the object type and the text", async () => {
    expect((await as("bob").post(url(), { objectType: "planet", objectId: "1", body: "hi" })).status).toBe(
      400,
    );
    expect((await as("bob").post(url(), { objectType: "depot", objectId: "d1", body: "   " })).status).toBe(
      400,
    );
    const long = "x".repeat(4001);
    expect((await as("bob").post(url(), { objectType: "depot", objectId: "d1", body: long })).status).toBe(
      400,
    );
  });

  it("puts replies on the thread's object and refuses replies to replies", async () => {
    const reply = await as("bob").post(url(), {
      objectType: "depot",
      objectId: "elsewhere",
      body: "Agreed, move it",
      parentId: thread,
    });
    expect(reply.status).toBe(201);
    expect(reply.body.comment).toMatchObject({ objectType: "station", objectId: "7", parentId: thread });
    const nested = await as("carol").post(url(), {
      objectType: "station",
      objectId: "7",
      body: "nested",
      parentId: reply.body.comment.id,
    });
    expect(nested.status).toBe(400);
  });

  it("lets only the author edit a comment", async () => {
    expect((await as("bob").patch(url(`/${thread}`), { body: "changed" })).status).toBe(403);
    const res = await as("carol").patch(url(`/${thread}`), { body: "Too close to station 6?" });
    expect(res.status).toBe(200);
    expect(res.body.comment.body).toBe("Too close to station 6?");
    expect(res.body.comment.editedAt).not.toBeNull();
  });

  it("resolves and reopens whole threads only", async () => {
    const resolved = await as("bob").put(url(`/${thread}/resolved`), { resolved: true });
    expect(resolved.status).toBe(200);
    expect(resolved.body.comment.resolvedBy).toMatchObject({ id: browsers.bob?.id });
    const reply = (await as("alice").get(url())).body.comments.find(
      (c: { parentId: string | null }) => c.parentId,
    );
    expect((await as("bob").put(url(`/${reply.id}/resolved`), { resolved: true })).status).toBe(400);
    expect((await as("dave").put(url(`/${thread}/resolved`), { resolved: false })).status).toBe(403);
    const reopened = await as("carol").put(url(`/${thread}/resolved`), { resolved: false });
    expect(reopened.body.comment.resolvedAt).toBeNull();
  });

  it("lets authors delete their own comments and Owners and Editors delete any, with the replies", async () => {
    const other = await as("bob").post(url(), {
      objectType: "track",
      objectId: "3",
      body: "Check the radius",
    });
    expect((await as("carol").del(url(`/${other.body.comment.id}`))).status).toBe(403);
    expect((await as("bob").del(url(`/${other.body.comment.id}`))).status).toBe(200);
    // An Editor deletes someone else's comment.
    const carols = await as("carol").post(url(), { objectType: "track", objectId: "3", body: "Too steep" });
    expect((await as("bob").del(url(`/${carols.body.comment.id}`))).status).toBe(200);
    expect((await as("alice").del(url(`/${thread}`))).status).toBe(200);
    expect((await as("alice").get(url())).body.comments).toEqual([]);
  });

  it("audits comment changes without their text", async () => {
    const su = await db.superuser();
    try {
      const rows = await su.query(
        "SELECT action, after FROM audit.record WHERE chain = $1 AND action LIKE 'comment.%' ORDER BY seq",
        [`project:${project}`],
      );
      expect(rows.rows.map((r) => r.action)).toEqual([
        "comment.added",
        "comment.added",
        "comment.edited",
        "comment.resolved",
        "comment.reopened",
        "comment.added",
        "comment.deleted",
        "comment.added",
        "comment.deleted",
        "comment.deleted",
      ]);
      expect(JSON.stringify(rows.rows)).not.toContain("Too close");
    } finally {
      await su.end();
    }
  });

  it("lists new comments and replies by others in the bell until they are read", async () => {
    const first = (
      await as("bob").post(url(), { objectType: "station", objectId: "7", body: "Platform too short" })
    ).body.comment;
    const mine = await as("alice").get("/api/comments/new");
    expect(mine.status).toBe(200);
    const notice = mine.body.comments.find((c: { id: string }) => c.id === first.id);
    expect(notice).toMatchObject({ projectId: project, projectName: "Riverside", objectType: "station" });
    expect(mine.body.total).toBeGreaterThanOrEqual(1);
    // Not one's own comments, and nothing for people who are not members.
    const bobs = (await as("bob").get("/api/comments/new")).body.comments;
    expect(bobs.some((c: { id: string }) => c.id === first.id)).toBe(false);
    expect((await as("erin").get("/api/comments/new")).body).toEqual({ total: 0, mentions: 0, comments: [] });

    expect((await as("alice").post("/api/comments/read", { ids: [first.id] })).status).toBe(201);
    const after = (await as("alice").get("/api/comments/new")).body.comments;
    expect(after.some((c: { id: string }) => c.id === first.id)).toBe(false);
    // The read mark is per person: the Commenter still sees the Editor's comment.
    const carols = (await as("carol").get("/api/comments/new")).body.comments;
    expect(carols.some((c: { id: string }) => c.id === first.id)).toBe(true);

    const reply = (
      await as("carol").post(url(), {
        objectType: "station",
        objectId: "7",
        body: "Agreed",
        parentId: first.id,
      })
    ).body.comment;
    const again = (await as("alice").get("/api/comments/new")).body.comments;
    expect(again.find((c: { id: string }) => c.id === reply.id)).toMatchObject({ parentId: first.id });

    expect((await as("alice").post("/api/comments/read", { all: true })).status).toBe(201);
    expect((await as("alice").get("/api/comments/new")).body).toEqual({
      total: 0,
      mentions: 0,
      comments: [],
    });
    expect((await as("alice").post("/api/comments/read", { ids: ["nope"] })).status).toBe(400);
  });

  it("stops a Commenter from writing once their role is lowered to Viewer", async () => {
    await as("alice").put(`/api/projects/${project}/members/${browsers.carol?.id}`, { role: "viewer" });
    expect((await as("carol").post(url(), { objectType: "signal", objectId: "2", body: "hi" })).status).toBe(
      403,
    );
  });

  it("gives threads a status: resolved, dismissed, archived or open again", async () => {
    const t = (await as("bob").post(url(), { objectType: "switch", objectId: "4", body: "Swap for a 1:9" }))
      .body.comment;
    expect(t.status).toBe("open");
    const dismissed = await as("bob").put(url(`/${t.id}/status`), { status: "dismissed" });
    expect(dismissed.status).toBe(200);
    expect(dismissed.body.comment).toMatchObject({
      status: "dismissed",
      resolvedBy: { id: browsers.bob?.id },
    });
    const archived = await as("alice").put(url(`/${t.id}/status`), { status: "archived" });
    expect(archived.body.comment.status).toBe("archived");
    expect((await as("bob").put(url(`/${t.id}/status`), { status: "gone" })).status).toBe(400);
    // The older route still resolves and reopens.
    const resolved = await as("bob").put(url(`/${t.id}/resolved`), { resolved: true });
    expect(resolved.body.comment.status).toBe("resolved");
    const reopened = await as("bob").put(url(`/${t.id}/status`), { status: "open" });
    expect(reopened.body.comment).toMatchObject({ status: "open", resolvedAt: null, resolvedBy: null });
    // A reply has no status of its own.
    const reply = (
      await as("alice").post(url(), { objectType: "switch", objectId: "4", body: "ok", parentId: t.id })
    ).body.comment;
    expect((await as("bob").put(url(`/${reply.id}/status`), { status: "archived" })).status).toBe(400);
  });

  it("@-mentions members, flags them for the person mentioned and refuses outsiders", async () => {
    const list = await as("bob").get(url());
    const names = list.body.participants.people.map((p: { id: string }) => p.id);
    expect(names).toEqual(expect.arrayContaining([browsers.alice?.id, browsers.bob?.id, browsers.dave?.id]));
    expect(names).not.toContain(browsers.erin?.id);
    const res = await as("bob").post(url(), {
      objectType: "station",
      objectId: "9",
      body: "@alice can you check this?",
      mentions: { people: [browsers.alice?.id], agents: [] },
    });
    expect(res.status).toBe(201);
    expect(res.body.comment).toMatchObject({
      mentions: { people: [browsers.alice?.id], agents: [] },
      toReader: false,
      agent: null,
    });
    const seen = (await as("alice").get(url())).body.comments.find(
      (c: { id: string }) => c.id === res.body.comment.id,
    );
    expect(seen.toReader).toBe(true);
    const notices = (await as("alice").get("/api/comments/new")).body;
    expect(notices.mentions).toBe(1);
    expect(notices.comments.find((c: { id: string }) => c.id === res.body.comment.id).toReader).toBe(true);
    expect(
      (
        await as("bob").post(url(), {
          objectType: "station",
          objectId: "9",
          body: "@erin",
          mentions: { people: [browsers.erin?.id], agents: [] },
        })
      ).status,
    ).toBe(400);
    // Editing can change who is mentioned.
    const edited = await as("bob").patch(url(`/${res.body.comment.id}`), {
      body: "@dave can you check this?",
      mentions: { people: [browsers.dave?.id], agents: [] },
    });
    expect(edited.body.comment.mentions.people).toEqual([browsers.dave?.id]);
  });

  it("lets Viewers comment while the Owner allows it", async () => {
    const write = () => as("dave").post(url(), { objectType: "depot", objectId: "d1", body: "Looks good" });
    expect((await as("dave").get(`/api/projects/${project}`)).body.project).toMatchObject({
      viewersComment: false,
      canComment: false,
    });
    expect((await write()).status).toBe(403);
    // Only the Owner changes it.
    expect((await as("bob").put(`/api/projects/${project}/viewers-comment`, { allowed: true })).status).toBe(
      403,
    );
    const on = await as("alice").put(`/api/projects/${project}/viewers-comment`, { allowed: true });
    expect(on.status).toBe(200);
    expect(on.body.project.viewersComment).toBe(true);
    expect((await as("dave").get(`/api/projects/${project}`)).body.project.canComment).toBe(true);
    const c = await write();
    expect(c.status).toBe(201);
    // A Viewer may delete only their own.
    const bobs = await as("bob").post(url(), { objectType: "depot", objectId: "d1", body: "Mine" });
    expect((await as("dave").del(url(`/${bobs.body.comment.id}`))).status).toBe(403);
    expect((await as("dave").del(url(`/${c.body.comment.id}`))).status).toBe(200);
    await as("alice").put(`/api/projects/${project}/viewers-comment`, { allowed: false });
    expect((await write()).status).toBe(403);
    const su = await db.superuser();
    try {
      const rows = await su.query(
        "SELECT action FROM audit.record WHERE chain = $1 AND action = 'project.viewers_comment_changed'",
        [`project:${project}`],
      );
      expect(rows.rows).toHaveLength(2);
    } finally {
      await su.end();
    }
  });

  it("puts map pins and street comments at their points, and checks street ids", async () => {
    const pin = await as("bob").post(url(), {
      objectType: "map-pin",
      objectId: "anything",
      body: "A crossing here?",
      at: [36.29, 33.51],
    });
    expect(pin.status).toBe(201);
    expect(pin.body.comment).toMatchObject({ objectType: "map-pin", at: [36.29, 33.51], label: null });
    // The server makes a pin's id.
    expect(pin.body.comment.objectId).not.toBe("anything");
    expect(pin.body.comment.objectId).toMatch(/^[0-9a-f-]{36}$/);
    const reply = await as("bob").post(url(), {
      objectType: "map-pin",
      objectId: "x",
      body: "Yes",
      parentId: pin.body.comment.id,
      at: [0, 0],
    });
    expect(reply.status).toBe(201);
    expect(reply.body.comment).toMatchObject({ objectId: pin.body.comment.objectId, at: null });

    // A pin or street needs its point; a street its OSM way id; a point must be on the globe.
    expect((await as("bob").post(url(), { objectType: "map-pin", objectId: "p", body: "hi" })).status).toBe(
      400,
    );
    const junction = await as("bob").post(url(), {
      objectType: "junction",
      objectId: "101,205",
      body: "Needs traffic lights",
      at: [36.32, 33.52],
      label: "Baghdad St / Revolution St",
    });
    expect(junction.status).toBe(201);
    expect(junction.body.comment).toMatchObject({ objectId: "101,205", label: "Baghdad St / Revolution St" });
    for (const objectId of ["1,", ",1", "1;2", "a,b"])
      expect(
        (await as("bob").post(url(), { objectType: "junction", objectId, body: "hi", at: [1, 1] })).status,
      ).toBe(400);
    for (const objectId of ["abc", "0", "12:3", "-5"])
      expect(
        (await as("bob").post(url(), { objectType: "street", objectId, body: "hi", at: [1, 1] })).status,
      ).toBe(400);
    expect(
      (await as("bob").post(url(), { objectType: "map-pin", objectId: "p", body: "hi", at: [200, 1] }))
        .status,
    ).toBe(400);
    // Viewers read them.
    const list = (await as("dave").get(url())).body.comments as {
      id: string;
      objectType: string;
      at: unknown;
    }[];
    expect(list.find((c) => c.id === pin.body.comment.id)?.at).toEqual([36.29, 33.51]);
    // Other comments have no point.
    expect(list.find((c) => c.objectType === "depot")).toMatchObject({ at: null, label: null });
  });

  it("answers a draft sent again with the comment already saved instead of saving it twice", async () => {
    const before = (await as("bob").get(url())).body.comments.length as number;
    const key = "6f9a8b1e-2c3d-4e5f-8a9b-0c1d2e3f4a5b";
    const pin = {
      objectType: "map-pin",
      objectId: "new",
      body: "Bridge needed here",
      at: [36.4, 33.6],
      requestKey: key,
    };
    // The phone gave up waiting and sends the same draft again, twice at once: one pin comes back each time.
    const [first, again] = await Promise.all([as("bob").post(url(), pin), as("bob").post(url(), pin)]);
    expect([first.status, again.status]).toEqual([201, 201]);
    expect(again.body.comment.id).toBe(first.body.comment.id);
    expect((await as("bob").post(url(), pin)).body.comment.id).toBe(first.body.comment.id);
    // A reply sent twice from its draft is one reply.
    const reply = {
      objectType: "map-pin",
      objectId: "x",
      body: "Agreed",
      parentId: first.body.comment.id,
      requestKey: "7a0b9c2f-3d4e-4f60-9b0c-1d2e3f4a5b6c",
    };
    const r1 = await as("bob").post(url(), reply);
    expect((await as("bob").post(url(), reply)).body.comment.id).toBe(r1.body.comment.id);
    // The same words from another draft, or without a key, are a new comment; so is another person's draft.
    const others = [
      await as("bob").post(url(), { ...reply, requestKey: "8b1c0d3a-4e5f-4071-8c1d-2e3f4a5b6c7d" }),
      await as("bob").post(url(), { ...reply, requestKey: undefined }),
      await as("alice").post(url(), pin),
    ];
    for (const o of others) expect(o.status).toBe(201);
    const ids = new Set([first.body.comment.id, r1.body.comment.id, ...others.map((o) => o.body.comment.id)]);
    expect(ids.size).toBe(5);
    expect((await as("bob").get(url())).body.comments.length).toBe(before + 5);
    expect((await as("bob").post(url(), { ...pin, requestKey: "not-a-key" })).status).toBe(400);
  });

  it("lets an agent delete only the comments it wrote itself", async () => {
    const comments = app.get(CommentsService);
    const su = await db.superuser();
    const conn = async (name: string) =>
      (
        await su.query<{ id: string }>(
          "INSERT INTO agent.connection (user_id, kind, name, scopes) VALUES ($1, 'pat', $2, '{}') RETURNING id",
          [browsers.alice!.id, name],
        )
      ).rows[0]!.id;
    const [mine, other] = [await conn("Claude"), await conn("Other")];
    await su.end();
    const person = { userId: browsers.alice!.id, role: "owner" as const, ipHash: null, requestId: null };
    const agent = (connectionId: string) => ({
      ...person,
      agent: { connectionId, client: "Claude", tool: "test" },
    });
    const by = async (actor: typeof person, body: string) =>
      (await comments.add(actor, project, { objectType: "track", objectId: "9", body })).id;
    const own = await by(person, "Alice wrote this by hand");
    const bobs = (await as("bob").post(url(), { objectType: "track", objectId: "9", body: "Bob's" })).body
      .comment.id as string;
    const its = await by(agent(mine), "The agent wrote this");
    const others = await by(agent(other), "Another session wrote this");
    // Alice is the Owner, but her agent may not delete her own comments, others', or another session's.
    for (const id of [own, bobs, others])
      await expect(comments.remove(agent(mine), project, id)).rejects.toThrow(/your own comments/);
    // Nor a thread of its own that others replied to: their replies would go with it.
    const replied = await by(agent(mine), "Shall I move station 9?");
    await comments.add(person, project, {
      objectType: "track",
      objectId: "9",
      body: "No",
      parentId: replied,
    });
    await expect(comments.remove(agent(mine), project, replied)).rejects.toThrow(/others replied/);
    await comments.remove(agent(mine), project, its);
    // Alice herself still deletes the comments her agents wrote for her.
    await comments.remove(person, project, others);
    const left = (await as("alice").get(url())).body.comments.map((c: { id: string }) => c.id);
    expect(left).toEqual(expect.arrayContaining([own, bobs, replied]));
    expect(left).not.toContain(its);
    expect(left).not.toContain(others);
  });
});
