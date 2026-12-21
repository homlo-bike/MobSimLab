import { describe, expect, it } from "vitest";
import { MAX_COUNTS } from "../src/features/demand/Calibration";
import { importFile } from "../src/server/importFiles";

const csv = (n: number, from = 0) =>
  ["kind,id,value", ...Array.from({ length: n }, (_, i) => `stop,S${from + i},${100 + i}`)].join("\n");
const file = (n: number, from = 0) => ({ name: "counts.csv", bytes: new TextEncoder().encode(csv(n, from)) });
const existing = (n: number) => ({
  source: "auto",
  observed: { counts: Array.from({ length: n }, (_, i) => ({ kind: "stop", id: `E${i}`, value: 1 })) },
});
const noRail = () => Promise.reject(new Error("not used"));

/** An agent's observed counts import says how many it kept (code review 21 Dec, D7). */
describe("agent observed counts import", () => {
  it("is refused when the project already has as many counts as it can keep", async () => {
    await expect(
      importFile({ demand: existing(MAX_COUNTS) }, { kind: "observed_counts", file: file(500) }, noRail),
    ).rejects.toThrow(`the project already has ${MAX_COUNTS} observed counts`);
  });

  it("keeps the counts there is room for and says how many", async () => {
    const r = await importFile(
      { demand: existing(MAX_COUNTS - 200) },
      { kind: "observed_counts", file: file(500) },
      noRail,
    );
    expect(r.read).toEqual({ counts: 200, not_kept: 300 });
    expect((r.doc as { observed: { counts: unknown[] } }).observed.counts).toHaveLength(MAX_COUNTS);
    expect(r.notes[0]).toContain("200");
    expect(r.notes.join(" ")).toContain(String(MAX_COUNTS));
  });

  it("keeps every count when there is room", async () => {
    const r = await importFile({ demand: existing(10) }, { kind: "observed_counts", file: file(5) }, noRail);
    expect(r.read).toEqual({ counts: 5 });
    expect((r.doc as { observed: { counts: unknown[] } }).observed.counts).toHaveLength(15);
  });
});
