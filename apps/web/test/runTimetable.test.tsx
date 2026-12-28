import { renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Network, ServicePublication } from "../src/features/railways/types";

const post = vi.fn();
vi.mock("../src/shell/messageConsole", async (load) => ({
  ...(await load<typeof import("../src/shell/messageConsole")>()),
  useMessageConsole: () => ({ on: true, post, kinds: new Set() }),
}));
const plan = vi.fn();
vi.mock("../src/features/timetables/runTimetable", async (load) => ({
  ...(await load<typeof import("../src/features/timetables/runTimetable")>()),
  planRunTimetable: (...a: unknown[]) => plan(...a),
}));

const { runTimetableKey, runTimetableOf, setRunFailure, useRunFailure } =
  await import("../src/features/timetables/runTimetable");
const { cancelCalculations, forgetCalcProgress, trackStep } = await import("../src/projects/calcProgress");
const { useRunTimetable } = await import("../src/workspace/useRunTimetable");

afterEach(() => {
  setRunFailure(null);
  forgetCalcProgress();
  post.mockReset();
  plan.mockReset();
});

const RAILWAY = {
  origin: [0, 0],
  stations: [],
  tracks: [{ id: 1 }],
  switches: [],
  lines: [{ id: "M1" }],
} as unknown as Network;
const pub = (trips: number, lost = 0) =>
  ({
    timetable: { stops: [], routes: [], trips: [], transfers: [], frequency_patterns: [] },
    lines: [
      { id: "M1", trips, unplaced: Array.from({ length: lost }, (_, i) => ({ trip: `t${i}`, reason: "r" })) },
    ],
    notes: [],
    section_trains: [],
  }) as unknown as ServicePublication;

describe("the timetable Run saves", () => {
  it("keeps the weekday's trains and report, or the first day type's without weekday lines", () => {
    const tt = runTimetableOf(RAILWAY, { weekday: pub(40), sunday: pub(20) }, null)!;
    expect(tt.report?.lines[0]?.trips).toBe(40);
    expect(tt.drawing).toBe(runTimetableKey(RAILWAY));
    expect(runTimetableOf(RAILWAY, { sunday: pub(20) }, null)!.report?.lines[0]?.trips).toBe(20);
    expect(runTimetableOf(RAILWAY, {}, null)).toBeNull();
  });

  it("saves it on Run and says how many trips could not run", async () => {
    const made = runTimetableOf(RAILWAY, { weekday: pub(40, 2) }, null);
    plan.mockResolvedValue(made);
    const save = vi.fn();
    const h = renderHook(() =>
      useRunTimetable({ railway: RAILWAY, preferences: null, editable: true, saved: null, save }),
    );
    h.result.current();
    await waitFor(() => expect(save).toHaveBeenCalledWith(made));
    expect(post).toHaveBeenCalledWith(
      "warning",
      "Service lines",
      expect.stringMatching(/40 trips, 2 could not run/),
    );
  });

  it("says why when the lines could not be planned, and does nothing for viewers", async () => {
    plan.mockRejectedValue(new Error("terrain source offline"));
    const save = vi.fn();
    const h = renderHook(() =>
      useRunTimetable({ railway: RAILWAY, preferences: null, editable: true, saved: null, save }),
    );
    h.result.current();
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith(
        "error",
        "Service lines",
        expect.stringMatching(/terrain source offline/),
      ),
    );
    expect(save).not.toHaveBeenCalled();
    plan.mockReset();
    const viewer = renderHook(() =>
      useRunTimetable({ railway: RAILWAY, preferences: null, editable: false, saved: null, save }),
    );
    viewer.result.current();
    expect(plan).not.toHaveBeenCalled();
  });

  it("keeps why it failed for the railway tool until a Run saves a timetable", async () => {
    plan.mockRejectedValue(new Error("terrain source offline"));
    const save = vi.fn();
    const h = renderHook(() => ({
      run: useRunTimetable({ railway: RAILWAY, preferences: null, editable: true, saved: null, save }),
      failure: useRunFailure(),
    }));
    h.result.current.run();
    await waitFor(() => expect(h.result.current.failure?.text).toMatch(/terrain source offline/));
    expect(h.result.current.failure?.drawing).toBe(runTimetableKey(RAILWAY));
    plan.mockResolvedValue(runTimetableOf(RAILWAY, { weekday: pub(1) }, null));
    h.result.current.run();
    await waitFor(() => expect(h.result.current.failure).toBeNull());
    // One trip in the singular.
    expect(post).toHaveBeenLastCalledWith("tool", "Service lines", expect.stringMatching(/saved: 1 trip\./));
  });

  it("does not save the same timetable again", async () => {
    const made = runTimetableOf(RAILWAY, { weekday: pub(40) }, null)!;
    plan.mockResolvedValue(made);
    const save = vi.fn();
    const h = renderHook(() =>
      useRunTimetable({
        railway: RAILWAY,
        preferences: null,
        editable: true,
        saved: JSON.parse(JSON.stringify(made)),
        save,
      }),
    );
    h.result.current();
    await waitFor(() => expect(post).toHaveBeenCalled());
    expect(save).not.toHaveBeenCalled();
  });

  it("saves nothing and says so when the drawing changed while planning", async () => {
    let done: (v: unknown) => void = () => {};
    plan.mockReturnValue(new Promise((r) => (done = r)));
    const save = vi.fn();
    const h = renderHook(
      ({ railway }) => useRunTimetable({ railway, preferences: null, editable: true, saved: null, save }),
      { initialProps: { railway: RAILWAY } },
    );
    h.result.current();
    h.rerender({ railway: { ...RAILWAY } });
    done(runTimetableOf(RAILWAY, { weekday: pub(40) }, null));
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith("warning", "Service lines", expect.stringMatching(/drawing changed/)),
    );
    expect(save).not.toHaveBeenCalled();
  });

  it("stays quiet when the calculation was cancelled", async () => {
    let fail: (e: unknown) => void = () => {};
    plan.mockReturnValue(new Promise((_, r) => (fail = r)));
    void trackStep("results.step.railway", new Promise(() => {}), undefined, () =>
      fail(new Error("stopped")),
    );
    const h = renderHook(() =>
      useRunTimetable({ railway: RAILWAY, preferences: null, editable: true, saved: null, save: vi.fn() }),
    );
    h.result.current();
    cancelCalculations();
    await new Promise((r) => setTimeout(r, 0));
    expect(post).not.toHaveBeenCalled();
  });
});
