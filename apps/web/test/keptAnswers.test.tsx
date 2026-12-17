import { afterEach, describe, expect, it, vi } from "vitest";
import { CachedDesigner, type Designer } from "../src/features/railways/designerCache";
import {
  answersReady,
  closeAnswers,
  forgetAnswers,
  keepAnswersFor,
  recallAnswer,
  LARGE_CHARS,
  rememberAnswer,
  SAVE_AFTER_MS,
  SAVE_MAX_LARGE,
} from "../src/projects/keptAnswers";
import type { ResultKind, ResultsApi, SavedResult } from "../src/projects/results";

/** A project's saved results in memory, counting the saves. */
function store() {
  const saved = new Map<ResultKind, SavedResult<unknown>>();
  let saves = 0;
  const api: ResultsApi = {
    load: async <T,>(kind: ResultKind) => (saved.get(kind) as SavedResult<T> | undefined) ?? null,
    save: async (kind, value, inputs) => {
      saves++;
      // As the API keeps it: JSON text read back.
      saved.set(kind, { value: JSON.parse(JSON.stringify(value)), inputs, computedAt: null });
      return null;
    },
  };
  return { api, saves: () => saves };
}

/** An engine that counts its builds and publications. */
function engine() {
  let runs = 0;
  const d: Designer = {
    build: (doc) => (runs++, JSON.stringify({ doc })),
    publish_lines: (lines, id) => (runs++, JSON.stringify({ lines, id })),
    publish_lines_with: (lines, id) => (runs++, JSON.stringify({ lines, id })),
    missing_terrain_tiles: () => "[]",
    topology: () => "{}",
  };
  return { d, runs: () => runs };
}

describe("long calculations' answers saved with the project", () => {
  afterEach(() => {
    vi.useRealTimers();
    forgetAnswers();
  });

  it("reads the railway built and its timetables back on the next visit instead of planning again", async () => {
    vi.useFakeTimers();
    const s = store();
    keepAnswersFor("p1", s.api, true);
    await answersReady();
    const one = engine();
    const a = new CachedDesigner(one.d, "v1");
    const view = a.build("railway", 0);
    const pub = a.publishLines("[lines]", "weekday");
    expect(one.runs()).toBe(2);
    await vi.advanceTimersByTimeAsync(SAVE_AFTER_MS + 1_000);
    expect(s.saves()).toBe(1);

    // The page opened again: nothing kept in memory, the project's saved answers read back.
    forgetAnswers();
    keepAnswersFor("p1", s.api, true);
    await answersReady();
    const two = engine();
    const b = new CachedDesigner(two.d, "v1");
    expect(b.build("railway", 0)).toBe(view);
    expect(b.publishLines("[lines]", "weekday")).toBe(pub);
    expect(two.runs()).toBe(0);
    // Nothing new: not saved again.
    await vi.advanceTimersByTimeAsync(SAVE_AFTER_MS + 1_000);
    expect(s.saves()).toBe(1);

    // Another engine works them out again.
    const three = engine();
    new CachedDesigner(three.d, "v2").build("railway", 0);
    expect(three.runs()).toBe(1);
  });

  it("does not save for a member who may not change the project, and saves pending answers on closing", async () => {
    vi.useFakeTimers();
    const s = store();
    keepAnswersFor("p1", s.api, false);
    rememberAnswer("k1", "v1");
    await vi.advanceTimersByTimeAsync(SAVE_AFTER_MS + 1_000);
    expect(s.saves()).toBe(0);

    keepAnswersFor("p1", s.api, true);
    rememberAnswer("k2", "v2");
    closeAnswers("p1");
    await vi.advanceTimersByTimeAsync(0);
    expect(s.saves()).toBe(1);
    forgetAnswers();
    keepAnswersFor("p1", s.api, true);
    await answersReady();
    // Both answers of the project were saved, and read back.
    expect(recallAnswer("k1")).toBe("v1");
    expect(recallAnswer("k2")).toBe("v2");
  });

  it("waits for the edits to pause before saving, and saves at once when the page is hidden", async () => {
    vi.useFakeTimers();
    const s = store();
    keepAnswersFor("p1", s.api, true);
    rememberAnswer("k1", "v1");
    await vi.advanceTimersByTimeAsync(8_000);
    rememberAnswer("k2", "v2");
    await vi.advanceTimersByTimeAsync(8_000);
    // A new answer 8 s after the one before: still none saved.
    expect(s.saves()).toBe(0);
    const state = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(0);
    expect(s.saves()).toBe(1);
    state.mockRestore();
    // Nothing waits any more: the timer was taken back.
    await vi.advanceTimersByTimeAsync(60_000);
    expect(s.saves()).toBe(1);
  });

  it("saves only the last few whole railways built, and nothing when the answers did not change", async () => {
    vi.useFakeTimers();
    const s = store();
    keepAnswersFor("p1", s.api, true);
    await answersReady();
    // Each edit of the railway builds it anew: a large answer each.
    for (let i = 0; i < SAVE_MAX_LARGE + 2; i++) rememberAnswer(`build${i}`, String(i).repeat(LARGE_CHARS));
    rememberAnswer("heights", "[1,2]");
    // One save after the edits pause, not one per answer.
    await vi.advanceTimersByTimeAsync(SAVE_AFTER_MS - 1_000);
    expect(s.saves()).toBe(0);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(s.saves()).toBe(1);

    forgetAnswers();
    keepAnswersFor("p1", s.api, true);
    await answersReady();
    // The latest builds and the small answer were kept; the older builds were not.
    expect(recallAnswer("heights")).toBe("[1,2]");
    expect(recallAnswer(`build${SAVE_MAX_LARGE + 1}`)).toBeDefined();
    expect(recallAnswer("build0")).toBeUndefined();
    // The same answers again, used in another order: not sent again.
    rememberAnswer("heights", "[1,2]");
    await vi.advanceTimersByTimeAsync(SAVE_AFTER_MS + 1_000);
    expect(s.saves()).toBe(1);
  });
});
