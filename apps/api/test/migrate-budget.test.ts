import { describe, expect, it } from "vitest";
import { migrateBudgetMs } from "../src/db/migrate";

describe("migrateBudgetMs", () => {
  it("ends before s6 stops the container, so the run fails with its own error", () => {
    expect(migrateBudgetMs({ S6_CMD_WAIT_FOR_SERVICES_MAXTIME: "120000" })).toBe(105_000);
  });

  it("takes MOBSIMLAB_MIGRATE_TIMEOUT_S when it fits inside s6's limit", () => {
    expect(
      migrateBudgetMs({ S6_CMD_WAIT_FOR_SERVICES_MAXTIME: "120000", MOBSIMLAB_MIGRATE_TIMEOUT_S: "30" }),
    ).toBe(30_000);
    expect(
      migrateBudgetMs({ S6_CMD_WAIT_FOR_SERVICES_MAXTIME: "0", MOBSIMLAB_MIGRATE_TIMEOUT_S: "3600" }),
    ).toBe(3_600_000);
  });

  it("keeps inside s6's limit when MOBSIMLAB_MIGRATE_TIMEOUT_S is longer", () => {
    expect(
      migrateBudgetMs({ S6_CMD_WAIT_FOR_SERVICES_MAXTIME: "120000", MOBSIMLAB_MIGRATE_TIMEOUT_S: "600" }),
    ).toBe(105_000);
  });

  it("allows ten minutes outside the container (the desktop app)", () => {
    expect(migrateBudgetMs({})).toBe(600_000);
    expect(migrateBudgetMs({ MOBSIMLAB_MIGRATE_TIMEOUT_S: "nonsense" })).toBe(600_000);
  });
});
