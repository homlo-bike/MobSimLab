import { describe, expect, it } from "vitest";
import { scenarioView } from "../src/features/scenarios/model";
import { fromStageOn } from "../src/features/scenarios/stages";
import { stageOf } from "../src/server/railStages";
import { streetStageMerge, streetStageResult } from "../src/server/streetStages";

type Loose = Record<string, unknown>;

const ALL = ["s1", "s2", "s3"];
const LIST = { scenarios: [], list: ALL.map((id) => ({ id, name: id.toUpperCase() })), base: "s1" };

/** Three stages: an intercity bus to Palmyra in stages 1 and 2 (rail opens in stage 3), a city bus in all three. */
const lines = (): Loose => ({
  lines: [
    {
      id: "palmyra",
      name: "Homs - Palmyra",
      points: [{ name: "Homs" }, { name: "Palmyra" }],
      scenarios: ["s1", "s2"],
    },
    { id: "city", name: "City", points: [{ name: "A" }, { name: "B" }], scenarios: ALL },
  ],
});
const lineOf = (doc: Loose, id: string) => (doc.lines as Loose[]).find((l) => l.id === id);

describe("street lines in stages", () => {
  it("puts a line added in a stage in that stage and every later one", () => {
    const full = lines();
    const view = scenarioView("street-lines", full, "s2", "s1") as Loose;
    const next = {
      ...view,
      lines: [...(view.lines as Loose[]), { id: "beirut", name: "Damascus - Beirut" }],
    };
    const m = streetStageMerge(full, view, next, fromStageOn(LIST.list, "s2"), "s1");
    expect(lineOf(m.doc, "beirut")!.scenarios).toEqual(["s2", "s3"]);
    expect(m.versions).toEqual([]);
    expect(m.doc.lines).toHaveLength(3);
  });

  it("takes a line removed in a stage out of that stage and the later ones only", () => {
    const full = lines();
    const view = scenarioView("street-lines", full, "s2", "s1") as Loose;
    const next = { ...view, lines: (view.lines as Loose[]).filter((l) => l.id !== "city") };
    const m = streetStageMerge(full, view, next, fromStageOn(LIST.list, "s2"), "s1");
    expect(lineOf(m.doc, "city")!.scenarios).toEqual(["s1"]);
    // Removed in its first stage, a line goes.
    const v1 = scenarioView("street-lines", full, "s1", "s1") as Loose;
    const gone = streetStageMerge(full, v1, { lines: [] }, ALL, "s1");
    expect(gone.doc.lines).toEqual([]);
  });

  it("gives a line changed from a later stage on a new version, with its stops, and keeps the old one before", () => {
    const full = lines();
    const view = scenarioView("street-lines", full, "s2", "s1") as Loose;
    const next = {
      ...view,
      lines: (view.lines as Loose[]).map((l) =>
        l.id === "palmyra" ? { ...l, points: [{ name: "Homs" }, { name: "Tadmur" }] } : l,
      ),
    };
    const m = streetStageMerge(full, view, next, fromStageOn(LIST.list, "s2"), "s1");
    expect(lineOf(m.doc, "palmyra")).toMatchObject({
      points: [{ name: "Homs" }, { name: "Palmyra" }],
      scenarios: ["s1"],
    });
    expect(m.versions).toHaveLength(1);
    const v = m.versions[0]!;
    expect(v).toMatchObject({ list: "street-lines", from: "palmyra", scenarios: ["s2"] });
    expect(lineOf(m.doc, v.to)).toMatchObject({
      points: [{ name: "Homs" }, { name: "Tadmur" }],
      scenarios: ["s2"],
    });
    // Unchanged lines stay as they were.
    expect(lineOf(m.doc, "city")).toEqual(lineOf(full, "city"));
  });

  it("changes a line in place when it starts in the stage worked in", () => {
    const full = lines();
    const view = scenarioView("street-lines", full, "s1", "s1") as Loose;
    const next = {
      ...view,
      lines: (view.lines as Loose[]).map((l) => (l.id === "palmyra" ? { ...l, name: "Homs - Tadmur" } : l)),
    };
    const m = streetStageMerge(full, view, next, ALL, "s1");
    expect(m.versions).toEqual([]);
    expect(lineOf(m.doc, "palmyra")).toMatchObject({ name: "Homs - Tadmur", scenarios: ["s1", "s2"] });
  });

  it("puts the line added or changed in exactly the scenarios named, and gives its id after a new version", () => {
    const full = lines();
    // Stages 1 and 2 only: the intercity bus runs until the rail link opens in stage 3.
    const where = stageOf(LIST, { scenario: "s1", scenarios: ["s1", "s2"] });
    const view = scenarioView("street-lines", full, "s1", "s1") as Loose;
    const next = { ...view, lines: [...(view.lines as Loose[]), { id: "daraa", name: "Damascus - Daraa" }] };
    const r = streetStageResult(full, view, { doc: next, lineId: "daraa" }, where, ["s1", "s2"]);
    expect(r.lineScenarios).toEqual(["s1", "s2"]);
    expect(lineOf(r.doc, "daraa")!.scenarios).toEqual(["s1", "s2"]);

    const w2 = stageOf(LIST, { scenario: "s2" });
    const v2 = scenarioView("street-lines", full, "s2", "s1") as Loose;
    const n2 = {
      ...v2,
      lines: (v2.lines as Loose[]).map((l) => (l.id === "city" ? { ...l, name: "City 2" } : l)),
    };
    const r2 = streetStageResult(full, v2, { doc: n2, lineId: "city" }, w2, undefined);
    expect(r2.lineId).not.toBe("city");
    expect(r2.lineScenarios).toEqual(["s2", "s3"]);
    expect(r2.versions).toEqual([expect.objectContaining({ from: "city", to: r2.lineId })]);

    // Without a stage, scenarios sets the line's list.
    const r3 = streetStageResult(
      full,
      full,
      { doc: full, lineId: "city" },
      stageOf(LIST, { scenarios: ["s3"] }),
      ["s3"],
    );
    expect(lineOf(r3.doc, "city")!.scenarios).toEqual(["s3"]);
  });

  it("refuses scenarios before the stage worked in", () => {
    expect(() => stageOf(LIST, { scenario: "s2", scenarios: ["s1"] })).toThrow(/come before it/);
  });
});
