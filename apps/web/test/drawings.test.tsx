import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type Drawing, DrawingConflict, type DrawingKind, DrawingSaveError } from "../src/projects/drawings";
import { memoryDrafts, userDrafts } from "../src/workspace/localDraft";
import { sameJson, useDrawings } from "../src/workspace/useDrawings";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const drawing = (kind: DrawingKind, doc: unknown, version: number, by = "Ana Kovač"): Drawing => ({
  kind,
  schemaVersion: 1,
  doc,
  version,
  updatedAt: "2026-11-03T10:00:00Z",
  updatedBy: { id: "u2", displayName: by },
});

/** A fake projects API holding drawings in memory, with the server's version check. */
function fakeApi(start: Partial<Record<DrawingKind, Drawing>> = {}) {
  const store = { ...start };
  const api = {
    drawings: vi.fn(async () => ({ ...store })),
    saveDrawing: vi.fn(async (_id: string, kind: DrawingKind, doc: unknown, base: number | null) => {
      const cur = store[kind];
      if ((cur?.version ?? null) !== base) throw new DrawingConflict(cur ?? null);
      return (store[kind] = drawing(kind, doc, (cur?.version ?? 0) + 1, "Alice"));
    }),
  };
  return { api, store };
}

async function open(api: ReturnType<typeof fakeApi>["api"], editable = true) {
  const h = renderHook(({ e }) => useDrawings(api, "p1", e), { initialProps: { e: editable } });
  await waitFor(() => expect(h.result.current.loaded).toBe(true));
  return h;
}

describe("project drawings", () => {
  it("loads the saved drawings and saves a change a moment later, based on the last version", async () => {
    const { api, store } = fakeApi({ railway: drawing("railway", { stations: [] }, 4) });
    const h = await open(api);
    expect(h.result.current.doc("railway")).toEqual({ stations: [] });
    expect(h.result.current.doc("street-lines")).toBeNull();
    expect(h.result.current.status).toBe("saved");

    vi.useFakeTimers();
    act(() => h.result.current.set("railway", { stations: [1] }));
    act(() => h.result.current.set("railway", { stations: [1, 2] }));
    expect(h.result.current.status).toBe("saving");
    expect(api.saveDrawing).not.toHaveBeenCalled();
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(api.saveDrawing).toHaveBeenCalledTimes(1);
    expect(api.saveDrawing).toHaveBeenLastCalledWith("p1", "railway", { stations: [1, 2] }, 4);
    expect(h.result.current.status).toBe("saved");

    act(() => h.result.current.set("railway", { stations: [3] }));
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(api.saveDrawing).toHaveBeenLastCalledWith("p1", "railway", { stations: [3] }, 5);
    expect(store.railway?.version).toBe(6);
  });

  it("does not save a document that did not change, or anything for a viewer", async () => {
    const { api } = fakeApi({ railway: drawing("railway", { stations: [] }, 1) });
    const h = await open(api);
    vi.useFakeTimers();
    act(() => h.result.current.set("railway", { stations: [] }));
    await act(() => vi.advanceTimersByTimeAsync(2000));
    expect(api.saveDrawing).not.toHaveBeenCalled();

    h.rerender({ e: false });
    act(() => h.result.current.set("railway", { stations: [9] }));
    await act(() => vi.advanceTimersByTimeAsync(2000));
    expect(api.saveDrawing).not.toHaveBeenCalled();
    expect(h.result.current.doc("railway")).toEqual({ stations: [9] });
  });

  it("holds a change that removes most of the railway until the person saves it anyway or undoes it", async () => {
    const rail = (n: number) => ({
      stations: [],
      tracks: Array.from({ length: n }, (_, i) => ({ id: i })),
      switches: [],
    });
    const { api, store } = fakeApi({ railway: drawing("railway", rail(10), 3) });
    const h = await open(api);
    vi.useFakeTimers();
    // Removing a few tracks saves as usual.
    act(() => h.result.current.set("railway", rail(8)));
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(store.railway?.version).toBe(4);
    // Removing most of them waits.
    act(() => h.result.current.set("railway", rail(1)));
    await act(() => vi.advanceTimersByTimeAsync(2000));
    expect(api.saveDrawing).toHaveBeenCalledTimes(1);
    expect(h.result.current.removal).toEqual({ kind: "railway", before: 8, after: 1 });
    // Undo takes the change back and nothing is saved.
    act(() => h.result.current.undo());
    await act(() => vi.advanceTimersByTimeAsync(2000));
    expect(h.result.current.removal).toBeNull();
    expect(api.saveDrawing).toHaveBeenCalledTimes(1);
    expect(h.result.current.status).toBe("saved");
    // Confirmed, it is saved.
    act(() => h.result.current.set("railway", rail(0)));
    await act(() => vi.advanceTimersByTimeAsync(2000));
    expect(h.result.current.removal).toEqual({ kind: "railway", before: 8, after: 0 });
    await act(async () => h.result.current.saveRemoval());
    expect(store.railway).toMatchObject({ version: 5, doc: rail(0) });
    expect(h.result.current.removal).toBeNull();
  });

  it("stops at a clash until the person keeps their drawing or takes the other one", async () => {
    const { api, store } = fakeApi({ "street-setups": drawing("street-setups", [{ way: 1 }], 1) });
    const h = await open(api);
    // Someone else saves in between.
    store["street-setups"] = drawing("street-setups", [{ way: 2 }], 2);
    vi.useFakeTimers();
    act(() => h.result.current.set("street-setups", [{ way: 3 }]));
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(h.result.current.status).toBe("conflict");
    expect(h.result.current.clash).toMatchObject({ kind: "street-setups", by: "Ana Kovač" });

    // Further changes wait while the clash is open.
    act(() => h.result.current.set("street-setups", [{ way: 4 }]));
    await act(() => vi.advanceTimersByTimeAsync(2000));
    expect(api.saveDrawing).toHaveBeenCalledTimes(1);

    const gen = h.result.current.generation("street-setups");
    act(() => h.result.current.takeTheirs());
    expect(h.result.current.doc("street-setups")).toEqual([{ way: 2 }]);
    expect(h.result.current.generation("street-setups")).toBe(gen + 1);
    expect(h.result.current.status).toBe("saved");

    store["street-setups"] = drawing("street-setups", [{ way: 5 }], 3);
    act(() => h.result.current.set("street-setups", [{ way: 6 }]));
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(h.result.current.clash).not.toBeNull();
    await act(async () => h.result.current.keepMine());
    expect(store["street-setups"]).toMatchObject({ version: 4, doc: [{ way: 6 }] });
    expect(h.result.current.status).toBe("saved");
  });

  it("tries again after a lost connection and shows a refused save", async () => {
    const { api } = fakeApi();
    const h = await open(api);
    vi.useFakeTimers();
    api.saveDrawing.mockRejectedValueOnce(new DrawingSaveError("no connection to the server", true));
    act(() => h.result.current.set("railway", { stations: [1] }));
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(h.result.current.status).toBe("offline");
    await act(() => vi.advanceTimersByTimeAsync(2500));
    expect(api.saveDrawing).toHaveBeenCalledTimes(2);
    expect(h.result.current.status).toBe("saved");

    api.saveDrawing.mockRejectedValueOnce(new DrawingSaveError("the drawing is too large to save", false));
    act(() => h.result.current.set("railway", { stations: [2] }));
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(h.result.current.status).toBe("failed");
    expect(h.result.current.error).toBe("the drawing is too large to save");
    // It stays "not saved" until Try again sends it, and only then reads as saved.
    await act(() => vi.advanceTimersByTimeAsync(5000));
    expect(h.result.current.status).toBe("failed");
    await act(async () => h.result.current.retry());
    await act(() => vi.advanceTimersByTimeAsync(100));
    expect(api.saveDrawing).toHaveBeenCalledTimes(4);
    expect(h.result.current.status).toBe("saved");
  });

  it("sends a waiting change when the project closes", async () => {
    const { api } = fakeApi();
    const h = await open(api);
    act(() => h.result.current.set("railway", { stations: [1] }));
    h.unmount();
    expect(api.saveDrawing).toHaveBeenCalledWith("p1", "railway", { stations: [1] }, null);
  });

  it("undoes and redoes changes to the drawings, joining quick changes into one step", async () => {
    const { api } = fakeApi({ railway: drawing("railway", { stations: [] }, 1) });
    const h = await open(api);
    vi.useFakeTimers();
    expect(h.result.current.canUndo).toBe(false);
    // A drag: many changes close together are one step.
    act(() => h.result.current.set("railway", { stations: [1] }));
    act(() => h.result.current.set("railway", { stations: [1, 2] }));
    await act(() => vi.advanceTimersByTimeAsync(2000));
    act(() => h.result.current.set("street-lines", { lines: [{ name: "A" }] }));
    expect(h.result.current.canUndo).toBe(true);
    const generation = h.result.current.generation("railway");

    act(() => h.result.current.undo());
    expect(h.result.current.doc("street-lines")).toBeNull();
    act(() => h.result.current.undo());
    expect(h.result.current.doc("railway")).toEqual({ stations: [] });
    // The railway editor opens again from the drawing undone.
    expect(h.result.current.generation("railway")).toBe(generation + 1);
    expect(h.result.current.canUndo).toBe(false);
    expect(h.result.current.canRedo).toBe(true);

    // What the editor sends back as it opens again is not a new step.
    act(() => h.result.current.set("railway", { stations: [] }));
    act(() => h.result.current.redo());
    expect(h.result.current.doc("railway")).toEqual({ stations: [1, 2] });
    await act(() => vi.advanceTimersByTimeAsync(2000));
    expect(api.saveDrawing).toHaveBeenLastCalledWith(
      "p1",
      "railway",
      { stations: [1, 2] },
      expect.any(Number),
    );

    // A new change after an undo drops the steps that could be redone.
    act(() => h.result.current.undo());
    await act(() => vi.advanceTimersByTimeAsync(2000));
    act(() => h.result.current.set("railway", { stations: [7] }));
    expect(h.result.current.canRedo).toBe(false);
    // Settings and worked-out results are not undone.
    act(() => h.result.current.set("preferences", { values: { a: 1 } }));
    act(() => h.result.current.undo());
    expect(h.result.current.doc("railway")).toEqual({ stations: [] });
    expect(h.result.current.doc("preferences")).toEqual({ values: { a: 1 } });
  });

  it("undoes the first change of a saved drawing by saving it empty, never as nothing", async () => {
    const { api, store } = fakeApi();
    const h = await open(api);
    vi.useFakeTimers();
    act(() => h.result.current.set("street-setups", [{ way: 410002334, lanes: 2 }]));
    act(() =>
      h.result.current.set("railway", {
        origin: [36.3, 33.5],
        mode: "tram",
        stations: [{ id: 1 }],
        tracks: [],
        switches: [],
      }),
    );
    await act(() => vi.advanceTimersByTimeAsync(2000));
    expect(store["street-setups"]?.version).toBe(1);

    act(() => h.result.current.undo());
    act(() => h.result.current.undo());
    await act(() => vi.advanceTimersByTimeAsync(2000));
    expect(api.saveDrawing).toHaveBeenCalledWith("p1", "street-setups", [], 1);
    expect(api.saveDrawing).toHaveBeenCalledWith(
      "p1",
      "railway",
      { origin: [36.3, 33.5], mode: "tram", stations: [], tracks: [], switches: [] },
      1,
    );
    expect(api.saveDrawing.mock.calls.some((c) => c[2] === null)).toBe(false);
    expect(h.result.current.doc("street-setups")).toEqual([]);
    expect(h.result.current.status).toBe("saved");

    // Redo brings the change back.
    act(() => h.result.current.redo());
    await act(() => vi.advanceTimersByTimeAsync(2000));
    expect(store["street-setups"]?.doc).toEqual([{ way: 410002334, lanes: 2 }]);
  });

  it("does not undo for a viewer", async () => {
    const { api } = fakeApi({ railway: drawing("railway", { stations: [] }, 1) });
    const h = await open(api, false);
    act(() => h.result.current.set("railway", { stations: [9] }));
    expect(h.result.current.canUndo).toBe(false);
    act(() => h.result.current.undo());
    expect(h.result.current.doc("railway")).toEqual({ stations: [9] });
  });
});

describe("unsaved changes kept on this device (#136.2)", () => {
  const openWith = async (
    api: ReturnType<typeof fakeApi>["api"],
    drafts: ReturnType<typeof memoryDrafts>,
  ) => {
    const h = renderHook(() => useDrawings(api, "p1", true, drafts));
    await waitFor(() => expect(h.result.current.loaded).toBe(true));
    return h;
  };

  it("keeps a change on the device until the server has it", async () => {
    const { api } = fakeApi({ railway: drawing("railway", { stations: [] }, 4) });
    api.saveDrawing.mockRejectedValueOnce(new DrawingSaveError("Session expired", false));
    const drafts = memoryDrafts();
    const h = await openWith(api, drafts);
    vi.useFakeTimers();
    act(() => h.result.current.set("railway", { stations: [1] }));
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(h.result.current.status).toBe("failed");
    expect(drafts.all.get("p1/railway@tab-1")).toMatchObject({ doc: { stations: [1] }, baseVersion: 4 });
    act(() => h.result.current.retry());
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(h.result.current.status).toBe("saved");
    expect(drafts.all.has("p1/railway@tab-1")).toBe(false);
  });

  it("brings an unsaved change back after a reload and saves it", async () => {
    const { api, store } = fakeApi({ railway: drawing("railway", { stations: [] }, 4) });
    const drafts = memoryDrafts();
    await drafts.put("p1", { kind: "railway", doc: { stations: [7] }, baseVersion: 4, at: Date.now() });
    const h = await openWith(api, drafts);
    expect(h.result.current.doc("railway")).toEqual({ stations: [7] });
    expect(h.result.current.restored).toBe(1);
    await waitFor(() => expect(store.railway?.doc).toEqual({ stations: [7] }));
  });

  it("asks which to keep when someone saved since the change was made", async () => {
    const { api } = fakeApi({ railway: drawing("railway", { stations: ["theirs"] }, 6) });
    const drafts = memoryDrafts();
    await drafts.put("p1", { kind: "railway", doc: { stations: ["mine"] }, baseVersion: 4, at: Date.now() });
    const h = await openWith(api, drafts);
    expect(h.result.current.status).toBe("conflict");
    expect(h.result.current.doc("railway")).toEqual({ stations: ["mine"] });
    act(() => h.result.current.takeTheirs());
    expect(h.result.current.doc("railway")).toEqual({ stations: ["theirs"] });
    await waitFor(() => expect(drafts.all.has("p1/railway@tab-1")).toBe(false));
  });

  it("keeps Use theirs' dropped changes on the device and brings them back as a new save", async () => {
    const { api, store } = fakeApi({ railway: drawing("railway", { stations: ["theirs"] }, 6) });
    const drafts = memoryDrafts();
    await drafts.put("p1", { kind: "railway", doc: { stations: ["mine"] }, baseVersion: 4, at: Date.now() });
    const h = await openWith(api, drafts);
    act(() => h.result.current.takeTheirs());
    await waitFor(() => expect(h.result.current.discarded).toHaveLength(1));
    expect([...drafts.dropped.values()]).toMatchObject([{ kind: "railway", doc: { stations: ["mine"] } }]);
    expect(h.result.current.status).toBe("saved");

    act(() => h.result.current.bringBack(h.result.current.discarded[0]!));
    expect(h.result.current.doc("railway")).toEqual({ stations: ["mine"] });
    expect(h.result.current.discarded).toHaveLength(0);
    await waitFor(() => expect(store.railway).toMatchObject({ version: 7, doc: { stations: ["mine"] } }));
    expect(drafts.dropped.size).toBe(0);
    // Bringing them back is a change like any other: undo goes back to theirs.
    expect(h.result.current.canUndo).toBe(true);
  });

  it("forgets dropped changes after 7 days", async () => {
    const { api } = fakeApi();
    const drafts = memoryDrafts();
    await drafts.putDiscarded("p1", { kind: "railway", doc: {}, at: Date.now() - 8 * 24 * 3600 * 1000 });
    await drafts.putDiscarded("p1", { kind: "depots", doc: {}, at: Date.now() - 3600 * 1000 });
    const h = await openWith(api, drafts);
    await waitFor(() => expect(h.result.current.discarded.map((d) => d.kind)).toEqual(["depots"]));
    expect([...drafts.dropped.values()].map((d) => d.kind)).toEqual(["depots"]);
  });

  it("leaves another open tab's changes alone, and keeps its own apart", async () => {
    const { api, store } = fakeApi({ railway: drawing("railway", { stations: [] }, 4) });
    const drafts = memoryDrafts("tab-2");
    drafts.others = new Set(["tab-1"]);
    await drafts.put("p1", {
      kind: "railway",
      doc: { stations: [1] },
      baseVersion: 4,
      at: Date.now(),
      tab: "tab-1",
    });
    const h = await openWith(api, drafts);
    expect(h.result.current.restored).toBe(0);
    expect(h.result.current.doc("railway")).toEqual({ stations: [] });
    vi.useFakeTimers();
    act(() => h.result.current.set("railway", { stations: [2] }));
    await act(() => vi.advanceTimersByTimeAsync(100));
    expect(store.railway?.version).toBe(4);
    await act(() => vi.advanceTimersByTimeAsync(2000));
    expect(store.railway?.version).toBe(5);
    // This tab's save removed only its own copy; the other tab's is still there.
    expect(drafts.all.has("p1/railway@tab-1")).toBe(true);
    expect(drafts.all.has("p1/railway@tab-2")).toBe(false);
  });

  it("takes over the changes of a closed tab, and keeps older ones of closed tabs to bring back", async () => {
    const { api, store } = fakeApi({ railway: drawing("railway", { stations: [] }, 4) });
    const drafts = memoryDrafts("tab-3");
    drafts.others = new Set();
    const now = Date.now();
    await drafts.put("p1", {
      kind: "railway",
      doc: { stations: ["old"] },
      baseVersion: 4,
      at: now - 60_000,
      tab: "tab-1",
    });
    await drafts.put("p1", { kind: "railway", doc: { stations: ["new"] }, baseVersion: 4, at: now - 1000 });
    await drafts.put("p1", {
      kind: "railway",
      doc: { stations: ["oldest"] },
      baseVersion: 4,
      at: now - 20 * 24 * 3600 * 1000,
      tab: "tab-0",
    });
    // Dropped with Use theirs earlier: kept beside the others.
    await drafts.putDiscarded("p1", { kind: "railway", doc: { stations: ["dropped"] }, at: now - 3600_000 });
    const h = await openWith(api, drafts);
    expect(h.result.current.restored).toBe(1);
    expect(h.result.current.doc("railway")).toEqual({ stations: ["new"] });
    await waitFor(() => expect(store.railway?.doc).toEqual({ stations: ["new"] }));
    await waitFor(() => expect(h.result.current.discarded).toHaveLength(3));
    // Each with the time it was written, not the time this tab took it over.
    expect(h.result.current.discarded.map((d) => (d.doc as { stations: string[] }).stations[0])).toEqual([
      "old",
      "dropped",
      "oldest",
    ]);
    expect(h.result.current.discarded[0]?.at).toBe(now - 60_000);
    await waitFor(() => expect(drafts.all.size).toBe(0));
  });

  it("goes on without a clash when the server already has the very same drawing", async () => {
    const { api, store } = fakeApi({ railway: drawing("railway", { stations: [] }, 4) });
    const h = await open(api);
    // Another tab of this person saved the same change first.
    store.railway = drawing("railway", { stations: [5] }, 5);
    vi.useFakeTimers();
    act(() => h.result.current.set("railway", { stations: [5] }));
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(h.result.current.clash).toBeNull();
    expect(h.result.current.status).toBe("saved");
    act(() => h.result.current.set("railway", { stations: [5, 6] }));
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(api.saveDrawing).toHaveBeenLastCalledWith("p1", "railway", { stations: [5, 6] }, 5);
    expect(store.railway?.version).toBe(6);
  });

  it("says when the device would not keep the changes, until nothing waits any more", async () => {
    const { api } = fakeApi({ railway: drawing("railway", { stations: [] }, 4) });
    api.saveDrawing.mockRejectedValueOnce(new DrawingSaveError("no connection to the server", true));
    const drafts = memoryDrafts();
    drafts.failWrites = true;
    const h = await openWith(api, drafts);
    expect(h.result.current.keptOnDevice).toBe(true);
    vi.useFakeTimers();
    act(() => h.result.current.set("railway", { stations: [1] }));
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(h.result.current.status).toBe("offline");
    expect(h.result.current.keptOnDevice).toBe(false);
    drafts.failWrites = false;
    await act(() => vi.advanceTimersByTimeAsync(3000));
    expect(h.result.current.status).toBe("saved");
    expect(h.result.current.keptOnDevice).toBe(true);
  });

  it("without Web Locks, brings back every tab's changes, as before tabs kept theirs apart", async () => {
    const { api } = fakeApi({
      railway: drawing("railway", { stations: [] }, 4),
      depots: drawing("depots", { depots: [] }, 2),
    });
    const drafts = memoryDrafts("tab-2");
    drafts.others = null;
    const now = Date.now();
    await drafts.put("p1", {
      kind: "railway",
      doc: { stations: [1] },
      baseVersion: 4,
      at: now - 3600_000,
      tab: "tab-1",
    });
    await drafts.put("p1", {
      kind: "depots",
      doc: { depots: [1] },
      baseVersion: 2,
      at: now - 1000,
      tab: "tab-2",
    });
    const h = await openWith(api, drafts);
    expect(h.result.current.restored).toBe(2);
    expect(h.result.current.doc("railway")).toEqual({ stations: [1] });
    expect(h.result.current.doc("depots")).toEqual({ depots: [1] });
    expect(drafts.all.has("p1/railway@tab-1")).toBe(false);
  });

  it("brings back a closed tab's changes even when removing its old copy fails, and removes it later", async () => {
    const { api, store } = fakeApi({ railway: drawing("railway", { stations: [] }, 4) });
    const drafts = memoryDrafts("tab-2");
    await drafts.put("p1", {
      kind: "railway",
      doc: { stations: [1] },
      baseVersion: 4,
      at: Date.now(),
      tab: "tab-1",
    });
    await drafts.put("p1", {
      kind: "depots",
      doc: { depots: [1] },
      baseVersion: null,
      at: Date.now(),
      tab: "tab-1",
    });
    const remove = drafts.remove;
    drafts.remove = vi.fn(async (p, k, t) => {
      if (t === "tab-1" && k === "railway") throw new Error("the device said no");
      return remove(p, k, t);
    });
    const h = await openWith(api, drafts);
    expect(h.result.current.restored).toBe(2);
    expect(h.result.current.doc("railway")).toEqual({ stations: [1] });
    drafts.remove = remove;
    await waitFor(() => expect(store.railway?.doc).toEqual({ stations: [1] }));
    // Once saved, neither copy is left to come back as an old clash.
    await waitFor(() => expect(drafts.all.has("p1/railway@tab-1")).toBe(false));
    expect(drafts.all.has("p1/railway@tab-2")).toBe(false);
  });

  it("removes a closed tab's draft it could not take over, once this tab has saved the change", async () => {
    const { api, store } = fakeApi({ railway: drawing("railway", { stations: [] }, 4) });
    const drafts = memoryDrafts("tab-2");
    await drafts.put("p1", {
      kind: "railway",
      doc: { stations: [1] },
      baseVersion: 4,
      at: Date.now(),
      tab: "tab-1",
    });
    drafts.failWrites = true;
    const h = await openWith(api, drafts);
    drafts.failWrites = false;
    expect(h.result.current.doc("railway")).toEqual({ stations: [1] });
    await waitFor(() => expect(store.railway?.doc).toEqual({ stations: [1] }));
    await waitFor(() => expect(drafts.all.has("p1/railway@tab-1")).toBe(false));
  });

  it("does not let older drafts of closed tabs push out changes dropped with Use theirs", async () => {
    const { api } = fakeApi({ railway: drawing("railway", { stations: [] }, 4) });
    const drafts = memoryDrafts("tab-9");
    const now = Date.now();
    for (const i of [1, 2, 3])
      await drafts.putDiscarded("p1", {
        kind: "railway",
        doc: { stations: [`dropped${i}`] },
        at: now - i * 3600_000,
      });
    for (const i of [1, 2, 3, 4, 5])
      await drafts.put("p1", {
        kind: "railway",
        doc: { stations: [`tab${i}`] },
        baseVersion: 4,
        at: now - i * 1000,
        tab: `tab-${i}`,
      });
    const h = await openWith(api, drafts);
    await waitFor(() => expect(h.result.current.discarded).toHaveLength(6));
    const names = h.result.current.discarded.map((d) => (d.doc as { stations: string[] }).stations[0]);
    expect(names.filter((n) => n?.startsWith("dropped"))).toEqual(["dropped1", "dropped2", "dropped3"]);
  });

  it("brings drafts back once the project may be edited, when it first opened before that was known", async () => {
    const { api } = fakeApi({ railway: drawing("railway", { stations: [] }, 4) });
    const drafts = memoryDrafts();
    await drafts.put("p1", {
      kind: "railway",
      doc: { stations: [7] },
      baseVersion: 4,
      at: Date.now(),
      tab: "tab-1",
    });
    const h = renderHook(({ editable }) => useDrawings(api, "p1", editable, drafts), {
      initialProps: { editable: false },
    });
    await waitFor(() => expect(h.result.current.loaded).toBe(true));
    expect(h.result.current.doc("railway")).toEqual({ stations: [] });
    h.rerender({ editable: true });
    await waitFor(() => expect(h.result.current.doc("railway")).toEqual({ stations: [7] }));
    expect(h.result.current.restored).toBe(1);
  });

  it("keeps this tab's older draft before a closed tab's newer one takes its key, or leaves both", async () => {
    const { api } = fakeApi({ railway: drawing("railway", { stations: [] }, 4) });
    api.saveDrawing.mockRejectedValue(new DrawingSaveError("no connection to the server", true));
    const drafts = memoryDrafts("tab-2");
    const now = Date.now();
    await drafts.put("p1", {
      kind: "railway",
      doc: { stations: ["mine"] },
      baseVersion: 4,
      at: now - 60_000,
      tab: "tab-2",
    });
    await drafts.put("p1", {
      kind: "railway",
      doc: { stations: ["closed"] },
      baseVersion: 4,
      at: now - 1000,
      tab: "tab-1",
    });
    const put = drafts.putDiscarded;
    drafts.putDiscarded = vi.fn(async () => {
      throw new Error("the device said no");
    });
    const h = await openWith(api, drafts);
    expect(h.result.current.doc("railway")).toEqual({ stations: ["closed"] });
    // Neither copy is lost: this tab's stays under its key, the closed tab's under its own.
    expect(drafts.all.get("p1/railway@tab-2")).toMatchObject({ doc: { stations: ["mine"] } });
    expect(drafts.all.get("p1/railway@tab-1")).toMatchObject({ doc: { stations: ["closed"] } });
    drafts.putDiscarded = put;
  });

  it("offers Use theirs' dropped changes while the page is open even when the device refuses them", async () => {
    const { api } = fakeApi({ railway: drawing("railway", { stations: ["theirs"] }, 6) });
    const drafts = memoryDrafts();
    await drafts.put("p1", { kind: "railway", doc: { stations: ["mine"] }, baseVersion: 4, at: Date.now() });
    const h = await openWith(api, drafts);
    drafts.failWrites = true;
    act(() => h.result.current.takeTheirs());
    expect(h.result.current.discarded).toHaveLength(1);
    await waitFor(() => expect(h.result.current.keptOnDevice).toBe(false));
    expect(drafts.dropped.size).toBe(0);
  });

  it("keeps the newer copy taken over from a closed tab when this tab had an older one", async () => {
    const { api } = fakeApi({ railway: drawing("railway", { stations: [] }, 4) });
    // The save never goes through, so the draft must stay on the device.
    api.saveDrawing.mockRejectedValue(new DrawingSaveError("no connection to the server", true));
    const drafts = memoryDrafts("tab-2");
    const now = Date.now();
    await drafts.put("p1", {
      kind: "railway",
      doc: { stations: ["mine"] },
      baseVersion: 4,
      at: now - 60_000,
      tab: "tab-2",
    });
    await drafts.put("p1", {
      kind: "railway",
      doc: { stations: ["closed"] },
      baseVersion: 4,
      at: now - 1000,
      tab: "tab-1",
    });
    const h = await openWith(api, drafts);
    expect(h.result.current.doc("railway")).toEqual({ stations: ["closed"] });
    expect(drafts.all.get("p1/railway@tab-2")).toMatchObject({ doc: { stations: ["closed"] } });
    expect(drafts.all.has("p1/railway@tab-1")).toBe(false);
    await waitFor(() => expect(h.result.current.discarded).toHaveLength(1));
  });
});

describe("undo after Use theirs (code review 30 Dec, H7)", () => {
  it("never puts back this person's drawing over the other person's", async () => {
    const { api, store } = fakeApi({
      railway: drawing("railway", { stations: [] }, 4),
      depots: drawing("depots", { depots: [] }, 1),
    });
    const h = await open(api);
    vi.useFakeTimers();
    act(() => h.result.current.set("depots", { depots: [1] }));
    await act(() => vi.advanceTimersByTimeAsync(2000));
    act(() => h.result.current.set("railway", { stations: [1] }));
    await act(() => vi.advanceTimersByTimeAsync(2000));
    act(() => h.result.current.set("railway", { stations: [1, 2] }));
    await act(() => vi.advanceTimersByTimeAsync(2000));
    act(() => h.result.current.undo());
    // The undo is refused: someone saved since.
    store.railway = drawing("railway", { stations: ["theirs"] }, 9);
    await act(() => vi.advanceTimersByTimeAsync(2000));
    expect(h.result.current.status).toBe("conflict");
    act(() => h.result.current.takeTheirs());
    expect(h.result.current.canRedo).toBe(false);
    // Only the step of the other drawing is left to undo.
    act(() => h.result.current.undo());
    expect(h.result.current.doc("depots")).toEqual({ depots: [] });
    expect(h.result.current.canUndo).toBe(false);
    await act(() => vi.advanceTimersByTimeAsync(5000));
    expect(store.railway).toMatchObject({ version: 9, doc: { stations: ["theirs"] } });
  });
});

describe("a save the server never answered (code review 30 Dec, M3)", () => {
  it("goes on without a clash when the server had taken it, though the person changed more since", async () => {
    const { api, store } = fakeApi({ railway: drawing("railway", { stations: [] }, 4) });
    const h = await open(api);
    vi.useFakeTimers();
    let giveUp = () => {};
    api.saveDrawing.mockImplementationOnce(async () => {
      // Taken, with the keys in the database's order, but the answer never comes.
      store.railway = drawing("railway", { mode: "rail", stations: [{ id: 1, name: "A" }] }, 5, "Alice");
      return new Promise((_, fail) => {
        giveUp = () => fail(new DrawingSaveError("no connection to the server", true));
      });
    });
    act(() => h.result.current.set("railway", { stations: [{ name: "A", id: 1 }], mode: "rail" }));
    await act(() => vi.advanceTimersByTimeAsync(1000));
    act(() => h.result.current.set("railway", { stations: [{ name: "B", id: 1 }], mode: "rail" }));
    await act(async () => giveUp());
    expect(h.result.current.status).toBe("offline");
    await act(() => vi.advanceTimersByTimeAsync(3000));
    expect(h.result.current.clash).toBeNull();
    expect(h.result.current.status).toBe("saved");
    expect(store.railway).toMatchObject({ version: 6, doc: { stations: [{ name: "B", id: 1 }] } });
  });

  it("still asks when someone else saved something different meanwhile", async () => {
    const { api, store } = fakeApi({ railway: drawing("railway", { stations: [] }, 4) });
    const h = await open(api);
    vi.useFakeTimers();
    api.saveDrawing.mockRejectedValueOnce(new DrawingSaveError("no connection to the server", true));
    act(() => h.result.current.set("railway", { stations: ["mine"] }));
    await act(() => vi.advanceTimersByTimeAsync(1000));
    store.railway = drawing("railway", { stations: ["theirs"] }, 5);
    await act(() => vi.advanceTimersByTimeAsync(3000));
    expect(h.result.current.status).toBe("conflict");
  });

  it("compares documents whatever the order of their keys", () => {
    expect(sameJson({ a: 1, b: [{ c: 2, d: null }] }, { b: [{ d: null, c: 2 }], a: 1 })).toBe(true);
    expect(sameJson({ a: 1, b: undefined }, { a: 1 })).toBe(true);
    expect(sameJson({ a: 1 }, { b: 1 })).toBe(false);
    expect(sameJson({ a: null }, {})).toBe(false);
    expect(sameJson([1, 2], [2, 1])).toBe(false);
    expect(sameJson([], {})).toBe(false);
    expect(sameJson(null, {})).toBe(false);
  });
});

describe("waiting for a drawing's own save (code review 30 Dec, L2)", () => {
  it("answers once the waiting change is saved, with the version it made", async () => {
    const { api } = fakeApi({ railway: drawing("railway", { stations: [] }, 4) });
    const h = await open(api);
    act(() => h.result.current.set("railway", { stations: [1] }));
    let saved: boolean | null = null;
    await act(async () => {
      saved = await h.result.current.settled("railway");
    });
    expect(saved).toBe(true);
    expect(h.result.current.versionOf("railway")).toBe(5);
    expect(await h.result.current.settled("depots")).toBe(true);
  });

  it("answers no when the save fails, or the project closes first", async () => {
    const { api } = fakeApi({ railway: drawing("railway", { stations: [] }, 4) });
    const h = await open(api);
    api.saveDrawing.mockRejectedValueOnce(new DrawingSaveError("no connection to the server", true));
    act(() => h.result.current.set("railway", { stations: [1] }));
    let saved: boolean | null = null;
    await act(async () => {
      saved = await h.result.current.settled("railway");
    });
    expect(saved).toBe(false);
    api.saveDrawing.mockImplementationOnce(() => new Promise(() => {}));
    let late!: Promise<boolean>;
    act(() => {
      late = h.result.current.settled("railway");
    });
    h.unmount();
    expect(await late).toBe(false);
  });
});

describe("unsaved changes on a shared computer (code review 30 Dec, M4)", () => {
  const openAs = async (
    api: ReturnType<typeof fakeApi>["api"],
    device: ReturnType<typeof memoryDrafts>,
    user: string,
  ) => {
    const h = renderHook(({ u }) => useDrawings(api, "p1", true, device, u), { initialProps: { u: user } });
    await waitFor(() => expect(h.result.current.loaded).toBe(true));
    return h;
  };

  it("come back only for the person who made them", async () => {
    const { api, store } = fakeApi({ railway: drawing("railway", { stations: [] }, 4) });
    const device = memoryDrafts();
    api.saveDrawing.mockRejectedValue(new DrawingSaveError("Session expired", false));
    const ana = await openAs(api, device, "ana");
    act(() => ana.result.current.set("railway", { stations: ["ana"] }));
    await waitFor(() => expect(device.all.size).toBe(1));
    ana.unmount();
    api.saveDrawing.mockClear();

    const ben = await openAs(api, device, "ben");
    expect(ben.result.current.doc("railway")).toEqual({ stations: [] });
    expect(ben.result.current.restored).toBe(0);
    expect(ben.result.current.discarded).toEqual([]);
    ben.unmount();
    expect(api.saveDrawing).not.toHaveBeenCalled();
    expect(store.railway?.version).toBe(4);

    const again = await openAs(api, device, "ana");
    expect(again.result.current.doc("railway")).toEqual({ stations: ["ana"] });
    expect(again.result.current.restored).toBe(1);
  });

  it("are not saved under the next account when it signs in on the open page", async () => {
    const { api } = fakeApi({ railway: drawing("railway", { stations: [] }, 4) });
    const device = memoryDrafts();
    const h = await openAs(api, device, "ana");
    act(() => h.result.current.set("railway", { stations: ["ana"] }));
    h.rerender({ u: "ben" });
    await waitFor(() => expect(h.result.current.doc("railway")).toEqual({ stations: [] }));
    expect(api.saveDrawing).not.toHaveBeenCalled();
    expect(await userDrafts(device, "ana").list("p1")).toMatchObject([{ doc: { stations: ["ana"] } }]);
    expect(await userDrafts(device, "ben").list("p1")).toEqual([]);
  });

  it("kept before drafts had an owner are offered to bring back, never saved by themselves", async () => {
    const { api } = fakeApi({ railway: drawing("railway", { stations: [] }, 4) });
    const device = memoryDrafts("tab-2");
    device.others = new Set(["tab-3"]);
    const at = Date.now() - 1000;
    await device.put("p1", { kind: "railway", doc: { stations: ["?"] }, baseVersion: 4, at, tab: "tab-1" });
    await device.put("p1", { kind: "depots", doc: { depots: [] }, baseVersion: 1, at, tab: "tab-3" });
    await device.putDiscarded("p1", { kind: "fleet", doc: {}, at });
    const h = await openAs(api, device, "ana");
    expect(h.result.current.doc("railway")).toEqual({ stations: [] });
    await waitFor(() =>
      expect(h.result.current.discarded.map((d) => d.kind).sort()).toEqual(["fleet", "railway"]),
    );
    // A tab still open on the older app keeps its own.
    expect([...device.all.keys()]).toEqual(["p1/depots@tab-3"]);
    expect(api.saveDrawing).not.toHaveBeenCalled();
  });
});
