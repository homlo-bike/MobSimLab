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
import { type ComputeLimits, computeLimits } from "./compute.limits";
import { type EngineThread, startEngineThread } from "./compute.threads";

/** Where the browser connects: under /api, so reverse proxies that pass the API pass this too. */
export const COMPUTE_PATH = "/api/compute";
/** Most engines one page may have running at once. */
export const MAX_ENGINES = 8;
/** An engine that has heard nothing from its page for this long is stopped, ms. */
export const IDLE_MS = 30 * 60 * 1000;
/** How often a connection's session is checked again, ms. */
const RECHECK_MS = 5 * 60 * 1000;
/** Largest message, bytes: a large city's railway or a batch of street tiles. */
const MAX_MESSAGE = 200 * 1024 * 1024;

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
] as const;

const openBody = z.object({ id: z.string().min(1).max(100), worker: z.enum(ENGINES) });
const msgBody = z.object({ id: z.string().min(1).max(100), data: z.unknown() });
const closeBody = z.object({ id: z.string().min(1).max(100) });

/** An engine of a page: running in a thread, or waiting for a free slot (`thread` null) with its messages. */
interface Running {
  thread: EngineThread | null;
  worker: string;
  idle: ReturnType<typeof setTimeout> | null;
  started: number;
  /** The page's messages while it waits for a slot, sent in order once it runs. */
  waiting: unknown[];
}

/** An engine waiting for a slot. */
interface Queued {
  socket: Socket;
  id: string;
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
 * railway publications and a train test had the API killed at its 8 GB limit).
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
})
export class ComputeGateway implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect {
  /** Engine slots and heap per engine; tests set their own. */
  limits: ComputeLimits = computeLimits();
  /** Engine threads running now, for all pages. */
  private running = 0;
  /** Engines waiting for a slot, oldest first. */
  private readonly queue: Queued[] = [];

  constructor(
    private readonly sessions: SessionService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(LOGGER) private readonly log: AppLogger,
  ) {}

  afterInit(server: Server): void {
    server.use((socket, next) => {
      void this.admit(socket).then(
        (ok) => next(ok ? undefined : new Error("not signed in")),
        () => next(new Error("not signed in")),
      );
    });
  }

  /** Purpose: let a connection in only from the instance's own page, with a valid session. */
  private async admit(socket: Socket): Promise<boolean> {
    if (socket.handshake.headers.origin !== this.config.publicUrl.origin) {
      this.log.warn("compute connection refused: cross-origin", { module: "compute" });
      return false;
    }
    const token = cookieValue(socket.handshake.headers.cookie, this.sessions.cookieName);
    const session = token ? await this.sessions.resolve(token) : null;
    if (!token || !session || !can(session.actor, "projects.read")) return false;
    socket.data = { token, userId: session.actor.userId, engines: new Map() } satisfies ComputeData;
    return true;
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
    data.engines.set(id, { thread: null, worker, started: Date.now(), idle: null, waiting: [] });
    if (this.running < this.limits.slots) this.start(socket, id);
    else {
      this.queue.push({ socket, id });
      this.log.info(`engine ${worker} waits for a free slot (${this.running} of ${this.limits.slots} busy)`, {
        module: "compute",
        userId: data.userId,
        channel: id,
      });
    }
  }

  /** Purpose: run a page's engine in a thread now, with the messages it got while it waited. */
  private start(socket: Socket, id: string): void {
    const data = socket.data as ComputeData;
    const e = data.engines.get(id);
    if (!e || e.thread) return;
    try {
      e.thread = startEngineThread(
        e.worker,
        (out) => socket.emit("msg", { id, data: out }),
        (why) => this.end(socket, id, why),
        undefined,
        this.limits.heapMb,
      );
      this.running++;
      e.started = Date.now();
      e.idle = this.idle(socket, id);
      for (const m of e.waiting.splice(0)) e.thread.send(m);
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

  /** Purpose: give a freed slot to the engines waiting, oldest first. */
  private startWaiting(): void {
    while (this.running < this.limits.slots && this.queue.length) {
      const q = this.queue.shift()!;
      if (q.socket.connected) this.start(q.socket, q.id);
    }
  }

  /** Purpose: pass a message of the page to its engine. */
  private message(socket: Socket, raw: unknown): void {
    const data = socket.data as ComputeData;
    const b = msgBody.safeParse(raw);
    if (!b.success) return;
    const e = data.engines.get(b.data.id);
    if (!e) {
      socket.emit("fail", { id: b.data.id, message: "the calculation was stopped on the server" });
      return;
    }
    if (!e.thread) {
      e.waiting.push(b.data.data);
      return;
    }
    if (e.idle) clearTimeout(e.idle);
    e.idle = this.idle(socket, b.data.id);
    e.thread.send(b.data.data);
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

  /** Purpose: end an engine; with a reason, tell the page it stopped. */
  private end(socket: Socket, id: string, why: string | null): void {
    const data = socket.data as ComputeData;
    const e = data.engines.get(id);
    if (!e) return;
    data.engines.delete(id);
    if (e.idle) clearTimeout(e.idle);
    if (e.thread) {
      e.thread.end();
      this.running--;
    } else {
      const k = this.queue.findIndex((q) => q.socket === socket && q.id === id);
      if (k >= 0) this.queue.splice(k, 1);
    }
    this.startWaiting();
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
      const session = await this.sessions.resolve(data.token);
      if (!session || session.actor.userId !== data.userId || !can(session.actor, "projects.read"))
        throw new Error("session ended");
    } catch {
      socket.disconnect(true);
    }
  }
}
