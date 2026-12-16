import type { NestExpressApplication } from "@nestjs/platform-express";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AppConfig } from "../src/config/env";
import { createApp, testConfig } from "./support/app";
import { startDatabase, type TestDatabase } from "./support/database";
import { cookieValue, signIn, startIdp, type TestIdp } from "./support/idp";

const railway = (tracks: number) => ({
  origin: [36.3, 33.5],
  mode: "regional_rail",
  stations: [
    { id: 1, name: "A", x: 0, y: 0 },
    { id: 2, name: "B", x: 0, y: 1_000 * tracks },
  ],
  tracks: Array.from({ length: tracks }, (_, i) => ({
    id: 10 + i,
    start: { type: "free", x: 0, y: 1_000 * i },
    end: { type: "free", x: 0, y: 1_000 * (i + 1) },
    points: [],
  })),
  switches: [],
});

/** Integration: version history of a project's drawings, with preview and restore (0046). */
describe("drawing versions", () => {
  let db: TestDatabase;
  let idp: TestIdp;
  let app: NestExpressApplication;
  let config: AppConfig;
  const browsers: Record<string, { cookie: string; csrf: string; id: string }> = {};

  async function login(sub: string): Promise<void> {
    const res = await signIn(app, idp, sub);
    const cookie = `msl_session=${cookieValue(res, "msl_session")}`;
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
  }, 180_000);

  afterAll(async () => {
    await app?.close();
    await idp?.server.stop();
    await db?.container.stop();
  });

  let project = "";
  const versions = (kind = "railway", q = "") =>
    as("alice").get(`/api/projects/${project}/drawings/${kind}/versions${q}`);

  it("keeps every saved version with who saved it and its counts", async () => {
    project = (await as("alice").post("/api/projects", { name: "History", modes: ["tram"] })).body.project.id;
    let base: number | null = null;
    for (const n of [3, 4, 1]) {
      const r = await as("alice").put(`/api/projects/${project}/drawings/railway`, {
        doc: railway(n),
        baseVersion: base,
      });
      expect(r.status).toBe(200);
      base = r.body.drawing.version;
    }
    const r = await versions();
    expect(r.status).toBe(200);
    expect(r.body.current).toBe(3);
    expect(r.body.parts).toEqual([{ kind: "railway", versions: 3 }]);
    expect(r.body.versions.map((v: { version: number }) => v.version)).toEqual([3, 2, 1]);
    expect(r.body.versions[0]).toMatchObject({
      savedBy: { id: browsers.alice!.id },
      agent: null,
      restoredFrom: null,
      stats: { stations: 2, tracks: 1, switches: 0, km: 1 },
    });
    expect(r.body.versions[1].stats).toMatchObject({ tracks: 4, km: 4 });
  });

  it("gives a version's document and its map preview", async () => {
    const v = await as("alice").get(`/api/projects/${project}/drawings/railway/versions/2`);
    expect(v.status).toBe(200);
    expect(v.body.version.doc.tracks).toHaveLength(4);
    const p = await as("alice").get(`/api/projects/${project}/drawings/railway/versions/2/preview`);
    expect(p.status).toBe(200);
    expect(p.body.preview.type).toBe("FeatureCollection");
    expect(
      p.body.preview.features.filter((f: { properties: { kind: string } }) => f.properties.kind === "track"),
    ).toHaveLength(4);
    expect((await as("alice").get(`/api/projects/${project}/drawings/railway/versions/99`)).status).toBe(404);
  });

  it("is hidden from people outside the project", async () => {
    expect((await as("bob").get(`/api/projects/${project}/drawings/railway/versions`)).status).toBe(404);
    expect(
      (
        await as("bob").post(`/api/projects/${project}/drawings/railway/versions/2/restore`, {
          baseVersion: 3,
        })
      ).status,
    ).toBe(404);
  });

  it("restores a version as a new version, which can itself be undone", async () => {
    const stale = await as("alice").post(`/api/projects/${project}/drawings/railway/versions/2/restore`, {
      baseVersion: 2,
    });
    expect(stale.status).toBe(409);
    const r = await as("alice").post(`/api/projects/${project}/drawings/railway/versions/2/restore`, {
      baseVersion: 3,
    });
    expect(r.status).toBe(201);
    expect(r.body.drawing.version).toBe(4);
    expect(r.body.drawing.doc.tracks).toHaveLength(4);
    const list = (await versions()).body;
    expect(list.versions[0]).toMatchObject({ version: 4, restoredFrom: 2, stats: { tracks: 4 } });
    const back = await as("alice").post(`/api/projects/${project}/drawings/railway/versions/3/restore`, {
      baseVersion: 4,
    });
    expect(back.body.drawing.doc.tracks).toHaveLength(1);
  });

  it("lists and keeps a drawing saved before history began", async () => {
    const su = await db.superuser();
    await su.query(
      `INSERT INTO project.drawing (project_id, kind, doc, version) VALUES ($1, 'street-lines', '{"lines":[{"points":[]}]}', 7)`,
      [project],
    );
    const r = (await versions("street-lines")).body;
    expect(r.current).toBe(7);
    expect(r.versions).toMatchObject([{ version: 7, stats: { lines: 1 } }]);
    const saved = await as("alice").put(`/api/projects/${project}/drawings/street-lines`, {
      doc: { lines: [] },
      baseVersion: 7,
    });
    expect(saved.body.drawing.version).toBe(8);
    const after = (await versions("street-lines")).body;
    expect(after.versions.map((v: { version: number }) => v.version)).toEqual([8, 7]);
    expect(
      (await as("alice").get(`/api/projects/${project}/drawings/street-lines/versions/7`)).body.version.doc,
    ).toEqual({
      lines: [{ points: [] }],
    });
    await su.end();
  });

  it("thins old versions: all of a day, then the last of each hour for a week, then the last of each day", async () => {
    const su = await db.superuser();
    const kind = "traffic-counts";
    let base: number | null = null;
    for (let i = 0; i < 8; i++) {
      const r = await as("alice").put(`/api/projects/${project}/drawings/${kind}`, {
        doc: { counts: [], n: i },
        baseVersion: base,
      });
      base = r.body.drawing.version;
    }
    // Versions 1-2 on one day ten days ago, 3-4 in one hour three days ago, 5 two hours before that, 6-7 an hour ago.
    const at: Record<number, string> = {
      1: "date_trunc('day', now()) - interval '10 days' + interval '1 hour'",
      2: "date_trunc('day', now()) - interval '10 days' + interval '2 hours'",
      3: "date_trunc('hour', now()) - interval '3 days 00:40'",
      4: "date_trunc('hour', now()) - interval '3 days 00:20'",
      5: "date_trunc('hour', now()) - interval '3 days 02:30'",
      6: "now() - interval '1 hour 10 minutes'",
      7: "now() - interval '1 hour'",
    };
    for (const [v, when] of Object.entries(at))
      await su.query(
        `UPDATE project.drawing_version SET saved_at = ${when} WHERE project_id = $1 AND kind = $2 AND version = $3`,
        [project, kind, Number(v)],
      );
    await as("alice").put(`/api/projects/${project}/drawings/${kind}`, {
      doc: { counts: [], n: 9 },
      baseVersion: base,
    });
    const kept = (await versions(kind)).body.versions.map((v: { version: number }) => v.version);
    expect(kept).toEqual([9, 8, 7, 6, 5, 4, 2]);
    await su.end();
  });
});
