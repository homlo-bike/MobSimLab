import type { NestExpressApplication } from "@nestjs/platform-express";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AppConfig } from "../src/config/env";
import { createApp, testConfig } from "./support/app";
import { startDatabase, type TestDatabase } from "./support/database";
import { cookieValue, signIn, startIdp, type TestIdp } from "./support/idp";

/** Integration: input fields sent with characters or addresses no page sends are refused with 400, never 500. */
describe("input hardening", () => {
  let db: TestDatabase;
  let idp: TestIdp;
  let app: NestExpressApplication;
  let config: AppConfig;
  let cookie = "";
  let csrf = "";
  let project = "";
  const write = (r: request.Test) =>
    r.set("Cookie", cookie).set("Origin", config.publicUrl.origin).set("X-CSRF-Token", csrf);
  const post = (path: string, body: object) => write(request(app.getHttpServer()).post(path)).send(body);
  const put = (path: string, body: object) => write(request(app.getHttpServer()).put(path)).send(body);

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
    await post("/api/setup/finish", {});
    project = (await post("/api/projects", { name: "Riverside" })).body.project.id;
  }, 180_000);

  afterAll(async () => {
    await app?.close();
    await idp?.server.stop();
    await db?.container.stop();
  });

  it("refuses a NUL character in a name, a comment or a drawing with 400", async () => {
    const answers = [
      await post("/api/projects", { name: "River\u0000side" }),
      await post(`/api/projects/${project}/comments`, {
        objectType: "station",
        objectId: "s1",
        body: "hi\u0000",
      }),
      await put(`/api/projects/${project}/drawings/preferences`, {
        doc: { values: {}, reasons: {}, ["note\u0000"]: "x" },
        baseVersion: null,
      }),
    ];
    for (const r of answers) {
      expect(r.status).toBe(400);
      expect(JSON.stringify(r.body)).toMatch(/NUL character/);
    }
    // The escaped text "\u0000" is ordinary text.
    expect((await post("/api/projects", { name: "Line \\u0000" })).status).toBe(201);
  });

  it("refuses a NUL character in JSON in another character set, and in a form", async () => {
    // Sent with fetch: supertest would write a Buffer as JSON of its bytes. The server stays open for the
    // other requests and is closed with the app.
    const server = app.getHttpServer();
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    const { port } = server.address() as { port: number };
    const res = await fetch(`http://127.0.0.1:${port}/api/projects`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json; charset=utf-16be",
        Cookie: cookie,
        Origin: config.publicUrl.origin,
        "X-CSRF-Token": csrf,
      },
      body: Buffer.from(JSON.stringify({ name: "River\u0000side" }), "utf16le").swap16(),
    });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { message: string }).message).toMatch(/NUL character/);
    const form = await request(app.getHttpServer())
      .post("/oauth/revoke")
      .type("form")
      .send("token=abc%00def");
    expect(form.status).toBe(400);
    // A form without one still reaches the route.
    expect(
      (await request(app.getHttpServer()).post("/oauth/revoke").type("form").send("token=abc")).status,
    ).toBe(200);
  });

  it("refuses a NUL character in an address with 400", async () => {
    const r = await request(app.getHttpServer())
      .get(`/api/projects/${project}/comments?object=%00`)
      .set("Cookie", cookie);
    expect(r.status).toBe(400);
    expect(r.body.message).toMatch(/NUL character/);
  });

  it("answers a repeated query field with 400, not 500", async () => {
    const get = (path: string) => request(app.getHttpServer()).get(path).set("Cookie", cookie);
    for (const path of ["street-overview", "rail-overview", "water"])
      expect(
        (await get(`/api/street-network/${path}?bbox=1,2,1.1,2.1&bbox=1,2,1.1,2.1&project=${project}`))
          .status,
      ).toBe(400);
    expect((await get("/api/street-network/water-crossings?bbox=1,2,1.1,2.1&bbox=5")).status).toBe(400);
    const upload = await write(
      request(app.getHttpServer()).post(`/api/projects/${project}/geodata/osm/upload?name=a&name=b`),
    )
      .set("Content-Type", "application/octet-stream")
      .send(Buffer.from("not a pbf"));
    expect(upload.status).toBeLessThan(500);
  });

  it("saves a logo the page made, and refuses one that names a file on the server", async () => {
    const png =
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
    const path = `/api/projects/${project}/drawings/schematic`;
    const bad = await put(path, {
      doc: { pins: {}, labels: {}, logo: { src: "/etc/passwd", w: 10, h: 10 } },
      baseVersion: null,
    });
    expect(bad.status).toBe(400);
    const good = await put(path, {
      doc: { pins: {}, labels: {}, logo: { src: png, w: 10, h: 10 } },
      baseVersion: null,
    });
    expect(good.status).toBe(200);
    expect(good.body.drawing.doc.logo.src).toBe(png);
  });
});
