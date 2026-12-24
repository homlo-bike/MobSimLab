import type { NestExpressApplication } from "@nestjs/platform-express";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { AppConfig } from "../src/config/env";
import { RunQueue } from "../src/simulation/queue";
import { createApp, testConfig } from "./support/app";
import { startDatabase, type TestDatabase } from "./support/database";
import { cookieValue, signIn, startIdp, type TestIdp } from "./support/idp";

/**
 * Integration: cancelling a run that a worker takes at the same moment. The run is read under its row lock, so a
 * run the worker has taken keeps its job and is left to the worker, which settles it as cancelled. Read without
 * the lock, its job was cancelled under the worker and the run then read as failed (CI, 24 Dec).
 */
describe("cancelling a run while a worker takes it", () => {
  let db: TestDatabase;
  let idp: TestIdp;
  let app: NestExpressApplication;
  let config: AppConfig;
  let cookie = "";
  let csrf = "";
  let project = "";
  const JOB = "00000000-0000-4000-8000-000000000001";
  const runs = (rest = "") => `/api/projects/${project}/simulation-runs${rest}`;
  const post = (path: string, body: object = {}) =>
    request(app.getHttpServer())
      .post(path)
      .set("Cookie", cookie)
      .set("Origin", config.publicUrl.origin)
      .set("X-CSRF-Token", csrf)
      .send(body);
  const capacity = {
    kind: "capacity",
    network: { kind: "example" },
    params: { from_s: 25200, to_s: 32400 },
    sweep: false,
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
    const res = await signIn(app, idp, "alice");
    cookie = `msl_session=${cookieValue(res, "msl_session")}`;
    csrf = (await request(app.getHttpServer()).get("/api/auth/me").set("Cookie", cookie)).body.csrfToken;
    await post("/api/setup/finish");
    project = (await post("/api/projects", { name: "Cancel", modes: ["metro"] })).body.project.id;
    // No worker in these tests: the test takes the run as a worker would, and the job stays active.
    const queue = app.get(RunQueue);
    vi.spyOn(queue, "send").mockResolvedValue(JOB);
    vi.spyOn(queue, "states").mockImplementation(
      async (ids) => new Map(ids.map((i) => [i, "active" as const])),
    );
  }, 180_000);

  afterAll(async () => {
    vi.restoreAllMocks();
    await app?.close();
    await idp?.server.stop();
    await db?.container.stop();
  });

  it("cancels a queued run and its job", async () => {
    const cancel = vi.spyOn(app.get(RunQueue), "cancel").mockResolvedValue();
    const id = (await post(runs(), capacity)).body.run.id as string;
    const res = await post(runs(`/${id}/cancel`));
    expect(res.body.run.status).toBe("cancelled");
    expect(cancel).toHaveBeenCalledWith(JOB);
    cancel.mockRestore();
  });

  it("leaves the job of a run the worker took while the cancel waited for it", async () => {
    const cancel = vi.spyOn(app.get(RunQueue), "cancel").mockResolvedValue();
    const id = (await post(runs(), capacity)).body.run.id as string;
    const su = await db.superuser();
    try {
      // The worker's take (worker runner.py TAKE) holds the run's row when the cancel comes in.
      await su.query("BEGIN");
      await su.query(`UPDATE simulation.run SET status = 'running', started_at = now() WHERE id = $1`, [id]);
      const cancelling = post(runs(`/${id}/cancel`)).then((r) => r);
      // Let the worker's take go only once the cancel is waiting for the row, however slow the machine.
      const watch = await db.superuser();
      let waited = false;
      try {
        for (let i = 0; i < 200; i++) {
          const w = await watch.query(
            `SELECT count(*)::int AS n FROM pg_stat_activity
             WHERE wait_event_type = 'Lock' AND query ILIKE '%simulation%run%' AND pid <> $1`,
            [(await su.query("SELECT pg_backend_pid() AS pid")).rows[0].pid],
          );
          if (w.rows[0].n > 0) {
            waited = true;
            break;
          }
          await new Promise((r) => setTimeout(r, 50));
        }
      } finally {
        await watch.end();
      }
      expect(waited).toBe(true);
      await su.query("COMMIT");
      const res = await cancelling;
      expect(res.status).toBe(200);
      // Still the worker's: running, asked to stop, and its job not cancelled under it.
      expect(res.body.run.status).toBe("running");
      expect(cancel).not.toHaveBeenCalled();
      const row = await su.query(`SELECT status, cancel_requested FROM simulation.run WHERE id = $1`, [id]);
      expect(row.rows[0]).toEqual({ status: "running", cancel_requested: true });
    } finally {
      await su.query("ROLLBACK").catch(() => undefined);
      await su.end();
      cancel.mockRestore();
    }
  });
});
