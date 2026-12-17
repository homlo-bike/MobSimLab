import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { DrawingKind } from "../src/projects/drawings";
import {
  copyMembersIn,
  mergeView,
  scenarioView,
  withObjectMembers,
  withoutScenarioIn,
} from "../src/features/scenarios/model";
import { ScenariosContext, useScenarios } from "../src/features/scenarios/useScenarios";
import { ScenariosSection } from "../src/features/scenarios/ScenariosSection";
import { ScenarioField } from "../src/features/scenarios/ScenarioField";
import type { Drawings } from "../src/workspace/useDrawings";

afterEach(() => {
  cleanup();
  localStorage.clear();
});

/** A railway: track 1 in both scenarios, track 2 (stage 2) ends at switch 10 on track 1, station 5 in both. */
const railway = () => ({
  origin: [0, 0],
  mode: "tram",
  stations: [{ id: 5, name: "Centre" }],
  tracks: [
    { id: 1, start: { type: "free", x: 0, y: 0 }, end: { type: "station", station: 5, end: 0, tracks: [] } },
    { id: 2, scenarios: ["s2"], start: { type: "switch", switch: 10, leg: 1 }, end: null },
  ],
  switches: [{ id: 10, track: 1, scenarios: ["default", "s2"] }],
  signals: [{ id: 20, at: { type: "track", track: 2, line: 0, s: 5 }, scenarios: ["default", "s2"] }],
  lines: [{ id: "L1", stations: [5] }],
  last_id: 20,
});

describe("scenario views of a drawing", () => {
  it("shows the objects of a scenario, and what hangs on objects it does not show is left out", () => {
    const full = railway();
    const base = scenarioView("railway", full, "default", "default") as ReturnType<typeof railway>;
    expect(base.tracks.map((t) => t.id)).toEqual([1]);
    expect(base.switches.map((w) => w.id)).toEqual([10]);
    // The signal stands on track 2, which the default scenario does not show.
    expect(base.signals).toEqual([]);
    expect(base.last_id).toBe(20);
    // Station 5 and track 1 have no list: they belong to the base scenario only.
    const s2 = scenarioView("railway", full, "s2", "default") as ReturnType<typeof railway>;
    // Track 2 hangs on switch 10, whose track 1 is not in s2: nothing is left.
    expect(s2.tracks).toEqual([]);
    // Once track 1 is in s2 as well, both show.
    expect(
      scenarioView("railway", copyMembersIn("railway", full, "default", "s2", "default"), "s2", "default"),
    ).toMatchObject({ tracks: [{ id: 1 }, { id: 2 }] });
  });

  it("gives back the same document when the scenario shows everything", () => {
    const doc = { lines: [{ id: "a", name: "A" }] };
    expect(scenarioView("street-lines", doc, "default", "default")).toBe(doc);
  });

  it("merges a tool's change back: hidden objects stay, removed ones leave this scenario only, new ones join it", () => {
    const kind: DrawingKind = "street-lines";
    const full = {
      lines: [
        { id: "a", name: "A" },
        { id: "b", name: "B", scenarios: ["s2"] },
        { id: "c", name: "C", scenarios: ["default", "s2"] },
      ],
    };
    const view = scenarioView(kind, full, "default", "default") as typeof full;
    expect(view.lines.map((l) => l.id)).toEqual(["a", "c"]);
    // The tool renames A, deletes C and adds D; it drops the scenario lists it was given.
    const sent = {
      lines: [
        { id: "a", name: "A1" },
        { id: "d", name: "D" },
      ],
    };
    const merged = mergeView(kind, full, sent, "default", "default") as typeof full;
    expect(merged.lines).toEqual([
      { id: "a", name: "A1" },
      { id: "b", name: "B", scenarios: ["s2"] },
      { id: "c", name: "C", scenarios: ["s2"] },
      { id: "d", name: "D", scenarios: ["default"] },
    ]);
  });

  it("sends a railway back as saved when the tool changed nothing, and remembers the id of one deleted", () => {
    const station = (id: number) => ({ id, name: `S${id}`, lonlat: [0, 0], platforms: [] });
    const full = {
      origin: [0, 0],
      mode: "tram",
      stations: [station(1), station(133)],
      tracks: [],
      switches: [],
    };
    // Opening Rail route sent the drawing back unchanged and saved it with "last_id": 133 added (Webtop retest
    // 14 Dec, railway v1 to v2).
    expect(mergeView("railway", full, structuredClone(full), "default", "default")).toEqual(full);
    // The newest object deleted: its id is remembered, so it is not given again.
    const sent = { ...structuredClone(full), stations: [station(1)] };
    expect(mergeView("railway", full, sent, "default", "default")).toMatchObject({ last_id: 133 });
  });

  it("deletes a scenario with the objects that belonged to it alone", () => {
    const full = {
      lines: [
        { id: "a", name: "A" },
        { id: "b", name: "B", scenarios: ["s2"] },
        { id: "c", name: "C", scenarios: ["default", "s2"] },
      ],
    };
    expect(withoutScenarioIn("street-lines", full, "s2", "default", ["default"], "default")).toEqual({
      lines: [
        { id: "a", name: "A" },
        { id: "c", name: "C", scenarios: ["default"] },
      ],
    });
    // Deleting the base scenario: its objects without a list go, the others are named.
    expect(withoutScenarioIn("street-lines", full, "default", "default", ["s2"], "s2")).toEqual({
      lines: [
        { id: "b", name: "B", scenarios: ["s2"] },
        { id: "c", name: "C", scenarios: ["s2"] },
      ],
    });
  });

  it("puts one object in the scenarios ticked", () => {
    const doc = { depots: [{ id: "d1" }] };
    expect(
      withObjectMembers(doc, { kind: "depots", list: "depots", key: "d1" }, ["default", "s2"], "default"),
    ).toEqual({
      depots: [{ id: "d1", scenarios: ["default", "s2"] }],
    });
  });

  /**
   * A station drawn in stage 2 with its tracks: track 31 from switch 40 on the main line (track 30, every stage) to
   * the station, track 32 from the station to a buffer, a crossover (track 33) from switch 41 on track 31 to switch
   * 42 on track 32, and a signal at the station and one on track 32.
   */
  const airport = () => ({
    origin: [0, 0],
    mode: "rail",
    stations: [{ id: 1, name: "Airport", scenarios: ["s2"] }],
    tracks: [
      {
        id: 30,
        start: { type: "free", x: 0, y: 0 },
        end: { type: "free", x: 9, y: 0 },
        scenarios: ["s1", "s2", "s3", "s4"],
      },
      {
        id: 31,
        start: { type: "switch", switch: 40, leg: 1 },
        end: { type: "station", station: 1, end: 0, tracks: [] },
        scenarios: ["s2"],
      },
      { id: 32, start: { type: "station", station: 1, end: 1, tracks: [] }, end: null, scenarios: ["s2"] },
      {
        id: 33,
        start: { type: "switch", switch: 41, leg: 1 },
        end: { type: "switch", switch: 42, leg: 1 },
        scenarios: ["s2"],
      },
    ],
    switches: [
      { id: 40, track: 30, scenarios: ["s1", "s2", "s3", "s4"] },
      { id: 41, track: 31, scenarios: ["s2"] },
      { id: 42, track: 32, scenarios: ["s2"] },
    ],
    signals: [
      { id: 50, at: { type: "station", station: 1 }, scenarios: ["s2"] },
      { id: 51, at: { type: "track", track: 32, line: 0, s: 5 }, scenarios: ["s2"] },
    ],
  });
  const ids = (doc: unknown, list: "tracks" | "switches" | "signals") =>
    ((doc as Record<string, { id: number }[]>)[list] ?? []).map((x) => x.id);

  it("takes a station's tracks along when it is moved to other stages, so they show there", () => {
    const station = { kind: "railway" as const, list: "stations", key: "1" };
    // Before the fix, its tracks stayed in stage 2 only and were seen in no stage (Homlo, 17 Dec).
    const moved = withObjectMembers(airport(), station, ["s3", "s4"], "s1");
    for (const s of ["s3", "s4"]) {
      const view = scenarioView("railway", moved, s, "s1");
      expect(ids(view, "tracks")).toEqual([30, 31, 32, 33]);
      expect(ids(view, "switches")).toEqual([40, 41, 42]);
      expect(ids(view, "signals")).toEqual([50, 51]);
    }
    // Nothing is taken off: back in stage 2, the station shows there with all of it again.
    const back = withObjectMembers(moved, station, ["s2", "s3", "s4"], "s1");
    expect(ids(scenarioView("railway", back, "s2", "s1"), "tracks")).toEqual([30, 31, 32, 33]);
    // The main line and its switch already were in every stage, and are left as they were.
    const m = moved as ReturnType<typeof airport>;
    expect(m.tracks[0]).toEqual(airport().tracks[0]);
    expect(m.switches[0]).toEqual(airport().switches[0]);
    expect(m.tracks[1]!.scenarios).toEqual(["s2", "s3", "s4"]);
  });

  it("brings back tracks left out of every stage once their station is ticked into a stage again", () => {
    // The airport as Homlo's project has it now: the station in stages 3 and 4, its tracks in stage 2 alone.
    const stranded = { ...airport(), stations: [{ id: 1, name: "Airport", scenarios: ["s3", "s4"] }] };
    for (const s of ["s1", "s2", "s3", "s4"])
      expect(ids(scenarioView("railway", stranded, s, "s1"), "tracks")).toEqual([30]);
    const station = { kind: "railway" as const, list: "stations", key: "1" };
    const off = withObjectMembers(stranded, station, ["s4"], "s1");
    const on = withObjectMembers(off, station, ["s3", "s4"], "s1");
    expect(ids(scenarioView("railway", on, "s3", "s1"), "tracks")).toEqual([30, 31, 32, 33]);
  });

  it("takes what a track hangs on along when the track is ticked into a stage, so it shows there", () => {
    // The airport built in stages 2 and 3, then its crossover alone ticked into stage 4 (Homlo, 17 Dec: tracks
    // ticked into stages 2 to 4 were not all seen on stage 4).
    const built = withObjectMembers(
      airport(),
      { kind: "railway", list: "stations", key: "1" },
      ["s2", "s3"],
      "s1",
    );
    expect(ids(scenarioView("railway", built, "s4", "s1"), "tracks")).toEqual([30]);
    const crossover = { kind: "railway" as const, list: "tracks", key: "33" };
    const ticked = withObjectMembers(built, crossover, ["s2", "s3", "s4"], "s1");
    const view = scenarioView("railway", ticked, "s4", "s1");
    // Its switches, the tracks they sit on, and the station those tracks end at come along.
    expect(ids(view, "tracks")).toEqual([30, 31, 32, 33]);
    expect(ids(view, "switches")).toEqual([40, 41, 42]);
    expect((view as ReturnType<typeof airport>).stations.map((x) => x.id)).toEqual([1]);
    // What hangs on those (the signals) is not taken along: only the crossover was ticked.
    expect(ids(view, "signals")).toEqual([]);
    // Nothing that already was in stage 4 changes.
    const t = ticked as ReturnType<typeof airport>;
    expect(t.tracks[0]).toEqual(airport().tracks[0]);
    expect(t.switches[0]).toEqual(airport().switches[0]);
  });

  it("follows a switch already in the stage on to its track that is not", () => {
    const doc = {
      ...airport(),
      stations: [{ id: 1, name: "Airport", scenarios: ["s2", "s3", "s4"] }],
      switches: [
        { id: 40, track: 30, scenarios: ["s1", "s2", "s3", "s4"] },
        { id: 41, track: 31, scenarios: ["s2", "s4"] },
        { id: 42, track: 32, scenarios: ["s2", "s4"] },
      ],
    };
    const ticked = withObjectMembers(doc, { kind: "railway", list: "tracks", key: "33" }, ["s2", "s4"], "s1");
    expect(ids(scenarioView("railway", ticked, "s4", "s1"), "tracks")).toEqual([30, 31, 32, 33]);
  });

  it("keeps tracks no stage shows when a stage is deleted, so they can be brought back", () => {
    const stranded = { ...airport(), stations: [{ id: 1, name: "Airport", scenarios: ["s3", "s4"] }] };
    const after = withoutScenarioIn("railway", stranded, "s1", "s1", ["s2", "s3", "s4"], "s2");
    expect(ids(after, "tracks")).toEqual([30, 31, 32, 33]);
    // A switch and a track of other stages too that hang on a track of the deleted stage alone still go.
    const own = {
      ...airport(),
      tracks: [
        ...airport().tracks,
        { id: 34, start: { type: "switch", switch: 43, leg: 1 }, end: null, scenarios: ["s1", "s3"] },
        { id: 35, start: { type: "free", x: 0, y: 0 }, end: null, scenarios: ["s1"] },
      ],
      switches: [...airport().switches, { id: 43, track: 35, scenarios: ["s1", "s3"] }],
    };
    const gone = withoutScenarioIn("railway", own, "s1", "s1", ["s2", "s3", "s4"], "s2");
    expect(ids(gone, "tracks")).toEqual([30, 31, 32, 33]);
    expect(ids(gone, "switches")).not.toContain(43);
  });
});

/** Drawings kept in memory, as the workspace's hook keeps them. */
function memoryDrawings(docs: Partial<Record<DrawingKind, unknown>>) {
  const store = { ...docs };
  const drawings = {
    doc: (k: DrawingKind) => store[k] ?? null,
    set: (k: DrawingKind, d: unknown) => {
      store[k] = d;
    },
    generation: () => 0,
  } as unknown as Drawings;
  return { store, drawings };
}

describe("the workspace's scenarios", () => {
  it("creates, renames, archives and deletes scenarios, keeping one, and shows the chosen one", () => {
    const { store, drawings } = memoryDrawings({ "street-lines": { lines: [{ id: "a", name: "A" }] } });
    const { result, rerender } = renderHook(() => useScenarios(drawings, "p1", true, "Default"));
    expect(result.current.scenarios.list).toEqual([{ id: "default", name: "Default" }]);
    act(() => {
      result.current.scenarios.create("Stage 2", "default");
    });
    rerender();
    expect(result.current.scenarios.list.map((s) => s.name)).toEqual(["Default", "Stage 2"]);
    expect(store["street-lines"]).toEqual({ lines: [{ id: "a", name: "A", scenarios: ["default", "s2"] }] });

    act(() => result.current.scenarios.choose("s2"));
    rerender();
    expect(result.current.scenarios.shown).toBe("s2");
    // A line drawn now goes into Stage 2 only.
    act(() =>
      result.current.drawings.set("street-lines", {
        lines: [
          ...(result.current.drawings.doc<{ lines: object[] }>("street-lines")?.lines ?? []),
          { id: "b" },
        ],
      }),
    );
    rerender();
    expect(store["street-lines"]).toMatchObject({ lines: [{ id: "a" }, { id: "b", scenarios: ["s2"] }] });
    act(() => result.current.scenarios.choose("default"));
    rerender();
    expect(
      result.current.drawings.doc<{ lines: { id: string }[] }>("street-lines")?.lines.map((l) => l.id),
    ).toEqual(["a"]);

    act(() => result.current.scenarios.rename("s2", "Extension"));
    rerender();
    act(() => result.current.scenarios.archive("default", true));
    rerender();
    expect(result.current.scenarios.shown).toBe("s2");
    act(() => result.current.scenarios.remove("s2"));
    rerender();
    // The last scenario stays, and is open to show again.
    expect(result.current.scenarios.list).toEqual([{ id: "default", name: "Default" }]);
    act(() => result.current.scenarios.remove("default"));
    rerender();
    expect(result.current.scenarios.list).toHaveLength(1);
    expect(store["street-lines"]).toEqual({ lines: [{ id: "a", name: "A", scenarios: ["default"] }] });
  });

  it("lists the scenarios in Project preferences and an object's scenarios in its settings", () => {
    const { drawings } = memoryDrawings({
      depots: { depots: [{ id: "d1", name: "North" }] },
      scenarios: {
        scenarios: [],
        list: [
          { id: "default", name: "Today" },
          { id: "s2", name: "2030" },
        ],
      },
    });
    function Page() {
      const { scenarios } = useScenarios(drawings, "p2", true, "Default");
      return (
        <ScenariosContext.Provider value={scenarios}>
          <ScenariosSection />
          <ScenarioField object={{ kind: "depots", list: "depots", key: "d1" }} />
        </ScenariosContext.Provider>
      );
    }
    render(<Page />);
    expect(screen.getByLabelText("Name of 2030")).toBeTruthy();
    const today = screen.getByRole("checkbox", { name: "Today" }) as HTMLInputElement;
    // The only scenario of the depot cannot be cleared.
    expect(today.checked).toBe(true);
    expect(today.disabled).toBe(true);
    fireEvent.click(screen.getByRole("checkbox", { name: "2030" }));
    expect(drawings.doc("depots")).toEqual({
      depots: [{ id: "d1", name: "North", scenarios: ["default", "s2"] }],
    });
    fireEvent.click(screen.getAllByRole("button", { name: "Delete" })[1]!);
    expect(screen.getByRole("alert").textContent).toContain("Delete 2030?");
  });
});
