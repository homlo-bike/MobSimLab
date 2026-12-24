import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { Test, type TestingModule } from "@nestjs/testing";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AppConfig } from "../src/config/env";
import { GhslClient } from "../src/gateway/ghsl.client";
import { HrslClient } from "../src/gateway/hrsl.client";
import { JobsModule } from "../src/jobs/jobs.module";
import { PopulationLayersService } from "../src/population/layers.service";
import { createApp, testConfig } from "./support/app";
import { startDatabase, type TestDatabase } from "./support/database";
import { cookieValue, signIn, startIdp, type TestIdp } from "./support/idp";
import { buildTiff, buildZip } from "./support/tiff";

/**
 * Integration: the jobs process (ADR-0054). With `MOBSIMLAB_JOBS=queue` the API puts a population import on the
 * queue and runs nothing itself; the jobs process (here a second Nest context, as `src/jobs.ts` builds it) takes the
 * import and the layer turns ready.
 */
describe("jobs process", () => {
  let db: TestDatabase;
  let idp: TestIdp;
  let app: NestExpressApplication;
  let jobs: TestingModule | undefined;
  let config: AppConfig;
  let ghslDir: string;
  let ghsl: GhslClient;
  let cookie = "";
  let csrf = "";

  // GHSL tile R5 C19 (0° to 10° E, 40° to 50° N) at 0.01°: 2 people per cell.
  const tile = buildZip({
    "GHS_POP_R5_C19.tif": buildTiff({
      width: 1000,
      height: 1000,
      value: () => 2,
      origin: [0, 50],
      pixel: [0.01, 0.01],
      compression: "deflate",
      tile: 256,
    }),
  });

  const server = () => app.getHttpServer();
  const get = (path: string) => request(server()).get(path).set("Cookie", cookie);
  const write = (r: request.Test) =>
    r.set("Cookie", cookie).set("Origin", config.publicUrl.origin).set("X-CSRF-Token", csrf);
  const post = (path: string, body: object = {}) => write(request(server()).post(path)).send(body);
  const put = (path: string, body: object) => write(request(server()).put(path)).send(body);

  beforeAll(async () => {
    db = await startDatabase();
    idp = await startIdp();
    ghslDir = await mkdtemp(join(tmpdir(), "ghsl-jobs-"));
    config = testConfig({
      db: { host: db.host, port: db.port, name: "mobsimlab" },
      secrets: { ...testConfig().secrets, db_app_password: db.appPassword },
      oidc: { issuer: idp.issuer, clientId: "mobsimlab", allowInsecureHttp: true },
      jobs: "queue",
    });
    ghsl = new GhslClient({
      base: "https://ghsl.test/G",
      path: "{epoch}/{res}/R{row}_C{col}.zip",
      cacheDir: ghslDir,
      backoffMs: [],
      fetchImpl: (async (url: string) =>
        url.endsWith("2025/3ss/R5_C19.zip")
          ? new Response(tile, { status: 200 })
          : new Response("no", { status: 404 })) as unknown as typeof fetch,
    });
    app = await createApp(config, (b) =>
      b.overrideProvider(GhslClient).useValue(ghsl).overrideProvider(HrslClient).useValue(null),
    );
    const res = await signIn(app, idp, "alice");
    cookie = `msl_session=${cookieValue(res, "msl_session")}`;
    csrf = (await get("/api/auth/me")).body.csrfToken;
    await post("/api/setup/finish");
  }, 180_000);

  afterAll(async () => {
    await jobs?.close();
    await app?.close();
    await idp?.server.stop();
    await db?.container.stop();
    await rm(ghslDir, { recursive: true, force: true });
  });

  it("leaves a population import to the jobs process, which imports it", async () => {
    const project = (await post("/api/projects", { name: "Jobs" })).body.project.id as string;
    const [w, s, e, n] = [6.086, 49.591, 6.134, 49.619];
    const ring = [
      [w, s],
      [e, s],
      [e, n],
      [w, n],
      [w, s],
    ];
    expect(
      (
        await put(`/api/projects/${project}/area`, {
          polygons: [{ id: "a1", name: "Area", detail: "full", ring }],
          import: false,
        })
      ).status,
    ).toBe(200);
    const base = `/api/projects/${project}/population`;
    const started = await post(`${base}/imports`, { source: "ghsl" });
    expect(started.status).toBe(201);
    const id = started.body.layer.id as string;
    // The API only queued it.
    await Promise.all([...app.get(PopulationLayersService).running]);
    await new Promise((r) => setTimeout(r, 500));
    expect((await get(`${base}/layers/${id}`)).body.layer.status).toBe("importing");

    jobs = await Test.createTestingModule({ imports: [JobsModule.forRoot(config)] })
      .overrideProvider(GhslClient)
      .useValue(ghsl)
      .overrideProvider(HrslClient)
      .useValue(null)
      .compile();
    await jobs.init();
    await jobs.get(PopulationLayersService).workQueue();

    let layer: { status: string; featureCount: number; peopleTotal: number } | undefined;
    for (let i = 0; i < 300; i++) {
      layer = (await get(`${base}/layers/${id}`)).body.layer;
      if (layer?.status !== "importing") break;
      await new Promise((r) => setTimeout(r, 100));
    }
    expect(layer).toMatchObject({ status: "ready" });
    expect(layer!.featureCount).toBeGreaterThan(10);
    expect(layer!.peopleTotal / 2).toBe(layer!.featureCount);
  }, 120_000);
});
