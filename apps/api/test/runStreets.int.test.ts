import { createHash } from "node:crypto";
import { gunzipSync, gzipSync } from "node:zlib";
import type { NestExpressApplication } from "@nestjs/platform-express";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { AppConfig } from "../src/config/env";
import { RunQueue } from "../src/simulation/queue";
import { roadTiles } from "../src/simulation/road";
import { RunsService } from "../src/simulation/runs.service";
import { StreetNetworkService } from "../src/street-network/street-network.service";
import { createApp, testConfig } from "./support/app";
import { startDatabase, type TestDatabase } from "./support/database";
import { cookieValue, signIn, startIdp, type TestIdp } from "./support/idp";

/**
 * Integration: a simulation that runs the street peaks loads its street tiles in the API before it is queued.
 * Pausing and resuming it while they load must not load them twice and queue it twice (code review 21 Dec, D4).
 */
describe("simulation street tiles loading", () => {
  let db: TestDatabase;
  let idp: TestIdp;
  let app: NestExpressApplication;
  let config: AppConfig;
  let alice = { cookie: "", csrf: "", id: "" };

  const post = (path: string) =>
    request(app.getHttpServer())
      .post(path)
      .set("Cookie", alice.cookie)
      .set("Origin", config.publicUrl.origin)
      .set("X-CSRF-Token", alice.csrf)
      .send({});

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
    const cookie = `msl_session=${cookieValue(res, "msl_session")}`;
    const me = (await request(app.getHttpServer()).get("/api/auth/me").set("Cookie", cookie)).body;
    alice = { cookie, csrf: me.csrfToken, id: me.user.id };
    await post("/api/setup/finish");
  }, 180_000);

  afterAll(async () => {
    vi.restoreAllMocks();
    await app?.close();
    await idp?.server.stop();
    await db?.container.stop();
  });

  it("loads the tiles once and queues the run once when it is paused and resumed meanwhile", async () => {
    const project = (
      await request(app.getHttpServer())
        .post("/api/projects")
        .set("Cookie", alice.cookie)
        .set("Origin", config.publicUrl.origin)
        .set("X-CSRF-Token", alice.csrf)
        .send({ name: "Streets", modes: ["bus"] })
    ).body.project.id as string;
    // A simulation with one street line, saved before its tiles are loaded.
    const road = { lines: [{ legs: [{ coords: [[8.54, 47.37]] }] }], depots: [] };
    const su = await db.superuser();
    const { rows } = await su.query(
      `INSERT INTO simulation.run (project_id, kind, input, network, lines, created_by)
       VALUES ($1, 'simulation', '{}', '{"rail":null}', $2, $3) RETURNING id`,
      [project, JSON.stringify({ road }), alice.id],
    );
    const id = rows[0].id as string;

    // The tiles load only when the test lets them.
    let release!: () => void;
    const gate = new Promise<void>((ok) => (release = ok));
    const tile = vi.spyOn(app.get(StreetNetworkService), "tile").mockImplementation(async () => {
      await gate;
      return '<?xml version="1.0"?><osm version="0.6"></osm>';
    });
    const send = vi
      .spyOn(app.get(RunQueue), "send")
      .mockResolvedValue("00000000-0000-4000-8000-000000000001");
    const runs = app.get(RunsService) as unknown as {
      requeue(projectId: string, runId: string): Promise<void>;
    };
    await runs.requeue(project, id);

    expect((await post(`/api/projects/${project}/simulation-runs/${id}/pause`)).status).toBe(200);
    expect((await post(`/api/projects/${project}/simulation-runs/${id}/resume`)).status).toBe(200);
    release();
    // Wait for the first queueing, then long enough for a second one to show.
    for (let i = 0; i < 100 && !send.mock.calls.length; i++) await new Promise((ok) => setTimeout(ok, 50));
    await new Promise((ok) => setTimeout(ok, 1000));

    // Queued once, with its tiles.
    expect(send).toHaveBeenCalledTimes(1);
    const run = await su.query(
      `SELECT r.status, r.network, t.data FROM simulation.run r
       JOIN simulation.street_tiles t ON t.id = r.tiles_id WHERE r.id = $1`,
      [id],
    );
    expect(run.rows[0].status).toBe("queued");
    // The tiles are kept once per distinct set, not in the network (db/migrations/0061).
    expect(JSON.parse(run.rows[0].network)).toMatchObject({ rail: null });
    expect(JSON.parse(run.rows[0].network)).not.toHaveProperty("tiles_gz");
    expect(JSON.parse(gunzipSync(run.rows[0].data as Buffer).toString())).toEqual(expect.any(Array));
    expect(tile).toHaveBeenCalled();
    await su.end();
  });

  it("queues a road run whose streets are loaded again without loading them, on Run again", async () => {
    const project = (
      await request(app.getHttpServer())
        .post("/api/projects")
        .set("Cookie", alice.cookie)
        .set("Origin", config.publicUrl.origin)
        .set("X-CSRF-Token", alice.csrf)
        .send({ name: "Road again", modes: ["bus"] })
    ).body.project.id as string;
    // A road run whose streets are loaded: its network is "{}", its tiles are a shared set (0061).
    const road = { lines: [{ legs: [{ coords: [[8.54, 47.37]] }] }], depots: [] };
    const tiles = gzipSync(JSON.stringify(['<?xml version="1.0"?><osm version="0.6"></osm>']));
    const tilesId = createHash("sha256").update(tiles).digest("hex");
    const su = await db.superuser();
    await su.query(`INSERT INTO simulation.street_tiles (id, data) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [
      tilesId,
      tiles,
    ]);
    const { rows } = await su.query(
      `INSERT INTO simulation.run (project_id, kind, input, network, lines, created_by, tiles_id)
       VALUES ($1, 'road', '{}', '{}', $2, $3, $4) RETURNING id`,
      [project, JSON.stringify(road), alice.id, tilesId],
    );
    const id = rows[0].id as string;
    const tile = vi.spyOn(app.get(StreetNetworkService), "tile");
    tile.mockClear();
    const send = vi
      .spyOn(app.get(RunQueue), "send")
      .mockResolvedValue("00000000-0000-4000-8000-000000000003");
    send.mockClear();
    const runs = app.get(RunsService) as unknown as {
      requeue(projectId: string, runId: string): Promise<void>;
    };
    await runs.requeue(project, id);

    // Queued straight away with the streets it has; none loaded again.
    expect(send).toHaveBeenCalledTimes(1);
    expect(tile).not.toHaveBeenCalled();
    const run = await su.query(`SELECT status, job_id, tiles_id FROM simulation.run WHERE id = $1`, [id]);
    expect(run.rows[0]).toMatchObject({
      status: "queued",
      job_id: "00000000-0000-4000-8000-000000000003",
      tiles_id: tilesId,
    });
    await su.end();
  });

  it("runs a simulation without its Ridership step when a zone's streets cannot load", async () => {
    const project = (
      await request(app.getHttpServer())
        .post("/api/projects")
        .set("Cookie", alice.cookie)
        .set("Origin", config.publicUrl.origin)
        .set("X-CSRF-Token", alice.csrf)
        .send({ name: "Zones", modes: ["bus"] })
    ).body.project.id as string;
    // One street line in one city, and a demand zone far from it.
    const road = { lines: [{ legs: [{ coords: [[8.54, 47.37]] }] }], depots: [] };
    const demand = JSON.stringify({ version: 1, zones: [{ id: "z0", centroid: [9.4, 47.0] }] });
    const su = await db.superuser();
    const { rows } = await su.query(
      `INSERT INTO simulation.run (project_id, kind, input, network, lines, created_by)
       VALUES ($1, 'simulation', $2, '{"rail":null}', $3, $4) RETURNING id`,
      [
        project,
        JSON.stringify({ demand: { values: {}, quick: true } }),
        JSON.stringify({ road, demand }),
        alice.id,
      ],
    );
    const id = rows[0].id as string;
    const roadTileList = roadTiles(road as never).map(([x, y]) => `${x}/${y}`);
    vi.spyOn(app.get(StreetNetworkService), "tile").mockImplementation(async (x: number, y: number) => {
      if (!roadTileList.includes(`${x}/${y}`)) throw new Error("timed out");
      return '<?xml version="1.0"?><osm version="0.6"></osm>';
    });
    const send = vi
      .spyOn(app.get(RunQueue), "send")
      .mockResolvedValue("00000000-0000-4000-8000-000000000002");
    send.mockClear();
    const runs = app.get(RunsService) as unknown as {
      requeue(projectId: string, runId: string): Promise<void>;
    };
    await runs.requeue(project, id);
    for (let i = 0; i < 100 && !send.mock.calls.length; i++) await new Promise((ok) => setTimeout(ok, 50));

    // Queued with the street line's tiles alone, and the note that says why there is no Ridership step.
    expect(send).toHaveBeenCalledTimes(1);
    const run = await su.query(
      `SELECT r.status, r.input, r.lines, t.data FROM simulation.run r
       JOIN simulation.street_tiles t ON t.id = r.tiles_id WHERE r.id = $1`,
      [id],
    );
    expect(run.rows[0].status).toBe("queued");
    const tiles = JSON.parse(gunzipSync(run.rows[0].data as Buffer).toString()) as string[];
    expect(tiles).toHaveLength(roadTileList.length);
    expect(JSON.parse(run.rows[0].lines)).not.toHaveProperty("demand");
    expect(run.rows[0].input).toEqual({
      ridershipNote: "the streets of the demand model's zones could not be loaded",
    });
    await su.end();
  });

  it("takes the riders of the latest full simulation with a Ridership step as the project's", async () => {
    const project = (
      await request(app.getHttpServer())
        .post("/api/projects")
        .set("Cookie", alice.cookie)
        .set("Origin", config.publicUrl.origin)
        .set("X-CSRF-Token", alice.csrf)
        .send({ name: "Riders", modes: ["bus"] })
    ).body.project.id as string;
    const su = await db.superuser();
    const saved = async (
      scope: string,
      finished: string,
      riders: number | null,
      tag: string | null = "default",
    ) => {
      const { rows } = await su.query(
        `INSERT INTO simulation.run (project_id, kind, status, input, network, lines, created_by, finished_at)
         VALUES ($1, 'simulation', 'done', $2, '{}', '{}', $3, $4) RETURNING id`,
        [
          project,
          JSON.stringify({
            simulation: { scope: { kind: scope }, checks: { ridership: true } },
            ...(tag ? { tag: { id: tag, name: tag } } : {}),
          }),
          alice.id,
          finished,
        ],
      );
      const id = rows[0].id as string;
      if (riders !== null)
        await su.query(
          `INSERT INTO simulation.run_replay_part (run_id, part, data) VALUES ($1, 'ridership-result', $2)`,
          [id, gzipSync(JSON.stringify({ totals: { trips: riders }, transit: { lines: [] }, zones: [] }))],
        );
      return id;
    };
    const runs = app.get(RunsService);
    const actor = { userId: alice.id } as never;
    expect(await runs.latestRidership(actor, project)).toBeNull();
    const full = await saved("full", "2026-12-01T10:00:00Z", 100);
    // A later test of one period, and a later full simulation without riders, leave it as it is.
    await saved("period", "2026-12-02T10:00:00Z", 5);
    await saved("full", "2026-12-03T10:00:00Z", null);
    // A part that cannot be read is passed over.
    const broken = await saved("full", "2026-12-04T10:00:00Z", null);
    await su.query(
      `INSERT INTO simulation.run_replay_part (run_id, part, data) VALUES ($1, 'ridership-result', $2)`,
      [broken, Buffer.from("not gzip")],
    );
    expect(await runs.latestRidership(actor, project)).toEqual({
      id: full,
      finishedAt: "2026-12-01T10:00:00.000Z",
      status: "done",
      result: { totals: { trips: 100 }, transit: { lines: [] }, zones: [] },
      scenario: "default",
      chosen: false,
      drawings: null,
    });
    // Later simulations of another scenario, or from before runs had tags, leave it as it is.
    const s2 = await saved("full", "2026-12-05T10:00:00Z", 200, "s2");
    await saved("full", "2026-12-06T10:00:00Z", 300, null);
    expect((await runs.latestRidership(actor, project))?.id).toBe(full);
    // Another scenario's own run, asked for by the scenario (the scenario comparison), with the version of each
    // saved part its run record kept.
    expect((await runs.latestRidership(actor, project, "s2"))?.id).toBe(s2);
    expect(await runs.latestRidership(actor, project, "s3")).toBeNull();
    await su.query(`UPDATE simulation.run SET input = input || $2 WHERE id = $1`, [
      s2,
      JSON.stringify({
        record: {
          app_version: "test",
          drawings: [
            { kind: "railway", version: 3, saved_at: null },
            { kind: "odd", version: "x", saved_at: null },
          ],
          preferences: null,
        },
      }),
    ]);
    expect(await runs.latestRidership(actor, project, "s2")).toMatchObject({
      id: s2,
      scenario: "s2",
      drawings: [{ kind: "railway", version: 3 }],
    });
    // A run chosen in Sim Lab as the base scenario's source is read first, also when a newer one has riders.
    const older = await saved("full", "2026-11-20T10:00:00Z", 50);
    const newer = await saved("full", "2026-12-07T10:00:00Z", 400);
    const choose = (source: unknown) =>
      su.query(
        `INSERT INTO project.drawing (project_id, kind, schema_version, doc, version)
         VALUES ($1, 'scenarios', 1, $2, 1) ON CONFLICT (project_id, kind) DO UPDATE SET doc = EXCLUDED.doc`,
        [project, JSON.stringify({ base: "default", list: [{ id: "default", name: "Base", source }] })],
      );
    expect((await runs.latestRidership(actor, project))?.id).toBe(newer);
    await choose(older);
    expect(await runs.latestRidership(actor, project)).toMatchObject({ id: older, chosen: true });
    // A chosen run without riders, of another scenario, or that is not a run id: the newest instead.
    await choose(broken);
    expect((await runs.latestRidership(actor, project))?.id).toBe(newer);
    await choose("not a run");
    expect((await runs.latestRidership(actor, project))?.id).toBe(newer);
    const other = await saved("full", "2026-12-08T10:00:00Z", 500, "s2");
    await choose(other);
    expect((await runs.latestRidership(actor, project))?.id).toBe(newer);
    expect((await runs.latestRidership(actor, project, "s2"))?.id).toBe(other);
    // The chosen run does not count among the three newest read after it (code review of PR 1062): with it and
    // the two next newest without riders, the next one with riders is still found, as the page finds it.
    await saved("full", "2026-12-09T10:00:00Z", null);
    await saved("full", "2026-12-10T10:00:00Z", null);
    await choose(await saved("full", "2026-12-11T10:00:00Z", null));
    expect((await runs.latestRidership(actor, project))?.id).toBe(newer);
    // Every member reads it as a part of the simulation.
    const part = await request(app.getHttpServer())
      .get(`/api/projects/${project}/simulation-runs/${older}/parts/ridership-result`)
      .set("Cookie", alice.cookie);
    expect(part.status).toBe(200);
    expect(part.body).toEqual({ totals: { trips: 50 }, transit: { lines: [] }, zones: [] });
    await su.end();
  });

  it("designs lines from a full simulation that kept the demand model's trips, and says when one did not", async () => {
    const project = (
      await request(app.getHttpServer())
        .post("/api/projects")
        .set("Cookie", alice.cookie)
        .set("Origin", config.publicUrl.origin)
        .set("X-CSRF-Token", alice.csrf)
        .send({ name: "Design", modes: ["bus"] })
    ).body.project.id as string;
    const su = await db.superuser();
    const simulation = async (status: string, trips: boolean) => {
      const { rows } = await su.query(
        `INSERT INTO simulation.run (project_id, kind, status, input, network, lines, created_by, finished_at)
         VALUES ($1, 'simulation', $2, $3, '{}', '{}', $4, now()) RETURNING id`,
        [
          project,
          status,
          JSON.stringify({ simulation: { scope: { kind: "full" }, checks: { ridership: true } } }),
          alice.id,
        ],
      );
      const id = rows[0].id as string;
      if (trips)
        await su.query(
          `INSERT INTO simulation.run_file (run_id, name, media_type, content) VALUES ($1, 'od.omx', 'application/x-hdf5', $2)`,
          [id, Buffer.from("omx")],
        );
      return id;
    };
    const design = (id: string) =>
      request(app.getHttpServer())
        .post(`/api/projects/${project}/simulation-runs`)
        .set("Cookie", alice.cookie)
        .set("Origin", config.publicUrl.origin)
        .set("X-CSRF-Token", alice.csrf)
        .send({ kind: "line_design", params: { demandRunId: id, fleetLimit: 10 } });
    const basis = async () =>
      (
        await request(app.getHttpServer())
          .get(`/api/projects/${project}/simulation-runs/line-design/basis`)
          .set("Cookie", alice.cookie)
      ).body.basis;
    expect(await basis()).toBeNull();
    const { rows: demand } = await su.query(
      `INSERT INTO simulation.run (project_id, kind, status, input, network, lines, created_by, finished_at)
       VALUES ($1, 'demand', 'done', '{}', '{}', '', $2, '2026-11-01T10:00:00Z') RETURNING id`,
      [project, alice.id],
    );
    await su.query(
      `INSERT INTO simulation.run_file (run_id, name, media_type, content) VALUES ($1, 'od.omx', 'application/x-hdf5', $2)`,
      [demand[0].id, Buffer.from("omx")],
    );
    // A demand run until a full simulation keeps its trips; a simulation that kept none is passed over.
    expect(await basis()).toMatchObject({ id: demand[0].id, kind: "demand" });
    const kept = await simulation("done", true);
    await simulation("done", false);
    expect(await basis()).toMatchObject({ id: kept, kind: "simulation" });
    const started = await design(kept);
    expect(started.status).toBe(201);
    expect(started.body.run.network).toEqual({ kind: "line_design", demandRunId: kept });
    const without = await design(await simulation("done", false));
    expect(without.status).toBe(400);
    expect(without.body.message).toMatch(/kept no demand model trips/);
    const running = await design(await simulation("running", false));
    expect(running.status).toBe(400);
    expect(running.body.message).toMatch(/simulation has not finished/);
    const other = await design("00000000-0000-4000-8000-000000000099");
    expect(other.status).toBe(404);
    await su.end();
  });
});
