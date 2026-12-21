import { describe, expect, it, vi } from "vitest";
import { IDLE_MS, SessionService } from "../src/auth/session.service";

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
    const db = { selectFrom: () => q, updateTable: () => ({ set }) };
    const config = { publicUrl: new URL("https://plans.example.org"), secrets: { session_secret: "s" } };
    return { s: new SessionService(db as never, config as never), set };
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
