import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import type { Map as MapLibreMap } from "maplibre-gl";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ToolPalette } from "../src/features/street-lines/ToolPalette";
import { Section } from "../src/features/street-lines/panelParts";
import type { SavedStreetLine } from "../src/features/street-lines/saved";
import { useCreateTools } from "../src/workspace/useCreateTools";

afterEach(cleanup);

// A map with no tool area: the groups render in place.
const map = {} as MapLibreMap;

const names = () =>
  screen.getAllByRole("toolbar").map((g) => ({
    group: g.getAttribute("aria-label"),
    buttons: Array.from(g.querySelectorAll("button")).map((b) => b.getAttribute("aria-label")),
  }));

describe("Street route tools on the map", () => {
  it("shows Select, New line, Suggest lines and Bus depot with no line open, Select pressed", () => {
    const onNew = vi.fn();
    const onSuggest = vi.fn();
    const onDepots = vi.fn();
    render(
      <ToolPalette
        map={map}
        mode="lines"
        onSelect={vi.fn()}
        onNew={onNew}
        onSuggest={onSuggest}
        onDepots={onDepots}
      />,
    );
    expect(names()).toEqual([
      { group: "Street line tools", buttons: ["Select and move", "New line", "Suggest lines", "Bus depot"] },
    ]);
    expect(screen.getByRole("button", { name: "Select and move" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "New line" }));
    fireEvent.click(screen.getByRole("button", { name: "Suggest lines" }));
    fireEvent.click(screen.getByRole("button", { name: "Bus depot" }));
    expect([onNew.mock.calls.length, onSuggest.mock.calls.length, onDepots.mock.calls.length]).toEqual([
      1, 1, 1,
    ]);
  });

  it("adds Add stop and Add point while a line is open, and hides them once it closes", () => {
    const onTool = vi.fn();
    const props = { map, onSelect: vi.fn(), onNew: vi.fn(), onDepots: vi.fn() };
    const { rerender } = render(<ToolPalette {...props} mode="new" tool="stop" onTool={onTool} />);
    expect(names()).toEqual([
      { group: "Street line tools", buttons: ["Select and move", "New line", "Bus depot"] },
      { group: "Line drawing tools", buttons: ["Add stop", "Add point"] },
    ]);
    expect(screen.getByRole("button", { name: "New line" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: "Add stop" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Add point" }));
    fireEvent.click(screen.getByRole("button", { name: "Bus depot" }));
    expect(onTool.mock.calls).toEqual([["add"], ["depot"]]);
    rerender(<ToolPalette {...props} mode="lines" />);
    expect(screen.queryByRole("toolbar", { name: "Line drawing tools" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Add stop" })).toBeNull();
  });
});

const line = (name: string, id: string): SavedStreetLine =>
  ({ id, name, points: [], view: { points: [] } }) as unknown as SavedStreetLine;

/** useCreateTools over a project whose street lines `drawings.set` changes, as the workspace keeps them. */
function setup(start: SavedStreetLine[]) {
  let lines = start;
  const set = vi.fn((key: string, doc: { lines: SavedStreetLine[] }) => {
    if (key === "street-lines") lines = doc.lines;
  });
  const drawings = { doc: () => undefined, set } as unknown as Parameters<
    typeof useCreateTools
  >[0]["drawings"];
  const hook = renderHook(() =>
    useCreateTools({
      projectId: "p1",
      project: null,
      fresh: false,
      drawings,
      savedStreet: lines,
      railway: null,
      pluginSaved: {},
      pluginTools: [],
      allPluginLines: {},
      t: ((k: string) => k) as never,
    }),
  );
  return { hook, set, lines: () => lines };
}

describe("Done and Cancel of a street line", () => {
  it("puts a changed line back as it opened on Cancel, and saves nothing when nothing changed", () => {
    const { hook, set, lines } = setup([line("A", "a"), line("B", "b")]);
    act(() => hook.result.current.switchStreet(1));
    expect(hook.result.current.streetIsNew).toBe(false);
    act(() => hook.result.current.cancelStreet());
    expect(set).not.toHaveBeenCalled();
    expect(hook.result.current.editedStreet).toBeNull();

    act(() => hook.result.current.switchStreet(1));
    act(() => hook.result.current.saveStreet(line("B renamed", "b")));
    hook.rerender();
    expect(lines()[1]!.name).toBe("B renamed");
    // Opened again while open (a click on its comment): Cancel still goes back to how it opened.
    act(() => hook.result.current.switchStreet(1));
    act(() => hook.result.current.cancelStreet());
    expect(lines().map((l) => l.name)).toEqual(["A", "B"]);
    expect(hook.result.current.editedStreet).toBeNull();
  });

  it("removes a new line on Discard, and keeps it on Done", () => {
    const { hook, lines } = setup([line("A", "a")]);
    act(() => hook.result.current.switchStreet(1));
    expect(hook.result.current.streetIsNew).toBe(true);
    act(() => hook.result.current.saveStreet(line("New", "n")));
    hook.rerender();
    expect(lines()).toHaveLength(2);
    act(() => hook.result.current.cancelStreet());
    expect(lines().map((l) => l.name)).toEqual(["A"]);

    hook.rerender();
    act(() => hook.result.current.switchStreet(1));
    act(() => hook.result.current.saveStreet(line("Kept", "k")));
    hook.rerender();
    act(() => hook.result.current.switchStreet(null));
    expect(lines().map((l) => l.name)).toEqual(["A", "Kept"]);
  });
});

describe("Line panel section notes", () => {
  it("hides a section's explanation behind its (?) button", () => {
    render(
      <Section title="Depot runs" note="Vehicles start and end the day in the depot.">
        <p>body</p>
      </Section>,
    );
    const help = screen.getByRole("button", { name: "About: Depot runs" });
    expect(help.getAttribute("aria-expanded")).toBe("false");
    expect(screen.getByText("Vehicles start and end the day in the depot.").hidden).toBe(true);
    fireEvent.click(help);
    expect(help.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByText("Vehicles start and end the day in the depot.").hidden).toBe(false);
  });
});

describe("a new line of a plugin tool", () => {
  it("takes a key no scenario's line has", () => {
    localStorage.setItem("msl.create.tool.p2", "ferry");
    const ferry = { id: "ferry", kit: "water-route", modes: ["ferry"] } as never;
    const saved = { kit: "water-route", doc: {}, line: null, noise: null } as const;
    let shown: Record<string, typeof saved> = {};
    const hook = renderHook(() =>
      useCreateTools({
        projectId: "p2",
        project: null,
        fresh: false,
        drawings: { doc: () => ({ tools: shown }), set: vi.fn() } as never,
        savedStreet: [],
        railway: null,
        pluginSaved: shown,
        pluginTools: [ferry],
        // Another scenario's line, not shown here.
        allPluginLines: { ferry: saved, ...shown },
        t: ((k: string) => k) as never,
      }),
    );
    expect(hook.result.current.lineKey).toBe("ferry-2");
    shown = { "ferry-2": saved };
    hook.rerender();
    // Saved, it stays the line that is open, and another one takes the next key.
    expect(hook.result.current.lineKey).toBe("ferry-2");
    act(() => hook.result.current.lineList(ferry, "ferry-2").onNewLine!());
    expect(hook.result.current.lineKey).toBe("ferry-3");
    // The hidden line's key, picked in the other scenario, opens nothing of it here.
    act(() => hook.result.current.lineList(ferry, "ferry-3").onPickLine!("ferry"));
    expect(hook.result.current.lineKey).toBe("ferry-2");
    localStorage.clear();
  });
});
