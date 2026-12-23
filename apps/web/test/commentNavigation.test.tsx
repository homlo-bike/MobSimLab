// @vitest-environment jsdom
import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { ProjectComment } from "../src/features/comments/api";
import { pendingCommentFocus } from "../src/features/comments/focus";
import { useCommentNavigation } from "../src/workspace/useCommentNavigation";

/** Purpose: the hook as a tab without a map (Results) shows it, with what it changes recorded. */
function setup(editable: boolean, onMap = false, tab: "results" | "gis" | "create" = "results") {
  const onTab = vi.fn();
  const notices = { comments: [], markRead: vi.fn() } as never;
  const { result } = renderHook(() =>
    useCommentNavigation({
      projectId: "p1",
      t: ((k: string) => k) as never,
      railway: null,
      streetLines: null,
      depotsDoc: null,
      noticesApi: {} as never,
      notices,
      map: null,
      onMap,
      tab,
      onTab,
      editable,
      savedStreet: [],
      setBuild: vi.fn(),
      switchStreet: vi.fn(),
      editedStreet: null,
      lastStreetLine: { current: null },
      pluginTools: [],
    }),
  );
  return { result, onTab };
}

const placed = {
  id: "c1",
  objectType: "street-line",
  objectId: "s1",
  at: [36.3, 33.5],
} as unknown as ProjectComment;

describe("links to a place on the map, from a tab without a map", () => {
  it.each([
    [true, "create"],
    [false, "gis"],
  ])("open the same tab for a comment and a #stop (may edit: %s, tab: %s)", (editable, tab) => {
    const { result, onTab } = setup(editable);
    result.current.consoleComments!.onOpenObject(placed);
    expect(onTab).toHaveBeenLastCalledWith(tab);
    onTab.mockClear();
    result.current.openStopRef.current!({ name: "Marjeh", at: [36.3, 33.51] });
    expect(onTab).toHaveBeenLastCalledWith(tab);
    expect(onTab).toHaveBeenCalledTimes(1);
  });

  it.each([
    [true, "gis"],
    [false, "create"],
  ] as const)("stay on a map tab whose map is still loading (may edit: %s, on: %s)", (editable, tab) => {
    const { result, onTab } = setup(editable, true, tab);
    result.current.consoleComments!.onOpenObject(placed);
    result.current.openStopRef.current!({ name: "Marjeh", at: [36.3, 33.51] });
    expect(onTab).not.toHaveBeenCalled();
  });
});

describe("a comment on a simulation run", () => {
  it.each([true, false])("opens the run in the Sim Lab (may edit: %s)", (editable) => {
    const onOpenRuns = vi.fn();
    const { result } = renderHook(() =>
      useCommentNavigation({
        projectId: "p1",
        t: ((k: string) => k) as never,
        railway: null,
        streetLines: null,
        depotsDoc: null,
        noticesApi: {} as never,
        notices: { comments: [], markRead: vi.fn() } as never,
        map: null,
        onMap: false,
        tab: "results",
        onTab: vi.fn(),
        editable,
        savedStreet: [],
        setBuild: vi.fn(),
        switchStreet: vi.fn(),
        editedStreet: null,
        lastStreetLine: { current: null },
        pluginTools: [],
        onOpenRuns,
      }),
    );
    result.current.consoleComments!.onOpenObject({
      id: "c1",
      objectType: "simulation-run",
      objectId: "r1",
    } as unknown as ProjectComment);
    expect(onOpenRuns).toHaveBeenCalledTimes(1);
    expect(pendingCommentFocus()).toMatchObject({ type: "simulation-run", id: "r1" });
    expect(result.current.commentsOf).toBeNull();
  });
});
