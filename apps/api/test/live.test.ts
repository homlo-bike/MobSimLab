import { createServer, type Server as HttpServer } from "node:http";
import type { AddressInfo } from "node:net";
import { NotFoundException } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { Server } from "socket.io";
import { io as connect, type Socket as ClientSocket } from "socket.io-client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cookieValue, LIVE_PATH, LiveGateway } from "../src/collab/live.gateway";
import { LiveHub } from "../src/collab/live.hub";
import { argsShape, placeOf, showAgentAt, toolWhere } from "../src/agents/live";
import { registerLiveTools } from "../src/agents/live.tools";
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
        // The saved drawings of a project, or none where they cannot be read.
        execute: async () => {
          if (id !== P1) throw new Error("the database is away");
          return [
            { kind: "railway", version: 7 },
            { kind: "depots", version: 2 },
          ];
        },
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
    versions?: Record<string, number>;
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

  it("says which version of each drawing is saved, and joins all the same when it cannot tell", async () => {
    const ana = open("ana");
    await connected(ana);
    expect((await join(ana, P1)).versions).toEqual({ railway: 7, depots: 2 });
    const other = await join(ana, P2);
    expect(other.ok).toBe(true);
    expect(other.versions).toBeUndefined();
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

  it("tells the people whose projects list changed, without opening a project", async () => {
    const ana = open("ana");
    const ben = open("ben");
    await Promise.all([connected(ana), connected(ben)]);
    let benHeard = 0;
    ben.on("projects", () => benHeard++);
    const heard = next<unknown>(ana, "projects");
    hub.projectsChanged([users.ana!.userId]);
    await heard;
    hub.projectsChanged([]);
    await new Promise((r) => setTimeout(r, 50));
    expect(benHeard).toBe(0);
    const both = Promise.all([next<unknown>(ana, "projects"), next<unknown>(ben, "projects")]);
    hub.projectsChanged("everyone");
    await both;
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

describe("what agents read of a project's pages", () => {
  it("keeps each window's checks and messages for agents, not passed on to the others", async () => {
    const ana = open("ana");
    const ben = open("ben");
    await Promise.all([connected(ana), connected(ben)]);
    await join(ana, P1);
    await join(ben, P1);
    let heard = 0;
    ana.on("peer", () => heard++);
    const report = {
      checks: [
        {
          source: "street",
          label: "Street lines",
          live: true,
          items: [{ severity: "warning", text: "Stops 120 m apart", rule: "stop_spacing" }],
        },
      ],
      messages: [{ at: 1, kind: "error", source: "Rail", text: "The track cannot be built", times: 1 }],
    };
    ben.emit("where", {
      tab: "create",
      view: "street",
      object: { type: "street-line", id: "l1" },
      shape: null,
    });
    ben.emit("report", report);
    ben.emit("report", { checks: "nope", messages: [] });
    await new Promise((r) => setTimeout(r, 100));
    const people = await hub.people(P1);
    const b = people.find((p) => p.peer.userId === users.ben!.userId)!;
    expect(b.peer.where).toMatchObject({ tab: "create", view: "street", object: { id: "l1" } });
    expect(b.report).toEqual(report);
    expect(people.find((p) => p.peer.userId === users.ana!.userId)?.report).toBeNull();
    // The report is not a move: only the "where" reached Ana.
    expect(heard).toBe(1);
    expect(await hub.people(P2)).toEqual([]);
  });

  it("answers read_live_project with the people, their windows and what their pages show", async () => {
    const ben = open("ben");
    const ana = open("ana");
    await Promise.all([connected(ben), connected(ana)]);
    await join(ben, P1);
    await join(ana, P1);
    const line = { at: 0, kind: "log-error", source: "server", text: "secret", times: 1 };
    ben.emit("report", { checks: [], messages: [line] });
    ana.emit("report", {
      checks: [],
      messages: [{ at: 0, kind: "warning", source: "x", text: "y", times: 2 }],
    });
    await new Promise((r) => setTimeout(r, 100));
    hub.agentActive(P1, {
      connectionId: "c1",
      client: "Claude",
      userId: users.ana!.userId,
      name: "Ana",
      tool: "add_rail_track",
      ...placeOf("add_rail_track", {
        points: [
          [4.9, 52.37],
          [4.91, 52.38],
        ],
      }),
    });
    let handler: ((a: { project_id: string }) => Promise<unknown>) | null = null;
    registerLiveTools(
      {
        server: { registerTool: (_n: string, _d: unknown, f: typeof handler) => (handler = f) },
        userId: users.ana!.userId,
        role: "user",
        connectionId: "c1",
        clientName: "Claude",
        requestId: null,
        run: (_s: string, f: unknown) => f,
      } as never,
      { projects: projects as never, live: hub },
    );
    const out = (await handler!({ project_id: P1 })) as {
      people: { name: string; you?: boolean; agent?: unknown; windows: Record<string, unknown>[] }[];
    };
    // Only the console of the person the agent works for: Ben's lines stay his.
    const benOut = out.people.find((p) => p.name === "Ben")!;
    expect(benOut.windows[0]).toMatchObject({ checks: [] });
    expect(benOut.windows[0]!.messages).toBeUndefined();
    const anaOut = out.people.find((p) => p.name === "Ana" && !p.agent)!;
    expect(anaOut.windows[0]).toMatchObject({
      messages: [{ kind: "warning", text: "y", times: 2, at: "1970-01-01T00:00:00.000Z" }],
    });
    const me = out.people.find((p) => p.you)!;
    expect(me.agent).toEqual({ client: "Claude", last_tool: "add_rail_track" });
    expect(me.windows[0]).toMatchObject({
      tab: "create",
      view: "rail",
      selected_bbox: [4.9, 52.37, 4.91, 52.38],
    });
    await expect(handler!({ project_id: P2.replace("2222-4222", "3333-4333") })).rejects.toThrow();
  });
});

describe("where an agent's tool works", () => {
  it("outlines the places a call names, and keeps the agent's tab for a tool of none", () => {
    expect(argsShape({ project_id: "x" })).toBeNull();
    const s = argsShape({
      stops: [{ lon: 4.9, lat: 52.3 }],
      near: [5, 52],
      bbox: [4, 51, 5, 52],
      hours: [7, 9],
    });
    expect(s?.features.map((f) => f.geometry.type).sort()).toEqual(["Point", "Point", "Point", "Polygon"]);
    const many = argsShape({ ring: Array.from({ length: 1000 }, (_, i) => [4 + i / 1000, 52]) });
    expect(many!.features.length).toBeLessThanOrEqual(200);
    expect(placeOf("view_map", { center: [4.9, 52.3] }).where).toBeNull();
    hub.agentActive(P1, {
      connectionId: "c",
      client: "C",
      userId: "u",
      name: null,
      tool: "add_rail_track",
      ...placeOf("add_rail_track", {}),
    });
    hub.agentActive(P1, {
      connectionId: "c",
      client: "C",
      userId: "u",
      name: null,
      tool: "view_map",
      ...placeOf("view_map", { center: [4.9, 52.3] }),
    });
    const w = hub.agentPeers(P1)[0]!.where!;
    expect(w).toMatchObject({ tab: "create", view: "rail" });
    expect(w.shape?.features[0]?.geometry).toEqual({ type: "Point", coordinates: [4.9, 52.3] });
  });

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

describe("an agent shown in a project's live view", () => {
  const calling = (project: string) => ({
    jsonrpc: "2.0",
    id: 1,
    method: "tools/call",
    params: { name: "read_project_data", arguments: { project_id: project } },
  });
  const show = async (principal: Record<string, unknown>, project: string) => {
    const agentActive = vi.fn();
    const userDb = {
      selectFrom: () => ({
        select: () => ({ where: () => ({ executeTakeFirst: async () => ({ display_name: "Ana" }) }) }),
      }),
    };
    const authorize = vi.fn(async () => "editor");
    await showAgentAt(
      { agentActive } as never,
      userDb as never,
      { authorize } as never,
      { userId: "u1", role: "user", connectionId: "c1", clientName: "Claude", ...principal } as never,
      calling(project),
    );
    return agentActive;
  };

  it("shows a connection that may use the project", async () => {
    expect(await show({}, P1)).toHaveBeenCalledWith(P1, expect.objectContaining({ connectionId: "c1" }));
    expect(await show({ projectAccess: { [P1]: "read" } }, P1)).toHaveBeenCalled();
  });

  it("does not show a connection its person blocked from the project", async () => {
    expect(await show({ projectAccess: { [P1]: "none" } }, P1)).not.toHaveBeenCalled();
    expect(await show({ defaultAccess: "none" }, P1)).not.toHaveBeenCalled();
    // Blocked by default, but allowed in this one project.
    expect(await show({ defaultAccess: "none", projectAccess: { [P1]: "propose" } }, P1)).toHaveBeenCalled();
  });
});
