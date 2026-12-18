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

let socket: Socket | null = null;
const open = new Map<string, ServerWorker>();

/** Purpose: the page's connection to the server's engines, made on first use. */
function connection(): Socket {
  if (socket) return socket;
  const s = io({ path: COMPUTE_PATH, withCredentials: true, transports: ["websocket"] });
  s.on("msg", (m: { id: string; data: unknown }) => open.get(m.id)?.receive(decodeMessage(m.data)));
  s.on("fail", (m: { id: string; message: string }) => open.get(m.id)?.fail(m.message));
  // The server's threads end with the connection: every engine under way stops.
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
class ServerWorker implements WorkerLike {
  onmessage: ((e: MessageEvent) => void) | null = null;
  onerror: ((e: ErrorEvent) => void) | null = null;
  private readonly id = `${Date.now().toString(36)}-${(counter++).toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  private ended = false;
  private readonly socket = connection();

  constructor(worker: ComputeWorkerName) {
    open.set(this.id, this);
    this.socket.emit("open", { id: this.id, worker });
    log.debug({ worker, channel: this.id }, "engine started on the server");
  }

  postMessage(data: unknown): void {
    if (this.ended) return;
    this.socket.emit("msg", { id: this.id, data: encodeMessage(data) });
  }

  terminate(): void {
    if (this.ended) return;
    this.ended = true;
    open.delete(this.id);
    this.socket.emit("close", { id: this.id });
  }

  /** Purpose: hand a message of the engine to the page. */
  receive(data: unknown): void {
    if (!this.ended) this.onmessage?.({ data } as MessageEvent);
  }

  /** Purpose: say that the engine stopped, as a Web Worker's error does. */
  fail(message: string): void {
    if (this.ended) return;
    this.ended = true;
    open.delete(this.id);
    log.warn({ channel: this.id, error: message }, "engine on the server stopped");
    this.onerror?.({ message } as ErrorEvent);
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
