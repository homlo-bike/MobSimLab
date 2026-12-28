import { gzipSync } from "node:zlib";
import type { NestExpressApplication } from "@nestjs/platform-express";
import request from "supertest";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppConfig } from "../src/config/env";
import { JobQueue } from "../src/jobs/job-queue";
import { type ProjectActor, ProjectsService } from "../src/projects/projects.service";
import { RunQueue } from "../src/simulation/queue";
import {
  MAX_OPEN_RUNS_PER_USER,
  RESTARTED_WHILE_LOADING,
  RunsService,
  SIMULATION_STOPPED,
  WORKER_STOPPED,
} from "../src/simulation/runs.service";
import { createApp, testConfig } from "./support/app";
import { startDatabase, type TestDatabase } from "./support/database";
import { cookieValue, signIn, startIdp, type TestIdp } from "./support/idp";

/**
 * Integration: what the runs service does that the other run tests do not reach (pause and resume refusals, Run
 * again, a queue that cannot be reached, the sweep for runs whose street loading was lost, runs settled on read,
 * and every read held to the project's members). These pin its behaviour while it is split into
 * simulation/runs/.
 */
describe("runs service", () => {
  let db: TestDatabase;
  let idp: TestIdp;
  let app: NestExpressApplication;
  let config: AppConfig;
  let project = "";
  const browsers: Record<string, { cookie: string; csrf: string; id: string }> = {};

  async function login(sub: string): Promise<void> {
    const res = await signIn(app, idp, sub);
    const cookie = `msl_session=${cookieValue(res, "msl_session")}`;
    const me = (await request(app.getHttpServer()).get("/api/auth/me").set("Cookie", cookie)).body;
    browsers[sub] = { cookie, csrf: me.csrfToken, id: me.user.id };
  }

  const as = (sub: string) => {
    const b = browsers[sub];
    if (!b) throw new Error(`${sub} is not signed in`);
    const server = app.getHttpServer();
    return {
      get: (path: string) => request(server).get(path).set("Cookie", b.cookie),
      post: (path: string, body: object = {}) =>
        request(server)
          .post(path)
          .set("Cookie", b.cookie)
          .set("Origin", config.publicUrl.origin)
          .set("X-CSRF-Token", b.csrf)
          .send(body),
      put: (path: string, body: object) =>
        request(server)
          .put(path)
          .set("Cookie", b.cookie)
          .set("Origin", config.publicUrl.origin)
          .set("X-CSRF-Token", b.csrf)
          .send(body),
    };
  };

  const runs = () => `/api/projects/${project}/simulation-runs`;

  /** Purpose: a run saved straight into the database, as the worker or an earlier action left it. */
  async function insert(
    kind: string,
    status: string,
    over: { jobId?: string; network?: string; lines?: string; result?: string; by?: string } = {},
  ): Promise<string> {
    const su = await db.superuser();
    try {
      const { rows } = await su.query<{ id: string }>(
        `INSERT INTO simulation.run (project_id, kind, status, input, network, lines, result, job_id, created_by)
         VALUES ($1, $2, $3, '{}', $4, $5, $6, $7, $8) RETURNING id`,
        [
          project,
          kind,
          status,
          over.network ?? "example:metro",
          over.lines ?? (kind === "simulation" ? '{"road":null}' : ""),
          over.result ?? null,
          over.jobId ?? null,
          over.by ?? browsers.alice!.id,
        ],
      );
      return rows[0]!.id;
    } finally {
      await su.end();
    }
  }

  /** Purpose: run statements as the database superuser, and close the connection whatever happens. */
  async function superuser(work: (su: Awaited<ReturnType<TestDatabase["superuser"]>>) => Promise<void>) {
    const su = await db.superuser();
    try {
      await work(su);
    } finally {
      await su.end();
    }
  }

  async function row(id: string): Promise<Record<string, unknown>> {
    const su = await db.superuser();
    try {
      return (await su.query("SELECT * FROM simulation.run WHERE id = $1", [id])).rows[0];
    } finally {
      await su.end();
    }
  }

  async function clear(): Promise<void> {
    const su = await db.superuser();
    try {
      await su.query("DELETE FROM simulation.run WHERE project_id = $1", [project]);
    } finally {
      await su.end();
    }
  }

  const JOB = "00000000-0000-4000-8000-000000000001";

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
    await login("dave");
    project = (await as("alice").post("/api/projects", { name: "Runs", modes: ["metro"] })).body.project.id;
    await as("alice").post(`/api/projects/${project}/members`, { email: "bob@example.org", role: "viewer" });
  }, 180_000);

  // Every job the tests name is still waiting on the queue, unless a test says otherwise.
  beforeEach(() => {
    vi.spyOn(app.get(RunQueue), "states").mockImplementation(
      async (ids) => new Map(ids.map((i) => [i, "created" as const])),
    );
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await clear();
  });

  afterAll(async () => {
    await app?.close();
    await idp?.server.stop();
    await db?.container.stop();
  });

  it("lets only Owners and Editors start a run", async () => {
    const send = vi.spyOn(app.get(RunQueue), "send").mockResolvedValue(JOB);
    const body = {
      kind: "capacity",
      network: { kind: "example" },
      params: { from_s: 25200, to_s: 32400 },
      sweep: false,
    };
    // A Viewer and someone outside the project are refused before anything is saved or queued.
    expect((await as("bob").post(runs(), body)).status).toBe(403);
    expect((await as("dave").post(runs(), body)).status).toBe(404);
    expect(send).not.toHaveBeenCalled();
    const su = await db.superuser();
    try {
      expect((await su.query("SELECT 1 FROM simulation.run WHERE project_id = $1", [project])).rowCount).toBe(
        0,
      );
    } finally {
      await su.end();
    }
    // The Owner's same request starts the run.
    const started = await as("alice").post(runs(), body);
    expect(started.status).toBe(201);
    expect(started.body.run).toMatchObject({ kind: "capacity", status: "queued" });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("pauses only a simulation that is going, and cancels the job of a queued one", async () => {
    const cancel = vi.spyOn(app.get(RunQueue), "cancel").mockResolvedValue();
    const capacity = await insert("capacity", "queued");
    expect((await as("alice").post(`${runs()}/${capacity}/pause`)).status).toBe(400);
    const done = await insert("simulation", "done");
    expect((await as("alice").post(`${runs()}/${done}/pause`)).status).toBe(409);
    // Viewers cannot pause.
    const queued = await insert("simulation", "queued", { jobId: JOB });
    expect((await as("bob").post(`${runs()}/${queued}/pause`)).status).toBe(403);

    const paused = await as("alice").post(`${runs()}/${queued}/pause`);
    expect(paused.status).toBe(200);
    expect(paused.body.run).toMatchObject({ status: "paused" });
    expect(cancel).toHaveBeenCalledWith(JOB);

    // A running one is asked to pause at its next step.
    const running = await insert("simulation", "running", { jobId: JOB });
    const asked = await as("alice").post(`${runs()}/${running}/pause`);
    expect(asked.body.run).toMatchObject({ status: "running", pauseRequested: true });
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it("resumes only a paused simulation or one that failed, within the person's limit of open runs", async () => {
    const send = vi.spyOn(app.get(RunQueue), "send").mockResolvedValue(JOB);
    const done = await insert("simulation", "done");
    expect((await as("alice").post(`${runs()}/${done}/resume`)).status).toBe(409);
    const failedCapacity = await insert("capacity", "failed");
    expect((await as("alice").post(`${runs()}/${failedCapacity}/resume`)).status).toBe(409);

    const paused = await insert("simulation", "paused");
    await superuser(async (su) => {
      await su.query("UPDATE simulation.run SET cancel_requested = true, error = 'stopped' WHERE id = $1", [
        paused,
      ]);
    });
    const resumed = await as("alice").post(`${runs()}/${paused}/resume`);
    expect(resumed.status).toBe(200);
    expect(resumed.body.run).toMatchObject({ status: "queued", error: null, cancelRequested: false });
    expect(send).toHaveBeenCalledWith({ runId: paused });
    expect((await row(paused)).job_id).toBe(JOB);

    const failed = await insert("simulation", "failed");
    expect((await as("alice").post(`${runs()}/${failed}/resume`)).status).toBe(200);

    // At the limit, a paused simulation stays paused.
    const other = await insert("simulation", "paused");
    for (let i = 0; i < MAX_OPEN_RUNS_PER_USER; i++) await insert("capacity", "queued");
    const refused = await as("alice").post(`${runs()}/${other}/resume`);
    expect(refused.status).toBe(429);
    expect((await row(other)).status).toBe("paused");
  });

  it("runs again only a run that has ended, and clears what it found", async () => {
    const send = vi.spyOn(app.get(RunQueue), "send").mockResolvedValue(JOB);
    const running = await insert("capacity", "running", { jobId: JOB });
    expect((await as("alice").post(`${runs()}/${running}/rerun`)).status).toBe(409);
    expect((await as("bob").post(`${runs()}/${running}/rerun`)).status).toBe(403);

    const done = await insert("capacity", "done", { result: JSON.stringify({ verdict: "ok" }) });
    await superuser(async (su) => {
      await su.query(
        "INSERT INTO simulation.run_file (run_id, name, media_type, content) VALUES ($1, 'a.csv', 'text/csv', 'x')",
        [done],
      );
    });
    const again = await as("alice").post(`${runs()}/${done}/rerun`);
    expect(again.status).toBe(200);
    expect(again.body.run).toMatchObject({ status: "queued", verdict: null, error: null });
    expect(send).toHaveBeenCalledWith({ runId: done });
    const r = await row(done);
    expect(r.result).toBeNull();
    expect(r.job_id).toBe(JOB);
    expect((await as("alice").get(`${runs()}/${done}/files/a.csv`)).status).toBe(404);
  });

  it("fails a run, and answers 503, when the worker queue cannot be reached", async () => {
    vi.spyOn(app.get(RunQueue), "send").mockRejectedValue(new Error("connection refused"));
    const done = await insert("capacity", "done");
    expect((await as("alice").post(`${runs()}/${done}/rerun`)).status).toBe(503);
    expect(await row(done)).toMatchObject({
      status: "failed",
      error: "the run could not be queued; try again in a moment",
    });
  });

  it("fails a run waiting for its streets with no job only when two sweeps in a row find it so", async () => {
    const jobs = app.get(JobQueue);
    const pending = new Set<string>();
    vi.spyOn(jobs, "pending").mockImplementation(async (_q, which) => pending.has(which as string));
    const service = app.get(RunsService) as unknown as { failLost(): Promise<void> };
    const lost = await insert("road", "queued", { network: "{}", lines: "{}" });
    const loading = await insert("road", "queued", { network: "{}", lines: "{}" });
    pending.add(loading);

    await service.failLost();
    expect((await row(lost)).status).toBe("queued");
    // A run whose job turns up meanwhile is left alone.
    const late = await insert("demand", "queued", { network: "{}", lines: "{}" });
    await service.failLost();
    expect(await row(lost)).toMatchObject({ status: "failed", error: RESTARTED_WHILE_LOADING });
    expect((await row(loading)).status).toBe("queued");
    expect((await row(late)).status).toBe("queued");
    pending.add(late);
    await service.failLost();
    expect((await row(late)).status).toBe("queued");
  });

  it("settles on read a run whose job ended without it, and leaves one whose job goes on", async () => {
    const states = vi.spyOn(app.get(RunQueue), "states");
    const going = await insert("capacity", "running", { jobId: "00000000-0000-4000-8000-00000000000a" });
    const lost = await insert("capacity", "queued", { jobId: "00000000-0000-4000-8000-00000000000b" });
    const sim = await insert("simulation", "running", { jobId: "00000000-0000-4000-8000-00000000000c" });
    // A completed job settled its run; one read in the instant between the two writes is left as it is.
    const settling = await insert("capacity", "running", { jobId: "00000000-0000-4000-8000-00000000000d" });
    // The queue cannot be read: nothing is settled.
    states.mockRejectedValueOnce(new Error("down"));
    expect((await as("alice").get(runs())).body.runs.map((r: { status: string }) => r.status).sort()).toEqual(
      ["queued", "running", "running", "running"],
    );
    states.mockResolvedValue(
      new Map([
        ["00000000-0000-4000-8000-00000000000a", "active"],
        ["00000000-0000-4000-8000-00000000000b", "failed"],
        ["00000000-0000-4000-8000-00000000000c", "failed"],
        ["00000000-0000-4000-8000-00000000000d", "completed"],
      ]),
    );
    const list = (await as("bob").get(runs())).body.runs as { id: string; status: string; error: string }[];
    const byId = new Map(list.map((r) => [r.id, r]));
    expect(byId.get(going)).toMatchObject({ status: "running" });
    expect(byId.get(settling)).toMatchObject({ status: "running", error: null });
    expect(byId.get(lost)).toMatchObject({ status: "failed", error: WORKER_STOPPED });
    expect(byId.get(sim)).toMatchObject({ status: "paused", error: SIMULATION_STOPPED });
    expect(await row(lost)).toMatchObject({ status: "failed", error: WORKER_STOPPED });
    expect(await row(sim)).toMatchObject({ status: "paused", error: SIMULATION_STOPPED });
  });

  it("lets every member read the project's runs, and no one else", async () => {
    // A simulation with every part a read route serves, and a road run for its scenario: a member gets each of
    // them, so the outsider's 404 can only come from the membership check.
    const id = await insert("simulation", "done", { network: JSON.stringify({ rail: '{"nodes":[]}' }) });
    const road = await insert("road", "done", { network: "{}", lines: "{}" });
    await superuser(async (su) => {
      await su.query(
        "INSERT INTO simulation.run_file (run_id, name, media_type, content) VALUES ($1, 'a.csv', 'text/csv', 'x')",
        [id],
      );
      await su.query("INSERT INTO simulation.run_replay (run_id, data) VALUES ($1, $2)", [
        id,
        gzipSync("{}"),
      ]);
      await su.query("INSERT INTO simulation.run_replay_part (run_id, part, data) VALUES ($1, $2, $3)", [
        id,
        "movement-weekday",
        gzipSync("{}"),
      ]);
    });
    expect((await as("bob").get(runs())).body.runs).toHaveLength(2);
    expect((await as("bob").get(`${runs()}/${id}`)).body.run).toMatchObject({ id, status: "done" });

    const paths = [
      runs(),
      `${runs()}/${id}`,
      `${runs()}/${id}/files/a.csv`,
      `${runs()}/${id}/replay`,
      `${runs()}/${id}/parts/movement-weekday`,
      `${runs()}/${id}/topology`,
      `${runs()}/${road}/scenario`,
      `${runs()}/line-design/basis`,
    ];
    for (const path of paths) expect((await as("bob").get(path)).status, path).toBe(200);
    for (const path of paths) expect((await as("dave").get(path)).status, path).toBe(404);

    const service = app.get(RunsService);
    const dave: ProjectActor = { userId: browsers.dave!.id, role: "user", ipHash: null, requestId: null };
    const refused = async (call: Promise<unknown>) =>
      expect(
        await call.then(
          () => 200,
          (e: { status?: number }) => e.status,
        ),
      ).toBe(404);
    await refused(service.statuses(dave, project, [id]));
    await refused(service.fileList(dave, project, id));
    // The latest ridership refuses before it reads the project's scenarios (which would refuse too, later).
    const drawings = vi.spyOn(app.get(ProjectsService), "drawings");
    await refused(service.latestRidership(dave, project));
    expect(drawings).not.toHaveBeenCalled();
    await refused(service.designBasis(dave, project));
  });
});
