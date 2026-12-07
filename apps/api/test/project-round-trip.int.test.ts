import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { NestExpressApplication } from "@nestjs/platform-express";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AppConfig } from "../src/config/env";
import { readZip } from "../src/tool-runner/zip.mts";
import { createApp, testConfig } from "./support/app";
import { startDatabase, type TestDatabase } from "./support/database";
import { cookieValue, signIn, startIdp, type TestIdp } from "./support/idp";

/**
 * Integration: a real project survives being opened, saved as a .mslab file and opened again, with every drawing
 * as it was. A part of a drawing that the API drops, or that an upgrade loses, is otherwise noticed only when a
 * planner finds a setting back at its default after a reload (Syria test B017, B053) or a file saved without
 * what it should hold (Beirut test, bug 2).
 *
 * The project is the Damascus example (examples/projects), saved with an older file format, so opening it also
 * runs the upgrades. Upgrades may add to a drawing; they may not take anything away.
 */

const EXAMPLE = join(__dirname, "../../../examples/projects/damascus-tram-and-bus-network.mslab");
const LIMITS = { zipBytes: 1e9, entries: 1000, fileBytes: 1e9, totalBytes: 1e9, maxRatio: 1e9 };

/** Purpose: the paths in `before` that `after` no longer has, or holds as a different type. */
function lost(before: unknown, after: unknown, path = ""): string[] {
  if (before === null || typeof before !== "object") {
    return after === undefined || (typeof after !== typeof before && !(before === null || after === null))
      ? [path || "(the whole document)"]
      : [];
  }
  if (after === null || typeof after !== "object" || Array.isArray(before) !== Array.isArray(after))
    return [path || "(the whole document)"];
  if (Array.isArray(before)) {
    const a = after as unknown[];
    if (a.length < before.length) return [`${path}: ${before.length} items, ${a.length} after`];
    return before.flatMap((v, i) => lost(v, a[i], `${path}[${i}]`));
  }
  const a = after as Record<string, unknown>;
  return Object.entries(before as Record<string, unknown>).flatMap(([k, v]) =>
    lost(v, a[k], path ? `${path}.${k}` : k),
  );
}

describe("a project survives a .mslab round trip", () => {
  let db: TestDatabase;
  let idp: TestIdp;
  let app: NestExpressApplication;
  let config: AppConfig;
  let cookie = "";
  let csrf = "";

  const get = (path: string) => request(app.getHttpServer()).get(path).set("Cookie", cookie);
  const write = (r: request.Test) =>
    r.set("Cookie", cookie).set("Origin", config.publicUrl.origin).set("X-CSRF-Token", csrf);
  const open = async (file: Buffer): Promise<string> => {
    const res = await write(request(app.getHttpServer()).post("/api/projects/import"))
      .set("Content-Type", "application/octet-stream")
      .send(file);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body.project.id as string;
  };
  const save = async (id: string): Promise<Buffer> =>
    (
      await get(`/api/projects/${id}/mslab`)
        .buffer(true)
        .parse((res, cb) => {
          const chunks: Buffer[] = [];
          res.on("data", (c: Buffer) => chunks.push(c));
          res.on("end", () => cb(null, Buffer.concat(chunks)));
        })
    ).body as Buffer;
  const drawingsOf = async (id: string): Promise<Record<string, unknown>> => {
    const d = (await get(`/api/projects/${id}/drawings`)).body.drawings as Record<string, { doc: unknown }>;
    return Object.fromEntries(Object.entries(d).map(([k, v]) => [k, v.doc]));
  };
  const docsIn = (file: Buffer): Record<string, unknown> =>
    Object.fromEntries(
      [...readZip(file, LIMITS)]
        .filter(([n]) => /^data\/[a-z-]+\.json$/.test(n))
        .map(([n, b]) => [n.slice(5, -5), (JSON.parse(b.toString()) as { doc: unknown }).doc]),
    );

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
    csrf = (await get("/api/auth/me")).body.csrfToken as string;
    await write(request(app.getHttpServer()).post("/api/setup/finish")).send({});
  }, 180_000);

  afterAll(async () => {
    await app?.close();
    await idp?.server.stop();
    await db?.container.stop();
  });

  it("opening the example keeps every part of every drawing", async () => {
    const file = readFileSync(EXAMPLE);
    const inFile = docsIn(file);
    expect(Object.keys(inFile)).toContain("street-lines");
    const opened = await drawingsOf(await open(file));
    expect(Object.keys(opened).sort()).toEqual(Object.keys(inFile).sort());
    const missing = Object.entries(inFile).flatMap(([kind, doc]) =>
      lost(doc, opened[kind]).map((p) => `${kind}: ${p}`),
    );
    expect(missing.slice(0, 50)).toEqual([]);
  });

  it("saving it and opening the file again gives the same project", async () => {
    const first = await open(readFileSync(EXAMPLE));
    const saved = await save(first);
    // The file holds exactly the drawings the project has.
    expect(docsIn(saved)).toEqual(await drawingsOf(first));
    const second = await open(saved);
    expect(await drawingsOf(second)).toEqual(await drawingsOf(first));
    const meta = async (id: string) => {
      const p = (await get(`/api/projects/${id}`)).body.project as Record<string, unknown>;
      // Opening a file under a name already used adds " (2)", " (3)"… to the name.
      const name = String(p.name).replace(/( \(\d+\))+$/, "");
      return { name, description: p.description, areaName: p.areaName, modes: p.modes };
    };
    expect(await meta(second)).toEqual(await meta(first));
    const area = async (id: string) => (await get(`/api/projects/${id}/area`)).body as unknown;
    expect(await area(second)).toEqual(await area(first));
  });
});
