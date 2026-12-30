import { Inject, Logger } from "@nestjs/common";
import {
  type OnGatewayConnection,
  type OnGatewayDisconnect,
  type OnGatewayInit,
  WebSocketGateway,
} from "@nestjs/websockets";
import type { Server, Socket } from "socket.io";
import { z } from "zod";
import { SessionService } from "../auth/session.service";
import { APP_CONFIG } from "../config/config.module";
import { DATABASE, type Database } from "../db/database";
import type { AppConfig } from "../config/env";
import { can } from "../iam/policy";
import { type ProjectActor, ProjectsService } from "../projects/projects.service";
import { LiveHub, projectRoom, userRoom } from "./live.hub";
import { type Peer, type Report, reportBody, type Where, whereBody } from "./live.types";

/** Where the browser connects: under /api, so reverse proxies that pass the API pass this too. */
export const LIVE_PATH = "/api/live";
/** How often a connection's session and project access are checked again, ms. */
export const RECHECK_MS = 5 * 60 * 1000;
/** At most this many updates of where a person is, per connection and window; more are dropped. */
const WHERE_PER_WINDOW = 20;
const WHERE_WINDOW_MS = 5000;
/** At most this many reports of checks and messages per connection and window (the page sends one every 2 s). */
const REPORTS_PER_WINDOW = 6;

/** What the server keeps on each connection. */
interface LiveData {
  token: string;
  actor: ProjectActor;
  userId: string;
  name: string | null;
  /** The profile picture's version, or null when there is none. */
  picture: string | null;
  projectId: string | null;
  where: Where | null;
  /** What the page shows of the project's checks and console lines, for agents (LiveHub.people). */
  report: Report | null;
  /** Updates of `where` and reports in the current window, and when it started. */
  count: number;
  reports: number;
  windowAt: number;
  timer?: ReturnType<typeof setInterval>;
}

const joinBody = z.uuid();

/** Purpose: one cookie's value from a Cookie header, or null. */
export function cookieValue(header: string | undefined, name: string): string | null {
  for (const part of (header ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i < 0) continue;
    if (part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return null;
}

const peer = (s: { id: string; data: unknown }): Peer => {
  const d = s.data as LiveData;
  return { id: s.id, userId: d.userId, name: d.name, picture: d.picture, where: d.where };
};

/**
 * Presence and live changes for shared projects (10 §1.2, ADR-0027): one WebSocket per browser window. The window
 * joins the project it has open; the others in the project see who is there, which tab and view they are in, and
 * the object they have selected, and get told when a drawing was saved (LiveHub).
 *
 * Access: a connection needs the browser's session cookie and the instance's own origin (a page on another site
 * cannot open one with the person's cookie), and joining a project needs read access to it, as opening it does.
 * Both are checked again every five minutes and when an Owner removes the person (LiveHub.kick).
 *
 * Protocol (Socket.IO events):
 * - `join` projectId, ack → `{ ok: true, me, peers, versions }` or `{ ok: false, error }`. Joining another project
 *   leaves the one before. `versions` is the version of each saved drawing by kind, so a window that was away can
 *   load what was saved meanwhile (absent when it could not be read).
 * - `where` Where → passed on to the others as `peer`.
 * - from the server: `peer` Peer (someone joined or moved), `left` { id }, `saved` Saved, and `projects` when the
 *   person's projects list changed (LiveHub.projectsChanged).
 */
@WebSocketGateway({
  path: LIVE_PATH,
  serveClient: false,
  // Same origin only: the browser's own page, never a cross-site one (checked again in the middleware).
  cors: false,
  maxHttpBufferSize: 64 * 1024,
})
export class LiveGateway implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect {
  private readonly log = new Logger("live");

  constructor(
    private readonly hub: LiveHub,
    private readonly sessions: SessionService,
    private readonly projects: ProjectsService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(DATABASE) private readonly db: Database,
  ) {}

  afterInit(server: Server): void {
    this.hub.server = server;
    server.use((socket, next) => {
      void this.admit(socket).then(
        (ok) => next(ok ? undefined : new Error("not signed in")),
        () => next(new Error("not signed in")),
      );
    });
  }

  /** Purpose: let a connection in only from the instance's own page, with a valid session. */
  private async admit(socket: Socket): Promise<boolean> {
    const origin = socket.handshake.headers.origin;
    if (origin !== this.config.publicUrl.origin) {
      this.log.warn("live connection refused: cross-origin");
      return false;
    }
    const token = cookieValue(socket.handshake.headers.cookie, this.sessions.cookieName);
    const session = token ? await this.sessions.resolve(token) : null;
    if (!token || !session || !can(session.actor, "projects.read")) return false;
    const user = await this.db
      .selectFrom("iam.user")
      .select("picture_hash")
      .where("id", "=", session.actor.userId)
      .executeTakeFirst();
    const data: LiveData = {
      token,
      actor: { userId: session.actor.userId, role: session.actor.role, ipHash: null, requestId: null },
      userId: session.actor.userId,
      name: session.displayName,
      picture: user?.picture_hash ?? null,
      projectId: null,
      where: null,
      report: null,
      count: 0,
      reports: 0,
      windowAt: Date.now(),
    };
    socket.data = data;
    return true;
  }

  handleConnection(socket: Socket): void {
    const data = socket.data as LiveData;
    // The person's own room: their projects list is told when it changes.
    void socket.join(userRoom(data.userId));
    socket.on("join", (projectId: unknown, ack?: unknown) => {
      const reply = typeof ack === "function" ? (ack as (r: unknown) => void) : () => undefined;
      void this.join(socket, projectId).then(reply, () => reply({ ok: false, error: "not found" }));
    });
    socket.on("where", (body: unknown) => this.where(socket, body));
    socket.on("report", (body: unknown) => this.report(socket, body));
    data.timer = setInterval(() => void this.recheck(socket), RECHECK_MS);
  }

  handleDisconnect(socket: Socket): void {
    const data = socket.data as LiveData | undefined;
    if (!data) return;
    clearInterval(data.timer);
    if (data.projectId) socket.to(projectRoom(data.projectId)).emit("left", { id: socket.id });
  }

  /** Purpose: join a project the person may read, leaving the one before; answer who is there and what is saved. */
  private async join(socket: Socket, raw: unknown) {
    const data = socket.data as LiveData;
    const parsed = joinBody.safeParse(raw);
    if (!parsed.success) return { ok: false, error: "not found" };
    const projectId = parsed.data;
    await this.projects.authorize(data.actor, projectId, "read");
    if (data.projectId && data.projectId !== projectId) {
      socket.to(projectRoom(data.projectId)).emit("left", { id: socket.id });
      await socket.leave(projectRoom(data.projectId));
    }
    data.projectId = projectId;
    data.where = null;
    data.report = null;
    await socket.join(projectRoom(projectId));
    // Read once in the room, so a save is either in here or told as `saved`.
    const versions = await this.versions(projectId).catch((e: unknown) => {
      this.log.warn(`drawing versions not read: ${e instanceof Error ? e.message : String(e)}`);
      return undefined;
    });
    const sockets = await socket.nsp.in(projectRoom(projectId)).fetchSockets();
    socket.to(projectRoom(projectId)).emit("peer", peer(socket));
    return {
      ok: true,
      me: socket.id,
      peers: [...sockets.filter((s) => s.id !== socket.id).map(peer), ...this.hub.agentPeers(projectId)],
      ...(versions ? { versions } : {}),
    };
  }

  /** Purpose: the version of each drawing saved in a project the caller may read, by kind. */
  private async versions(projectId: string): Promise<Record<string, number>> {
    const rows = await this.db
      .selectFrom("project.drawing")
      .select(["kind", "version"])
      .where("project_id", "=", projectId)
      .execute();
    return Object.fromEntries(rows.map((r) => [r.kind, r.version]));
  }

  /** Purpose: take where the person is now and pass it on to the others in the project. */
  private where(socket: Socket, raw: unknown): void {
    const data = socket.data as LiveData;
    if (!data.projectId) return;
    this.window(data);
    if (++data.count > WHERE_PER_WINDOW) return;
    const parsed = whereBody.safeParse(raw);
    if (!parsed.success) return;
    data.where = parsed.data;
    // Not volatile (as cursor moves are in some whiteboards): a selection is not followed by another move, so a
    // dropped one would leave the others with a stale outline. The browser sends at most four a second.
    socket.to(projectRoom(data.projectId)).emit("peer", peer(socket));
  }

  /** Purpose: start a new window of the rate limits when the last one is over. */
  private window(data: LiveData): void {
    const now = Date.now();
    if (now - data.windowAt > WHERE_WINDOW_MS) {
      data.windowAt = now;
      data.count = 0;
      data.reports = 0;
    }
  }

  /**
   * Purpose: keep what the page shows of the project's checks and console lines, for the agents in
   * the project (read_live_project). Not passed on to the other people: their pages show them their own.
   */
  private report(socket: Socket, raw: unknown): void {
    const data = socket.data as LiveData;
    if (!data.projectId) return;
    this.window(data);
    if (++data.reports > REPORTS_PER_WINDOW) return;
    const parsed = reportBody.safeParse(raw);
    if (parsed.success) data.report = parsed.data;
  }

  /** Purpose: close a connection whose session ended or whose project access was taken away. */
  private async recheck(socket: Socket): Promise<void> {
    const data = socket.data as LiveData;
    try {
      const session = await this.sessions.resolve(data.token, new Date(), false);
      if (!session || session.actor.userId !== data.userId || !can(session.actor, "projects.read"))
        throw new Error("session ended");
      data.actor = { ...data.actor, role: session.actor.role };
      if (data.projectId) await this.projects.authorize(data.actor, data.projectId, "read");
    } catch {
      socket.disconnect(true);
    }
  }
}
