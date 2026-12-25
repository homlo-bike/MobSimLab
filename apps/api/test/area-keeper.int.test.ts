import type { NestExpressApplication } from "@nestjs/platform-express";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AppConfig } from "../src/config/env";
import { DATABASE, type Database } from "../src/db/database";
import { OverpassClient } from "../src/gateway/overpass.client";
import { pointInRing } from "../src/projects/area-polygons";
import { AreaKeeper, MIN_GAP_MS, QUIET_MS } from "../src/projects/area-keeper";
import { projectArea } from "../src/projects/project-area";
import { createApp, testConfig } from "./support/app";
import { startDatabase, type TestDatabase } from "./support/database";
import { cookieValue, signIn, startIdp, type TestIdp } from "./support/idp";

type LonLat = [number, number];
const A: LonLat = [36.29, 33.51];
const B: LonLat = [36.35, 33.51];
const C: LonLat = [36.41, 33.51];
const line = (...stops: LonLat[]) => ({
  lines: [{ name: "1", points: stops.map((lonlat) => ({ lonlat, kind: "stop", name: null })) }],
});

/** Integration: the automatic project area kept up to date as the drawing changes (optional area, phase 3.2). */
describe("the area keeper", () => {
  let db: TestDatabase;
  let idp: TestIdp;
  let app: NestExpressApplication;
  let config: AppConfig;
  let keeper: AreaKeeper;
  let sqlDb: Database;
  const browsers: Record<string, { cookie: string; csrf: string }> = {};

  async function login(sub: string): Promise<void> {
    const res = await signIn(app, idp, sub);
    const token = cookieValue(res, "msl_session");
    if (!token) throw new Error(`${sub} could not sign in`);
    const cookie = `msl_session=${token}`;
    const me = (await request(app.getHttpServer()).get("/api/auth/me").set("Cookie", cookie)).body;
    browsers[sub] = { cookie, csrf: me.csrfToken };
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
    };
  };

  beforeAll(async () => {
    db = await startDatabase();
    idp = await startIdp();
    config = testConfig({
      db: { host: db.host, port: db.port, name: "mobsimlab" },
      secrets: { ...testConfig().secrets, db_app_password: db.appPassword },
      oidc: { issuer: idp.issuer, clientId: "mobsimlab", allowInsecureHttp: true },
    });
    const overpass = { run: async () => JSON.stringify({ elements: [] }) };
    app = await createApp(config, (b) => b.overrideProvider(OverpassClient).useValue(overpass));
    keeper = app.get(AreaKeeper);
    // The tests run each update themselves: no timers or sweeps of their own.
    keeper.beforeApplicationShutdown();
    sqlDb = app.get<Database>(DATABASE);
    await login("alice");
    await as("alice").post("/api/setup/finish");
    await as("alice").put("/api/admin/registration", {
      autoRegistration: true,
      defaultRole: "user",
      allowedEmailDomains: [],
      allowedGroups: [],
    });
    await login("bob");
  }, 180_000);

  afterAll(async () => {
    await app?.close();
    await idp?.server.stop();
    await db?.container.stop();
  });

  const marks = (id: string) =>
    sqlDb
      .selectFrom("project.project")
      .select(["area_changed_at", "auto_area_at"])
      .where("id", "=", id)
      .executeTakeFirstOrThrow();
  /** The project's last log entries of the automatic area. */
  const updates = async (id: string) =>
    (
      await sqlDb
        .selectFrom("audit.record")
        .select(["action", "actor_id", "after"])
        .where("chain", "=", `project:${id}`)
        .where("action", "=", "project.area_updated")
        .execute()
    ).map((r) => r.after as { polygons: number; tiles: number });
  /** The version of each project's street lines last saved. */
  const versions = new Map<string, number>();
  const save = async (id: string, doc: object) => {
    const res = await as("alice").put(`/api/projects/${id}/drawings/street-lines`, {
      doc,
      baseVersion: versions.get(id) ?? null,
    });
    expect(res.status).toBe(200);
    versions.set(id, res.body.drawing.version as number);
  };

  it("keeps a drawn area unless the planner chooses the automatic one", async () => {
    const id = (await as("alice").post("/api/projects", { name: "Drawn" })).body.project.id as string;
    await save(id, line(A, B));
    expect((await marks(id)).area_changed_at).toBeNull();
    const area = (await as("alice").get(`/api/projects/${id}/area`)).body;
    expect(area).toMatchObject({ mode: "drawn", distances: { stationM: 1000, lineM: 500 }, polygons: [] });
  });

  it("works out the area at once when chosen, then a minute after the last change", async () => {
    const id = (await as("alice").post("/api/projects", { name: "Automatic" })).body.project.id as string;
    await save(id, line(A, B));
    const chosen = await as("alice").put(`/api/projects/${id}/area/mode`, { mode: "auto" });
    expect(chosen.status).toBe(200);
    expect(chosen.body).toMatchObject({ mode: "auto", updating: true });
    // Due at once: the update works it out, keeps it and clears the mark.
    expect(await keeper.update(id)).toEqual({ outcome: "changed" });
    const area = (await projectArea(sqlDb, id))!;
    expect(area.polygons.some((p) => p.detail === "full" && pointInRing(A, p.ring))).toBe(true);
    expect(area.polygons.some((p) => pointInRing(C, p.ring))).toBe(false);
    expect((await marks(id)).area_changed_at).toBeNull();
    expect(await updates(id)).toHaveLength(1);
    expect((await as("alice").get(`/api/projects/${id}/area`)).body).toMatchObject({
      mode: "auto",
      updating: false,
    });

    // A new stop marks the project; the update waits for a quiet minute, and five minutes since the last one.
    await save(id, line(A, B, C));
    const m = await marks(id);
    expect(m.area_changed_at).not.toBeNull();
    const now = Date.now();
    expect((await keeper.update(id, now)).outcome).toBe("early");
    const due = Math.max(m.area_changed_at!.getTime() + QUIET_MS, m.auto_area_at!.getTime() + MIN_GAP_MS);
    expect(await keeper.update(id, due)).toEqual({ outcome: "changed" });
    expect((await projectArea(sqlDb, id))!.polygons.some((p) => pointInRing(C, p.ring))).toBe(true);
    expect(await updates(id)).toHaveLength(2);

    // The same drawing saved again: no change, no mark. Marked all the same: worked out, nothing saved or logged.
    await save(id, line(A, B, C));
    expect((await marks(id)).area_changed_at).toBeNull();
    await keeper.mark(id);
    const again = await marks(id);
    const later = Math.max(
      again.area_changed_at!.getTime() + QUIET_MS,
      again.auto_area_at!.getTime() + MIN_GAP_MS,
    );
    expect(await keeper.update(id, later)).toEqual({ outcome: "same" });
    expect(await updates(id)).toHaveLength(2);
    expect((await marks(id)).area_changed_at).toBeNull();

    // The stop removed: the area shrinks.
    await save(id, line(A, B));
    const less = await marks(id);
    const then = Math.max(
      less.area_changed_at!.getTime() + QUIET_MS,
      less.auto_area_at!.getTime() + MIN_GAP_MS,
    );
    expect(await keeper.update(id, then)).toEqual({ outcome: "changed" });
    expect((await projectArea(sqlDb, id))!.polygons.some((p) => pointInRing(C, p.ring))).toBe(false);
  });

  it("sets the distances, refuses ones out of range, and lets Viewers only read", async () => {
    const id = (await as("alice").post("/api/projects", { name: "Distances" })).body.project.id as string;
    await save(id, line(A, B));
    const set = await as("alice").put(`/api/projects/${id}/area/mode`, {
      mode: "auto",
      stationM: 2000,
      lineM: 300,
    });
    expect(set.body.distances).toEqual({ stationM: 2000, lineM: 300 });
    await keeper.update(id);
    const area = (await projectArea(sqlDb, id))!;
    // 1.5 km from a stop: inside its 2 km circle.
    expect(
      area.polygons.some((p) => p.detail === "full" && pointInRing([A[0], A[1] + 1500 / 110_574], p.ring)),
    ).toBe(true);
    expect(
      (await as("alice").put(`/api/projects/${id}/area/mode`, { mode: "auto", stationM: 50 })).status,
    ).toBe(400);
    expect(
      (await as("alice").put(`/api/projects/${id}/area/mode`, { mode: "auto", lineM: 9000 })).status,
    ).toBe(400);
    expect((await as("alice").put(`/api/projects/${id}/area/mode`, { mode: "other" })).status).toBe(400);
    // Bob is not a member: the project is not found for him.
    expect((await as("bob").put(`/api/projects/${id}/area/mode`, { mode: "drawn" })).status).toBe(404);
    const log = await sqlDb
      .selectFrom("audit.record")
      .select(["after"])
      .where("chain", "=", `project:${id}`)
      .where("action", "=", "project.area_mode_changed")
      .execute();
    expect(log.map((r) => r.after)).toEqual([{ mode: "auto", stationM: 2000, lineM: 300 }]);
  });

  it("goes back to the drawn area, and an area drawn later takes over from the automatic one", async () => {
    const id = (await as("alice").post("/api/projects", { name: "Back" })).body.project.id as string;
    await save(id, line(A, B));
    await as("alice").put(`/api/projects/${id}/area/mode`, { mode: "auto" });
    await keeper.update(id);
    expect(await projectArea(sqlDb, id)).not.toBeNull();
    const back = await as("alice").put(`/api/projects/${id}/area/mode`, { mode: "drawn" });
    expect(back.body).toMatchObject({ mode: "drawn", polygons: [], updating: false });
    expect(await projectArea(sqlDb, id)).toBeNull();
    await as("alice").put(`/api/projects/${id}/area/mode`, { mode: "auto" });
    const ring: LonLat[] = [
      [36.2, 33.45],
      [36.3, 33.45],
      [36.3, 33.55],
      [36.2, 33.55],
      [36.2, 33.45],
    ];
    const drawn = await as("alice").put(`/api/projects/${id}/area`, {
      polygons: [{ id: "a1", name: "Damascus", detail: "full", ring }],
    });
    expect(drawn.body).toMatchObject({ mode: "drawn", polygons: [{ id: "a1" }] });
    expect((await marks(id)).area_changed_at).toBeNull();
  });

  it("copies the automatic area with a project", async () => {
    const id = (await as("alice").post("/api/projects", { name: "Original" })).body.project.id as string;
    await save(id, line(A, B));
    await as("alice").put(`/api/projects/${id}/area/mode`, { mode: "auto", lineM: 300 });
    await keeper.update(id);
    const copy = await as("alice").post(`/api/projects/${id}/duplicate`, {});
    expect(copy.status).toBeLessThan(300);
    const copyId = copy.body.project.id as string;
    const area = (await as("alice").get(`/api/projects/${copyId}/area`)).body;
    expect(area).toMatchObject({ mode: "auto", distances: { stationM: 1000, lineM: 300 } });
    expect(area.polygons).toEqual((await projectArea(sqlDb, id))!.polygons);
  });
});
