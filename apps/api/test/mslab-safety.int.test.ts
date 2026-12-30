import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import type { NestExpressApplication } from "@nestjs/platform-express";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { AppConfig } from "../src/config/env";
import { GeodataService } from "../src/geodata/geodata.service";
import { readZip, writeZip } from "../src/tool-runner/zip.mts";
import { createApp, testConfig } from "./support/app";
import { startDatabase, type TestDatabase } from "./support/database";
import { cookieValue, signIn, startIdp, type TestIdp } from "./support/idp";

/**
 * Integration: what saving a project as a `.mslab` file and opening one must keep doing (ADR-0021), beyond
 * mslab.int.test.ts: the format version each kind of content needs, the order and checksums of the entries,
 * ATTRIBUTION.md, the fleet switch, and on opening what is left out and what is refused, each with its reason.
 */
const LIMITS = { zipBytes: 1e9, entries: 5000, fileBytes: 1e9, totalBytes: 1e9, maxRatio: 1e9 };

/** Purpose: the entries of a file, with the manifest's checksums brought up to date after a test changed some. */
function resign(files: Map<string, Buffer>, change: (m: Record<string, unknown>) => void = () => {}): Buffer {
  const m = JSON.parse(files.get("manifest.json")!.toString()) as Record<string, unknown>;
  const listed: Record<string, { sha256: string; bytes: number }> = {};
  for (const [n, b] of files)
    if (n !== "manifest.json")
      listed[n] = { sha256: createHash("sha256").update(b).digest("hex"), bytes: b.length };
  m.files = listed;
  change(m);
  const out = new Map(files);
  out.set("manifest.json", Buffer.from(JSON.stringify(m)));
  return writeZip(out);
}

const json = (v: unknown) => Buffer.from(JSON.stringify(v));

describe("mslab project files: safety net for the refactor", () => {
  let db: TestDatabase;
  let idp: TestIdp;
  let app: NestExpressApplication;
  let config: AppConfig;
  const browsers: Record<string, { cookie: string; csrf: string; id: string }> = {};

  async function login(sub: string): Promise<void> {
    const res = await signIn(app, idp, sub);
    const token = cookieValue(res, "msl_session");
    if (!token) throw new Error(`${sub} could not sign in`);
    const cookie = `msl_session=${token}`;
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
      download: (path: string) =>
        request(server)
          .get(path)
          .set("Cookie", b.cookie)
          .buffer(true)
          .parse((res, cb) => {
            const chunks: Buffer[] = [];
            res.on("data", (c: Buffer) => chunks.push(c));
            res.on("end", () => cb(null, Buffer.concat(chunks)));
          }),
      post: (path: string, body: object = {}) => write(request(server).post(path)).send(body),
      put: (path: string, body: object) => write(request(server).put(path)).send(body),
      upload: (path: string, file: Buffer) =>
        write(request(server).post(path)).set("Content-Type", "application/octet-stream").send(file),
    };
  };

  /** Purpose: the project saved as a file, its entries by name in the order they are in the file. */
  const save = async (id: string, query = ""): Promise<Map<string, Buffer>> => {
    const res = await as("alice").download(`/api/projects/${id}/mslab${query}`);
    expect(res.status, (res.body as Buffer).toString().slice(0, 300)).toBe(200);
    return readZip(res.body as Buffer, LIMITS);
  };
  const versionOf = (files: Map<string, Buffer>) =>
    JSON.parse(files.get("manifest.json")!.toString()).formatVersion as string;
  /** Saving without the history and the fetched facts, which the database fills in on its own. */
  const BARE = "?history=false&facts=false&economy=false&otherFetched=false";
  const open = (file: Buffer) => as("bob").upload("/api/projects/import", file);

  const railway = {
    origin: [13.4, 52.5],
    mode: "tram",
    stations: [{ id: 1, name: "Lakeside", x: 0, y: 0 }],
    tracks: [
      {
        id: 1,
        points: [
          { x: 0, y: 0 },
          { x: 400, y: 0 },
        ],
      },
    ],
    switches: [],
  };

  const newProject = async (name: string, drawings: Record<string, unknown> = { railway }) => {
    const id = (await as("alice").post("/api/projects", { name, modes: ["tram"] })).body.project.id as string;
    for (const [kind, doc] of Object.entries(drawings))
      expect(
        (await as("alice").put(`/api/projects/${id}/drawings/${kind}`, { doc, baseVersion: null })).status,
      ).toBe(200);
    return id;
  };

  const sql = async (text: string, values: unknown[] = []) => {
    const su = await db.superuser();
    try {
      return (await su.query(text, values)).rows;
    } finally {
      await su.end();
    }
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

  describe("saving", () => {
    let id = "";
    let base: Map<string, Buffer>;

    it("writes the oldest format version that holds what the file carries", async () => {
      id = await newProject("Versions");
      base = await save(id, BARE);
      expect(versionOf(base)).toBe("1.0.0");

      // A result the tools worked out needs 1.2.
      await sql(
        `INSERT INTO project.result (project_id, kind, inputs, body, computed_by, computed_at)
         VALUES ($1, 'stop-spacing', 'k1', $2, $3, '2026-12-01T10:00:00Z')`,
        [id, gzipSync('{"stops":[]}'), browsers.alice!.id],
      );
      const withResult = await save(id, BARE);
      expect(versionOf(withResult)).toBe("1.2.0");
      expect(JSON.parse(withResult.get("results/stop-spacing.json")!.toString())).toEqual({
        kind: "stop-spacing",
        inputs: "k1",
        computedAt: "2026-12-01T10:00:00.000Z",
        doc: { stops: [] },
      });
      // Left out on request, the file goes back to 1.0.
      expect(versionOf(await save(id, `${BARE}&results=false`))).toBe("1.0.0");

      // A drawn project area needs 1.3.
      expect(
        (
          await as("alice").put(`/api/projects/${id}/area`, {
            polygons: [
              {
                id: "a1",
                name: "Lakeside",
                detail: "full",
                ring: [
                  [13.39, 52.49],
                  [13.42, 52.49],
                  [13.42, 52.51],
                  [13.39, 52.51],
                  [13.39, 52.49],
                ],
              },
            ],
            import: false,
          })
        ).status,
      ).toBe(200);
      const withArea = await save(id, BARE);
      expect(versionOf(withArea)).toBe("1.3.0");
      expect(JSON.parse(withArea.get("project.json")!.toString()).areaPolygons).toHaveLength(1);

      // A file whose area was made larger than the server can work with is refused, not saved.
      const project = JSON.parse(withArea.get("project.json")!.toString()) as {
        areaPolygons: { ring: [number, number][] }[];
      };
      project.areaPolygons[0]!.ring = [
        [-180, -85],
        [180, -85],
        [180, 85],
        [-180, -85],
      ];
      const world = await open(resign(new Map(withArea).set("project.json", json(project)), () => {}));
      expect(world.status).toBe(400);
      expect(world.body.message).toMatch(/covers more than 1,000,000 map tiles/);
      // Without an area, the box round the drawing takes its place: too large, the project opens without one.
      const noArea = { ...project, areaPolygons: undefined };
      const rail = JSON.parse(withArea.get("data/railway.json")!.toString());
      const far = { ...railway, stations: [{ id: 1, name: "Far", x: 5_000_000, y: -5_000_000 }] };
      const opened = await open(
        resign(
          new Map(withArea)
            .set("project.json", json(noArea))
            .set("data/railway.json", json({ ...rail, doc: far })),
        ),
      );
      expect(opened.status, JSON.stringify(opened.body)).toBe(201);
      expect(JSON.stringify(opened.body.skipped)).toMatch(/box round the drawing is too large/);
      expect((await as("bob").get(`/api/projects/${opened.body.project.id}/area`)).body.polygons).toEqual([]);

      // A demand run's saved file needs 1.5, even with no comments and no history.
      const [run] = await sql(
        `INSERT INTO simulation.run (project_id, kind, status, input, network, lines, result, created_by, finished_at)
         VALUES ($1, 'demand', 'done', '{}', '', '', '{"files":["od.omx"]}', $2, now()) RETURNING id`,
        [id, browsers.alice!.id],
      );
      await sql(
        "INSERT INTO simulation.run_file (run_id, name, media_type, content) VALUES ($1, 'od.omx', 'application/x-hdf5', 'OMX')",
        [run.id],
      );
      expect(versionOf(await save(id, `${BARE}&runs=true`))).toBe("1.5.0");
      // Without the runs, the run's file is not carried either.
      expect(versionOf(await save(id, BARE))).toBe("1.3.0");
    });

    it("writes the entries in a fixed order, each listed in the manifest with its checksum", async () => {
      const files = await save(id, `${BARE}&runs=true`);
      const names = [...files.keys()];
      // The manifest goes last; ATTRIBUTION.md just before it.
      expect(names.at(-1)).toBe("manifest.json");
      expect(names.at(-2)).toBe("ATTRIBUTION.md");
      const runId = names.find((n) => n.startsWith("runs/"))!.split("/")[1]!;
      expect(names.map((n) => n.replace(runId, "<run>"))).toEqual([
        "project.json",
        "plugins.json",
        "data/railway.json",
        "results/stop-spacing.json",
        "runs/<run>/files/od.omx",
        "runs/<run>/run.json",
        "runs/<run>/network.txt",
        "runs/<run>/lines.txt",
        "ATTRIBUTION.md",
        "manifest.json",
      ]);
      const manifest = JSON.parse(files.get("manifest.json")!.toString());
      expect(Object.keys(manifest.files)).toEqual(names.slice(0, -1));
      for (const [n, b] of files)
        if (n !== "manifest.json")
          expect(manifest.files[n]).toEqual({
            sha256: createHash("sha256").update(b).digest("hex"),
            bytes: b.length,
          });
      expect(manifest).toMatchObject({
        format: "mslab",
        formatVersion: "1.5.0",
        app: { name: "MobSimLab" },
        project: { id, name: "Versions" },
        includes: { runs: true },
      });
      // A demand run's result lists only the files the .mslab holds.
      expect(JSON.parse(files.get(`runs/${runId}/run.json`)!.toString())).toMatchObject({
        kind: "demand",
        status: "done",
        result: { files: ["od.omx"] },
        files: [{ name: "od.omx", mediaType: "application/x-hdf5" }],
      });
    });

    it("writes ATTRIBUTION.md with what the file holds and its sources", async () => {
      const gtfs = await newProject("Attribution", {
        railway,
        "gtfs-network": {
          feeds: [{ id: "f1", name: "City\nBuses", timetable: { stops: [], routes: [], trips: [] } }],
        },
      });
      const files = await save(gtfs, `${BARE}`);
      const text = files
        .get("ATTRIBUTION.md")!
        .toString()
        .replace(/saved \d{4}-\d{2}-\d{2}/, "saved <date>");
      expect(text).toMatchInlineSnapshot(`
        "# Attribution

        MobSimLab project file, format 1.0.0, saved <date>.

        ## Contents

        - \`data/gtfs-network.json\`
        - \`data/railway.json\`
        - 0 simulation runs

        ## Sources

        - Street, railway and place references (OpenStreetMap way ids and positions) refer to OpenStreetMap data
          © OpenStreetMap contributors, available under the Open Database Licence (ODbL 1.0). The OpenStreetMap
          data itself is not in this file.
        - GTFS feed "City Buses": timetable imported by the planner; see the feed's own licence.
        "
      `);
    });

    it("leaves out the own vehicles and the fleet when asked", async () => {
      const fleetId = await newProject("Fleet", { railway, fleet: { vehicles: [], units: [] } });
      expect([...(await save(fleetId, BARE)).keys()]).toContain("data/fleet.json");
      const without = await save(fleetId, `${BARE}&vehicles=false`);
      expect([...without.keys()]).not.toContain("data/fleet.json");
      expect([...without.keys()]).toContain("data/railway.json");
    });

    it("records the save in the project's audit chain with what it held", async () => {
      const rows = await sql(
        "SELECT after FROM audit.record WHERE object_id = $1 AND action = 'project.exported' ORDER BY seq DESC LIMIT 1",
        [id],
      );
      expect(rows[0].after).toMatchObject({
        formatVersion: "1.5.0",
        runs: 1,
        results: 1,
        comments: 0,
        history: 0,
        map: 0,
        facts: 0,
        liveTiles: 0,
        elevationTiles: 0,
        populationLayers: 0,
        leftOut: [],
        bytes: expect.any(Number),
      });
    });
  });

  describe("opening", () => {
    let base: Map<string, Buffer>;

    beforeAll(async () => {
      const id = await newProject("Opening");
      base = await save(id, BARE);
    });

    /** Purpose: the base file with some entries changed or added, and the manifest at `version`. */
    const variant = (changes: Record<string, Buffer | null>, version = "1.8.0") => {
      const files = new Map(base);
      for (const [n, b] of Object.entries(changes))
        if (b === null) files.delete(n);
        else files.set(n, b);
      return resign(files, (m) => {
        m.formatVersion = version;
        if ([...files.keys()].some((n) => n.startsWith("runs/"))) m.includes = { runs: true };
      });
    };

    it("keeps each mode once, and refuses a mode this MobSimLab does not know", async () => {
      const project = JSON.parse(base.get("project.json")!.toString());
      const res = await open(
        variant({ "project.json": json({ ...project, modes: ["tram", "bus", "tram"] }) }),
      );
      expect(res.status, res.body.message).toBe(201);
      expect(res.body.project.modes).toEqual(["tram", "bus"]);
      const unknown = await open(variant({ "project.json": json({ ...project, modes: ["hovercraft"] }) }));
      expect(unknown.status).toBe(400);
      expect(unknown.body.message).toMatch(/^This file cannot be opened: project\.json: \/modes\/0 /);
    });

    it("leaves out results it does not keep, and says why", async () => {
      const result = (kind: string, inputs = "k1") =>
        json({ kind, inputs, computedAt: "2026-12-01T10:00:00Z", doc: { ok: 1 } });
      const res = await open(
        variant({
          "results/stop-spacing.json": result("stop-spacing"),
          "results/teleporters.json": result("teleporters"),
        }),
      );
      expect(res.status, res.body.message).toBe(201);
      expect(res.body.skipped).toEqual(
        expect.arrayContaining(["teleporters: this MobSimLab does not keep this kind of result"]),
      );
      const invalid = await open(
        variant({ "results/walk-coverage.json": result("walk-coverage", "not valid!") }),
      );
      expect(invalid.status).toBe(400);
      expect(invalid.body.message).toMatch(
        /^This file cannot be opened: results\/walk-coverage\.json: \/inputs /,
      );
      const kept = await sql("SELECT kind, inputs FROM project.result WHERE project_id = $1", [
        res.body.project.id,
      ]);
      expect(kept).toEqual([{ kind: "stop-spacing", inputs: "k1" }]);
    });

    it("leaves out comments on objects it does not have and replies without their thread", async () => {
      const comment = (id: string, over: Record<string, unknown>) => ({
        id,
        objectType: "station",
        objectId: "1",
        parentId: null,
        body: "Text",
        author: "Ann",
        createdAt: "2026-12-01T10:00:00Z",
        editedAt: null,
        resolvedAt: null,
        resolvedBy: null,
        ...over,
      });
      const ids = Array.from({ length: 6 }, (_, i) => `00000000-0000-4000-8000-00000000000${i}`);
      const res = await open(
        variant({
          "collab/comments.json": json({
            comments: [
              comment(ids[0]!, {}),
              comment(ids[1]!, { parentId: ids[0], body: "Reply", createdAt: "2026-12-01T11:00:00Z" }),
              // An object type this MobSimLab does not have.
              comment(ids[2]!, { objectType: "teleporter" }),
              // A reply whose thread is not in the file.
              comment(ids[3]!, { parentId: ids[2] }),
              // A street thread without its point.
              comment(ids[4]!, { objectType: "street", objectId: "123" }),
              // A thread on a run that is not in the file.
              comment(ids[5]!, { objectType: "simulation-run", objectId: ids[5] }),
            ],
          }),
        }),
      );
      expect(res.status, res.body.message).toBe(201);
      expect(res.body.skipped).toEqual([
        "4 comments: on objects this MobSimLab does not have, or replies without their thread",
      ]);
      const got = (await as("bob").get(`/api/projects/${res.body.project.id}/comments`)).body.comments as {
        body: string;
        parentId: string | null;
        fileAuthor: string;
        status: string;
      }[];
      expect(got.map((c) => [c.body, c.parentId === null, c.fileAuthor, c.status])).toEqual([
        ["Text", true, "Ann", "open"],
        ["Reply", false, "Ann", "open"],
      ]);
    });

    it("refuses a drawing that does not fit its outline", async () => {
      const rail = JSON.parse(base.get("data/railway.json")!.toString());
      const res = await open(
        variant({ "data/railway.json": json({ ...rail, doc: { ...rail.doc, tracks: "none" } }) }),
      );
      expect(res.status).toBe(400);
      expect(res.body.message).toBe(
        "This file cannot be opened: data/railway.json: doc/tracks must be array",
      );
    });

    it("refuses comments or a history of changed values that are not valid", async () => {
      for (const [name, body] of [
        ["collab/comments.json", { comments: [{ id: "x" }] }],
        ["history/values.json", { entries: [{ id: "not an id" }] }],
      ] as const) {
        const res = await open(variant({ [name]: json(body) }));
        expect(res.status).toBe(400);
        expect(res.body.message).toMatch(
          new RegExp(`^This file cannot be opened: ${name.replace(".", "\\.")}: `),
        );
      }
    });

    it("refuses a run that is not valid or larger than a run may be", async () => {
      const runId = "11111111-1111-4111-8111-111111111111";
      const run = {
        id: runId,
        kind: "road",
        status: "done",
        input: {},
        progress: null,
        result: null,
        error: null,
        createdAt: "2026-12-01T10:00:00Z",
        startedAt: null,
        finishedAt: null,
      };
      const withRun = (meta: unknown) =>
        variant({
          [`runs/${runId}/run.json`]: json(meta),
          [`runs/${runId}/network.txt`]: Buffer.from("{}"),
          [`runs/${runId}/lines.txt`]: Buffer.from(""),
        });
      const ok = await open(withRun(run));
      expect(ok.status, ok.body.message).toBe(201);
      const bad = await open(withRun({ ...run, status: "running" }));
      expect(bad.status).toBe(400);
      expect(bad.body.message).toMatch(
        new RegExp(`^This file cannot be opened: runs/${runId}/run\\.json: /status `),
      );
      const large = await open(withRun({ ...run, input: { pad: "x".repeat(70_000) } }));
      expect(large.status).toBe(400);
      expect(large.body.message).toBe(`simulation run ${runId} is larger than a run may be`);
    });

    it("queues the file's map extract, and says so when it cannot", async () => {
      const extract = Buffer.from("not really a pbf, only bytes");
      const withOsm = variant({
        "fetched/osm.json": json({
          method: "upload",
          planned: false,
          source: { name: "test.osm.pbf" },
          finishedAt: "2026-12-01T10:00:00Z",
          bytes: extract.length,
          sha256: createHash("sha256").update(extract).digest("hex"),
          chunks: 1,
        }),
        "fetched/osm-1.osm.pbf": extract,
      });
      const geodata = app.get(GeodataService);
      const spy = vi.spyOn(geodata, "restoreOsm");
      try {
        spy.mockResolvedValueOnce(true as never);
        const queued = await open(withOsm);
        expect(queued.status).toBe(201);
        expect(queued.body.queued).toEqual(["osm"]);
        expect(spy).toHaveBeenLastCalledWith(
          expect.objectContaining({ userId: browsers.bob!.id }),
          queued.body.project.id,
          extract,
          expect.objectContaining({ method: "upload", chunks: 1 }),
        );

        spy.mockResolvedValueOnce(false as never);
        const refused = await open(withOsm);
        expect(refused.status).toBe(201);
        expect(refused.body.queued).toEqual([]);
        expect(refused.body.skipped).toContain("the map extract: it could not be imported here");

        spy.mockRejectedValueOnce(new Error("disk full"));
        const failed = await open(withOsm);
        expect(failed.status).toBe(201);
        expect(failed.body.skipped).toContain("the map extract: it could not be imported here");
      } finally {
        spy.mockRestore();
      }
    });

    it("records the opening in the new project's audit chain", async () => {
      const res = await open(variant({}));
      expect(res.status, res.body.message).toBe(201);
      const rows = await sql("SELECT action, after FROM audit.record WHERE object_id = $1 ORDER BY seq", [
        res.body.project.id,
      ]);
      expect(rows.map((r) => r.action)).toEqual(["project.created", "project.imported"]);
      expect(rows[0].after).toEqual({ name: expect.stringMatching(/^Opening/), imported: true });
      expect(rows[1].after).toMatchObject({
        formatVersion: "1.8.0",
        sourceProjectId: expect.any(String),
        drawings: ["railway"],
        plugins: 0,
        runs: 0,
        results: 0,
        comments: 0,
        history: 0,
        fetched: { facts: 0, live: 0, elevationTiles: 0, populationLayers: 0 },
        skipped: 0,
        bytes: expect.any(Number),
      });
    });
  });
});
