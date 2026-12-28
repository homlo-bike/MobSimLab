import { BadRequestException } from "@nestjs/common";
import { describe, expect, it } from "vitest";
import { MslabService, withRunFiles } from "../src/mslab/mslab.service";
import { ToolInputError, type ToolRunner } from "../src/tool-runner/runner";

/** A file entry the fake reader hands over as only its size, for sizes too large to build in a test. */
class Sized {
  constructor(readonly length: number) {}
  toString(): string {
    return { length: this.length } as unknown as string;
  }
}

/**
 * Purpose: a stand-in for the database: every query answers nothing, an insert answers a new id, and the rows
 * inserted are kept by table, so a test sees what an import would have saved.
 */
function fakeDb() {
  const inserted: [string, unknown][] = [];
  const chain = (table: string | null = null): unknown =>
    new Proxy(() => {}, {
      get(_t, prop) {
        if (prop === "then") return undefined;
        if (prop === "execute") return async () => [];
        if (prop === "executeTakeFirst" || prop === "executeTakeFirstOrThrow")
          return async () => ({ id: "new" });
        if (prop === "insertInto") return (t: string) => chain(t);
        if (prop === "values")
          return (v: unknown) => {
            inserted.push([table ?? "?", v]);
            return chain(table);
          };
        if (prop === "transaction")
          return () => ({ execute: (use: (tx: unknown) => unknown) => use(chain()) });
        return () => chain(table);
      },
    });
  return { db: chain(), inserted };
}

/** Opening a file when the sandboxed reader refuses it or returns something unexpected, without a database. */
describe("mslab service", () => {
  const service = (run: ToolRunner["run"], db: unknown = {}, projects: unknown = {}) =>
    new MslabService(
      db as never,
      projects as never,
      { run } as unknown as ToolRunner,
      {} as never,
      {} as never,
    );
  const actor = { userId: "u1" } as never;
  const refusal = async (s: MslabService) => {
    const e = await s.import(actor, Buffer.from("x")).catch((err: unknown) => err);
    expect(e).toBeInstanceOf(BadRequestException);
    return (e as BadRequestException).message;
  };

  it("names the reader's reason when it refuses the file", async () => {
    const s = service(async () => {
      throw new ToolInputError("the file is not a ZIP file");
    });
    expect(await refusal(s)).toBe("This file cannot be opened: the file is not a ZIP file");
  });

  it("trusts nothing the reader returns: an unexpected result is refused without details", async () => {
    const s = service((async (
      _tool: string,
      _input: unknown,
      use: (raw: unknown, scratch: unknown) => unknown,
    ) => use({ formatVersion: "1.0.0", project: { name: "" } }, {})) as never);
    expect(await refusal(s)).toBe("This file cannot be opened: it could not be read safely");
  });

  /**
   * The checks the API makes once more on what the reader wrote, which the reader's own checks normally catch
   * first: a reader that let something through is still refused or left out here.
   */
  const RUN = "11111111-1111-4111-8111-111111111111";
  const readerWrote = (
    over: Record<string, unknown>,
    files: Record<string, unknown>,
    db: unknown = {},
    projects: unknown = {},
  ) => {
    const scratch = {
      read: async (name: string) => {
        const f = files[name];
        if (f instanceof Sized) return f;
        return Buffer.from(typeof f === "string" ? f : JSON.stringify(f));
      },
    };
    const raw = {
      formatVersion: "1.8.0",
      migratedFrom: null,
      appVersion: "0.0.0",
      project: { id: "p", name: "P", description: "", areaName: null, modes: ["tram"] },
      plugins: [],
      drawings: [],
      runs: [],
      skipped: [],
      ...over,
    };
    return service(
      (async (_t: string, _i: unknown, use: (raw: unknown, scratch: unknown) => unknown) =>
        use(raw, scratch)) as never,
      db,
      projects,
    );
  };
  const run = {
    id: RUN,
    kind: "road",
    status: "done",
    input: {},
    progress: null,
    result: null,
    error: null,
    createdAt: "2026-12-01T10:00:00Z",
    startedAt: null,
    finishedAt: null,
  };
  const withRun = (
    meta: unknown,
    entries: { network?: unknown; lines?: unknown; part?: unknown; file?: unknown } = {},
  ) =>
    readerWrote(
      {
        runs: [
          {
            file: "run.json",
            network: "net.txt",
            lines: "lines.txt",
            replay: null,
            ...(entries.part ? { parts: [{ name: "movement-weekday", file: "part.gz" }] } : {}),
            ...(entries.file
              ? { files: [{ name: "od.omx", mediaType: "application/x-hdf5", file: "od.omx" }] }
              : {}),
          },
        ],
      },
      {
        "run.json": meta,
        "net.txt": entries.network ?? "{}",
        "lines.txt": entries.lines ?? "",
        "part.gz": entries.part,
        "od.omx": entries.file,
      },
    );
  const railway = { origin: [13.4, 52.5], mode: "tram", stations: [], tracks: [], switches: [] };

  it("checks each drawing against its editor's outline once more, and its size", async () => {
    const drawing = (doc: unknown) =>
      readerWrote({ drawings: [{ kind: "railway", file: "rail.json" }] }, { "rail.json": { doc } });
    expect(await refusal(drawing({ ...railway, tracks: "none" }))).toMatch(/^data\/railway\.json: /);
    expect(await refusal(drawing({ ...railway, note: "x".repeat(8 * 1024 * 1024) }))).toBe(
      "data/railway.json is larger than a drawing may be",
    );
  });

  it("checks each run once more, and its size against what a run may hold", async () => {
    const larger = `simulation run ${RUN} is larger than a run may be`;
    expect(await refusal(withRun({ ...run, status: "running" }))).toBe(
      "a simulation run in the file is not valid",
    );
    expect(await refusal(withRun({ ...run, input: { pad: "x".repeat(70_000) } }))).toBe(larger);
    expect(await refusal(withRun(run, { network: new Sized(67108864 + 1) }))).toBe(larger);
    expect(await refusal(withRun(run, { lines: new Sized(8388608 + 1) }))).toBe(larger);
    expect(await refusal(withRun(run, { part: new Sized(67108864 + 1) }))).toBe(larger);
    expect(await refusal(withRun(run, { file: new Sized(268435456 + 1) }))).toBe(
      `simulation run ${RUN} has a file larger than a run file may be`,
    );
  });

  it("checks the comments and the history of changed values once more", async () => {
    const message = "the comments or the history of changed values in the file are not valid";
    expect(
      await refusal(readerWrote({ comments: "c.json" }, { "c.json": { comments: [{ id: "x" }] } })),
    ).toBe(message);
    expect(await refusal(readerWrote({ history: "h.json" }, { "h.json": { entries: [{ id: "x" }] } }))).toBe(
      message,
    );
  });

  it("leaves out drawings of tools and results it does not have, and results that are not valid", async () => {
    const { db, inserted } = fakeDb();
    const logged: unknown[] = [];
    const projects = {
      logProject: async (
        _actor: unknown,
        _id: unknown,
        _action: unknown,
        _before: unknown,
        after: unknown,
      ) => {
        logged.push(after);
      },
      get: async () => ({ id: "new" }),
    };
    const result = (kind: string, over: Record<string, unknown> = {}) => ({
      kind,
      inputs: "k1",
      computedAt: "2026-12-01T10:00:00Z",
      doc: { ok: 1 },
      ...over,
    });
    const s = readerWrote(
      {
        drawings: [
          { kind: "railway", file: "rail.json" },
          { kind: "tunnels", file: "tunnels.json" },
        ],
        results: [
          { kind: "stop-spacing", file: "r1.json" },
          { kind: "teleporters", file: "r2.json" },
          { kind: "noise", file: "r3.json" },
          { kind: "walk-coverage", file: "r4.json" },
          { kind: "benefit-access", file: "r5.json" },
        ],
      },
      {
        "rail.json": { doc: railway },
        "tunnels.json": { doc: {} },
        "r1.json": result("stop-spacing"),
        "r2.json": result("teleporters"),
        // Each not valid: a kind other than its name says, inputs of the wrong shape, a date that is none.
        "r3.json": result("walk-coverage"),
        "r4.json": result("walk-coverage", { inputs: "not valid!" }),
        "r5.json": result("benefit-access", { computedAt: "yesterday" }),
      },
      db,
      projects,
    );
    const outcome = await s.import(actor, Buffer.from("x"));
    expect(outcome.skipped).toEqual([
      "tunnels: this MobSimLab does not have this tool",
      "teleporters: this MobSimLab does not keep this kind of result",
      "noise: the saved result is not valid",
      "walk-coverage: the saved result is not valid",
      "benefit-access: the saved result is not valid",
    ]);
    const kinds = (table: string) =>
      inserted.filter(([t]) => t === table).map(([, v]) => (v as { kind: string }).kind);
    expect(kinds("project.drawing")).toEqual(["railway"]);
    expect(kinds("project.result")).toEqual(["stop-spacing"]);
    expect(logged.at(-1)).toMatchObject({ drawings: ["railway"], results: 1, skipped: 5 });
  });

  it("lets other errors through as they are", async () => {
    const s = service(async () => {
      throw new Error("database down");
    });
    await expect(s.import(actor, Buffer.from("x"))).rejects.toThrow("database down");
  });
});

describe("withRunFiles", () => {
  it("lists only the saved files a demand run's file carries", () => {
    expect(withRunFiles("demand", { files: ["a.omx", "b.omx", 3], total: 2 }, ["b.omx"])).toEqual({
      files: ["b.omx"],
      total: 2,
    });
    expect(withRunFiles("demand", { files: "not a list" }, ["a.omx"])).toEqual({ files: [] });
  });

  it("leaves other results as they are", () => {
    const result = { files: ["a.omx"] };
    expect(withRunFiles("road", result, [])).toBe(result);
    expect(withRunFiles("demand", null, [])).toBeNull();
    expect(withRunFiles("demand", { total: 1 }, [])).toEqual({ total: 1 });
  });
});
