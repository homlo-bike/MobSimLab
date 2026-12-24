import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from "@nestjs/common";
import { Client } from "pg";
import type { AppConfig } from "../config/env";
import { APP_CONFIG } from "../config/config.module";
import { keptSessions } from "../auth/session.service";
import { LIVE_CHANGE_KINDS, LiveHub, type LiveChangeKind } from "./live.hub";

/** The channel the database announces changes on (db/migrations/0049_live_changes.sql). */
export const LIVE_CHANNEL = "msl_live";
/** Channel on which the database announces changes that can end a user's sessions (0059): payload the user's id. */
export const AUTH_CHANNEL = "msl_auth";
/** How often the listening connection is checked, ms, and how long it may take to answer. */
const HEARTBEAT_MS = 10_000;
const HEARTBEAT_WAIT_MS = 5_000;
/** Longest wait before listening again after the connection was lost, ms. */
const MAX_RETRY_MS = 30_000;

/**
 * Purpose: read one announcement of the database; null when it is not one this listener knows.
 * Input: the notification's payload, `{"p": project id, "k": kind}`.
 */
export function parseChange(payload: string | undefined): { projectId: string; kind: LiveChangeKind } | null {
  try {
    const j = JSON.parse(payload ?? "") as { p?: unknown; k?: unknown };
    if (typeof j.p !== "string" || !(LIVE_CHANGE_KINDS as readonly unknown[]).includes(j.k)) return null;
    return { projectId: j.p, kind: j.k as LiveChangeKind };
  } catch {
    return null;
  }
}

/**
 * Listens on its own database connection for the changes the database announces (a run's status or progress, an
 * import, a population layer), whoever made them (the API or the worker), and tells the people who have the
 * project open (LiveHub.changed). Pages then read the change at once instead of asking every 2 to 3 s. Side
 * effects: one database connection while the API runs; when it is lost, it listens again, waiting longer each time
 * up to 30 s, and pages ask on their own meanwhile.
 */
@Injectable()
export class LiveChanges implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly log = new Logger("LiveChanges");
  private client: Client | null = null;
  private stopped = false;
  private retryMs = 1_000;
  private retry: ReturnType<typeof setTimeout> | null = null;
  /** When the listening connection was lost, until it listens again. */
  private lostAt: Date | null = null;

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly hub: LiveHub,
  ) {}

  onApplicationBootstrap(): void {
    void this.listen();
  }

  async onApplicationShutdown(): Promise<void> {
    this.stopped = true;
    keptSessions.listening(false);
    if (this.retry) clearTimeout(this.retry);
    const c = this.client;
    this.client = null;
    await c?.end().catch(() => undefined);
  }

  private async listen(): Promise<void> {
    if (this.stopped) return;
    const c = new Client({
      host: this.config.db.host,
      port: this.config.db.port,
      database: this.config.db.name,
      user: "mobsimlab_app",
      password: this.config.secrets.db_app_password,
      // A connection dropped without a word (a lost route, a database failover) is noticed by the heartbeat below.
      keepAlive: true,
    });
    const lost = (why: string) => {
      if (this.client !== c) return;
      this.client = null;
      this.lostAt ??= new Date();
      // Not hearing which sessions end: none is kept in memory until listening again.
      keptSessions.listening(false);
      void c.end().catch(() => undefined);
      this.again(why);
    };
    c.on("error", (e) => lost(e.message));
    c.on("end", () => lost("the connection closed"));
    c.on("notification", (n) => {
      // One still buffered on a connection already let go is not heard: what it said is read again anyway.
      if (this.client !== c) return;
      if (n.channel === AUTH_CHANNEL) {
        if (n.payload === "*") keptSessions.forgetAll();
        else if (n.payload) keptSessions.forgetUser(n.payload);
        return;
      }
      if (n.channel !== LIVE_CHANNEL) return;
      const change = parseChange(n.payload);
      if (change) this.hub.changed(change.projectId, change.kind);
    });
    try {
      this.client = c;
      await c.connect();
      await c.query(`LISTEN ${LIVE_CHANNEL}`);
      await c.query(`LISTEN ${AUTH_CHANNEL}`);
      keptSessions.listening(true);
      this.beat(c, lost);
      this.retryMs = 1_000;
      // Changes announced while it was not listening are lost: those who keep data read it again.
      if (this.lostAt) {
        const since = this.lostAt;
        this.lostAt = null;
        this.hub.missed(since);
      }
    } catch (e) {
      lost((e as Error).message);
    }
  }

  /**
   * Purpose: check every HEARTBEAT_MS that the listening connection still answers; one that does not within
   * HEARTBEAT_WAIT_MS counts as lost, so sessions are not kept in memory while changes could go unheard.
   */
  private beat(c: Client, lost: (why: string) => void): void {
    const t = setInterval(() => {
      if (this.client !== c) {
        clearInterval(t);
        return;
      }
      let answered = false;
      const wait = setTimeout(() => {
        if (!answered) lost("the connection stopped answering");
      }, HEARTBEAT_WAIT_MS);
      wait.unref?.();
      c.query("SELECT 1").then(
        () => {
          answered = true;
          clearTimeout(wait);
        },
        (e: Error) => {
          answered = true;
          clearTimeout(wait);
          lost(e.message);
        },
      );
    }, HEARTBEAT_MS);
    t.unref?.();
  }

  private again(why: string): void {
    if (this.stopped || this.retry) return;
    this.log.warn(
      `not listening for live changes (${why}); trying again in ${Math.round(this.retryMs / 1000)} s`,
    );
    this.retry = setTimeout(() => {
      this.retry = null;
      void this.listen();
    }, this.retryMs);
    this.retry.unref?.();
    this.retryMs = Math.min(this.retryMs * 2, MAX_RETRY_MS);
  }
}
