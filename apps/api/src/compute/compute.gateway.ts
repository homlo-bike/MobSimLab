import { Inject } from "@nestjs/common";
import {
  type OnGatewayConnection,
  type OnGatewayDisconnect,
  type OnGatewayInit,
  WebSocketGateway,
} from "@nestjs/websockets";
import type { Server, Socket } from "socket.io";
import { z } from "zod";
import { SessionService } from "../auth/session.service";
import { cookieValue } from "../collab/live.gateway";
import { APP_CONFIG } from "../config/config.module";
import type { AppConfig } from "../config/env";
import { can } from "../iam/policy";
import { type AppLogger, LOGGER } from "../logging/logger";
import { type ComputeLimits, computeLimits, memoryBytes } from "./compute.limits";
import { type EngineThread, startEngineThread } from "./compute.threads";

/** Where the browser connects: under /api, so reverse proxies that pass the API pass this too. */
export const COMPUTE_PATH = "/api/compute";
/** Most engines one page may have running at once. */
export const MAX_ENGINES = 8;
/** An engine that has heard nothing from its page for this long is stopped, ms. */
export const IDLE_MS = 30 * 60 * 1000;
/** How often a connection's session is checked again, ms. */
const RECHECK_MS = 5 * 60 * 1000;
/**
 * An engine counts as working, and holds one of the slots, while a message of its page has not been answered or
 * it sent or got a message this recently, ms. An engine that keeps a railway built for its page and waits for the
 * next question does not hold a slot (B110: two pages' railway builds and a third engine held the 3 slots, and
 * the timetable planners the builds' pages waited for never started).
 */
export const ACTIVE_MS = 3_000;
/** How often engines waiting for a slot are looked at again while some wait, ms. */
const QUEUE_CHECK_MS = 1_000;
/** Largest message, bytes: a large city's railway or a batch of street tiles. */
const MAX_MESSAGE = 200 * 1024 * 1024;
/**
 * Most messages an engine keeps while it waits for a slot, and most engines one person may have waiting. Without
 * them a page could queue messages of up to MAX_MESSAGE each until the API ran out of memory (code review
 * 2026-12-21, M3).
 */
export const MAX_WAITING_MESSAGES = 16;
export const MAX_QUEUED_PER_USER = 16;
/** Share of the server's memory past which idle engines are ended to make room; see `makeRoom`. */
const MEMORY_PRESSURE = 0.7;
/**
 * An engine unused for this long may be ended when memory runs short, ms. Not sooner: a page showing what its engine
 * built (a journey plan, the lanes) is in use while someone reads it, and does not build it again by itself.
 */
export const SPARE_MS = 5 * 60 * 1000;
/** How long the server waits for a page to answer its heartbeat before it closes the connection, ms. */
export const PING_TIMEOUT_MS = 90_000;

/** The engines a page may start (apps/web/src/server/computeWorkers.ts). */
export const ENGINES = [
  "capacity",
  "noise",
  "rail-build",
  "rail-publish",
  "walk",
  "lanes",
  "journey-planner",
  "engines",
  "replay",
  "appraisal",
  "schematic",
] as const;

const openBody = z.object({ id: z.string().min(1).max(100), worker: z.enum(ENGINES) });
const msgBody = z.object({ id: z.string().min(1).max(100), data: z.unknown() });
const closeBody = z.object({ id: z.string().min(1).max(100) });

/** A message of the page, with about how many bytes it holds and whether the engine answers it. */
interface Message {
  data: unknown;
  bytes: number;
  answered: boolean;
}

/** An engine of a page: running in a thread, or waiting for a free slot (`thread` null) with its messages. */
interface Running {
  socket: Socket;
  id: string;
  userId: string;
  thread: EngineThread | null;
  worker: string;
  idle: ReturnType<typeof setTimeout> | null;
  started: number;
  /** The page's messages while it waits for a slot, sent in order once it runs. */
  waiting: Message[];
  /**
   * Bytes of each message the engine has not answered yet, oldest first (each message the engine sends answers
   * one). A message without an answer counts with the one before it.
   */
  pending: number[];
  /** When it last sent or got a message, ms. */
  active: number;
}

/** An engine waiting for a slot. */
interface Queued {
  socket: Socket;
  id: string;
}

/**
 * Purpose: whether an engine answers a message. The lane engine keeps the street tiles it is sent and answers
 * nothing (apps/web/src/features/street-setup/lanes.worker.ts): counted as unanswered, one tile had it hold a slot
 * for as long as its page was open.
 */
function isAnswered(worker: string, data: unknown): boolean {
  return !(worker === "lanes" && (data as { kind?: unknown } | null)?.kind === "tile");
}

/** Purpose: about how many bytes a message holds: its texts and binary data, and a few for every other value. */
export function messageBytes(data: unknown): number {
  let n = 0;
  const left: unknown[] = [data];
  while (left.length) {
    const v = left.pop();
    if (typeof v === "string") n += v.length;
    else if (typeof v !== "object" || v === null) n += 8;
    else if (ArrayBuffer.isView(v) || v instanceof ArrayBuffer) n += v.byteLength;
    else {
      n += 8;
      for (const x of Array.isArray(v) ? v : Object.values(v)) left.push(x);
    }
  }
  return n;
}

/** What the server keeps on each connection. */
interface ComputeData {
  token: string;
  userId: string;
  engines: Map<string, Running>;
  timer?: ReturnType<typeof setInterval>;
}

/**
 * The page's calculations on the server (Homlo, 2 Dec 2026): one WebSocket per page, over which the page starts
 * engines and talks to them as it talked to its Web Workers (apps/web/src/shell/serverWorker.ts). Each engine runs
 * in a thread of its own (./compute.threads.ts) and ends when the page ends it, the page goes away, or it is
 * idle for 30 minutes. Only so many engines run at once for all pages together, each with a heap that fits the
 * server's memory (./compute.limits.ts); the others wait their turn, first come first served (B108: four
 * railway publications and a train test had the API killed at its 8 GB limit). An idle engine holds no slot but
 * keeps its thread and memory, so idle ones are ended when memory runs short (`makeRoom`).
 *
 * Access: the browser's session cookie and the instance's own origin, as the live connection; the session is
 * checked again every five minutes. Engines only calculate on what the page sends them: they read no project data.
 *
 * Protocol (Socket.IO events): `open` { id, worker }, `msg` { id, data }, `close` { id } from the page; `msg`
 * { id, data } and `fail` { id, message } from the server.
 */
@WebSocketGateway({
  path: COMPUTE_PATH,
  serveClient: false,
  cors: false,
  maxHttpBufferSize: MAX_MESSAGE,
  // A page busy for a while (a large project being opened) still answers within this: with Socket.IO's 20 s,
  // the server closed the connection after 45 s, every engine of the page stopped and was started again, and
  // the project never finished opening.
  pingTimeout: PING_TIMEOUT_MS,
  // Large answers (a replay of a city's vehicles at 2 s frames is tens of MB of numbers) travel compressed:
  // they shrink to under a third. Small messages are sent as they are, so engines that answer often pay nothing.
  perMessageDeflate: { threshold: 256 * 1024 },
})
export class ComputeGateway implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect {
  /** Engine slots and heap per engine; tests set their own. */
  limits: ComputeLimits = computeLimits();
  /** How long an engine counts as working after its last message, ms; tests set their own. */
  activeMs = ACTIVE_MS;
  /** How long an engine must be unused before memory running short ends it, ms; tests set their own. */
  spareMs = SPARE_MS;
  /** Whether the API uses so much of its memory that idle engines must go; tests set their own. */
  shortOfMemory = (): boolean => process.memoryUsage.rss() > MEMORY_PRESSURE * this.memory;
  private readonly memory = memoryBytes();
  /** Engine threads running now, for all pages. */
  private readonly threads = new Set<Running>();
  /** Looks at the waiting engines again while some wait (an engine stops working without a message). */
  private queueTimer: ReturnType<typeof setInterval> | null = null;
  /** Engines waiting for a slot, oldest first. */
  private readonly queue: Queued[] = [];

  constructor(
    private readonly sessions: SessionService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(LOGGER) private readonly log: AppLogger,
  ) {}

  afterInit(server: Server): void {
    // Check the page at the first HTTP request, before Socket.IO reads any message: a message may be up to
    // MAX_MESSAGE, and without this a caller who is not signed in could send them before `admit` refused the
    // connection (code review 2026-12-21, M3).
    server.engine.opts.allowRequest = (req, done) => {
      void this.signedIn(req.headers.origin, req.headers.cookie).then(
        (ok) => done(ok ? null : "not signed in", ok !== null),
        () => done("not signed in", false),
      );
    };
    server.use((socket, next) => {
      void this.admit(socket).then(
        (ok) => next(ok ? undefined : new Error("not signed in")),
        () => next(new Error("not signed in")),
      );
    });
  }

  /** Purpose: let a connection in only from the instance's own page, with a valid session. */
  private async admit(socket: Socket): Promise<boolean> {
    const signed = await this.signedIn(socket.handshake.headers.origin, socket.handshake.headers.cookie);
    if (!signed) return false;
    socket.data = { ...signed, engines: new Map() } satisfies ComputeData;
    return true;
  }

  /** Purpose: the session of a request from the instance's own page, or null. */
  private async signedIn(
    origin: string | undefined,
    cookie: string | undefined,
  ): Promise<{ token: string; userId: string } | null> {
    if (origin !== this.config.publicUrl.origin) {
      this.log.warn("compute connection refused: cross-origin", { module: "compute" });
      return null;
    }
    const token = cookieValue(cookie, this.sessions.cookieName);
    const session = token ? await this.sessions.resolve(token) : null;
    if (!token || !session || !can(session.actor, "projects.read")) return null;
    return { token, userId: session.actor.userId };
  }

  handleConnection(socket: Socket): void {
    const data = socket.data as ComputeData;
    socket.on("open", (raw: unknown) => this.open(socket, raw));
    socket.on("msg", (raw: unknown) => this.message(socket, raw));
    socket.on("close", (raw: unknown) => {
      const b = closeBody.safeParse(raw);
      if (b.success) this.end(socket, b.data.id, null);
    });
    data.timer = setInterval(() => void this.recheck(socket), RECHECK_MS);
  }

  handleDisconnect(socket: Socket): void {
    const data = socket.data as ComputeData | undefined;
    if (!data?.engines) return;
    clearInterval(data.timer);
    for (const id of [...data.engines.keys()]) this.end(socket, id, null);
  }

  /** Purpose: start an engine for the page. */
  private open(socket: Socket, raw: unknown): void {
    const data = socket.data as ComputeData;
    const b = openBody.safeParse(raw);
    if (!b.success) return;
    const { id, worker } = b.data;
    if (data.engines.has(id)) return;
    if (data.engines.size >= MAX_ENGINES) {
      socket.emit("fail", {
        id,
        message: `at most ${MAX_ENGINES} calculations can run at once for one page`,
      });
      return;
    }
    const e: Running = {
      socket,
      id,
      userId: data.userId,
      thread: null,
      worker,
      started: Date.now(),
      idle: null,
      waiting: [],
      pending: [],
      active: Date.now(),
    };
    data.engines.set(id, e);
    if (this.working() < this.limits.slots && !this.queue.length && this.makeRoom(e)) this.start(socket, id);
    else this.enqueue(socket, id);
  }

  /**
   * Purpose: put a page's engine in line for a slot: a new one, or a running one its page woke (`message`).
   * Output: false when the person already has {@link MAX_QUEUED_PER_USER} engines waiting. A new engine is then
   * ended and the page told the server is busy; a running one is left as it is, for the caller to wake at once
   * (ending it would throw away what it built, and the page would only build it again).
   */
  private enqueue(socket: Socket, id: string): boolean {
    const data = socket.data as ComputeData;
    const e = data.engines.get(id);
    if (!e) return false;
    const busy = this.working();
    if (
      this.queue.filter((q) => (q.socket.data as ComputeData).userId === data.userId).length >=
      MAX_QUEUED_PER_USER
    ) {
      if (!e.thread)
        this.end(
          socket,
          id,
          `the server is busy and ${MAX_QUEUED_PER_USER} of your calculations already wait; try again later`,
        );
      return false;
    }
    this.queue.push({ socket, id });
    this.watchQueue();
    this.log.info(
      `engine ${e.worker} waits for a free slot${e.thread ? " to go on" : ""} (${busy} of ${this.limits.slots} busy)`,
      { module: "compute", userId: data.userId, channel: id },
    );
    return true;
  }

  /**
   * Purpose: run a page's engine in a thread now, with the messages it got while it waited. An engine whose thread
   * already runs (it waited to be woken, see `message`) gets its messages now.
   */
  private start(socket: Socket, id: string): void {
    const data = socket.data as ComputeData;
    const e = data.engines.get(id);
    if (!e) return;
    if (e.thread) {
      this.wake(e);
      return;
    }
    try {
      e.thread = startEngineThread(
        e.worker,
        (out) => {
          e.pending.shift();
          e.active = Date.now();
          socket.emit("msg", { id, data: out });
          // An answered question may free the slot for an engine that waits.
          if (this.queue.length && e.pending.length === 0) this.startWaiting();
        },
        (why) => this.end(socket, id, why),
        undefined,
        this.limits.heapMb,
      );
      this.threads.add(e);
      e.started = Date.now();
      e.active = Date.now();
      e.idle = this.idle(socket, id);
      for (const m of e.waiting.splice(0)) this.send(e, m);
      this.log.info(`engine ${e.worker} started`, { module: "compute", userId: data.userId, channel: id });
    } catch (err) {
      data.engines.delete(id);
      const message = err instanceof Error ? err.message : String(err);
      this.log.error(`engine ${e.worker} could not start: ${message}`, {
        module: "compute",
        userId: data.userId,
      });
      socket.emit("fail", { id, message });
    }
  }

  /** Purpose: send a woken engine the messages its page sent while it waited for a slot. */
  private wake(e: Running): void {
    if (!e.thread) return;
    // The engine may grow with what it is asked, so idle ones make room for it as for a new one.
    this.makeRoom(e);
    for (const m of e.waiting.splice(0)) this.send(e, m);
  }

  /** Purpose: hand a message to a running engine, and count it until the engine answers it. */
  private send(e: Running, m: Message): void {
    e.active = Date.now();
    if (m.answered) e.pending.push(m.bytes);
    // Read by the engine before it answers the message before it, so held until then.
    else if (e.pending.length) e.pending[e.pending.length - 1]! += m.bytes;
    e.thread?.send(m.data);
  }

  /** Purpose: the most bytes of unanswered messages one engine may hold: at least one message of any size. */
  private maxHeldBytes(): number {
    return Math.max(MAX_MESSAGE, (this.limits.heapMb * 1024 * 1024) / 4);
  }

  /**
   * Purpose: end idle engines so that another may start or go on. An idle engine holds no slot but keeps its thread
   * and what it built for up to IDLE_MS, so a few people with a few tabs filled the container's memory (code review
   * 2026-12-30, H5). Idle engines stay while there is memory, since a page has to build theirs again; when it runs
   * short, those unused for `spareMs` go until twice as many engines as slots are left. Past MAX_ENGINES per slot any
   * idle one goes. The person with the most engines gives up theirs first, the one unused the longest, so nobody's
   * many engines end another's few.
   * Inputs: the engine to make room for, new or about to be woken. Output: false when no thread may be added for it.
   */
  private makeRoom(keep: Running): boolean {
    const slots = Math.max(1, this.limits.slots);
    const add = keep.thread ? 0 : 1;
    if (this.shortOfMemory()) this.endIdle(keep, slots * 2 - add, this.spareMs);
    this.endIdle(keep, slots * MAX_ENGINES - add, 0);
    return this.threads.size + add <= slots * MAX_ENGINES;
  }

  /**
   * Purpose: end idle engines until at most `most` are left (see `makeRoom`).
   * Inputs: the engine to keep, how many may stay, and how long one must be unused to be ended, ms.
   */
  private endIdle(keep: Running, most: number, unusedMs: number): void {
    if (this.threads.size <= most) return;
    const now = Date.now();
    // One that waits to be woken was asked something: it is not idle.
    const idle = [...this.threads].filter(
      (e) => e !== keep && !e.waiting.length && !this.isWorking(e, now) && now - e.active >= unusedMs,
    );
    const count = new Map<string, number>([[keep.userId, keep.thread ? 0 : 1]]);
    for (const e of this.threads) count.set(e.userId, (count.get(e.userId) ?? 0) + 1);
    while (idle.length && this.threads.size > most) {
      idle.sort((a, b) => count.get(b.userId)! - count.get(a.userId)! || a.active - b.active);
      const e = idle.shift()!;
      count.set(e.userId, count.get(e.userId)! - 1);
      this.stop(e.socket, e.id, "the calculation was idle and was stopped to free memory on the server");
    }
  }

  /** Purpose: whether an engine is working now: a question of its page is unanswered or it talked this recently. */
  private isWorking(e: Running, now = Date.now()): boolean {
    return e.pending.length > 0 || now - e.active < this.activeMs;
  }

  /** Purpose: how many engines are working now: one has a question unanswered or a message this recently. */
  private working(): number {
    const now = Date.now();
    let n = 0;
    for (const e of this.threads) if (this.isWorking(e, now)) n++;
    return n;
  }

  /** Purpose: give a freed slot to the engines waiting, oldest first. */
  private startWaiting(): void {
    for (let i = 0; i < this.queue.length && this.working() < this.limits.slots;) {
      const q = this.queue[i]!;
      const e = (q.socket.data as ComputeData).engines.get(q.id);
      // No thread may be added: an engine that has one and waits to be woken goes first, or none ever would.
      if (q.socket.connected && e && !e.thread && !this.makeRoom(e)) {
        i++;
        continue;
      }
      this.queue.splice(i, 1);
      if (q.socket.connected) this.start(q.socket, q.id);
    }
    if (!this.queue.length && this.queueTimer) {
      clearInterval(this.queueTimer);
      this.queueTimer = null;
    }
  }

  /** Purpose: look at the waiting engines again every so often while some wait. */
  private watchQueue(): void {
    if (this.queueTimer) return;
    this.queueTimer = setInterval(() => this.startWaiting(), QUEUE_CHECK_MS);
    this.queueTimer.unref?.();
  }

  /** Purpose: pass a message of the page to its engine. */
  private message(socket: Socket, raw: unknown): void {
    const data = socket.data as ComputeData;
    const b = msgBody.safeParse(raw);
    if (!b.success) return;
    const id = b.data.id;
    const e = data.engines.get(id);
    if (!e) {
      socket.emit("fail", { id, message: "the calculation was stopped on the server" });
      return;
    }
    const m: Message = {
      data: b.data.data,
      bytes: messageBytes(b.data.data),
      answered: isAnswered(e.worker, b.data.data),
    };
    // Messages an engine has not read yet stay in the API's memory: a page that sends faster than its engine
    // answers is stopped before it fills it (code review 2026-12-30, H5).
    const held = e.waiting.reduce((n, w) => n + w.bytes, 0) + e.pending.reduce((n, w) => n + w, 0);
    if (held > 0 && held + m.bytes > this.maxHeldBytes()) {
      this.end(socket, id, "too much data was sent before the calculation could answer");
      return;
    }
    // An engine that is not working holds no slot (B110), so a new question wakes it only when a slot is free and
    // no engine waits for one; otherwise it waits its turn as a new engine does. Woken without a slot, 4 to 6
    // engines worked at once where 3 may (Syria, 22 Dec: "4 of 3 busy" 343 times in a day).
    let queued = this.queue.some((q) => q.socket === socket && q.id === id);
    if (
      e.thread &&
      !queued &&
      !this.isWorking(e) &&
      (this.queue.length > 0 || this.working() >= this.limits.slots)
    )
      queued = this.enqueue(socket, id);
    if (!e.thread || queued) {
      if (e.waiting.length < MAX_WAITING_MESSAGES) {
        e.waiting.push(m);
        // A running engine that waits to be woken is not idle: its page asked something.
        if (e.thread) {
          if (e.idle) clearTimeout(e.idle);
          e.idle = this.idle(socket, id);
        }
        return;
      }
      if (!e.thread) {
        this.end(socket, id, "too many messages were sent while the calculation waited for the server");
        return;
      }
      // A running engine keeps what it built: rather than end it, it is woken now, out of turn.
      this.queue.splice(
        this.queue.findIndex((q) => q.socket === socket && q.id === id),
        1,
      );
      this.wake(e);
      this.log.warn(`engine ${e.worker} woken out of turn: ${MAX_WAITING_MESSAGES} messages waited`, {
        module: "compute",
        userId: data.userId,
        channel: id,
      });
    }
    if (e.idle) clearTimeout(e.idle);
    e.idle = this.idle(socket, id);
    this.send(e, m);
  }

  /** Purpose: the timer that stops an engine its page has left alone. */
  private idle(socket: Socket, id: string) {
    const t = setTimeout(
      () => this.end(socket, id, "the calculation was idle for too long and was stopped"),
      IDLE_MS,
    );
    t.unref?.();
    return t;
  }

  /** Purpose: end an engine, and give the slot it may have held to one that waits. */
  private end(socket: Socket, id: string, why: string | null): void {
    this.stop(socket, id, why);
    this.startWaiting();
  }

  /** Purpose: stop an engine and forget it; with a reason, tell the page it stopped. */
  private stop(socket: Socket, id: string, why: string | null): void {
    const data = socket.data as ComputeData;
    const e = data.engines.get(id);
    if (!e) return;
    data.engines.delete(id);
    if (e.idle) clearTimeout(e.idle);
    if (e.thread) {
      e.thread.end();
      this.threads.delete(e);
    }
    // A running engine may wait in line too, to be woken (`message`).
    const k = this.queue.findIndex((q) => q.socket === socket && q.id === id);
    if (k >= 0) this.queue.splice(k, 1);
    const ms = Date.now() - e.started;
    if (why) {
      this.log.warn(`engine ${e.worker} stopped after ${ms} ms: ${why}`, {
        module: "compute",
        userId: data.userId,
      });
      socket.emit("fail", { id, message: why });
    } else
      this.log.debug(`engine ${e.worker} ended after ${ms} ms`, { module: "compute", userId: data.userId });
  }

  /** Purpose: close a connection whose session ended. */
  private async recheck(socket: Socket): Promise<void> {
    const data = socket.data as ComputeData;
    try {
      const session = await this.sessions.resolve(data.token, new Date(), false);
      if (!session || session.actor.userId !== data.userId || !can(session.actor, "projects.read"))
        throw new Error("session ended");
    } catch {
      socket.disconnect(true);
    }
  }
}
