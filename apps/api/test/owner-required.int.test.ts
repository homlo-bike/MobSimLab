import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDatabase, type Database } from "../src/db/database";
import { missingOwnerProblem } from "../src/setup/owner-required";
import { testConfig } from "./support/app";
import { startDatabase, type TestDatabase } from "./support/database";

/** Integration: the start-up check for a named first Owner (security review M1) against the real schema. */
describe("refusing to start without a named first Owner, on the real database", () => {
  let pg: TestDatabase;
  let db: Database;
  let su: Client;
  const unnamed = { bootstrapOwnerEmail: undefined, bootstrapOwnerSubject: undefined };

  beforeAll(async () => {
    pg = await startDatabase();
    const config = testConfig();
    db = createDatabase({
      ...config,
      db: { host: pg.host, port: pg.port, name: "mobsimlab" },
      secrets: { ...config.secrets, db_app_password: pg.appPassword },
    });
    su = await pg.superuser();
  }, 180_000);

  afterAll(async () => {
    await su?.end();
    await db?.destroy();
    await pg?.container.stop();
  });

  const addUser = async (role: string, status: string) =>
    su.query(
      `INSERT INTO iam.user (email, email_verified, display_name, instance_role, status)
       VALUES ($1, true, 'Test', $2, $3)`,
      [`${role}-${status}@example.org`, role, status],
    );

  it("refuses a fresh install: the migrations leave it in setup mode with nobody in it", async () => {
    expect(await missingOwnerProblem(unnamed, db)).toMatch(/refuses to start/);
  });

  it("still refuses when the only Owner is not active, or the only users are Admins or Restricted", async () => {
    await addUser("owner", "pending");
    await addUser("admin", "active");
    await addUser("restricted", "active");
    expect(await missingOwnerProblem(unnamed, db)).toMatch(/refuses to start/);
  });

  it("starts once there is an active Owner, even before setup is finished", async () => {
    await addUser("owner", "active");
    expect(await missingOwnerProblem(unnamed, db)).toBeUndefined();
  });

  it("starts once setup is finished, whoever the users are", async () => {
    await su.query(`UPDATE iam.user SET instance_role = 'admin' WHERE instance_role = 'owner'`);
    expect(await missingOwnerProblem(unnamed, db)).toMatch(/refuses to start/);
    await su.query(`UPDATE iam.instance SET mode = 'open'`);
    expect(await missingOwnerProblem(unnamed, db)).toBeUndefined();
  });
});
