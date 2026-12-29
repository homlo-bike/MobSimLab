import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { NestExpressApplication } from "@nestjs/platform-express";
import type { Client } from "pg";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AppConfig } from "../src/config/env";
import { DATABASE, type Database } from "../src/db/database";
import { deleteEndedSessions, purgeBinnedProjects } from "../src/projects/upkeep";
import { createApp, testConfig } from "./support/app";
import { startDatabase, type TestDatabase } from "./support/database";
import { cookieValue, signIn, startIdp, type TestIdp } from "./support/idp";

/** Integration: the hourly upkeep removes projects 30 days in the bin and sign-in sessions that ended. */
describe("storage upkeep", () => {
  let db: TestDatabase;
  let su: Client;
  let idp: TestIdp;
  let app: NestExpressApplication;
  let config: AppConfig;
  let dir = "";
  let browser = { cookie: "", csrf: "", id: "" };

  const write = (r: request.Test) =>
    r.set("Cookie", browser.cookie).set("Origin", config.publicUrl.origin).set("X-CSRF-Token", browser.csrf);
  const server = () => app.getHttpServer();

  /** Purpose: a new project, moved to the bin `daysAgo` days ago (null: not deleted), with a file on disk. */
  async function project(name: string, daysAgo: number | null): Promise<string> {
    const id = (await write(request(server()).post("/api/projects")).send({ name })).body.project
      .id as string;
    await mkdir(join(dir, id), { recursive: true });
    await writeFile(join(dir, id, "area-x.osm.pbf"), "pbf");
    if (daysAgo !== null) {
      expect(
        (await write(request(server()).delete(`/api/projects/${id}`)).send({ confirmName: name })).status,
      ).toBe(200);
      await su.query(
        "UPDATE project.project SET deleted_at = now() - make_interval(days => $2) WHERE id = $1",
        [id, daysAgo],
      );
    }
    return id;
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
    const res = await signIn(app, idp, "alice");
    const cookie = `msl_session=${cookieValue(res, "msl_session")}`;
    const me = (await request(server()).get("/api/auth/me").set("Cookie", cookie)).body;
    browser = { cookie, csrf: me.csrfToken, id: me.user.id };
    await write(request(server()).post("/api/setup/finish")).send({});
    dir = await mkdtemp(join(tmpdir(), "msl-upkeep-"));
  }, 180_000);

  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
    await su?.end();
    await app?.close();
    await idp?.server.stop();
    await db?.container.stop();
  });

  it("removes projects in the bin for more than 30 days, with what belongs to them, and keeps the rest", async () => {
    const old = await project("Old", 31);
    const recent = await project("Recent", 10);
    const live = await project("Live", null);
    await su.query(
      "INSERT INTO agent.chat_message (project_id, user_id, author, body) VALUES ($1, $2, 'person', 'hi')",
      [old, browser.id],
    );
    const purged = await purgeBinnedProjects(app.get<Database>(DATABASE), (id) => join(dir, id));
    expect(purged).toEqual({ removed: [old], leftFolders: [] });
    const { rows } = await su.query<{ id: string }>("SELECT id FROM project.project ORDER BY name");
    expect(rows.map((r) => r.id).sort()).toEqual([live, recent].sort());
    expect((await su.query("SELECT 1 FROM agent.chat_message WHERE project_id = $1", [old])).rowCount).toBe(
      0,
    );
    expect(existsSync(join(dir, old))).toBe(false);
    expect(existsSync(join(dir, recent, "area-x.osm.pbf"))).toBe(true);
    expect(existsSync(join(dir, live, "area-x.osm.pbf"))).toBe(true);
    // The person still uses the app as before.
    expect((await request(server()).get("/api/projects").set("Cookie", browser.cookie)).status).toBe(200);
  });

  it("leaves a project that is restored while the purge waits for its row", async () => {
    const back = await project("Back", 31);
    // A restore under way: the row is taken out of the bin and locked until the transaction commits.
    await su.query("BEGIN");
    await su.query("UPDATE project.project SET deleted_at = NULL WHERE id = $1", [back]);
    const purging = purgeBinnedProjects(app.get<Database>(DATABASE), (id) => join(dir, id));
    // Wait until the purge is blocked on that row, so it read the project as binned before the restore committed.
    const watch = await db.superuser();
    let waited = false;
    try {
      for (let i = 0; i < 100 && !waited; i++) {
        const { rows } = await watch.query<{ n: number }>(
          "SELECT count(*)::int AS n FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND query LIKE '%DELETE FROM project.project%'",
        );
        waited = Boolean(rows[0]?.n);
        if (!waited) await new Promise((r) => setTimeout(r, 50));
      }
    } finally {
      await watch.end();
    }
    await su.query("COMMIT");
    // The purge did read the project as binned and wait for it, so this proves the check on the row itself.
    expect(waited).toBe(true);
    expect((await purging).removed).toEqual([]);
    expect((await su.query("SELECT 1 FROM project.project WHERE id = $1", [back])).rowCount).toBe(1);
    expect(existsSync(join(dir, back, "area-x.osm.pbf"))).toBe(true);
  });

  it("deletes sign-in sessions that ended more than a day ago, never one still in use", async () => {
    const add = (hash: string, idle: string, absolute: string, revoked: string | null) =>
      su.query(
        `INSERT INTO iam.session (token_hash, user_id, idle_expires_at, absolute_expires_at, revoked_at)
         VALUES (decode($1, 'hex'), $2, now() + $3::interval, now() + $4::interval, now() + $5::interval)`,
        [hash, browser.id, idle, absolute, revoked],
      );
    await add("aa", "-2 days", "5 days", null); // idle long ago
    await add("bb", "1 hour", "-2 days", null); // past its absolute limit
    await add("cc", "1 hour", "5 days", "-2 days"); // signed out
    await add("dd", "-1 hour", "5 days", null); // ended only an hour ago: kept a while
    await add("ee", "1 hour", "5 days", null); // in use
    expect(await deleteEndedSessions(app.get<Database>(DATABASE))).toBe(3);
    const { rows } = await su.query<{ h: string }>(
      "SELECT encode(token_hash, 'hex') AS h FROM iam.session WHERE length(token_hash) = 1 ORDER BY 1",
    );
    expect(rows.map((r) => r.h)).toEqual(["dd", "ee"]);
    // The signed-in browser's own session is still valid.
    expect((await request(server()).get("/api/auth/me").set("Cookie", browser.cookie)).body.user.id).toBe(
      browser.id,
    );
  });
});
