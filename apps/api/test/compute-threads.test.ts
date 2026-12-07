import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ComputeMissingError, computeDir, startEngineThread } from "../src/compute/compute.threads";

const built = existsSync(join(computeDir(), "compute.mjs"));

/** Purpose: start an engine and collect what it says, until `until` holds or it fails. */
function talk(worker: string, send: unknown[], until: (got: unknown[]) => boolean) {
  return new Promise<unknown[]>((resolve, reject) => {
    const got: unknown[] = [];
    const t = startEngineThread(
      worker,
      (m) => {
        got.push(m);
        if (until(got)) {
          t.end();
          resolve(got);
        }
      },
      (why) => reject(new Error(why)),
    );
    for (const m of send) t.send(m);
  });
}

describe("engines on the server", () => {
  it("says when the engines were not built", () => {
    expect(() =>
      startEngineThread(
        "engines",
        () => {},
        () => {},
        "/nonexistent",
      ),
    ).toThrow(ComputeMissingError);
  });

  it.skipIf(!built)(
    "runs an engine of the page in a thread and answers its calls",
    async () => {
      const got = await talk(
        "engines",
        [
          { id: 1, method: "cargo.defaults", args: [] },
          { id: 2, method: "no.such", args: [] },
        ],
        (g) => g.length === 2,
      );
      const [a, b] = got as [{ id: number; out: string }, { id: number; error: string }];
      expect(a.id).toBe(1);
      expect(Object.keys(JSON.parse(a.out) as object).length).toBeGreaterThan(0);
      expect(b).toMatchObject({ id: 2, error: "unknown engine call no.such" });
    },
    60_000,
  );

  it.skipIf(!built)(
    "refuses an engine that is not in the list",
    async () => {
      await expect(talk("../../etc", [], () => false)).rejects.toThrow("no engine ../../etc");
    },
    60_000,
  );
});
