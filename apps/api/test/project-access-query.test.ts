import { DummyDriver, Kysely, PostgresAdapter, PostgresIntrospector, PostgresQueryCompiler } from "kysely";
import { describe, expect, it } from "vitest";
import type { DB } from "../src/db/database";
import { ProjectsService, type ProjectActor } from "../src/projects/projects.service";

/** Every access check read the whole schematic, up to 8 MB, for its thumbnail (code review 2026-12-30, S6). */
describe("a project's access check", () => {
  it("reads no drawing and counts no members", async () => {
    const queries: string[] = [];
    const db = new Kysely<DB>({
      dialect: {
        createAdapter: () => new PostgresAdapter(),
        createDriver: () => new DummyDriver(),
        createIntrospector: (d) => new PostgresIntrospector(d),
        createQueryCompiler: () => new PostgresQueryCompiler(),
      },
      log: (e) => void queries.push(e.query.sql),
    });
    const projects = new ProjectsService(db, {} as never);
    const actor = { userId: "u", role: "user", ipHash: null, requestId: null } as ProjectActor;
    await expect(projects.access(actor, "p", "read")).rejects.toMatchObject({ status: 404 });
    expect(queries).toHaveLength(1);
    expect(queries[0]).not.toMatch(/drawing|count\(/);
    // The project list shows both.
    await projects.list(actor, false);
    expect(queries[1]).toMatch(/drawing.*thumb/s);
  });
});
