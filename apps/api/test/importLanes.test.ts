import { describe, expect, it } from "vitest";
import { ImportLanes } from "../src/geodata/import-lanes";

/** A job that notes when it starts and ends, and ends when told to. */
function job(log: string[], name: string) {
  let end!: () => void;
  const done = new Promise<void>((r) => (end = r));
  return {
    run: async () => {
      log.push(`${name} starts`);
      await done;
      log.push(`${name} ends`);
    },
    end,
  };
}
const tick = () => new Promise((r) => setTimeout(r, 0));

describe("import lanes", () => {
  it("lets another project's import start while an Overpass download is stuck", async () => {
    const lanes = new ImportLanes();
    const log: string[] = [];
    const stuck = job(log, "A overpass");
    const upload = job(log, "B upload");
    lanes.add("a", "own", stuck.run);
    lanes.add("b", "shared", upload.run);
    await tick();
    expect(log).toEqual(["A overpass starts", "B upload starts"]);
    upload.end();
    stuck.end();
    await lanes.idle();
    expect(log.at(-1)).toBe("A overpass ends");
  });

  it("runs shared imports one after another, and a project's imports in the order asked", async () => {
    const lanes = new ImportLanes();
    const log: string[] = [];
    const first = job(log, "A file");
    const second = job(log, "B elevation");
    const third = job(log, "B overpass");
    lanes.add("a", "shared", first.run);
    lanes.add("b", "shared", second.run);
    lanes.add("b", "own", third.run);
    await tick();
    expect(log).toEqual(["A file starts"]);
    first.end();
    await tick();
    expect(log).toEqual(["A file starts", "A file ends", "B elevation starts"]);
    second.end();
    await tick();
    expect(log.at(-1)).toBe("B overpass starts");
    third.end();
    await lanes.idle();
  });

  it("goes on after an import that threw", async () => {
    const lanes = new ImportLanes();
    const log: string[] = [];
    lanes.add("a", "shared", async () => {
      throw new Error("failed");
    });
    const next = job(log, "B file");
    lanes.add("b", "shared", next.run);
    await tick();
    expect(log).toEqual(["B file starts"]);
    next.end();
    await lanes.idle();
  });
});
