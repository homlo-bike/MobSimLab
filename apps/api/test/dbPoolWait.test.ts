import { createServer, type Server, type Socket } from "node:net";
import { sql } from "kysely";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDatabase } from "../src/db/database";
import { testConfig } from "./support/app";

/** A database that takes connections and never answers, as one held up behind a lock or overloaded can be. */
describe("the app's database connections", () => {
  let server: Server;
  const sockets: Socket[] = [];
  let port = 0;

  beforeAll(async () => {
    server = createServer((s) => void sockets.push(s));
    await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
    port = (server.address() as { port: number }).port;
  });

  afterAll(async () => {
    for (const s of sockets) s.destroy();
    await new Promise<void>((ok) => server.close(() => ok()));
  });

  it("fail a query that waits too long for a connection, instead of waiting for ever", async () => {
    const config = testConfig();
    const db = createDatabase({ ...config, db: { ...config.db, host: "127.0.0.1", port } }, 200);
    const started = Date.now();
    await expect(sql`SELECT 1`.execute(db)).rejects.toThrow(/timeout/i);
    expect(Date.now() - started).toBeLessThan(5_000);
    await db.destroy();
  });
});
