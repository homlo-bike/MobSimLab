import { randomUUID } from "node:crypto";
import type { NestExpressApplication } from "@nestjs/platform-express";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AppConfig } from "../src/config/env";
import { BIN_DAYS } from "../src/projects/upkeep";
import { MAX_OPEN_RUNS_PER_USER } from "../src/simulation/runs.service";
import { readZip } from "../src/tool-runner/zip.mts";
import { createApp, testConfig } from "./support/app";
import { startDatabase, type TestDatabase } from "./support/database";
import { cookieValue, signIn, startIdp, type TestIdp } from "./support/idp";

/** Integration: projects home actions, project roles and per-user preferences. */
describe("projects", () => {
  let db: TestDatabase;
  let idp: TestIdp;
  let app: NestExpressApplication;
  let config: AppConfig;
  const browsers: Record<string, { cookie: string; csrf: string; id: string }> = {};

  async function login(sub: string): Promise<void> {
    const res = await signIn(app, idp, sub);
    const token = cookieValue(res, "msl_session");
    if (!token) throw new Error(`${sub} could not sign in: ${String(res.headers.location)}`);
    const cookie = `msl_session=${token}`;
    const me = (await request(app.getHttpServer()).get("/api/auth/me").set("Cookie", cookie)).body;
    browsers[sub] = { cookie, csrf: me.csrfToken, id: me.user.id };
  }

  const as = (sub: string) => {
    const b = browsers[sub];
    if (!b) throw new Error(`${sub} is not signed in`);
    const server = app.getHttpServer();
    const write = (r: request.Test) =>
      r.set("Cookie", b.cookie).set("Origin", config.publicUrl.origin).set("X-CSRF-Token", b.csrf);
    return {
      get: (path: string) => request(server).get(path).set("Cookie", b.cookie),
      post: (path: string, body: object = {}) => write(request(server).post(path)).send(body),
      put: (path: string, body: object) => write(request(server).put(path)).send(body),
      patch: (path: string, body: object) => write(request(server).patch(path)).send(body),
      del: (path: string, body: object = {}) => write(request(server).delete(path)).send(body),
    };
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
    await login("carol");
    // Carol is a Viewer on the instance: read-only on every project, whatever her project role.
    await as("alice").patch(`/api/admin/users/${browsers.carol?.id}`, { role: "viewer" });
    await login("carol");
  }, 180_000);

  afterAll(async () => {
    await app?.close();
    await idp?.server.stop();
    await db?.container.stop();
  });

  let lakeside = "";

  it("creates a project owned by the creator and lists it on their home only", async () => {
    const res = await as("alice").post("/api/projects", {
      name: "Lakeside network",
      areaName: "Lakeside",
      modes: ["bus", "tram", "tram"],
    });
    expect(res.status).toBe(201);
    expect(res.body.project).toMatchObject({
      name: "Lakeside network",
      myRole: "owner",
      modes: ["bus", "tram"],
      memberCount: 1,
      owner: { id: browsers.alice?.id },
    });
    lakeside = res.body.project.id;
    expect((await as("alice").get("/api/projects")).body.projects.map((p: { id: string }) => p.id)).toEqual([
      lakeside,
    ]);
    expect((await as("bob").get("/api/projects")).body.projects).toEqual([]);
    // Someone without access cannot tell the project exists.
    expect((await as("bob").get(`/api/projects/${lakeside}`)).status).toBe(404);
    expect((await as("carol").post("/api/projects", { name: "Nope" })).status).toBe(403);
    expect((await as("alice").post("/api/projects", { name: "  " })).status).toBe(400);
  });

  it("shares with people by e-mail and caps the role by the instance role", async () => {
    const add = await as("alice").post(`/api/projects/${lakeside}/members`, {
      email: "BOB@example.org",
      role: "editor",
    });
    expect(add.status).toBe(201);
    expect(add.body.members.map((m: { role: string }) => m.role)).toEqual(["owner", "editor"]);
    await as("alice").post(`/api/projects/${lakeside}/members`, {
      email: "carol@example.org",
      role: "editor",
    });
    expect(
      (
        await as("alice").post(`/api/projects/${lakeside}/members`, {
          email: "bob@example.org",
          role: "viewer",
        })
      ).status,
    ).toBe(409);
    expect(
      (
        await as("alice").post(`/api/projects/${lakeside}/members`, {
          email: "zed@example.org",
          role: "viewer",
        })
      ).status,
    ).toBe(404);

    expect((await as("bob").get("/api/projects")).body.projects[0].myRole).toBe("editor");
    expect((await as("carol").get("/api/projects")).body.projects[0].myRole).toBe("viewer");
    // Editors rename; Viewers cannot; only the owner manages access.
    expect(
      (await as("bob").patch(`/api/projects/${lakeside}`, { name: "Lakeside 2030" })).body.project.name,
    ).toBe("Lakeside 2030");
    expect((await as("carol").patch(`/api/projects/${lakeside}`, { name: "x" })).status).toBe(403);
    // The project's country: chosen by an Editor, cleared to be found again; not by a Viewer, not a bad code.
    expect((await as("alice").get(`/api/projects/${lakeside}`)).body.project.country).toBeNull();
    expect(
      (await as("bob").patch(`/api/projects/${lakeside}`, { country: "sy" })).body.project.country,
    ).toEqual({
      code: "SY",
      source: "planner",
    });
    expect((await as("carol").patch(`/api/projects/${lakeside}`, { country: "LB" })).status).toBe(403);
    expect((await as("bob").patch(`/api/projects/${lakeside}`, { country: "SYR" })).status).toBe(400);
    expect(
      (await as("bob").patch(`/api/projects/${lakeside}`, { country: null })).body.project.country,
    ).toBeNull();
    expect(
      (
        await as("bob").post(`/api/projects/${lakeside}/members`, {
          email: "carol@example.org",
          role: "viewer",
        })
      ).status,
    ).toBe(403);
    expect((await as("bob").post(`/api/projects/${lakeside}/archive`)).status).toBe(403);

    const role = await as("alice").put(`/api/projects/${lakeside}/members/${browsers.bob?.id}`, {
      role: "viewer",
    });
    expect(role.body.members.find((m: { userId: string }) => m.userId === browsers.bob?.id).role).toBe(
      "viewer",
    );
    expect(
      (await as("alice").put(`/api/projects/${lakeside}/members/${browsers.alice?.id}`, { role: "viewer" }))
        .status,
    ).toBe(409);
  });

  it("shares only with e-mail addresses the sign-in provider verified", async () => {
    // Security review (L4): an account at a provider that does not verify e-mails must not receive another
    // person's invitations by claiming their address.
    const fake = await signIn(app, idp, "mallory", { email: "dave@example.org", email_verified: false });
    expect(fake.headers.location).toBe("/");
    const created = await as("alice").post("/api/projects", { name: "Verified sharing", modes: ["bus"] });
    const id = created.body.project.id as string;
    const refused = await as("alice").post(`/api/projects/${id}/members`, {
      email: "dave@example.org",
      role: "viewer",
    });
    expect(refused.status).toBe(404);
    await login("dave");
    const added = await as("alice").post(`/api/projects/${id}/members`, {
      email: "Dave@Example.org",
      role: "viewer",
    });
    expect(added.status).toBe(201);
    const ids = added.body.members.map((m: { userId: string }) => m.userId);
    expect(ids).toContain(browsers.dave?.id);
  });

  it("suggests people to add while the owner types: verified, active, not yet members", async () => {
    const created = await as("alice").post("/api/projects", { name: "Suggestions", modes: ["bus"] });
    const id = created.body.project.id as string;
    const suggest = (who: string, q: string) =>
      as(who).get(`/api/projects/${id}/member-suggestions?q=${encodeURIComponent(q)}`);
    const emails = async (q: string) =>
      ((await suggest("alice", q)).body.people as { email: string }[]).map((p) => p.email).sort();
    // Mallory's unverified dave@example.org is never offered; the owner herself is a member already.
    expect(await emails("example.org")).toEqual(["bob@example.org", "carol@example.org", "dave@example.org"]);
    expect(await emails("BO")).toEqual(["bob@example.org"]);
    // `%` and `_` are taken as text, not as wildcards.
    expect(await emails("b%")).toEqual([]);
    await as("alice").post(`/api/projects/${id}/members`, { email: "bob@example.org", role: "editor" });
    expect(await emails("example.org")).toEqual(["carol@example.org", "dave@example.org"]);
    // Only the owner gets suggestions; two letters at least.
    expect((await suggest("bob", "example")).status).toBe(403);
    expect((await suggest("alice", "b")).status).toBe(400);
    // Leave Bob's project list as the later tests expect it.
    expect((await as("alice").del(`/api/projects/${id}/members/${browsers.bob?.id}`)).status).toBe(200);
  });

  it("suggests only people the owner already shares a project with (code review 2026-12-21, H6)", async () => {
    // Anyone may create a project and own it: suggestions must not list everyone on the instance.
    await login("erin");
    const created = await as("erin").post("/api/projects", { name: "Erin's own", modes: ["bus"] });
    const id = created.body.project.id as string;
    const emails = async (who: string, project: string, q: string) =>
      (
        (await as(who).get(`/api/projects/${project}/member-suggestions?q=${encodeURIComponent(q)}`)).body
          .people as { email: string }[]
      ).map((p) => p.email);
    expect(await emails("erin", id, "example.org")).toEqual([]);
    const mine = (await as("alice").post("/api/projects", { name: "Alice and Erin", modes: ["bus"] })).body
      .project.id as string;
    expect(await emails("alice", mine, "erin")).toEqual([]);
    // Typing the whole address still adds her.
    expect(
      (await as("alice").post(`/api/projects/${mine}/members`, { email: "erin@example.org", role: "viewer" }))
        .status,
    ).toBe(201);
    // Now they work together: Erin is offered Alice, but nobody else.
    expect(await emails("erin", id, "example.org")).toEqual(["alice@example.org"]);
    expect(
      (await as("alice").del(`/api/projects/${mine}`, { confirmName: "Alice and Erin" })).status,
    ).toBeLessThan(300);
    // A deleted project no longer counts as working together.
    expect(await emails("erin", id, "example.org")).toEqual([]);
    expect((await as("erin").del(`/api/projects/${id}`, { confirmName: "Erin's own" })).status).toBeLessThan(
      300,
    );
  });

  it("lets a member leave and the owner remove members", async () => {
    expect((await as("carol").del(`/api/projects/${lakeside}/members/${browsers.carol?.id}`)).status).toBe(
      200,
    );
    expect((await as("carol").get("/api/projects")).body.projects).toEqual([]);
    expect((await as("bob").del(`/api/projects/${lakeside}/members/${browsers.alice?.id}`)).status).toBe(403);
    expect((await as("alice").del(`/api/projects/${lakeside}/members/${browsers.alice?.id}`)).status).toBe(
      409,
    );
  });

  it("lets anyone signed in find and open a public project, read-only", async () => {
    expect((await as("carol").get(`/api/projects/${lakeside}`)).status).toBe(404);
    expect((await as("carol").get("/api/projects?public=true")).body.projects).toEqual([]);
    // Only the owner chooses, and making it public needs the licence notice confirmed.
    expect(
      (await as("bob").put(`/api/projects/${lakeside}/visibility`, { visibility: "public" })).status,
    ).toBe(403);
    expect(
      (await as("alice").put(`/api/projects/${lakeside}/visibility`, { visibility: "public" })).status,
    ).toBe(400);
    const pub = await as("alice").put(`/api/projects/${lakeside}/visibility`, {
      visibility: "public",
      licenceAccepted: true,
    });
    expect(pub.body.project).toMatchObject({ visibility: "public", viaPublic: false, myRole: "owner" });
    expect(
      (
        await as("alice").put(`/api/projects/${lakeside}/visibility`, {
          visibility: "public",
          licenceAccepted: true,
        })
      ).status,
    ).toBe(409);

    const opened = await as("carol").get(`/api/projects/${lakeside}`);
    expect(opened.body.project).toMatchObject({ myRole: "viewer", viaPublic: true, visibility: "public" });
    // Public projects show in their own list, not among Carol's projects.
    expect((await as("carol").get("/api/projects")).body.projects).toEqual([]);
    expect(
      (await as("carol").get("/api/projects?public=true")).body.projects.map((p: { id: string }) => p.id),
    ).toEqual([lakeside]);
    // Members do not see their own projects again in the public list.
    expect((await as("alice").get("/api/projects?public=true")).body.projects).toEqual([]);
    // Read-only: no changes, no copies, and no look at who has access.
    expect((await as("carol").patch(`/api/projects/${lakeside}`, { name: "x" })).status).toBe(403);
    expect((await as("carol").post(`/api/projects/${lakeside}/duplicate`)).status).toBe(403);
    expect((await as("carol").get(`/api/projects/${lakeside}/mslab`)).status).toBe(403);
    expect((await as("carol").get(`/api/projects/${lakeside}/members`)).status).toBe(403);
    expect(
      (await as("carol").put(`/api/projects/${lakeside}/visibility`, { visibility: "private" })).status,
    ).toBe(403);
    // Private again: gone for Carol. Then public once more for the tests below.
    await as("alice").put(`/api/projects/${lakeside}/visibility`, { visibility: "private" });
    expect((await as("carol").get(`/api/projects/${lakeside}`)).status).toBe(404);
    expect((await as("carol").get("/api/projects?public=true")).body.projects).toEqual([]);
    await as("alice").put(`/api/projects/${lakeside}/visibility`, {
      visibility: "public",
      licenceAccepted: true,
    });
  });

  const railway = {
    origin: [8.54, 47.37],
    mode: "tram",
    stations: [{ id: 1, name: "Riverside" }],
    tracks: [],
    switches: [],
  };

  it("saves drawings with the project, refuses stale saves and lets readers open them", async () => {
    const path = `/api/projects/${lakeside}/drawings`;
    expect((await as("alice").get(path)).body.drawings).toEqual({});

    const first = await as("alice").put(`${path}/railway`, { doc: railway, baseVersion: null });
    expect(first.status).toBe(200);
    expect(first.body.drawing).toMatchObject({ kind: "railway", version: 1, schemaVersion: 1, doc: railway });
    expect(first.body.drawing.updatedBy.id).toBe(browsers.alice?.id);

    // A second tab that also started from nothing is refused and gets the saved drawing back.
    const stale = await as("alice").put(`${path}/railway`, { doc: railway, baseVersion: null });
    expect(stale.status).toBe(409);
    expect(stale.body.current).toMatchObject({ version: 1, doc: railway });

    const moved = { ...railway, stations: [{ id: 1, name: "Old Town" }] };
    const second = await as("alice").put(`${path}/railway`, { doc: moved, baseVersion: 1 });
    expect(second.body.drawing.version).toBe(2);
    expect((await as("alice").put(`${path}/railway`, { doc: railway, baseVersion: 1 })).status).toBe(409);

    // The answer passes each document on as Postgres's JSON text: the same part as a save gives back, and text
    // and numbers come back as saved.
    const odd = [
      {
        way: 42,
        bus_lane: true,
        note: 'a "quoted" \\ back\u2028slash, Ünïcödé 🚋 دمشق',
        share: 0.1 + 0.2,
        tiny: 1e-7,
      },
    ];
    const setups = await as("alice").put(`${path}/street-setups`, { doc: odd, baseVersion: null });
    expect(setups.status).toBe(200);
    const all = (await as("alice").get(path)).body.drawings;
    expect(Object.keys(all).sort()).toEqual(["railway", "street-setups"]);
    expect(all.railway.doc).toEqual(moved);
    expect(all.railway).toEqual(second.body.drawing);
    expect(all["street-setups"]).toEqual(setups.body.drawing);
    expect(all["street-setups"].doc).toEqual(odd);
    // One kind only, as a window loads a drawing someone else just saved.
    const one = (await as("alice").get(`${path}?kind=railway`)).body.drawings;
    expect(Object.keys(one)).toEqual(["railway"]);
    expect((await as("alice").get(`${path}?kind=noise`)).status).toBe(400);

    // Bob is a Viewer now and Carol reaches the project through its link: both read, neither writes.
    expect((await as("bob").get(path)).body.drawings.railway.version).toBe(2);
    expect((await as("carol").get(path)).body.drawings.railway.version).toBe(2);
    expect((await as("bob").put(`${path}/railway`, { doc: railway, baseVersion: 2 })).status).toBe(403);

    // Unknown kinds and documents the editors could not open again are refused.
    expect((await as("alice").put(`${path}/noise`, { doc: {}, baseVersion: null })).status).toBe(400);
    expect((await as("alice").put(`${path}/railway`, { doc: { mode: "tram" }, baseVersion: 2 })).status).toBe(
      400,
    );
    expect(
      (await as("alice").put(`${path}/street-setups`, { doc: [{ way: "x" }], baseVersion: 1 })).status,
    ).toBe(400);
    // Drawings may be larger than other requests (100 kB): a 300 kB street setup list saves.
    const big = Array.from({ length: 6000 }, (_, i) => ({ way: i, note: "x".repeat(40) }));
    expect((await as("alice").put(`${path}/street-setups`, { doc: big, baseVersion: 1 })).status).toBe(200);
    // Own vehicles and fleet: own vehicle ids start with `own-`.
    const fleet = {
      vehicles: [{ id: "own-town-bus", name: "Town bus", mode: "bus", length_m: 12 }],
      units: [{ id: "u1", vehicle: "own-town-bus", number: "101", status: "active" }],
    };
    expect((await as("alice").put(`${path}/fleet`, { doc: fleet, baseVersion: null })).status).toBe(200);
    expect(
      (
        await as("alice").put(`${path}/fleet`, {
          doc: { vehicles: [{ id: "siemens_avenio", name: "Avenio", mode: "tram" }], units: [] },
          baseVersion: 1,
        })
      ).status,
    ).toBe(400);
    // Project preferences: assumption values by id, numbers only.
    const prefs = {
      values: { "street.mixed_traffic_delay_share": 0.3, "street.bus_lane_delay_share": 0.05 },
    };
    expect((await as("alice").put(`${path}/preferences`, { doc: prefs, baseVersion: null })).status).toBe(
      200,
    );
    expect(
      (
        await as("alice").put(`${path}/preferences`, {
          doc: { values: { "street.x": "a lot" } },
          baseVersion: 1,
        })
      ).status,
    ).toBe(400);
    expect(
      (await as("alice").put(`${path}/preferences`, { doc: { values: { "Not An Id": 1 } }, baseVersion: 1 }))
        .status,
    ).toBe(400);
    expect((await as("alice").get(path)).body.drawings.preferences.doc).toEqual(prefs);
    // Schematic edits: moved stations as points, name places 0 to 7.
    const schematic = { origin: [4.9, 52.37], pins: { centraal: [120, -40] }, labels: { centraal: 2 } };
    expect((await as("alice").put(`${path}/schematic`, { doc: schematic, baseVersion: null })).status).toBe(
      200,
    );
    expect(
      (
        await as("alice").put(`${path}/schematic`, {
          doc: { pins: { centraal: "here" }, labels: {} },
          baseVersion: 1,
        })
      ).status,
    ).toBe(400);
    expect(
      (await as("alice").put(`${path}/schematic`, { doc: { pins: {}, labels: { a: 9 } }, baseVersion: 1 }))
        .status,
    ).toBe(400);
    // Statuses, name rotations and drawn areas (tariff zones, landmarks).
    const extras = {
      ...schematic,
      statuses: { centraal: ["central_station", "airport"] },
      rotate: { centraal: -45 },
      areas: [
        {
          id: "a1",
          name: "Zone A",
          kind: "zone",
          color: "#dc2626",
          points: [
            [0, 0],
            [100, 0],
            [0, 100],
          ],
        },
      ],
    };
    expect((await as("alice").put(`${path}/schematic`, { doc: extras, baseVersion: 1 })).status).toBe(200);
    // The same edits again, keys in another order, are no change: no new version (O32).
    const reordered = Object.fromEntries(Object.entries(extras).reverse());
    const same = await as("alice").put(`${path}/schematic`, { doc: reordered, baseVersion: 2 });
    expect(same.status).toBe(200);
    expect(same.body.drawing.version).toBe(2);
    // The project card's picture alone is kept without a new version either.
    const thumb = {
      w: 280,
      h: 96,
      lines: [
        {
          color: "#c81e1e",
          points: [
            [8, 8],
            [272, 88],
          ],
        },
      ],
    };
    const pictured = await as("alice").put(`${path}/schematic`, {
      doc: { ...extras, thumb },
      baseVersion: 2,
    });
    expect(pictured.body.drawing).toMatchObject({ version: 2, doc: { thumb } });
    expect((await as("alice").get(`${path}?kind=schematic`)).body.drawings.schematic.doc.thumb).toEqual(
      thumb,
    );
    // Closed and under construction, as the station pop-up offers them, are saved too.
    const planned = await as("alice").put(`${path}/schematic`, {
      doc: { ...extras, thumb, statuses: { centraal: ["closed", "under_construction"] } },
      baseVersion: 2,
    });
    expect(planned.status).toBe(200);
    expect(planned.body.drawing.version).toBe(3);
    expect(
      (
        await as("alice").put(`${path}/schematic`, {
          doc: { ...extras, thumb },
          baseVersion: 3,
        })
      ).body.drawing.version,
    ).toBe(4);
    expect(
      (
        await as("alice").put(`${path}/schematic`, {
          doc: { ...extras, statuses: { centraal: ["castle"] } },
          baseVersion: 4,
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await as("alice").put(`${path}/schematic`, {
          doc: { ...extras, areas: [{ ...extras.areas[0], points: [[0, 0]] }] },
          baseVersion: 4,
        })
      ).status,
    ).toBe(400);
    // Tables tab scenarios: named copies of the design, at most 20.
    const scenario = (id: string) => ({
      id,
      name: `Scenario ${id}`,
      savedAt: "2026-11-10T12:00:00.000Z",
      railway: null,
      streetLines: { lines: [] },
    });
    expect(
      (await as("alice").put(`${path}/scenarios`, { doc: { scenarios: [scenario("a")] }, baseVersion: null }))
        .status,
    ).toBe(200);
    const many = Array.from({ length: 21 }, (_, i) => scenario(String(i)));
    expect(
      (await as("alice").put(`${path}/scenarios`, { doc: { scenarios: many }, baseVersion: 1 })).status,
    ).toBe(400);
    expect(
      (
        await as("alice").put(`${path}/scenarios`, {
          doc: { scenarios: [{ ...scenario("b"), name: " " }] },
          baseVersion: 1,
        })
      ).status,
    ).toBe(400);
    // Other routes keep the small limit.
    expect(
      (await as("alice").patch(`/api/projects/${lakeside}`, { description: "x".repeat(200_000) })).status,
    ).toBe(413);
  });

  it("records who changed each project value, when, from what to what and why", async () => {
    const path = `/api/projects/${lakeside}`;
    const mixed = "street.mixed_traffic_delay_share";
    const lane = "street.bus_lane_delay_share";
    const history = async (query = "") =>
      (await as("carol").get(`${path}/value-history${query}`)).body.history;
    // The first save (in the drawings test) set both values.
    const first = await history();
    expect(first.map((h: { id: string }) => h.id).sort()).toEqual([lane, mixed]);
    expect(first[0]).toMatchObject({
      kind: "changed",
      before: { value: null, reason: null },
      reason: null,
      by: { id: browsers.alice?.id },
    });
    // A changed value with a reason, and a value reset to the library's.
    const v2 = { values: { [mixed]: 0.35 }, reasons: { [mixed]: "  Survey of 2026  " } };
    expect((await as("alice").put(`${path}/drawings/preferences`, { doc: v2, baseVersion: 1 })).status).toBe(
      200,
    );
    // A reason given later for the same number.
    const v3 = { values: { [mixed]: 0.35 }, reasons: { [mixed]: "Survey of 2026, peak hour" } };
    expect((await as("alice").put(`${path}/drawings/preferences`, { doc: v3, baseVersion: 2 })).status).toBe(
      200,
    );
    // Saving the same values again records nothing and makes no new version.
    const again = await as("alice").put(`${path}/drawings/preferences`, { doc: v3, baseVersion: 3 });
    expect(again.status).toBe(200);
    expect(again.body.drawing.version).toBe(3);
    const all = await history();
    expect(all).toHaveLength(5);
    expect(all.slice(0, 3)).toMatchObject([
      {
        id: mixed,
        kind: "reason",
        before: { value: 0.35, reason: "Survey of 2026" },
        after: { value: 0.35, reason: "Survey of 2026, peak hour" },
        reason: "Survey of 2026, peak hour",
      },
      {
        id: mixed,
        kind: "changed",
        before: { value: 0.3 },
        after: { value: 0.35, reason: "Survey of 2026" },
      },
      { id: lane, kind: "changed", before: { value: 0.05 }, after: { value: null }, reason: null },
    ]);
    expect(all[0].by.id).toBe(browsers.alice?.id);
    expect(Date.parse(all[0].at)).toBeGreaterThan(0);
    // One value, and paging back.
    expect((await history(`?id=${mixed}`)).map((h: { kind: string }) => h.kind)).toEqual([
      "reason",
      "changed",
      "changed",
    ]);
    const page = await history(`?limit=2`);
    expect(page).toHaveLength(2);
    expect(await history(`?before=${page[1].seq}`)).toEqual(all.slice(2));
    expect((await as("carol").get(`${path}/value-history?id=Not%20An%20Id`)).status).toBe(400);
    // Reasons are short text.
    expect(
      (
        await as("alice").put(`${path}/drawings/preferences`, {
          doc: { ...v3, reasons: { [mixed]: "x".repeat(501) } },
          baseVersion: 4,
        })
      ).status,
    ).toBe(400);
  });

  it("duplicates into a project the caller owns", async () => {
    const dup = await as("bob").post(`/api/projects/${lakeside}/duplicate`);
    expect(dup.status).toBe(201);
    expect(dup.body.project).toMatchObject({ name: "Lakeside 2030 (copy)", myRole: "owner", memberCount: 1 });
    // The copy starts with the drawings, at version 1, and Bob may change them there.
    const copied = (await as("bob").get(`/api/projects/${dup.body.project.id}/drawings`)).body.drawings;
    expect(copied.railway).toMatchObject({ version: 1, doc: { stations: [{ name: "Old Town" }] } });
    expect(
      (
        await as("bob").put(`/api/projects/${dup.body.project.id}/drawings/railway`, {
          doc: railway,
          baseVersion: 1,
        })
      ).status,
    ).toBe(200);
    const names = (await as("bob").get("/api/projects")).body.projects.map((p: { name: string }) => p.name);
    expect(names.sort()).toEqual(["Lakeside 2030", "Lakeside 2030 (copy)"]);
  });

  it("archives for everyone and brings back", async () => {
    expect(
      (await as("alice").post(`/api/projects/${lakeside}/archive`)).body.project.archivedAt,
    ).toBeTruthy();
    expect((await as("bob").get("/api/projects")).body.projects.map((p: { name: string }) => p.name)).toEqual(
      ["Lakeside 2030 (copy)"],
    );
    expect((await as("bob").get("/api/projects?archived=true")).body.projects[0].id).toBe(lakeside);
    expect((await as("alice").post(`/api/projects/${lakeside}/archive`)).status).toBe(409);
    expect(
      (await as("alice").post(`/api/projects/${lakeside}/unarchive`)).body.project.archivedAt,
    ).toBeNull();
  });

  it("deletes only when the owner types the name, and audits each change on the project's chain", async () => {
    expect((await as("alice").del(`/api/projects/${lakeside}`, { confirmName: "Lakeside" })).status).toBe(
      400,
    );
    expect((await as("bob").del(`/api/projects/${lakeside}`, { confirmName: "Lakeside 2030" })).status).toBe(
      403,
    );
    expect(
      (await as("alice").del(`/api/projects/${lakeside}`, { confirmName: "Lakeside 2030" })).status,
    ).toBe(200);
    expect((await as("alice").get(`/api/projects/${lakeside}`)).status).toBe(404);
    expect((await as("bob").get("/api/projects")).body.projects).toHaveLength(1);

    const sql = await db.superuser();
    const { rows } = await sql.query<{ action: string }>(
      "SELECT action FROM audit.record WHERE chain = $1 ORDER BY seq",
      [`project:${lakeside}`],
    );
    const verify = await sql.query<{ broken: string | null }>("SELECT audit.verify($1) AS broken", [
      `project:${lakeside}`,
    ]);
    await sql.end();
    expect(rows.map((r) => r.action)).toEqual([
      "project.created",
      "project.member_added",
      "project.member_added",
      "project.updated",
      // The country chosen, then cleared.
      "project.updated",
      "project.updated",
      "project.member_role_changed",
      "project.member_left",
      "project.visibility_changed",
      "project.visibility_changed",
      "project.visibility_changed",
      "project.drawing_saved",
      "project.drawing_saved",
      "project.drawing_saved",
      "project.drawing_saved",
      // The own vehicles and fleet drawing saved in the drawings test.
      "project.drawing_saved",
      // The preferences drawing sets two values.
      "project.drawing_saved",
      "project.value_changed",
      "project.value_changed",
      // The four schematic drawings saved in the drawings test.
      "project.drawing_saved",
      "project.drawing_saved",
      "project.drawing_saved",
      "project.drawing_saved",
      // The scenarios drawing saved in the drawings test.
      "project.drawing_saved",
      // The value history test: a change and a reset, and a reason given later (the same values again save
      // nothing).
      "project.drawing_saved",
      "project.value_changed",
      "project.value_changed",
      "project.drawing_saved",
      "project.value_reason",
      "project.duplicated",
      "project.archived",
      "project.unarchived",
      "project.deleted",
    ]);
    expect(verify.rows[0]?.broken).toBeNull();
  });

  it("keeps a deleted project in its Owner's bin and lets the Owner bring it back", async () => {
    const binIds = async (who: string) =>
      (await as(who).get("/api/projects?bin=true")).body.projects.map((p: { id: string }) => p.id);
    const bin = (await as("alice").get("/api/projects?bin=true")).body.projects;
    // Newest deletion first: Lakeside, then any project an earlier test deleted.
    expect(bin[0]).toMatchObject({ id: lakeside, name: "Lakeside 2030", myRole: "owner" });
    // The date the delete dialog promises: BIN_DAYS after the deletion, when the upkeep removes it for good.
    expect((Date.parse(bin[0].purgeAt) - Date.parse(bin[0].deletedAt)) / 86_400_000).toBe(BIN_DAYS);
    // Only the Owner sees it there and brings it back: a member gets 403, someone without access 404, even though
    // the project is public (left public by the visibility test), so its being in the bin does not show.
    expect(await binIds("bob")).not.toContain(lakeside);
    expect((await as("bob").post(`/api/projects/${lakeside}/restore`)).status).toBe(403);
    expect((await as("carol").post(`/api/projects/${lakeside}/restore`)).status).toBe(404);
    expect((await as("alice").get(`/api/projects/${lakeside}`)).status).toBe(404);

    const back = await as("alice").post(`/api/projects/${lakeside}/restore`);
    expect(back.status).toBe(200);
    expect(back.body.project).toMatchObject({ id: lakeside, name: "Lakeside 2030", archivedAt: null });
    expect(await binIds("alice")).not.toContain(lakeside);
    expect((await as("bob").get(`/api/projects/${lakeside}`)).status).toBe(200);
    expect((await as("bob").get("/api/projects")).body.projects.map((p: { id: string }) => p.id)).toContain(
      lakeside,
    );
    // A project that is not in the bin, and one that does not exist.
    expect((await as("alice").post(`/api/projects/${lakeside}/restore`)).status).toBe(409);
    expect((await as("alice").post(`/api/projects/${randomUUID()}/restore`)).status).toBe(404);

    const sql = await db.superuser();
    const { rows } = await sql.query<{ action: string }>(
      "SELECT action FROM audit.record WHERE chain = $1 ORDER BY seq DESC LIMIT 2",
      [`project:${lakeside}`],
    );
    const verify = await sql.query<{ broken: string | null }>("SELECT audit.verify($1) AS broken", [
      `project:${lakeside}`,
    ]);
    await sql.end();
    expect(rows.map((r) => r.action)).toEqual(["project.restored", "project.deleted"]);
    expect(verify.rows[0]?.broken).toBeNull();
  });

  it("stores the language and other preferences on the account", async () => {
    expect((await as("bob").get("/api/auth/me")).body.user.preferences).toEqual({});
    const put = await as("bob").put("/api/auth/preferences", { language: "de", units: "metric" });
    expect(put.body.preferences).toEqual({ language: "de", units: "metric" });
    await as("bob").put("/api/auth/preferences", { language: "system" });
    expect((await as("bob").get("/api/auth/me")).body.user.preferences).toEqual({
      language: "system",
      units: "metric",
    });
    expect((await as("bob").put("/api/auth/preferences", { language: "<script>" })).status).toBe(400);
    expect((await as("bob").put("/api/auth/preferences", { colour: "red" })).status).toBe(400);
  });

  it("holds each person to a limit of runs queued or running at once", async () => {
    // Security review (L2): one member must not be able to fill the worker queue for everyone.
    const created = await as("alice").post("/api/projects", { name: "Run limit", modes: ["metro"] });
    const id = created.body.project.id as string;
    const sql = await db.superuser();
    const insert = (status: string) =>
      sql.query<{ id: string }>(
        `INSERT INTO simulation.run (project_id, kind, status, input, network, lines, created_by)
         VALUES ($1, 'capacity', $2, '{}', 'example:metro', '', $3) RETURNING id`,
        [id, status, browsers.alice?.id],
      );
    const done = (await insert("done")).rows[0]!.id;
    for (let i = 0; i < MAX_OPEN_RUNS_PER_USER; i++) await insert("queued");
    const res = await as("alice").post(`/api/projects/${id}/simulation-runs/${done}/rerun`, {});
    expect(res.status).toBe(429);
    expect(res.body.message).toContain(`the limit is ${MAX_OPEN_RUNS_PER_USER}`);
    await sql.query("DELETE FROM simulation.run WHERE project_id = $1", [id]);
    await sql.end();
  });
  it("shows another project's layer only to people who may open that project (code review 2026-12-21, H5)", async () => {
    const make = async (name: string) =>
      (await as("alice").post("/api/projects", { name, modes: ["bus"] })).body.project.id as string;
    const here = await make("Shown here");
    const secret = await make("Secret network");
    expect(
      (await as("alice").post(`/api/projects/${here}/members`, { email: "bob@example.org", role: "editor" }))
        .status,
    ).toBe(201);
    const stop = {
      type: "Feature",
      properties: { kind: "stop", name: "Hidden Square" },
      geometry: { type: "Point", coordinates: [8.5, 47.4] },
    };
    const layer = {
      projectId: secret,
      name: "Secret network",
      show: { lines: true, stops: true, depots: true, tracks: true },
      takenAt: "2026-12-21T00:00:00.000Z",
      snapshot: { lines: [], stops: [stop], depots: [], tracks: [] },
    };
    const path = `/api/projects/${here}/drawings`;
    expect(
      (await as("alice").put(`${path}/other-projects`, { doc: { layers: [layer] }, baseVersion: null }))
        .status,
    ).toBe(200);
    const read = async (who: string) => (await as(who).get(path)).body.drawings["other-projects"];

    // Bob may not open the secret project: he gets its name and settings, not its network.
    const bobs = await read("bob");
    expect(bobs.doc.layers[0]).toMatchObject({
      projectId: secret,
      name: "Secret network",
      unavailable: true,
      snapshot: { lines: [], stops: [], depots: [], tracks: [] },
    });
    expect(JSON.stringify(bobs)).not.toContain("Hidden Square");
    expect(JSON.stringify((await as("bob").get(`${path}/other-projects/versions/1`)).body)).not.toContain(
      "Hidden Square",
    );
    expect((await read("alice")).doc.layers[0].snapshot.stops).toEqual([stop]);

    // Bob's save of what he was shown keeps the snapshot for those who may open it.
    const toggled = { ...bobs.doc.layers[0], show: { ...bobs.doc.layers[0].show, stops: false } };
    const saved = await as("bob").put(`${path}/other-projects`, {
      doc: { layers: [toggled] },
      baseVersion: 1,
    });
    expect(saved.status).toBe(200);
    expect(JSON.stringify(saved.body)).not.toContain("Hidden Square");
    const alices = (await read("alice")).doc.layers[0];
    expect(alices.snapshot.stops).toEqual([stop]);
    expect(alices.show.stops).toBe(false);
    expect(alices).not.toHaveProperty("unavailable");

    // Neither the project file Bob saves nor his own copy holds it.
    const file = await request(app.getHttpServer())
      .get(`/api/projects/${here}/mslab`)
      .set("Cookie", browsers.bob!.cookie)
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () => cb(null, Buffer.concat(chunks)));
      });
    expect(file.status).toBe(200);
    const files = readZip(file.body as Buffer, {
      zipBytes: 1e9,
      entries: 1000,
      fileBytes: 1e9,
      totalBytes: 1e9,
      maxRatio: 1e9,
    });
    const inFile = files.get("data/other-projects.json")!.toString("utf8");
    // His file and his copy leave the layer out: nobody could refresh it there.
    expect(JSON.parse(inFile).doc.layers).toEqual([]);
    expect(inFile).not.toContain("Hidden Square");
    const copy = (await as("bob").post(`/api/projects/${here}/duplicate`)).body.project.id as string;
    // Even once Bob is let into the secret project, his copy never held its network.
    expect(
      (
        await as("alice").post(`/api/projects/${secret}/members`, {
          email: "bob@example.org",
          role: "viewer",
        })
      ).status,
    ).toBe(201);
    expect(
      (await as("bob").get(`/api/projects/${copy}/drawings`)).body.drawings["other-projects"].doc,
    ).toEqual({
      layers: [],
    });
    expect((await read("bob")).doc.layers[0].snapshot.stops).toEqual([stop]);
  });
});
