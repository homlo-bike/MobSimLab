import { existsSync } from "node:fs";
import { createServer, type Server as HttpServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { Server } from "socket.io";
import { io as connect, type Socket as ClientSocket } from "socket.io-client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  COMPUTE_PATH,
  ComputeGateway,
  MAX_ENGINES,
  MAX_QUEUED_PER_USER,
  MAX_WAITING_MESSAGES,
} from "../src/compute/compute.gateway";
import { computeDir } from "../src/compute/compute.threads";
import { createLogger } from "../src/logging/logger";

const ORIGIN = "https://plans.example.org";
const built = existsSync(join(computeDir(), "compute.mjs"));

const sessions = {
  cookieName: "msl_session",
  resolve: async (token: string) =>
    token === "ana" ? { actor: { userId: "u1", role: "user", status: "active" }, displayName: "Ana" } : null,
};

let http: HttpServer;
let ioServer: Server;
let gateway: ComputeGateway;
let url: string;
const clients: ClientSocket[] = [];

beforeEach(async () => {
  http = createServer();
  ioServer = new Server(http, { path: COMPUTE_PATH });
  gateway = new ComputeGateway(
    sessions as never,
    { publicUrl: new URL(ORIGIN) } as never,
    createLogger({ level: "info", console: false }),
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
  await ioServer.close();
});

/** Purpose: a page's connection, with a cookie and an origin. */
function page(cookie: string | null, origin = ORIGIN): ClientSocket {
  const c = connect(url, {
    path: COMPUTE_PATH,
    transports: ["websocket"],
    extraHeaders: { origin, ...(cookie ? { cookie: `msl_session=${cookie}` } : {}) },
    reconnection: false,
  });
  clients.push(c);
  return c;
}

const next = <T>(c: ClientSocket, event: string) => new Promise<T>((r) => c.once(event, (m: T) => r(m)));

describe("calculations on the server", () => {
  it("refuses a page without a session or from another site", async () => {
    // Refused at the first HTTP request, before any message is read (code review 2026-12-21, M3).
    const c1 = page(null);
    await next<Error>(c1, "connect_error");
    expect(c1.connected).toBe(false);
    const c2 = page("ana", "https://evil.example");
    await next<Error>(c2, "connect_error");
    expect(c2.connected).toBe(false);
  });

  it("refuses the HTTP handshake of a caller who is not signed in", async () => {
    const res = await fetch(`${url}${COMPUTE_PATH}/?EIO=4&transport=polling`, {
      headers: { origin: ORIGIN },
    });
    expect(res.status).toBe(403);
    const ok = await fetch(`${url}${COMPUTE_PATH}/?EIO=4&transport=polling`, {
      headers: { origin: ORIGIN, cookie: "msl_session=ana" },
    });
    expect(ok.status).toBe(200);
  });

  it("stops an engine that is sent too many messages while it waits for a slot", async () => {
    gateway.limits = { ...gateway.limits, slots: 0 };
    const c = page("ana");
    await next(c, "connect");
    c.emit("open", { id: "a", worker: "walk" });
    for (let i = 0; i <= MAX_WAITING_MESSAGES; i++) c.emit("msg", { id: "a", data: { i } });
    const f = await next<{ id: string; message: string }>(c, "fail");
    expect(f.id).toBe("a");
    expect(f.message).toMatch(/too many messages/);
  });

  it("limits how many engines one person may have waiting", async () => {
    gateway.limits = { ...gateway.limits, slots: 0 };
    const pages = [page("ana"), page("ana"), page("ana")];
    await Promise.all(pages.map((c) => next(c, "connect")));
    let opened = 0;
    for (const c of pages)
      for (let i = 0; i < MAX_ENGINES && opened < MAX_QUEUED_PER_USER; i++, opened++)
        c.emit("open", { id: `e${opened}`, worker: "walk" });
    const last = pages[2]!;
    // Make sure every open above has been handled before the one too many.
    await new Promise((r) => setTimeout(r, 100));
    last.emit("open", { id: "over", worker: "walk" });
    const f = await next<{ id: string; message: string }>(last, "fail");
    expect(f).toEqual({ id: "over", message: expect.stringMatching(/already wait/) });
  });

  it("refuses an engine that is not in the list", async () => {
    const c = page("ana");
    await next(c, "connect");
    c.emit("open", { id: "a", worker: "nope" });
    c.emit("msg", { id: "a", data: {} });
    expect(await next(c, "fail")).toEqual({ id: "a", message: "the calculation was stopped on the server" });
  });

  it.skipIf(!built)(
    "makes the replay on the server: runs the rail engine there and answers with its error",
    async () => {
      const c = page("ana");
      await next(c, "connect");
      c.emit("open", { id: "r1", worker: "replay" });
      const streetParams = { from_s: 25200, to_s: 28800, warmup_s: 0, recovery_s: 0, runs: 1, seed: 1 };
      c.emit("msg", {
        id: "r1",
        data: { id: 1, op: "replay", input: { rail: null, streetParams, streets: [] } },
      });
      const empty = await next<{ id: string; data: { id: number; ok: boolean; value: unknown } }>(c, "msg");
      expect(empty.data).toEqual({ id: 1, ok: true, value: { replay: null, problems: [], stopped: null } });
      // A railway the rail engine cannot read: the engine's own error comes back, so its WebAssembly ran here.
      const rail = { topology: "{}", lines: "[]", colors: {} };
      c.emit("msg", { id: "r1", data: { id: 2, op: "replay", input: { rail, streetParams, streets: [] } } });
      const bad = await next<{ id: string; data: { id: number; ok: boolean; error?: string } }>(c, "msg");
      expect(bad.data.id).toBe(2);
      expect(bad.data.ok).toBe(false);
      expect(bad.data.error).toBeTruthy();
    },
    60_000,
  );

  it.skipIf(!built)(
    "runs an engine for the page and answers its messages",
    async () => {
      const c = page("ana");
      await next(c, "connect");
      c.emit("open", { id: "e1", worker: "engines" });
      c.emit("msg", { id: "e1", data: { id: 7, method: "cargo.kits", args: [] } });
      const m = await next<{ id: string; data: { id: number; out: string } }>(c, "msg");
      expect(m.id).toBe("e1");
      expect(m.data.id).toBe(7);
      expect((JSON.parse(m.data.out) as { kits: unknown[] }).kits.length).toBeGreaterThan(0);
      c.emit("close", { id: "e1" });
      c.emit("msg", { id: "e1", data: { id: 8, method: "cargo.kits", args: [] } });
      expect(await next(c, "fail")).toMatchObject({ id: "e1" });
    },
    60_000,
  );

  it.skipIf(!built)(
    "lets one page run only so many engines at once",
    async () => {
      const c = page("ana");
      await next(c, "connect");
      for (let i = 0; i < MAX_ENGINES; i++) c.emit("open", { id: `e${i}`, worker: "engines" });
      c.emit("open", { id: "over", worker: "engines" });
      expect(await next<{ id: string; message: string }>(c, "fail")).toMatchObject({ id: "over" });
    },
    60_000,
  );

  it.skipIf(!built)(
    "runs only so many engines at once for all pages, and starts the next when one ends (B108)",
    async () => {
      gateway.limits = { slots: 1, heapMb: 512 };
      const a = page("ana");
      const b = page("ana");
      await Promise.all([next(a, "connect"), next(b, "connect")]);
      a.emit("open", { id: "first", worker: "engines" });
      a.emit("msg", { id: "first", data: { id: 1, method: "cargo.kits", args: [] } });
      expect((await next<{ id: string }>(a, "msg")).id).toBe("first");
      // The second page's engine waits for the slot, its message kept meanwhile.
      const answered = next<{ id: string; data: { id: number } }>(b, "msg");
      b.emit("open", { id: "second", worker: "engines" });
      b.emit("msg", { id: "second", data: { id: 2, method: "cargo.kits", args: [] } });
      const early = await Promise.race([
        answered.then(() => "answered"),
        new Promise((r) => setTimeout(() => r("waiting"), 1500)),
      ]);
      expect(early).toBe("waiting");
      a.emit("close", { id: "first" });
      const m = await answered;
      expect(m).toMatchObject({ id: "second", data: { id: 2 } });
    },
    60_000,
  );

  it.skipIf(!built)(
    "an engine that answered and waits for its page leaves its slot to an engine that waits (B110)",
    async () => {
      gateway.limits = { slots: 1, heapMb: 512 };
      gateway.activeMs = 200;
      const a = page("ana");
      const b = page("ana");
      await Promise.all([next(a, "connect"), next(b, "connect")]);
      // The first page's engine answers and then keeps what it built for its page, open but idle.
      a.emit("open", { id: "build", worker: "engines" });
      a.emit("msg", { id: "build", data: { id: 1, method: "cargo.kits", args: [] } });
      expect((await next<{ id: string }>(a, "msg")).id).toBe("build");
      await new Promise((r) => setTimeout(r, 400));
      // The other page's engine runs without the first ending.
      b.emit("open", { id: "plan", worker: "engines" });
      b.emit("msg", { id: "plan", data: { id: 2, method: "cargo.kits", args: [] } });
      const m = await Promise.race([
        next<{ id: string; data: { id: number } }>(b, "msg"),
        new Promise((r) => setTimeout(() => r("still waiting"), 10_000)),
      ]);
      expect(m).toMatchObject({ id: "plan", data: { id: 2 } });
    },
    60_000,
  );
});
