import type { NestExpressApplication } from "@nestjs/platform-express";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AppConfig } from "../src/config/env";
import { type ProjectActor, ProjectsService } from "../src/projects/projects.service";
import { createApp, testConfig } from "./support/app";
import { startDatabase, type TestDatabase } from "./support/database";
import { cookieValue, signIn, startIdp, type TestIdp } from "./support/idp";

/**
 * Integration: the parts of ProjectsService that the projects home, drawings and versions tests leave out: member
 * and sharing refusals, the Owner settings, saving several parts at once, version edge cases and the agent proposal
 * reads without an agent. Called on the service itself, so they hold whichever file each part lives in.
 */
describe("projects service", () => {
  let db: TestDatabase;
  let idp: TestIdp;
  let app: NestExpressApplication;
  let config: AppConfig;
  let projects: ProjectsService;
  const users: Record<string, { cookie: string; csrf: string; id: string }> = {};

  async function login(sub: string): Promise<void> {
    const res = await signIn(app, idp, sub);
    const cookie = `msl_session=${cookieValue(res, "msl_session")}`;
    const me = (await request(app.getHttpServer()).get("/api/auth/me").set("Cookie", cookie)).body;
    users[sub] = { cookie, csrf: me.csrfToken, id: me.user.id };
  }
  const as = (sub: string) => {
    const b = users[sub]!;
    const server = app.getHttpServer();
    const write = (r: request.Test) =>
      r.set("Cookie", b.cookie).set("Origin", config.publicUrl.origin).set("X-CSRF-Token", b.csrf);
    return {
      post: (path: string, body: object = {}) => write(request(server).post(path)).send(body),
      put: (path: string, body: object) => write(request(server).put(path)).send(body),
      patch: (path: string, body: object) => write(request(server).patch(path)).send(body),
    };
  };
  const actor = (sub: string, role: ProjectActor["role"] = "user"): ProjectActor => ({
    userId: users[sub]!.id,
    role,
    ipHash: null,
    requestId: null,
  });
  const alice = () => actor("alice", "owner");
  const bob = () => actor("bob");

  /** The audit actions on a project's chain, oldest first. */
  async function actions(projectId: string): Promise<string[]> {
    const sql = await db.superuser();
    try {
      const { rows } = await sql.query<{ action: string }>(
        "SELECT action FROM audit.record WHERE chain = $1 ORDER BY seq",
        [`project:${projectId}`],
      );
      return rows.map((r) => r.action);
    } finally {
      await sql.end();
    }
  }

  /** The HTTP status a refused call carries. */
  async function status(p: Promise<unknown>): Promise<number> {
    try {
      await p;
      return 200;
    } catch (e) {
      return (e as { getStatus?: () => number }).getStatus?.() ?? 500;
    }
  }

  beforeAll(async () => {
    db = await startDatabase();
    idp = await startIdp();
    config = testConfig({
      db: { host: db.host, port: db.port, name: "mobsimlab" },
      secrets: { ...testConfig().secrets, db_app_password: db.appPassword },
      oidc: { issuer: idp.issuer, clientId: "mobsimlab", allowInsecureHttp: true },
    });
    app = await createApp(config);
    projects = app.get(ProjectsService);
    await login("alice");
    await as("alice").post("/api/setup/finish");
    await as("alice").put("/api/admin/registration", {
      autoRegistration: true,
      defaultRole: "user",
      allowedEmailDomains: [],
      allowedGroups: [],
    });
    await login("bob");
    await login("carol");
    await login("dave");
    await as("alice").patch(`/api/admin/users/${users.dave!.id}`, { role: "restricted" });
  }, 180_000);

  afterAll(async () => {
    await app?.close();
    await idp?.server.stop();
    await db?.container.stop();
  });

  let pid = "";

  it("refuses member changes that would break who owns or reaches the project", async () => {
    pid = (await projects.create(alice(), { name: "Harbour" })).id;
    const members = await projects.addMember(alice(), pid, "bob@example.org", "editor");
    expect(members.map((m) => [m.userId, m.role])).toEqual([
      [users.alice!.id, "owner"],
      [users.bob!.id, "editor"],
    ]);
    // Someone who already has access, a restricted account, and an address nobody signed in with.
    expect(await status(projects.addMember(alice(), pid, "BOB@example.org", "viewer"))).toBe(409);
    expect(await status(projects.addMember(alice(), pid, "dave@example.org", "viewer"))).toBe(409);
    expect(await status(projects.addMember(alice(), pid, "nobody@example.org", "viewer"))).toBe(404);
    // Only the Owner manages members; an Editor may not.
    expect(await status(projects.addMember(bob(), pid, "carol@example.org", "viewer"))).toBe(403);
    expect(await status(projects.setMemberRole(bob(), pid, users.bob!.id, "viewer"))).toBe(403);
    expect(await status(projects.memberSuggestions(bob(), pid, "car"))).toBe(403);
    // The Owner's own role and membership stay.
    expect(await status(projects.setMemberRole(alice(), pid, users.alice!.id, "editor"))).toBe(409);
    expect(await status(projects.removeMember(alice(), pid, users.alice!.id))).toBe(409);
    // Someone without access is "not found", for the project and for a person who is not a member.
    expect(await status(projects.members(actor("carol"), pid))).toBe(404);
    expect(await status(projects.setMemberRole(alice(), pid, users.carol!.id, "viewer"))).toBe(404);
    // A role change returns the new list, and the change is audited.
    const changed = await projects.setMemberRole(alice(), pid, users.bob!.id, "commenter");
    expect(changed.find((m) => m.userId === users.bob!.id)?.role).toBe("commenter");
    expect(await actions(pid)).toEqual([
      "project.created",
      "project.member_added",
      "project.member_role_changed",
    ]);
  });

  it("makes a project public only with the licence accepted, and refuses no change", async () => {
    expect(await status(projects.setVisibility(alice(), pid, "public", false))).toBe(400);
    expect(await status(projects.setVisibility(alice(), pid, "private", true))).toBe(409);
    expect(await status(projects.setVisibility(bob(), pid, "public", true))).toBe(403);
    expect((await projects.setVisibility(alice(), pid, "public", true)).visibility).toBe("public");
    // Now public, Carol reads it but still may not see who has access.
    expect((await projects.get(actor("carol"), pid)).viaPublic).toBe(true);
    expect(await status(projects.members(actor("carol"), pid))).toBe(403);
    expect((await projects.setVisibility(alice(), pid, "private", false)).visibility).toBe("private");
    const sql = await db.superuser();
    const { rows } = await sql.query<{ before: unknown; after: unknown }>(
      "SELECT before, after FROM audit.record WHERE chain = $1 AND action = 'project.visibility_changed' ORDER BY seq",
      [`project:${pid}`],
    );
    await sql.end();
    expect(rows).toEqual([
      { before: { visibility: "private" }, after: { visibility: "public", licenceAccepted: true } },
      { before: { visibility: "public" }, after: { visibility: "private" } },
    ]);
  });

  it("changes the Owner settings only when they change, and only for the Owner", async () => {
    const before = (await actions(pid)).length;
    // Nothing changes: no audit entry.
    await projects.setAgentChatShared(alice(), pid, false);
    await projects.setViewersComment(alice(), pid, false);
    expect(await projects.setAgentChatKeepDays(alice(), pid, null)).toBeNull();
    await projects.setAgentChatSummaryKeeper(alice(), pid, null, null);
    expect((await actions(pid)).length).toBe(before);
    // Each change is audited; keep days returns the setting it replaced.
    await projects.setAgentChatShared(alice(), pid, true);
    await projects.setViewersComment(alice(), pid, true);
    expect(await projects.setAgentChatKeepDays(alice(), pid, 30)).toBeNull();
    expect(await projects.setAgentChatKeepDays(alice(), pid, 90)).toBe(30);
    expect((await actions(pid)).slice(before)).toEqual([
      "project.agent_chat_shared_changed",
      "project.viewers_comment_changed",
      "project.agent_chat_keep_changed",
      "project.agent_chat_keep_changed",
    ]);
    const summary = await projects.get(alice(), pid);
    expect(summary).toMatchObject({ agentChatShared: true, viewersComment: true });
    // A Commenter may not, and a summary keeper must be one of the project's agent sessions.
    expect(await status(projects.setAgentChatShared(bob(), pid, false))).toBe(403);
    expect(await status(projects.setViewersComment(bob(), pid, false))).toBe(403);
    expect(await status(projects.setAgentChatKeepDays(bob(), pid, 365))).toBe(403);
    expect(
      await status(
        projects.setAgentChatSummaryKeeper(alice(), pid, "00000000-0000-0000-0000-000000000001", null),
      ),
    ).toBe(400);
    expect(
      await status(
        projects.setAgentChatSummaryKeeper(alice(), pid, null, "00000000-0000-0000-0000-000000000001"),
      ),
    ).toBe(400);
  });

  it("saves a part again only when it changed, and a schematic's new card picture without a new version", async () => {
    const first = await projects.saveDrawing(alice(), pid, "preferences", { values: { a: 1 } }, null);
    expect(first.version).toBe(1);
    // The same document again: no new version and no audit entry.
    const saves = (await actions(pid)).filter((a) => a === "project.drawing_saved").length;
    expect((await projects.saveDrawing(alice(), pid, "preferences", { values: { a: 1 } }, 1)).version).toBe(
      1,
    );
    expect((await actions(pid)).filter((a) => a === "project.drawing_saved").length).toBe(saves);
    // A save from an older version is refused with the current part.
    const stale = await projects
      .saveDrawing(alice(), pid, "preferences", { values: { a: 2 } }, null)
      .catch((e: { getStatus(): number; getResponse(): unknown }) => ({
        code: e.getStatus(),
        body: e.getResponse(),
      }));
    expect(stale).toMatchObject({ code: 409, body: { current: { version: 1, kind: "preferences" } } });

    const thumb = (x: number) => ({
      w: 10,
      h: 10,
      lines: [
        {
          color: "#112233",
          points: [
            [0, 0],
            [x, x],
          ],
        },
      ],
    });
    const s1 = await projects.saveDrawing(alice(), pid, "schematic", { labels: [], thumb: thumb(1) }, null);
    const s2 = await projects.saveDrawing(
      alice(),
      pid,
      "schematic",
      { labels: [], thumb: thumb(5) },
      s1.version,
    );
    expect(s2.version).toBe(s1.version);
    expect((s2.doc as { thumb: unknown }).thumb).toEqual(thumb(5));
    expect((await projects.get(alice(), pid)).thumb).toEqual(thumb(5));
    // A change beyond the picture is a new version.
    const s3 = await projects.saveDrawing(
      alice(),
      pid,
      "schematic",
      { labels: [{}], thumb: thumb(5) },
      s2.version,
    );
    expect(s3.version).toBe(s1.version + 1);
  });

  it("saves several parts all or none, and takes a part away only at its version", async () => {
    const rail = await projects.saveDrawing(
      alice(),
      pid,
      "railway",
      { stations: [], tracks: [], switches: [] },
      null,
    );
    const prefs = (await projects.drawings(alice(), pid, "preferences")).preferences!;
    // The second part was saved since: neither part changes.
    const refused = await status(
      projects.changeDrawings(
        alice(),
        pid,
        [
          {
            kind: "railway",
            doc: { stations: [{ id: 1 }], tracks: [], switches: [] },
            baseVersion: rail.version,
          },
          { kind: "preferences", doc: { values: { a: 9 } }, baseVersion: prefs.version + 5 },
        ],
        async () => "first",
      ),
    );
    expect(refused).toBe(409);
    expect((await projects.drawings(alice(), pid, "railway")).railway?.version).toBe(rail.version);
    // A part to take away at another version is refused too.
    expect(
      await status(
        projects.changeDrawings(
          alice(),
          pid,
          [{ kind: "railway", remove: true, expectedVersion: rail.version + 3 }],
          async () => null,
        ),
      ),
    ).toBe(409);
    // `first` returning false changes nothing.
    const none = await projects.changeDrawings(
      alice(),
      pid,
      [
        {
          kind: "railway",
          doc: { stations: [{ id: 2 }], tracks: [], switches: [] },
          baseVersion: rail.version,
        },
      ],
      async () => false,
    );
    expect(none).toEqual({ saved: [], first: false });
    expect((await projects.drawings(alice(), pid, "railway")).railway?.version).toBe(rail.version);
    // Both in, in order, with what `first` returned.
    const done = await projects.changeDrawings(
      alice(),
      pid,
      [
        {
          kind: "railway",
          doc: { stations: [{ id: 3 }], tracks: [], switches: [] },
          baseVersion: rail.version,
        },
        { kind: "preferences", doc: { values: { a: 3 } }, baseVersion: prefs.version },
      ],
      async () => "first",
    );
    expect(done.first).toBe("first");
    expect(done.saved.map((d) => [d.kind, d.version])).toEqual([
      ["railway", rail.version + 1],
      ["preferences", prefs.version + 1],
    ]);
    // Taken away at its version, the part is gone; a part never saved is no refusal.
    await projects.changeDrawings(
      alice(),
      pid,
      [
        { kind: "railway", remove: true, expectedVersion: rail.version + 1 },
        { kind: "fares", remove: true, expectedVersion: null },
      ],
      async () => null,
    );
    expect((await projects.drawings(alice(), pid)).railway).toBeUndefined();
    expect((await projects.drawingList(alice(), pid)).map((d) => d.kind)).not.toContain("railway");
    // Saved again, the part goes on counting from its history.
    const again = await projects.saveDrawing(
      alice(),
      pid,
      "railway",
      { stations: [], tracks: [], switches: [] },
      null,
    );
    expect(again.version).toBe(rail.version + 2);
    // A person's own multi-part change only, never an agent's.
    expect(
      await status(
        projects.changeDrawings(
          { ...alice(), agent: { connectionId: "c", client: "x", tool: "t" } },
          pid,
          [],
          async () => null,
        ),
      ),
    ).toBe(500);
  });

  it("pages versions, says who may delete them, and refuses what cannot be restored or previewed", async () => {
    for (let i = 0; i < 3; i++) {
      const cur = (await projects.drawings(alice(), pid, "costs")).costs?.version ?? null;
      await projects.saveDrawing(alice(), pid, "costs", { items: [i] }, cur);
    }
    const all = await projects.drawingVersions(alice(), pid, "costs");
    expect(all.versions.map((v) => v.version)).toEqual([3, 2, 1]);
    expect(all).toMatchObject({ current: 3, more: false, canDeleteOlder: true });
    expect(all.parts).toContainEqual({ kind: "costs", versions: 3 });
    const older = await projects.drawingVersions(alice(), pid, "costs", 3);
    expect(older.versions.map((v) => v.version)).toEqual([2, 1]);
    // A Commenter reads them but may not delete them.
    expect((await projects.drawingVersions(bob(), pid, "costs")).canDeleteOlder).toBe(false);
    expect(await status(projects.deleteOlderVersions(bob(), pid, "costs"))).toBe(403);
    // Restoring a version the app can no longer open (not a railway), or one not kept.
    const bad = await projects.saveDrawing(
      alice(),
      pid,
      "railway",
      { stations: "no" },
      (await projects.drawings(alice(), pid, "railway")).railway!.version,
    );
    expect(
      await status(projects.restoreDrawingVersion(alice(), pid, "railway", bad.version, bad.version)),
    ).toBe(400);
    expect(await status(projects.drawingVersion(alice(), pid, "costs", 99))).toBe(404);
    expect(await status(projects.restoreDrawingVersion(alice(), pid, "costs", 99, 3))).toBe(404);
    expect(await status(projects.drawingVersionPreview(alice(), pid, "costs", 1))).toBe(400);
    // A Commenter may not restore.
    expect(await status(projects.restoreDrawingVersion(bob(), pid, "costs", 1, 3))).toBe(403);
    // Restored, version 1's document is saved again as version 4, marked as restored from 1.
    const restored = await projects.restoreDrawingVersion(alice(), pid, "costs", 1, 3);
    expect(restored).toMatchObject({ version: 4, doc: { items: [0] } });
    expect((await projects.drawingVersions(alice(), pid, "costs")).versions[0]).toMatchObject({
      version: 4,
      restoredFrom: 1,
    });
    // Deleting keeps the current one.
    expect(await projects.deleteOlderVersions(alice(), pid, "costs")).toBe(3);
    expect((await projects.drawingVersions(alice(), pid, "costs")).versions.map((v) => v.version)).toEqual([
      4,
    ]);
  });

  it("reads the value history kept from a file, newest first, for readers only", async () => {
    expect(await projects.fileValueHistory(alice(), pid)).toEqual([]);
    const sql = await db.superuser();
    await sql.query(
      `INSERT INTO project.file_value_history (project_id, n, at, by_name, action, value_id, before, after, reason)
       VALUES ($1, 1, '2026-01-01T00:00:00Z', 'Old Name', 'changed', 'street.x', '{"value": 1}', '{"value": 2}', 'why'),
              ($1, 0, '2026-02-01T00:00:00Z', NULL, 'reason', 'street.y', NULL, '{"reason": "because"}', 'because')`,
      [pid],
    );
    await sql.end();
    expect(await projects.fileValueHistory(bob(), pid)).toEqual([
      {
        n: 0,
        id: "street.y",
        kind: "reason",
        before: { value: null, reason: null },
        after: { value: null, reason: "because" },
        reason: "because",
        at: "2026-02-01T00:00:00.000Z",
        byName: null,
        fromFile: true,
      },
      {
        n: 1,
        id: "street.x",
        kind: "changed",
        before: { value: 1, reason: null },
        after: { value: 2, reason: null },
        reason: "why",
        at: "2026-01-01T00:00:00.000Z",
        byName: "Old Name",
        fromFile: true,
      },
    ]);
    expect(await status(projects.fileValueHistory(actor("carol"), pid))).toBe(404);
    expect(await status(projects.valueHistory(actor("carol"), pid, { limit: 10 }))).toBe(404);
  });

  it("has no agent proposals to read when no agent calls", async () => {
    expect(await projects.agentProposals(alice(), pid)).toEqual([]);
    expect(await projects.otherAgentProposals(alice(), pid)).toEqual([]);
    expect(
      await projects.agentProposalPart(alice(), pid, "00000000-0000-0000-0000-000000000001", "preferences"),
    ).toBeNull();
    // Without an agent the answer is empty before any access check, even for a project the caller cannot read.
    expect(await projects.agentProposals(actor("carol"), pid)).toEqual([]);
  });

  it("refuses a second copy while one is being made, and edits to the project do not wait for the copy", async () => {
    const src = (await projects.create(alice(), { name: "Copied slowly" })).id;
    // Stand in for a copy that is still running: its lock, and the key-share lock its rows that point at the
    // project hold until it commits.
    const other = await db.superuser();
    try {
      await other.query("BEGIN");
      await other.query("SELECT pg_advisory_xact_lock(hashtext($1))", [
        `project-duplicate:${users.alice!.id}:${src}`,
      ]);
      await other.query("SELECT id FROM project.project WHERE id = $1 FOR KEY SHARE", [src]);
      expect(await status(projects.duplicate(alice(), src))).toBe(409);
      // Another person's copy is theirs to make.
      await projects.addMember(alice(), src, "bob@example.org", "editor");
      const bobs = await projects.duplicate(bob(), src);
      expect(bobs.name).toBe("Copied slowly (copy)");
      // A rename locks the project row; it used to wait until the copy committed.
      const renamed = await Promise.race([
        projects.update(alice(), src, { name: "Renamed meanwhile" }).then((p) => p.name),
        new Promise<string>((resolve) => setTimeout(() => resolve("still waiting"), 5_000)),
      ]);
      expect(renamed).toBe("Renamed meanwhile");
      await other.query("COMMIT");
    } finally {
      await other.end();
    }
    // Once the first copy is done, the next one goes through.
    expect((await projects.duplicate(alice(), src)).name).toBe("Renamed meanwhile (copy)");
  });

  it("finishes a copy when the project is saved while it is being made", async () => {
    const src = (await projects.create(alice(), { name: "Saved during copy" })).id;
    // Hold the copy at its plugin rows, after it has read the project, and save to the project meanwhile: the save
    // moves the head of the project's audit chain after the copy's snapshot.
    const other = await db.superuser();
    try {
      await other.query("BEGIN");
      await other.query("LOCK TABLE project.plugin IN EXCLUSIVE MODE");
      const copy = projects.duplicate(alice(), src);
      for (let i = 0; i < 100; i++) {
        const { rows } = await other.query(
          "SELECT count(*)::int AS n FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND query ILIKE '%project.plugin%'",
        );
        if (rows[0].n > 0) break;
        await new Promise((r) => setTimeout(r, 50));
      }
      await projects.update(alice(), src, { name: "Saved while copying" });
      await other.query("COMMIT");
      // The copy shows the project as it was when the copy started.
      expect((await copy).name).toBe("Saved during copy (copy)");
    } finally {
      await other.end();
    }
    expect(await actions(src)).toEqual(["project.created", "project.updated", "project.duplicated"]);
  });

  it("reads the network of a large project for its schematic layout (code review 2026-12-30, M8)", async () => {
    const stations = Array.from({ length: 3000 }, (_, i) => ({
      id: `Station number ${i}`,
      lonLat: [36.123456, 33.123456],
    }));
    // No sections: refused for that, not for its size.
    const r = await as("alice").post("/api/schematic/layout", { stations, edges: [] });
    expect(JSON.stringify({ stations }).length).toBeGreaterThan(150_000);
    expect(r.status).toBe(400);
    const stranger = await request(app.getHttpServer())
      .post("/api/schematic/layout")
      .send({ stations, edges: [] });
    expect(stranger.status).toBe(401);
  });

  it("copies in the background when asked to, and tells how it goes", async () => {
    const src = (await projects.create(alice(), { name: "Copied in the background" })).id;
    const b = users.alice!;
    const server = app.getHttpServer();
    const start = () =>
      request(server)
        .post(`/api/projects/${src}/duplicate`)
        .set("Cookie", b.cookie)
        .set("Origin", config.publicUrl.origin)
        .set("X-CSRF-Token", b.csrf)
        .set("Prefer", "respond-async")
        .send({});
    const first = await start();
    expect(first.status).toBe(202);
    const job = first.body.job as string;
    const read = (sub: string, path = `/api/projects/${src}/duplicate/jobs/${job}`) =>
      request(server).get(path).set("Cookie", users[sub]!.cookie);
    let answer = (await read("alice")).body;
    for (let i = 0; i < 100 && answer.state === "running"; i++) {
      await new Promise((r) => setTimeout(r, 50));
      answer = (await read("alice")).body;
    }
    expect(answer.state).toBe("done");
    expect(answer.project.name).toBe("Copied in the background (copy)");
    // Only the person who started it reads it, and only under its own project.
    expect((await read("bob")).status).toBe(404);
    expect((await read("alice", `/api/projects/${answer.project.id}/duplicate/jobs/${job}`)).status).toBe(
      404,
    );
  });

  it("lets one person run two background copies at a time", async () => {
    const ids = [];
    for (const n of ["One", "Two", "Three"]) ids.push((await projects.create(alice(), { name: n })).id);
    const b = users.alice!;
    const start = (id: string) =>
      request(app.getHttpServer())
        .post(`/api/projects/${id}/duplicate`)
        .set("Cookie", b.cookie)
        .set("Origin", config.publicUrl.origin)
        .set("X-CSRF-Token", b.csrf)
        .set("Prefer", "respond-async")
        .send({});
    // Hold the copies mid-way so they are still running when the next one asks.
    const other = await db.superuser();
    try {
      await other.query("BEGIN");
      await other.query("LOCK TABLE project.plugin IN EXCLUSIVE MODE");
      expect((await start(ids[0]!)).status).toBe(202);
      expect((await start(ids[1]!)).status).toBe(202);
      // The same project again, and a third project: both refused while two run.
      expect((await start(ids[0]!)).status).toBe(409);
      const third = await start(ids[2]!);
      expect(third.status).toBe(409);
      expect(third.body.msg?.key).toBe("api.projects.copies_limit");
      await other.query("COMMIT");
    } finally {
      await other.end();
    }
  });
});
