import { BadRequestException } from "@nestjs/common";
import { describe, expect, it } from "vitest";
import { MslabService, withRunFiles } from "../src/mslab/mslab.service";
import { ToolInputError, type ToolRunner } from "../src/tool-runner/runner";

/** Opening a file when the sandboxed reader refuses it or returns something unexpected, without a database. */
describe("mslab service", () => {
  const service = (run: ToolRunner["run"]) =>
    new MslabService({} as never, {} as never, { run } as unknown as ToolRunner, {} as never, {} as never);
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
   * first: a reader that let something through is still refused here, before anything is saved.
   */
  const RUN = "11111111-1111-4111-8111-111111111111";
  const readerWrote = (over: Record<string, unknown>, files: Record<string, unknown>) => {
    const scratch = {
      read: async (name: string) =>
        Buffer.from(typeof files[name] === "string" ? (files[name] as string) : JSON.stringify(files[name])),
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
    return service((async (_t: string, _i: unknown, use: (raw: unknown, scratch: unknown) => unknown) =>
      use(raw, scratch)) as never);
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
  const withRun = (meta: unknown) =>
    readerWrote(
      { runs: [{ file: "run.json", network: "net.txt", lines: "lines.txt", replay: null }] },
      { "run.json": meta, "net.txt": "{}", "lines.txt": "" },
    );

  it("checks each drawing against its editor's outline once more", async () => {
    const s = readerWrote(
      { drawings: [{ kind: "railway", file: "rail.json" }] },
      {
        "rail.json": { doc: { tracks: "none" } },
      },
    );
    expect(await refusal(s)).toMatch(/^data\/railway\.json: /);
  });

  it("checks each run once more, and its size against what a run may hold", async () => {
    expect(await refusal(withRun({ ...run, status: "running" }))).toBe(
      "a simulation run in the file is not valid",
    );
    expect(await refusal(withRun({ ...run, input: { pad: "x".repeat(70_000) } }))).toBe(
      `simulation run ${RUN} is larger than a run may be`,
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
