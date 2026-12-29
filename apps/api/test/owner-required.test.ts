import { describe, expect, it } from "vitest";
import type { Database } from "../src/db/database";
import { missingOwnerProblem } from "../src/setup/owner-required";

/** A stand-in for the database: `iam.instance` has the given mode, `iam.user` has an active Owner or not. */
function fakeDb(mode: "setup" | "open" | undefined, owner: boolean): Database & { reads: string[] } {
  const reads: string[] = [];
  const query = (row: unknown) => {
    const q = {
      select: () => q,
      where: () => q,
      executeTakeFirst: async () => row,
    };
    return q;
  };
  return {
    reads,
    selectFrom: (table: string) => {
      reads.push(table);
      if (table === "iam.instance") return query(mode ? { mode } : undefined);
      return query(owner ? { id: "u1" } : undefined);
    },
  } as unknown as Database & { reads: string[] };
}

const unnamed = { bootstrapOwnerEmail: undefined, bootstrapOwnerSubject: undefined };

describe("refusing to start without a named first Owner (security review M1)", () => {
  it("refuses a fresh install in setup mode when no first Owner is named, and says which settings to set", async () => {
    const problem = await missingOwnerProblem(unnamed, fakeDb("setup", false));
    expect(problem).toMatch(/refuses to start/);
    expect(problem).toMatch(/MOBSIMLAB_BOOTSTRAP_OWNER_EMAIL/);
    expect(problem).toMatch(/MOBSIMLAB_BOOTSTRAP_OWNER_SUBJECT/);
  });

  it("starts when the first Owner is named by e-mail or by subject, without reading the database", async () => {
    const db = fakeDb("setup", false);
    expect(
      await missingOwnerProblem({ ...unnamed, bootstrapOwnerEmail: "a@example.org" }, db),
    ).toBeUndefined();
    expect(await missingOwnerProblem({ ...unnamed, bootstrapOwnerSubject: "alice" }, db)).toBeUndefined();
    expect(db.reads).toEqual([]);
  });

  it("starts once setup is finished, or while an Owner exists who has not finished it yet", async () => {
    expect(await missingOwnerProblem(unnamed, fakeDb("open", false))).toBeUndefined();
    expect(await missingOwnerProblem(unnamed, fakeDb("setup", true))).toBeUndefined();
  });

  it("refuses again after reset-owner (setup mode, the Owner demoted) when no first Owner is named", async () => {
    expect(await missingOwnerProblem(unnamed, fakeDb("setup", false))).toBeDefined();
  });

  it("lets the desktop app's local mode start, since its local Owner needs no provider", async () => {
    const db = fakeDb("setup", false);
    expect(await missingOwnerProblem({ ...unnamed, localLaunchKey: "k".repeat(44) }, db)).toBeUndefined();
    expect(db.reads).toEqual([]);
  });
});
