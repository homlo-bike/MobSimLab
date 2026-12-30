import type { NestExpressApplication } from "@nestjs/platform-express";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withAgentCall } from "../src/agents/agent-call";
import type { AppConfig } from "../src/config/env";
import { type ApiTokenCall, withApiTokenCall } from "../src/iam/api-tokens";
import { type ProjectActor, ProjectsService } from "../src/projects/projects.service";
import { NO_RAIL_GUARD, RailGuardRefusal } from "../src/projects/rail-guard";
import { createApp, testConfig } from "./support/app";
import { startDatabase, type TestDatabase } from "./support/database";
import { cookieValue, signIn, startIdp, type TestIdp } from "./support/idp";

const net = (tracks: unknown[], switches: unknown[] = []) => ({
  origin: [0, 0],
  mode: "tram",
  tracks,
  switches,
});
const track = (id: number, name = "") => ({ id, name, points: [] });
const sw = (id: number, trackId: number, s: number) => ({ id, kind: "turnout", track: trackId, s });

/**
 * Integration: the project's guard rules hold an agent's railway saves (plan B5, 30 Dec 2026), never a person's;
 * only an Owner sets them, and not through an agent.
 */
describe("guard rules for agents' railway saves", () => {
  let db: TestDatabase;
  let idp: TestIdp;
  let app: NestExpressApplication;
  let config: AppConfig;
  let projects: ProjectsService;
  let alice: ProjectActor;
  let agent: ProjectActor;
  let cookie: string;
  let csrf: string;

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
    cookie = `msl_session=${cookieValue(res, "msl_session")}`;
    const me = (await request(app.getHttpServer()).get("/api/auth/me").set("Cookie", cookie)).body;
    csrf = me.csrfToken;
    await request(app.getHttpServer())
      .post("/api/setup/finish")
      .set("Cookie", cookie)
      .set("Origin", config.publicUrl.origin)
      .set("X-CSRF-Token", csrf)
      .send({});
    alice = { userId: me.user.id, role: "owner", ipHash: null, requestId: null };
    const su = await db.superuser();
    const connectionId = (
      await su.query<{ id: string }>(
        "INSERT INTO agent.connection (user_id, kind, name, scopes) VALUES ($1, 'pat', 'Syria editor', '{}') RETURNING id",
        [alice.userId],
      )
    ).rows[0]!.id;
    await su.end();
    agent = { ...alice, agent: { connectionId, client: "Syria editor", tool: "apply_rail_changes" } };
  }, 180_000);

  afterAll(async () => {
    await app?.close();
    await idp?.server.stop();
    await db?.container.stop();
  });

  it("sets and reads the rules over the API, Owners only", async () => {
    const pid = (await projects.create(alice, { name: "Rules" })).id;
    const put = await request(app.getHttpServer())
      .put(`/api/projects/${pid}/agent-rail-guard`)
      .set("Cookie", cookie)
      .set("Origin", config.publicUrl.origin)
      .set("X-CSRF-Token", csrf)
      .send({ protectedTracks: [1084, 567, 1084], maxSwitchMoveM: 50, cooldownMin: 15 });
    expect(put.status).toBe(200);
    expect(put.body.rules).toEqual({ protectedTracks: [567, 1084], maxSwitchMoveM: 50, cooldownMin: 15 });
    const got = await request(app.getHttpServer())
      .get(`/api/projects/${pid}/agent-rail-guard`)
      .set("Cookie", cookie);
    expect(got.body.rules).toEqual(put.body.rules);
    const bad = await request(app.getHttpServer())
      .put(`/api/projects/${pid}/agent-rail-guard`)
      .set("Cookie", cookie)
      .set("Origin", config.publicUrl.origin)
      .set("X-CSRF-Token", csrf)
      .send({ protectedTracks: [], maxSwitchMoveM: -1, cooldownMin: null });
    expect(bad.status).toBe(400);
    // Turned off again: no rule kept.
    expect(await projects.setAgentRailGuard(alice, pid, NO_RAIL_GUARD)).toEqual(NO_RAIL_GUARD);
    const su = await db.superuser();
    const audit = await su.query<{ n: number }>(
      "SELECT count(*)::int AS n FROM audit.record WHERE project_id = $1 AND action = 'project.agent_rail_guard_changed'",
      [pid],
    );
    const stored = await su.query("SELECT agent_rail_guard FROM project.project WHERE id = $1", [pid]);
    await su.end();
    expect(audit.rows[0]!.n).toBe(2);
    expect(stored.rows[0]!.agent_rail_guard).toBeNull();
  });

  it("lets no agent change the rules", async () => {
    const pid = (await projects.create(alice, { name: "No agent" })).id;
    const rules = { ...NO_RAIL_GUARD, cooldownMin: 15 };
    await expect(projects.setAgentRailGuard(agent, pid, rules)).rejects.toThrow(/agent may not change/);
    await expect(
      withAgentCall(
        {
          connectionId: agent.agent!.connectionId,
          userId: alice.userId,
          defaultAccess: "write",
          projects: new Map(),
        },
        () => projects.setAgentRailGuard(alice, pid, rules),
      ),
    ).rejects.toThrow(/agent may not change/);
  });

  it("refuses an agent's change to a protected track or a far switch move, not a person's", async () => {
    const pid = (await projects.create(alice, { name: "Protected" })).id;
    await projects.saveDrawing(alice, pid, "railway", net([track(1084), track(5)], [sw(1, 5, 100)]), null);
    await projects.setAgentRailGuard(alice, pid, {
      protectedTracks: [1084],
      maxSwitchMoveM: 50,
      cooldownMin: null,
    });
    const touched = projects.saveDrawing(
      agent,
      pid,
      "railway",
      net([{ ...track(1084), points: [{ x: 1, y: 0 }] }, track(5)], [sw(1, 5, 100)]),
      1,
    );
    await expect(touched).rejects.toBeInstanceOf(RailGuardRefusal);
    await expect(touched).rejects.toThrow(/track 1084 changed/);
    await expect(
      projects.saveDrawing(agent, pid, "railway", net([track(1084), track(5)], [sw(1, 5, 400)]), 1),
    ).rejects.toThrow(/switch 1 by 300 m/);
    // Elsewhere, and within the move allowed: saved.
    const ok = await projects.saveDrawing(
      agent,
      pid,
      "railway",
      net([track(1084), track(5, "B")], [sw(1, 5, 120)]),
      1,
    );
    expect(ok.version).toBe(2);
    // The person is never held.
    const mine = await projects.saveDrawing(alice, pid, "railway", net([track(5, "B")], [sw(1, 5, 900)]), 2);
    expect(mine.version).toBe(3);
  });

  it("refuses an agent's railway save in the cool-down after a person's save", async () => {
    const pid = (await projects.create(alice, { name: "Cool-down" })).id;
    await projects.saveDrawing(agent, pid, "railway", net([track(5)]), null);
    await projects.setAgentRailGuard(alice, pid, { ...NO_RAIL_GUARD, cooldownMin: 15 });
    // Only agents saved so far: no cool-down.
    expect((await projects.saveDrawing(agent, pid, "railway", net([track(5, "a")]), 1)).version).toBe(2);
    await projects.saveDrawing(alice, pid, "railway", net([track(5, "b")]), 2);
    const refused = projects.saveDrawing(agent, pid, "railway", net([track(5, "c")]), 3);
    await expect(refused).rejects.toBeInstanceOf(RailGuardRefusal);
    await expect(refused).rejects.toThrow(
      /keeps agents from saving the railway for 15 minutes.*try again after/,
    );
    // Other parts are not held, and the person's save 16 minutes ago no longer holds the railway.
    expect((await projects.saveDrawing(agent, pid, "preferences", { values: {} }, null)).version).toBe(1);
    const su = await db.superuser();
    await su.query(
      "UPDATE project.drawing_version SET saved_at = now() - interval '16 minutes' WHERE project_id = $1 AND kind = 'railway'",
      [pid],
    );
    await su.end();
    expect((await projects.saveDrawing(agent, pid, "railway", net([track(5, "c")]), 3)).version).toBe(4);
  });

  it("refuses an agent moving the railway's origin or a protected track's scenarios", async () => {
    const pid = (await projects.create(alice, { name: "Origin and scenarios" })).id;
    const doc = net([{ ...track(1084), scenarios: ["s1"] }, track(5)]);
    await projects.saveDrawing(alice, pid, "railway", doc, null);
    const list = (ids: string[], base: string) => ({
      scenarios: [],
      list: ids.map((id) => ({ id, name: id })),
      base,
    });
    await projects.saveDrawing(alice, pid, "scenarios", list(["s0", "s1"], "s0"), null);
    await projects.setAgentRailGuard(alice, pid, { ...NO_RAIL_GUARD, protectedTracks: [1084, 5] });
    const save = (d: unknown) => projects.saveDrawing(agent, pid, "railway", d, 1);
    await expect(save({ ...doc, origin: [0.01, 0] })).rejects.toThrow(/railway's origin changed/);
    await expect(
      save({ ...doc, tracks: [{ ...track(1084), scenarios: ["unused"] }, track(5)] }),
    ).rejects.toThrow(/track 1084 taken into or out of a scenario/);
    const scenarios = (d: unknown) => projects.saveDrawing(agent, pid, "scenarios", d, 1);
    await expect(scenarios(list(["s0", "s1"], "s1"))).rejects.toBeInstanceOf(RailGuardRefusal);
    await expect(scenarios(list(["s0"], "s0"))).rejects.toThrow(/scenario "s1".*deleted/);
    const archived = list(["s0", "s1"], "s0");
    archived.list = archived.list.map((s) => (s.id === "s1" ? { ...s, archived: true } : s));
    await expect(scenarios(archived)).rejects.toThrow(/scenario "s1".*archived/);
    expect((await scenarios(list(["s0", "s1", "s2"], "s0"))).version).toBe(2);
    // The project's own base scenario written out is where track 5 was.
    const written = { ...doc, tracks: [doc.tracks[0], { ...track(5), scenarios: ["s0"] }] };
    expect((await save(written)).version).toBe(2);
    // The person is never held.
    expect((await projects.saveDrawing(alice, pid, "scenarios", list(["s0"], "s0"), 2)).version).toBe(3);
  });

  it("holds saves with an API token, starts no cool-down by them, and lets no token change the rules", async () => {
    const pid = (await projects.create(alice, { name: "Token" })).id;
    const call: ApiTokenCall = {
      id: "00000000-0000-4000-8000-000000000001",
      name: "script",
      createdBy: alice.userId,
      permissions: new Set(["projects:read", "projects:write", "projects:manage"]),
      projects: null,
    };
    const byToken = <T>(fn: () => Promise<T>) => withApiTokenCall(call, fn);
    await byToken(() => projects.saveDrawing(alice, pid, "railway", net([track(1084), track(5)]), null));
    await projects.setAgentRailGuard(alice, pid, {
      protectedTracks: [1084],
      maxSwitchMoveM: null,
      cooldownMin: 15,
    });
    await expect(byToken(() => projects.setAgentRailGuard(alice, pid, NO_RAIL_GUARD))).rejects.toThrow(
      /API token may not change/,
    );
    await expect(
      byToken(() => projects.saveDrawing(alice, pid, "railway", net([track(5)]), 1)),
    ).rejects.toThrow(/track 1084 removed/);
    await expect(byToken(() => projects.removeDrawing(alice, pid, "railway", 1))).rejects.toBeInstanceOf(
      RailGuardRefusal,
    );
    // Neither the token's own saves nor an agent wait for the token's saves.
    const changed = (name: string) => net([track(1084), track(5, name)]);
    expect((await byToken(() => projects.saveDrawing(alice, pid, "railway", changed("a"), 1))).version).toBe(
      2,
    );
    expect((await projects.saveDrawing(agent, pid, "railway", changed("b"), 2)).version).toBe(3);
    // A person's save holds the token too.
    await projects.saveDrawing(alice, pid, "railway", changed("c"), 3);
    await expect(byToken(() => projects.saveDrawing(alice, pid, "railway", changed("d"), 4))).rejects.toThrow(
      /keeps agents from saving the railway for 15 minutes/,
    );
  });

  it("copies the rules with the project", async () => {
    const pid = (await projects.create(alice, { name: "Copied" })).id;
    const plain = await projects.duplicate(alice, pid);
    expect(await projects.agentRailGuard(alice, plain.id)).toEqual(NO_RAIL_GUARD);
    const rules = { protectedTracks: [567, 1084], maxSwitchMoveM: 50, cooldownMin: 15 };
    await projects.setAgentRailGuard(alice, pid, rules);
    const copy = await projects.duplicate(alice, pid);
    expect(await projects.agentRailGuard(alice, copy.id)).toEqual(rules);
  });
});
