import type { NestExpressApplication } from "@nestjs/platform-express";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { AppConfig } from "../src/config/env";
import { RunQueue } from "../src/simulation/queue";
import { createApp, testConfig } from "./support/app";
import { startDatabase, type TestDatabase } from "./support/database";
import { cookieValue, signIn, startIdp, type TestIdp } from "./support/idp";

/** Integration: the scenario tag a simulation keeps, and the comments on a simulation run. */
describe("scenario tags and comments of simulation runs", () => {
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
      del: (path: string) => write(request(server).delete(path)).send({}),
    };
  };

  let project = "";
  const runs = (rest = "") => `/api/projects/${project}/simulation-runs${rest}`;

  /** A simulation of one date without rail or street lines, tagged as asked. */
  const simulation = (tag?: object | null) => ({
    kind: "simulation",
    network: null,
    params: {},
    plan: {
      mode: "date",
      day_types: Object.fromEntries(
        ["weekday", "saturday", "sunday", "holiday"].map((d) => [
          d,
          {
            from_s: 25200,
            to_s: 32400,
            per_day: {
              vehicle_km: 1,
              vehicle_hours: 1,
              passengers: null,
              energy_kwh: null,
              operating_cost: 1,
            },
          },
        ]),
      ),
      periods: [{ label: "2027-05-01", counts: { holiday: 1 }, share_of_year: 1 / 365 }],
      fixed_per_year: { operating_cost: null },
      currency: null,
    },
    simulation: {
      scope: { kind: "full" },
      checks: { max_capacity: false, ridership: false, street_peaks: false, conflicts: false },
      periods: [],
      street_peaks: [],
    },
    scenario: null,
    ...(tag !== undefined ? { tag } : {}),
  });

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
    for (const who of ["carol", "dave"]) await login(who);
    project = (await as("alice").post("/api/projects", { name: "Stages" })).body.project.id;
    for (const [who, role] of [
      ["carol", "commenter"],
      ["dave", "viewer"],
    ])
      await as("alice").post(`/api/projects/${project}/members`, { email: `${who}@example.org`, role });
    // No worker in these tests: the runs stay queued.
    vi.spyOn(app.get(RunQueue), "send").mockResolvedValue("00000000-0000-4000-8000-000000000001");
  }, 180_000);

  afterAll(async () => {
    vi.restoreAllMocks();
    await app?.close();
    await idp?.server.stop();
    await db?.container.stop();
  });

  it("keeps the first scenario as the tag of a project that made no scenarios, and none when none is sent", async () => {
    const tagged = await as("alice").post(runs(), simulation({ id: "default", name: "Scenario 1" }));
    expect(tagged.status).toBe(201);
    expect(tagged.body.run.tag).toEqual({ id: "default", name: "Scenario 1" });
    const untagged = await as("alice").post(runs(), simulation());
    expect(untagged.body.run.tag).toBeNull();
    expect((await as("alice").post(runs(), simulation({ id: "s2", name: "Phase 2" }))).status).toBe(400);
    await as("alice").del(runs(`/${tagged.body.run.id}`));
    await as("alice").del(runs(`/${untagged.body.run.id}`));
  });

  it("takes the scenario's name from the project's list, and keeps the tag when the scenario is renamed", async () => {
    const put = (doc: object, baseVersion: number | null) =>
      as("alice").put(`/api/projects/${project}/drawings/scenarios`, { doc, baseVersion });
    const saved = await put(
      {
        scenarios: [],
        list: [
          { id: "default", name: "Phase 1" },
          { id: "s2", name: "Phase 2" },
        ],
      },
      null,
    );
    expect(saved.status).toBe(200);
    expect((await as("alice").post(runs(), simulation({ id: "s9", name: "Nope" }))).status).toBe(400);
    const res = await as("alice").post(runs(), simulation({ id: "s2", name: "What the page said" }));
    expect(res.status).toBe(201);
    const id = res.body.run.id as string;
    expect(res.body.run.tag).toEqual({ id: "s2", name: "Phase 2" });
    await put(
      {
        scenarios: [],
        list: [
          { id: "default", name: "Phase 1" },
          { id: "s2", name: "Phase 2b" },
        ],
      },
      1,
    );
    // Listed and read with the tag it started with, also after Run again.
    const listed = (await as("dave").get(runs())).body.runs.find((r: { id: string }) => r.id === id);
    expect(listed.tag).toEqual({ id: "s2", name: "Phase 2" });
    await as("alice").post(runs(`/${id}/cancel`));
    expect((await as("alice").post(runs(`/${id}/rerun`))).body.run.tag).toEqual({
      id: "s2",
      name: "Phase 2",
    });
  });

  it("lets Commenters comment on a run, everyone read it, and deletes the threads with the run", async () => {
    const id = (await as("alice").post(runs(), simulation({ id: "default", name: "x" }))).body.run
      .id as string;
    const url = `/api/projects/${project}/comments`;
    const first = await as("carol").post(url, {
      objectType: "simulation-run",
      objectId: id,
      body: "Stage 1 looks short",
    });
    expect(first.status).toBe(201);
    expect(
      (
        await as("alice").post(url, {
          objectType: "simulation-run",
          objectId: id,
          parentId: first.body.comment.id,
          body: "Agreed",
        })
      ).status,
    ).toBe(201);
    expect(
      (await as("dave").post(url, { objectType: "simulation-run", objectId: id, body: "hi" })).status,
    ).toBe(403);
    const read = await as("dave").get(url);
    expect(read.body.comments.filter((c: { objectId: string }) => c.objectId === id)).toHaveLength(2);
    // Only runs the project has.
    for (const objectId of ["00000000-0000-4000-8000-000000000099", "not-a-run"])
      expect(
        (await as("carol").post(url, { objectType: "simulation-run", objectId, body: "?" })).status,
      ).toBe(400);
    // The run's id in capitals is the same run, and its threads still go with it.
    expect((await as("alice").del(runs(`/${id.toUpperCase()}`))).status).toBe(200);
    const after = await as("alice").get(url);
    expect(after.body.comments.filter((c: { objectId: string }) => c.objectId === id)).toHaveLength(0);
  });
});
