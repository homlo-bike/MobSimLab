import { afterEach, describe, expect, it, vi } from "vitest";
import {
  hashToken,
  IDLE_MS,
  keptSessions,
  SESSION_KEEP_MS,
  SessionService,
} from "../src/auth/session.service";

/**
 * A session's idle timeout moves on when the person uses the app, but not when an open live or compute connection
 * only checks in the background that the session still holds (code review 2026-12-21, M1).
 */
describe("session idle timeout", () => {
  const now = new Date("2026-12-21T12:00:00Z");
  function service() {
    const row = {
      user_id: "u1",
      last_seen_at: new Date(now.getTime() - 10 * 60_000),
      idle_expires_at: new Date(now.getTime() + IDLE_MS - 10 * 60_000),
      absolute_expires_at: new Date(now.getTime() + 86_400_000),
      revoked_at: null,
      instance_role: "user",
      status: "active",
      email: null,
      display_name: "Ana",
    };
    const set = vi.fn(() => ({ where: () => ({ execute: async () => [] }) }));
    const q = {
      innerJoin: () => q,
      select: () => q,
      where: () => q,
      executeTakeFirst: async () => row,
    };
    const selectFrom = vi.fn(() => q);
    const db = { selectFrom, updateTable: () => ({ set }) };
    const config = { publicUrl: new URL("https://plans.example.org"), secrets: { session_secret: "s" } };
    return { s: new SessionService(db as never, config as never), set, row, reads: selectFrom };
  }

  it("moves on for a request the person made", async () => {
    const { s, set } = service();
    expect(await s.resolve("t", now)).not.toBeNull();
    expect(set).toHaveBeenCalledWith({
      last_seen_at: now,
      idle_expires_at: new Date(now.getTime() + IDLE_MS),
    });
  });

  it("stays put for a background recheck", async () => {
    const { s, set } = service();
    expect(await s.resolve("t", now, false)).not.toBeNull();
    expect(set).not.toHaveBeenCalled();
  });
});

describe("sessions kept in memory", () => {
  const now = new Date("2026-12-21T12:00:00Z");
  afterEach(() => keptSessions.listening(false));
  function service() {
    const row = {
      user_id: "u1",
      last_seen_at: now,
      idle_expires_at: new Date(now.getTime() + IDLE_MS),
      absolute_expires_at: new Date(now.getTime() + 86_400_000),
      revoked_at: null as Date | null,
      instance_role: "user",
      status: "active",
      email: null,
      display_name: "Ana",
    };
    const q = { innerJoin: () => q, select: () => q, where: () => q, executeTakeFirst: async () => row };
    const reads = vi.fn(() => q);
    const db = {
      selectFrom: reads,
      updateTable: () => ({ set: () => ({ where: () => ({ execute: async () => [] }) }) }),
    };
    const config = { publicUrl: new URL("https://plans.example.org"), secrets: { session_secret: "s" } };
    return { s: new SessionService(db as never, config as never), row, reads };
  }

  it("reads the database each time while the API does not hear session changes", async () => {
    const { s, reads } = service();
    await s.resolve("t", now);
    await s.resolve("t", now);
    expect(reads).toHaveBeenCalledTimes(2);
  });

  it("keeps a checked session for a while, and forgets it when the user's sessions change", async () => {
    keptSessions.listening(true);
    const { s, row, reads } = service();
    expect(await s.resolve("t", now)).not.toBeNull();
    expect(await s.resolve("t", new Date(now.getTime() + 1000))).not.toBeNull();
    expect(reads).toHaveBeenCalledTimes(1);
    // Revoked (by an admin, the command line or SQL): the database announces it and the next request reads it.
    row.revoked_at = now;
    keptSessions.forgetUser("u1");
    expect(await s.resolve("t", new Date(now.getTime() + 2000))).toBeNull();
    expect(reads).toHaveBeenCalledTimes(2);
  });

  it("reads again once kept longer than SESSION_KEEP_MS, and never keeps one read across a forgetting", async () => {
    keptSessions.listening(true);
    const { s, reads } = service();
    await s.resolve("t", now);
    await s.resolve("t", new Date(now.getTime() + SESSION_KEEP_MS + 1));
    expect(reads).toHaveBeenCalledTimes(2);
    keptSessions.listening(true);
    // A forgetting while the read is on its way: what was read is not kept.
    const pending = s.resolve("t", now);
    keptSessions.forgetUser("u1");
    await pending;
    await s.resolve("t", now);
    expect(reads).toHaveBeenCalledTimes(4);
  });

  it("checks the idle expiry of a kept session", async () => {
    keptSessions.listening(true);
    const { s } = service();
    await s.resolve("t", now, false);
    expect(await s.resolve("t", new Date(now.getTime() + IDLE_MS + 1), false)).toBeNull();
  });

  it("forgets a session read while it was being revoked once the revocation is stored", async () => {
    keptSessions.listening(true);
    const row = {
      user_id: "u1",
      last_seen_at: now,
      idle_expires_at: new Date(now.getTime() + IDLE_MS),
      absolute_expires_at: new Date(now.getTime() + 86_400_000),
      revoked_at: null as Date | null,
      instance_role: "user",
      status: "active",
      email: null,
      display_name: "Ana",
    };
    const q = {
      innerJoin: () => q,
      select: () => q,
      where: () => q,
      executeTakeFirst: async () => ({ ...row, id_token: null }),
    };
    const reads = vi.fn(() => q);
    const held: { s?: SessionService } = {};
    const update = {
      set: () => update,
      where: () => update,
      // A request reads (and keeps) the session after the revocation began but before it is stored.
      execute: async () => {
        await held.s!.resolve("t", now, false);
        row.revoked_at = now;
        return [];
      },
    };
    const db = { selectFrom: reads, updateTable: () => update };
    const config = { publicUrl: new URL("https://plans.example.org"), secrets: { session_secret: "s" } };
    const s = (held.s = new SessionService(db as never, config as never));
    await s.revoke(hashToken("t"), now);
    expect(await s.resolve("t", now, false)).toBeNull();
  });

  it("forgets everything on an emptied table without starting to keep sessions", () => {
    keptSessions.listening(false);
    keptSessions.forgetAll();
    expect(keptSessions.on).toBe(false);
  });
});
