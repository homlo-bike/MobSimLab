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

const { runTimetableKey, runTimetableOf } = await import("../src/features/timetables/runTimetable");
const { useRunTimetable } = await import("../src/workspace/useRunTimetable");

afterEach(() => {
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
      useRunTimetable({ railway: RAILWAY, preferences: null, editable: true, save }),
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
      useRunTimetable({ railway: RAILWAY, preferences: null, editable: true, save }),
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
      useRunTimetable({ railway: RAILWAY, preferences: null, editable: false, save }),
    );
    viewer.result.current();
    expect(plan).not.toHaveBeenCalled();
  });
});
