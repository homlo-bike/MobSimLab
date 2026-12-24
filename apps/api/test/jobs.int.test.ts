import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { Test, type TestingModule } from "@nestjs/testing";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { AppConfig } from "../src/config/env";
import { GhslClient } from "../src/gateway/ghsl.client";
import { HrslClient } from "../src/gateway/hrsl.client";
import { GeodataService } from "../src/geodata/geodata.service";
import { JobsModule } from "../src/jobs/jobs.module";
import { PopulationLayersService } from "../src/population/layers.service";
import { createApp, testConfig } from "./support/app";
import { startDatabase, type TestDatabase } from "./support/database";
import { cookieValue, signIn, startIdp, type TestIdp } from "./support/idp";
import { buildTiff, buildZip } from "./support/tiff";

/**
 * Integration: the jobs process (ADR-0054). With `MOBSIMLAB_JOBS=queue` the API puts population and map data
 * imports on their queues and runs nothing itself; the jobs process (here a second Nest context, as `src/jobs.ts`
 * builds it) takes them, and the layer or import turns ready.
 */
describe("jobs process", () => {
  let db: TestDatabase;
  let idp: TestIdp;
  let app: NestExpressApplication;
  let jobs: TestingModule | undefined;
  let config: AppConfig;
  let ghslDir: string;
  let dataDir: string;
  let overpassAsked = 0;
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
    // Both processes share the data volume: uploads wait there for the jobs process.
    dataDir = await mkdtemp(join(tmpdir(), "data-jobs-"));
    vi.stubEnv("MOBSIMLAB_DATA_DIR", dataDir);
    vi.stubEnv("MOBSIMLAB_OSM_OVERPASS_INTERVAL_S", "0");
    // Overpass answers nothing until the query is given up: an import that waits on it until it is cancelled.
    const realFetch = globalThis.fetch;
    vi.stubGlobal("fetch", (url: string | URL | Request, init?: RequestInit) =>
      String(url).startsWith("https://overpass-api.de/")
        ? new Promise<Response>((_ok, fail) => {
            overpassAsked++;
            const signal = init?.signal;
            if (signal?.aborted) fail(signal.reason);
            signal?.addEventListener("abort", () => fail(signal.reason), { once: true });
          })
        : realFetch(url, init),
    );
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
    await rm(dataDir, { recursive: true, force: true });
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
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
    await jobs.get(GeodataService).workQueue();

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

  it("leaves the planner's elevation GeoTIFF to the jobs process, which imports it", async () => {
    const project = (await get("/api/projects")).body.projects[0].id as string;
    // A 40 × 40 grid of about 3.5 m pixels in the project area, heights rising east.
    const tif = buildTiff({
      width: 40,
      height: 40,
      value: (c) => 300 + c,
      origin: [6.1, 49.61],
      pixel: [0.00005, 0.00005],
    });
    const up = await write(
      request(server()).post(`/api/projects/${project}/geodata/dem/upload?name=own.tif&source=Own%20survey`),
    )
      .set("Content-Type", "application/octet-stream")
      .send(Buffer.from(tif));
    expect(up.status).toBe(201);
    const id = up.body.import.id as string;
    // The API only queued it.
    await app.get(GeodataService).idle();
    let st:
      { demUpload: { latest: { id: string; status: string; error: string | null } | null } } | undefined;
    for (let i = 0; i < 300; i++) {
      st = (await get(`/api/projects/${project}/geodata`)).body;
      if (st?.demUpload.latest?.id === id && !["queued", "running"].includes(st.demUpload.latest.status))
        break;
      await new Promise((r) => setTimeout(r, 100));
    }
    expect(st?.demUpload.latest).toMatchObject({ id, status: "done", error: null });
    // The upload is gone from the data volume once imported.
    const uploads = await readdir(join(dataDir, "geodata", "uploads")).catch(() => []);
    expect(uploads.filter((f) => f.endsWith(".tif"))).toEqual([]);
  }, 120_000);

  it("cancels an import the jobs process runs, through its job", async () => {
    const project = (await get("/api/projects")).body.projects[0].id as string;
    const started = await post(`/api/projects/${project}/geodata/osm`, {
      method: "overpass",
      planned: false,
    });
    expect(started.status).toBe(201);
    const id = started.body.import.id as string;
    const status = async () =>
      (
        (await get(`/api/projects/${project}/geodata`)).body as {
          osm: { latest: { id: string; status: string } };
        }
      ).osm.latest;
    // Running in the jobs process, waiting on Overpass.
    for (let i = 0; i < 300 && !(overpassAsked && (await status()).status === "running"); i++)
      await new Promise((r) => setTimeout(r, 100));
    expect(await status()).toMatchObject({ id, status: "running" });
    expect((await post(`/api/projects/${project}/geodata/imports/${id}/cancel`)).status).toBe(200);
    // The jobs process sees the job cancelled at its next claim renewal (5 s) and stops the import as a Cancel.
    let last = await status();
    for (let i = 0; i < 300 && last.status === "running"; i++) {
      await new Promise((r) => setTimeout(r, 100));
      last = await status();
    }
    expect(last).toMatchObject({ id, status: "cancelled" });
  }, 120_000);
});
