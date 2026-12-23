import type { NestExpressApplication } from "@nestjs/platform-express";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { CallerGoneError, whileAnswering, withAgentCall } from "../src/agents/agent-call";
import type { AppConfig } from "../src/config/env";
import { savedByName } from "../src/projects/drawing-rows";
import { type ProjectActor, ProjectsService } from "../src/projects/projects.service";
import { createApp, testConfig } from "./support/app";
import { startDatabase, type TestDatabase } from "./support/database";
import { cookieValue, signIn, startIdp, type TestIdp } from "./support/idp";

/**
 * Integration: a part an agent saved shows the agent with its person, where the part is read (get_project and
 * read_project_data read these), so the agent's saves are told apart from the person's (Syria, 23 Dec 2026: the
 * agent's railway saves showed as its person's).
 */
describe("parts saved by an agent", () => {
  let db: TestDatabase;
  let idp: TestIdp;
  let app: NestExpressApplication;
  let config: AppConfig;
  let projects: ProjectsService;
  let alice: ProjectActor;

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
    const res = await signIn(app, idp, "alice");
    const cookie = `msl_session=${cookieValue(res, "msl_session")}`;
    const me = (await request(app.getHttpServer()).get("/api/auth/me").set("Cookie", cookie)).body;
    await request(app.getHttpServer())
      .post("/api/setup/finish")
      .set("Cookie", cookie)
      .set("Origin", config.publicUrl.origin)
      .set("X-CSRF-Token", me.csrfToken)
      .send({});
    alice = { userId: me.user.id, role: "owner", ipHash: null, requestId: null };
  }, 180_000);

  afterAll(async () => {
    await app?.close();
    await idp?.server.stop();
    await db?.container.stop();
  });

  it("names the agent for the version it saved, and the person for the one they saved", async () => {
    const su = await db.superuser();
    const connectionId = (
      await su.query<{ id: string }>(
        "INSERT INTO agent.connection (user_id, kind, name, scopes) VALUES ($1, 'pat', 'Syria build', '{}') RETURNING id",
        [alice.userId],
      )
    ).rows[0]!.id;
    await su.end();
    const pid = (await projects.create(alice, { name: "Syria" })).id;
    const agent: ProjectActor = {
      ...alice,
      agent: { connectionId, client: "Syria build (Claude)", tool: "accept_rail_findings" },
    };
    await projects.saveDrawing(agent, pid, "preferences", { values: { a: 1 } }, null);
    const read = (await projects.drawings(alice, pid)).preferences!;
    expect(read.updatedBy).toMatchObject({
      id: alice.userId,
      agent: { client: "Syria build (Claude)", tool: "accept_rail_findings" },
    });
    expect(savedByName(read.updatedBy)).toMatch(/^Syria build \(Claude\) \(agent, for /);
    const listed = (await projects.drawingList(alice, pid)).find((d) => d.kind === "preferences")!;
    expect(listed.updatedBy?.agent?.client).toBe("Syria build (Claude)");
    // The person saves it next: no agent any more.
    await projects.saveDrawing(alice, pid, "preferences", { values: { a: 2 } }, 1);
    const mine = (await projects.drawings(alice, pid)).preferences!;
    expect(mine.version).toBe(2);
    expect(mine.updatedBy?.agent).toBeUndefined();
    const listedMine = (await projects.drawingList(alice, pid)).find((d) => d.kind === "preferences")!;
    expect(listedMine.updatedBy?.agent).toBeUndefined();
  });

  /**
   * An agent that hung up on its change (its client timed out) has nothing saved: on Syria an add_rail_track was
   * saved 10 minutes after the agent had given up, and the agent nearly drew it again (23 Dec 2026).
   */
  describe("for an agent that hung up", () => {
    const setUp = async () => {
      const su = await db.superuser();
      const connectionId = (
        await su.query<{ id: string }>(
          "INSERT INTO agent.connection (user_id, kind, name, scopes) VALUES ($1, 'pat', 'Lebanon', '{}') RETURNING id",
          [alice.userId],
        )
      ).rows[0]!.id;
      await su.end();
      const pid = (await projects.create(alice, { name: "Lebanon" })).id;
      await projects.saveDrawing(alice, pid, "preferences", { values: { a: 1 } }, null);
      const agent: ProjectActor = {
        ...alice,
        agent: { connectionId, client: "Lebanon (Claude)", tool: "add_rail_track" },
      };
      const ended = new AbortController();
      const asAgent = <T>(fn: () => Promise<T>) =>
        withAgentCall(
          {
            connectionId,
            userId: alice.userId,
            defaultAccess: "write",
            projects: new Map(),
            signal: ended.signal,
          },
          () => whileAnswering(fn),
        );
      return { pid, agent, ended, asAgent };
    };

    it("saves nothing when it hung up while the save waited behind another", async () => {
      const { pid, agent, ended, asAgent } = await setUp();
      // Another save holds the project, as a long one does on a busy server.
      const su = await db.superuser();
      await su.query("BEGIN");
      await su.query("SELECT id FROM project.project WHERE id = $1 FOR NO KEY UPDATE", [pid]);
      const save = asAgent(() => projects.saveDrawing(agent, pid, "preferences", { values: { a: 2 } }, 1));
      const settled = save.then(
        () => "saved",
        (e: unknown) => e,
      );
      await new Promise((r) => setTimeout(r, 300));
      ended.abort();
      await su.query("COMMIT");
      await su.end();
      expect(await settled).toBeInstanceOf(CallerGoneError);
      const read = (await projects.drawings(alice, pid)).preferences!;
      expect(read.version).toBe(1);
      expect(read.doc).toEqual({ values: { a: 1 } });
    });

    it("rolls back a save it hung up on before the save was in", async () => {
      const { pid, agent, ended, asAgent } = await setUp();
      // The agent hangs up once the new version is written, before the transaction is committed.
      const log = (projects as unknown as { log: (...a: unknown[]) => Promise<string> }).log.bind(projects);
      const spy = vi.spyOn(projects as unknown as { log: (...a: unknown[]) => Promise<string> }, "log");
      spy.mockImplementation(async (...a: unknown[]) => {
        if (a[2] === "project.drawing_saved") ended.abort();
        return log(...a);
      });
      try {
        await expect(
          asAgent(() => projects.saveDrawing(agent, pid, "preferences", { values: { a: 2 } }, 1)),
        ).rejects.toBeInstanceOf(CallerGoneError);
      } finally {
        spy.mockRestore();
      }
      const read = (await projects.drawings(alice, pid)).preferences!;
      expect(read.version).toBe(1);
      expect(read.doc).toEqual({ values: { a: 1 } });
      // Nothing for its person to undo either.
      const su = await db.superuser();
      const edits = await su.query("SELECT 1 FROM agent.edit WHERE project_id = $1", [pid]);
      const versions = await su.query(
        "SELECT version FROM project.drawing_version WHERE project_id = $1 AND kind = 'preferences'",
        [pid],
      );
      await su.end();
      expect(edits.rowCount).toBe(0);
      expect(versions.rows.map((r: { version: number }) => r.version)).not.toContain(2);
    });
  });
});
