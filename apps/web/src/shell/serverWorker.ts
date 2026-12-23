import { io, type Socket } from "socket.io-client";
import { STATIC_VIEWER } from "../static/mode";
import { getLogger } from "../logging/logger";
import { decodeMessage, encodeMessage } from "./computeWire";

/**
 * The calculations run on the server (Homlo, 2 Dec 2026: "all calculations can be performed on server; only views and
 * plays on the client"). Each engine that ran in a Web Worker of the page runs the same code in a thread of the
 * API (apps/api/src/compute), and the page talks to it through an object that behaves like that Web Worker: the
 * engines' own message protocols stay as they were.
 *
 * Protocol (Socket.IO on /api/compute, one connection per page): `open` { id, worker }, `msg` { id, data },
 * `close` { id } from the page; `msg` { id, data } and `fail` { id, message } from the server.
 */

/** Where the browser connects (the API's COMPUTE_PATH). */
const COMPUTE_PATH = "/api/compute";

/** The engines the server runs (apps/web/src/server/computeWorkers.ts lists the same). */
export type ComputeWorkerName =
  | "capacity"
  | "noise"
  | "rail-build"
  | "rail-publish"
  | "walk"
  | "lanes"
  | "journey-planner"
  | "engines"
  | "replay"
  | "appraisal"
  | "schematic";

/** The part of a Web Worker the engines use. */
export interface WorkerLike {
  onmessage: ((e: MessageEvent) => void) | null;
  onerror: ((e: ErrorEvent) => void) | null;
  postMessage(data: unknown, transfer?: Transferable[]): void;
  terminate(): void;
}

const log = getLogger("compute");

/** Most engines the server runs at once for one page (the API's MAX_ENGINES, apps/api/src/compute). */
export const MAX_PAGE_ENGINES = 8;

/** How long an engine waits for one of the page's slots before it fails as the server would have. */
export const SLOT_WAIT_MS = 2 * 60 * 1000;

let socket: Socket | null = null;
/** Engines that asked for a thread on the server and have not ended. */
const open = new Map<string, ServerWorker>();
/**
 * Engines waiting for one of the page's slots, oldest first. The server refuses a ninth engine for a page
 * ("at most 8 calculations can run at once for one page"), and the Simulator page asked for more than that at
 * once (phone crash, 23 Dec 2026: 31 unhandled refusals in an hour): an engine past the limit now waits here
 * until one ends, instead of failing.
 */
const waiting: ServerWorker[] = [];

/** Purpose: start the waiting engines that have a slot now. */
function startWaiting(): void {
  while (waiting.length && open.size < MAX_PAGE_ENGINES) waiting.shift()?.start();
}

/** Purpose: the page's connection to the server's engines, made on first use. */
function connection(): Socket {
  if (socket) return socket;
  const s = io({ path: COMPUTE_PATH, withCredentials: true, transports: ["websocket"] });
  s.on("msg", (m: { id: string; data: unknown }) => open.get(m.id)?.receive(decodeMessage(m.data)));
  s.on("fail", (m: { id: string; message: string }) => open.get(m.id)?.fail(m.message));
  // The server's threads end with the connection: every engine under way stops.
  // Engines that were waiting for a slot had no thread there; those that start now are sent once it is back.
  s.on("disconnect", () => {
    for (const w of [...open.values()]) w.fail("the connection to the server was lost");
  });
  s.on("connect_error", (e: Error) => {
    log.warn({ error: e.message }, "could not reach the server's engines");
    for (const w of [...open.values()]) w.fail(`could not reach the server: ${e.message}`);
  });
  socket = s;
  return s;
}

let counter = 0;

/** An engine on the server, used like a Web Worker. */
export class ServerWorker implements WorkerLike {
  onmessage: ((e: MessageEvent) => void) | null = null;
  onerror: ((e: ErrorEvent) => void) | null = null;
  private readonly id = `${Date.now().toString(36)}-${(counter++).toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  private ended = false;
  private started = false;
  /** Messages posted while the engine waits for a slot, sent in order once it starts. */
  private held: unknown[] = [];
  private waitTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly socket = connection();

  constructor(private readonly worker: ComputeWorkerName) {
    if (open.size < MAX_PAGE_ENGINES && !waiting.length) this.start();
    else {
      waiting.push(this);
      this.waitTimer = setTimeout(
        () => this.fail(`at most ${MAX_PAGE_ENGINES} calculations can run at once for one page`),
        SLOT_WAIT_MS,
      );
      log.debug(
        { worker, channel: this.id, waiting: waiting.length },
        "engine waits for a free slot of the page",
      );
    }
  }

  /** Purpose: ask the server for the engine's thread, and send what was posted while it waited. */
  start(): void {
    if (this.ended || this.started) return;
    this.started = true;
    if (this.waitTimer) clearTimeout(this.waitTimer);
    this.waitTimer = null;
    open.set(this.id, this);
    this.socket.emit("open", { id: this.id, worker: this.worker });
    log.debug({ worker: this.worker, channel: this.id }, "engine started on the server");
    for (const data of this.held.splice(0)) this.send(data);
  }

  private send(data: unknown): void {
    this.socket.emit("msg", { id: this.id, data: encodeMessage(data) });
  }

  postMessage(data: unknown): void {
    if (this.ended) return;
    if (this.started) this.send(data);
    else this.held.push(data);
  }

  terminate(): void {
    if (this.ended) return;
    const started = this.started;
    this.release();
    if (started) this.socket.emit("close", { id: this.id });
    startWaiting();
  }

  /** Purpose: end the engine on the page's side: out of the slots or out of the queue. */
  private release(): void {
    this.ended = true;
    this.held = [];
    if (this.waitTimer) clearTimeout(this.waitTimer);
    this.waitTimer = null;
    open.delete(this.id);
    const k = waiting.indexOf(this);
    if (k >= 0) waiting.splice(k, 1);
  }

  /** Purpose: hand a message of the engine to the page. */
  receive(data: unknown): void {
    if (!this.ended) this.onmessage?.({ data } as MessageEvent);
  }

  /** Purpose: say that the engine stopped, as a Web Worker's error does. */
  fail(message: string): void {
    if (this.ended) return;
    this.release();
    log.warn({ channel: this.id, error: message }, "engine on the server stopped");
    this.onerror?.({ message } as ErrorEvent);
    startWaiting();
  }
}

/**
 * Purpose: start an engine for the page: on the server, or in a Web Worker of the page in the static viewer,
 * which has no server, and in tests.
 * Inputs: the engine's name, and how to start it in the page (the static viewer and tests).
 * Output: an object used like a Web Worker.
 */
export function startEngine(worker: ComputeWorkerName, inPage: () => Worker): WorkerLike {
  // The tests have no server: they run the engines (or their own stand-ins) in the page.
  if (STATIC_VIEWER || import.meta.env.MODE === "test") return inPage();
  return new ServerWorker(worker);
}
