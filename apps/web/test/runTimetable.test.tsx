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

const {
  runTimetableKey,
  runTimetableOf,
  scenarioTimetable,
  setRunFailure,
  useRunFailure,
  withScenarioTimetable,
} = await import("../src/features/timetables/runTimetable");
const { baseTimetable, WHOLE_RAILWAY } = await import("../src/features/timetables/scenarioTimetables");
const { cancelCalculations, forgetCalcProgress, trackStep } = await import("../src/projects/calcProgress");
const { useRunTimetable } = await import("../src/workspace/useRunTimetable");
const { CalculationCancelled } = await import("../src/projects/cancelled");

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
/** The project's one scenario, as a project without scenarios has it. */
const SCN = { scenario: "default", base: "default", scenarioIds: ["default"] } as const;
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
      useRunTimetable({ railway: RAILWAY, preferences: null, editable: true, saved: null, save, ...SCN }),
    );
    h.result.current();
    await waitFor(() =>
      expect(save).toHaveBeenCalledWith({ ...made, scenario: "default", at: expect.any(String) }),
    );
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
      useRunTimetable({ railway: RAILWAY, preferences: null, editable: true, saved: null, save, ...SCN }),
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
      useRunTimetable({ railway: RAILWAY, preferences: null, editable: false, saved: null, save, ...SCN }),
    );
    viewer.result.current();
    expect(plan).not.toHaveBeenCalled();
  });

  it("keeps why it failed for the railway tool until a Run saves a timetable", async () => {
    plan.mockRejectedValue(new Error("terrain source offline"));
    const save = vi.fn();
    const h = renderHook(() => ({
      run: useRunTimetable({
        railway: RAILWAY,
        preferences: null,
        editable: true,
        saved: null,
        save,
        ...SCN,
      }),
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
        saved: JSON.parse(JSON.stringify({ ...made, scenario: "default", at: "2026-12-25T08:00:00Z" })),
        save,
        ...SCN,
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
      ({ railway }) =>
        useRunTimetable({ railway, preferences: null, editable: true, saved: null, save, ...SCN }),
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
      fail(new CalculationCancelled("the rail engine was closed")),
    );
    const h = renderHook(() =>
      useRunTimetable({
        railway: RAILWAY,
        preferences: null,
        editable: true,
        saved: null,
        save: vi.fn(),
        ...SCN,
      }),
    );
    h.result.current();
    cancelCalculations();
    await new Promise((r) => setTimeout(r, 0));
    expect(post).not.toHaveBeenCalled();
  });

  it("still says why a later Run failed after a cancelled calculation", async () => {
    void trackStep("results.step.railway", new Promise(() => {}), undefined, () => undefined);
    cancelCalculations();
    plan.mockRejectedValue(new Error("terrain source offline"));
    const h = renderHook(() =>
      useRunTimetable({
        railway: RAILWAY,
        preferences: null,
        editable: true,
        saved: null,
        save: vi.fn(),
        ...SCN,
      }),
    );
    h.result.current();
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith(
        "error",
        "Service lines",
        expect.stringMatching(/terrain source offline/),
      ),
    );
  });
});

describe("each scenario's timetable", () => {
  const made = (trips: number) => runTimetableOf(RAILWAY, { weekday: pub(trips) }, null)!;
  const ids = ["default", "s2", "s3"];

  it("keeps the latest Run of each scenario and reads the one asked for", () => {
    const one = withScenarioTimetable(null, made(10), "default", "default", ids, "2026-12-25T08:00:00Z");
    expect(one).toMatchObject({ scenario: "default", at: "2026-12-25T08:00:00Z" });
    expect(one.others).toBeUndefined();
    const two = withScenarioTimetable(one, made(20), "s2", "default", ids, "2026-12-26T08:00:00Z");
    // The latest Run stays at the top level, which the server's runs and exports read.
    expect(two.scenario).toBe("s2");
    expect(scenarioTimetable(two, "s2", "default")?.report?.lines[0]?.trips).toBe(20);
    expect(scenarioTimetable(two, "default", "default")?.report?.lines[0]?.trips).toBe(10);
    expect(scenarioTimetable(two, "default", "default")?.at).toBe("2026-12-25T08:00:00Z");
    expect(scenarioTimetable(two, "s3", "default")).toBeNull();
    // A scenario's own timetable comes back without the others'.
    expect(scenarioTimetable(two, "s2", "default")).not.toHaveProperty("others");
    // Running the first scenario again replaces its own and keeps the second's.
    const three = withScenarioTimetable(two, made(30), "default", "default", ids, "2026-12-27T08:00:00Z");
    expect(scenarioTimetable(three, "default", "default")?.report?.lines[0]?.trips).toBe(30);
    expect(scenarioTimetable(three, "s2", "default")?.report?.lines[0]?.trips).toBe(20);
    expect(Object.keys(three.others ?? {})).toEqual(["s2"]);
  });

  it("gives the same object while the document is the same", () => {
    const doc = withScenarioTimetable(
      withScenarioTimetable(null, made(10), "default", "default", ids, "2026-12-25T08:00:00Z"),
      made(20),
      "s2",
      "default",
      ids,
      "2026-12-26T08:00:00Z",
    );
    expect(scenarioTimetable(doc, "s2", "default")).toBe(scenarioTimetable(doc, "s2", "default"));
    expect(scenarioTimetable(null, "s2", "default")).toBeNull();
  });

  it("counts a timetable saved before scenarios kept their own as the base scenario's", () => {
    const old = made(10);
    expect(scenarioTimetable(old, "default", "default")).toBe(old);
    expect(scenarioTimetable(old, "s2", "default")).toBeNull();
    const next = withScenarioTimetable(old, made(20), "s2", "default", ids, "2026-12-26T08:00:00Z");
    expect(next.others?.default?.scenario).toBe("default");
    expect(next.others?.default?.at).toBeUndefined();
  });

  it("leaves out deleted scenarios, and the oldest others when too large", () => {
    let doc = withScenarioTimetable(null, made(10), "default", "default", ids, "2026-12-25T08:00:00Z");
    doc = withScenarioTimetable(doc, made(20), "s2", "default", ids, "2026-12-26T08:00:00Z");
    doc = withScenarioTimetable(doc, made(30), "s3", "default", ids, "2026-12-27T08:00:00Z");
    expect(Object.keys(doc.others ?? {}).sort()).toEqual(["default", "s2"]);
    const gone = withScenarioTimetable(
      doc,
      made(40),
      "s3",
      "default",
      ["default", "s3"],
      "2026-12-28T08:00:00Z",
    );
    expect(Object.keys(gone.others ?? {})).toEqual(["default"]);
    const one = JSON.stringify(withScenarioTimetable(null, made(40), "s3", "default", ids, "x")).length;
    const small = withScenarioTimetable(
      doc,
      made(40),
      "s3",
      "default",
      ids,
      "2026-12-28T08:00:00Z",
      one * 2.5,
    );
    // Room for two of them: the oldest other (default, 25 Dec) goes first.
    expect(Object.keys(small.others ?? {})).toEqual(["s2"]);
  });

  it("Run saves the scenario shown's and keeps the other scenarios'", async () => {
    const before = withScenarioTimetable(null, made(10), "default", "default", ids, "2026-12-25T08:00:00Z");
    plan.mockResolvedValue(made(20));
    const save = vi.fn();
    const h = renderHook(() =>
      useRunTimetable({
        railway: RAILWAY,
        preferences: null,
        editable: true,
        saved: before,
        save,
        scenario: "s2",
        base: "default",
        scenarioIds: ids,
      }),
    );
    h.result.current();
    await waitFor(() => expect(save).toHaveBeenCalled());
    const doc = save.mock.calls[0]![0];
    expect(scenarioTimetable(doc, "s2", "default")?.report?.lines[0]?.trips).toBe(20);
    expect(scenarioTimetable(doc, "default", "default")?.report?.lines[0]?.trips).toBe(10);
  });

  it("Run moves the scenario shown's timetable to the top even when it did not change", async () => {
    let doc = withScenarioTimetable(null, made(10), "default", "default", ids, "2026-12-25T08:00:00Z");
    doc = withScenarioTimetable(doc, made(20), "s2", "default", ids, "2026-12-26T08:00:00Z");
    plan.mockResolvedValue(made(10));
    const save = vi.fn();
    const h = renderHook(() =>
      useRunTimetable({
        railway: RAILWAY,
        preferences: null,
        editable: true,
        saved: doc,
        save,
        ...SCN,
        scenarioIds: ids,
      }),
    );
    h.result.current();
    await waitFor(() => expect(save).toHaveBeenCalled());
    const next = save.mock.calls[0]![0];
    expect(next.scenario).toBe("default");
    expect(scenarioTimetable(next, "s2", "default")?.report?.lines[0]?.trips).toBe(20);
  });

  it("keeps a whole-railway timetable out of every scenario, and reads ids as own keys", () => {
    const whole = withScenarioTimetable(
      null,
      made(10),
      WHOLE_RAILWAY,
      "default",
      ids,
      "2026-12-25T08:00:00Z",
    );
    expect(scenarioTimetable(whole, "default", "default")).toBeNull();
    const next = withScenarioTimetable(whole, made(20), "s2", "default", ids, "2026-12-26T08:00:00Z");
    expect(next.others).toBeUndefined();
    expect(scenarioTimetable(next, "constructor", "default")).toBeNull();
    expect(scenarioTimetable(next, "toString", "default")).toBeNull();
  });

  it("gives the server's runs the base scenario's latest Run, not the latest of any scenario", () => {
    let doc = withScenarioTimetable(null, made(10), "default", "default", ids, "2026-12-25T08:00:00Z");
    doc = withScenarioTimetable(doc, made(20), "s2", "default", ids, "2026-12-26T08:00:00Z");
    expect(baseTimetable(doc, null)?.report?.lines[0]?.trips).toBe(10);
    // The base the scenarios drawing names.
    expect(baseTimetable(doc, { base: "s2" })?.report?.lines[0]?.trips).toBe(20);
    // A timetable saved before scenarios kept their own, and a whole-railway one.
    const old = made(30);
    expect(baseTimetable(old, null)).toBe(old);
    const whole = withScenarioTimetable(
      null,
      made(40),
      WHOLE_RAILWAY,
      "default",
      ids,
      "2026-12-27T08:00:00Z",
    );
    expect(baseTimetable(whole, null)).toBeNull();
    expect(baseTimetable(null, null)).toBeNull();
  });

  it("saves nothing when the scenario shown changed while planning", async () => {
    let done: (v: unknown) => void = () => {};
    plan.mockReturnValue(new Promise((r) => (done = r)));
    const save = vi.fn();
    const h = renderHook(
      ({ scenario }) =>
        useRunTimetable({
          railway: RAILWAY,
          preferences: null,
          editable: true,
          saved: null,
          save,
          scenario,
          base: "default",
          scenarioIds: ids,
        }),
      { initialProps: { scenario: "default" } },
    );
    h.result.current();
    h.rerender({ scenario: "s2" });
    done(made(40));
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith("warning", "Service lines", expect.stringMatching(/drawing changed/)),
    );
    expect(save).not.toHaveBeenCalled();
  });
});
