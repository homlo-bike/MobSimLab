import { createServer, type Server as HttpServer } from "node:http";
import type { AddressInfo } from "node:net";
import { NotFoundException } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { Server } from "socket.io";
import { io as connect, type Socket as ClientSocket } from "socket.io-client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cookieValue, LIVE_PATH, LiveGateway } from "../src/collab/live.gateway";
import { LiveHub } from "../src/collab/live.hub";
import { toolWhere } from "../src/agents/live";
import { SessionService } from "../src/auth/session.service";
import { APP_CONFIG } from "../src/config/config.module";
import { DATABASE } from "../src/db/database";
import { ProjectsService } from "../src/projects/projects.service";
import { whereBody } from "../src/collab/live.types";

const ORIGIN = "https://plans.example.org";
const P1 = "11111111-1111-4111-8111-111111111111";
const P2 = "22222222-2222-4222-8222-222222222222";

/** Sessions by cookie value, and who may read which project. */
const users: Record<string, { userId: string; name: string; role: string; picture: string | null }> = {
  ana: { userId: "aaaaaaaa-0000-4000-8000-000000000001", name: "Ana", role: "user", picture: "p1" },
  ben: { userId: "aaaaaaaa-0000-4000-8000-000000000002", name: "Ben", role: "user", picture: null },
  out: { userId: "aaaaaaaa-0000-4000-8000-000000000003", name: "Out", role: "restricted", picture: null },
};
let access: Record<string, string[]>;

const sessions = {
  cookieName: "msl_session",
  resolve: async (token: string) => {
    const u = users[token];
    return u
      ? {
          tokenHash: Buffer.from(token),
          actor: { userId: u.userId, role: u.role, status: "active" },
          email: null,
          displayName: u.name,
        }
      : null;
  },
};
const projects = {
  authorize: async (actor: { userId: string }, id: string) => {
    if (!(access[id] ?? []).includes(actor.userId)) throw new NotFoundException("project not found");
    return "editor";
  },
};
const db = {
  selectFrom: () => ({
    select: () => ({
      where: (_c: string, _o: string, id: string) => ({
        executeTakeFirst: async () => ({
          picture_hash: Object.values(users).find((u) => u.userId === id)?.picture ?? null,
        }),
      }),
    }),
  }),
};

let http: HttpServer;
let ioServer: Server;
let hub: LiveHub;
let url: string;
const clients: ClientSocket[] = [];

beforeEach(async () => {
  access = { [P1]: [users.ana!.userId, users.ben!.userId], [P2]: [users.ana!.userId] };
  http = createServer();
  ioServer = new Server(http, { path: LIVE_PATH });
  hub = new LiveHub();
  const gateway = new LiveGateway(
    hub,
    sessions as never,
    projects as never,
    { publicUrl: new URL(ORIGIN) } as never,
    db as never,
  );
  gateway.afterInit(ioServer);
  ioServer.on("connection", (s) => {
    gateway.handleConnection(s);
    s.on("disconnect", () => gateway.handleDisconnect(s));
  });
  await new Promise<void>((r) => http.listen(0, "127.0.0.1", r));
  url = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
});

afterEach(async () => {
  for (const c of clients.splice(0)) c.disconnect();
  await new Promise<void>((r) => ioServer.close(() => r()));
});

/** Purpose: a browser window: connects with a session cookie and an origin. */
function open(cookie: string | null, origin = ORIGIN): ClientSocket {
  const headers: Record<string, string> = { origin };
  if (cookie) headers.cookie = `other=1; msl_session=${cookie}`;
  const c = connect(url, {
    path: LIVE_PATH,
    transports: ["websocket"],
    extraHeaders: headers,
    reconnection: false,
  });
  clients.push(c);
  return c;
}

const refused = (c: ClientSocket) =>
  new Promise<string>((resolve, reject) => {
    c.on("connect", () => reject(new Error("connected")));
    c.on("connect_error", (e) => resolve(e.message));
  });
const connected = (c: ClientSocket) =>
  new Promise<void>((resolve, reject) => {
    c.on("connect", () => resolve());
    c.on("connect_error", (e) => reject(e));
  });
const join = (c: ClientSocket, id: string) =>
  new Promise<{
    ok: boolean;
    me?: string;
    peers?: { userId: string; name: string; picture: string | null }[];
  }>((r) => c.emit("join", id, r));
const next = <T>(c: ClientSocket, event: string) => new Promise<T>((r) => c.once(event, r));

describe("live connection of a shared project", () => {
  it("refuses a page on another site, a missing session and a restricted user", async () => {
    expect(await refused(open("ana", "https://evil.example"))).toBe("not signed in");
    expect(await refused(open(null))).toBe("not signed in");
    expect(await refused(open("nobody"))).toBe("not signed in");
    expect(await refused(open("out"))).toBe("not signed in");
  });

  it("joins only projects the person may read", async () => {
    const ben = open("ben");
    await connected(ben);
    expect(await join(ben, P2)).toEqual({ ok: false, error: "not found" });
    expect(await join(ben, "not-a-uuid")).toEqual({ ok: false, error: "not found" });
    expect((await join(ben, P1)).ok).toBe(true);
  });

  it("tells each person who is there, where they are, and when they leave", async () => {
    const ana = open("ana");
    await connected(ana);
    expect((await join(ana, P1)).peers).toEqual([]);
    const ben = open("ben");
    await connected(ben);
    const arrived = next<{ userId: string; name: string }>(ana, "peer");
    const joined = await join(ben, P1);
    expect(joined.peers).toEqual([
      expect.objectContaining({ userId: users.ana!.userId, name: "Ana", picture: "p1" }),
    ]);
    expect(await arrived).toMatchObject({ userId: users.ben!.userId, name: "Ben" });

    const moved = next<{ where: unknown }>(ana, "peer");
    ben.emit("where", {
      tab: "create",
      view: "rail",
      object: { type: "station", id: 12 },
      shape: {
        type: "FeatureCollection",
        features: [
          {
            type: "Feature",
            properties: { secret: "dropped" },
            geometry: { type: "Point", coordinates: [36.3, 33.5] },
          },
        ],
      },
    });
    expect((await moved).where).toEqual({
      tab: "create",
      view: "rail",
      object: { type: "station", id: "12" },
      shape: {
        type: "FeatureCollection",
        features: [
          { type: "Feature", properties: {}, geometry: { type: "Point", coordinates: [36.3, 33.5] } },
        ],
      },
    });

    const left = next<{ id: string }>(ana, "left");
    ben.disconnect();
    expect((await left).id).toBe(joined.me);
  });

  it("passes on drawings saved, only to the project's room", async () => {
    const ana = open("ana");
    const ben = open("ben");
    await Promise.all([connected(ana), connected(ben)]);
    await join(ana, P2);
    await join(ben, P1);
    let benHeard = false;
    ben.on("saved", () => (benHeard = true));
    const heard = next<{ kind: string; version: number }>(ana, "saved");
    hub.saved(P2, {
      kind: "railway",
      version: 7,
      by: { id: users.ana!.userId, displayName: "Ana" },
      at: "x",
    });
    expect(await heard).toMatchObject({ kind: "railway", version: 7 });
    await new Promise((r) => setTimeout(r, 50));
    expect(benHeard).toBe(false);
  });

  it("shows an agent at work like a person, to those who join later too, until it goes idle", async () => {
    hub.agentIdleMs = 300;
    {
      const ana = open("ana");
      await connected(ana);
      await join(ana, P1);
      const arrived = next<{ id: string; agent?: { client: string; tool: string }; where: unknown }>(
        ana,
        "peer",
      );
      hub.agentActive(P1, {
        connectionId: "c1",
        client: "Claude",
        userId: users.ben!.userId,
        name: "Ben",
        tool: "set_cable_car_line",
        where: toolWhere("set_cable_car_line", {}),
      });
      const agent = await arrived;
      expect(agent).toMatchObject({
        id: "agent:c1",
        name: "Ben",
        agent: { client: "Claude", tool: "set_cable_car_line" },
        where: { tab: "create", view: null },
      });
      const ben = open("ben");
      await connected(ben);
      expect((await join(ben, P1)).peers).toEqual(
        expect.arrayContaining([expect.objectContaining({ id: "agent:c1" })]),
      );
      const left = next<{ id: string }>(ana, "left");
      expect((await left).id).toBe("agent:c1");
      expect(hub.agentPeers(P1)).toEqual([]);
    }
  });

  it("closes the windows of a person removed from the project", async () => {
    const ben = open("ben");
    await connected(ben);
    await join(ben, P1);
    expect(await hub.isHere(P1, users.ben!.userId)).toBe(true);
    const gone = next(ben, "disconnect");
    hub.kick(P1, users.ben!.userId);
    await gone;
    expect(await hub.isHere(P1, users.ben!.userId)).toBe(false);
  });
});

describe("where an agent's tool works", () => {
  it("follows the tool's name, and the kind of a saved part it edits", () => {
    expect(toolWhere("add_rail_track", {})).toMatchObject({ tab: "create", view: "rail" });
    expect(toolWhere("compute_noise_map", {})).toMatchObject({ tab: "gis" });
    expect(toolWhere("set_story_chapter", {})).toMatchObject({ tab: "story" });
    expect(toolWhere("start_road_run", {})).toMatchObject({ tab: "simulator", view: "road" });
    expect(toolWhere("edit_project_data", { kind: "street-lines" })).toMatchObject({
      tab: "create",
      view: "street",
    });
    expect(toolWhere("get_project", {})).toBeNull();
  });
});

describe("where a person is", () => {
  it("takes plain names and an outline of geometry only", () => {
    expect(whereBody.safeParse({ tab: "create", view: null, object: null, shape: null }).success).toBe(true);
    expect(whereBody.safeParse({ tab: "<b>", view: null, object: null, shape: null }).success).toBe(false);
    expect(
      whereBody.safeParse({
        tab: "create",
        view: null,
        object: null,
        shape: {
          type: "FeatureCollection",
          features: [{ type: "Feature", geometry: { type: "Point", coordinates: ["x", 1] } }],
        },
      }).success,
    ).toBe(false);
    const big = Array.from({ length: 5000 }, (_, i) => [i, i]);
    expect(
      whereBody.safeParse({
        tab: "create",
        view: null,
        object: null,
        shape: {
          type: "FeatureCollection",
          features: [{ type: "Feature", geometry: { type: "LineString", coordinates: big } }],
        },
      }).success,
    ).toBe(false);
  });

  it("reads the session cookie among others", () => {
    expect(cookieValue("a=1; msl_session=tok; b=2", "msl_session")).toBe("tok");
    expect(cookieValue(undefined, "msl_session")).toBeNull();
  });
});

describe("the gateway in a Nest app", () => {
  it("serves the live connection at /api/live and tells ProjectsService's hub", async () => {
    const mod = await Test.createTestingModule({
      providers: [
        LiveHub,
        LiveGateway,
        { provide: SessionService, useValue: sessions },
        { provide: ProjectsService, useValue: projects },
        { provide: APP_CONFIG, useValue: { publicUrl: new URL(ORIGIN) } },
        { provide: DATABASE, useValue: db },
      ],
    }).compile();
    const app = mod.createNestApplication();
    await app.listen(0, "127.0.0.1");
    const port = (app.getHttpServer().address() as AddressInfo).port;
    try {
      const c = connect(`http://127.0.0.1:${port}`, {
        path: LIVE_PATH,
        transports: ["websocket"],
        extraHeaders: { origin: ORIGIN, cookie: "msl_session=ana" },
        reconnection: false,
      });
      clients.push(c);
      await connected(c);
      expect((await join(c, P1)).ok).toBe(true);
      const heard = next<{ version: number }>(c, "saved");
      app.get(LiveHub).saved(P1, { kind: "railway", version: 3, by: null, at: "x" });
      expect((await heard).version).toBe(3);
    } finally {
      await app.close();
    }
  });
});
