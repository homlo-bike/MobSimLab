import { createServer, type Server as HttpServer } from "node:http";
import type { AddressInfo } from "node:net";
import { Server } from "socket.io";
import { io as connect, type Socket as ClientSocket } from "socket.io-client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  COMPUTE_PATH,
  ComputeGateway,
  MAX_ENGINES,
  MAX_WAITING_MESSAGES,
  messageBytes,
} from "../src/compute/compute.gateway";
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
/** The cookie names the person, so a test can have several. */
const sessions = {
  cookieName: "msl_session",
  resolve: async (token: string) => ({
    actor: { userId: token, role: "user", status: "active" },
    displayName: token,
  }),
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
async function page(who = "ana"): Promise<ClientSocket> {
  const c = connect(url, {
    path: COMPUTE_PATH,
    transports: ["websocket"],
    extraHeaders: { origin: ORIGIN, cookie: `msl_session=${who}` },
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

describe("idle engines and memory (code review 2026-12-30, H5)", () => {
  /** Purpose: start an engine, ask it once and let it answer, so it is idle with what it built. */
  async function idleEngine(c: ClientSocket, id: string) {
    const n = threads.length;
    c.emit("open", { id, worker: "engines" });
    c.emit("msg", { id, data: id });
    await until(() => threads.length === n + 1 && threads[n]!.sent.length === 1);
    threads[n]!.answer("built");
    await sleep(80);
    return threads[n]!;
  }

  it("ends the engine unused the longest of the person with the most when memory is short", async () => {
    gateway.limits = { slots: 1, heapMb: 512 };
    gateway.activeMs = 50;
    gateway.spareMs = 50;
    let short = false;
    gateway.shortOfMemory = () => short;
    const a = await page("ana");
    const b = await page("ben");
    const fails: { id: string; message: string }[] = [];
    a.on("fail", (f: { id: string; message: string }) => fails.push(f));
    const bens = await idleEngine(b, "b1");
    const first = await idleEngine(a, "a1");
    const second = await idleEngine(a, "a2");
    // With memory to spare every idle engine stays.
    const third = await idleEngine(a, "a3");
    expect(threads.filter((t) => t.ended)).toHaveLength(0);
    short = true;
    // Room for two engines with one slot: the new one and one more. Ben's was unused the longest, but Ana holds most.
    await idleEngine(a, "a4");
    expect([first.ended, second.ended, third.ended]).toEqual([true, true, true]);
    expect(bens.ended).toBe(false);
    await until(() => fails.length === 3);
    expect(fails.map((f) => f.id)).toEqual(["a1", "a2", "a3"]);
    expect(fails[0]!.message).toMatch(/free memory/);
  });

  it("keeps an engine used minutes ago when memory is short: its page may still show what it built", async () => {
    gateway.limits = { slots: 1, heapMb: 512 };
    gateway.activeMs = 20;
    gateway.shortOfMemory = () => true;
    expect(gateway.spareMs).toBeGreaterThanOrEqual(2 * 60 * 1000);
    const a = await page("ana");
    for (let i = 0; i < 4; i++) await idleEngine(a, `a${i}`);
    expect(threads.filter((t) => t.ended)).toHaveLength(0);
    // Past a page's worth for each slot the one unused the longest still goes.
    const b = await page("ben");
    for (let i = 4; i < MAX_ENGINES + 1; i++) await idleEngine(b, `b${i}`);
    expect(threads.filter((t) => !t.ended)).toHaveLength(MAX_ENGINES);
  });

  it("never keeps more threads than a page's worth for each slot", async () => {
    gateway.limits = { slots: 1, heapMb: 512 };
    gateway.activeMs = 20;
    gateway.shortOfMemory = () => false;
    const pages = [await page(), await page()];
    for (let i = 0; i < MAX_ENGINES + 2; i++) await idleEngine(pages[i % 2]!, `e${i}`);
    expect(threads.filter((t) => !t.ended)).toHaveLength(MAX_ENGINES);
    expect(threads.slice(0, 2).every((t) => t.ended)).toBe(true);
  });

  it("keeps an engine that waits to be woken, and lets it go on when no thread may be added", async () => {
    gateway.limits = { slots: 1, heapMb: 512 };
    gateway.activeMs = 50;
    gateway.shortOfMemory = () => false;
    const a = await page("ana");
    const b = await page("ben");
    for (let i = 0; i < MAX_ENGINES - 1; i++) await idleEngine(a, `a${i}`);
    b.emit("open", { id: "busy", worker: "engines" });
    b.emit("msg", { id: "busy", data: 0 });
    await until(() => threads[MAX_ENGINES - 1]?.sent.length === 1);
    // A new engine waits first in line, then every idle one is asked again: none may be ended for it.
    b.emit("open", { id: "new", worker: "engines" });
    b.emit("msg", { id: "new", data: 0 });
    await sleep(50);
    for (let i = 0; i < MAX_ENGINES - 1; i++) a.emit("msg", { id: `a${i}`, data: "again" });
    await sleep(100);
    // The busy engine is asked on, so it is not idle either when its answer frees the slot for a moment.
    threads[MAX_ENGINES - 1]!.answer("done");
    await until(() => threads.some((t) => t.sent.includes("again")) || threads.length > MAX_ENGINES);
    expect(threads.slice(0, MAX_ENGINES - 1).some((t) => t.ended)).toBe(false);
  });

  it("does not hold a slot for the street tiles the lane engine keeps without an answer", async () => {
    gateway.limits = { slots: 1, heapMb: 512 };
    gateway.activeMs = 50;
    const a = await page("ana");
    const b = await page("ben");
    a.emit("open", { id: "lanes", worker: "lanes" });
    a.emit("msg", { id: "lanes", data: { kind: "tile", key: "1/1", xml: "<osm/>" } });
    a.emit("msg", { id: "lanes", data: { kind: "build", id: 0 } });
    await until(() => threads[0]?.sent.length === 2);
    threads[0]!.answer({ id: 0, json: null });
    a.emit("msg", { id: "lanes", data: { kind: "tile", key: "1/2", xml: "<osm/>" } });
    await sleep(100);
    b.emit("open", { id: "plan", worker: "engines" });
    b.emit("msg", { id: "plan", data: 1 });
    await until(() => threads[1]?.sent.length === 1);
  });

  it("stops an engine sent more than it can hold before it answers", async () => {
    gateway.limits = { slots: 1, heapMb: 512 };
    // As if a message could only be this large: 200 MB would make the test slow.
    (gateway as unknown as { maxHeldBytes: () => number }).maxHeldBytes = () => 1000;
    const a = await page();
    const fails: { id: string; message: string }[] = [];
    a.on("fail", (f: { id: string; message: string }) => fails.push(f));
    a.emit("open", { id: "x", worker: "engines" });
    // One message of any size is let through; answered ones no longer count.
    a.emit("msg", { id: "x", data: "a".repeat(5000) });
    await until(() => threads[0]?.sent.length === 1);
    threads[0]!.answer("ok");
    a.emit("msg", { id: "x", data: "b".repeat(600) });
    await until(() => threads[0]!.sent.length === 2);
    expect(fails).toEqual([]);
    a.emit("msg", { id: "x", data: "c".repeat(600) });
    await until(() => fails.length === 1);
    expect(fails[0]!.message).toMatch(/too much data/);
    expect(threads[0]!.ended).toBe(true);
  });

  it("counts texts and binary data at any depth", () => {
    expect(messageBytes("abc")).toBe(3);
    expect(messageBytes({ a: ["abcd", { b: new Float64Array(10) }] })).toBeGreaterThanOrEqual(84);
    expect(messageBytes(null)).toBeLessThan(20);
  });
});
