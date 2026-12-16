import { describe, expect, it } from "vitest";
import { scenarioView } from "../src/features/scenarios/model";
import { fromStageOn, stageMerge } from "../src/features/scenarios/stages";
import { stageOf, stageResult } from "../src/server/railStages";
import { scenarioEdit } from "../src/server/scenarioEdit";
import type { Network } from "../src/features/railways/types";

type Loose = Record<string, unknown>;

const ALL = ["s1", "s2", "s3"];
const LIST = { scenarios: [], list: ALL.map((id) => ({ id, name: id.toUpperCase() })), base: "s1" };

/**
 * Three stages. Station 1 and track 2 (from station 1) with switch 3 on it and track 4 leaving switch 3 are in
 * every stage; a signal 5 on track 2; line L1 stops at station 1; station 6 is in stage 3 only, with track 7 from
 * station 1 to it; yard 8 holds track 4.
 */
const railway = (): Loose => ({
  origin: [36.3, 33.5],
  mode: "regional_rail",
  stations: [
    { id: 1, name: "Hijaz", scenarios: ALL },
    { id: 6, name: "Qadam", scenarios: ["s3"] },
  ],
  tracks: [
    {
      id: 2,
      start: { type: "station", station: 1, end: 0, tracks: [0] },
      end: { type: "free", x: 0, y: 500 },
      scenarios: ALL,
    },
    { id: 4, start: { type: "switch", switch: 3, leg: 1 }, end: null, use: "storage", scenarios: ALL },
    {
      id: 7,
      start: { type: "station", station: 1, end: 1, tracks: [1] },
      end: { type: "station", station: 6, end: 0, tracks: [0] },
      scenarios: ["s3"],
    },
  ],
  switches: [{ id: 3, track: 2, s: 100, scenarios: ALL }],
  signals: [{ id: 5, at: { type: "track", track: 2, line: 0, s: 50 }, scenarios: ALL }],
  yards: [{ id: 8, name: "Depot", tracks: [4], scenarios: ALL }],
  lines: [{ id: "L1", name: "Line 1", stations: [1, 6], reverse_at: [], scenarios: ALL }],
  accepted: [{ kind: "curve", track: 2, x: 0, y: 1, reason: "old line" }],
  last_id: 8,
});

const byId = (doc: Loose, list: string) =>
  new Map((doc[list] as Loose[]).map((x) => [x.id as number | string, x]));

describe("project stages", () => {
  it("lists a stage and the ones after it", () => {
    expect(fromStageOn(LIST.list, "s2")).toEqual(["s2", "s3"]);
    expect(fromStageOn(LIST.list, "nope")).toEqual([]);
  });

  it("puts what is built in a stage in every later stage too", () => {
    const full = railway();
    const view = scenarioView("railway", full, "s2", "s1") as Loose;
    const next = {
      ...view,
      stations: [...(view.stations as Loose[]), { id: 9, name: "Rabweh" }],
      last_id: 9,
    };
    const m = stageMerge(full, view, next, ["s2", "s3"], "s1");
    expect(byId(m.doc, "stations").get(9)).toMatchObject({ scenarios: ["s2", "s3"] });
    expect(m.versions).toEqual([]);
    expect(m.made.get(9)).toBe(9);
    // Nothing else moved: stage 3's station and track are still there.
    expect(byId(m.doc, "stations").get(6)).toEqual({ id: 6, name: "Qadam", scenarios: ["s3"] });
    expect(m.doc.last_id).toBeUndefined();
  });

  it("keeps the old form in earlier stages and gives a changed object a new version, with what hangs on it", () => {
    const full = railway();
    const view = scenarioView("railway", full, "s2", "s1") as Loose;
    const next = structuredClone(view);
    (next.stations as Loose[])[0]!.island_platforms = 2;
    const m = stageMerge(full, view, next, ["s2", "s3"], "s1");
    const stations = byId(m.doc, "stations");
    expect(stations.get(1)).toMatchObject({ name: "Hijaz", scenarios: ["s1"] });
    expect(stations.get(1)).not.toHaveProperty("island_platforms");
    const v = m.versions.find((x) => x.list === "stations")!;
    expect(v).toMatchObject({ from: 1, scenarios: ["s2", "s3"] });
    expect(stations.get(v.to)).toMatchObject({ name: "Hijaz", island_platforms: 2, scenarios: ["s2", "s3"] });
    // Track 2 starts at the station: stage 1 keeps it, the later stages start at the new version.
    const tracks = byId(m.doc, "tracks");
    expect(tracks.get(2)).toMatchObject({ scenarios: ["s1"], start: { station: 1 } });
    const t2 = m.versions.find((x) => x.from === 2)!.to as number;
    expect(tracks.get(t2)).toMatchObject({ scenarios: ["s2", "s3"], start: { station: v.to } });
    // The switch on track 2, the track leaving it, the signal and the yard follow.
    const w = m.versions.find((x) => x.from === 3)!.to as number;
    expect(byId(m.doc, "switches").get(w)).toMatchObject({ track: t2, scenarios: ["s2", "s3"] });
    const t4 = m.versions.find((x) => x.from === 4)!.to as number;
    expect(tracks.get(t4)).toMatchObject({ start: { switch: w } });
    const sig = m.versions.find((x) => x.from === 5)!.to as number;
    expect(byId(m.doc, "signals").get(sig)).toMatchObject({ at: { track: t2 } });
    const yard = m.versions.find((x) => x.from === 8)!.to as number;
    expect(byId(m.doc, "yards").get(yard)).toMatchObject({ tracks: [t4] });
    expect(byId(m.doc, "yards").get(8)).toMatchObject({ tracks: [4], scenarios: ["s1"] });
    // Track 7 is in stage 3 only: it now starts at the new version, without a copy.
    expect(tracks.get(7)).toMatchObject({ start: { station: v.to }, scenarios: ["s3"] });
    // The line gets a version of its own for the later stages.
    const line = m.versions.find((x) => x.list === "lines")!;
    expect(line).toMatchObject({ from: "L1", to: "L1-v2" });
    expect(byId(m.doc, "lines").get("L1-v2")).toMatchObject({ stations: [v.to, 6], scenarios: ["s2", "s3"] });
    expect(byId(m.doc, "lines").get("L1")).toMatchObject({ stations: [1, 6], scenarios: ["s1"] });
    // The accepted finding holds on the new track too.
    expect((m.doc.accepted as Loose[]).map((a) => a.track)).toEqual([2, t2]);
    // Each stage shows one Hijaz, and its tracks hang together.
    for (const s of ALL) {
      const shown = scenarioView("railway", m.doc, s, "s1") as Network;
      expect(shown.stations.filter((x) => x.name === "Hijaz")).toHaveLength(1);
      expect(shown.tracks.map((t) => t.id)).toHaveLength(s === "s3" ? 3 : 2);
      expect(shown.switches).toHaveLength(1);
    }
    // New ids are never given again.
    expect(m.doc.last_id).toBeUndefined();
    expect(Math.min(...m.versions.filter((x) => x.list !== "lines").map((x) => x.to as number))).toBe(9);
  });

  it("changes in place an object that belongs to no earlier stage", () => {
    const full = railway();
    const view = scenarioView("railway", full, "s3", "s1") as Loose;
    const next = structuredClone(view);
    (next.stations as Loose[]).find((x) => x.id === 6)!.name = "Qadam (rebuilt)";
    const m = stageMerge(full, view, next, ["s3"], "s1");
    expect(m.versions).toEqual([]);
    expect(byId(m.doc, "stations").get(6)).toEqual({ id: 6, name: "Qadam (rebuilt)", scenarios: ["s3"] });
  });

  it("takes a removed object out of the stage and the later ones only", () => {
    const full = railway();
    const view = scenarioView("railway", full, "s2", "s1") as Loose;
    const next = { ...view, signals: [] };
    const m = stageMerge(full, view, next, ["s2", "s3"], "s1");
    expect(byId(m.doc, "signals").get(5)).toMatchObject({ scenarios: ["s1"] });
    const gone = stageMerge(full, view, next, ["s1", "s2", "s3"], "s1");
    expect(gone.doc.signals).toEqual([]);
  });

  it("gives a new line an id no other scenario's line has", () => {
    const full = { ...railway(), lines: [{ id: "line1", name: "Later", stations: [6], scenarios: ["s3"] }] };
    const view = scenarioView("railway", full, "s2", "s1") as Loose;
    const next = { ...view, lines: [{ id: "line1", name: "New", stations: [1] }] };
    const m = stageMerge(full, view, next, ["s2", "s3"], "s1");
    expect(m.made.get("line1")).toBe("line1-v2");
    expect(byId(m.doc, "lines").get("line1")).toMatchObject({ name: "Later" });
    expect(byId(m.doc, "lines").get("line1-v2")).toMatchObject({ name: "New", scenarios: ["s2", "s3"] });
  });
});

describe("railway tools in scenarios", () => {
  it("refuses scenarios the project does not have, or before the stage worked in", () => {
    expect(stageOf(LIST, { scenario: "s2" })).toEqual({ base: "s1", stage: "s2", later: ["s2", "s3"] });
    expect(() => stageOf(LIST, { scenario: "s9" })).toThrow(
      /no scenario "s9".*s1 \(S1\), s2 \(S2\), s3 \(S3\)/,
    );
    expect(() => stageOf(LIST, { scenario: "s2", scenarios: ["s1"] })).toThrow(/s1 come before it/);
    expect(stageOf(null, {})).toEqual({ base: "default", stage: null, later: [] });
  });

  it("puts what a change made, or the object changed, in the scenarios named", () => {
    const full = railway() as unknown as Network;
    const doc = structuredClone(full);
    doc.switches.push({ id: 9, track: 2, s: 300 } as never);
    const added = stageResult(full, full, { doc, made: 9 }, stageOf(LIST, {}), ["s2"], false);
    expect(added.doc.switches.find((w) => w.id === 9)).toMatchObject({ scenarios: ["s2"] });
    const changed = stageResult(full, full, { doc: full, made: 6 }, stageOf(LIST, {}), ["s2", "s3"], true);
    expect(changed.doc.stations.find((s) => s.id === 6)).toMatchObject({ scenarios: ["s2", "s3"] });
    // In a stage, the new version takes the scenarios named and the made id follows it.
    const where = stageOf(LIST, { scenario: "s2", scenarios: ["s2"] });
    const view = scenarioView("railway", full, "s2", "s1") as Network;
    const next = structuredClone(view);
    next.stations[0]!.name = "Hijaz (new)";
    const r = stageResult(full, view, { doc: next, made: 1 }, where, ["s2"], true);
    expect(r.made).not.toBe(1);
    expect(r.doc.stations.find((s) => s.id === r.made)).toMatchObject({
      name: "Hijaz (new)",
      scenarios: ["s2"],
    });
    expect(r.versions?.[0]).toMatchObject({ from: 1, to: r.made });
  });
});

describe("project scenarios for an agent", () => {
  it("lists the default scenario of a project that made none", () => {
    expect(scenarioEdit({}, { action: "list" })).toEqual({
      scenarios: [{ id: "default", name: "Default" }],
      base: "default",
      save: {},
    });
  });

  it("creates a scenario with another one's objects, and renames one", () => {
    const docs = { railway: { stations: [{ id: 1 }], tracks: [], switches: [] } };
    const made = scenarioEdit(docs, { action: "create", name: " Stage 2 ", copy_from: "default" });
    expect(made.made).toBe("s2");
    expect(made.scenarios).toEqual([
      { id: "default", name: "Default" },
      { id: "s2", name: "Stage 2" },
    ]);
    expect(made.save.railway).toMatchObject({ stations: [{ id: 1, scenarios: ["default", "s2"] }] });
    expect(made.save.scenarios).toEqual({ scenarios: [], list: made.scenarios, base: "default" });
    const empty = scenarioEdit(docs, { action: "create", name: "Stage 3" });
    expect(Object.keys(empty.save)).toEqual(["scenarios"]);
    const renamed = scenarioEdit(
      { scenarios: made.save.scenarios },
      {
        action: "rename",
        scenario: "default",
        name: "Stage 1",
      },
    );
    expect(renamed.scenarios[0]).toEqual({ id: "default", name: "Stage 1" });
    expect(() => scenarioEdit(docs, { action: "rename", scenario: "x", name: "A" })).toThrow(
      /no scenario "x"/,
    );
    expect(() => scenarioEdit(docs, { action: "create", name: "A", copy_from: "x" })).toThrow(
      /no scenario "x"/,
    );
  });
});
