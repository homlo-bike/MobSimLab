import { createServer, type Server as HttpServer } from "node:http";
import type { AddressInfo } from "node:net";
import { Server } from "socket.io";
import { io as connect, type Socket as ClientSocket } from "socket.io-client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { COMPUTE_PATH, ComputeGateway, MAX_WAITING_MESSAGES } from "../src/compute/compute.gateway";
import { createLogger } from "../src/logging/logger";

/** The engine threads started, by worker name, each with what it was sent and how it answers. */
const threads: { worker: string; sent: unknown[]; answer: (data: unknown) => void; ended: boolean }[] = [];

// Hoisted above the imports by Vitest. Engines that answer only when the test says so, so the slots can be watched without the built engine bundle.
vi.mock("../src/compute/compute.threads", () => ({
  startEngineThread: (worker: string, onMessage: (data: unknown) => void) => {
    const t = { worker, sent: [] as unknown[], answer: onMessage, ended: false };
    threads.push(t);
    return {
      send: (data: unknown) => t.sent.push(data),
      end: () => {
        t.ended = true;
      },
    };
  },
}));

const ORIGIN = "https://plans.example.org";
const sessions = {
  cookieName: "msl_session",
  resolve: async () => ({ actor: { userId: "u1", role: "user", status: "active" }, displayName: "Ana" }),
};

let http: HttpServer;
let ioServer: Server;
let gateway: ComputeGateway;
let url: string;
const clients: ClientSocket[] = [];

beforeEach(async () => {
  threads.length = 0;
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

/** Purpose: a signed-in page's connection. */
async function page(): Promise<ClientSocket> {
  const c = connect(url, {
    path: COMPUTE_PATH,
    transports: ["websocket"],
    extraHeaders: { origin: ORIGIN, cookie: "msl_session=ana" },
    reconnection: false,
  });
  clients.push(c);
  await new Promise<void>((r) => c.once("connect", () => r()));
  return c;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Purpose: wait until a condition holds, or fail after a while. */
async function until(ok: () => boolean, ms = 5_000): Promise<void> {
  const end = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > end) throw new Error("timed out");
    await sleep(20);
  }
}

describe("engine slots", () => {
  it("an idle engine its page asks again waits for a slot instead of taking one over the limit", async () => {
    gateway.limits = { slots: 1, heapMb: 512 };
    gateway.activeMs = 50;
    const a = await page();
    const b = await page();
    // The first page's engine answers and keeps what it built, idle.
    a.emit("open", { id: "build", worker: "engines" });
    a.emit("msg", { id: "build", data: 1 });
    await until(() => threads.length === 1 && threads[0]!.sent.length === 1);
    threads[0]!.answer("built");
    await sleep(150);
    // The other page's engine takes the free slot and works.
    b.emit("open", { id: "plan", worker: "engines" });
    b.emit("msg", { id: "plan", data: 2 });
    await until(() => threads.length === 2 && threads[1]!.sent.length === 1);
    // The first page asks again: its engine waits, so only one engine works.
    a.emit("msg", { id: "build", data: 3 });
    await sleep(300);
    expect(threads[0]!.sent).toEqual([1]);
    // Once the working engine has answered, the waiting one gets its question.
    threads[1]!.answer("planned");
    await until(() => threads[0]!.sent.length === 2);
    expect(threads[0]!.sent).toEqual([1, 3]);
    expect(threads).toHaveLength(2);
  });

  it("an idle engine is asked at once when a slot is free", async () => {
    gateway.limits = { slots: 1, heapMb: 512 };
    gateway.activeMs = 50;
    const a = await page();
    a.emit("open", { id: "build", worker: "engines" });
    a.emit("msg", { id: "build", data: 1 });
    await until(() => threads[0]?.sent.length === 1);
    threads[0]!.answer("built");
    await sleep(150);
    a.emit("msg", { id: "build", data: 2 });
    await until(() => threads[0]!.sent.length === 2, 500);
  });

  it("an engine closed while it waits to be woken leaves the line", async () => {
    gateway.limits = { slots: 1, heapMb: 512 };
    gateway.activeMs = 50;
    const a = await page();
    const b = await page();
    a.emit("open", { id: "build", worker: "engines" });
    a.emit("msg", { id: "build", data: 1 });
    await until(() => threads[0]?.sent.length === 1);
    threads[0]!.answer("built");
    await sleep(150);
    b.emit("open", { id: "plan", worker: "engines" });
    b.emit("msg", { id: "plan", data: 2 });
    await until(() => threads[1]?.sent.length === 1);
    a.emit("msg", { id: "build", data: 3 });
    await sleep(100);
    a.emit("close", { id: "build" });
    await until(() => threads[0]!.ended);
    threads[1]!.answer("planned");
    await sleep(200);
    // A new engine starts at once: nothing is left in line before it.
    b.emit("open", { id: "next", worker: "engines" });
    b.emit("msg", { id: "next", data: 4 });
    await until(() => threads[2]?.sent.length === 1, 500);
    expect(threads[0]!.sent).toEqual([1]);
  });

  it("an idle engine asked too often while it waits is woken out of turn, not ended with what it built", async () => {
    gateway.limits = { slots: 1, heapMb: 512 };
    gateway.activeMs = 50;
    const a = await page();
    const b = await page();
    const fails: unknown[] = [];
    a.on("fail", (f: unknown) => fails.push(f));
    a.emit("open", { id: "build", worker: "engines" });
    a.emit("msg", { id: "build", data: 0 });
    await until(() => threads[0]?.sent.length === 1);
    threads[0]!.answer("built");
    await sleep(150);
    b.emit("open", { id: "plan", worker: "engines" });
    b.emit("msg", { id: "plan", data: -1 });
    await until(() => threads[1]?.sent.length === 1);
    for (let i = 1; i <= MAX_WAITING_MESSAGES; i++) a.emit("msg", { id: "build", data: i });
    await sleep(200);
    expect(threads[0]!.sent).toEqual([0]);
    // One more: the engine gets them all, in order, and is not ended.
    a.emit("msg", { id: "build", data: MAX_WAITING_MESSAGES + 1 });
    await until(() => threads[0]!.sent.length === MAX_WAITING_MESSAGES + 2);
    expect(threads[0]!.sent).toEqual(Array.from({ length: MAX_WAITING_MESSAGES + 2 }, (_, i) => i));
    expect(threads[0]!.ended).toBe(false);
    expect(fails).toEqual([]);
  });
});
