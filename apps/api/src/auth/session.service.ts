import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import type { Request } from "express";
import { APP_CONFIG } from "../config/config.module";
import type { AppConfig } from "../config/env";
import { DATABASE, type Database } from "../db/database";
import type { Actor } from "../iam/policy";

/** 05 §3.1: 12 h idle and 7 d absolute timeout. */
export const IDLE_MS = 12 * 3600 * 1000;
export const ABSOLUTE_MS = 7 * 24 * 3600 * 1000;
/** Idle expiry is pushed forward at most this often, to avoid a write on every request. */
const TOUCH_MS = 60 * 1000;

/** How long a checked session is kept in memory, while the API hears every change that can end it (0059). */
export const SESSION_KEEP_MS = 30 * 1000;
/** Most sessions kept in memory; above it the oldest are let go. */
const SESSIONS_KEPT = 20_000;

interface KeptSession {
  userId: string;
  lastSeenAt: Date;
  idleExpiresAt: Date;
  absoluteExpiresAt: Date;
  role: Actor["role"];
  status: Actor["status"];
  email: string | null;
  displayName: string | null;
  /** When it was read from the database (ms). */
  readAt: number;
}

/**
 * Sessions checked recently, shared by every SessionService (several modules provide one), so a request need not
 * read iam.session. Kept only while the API listens for the database's announcements of changes that can end a
 * session (channel msl_auth, apps/api/src/collab/live-changes.ts): a revoked session, a deleted user or a new role
 * is forgotten at once, whoever made the change. While not listening nothing is kept, and each request reads the
 * database as before.
 */
export const keptSessions = {
  on: false,
  /** Grows with each forgetting, so a session read before one is not kept after it. */
  epoch: 0,
  byToken: new Map<string, KeptSession>(),
  /** Purpose: keep sessions from now on (listening) or stop and forget them all (not listening). */
  listening(on: boolean): void {
    this.on = on;
    this.epoch++;
    this.byToken.clear();
  },
  /** Purpose: forget every kept session (a table was emptied), whether kept from now on or not. */
  forgetAll(): void {
    this.epoch++;
    this.byToken.clear();
  },
  /** Purpose: forget the user's sessions (one was revoked, or the user changed). */
  forgetUser(userId: string): void {
    this.epoch++;
    for (const [k, v] of this.byToken) if (v.userId === userId) this.byToken.delete(k);
  },
  /** Purpose: forget one session. */
  forget(tokenHash: Buffer): void {
    this.epoch++;
    this.byToken.delete(tokenHash.toString("hex"));
  },
};

/**
 * Request header the web app sets (value `1`) on requests it makes on its own while the person has not used the
 * page for a while: the session is checked as usual, but its idle expiry does not move forward.
 */
export const BACKGROUND_HEADER = "x-msl-background";

/** A resolved session attached to the request. */
export interface SessionContext {
  tokenHash: Buffer;
  actor: Actor;
  email: string | null;
  displayName: string | null;
  /** Set when the request came with an API token instead of a session cookie (iam/api-tokens.ts). */
  apiToken?: { id: string; name: string };
}

/** Request fields set by the access guard. */
export interface MslRequest extends Request {
  session?: SessionContext;
  requestId?: string;
}

/** Purpose: SHA-256 of a token. Only hashes are stored, so a database leak does not leak sessions. */
export function hashToken(token: string): Buffer {
  return createHash("sha256").update(token).digest();
}

/** Server-side sessions with an opaque random cookie (05 §3.1). */
@Injectable()
export class SessionService {
  /** Cookie name. `__Host-` needs HTTPS; plain-HTTP installs (local only) fall back to a plain name. */
  readonly cookieName: string;
  readonly secure: boolean;

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {
    this.secure = config.publicUrl.protocol === "https:";
    this.cookieName = this.secure ? "__Host-msl_session" : "msl_session";
  }

  /**
   * Purpose: start a new session (always a new token, so login rotates the session).
   * Output: the cookie value. Side effects: inserts a session row.
   */
  async create(userId: string, now = new Date(), idToken?: string): Promise<string> {
    const token = randomBytes(32).toString("base64url");
    await this.db
      .insertInto("iam.session")
      .values({
        token_hash: hashToken(token),
        user_id: userId,
        last_seen_at: now,
        idle_expires_at: new Date(now.getTime() + IDLE_MS),
        absolute_expires_at: new Date(now.getTime() + ABSOLUTE_MS),
        revoked_at: null,
        id_token: idToken && idToken.length <= 16384 ? idToken : null,
      })
      .execute();
    return token;
  }

  /**
   * Purpose: look up a session from its cookie value.
   * Output: the session context, or null when unknown, revoked, expired, or the user is deleted.
   * Side effects: slides the idle expiry forward, unless `touch` is false: a background recheck (an open live
   * connection checking that its session still holds) is not the person using the app, so it must not keep an
   * unattended tab signed in past the idle timeout.
   */
  async resolve(token: string, now = new Date(), touch = true): Promise<SessionContext | null> {
    const tokenHash = hashToken(token);
    const key = tokenHash.toString("hex");
    let row = keptSessions.on ? keptSessions.byToken.get(key) : undefined;
    if (row && now.getTime() - row.readAt > SESSION_KEEP_MS) {
      keptSessions.byToken.delete(key);
      row = undefined;
    }
    if (!row) {
      const epoch = keptSessions.epoch;
      const r = await this.db
        .selectFrom("iam.session as s")
        .innerJoin("iam.user as u", "u.id", "s.user_id")
        .select(["s.user_id", "s.last_seen_at", "s.idle_expires_at", "s.absolute_expires_at", "s.revoked_at"])
        .select(["u.instance_role", "u.status", "u.email", "u.display_name"])
        .where("s.token_hash", "=", tokenHash)
        .executeTakeFirst();
      if (!r || r.revoked_at || r.status === "deleted") return null;
      row = {
        userId: r.user_id,
        lastSeenAt: r.last_seen_at,
        idleExpiresAt: r.idle_expires_at,
        absoluteExpiresAt: r.absolute_expires_at,
        role: r.instance_role,
        status: r.status,
        email: r.email,
        displayName: r.display_name,
        readAt: now.getTime(),
      };
      // Kept only when nothing was forgotten while it was read: a revocation committed meanwhile may be in it.
      if (keptSessions.on && keptSessions.epoch === epoch) {
        if (keptSessions.byToken.size >= SESSIONS_KEPT) {
          const oldest = keptSessions.byToken.keys().next().value;
          if (oldest !== undefined) keptSessions.byToken.delete(oldest);
        }
        keptSessions.byToken.set(key, row);
      }
    }
    if (row.idleExpiresAt <= now || row.absoluteExpiresAt <= now) return null;
    if (touch && now.getTime() - row.lastSeenAt.getTime() > TOUCH_MS) {
      const idle = new Date(now.getTime() + IDLE_MS);
      await this.db
        .updateTable("iam.session")
        .set({ last_seen_at: now, idle_expires_at: idle })
        .where("token_hash", "=", tokenHash)
        .execute();
      row.lastSeenAt = now;
      row.idleExpiresAt = idle;
    }
    return {
      tokenHash,
      actor: { userId: row.userId, role: row.role, status: row.status },
      email: row.email,
      displayName: row.displayName,
    };
  }

  /**
   * Purpose: end a session server-side.
   * Output: the session's ID token, if one was kept (for the provider's end-session `id_token_hint`).
   */
  async revoke(tokenHash: Buffer, now = new Date()): Promise<string | null> {
    keptSessions.forget(tokenHash);
    const row = await this.db
      .selectFrom("iam.session")
      .select("id_token")
      .where("token_hash", "=", tokenHash)
      .executeTakeFirst();
    await this.db
      .updateTable("iam.session")
      .set({ revoked_at: now, id_token: null })
      .where("token_hash", "=", tokenHash)
      .execute();
    // Again once it is stored: a request that read the session between the first forgetting and now kept it.
    keptSessions.forget(tokenHash);
    return row?.id_token ?? null;
  }

  /** Purpose: CSRF token bound to the session (synchroniser token, sent back in `X-CSRF-Token`). */
  csrfToken(tokenHash: Buffer): string {
    return createHmac("sha256", this.config.secrets.session_secret)
      .update("csrf\0")
      .update(tokenHash)
      .digest("base64url");
  }

  /** Purpose: constant-time check of a submitted CSRF token. */
  checkCsrf(tokenHash: Buffer, submitted: string | undefined): boolean {
    if (!submitted) return false;
    const a = Buffer.from(this.csrfToken(tokenHash));
    const b = Buffer.from(submitted);
    return a.length === b.length && timingSafeEqual(a, b);
  }

  /** Purpose: keyed hash of a client IP for the audit log (no raw IPs are stored). */
  ipHash(ip: string | undefined): string | null {
    if (!ip) return null;
    return createHmac("sha256", this.config.secrets.session_secret)
      .update("ip\0")
      .update(ip)
      .digest("hex")
      .slice(0, 32);
  }

  /** Purpose: cookie options shared by set and clear. */
  cookieOptions(maxAgeMs?: number) {
    return { httpOnly: true, secure: this.secure, sameSite: "lax" as const, path: "/", maxAge: maxAgeMs };
  }
}
