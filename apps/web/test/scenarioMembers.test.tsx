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
    expect(withObjectMembers(doc, { kind: "depots", list: "depots", key: "d1" }, ["default", "s2"])).toEqual({
      depots: [{ id: "d1", scenarios: ["default", "s2"] }],
    });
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
