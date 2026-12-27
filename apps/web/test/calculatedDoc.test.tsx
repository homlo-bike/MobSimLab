import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { calculatedKey, scenarioCalculatedName, useCalculatedDoc } from "../src/projects/calculatedDoc";
import {
  answersReady,
  forgetAnswers,
  keepAnswersFor,
  recallAnswer,
  rememberAnswer,
} from "../src/projects/keptAnswers";
import type { ResultKind, ResultsApi, SavedResult } from "../src/projects/results";

interface Doc {
  tracks: number[];
}
const empty = (d: Doc | null) => !d || !d.tracks.length;

/** A project's saved results in memory. */
function store(): ResultsApi {
  const saved = new Map<ResultKind, SavedResult<unknown>>();
  return {
    load: async <T,>(kind: ResultKind) => (saved.get(kind) as SavedResult<T> | undefined) ?? null,
    save: async (kind, value, inputs) => {
      saved.set(kind, { value: JSON.parse(JSON.stringify(value)), inputs, computedAt: null });
      return null;
    },
  };
}

const use = (live: Doc | null, wanted = true) =>
  renderHook(({ doc, on }) => useCalculatedDoc("p1", "railway", doc, true, empty, on), {
    initialProps: { doc: live, on: wanted },
  });

describe("the drawing the tabs calculate from", () => {
  afterEach(() => forgetAnswers());

  /** A project opened and calculated for the first time. */
  const calculated = async (live: Doc) => {
    const h = use(live);
    await waitFor(() => expect(h.result.current.ready).toBe(true));
    act(() => h.result.current.recalculate());
    return h;
  };

  it("waits for the planner the first time, then is the drawing as it is, kept with the project", async () => {
    keepAnswersFor("p1", store(), true);
    const h = use({ tracks: [1] });
    expect(h.result.current.ready).toBe(false);
    await waitFor(() => expect(h.result.current.ready).toBe(true));
    // Nothing was worked out from it yet: no drawing to calculate from, and nothing kept.
    expect(h.result.current).toMatchObject({ doc: null, pending: true, stale: false });
    expect(recallAnswer(calculatedKey("p1", "railway"))).toBeUndefined();
    act(() => h.result.current.recalculate());
    expect(h.result.current).toMatchObject({ doc: { tracks: [1] }, pending: false, stale: false });
    expect(recallAnswer(calculatedKey("p1", "railway"))).toBe('{"tracks":[1]}');
  });

  it("stays as last calculated after a change, marked out of date, until recalculated", async () => {
    keepAnswersFor("p1", store(), true);
    const h = await calculated({ tracks: [1] });
    h.rerender({ doc: { tracks: [1, 2] }, on: true });
    expect(h.result.current.doc).toEqual({ tracks: [1] });
    expect(h.result.current.stale).toBe(true);
    // The same object on every render while out of date, so the tabs do not calculate again.
    const shown = h.result.current.doc;
    h.rerender({ doc: { tracks: [1, 2] }, on: true });
    expect(h.result.current.doc).toBe(shown);
    // The change undone: the results are those of the drawing again.
    h.rerender({ doc: { tracks: [1] }, on: true });
    expect(h.result.current.stale).toBe(false);
    h.rerender({ doc: { tracks: [1, 2] }, on: true });
    act(() => h.result.current.recalculate());
    expect(h.result.current.doc).toEqual({ tracks: [1, 2] });
    expect(h.result.current.stale).toBe(false);
    expect(recallAnswer(calculatedKey("p1", "railway"))).toBe('{"tracks":[1,2]}');
  });

  it("goes back to the last results when a recalculation is cancelled", async () => {
    keepAnswersFor("p1", store(), true);
    const h = await calculated({ tracks: [1] });
    h.rerender({ doc: { tracks: [1, 2] }, on: true });
    act(() => h.result.current.recalculate());
    act(() => h.result.current.cancel());
    expect(h.result.current).toMatchObject({ doc: { tracks: [1] }, stale: true, pending: false });
    expect(recallAnswer(calculatedKey("p1", "railway"))).toBe('{"tracks":[1]}');
  });

  it("is not calculated again when the first calculation is cancelled", async () => {
    keepAnswersFor("p1", store(), true);
    const h = await calculated({ tracks: [1] });
    act(() => h.result.current.cancel());
    expect(h.result.current).toMatchObject({ doc: null, pending: true });
  });

  it("opens a project changed since its last calculation with the kept drawing, out of date", async () => {
    const api = store();
    keepAnswersFor("p1", api, true);
    await answersReady();
    const first = await calculated({ tracks: [1] });
    first.unmount();
    const h = use({ tracks: [1, 2, 3] });
    await waitFor(() => expect(h.result.current.ready).toBe(true));
    expect(h.result.current.doc).toEqual({ tracks: [1] });
    expect(h.result.current.stale).toBe(true);
  });

  it("has nothing to ask while nothing is drawn, and asks once something is", async () => {
    keepAnswersFor("p1", store(), true);
    const h = use({ tracks: [] });
    await waitFor(() => expect(h.result.current.ready).toBe(true));
    expect(h.result.current).toMatchObject({ doc: { tracks: [] }, pending: false, stale: false });
    h.rerender({ doc: { tracks: [7] }, on: true });
    expect(h.result.current).toMatchObject({ doc: null, pending: true });
  });

  it("does not read the project's answers before a tab that calculates shows", async () => {
    keepAnswersFor("p1", store(), true);
    const h = use({ tracks: [1] }, false);
    await act(async () => {
      await Promise.resolve();
    });
    expect(h.result.current.ready).toBe(false);
    h.rerender({ doc: { tracks: [1] }, on: true });
    await waitFor(() => expect(h.result.current.ready).toBe(true));
  });

  it("takes a change made in the tab that shows the results at once, with no way back", async () => {
    keepAnswersFor("p1", store(), true);
    const h = await calculated({ tracks: [1] });
    act(() => h.result.current.adopt({ tracks: [1, 5] }));
    h.rerender({ doc: { tracks: [1, 5] }, on: true });
    expect(h.result.current).toMatchObject({ doc: { tracks: [1, 5] }, stale: false });
    expect(recallAnswer(calculatedKey("p1", "railway"))).toBe('{"tracks":[1,5]}');
  });

  it("does not go back before a calculation that ended", async () => {
    keepAnswersFor("p1", store(), true);
    const h = await calculated({ tracks: [1] });
    h.rerender({ doc: { tracks: [1, 2] }, on: true });
    act(() => h.result.current.recalculate());
    act(() => h.result.current.settle());
    act(() => h.result.current.cancel());
    expect(h.result.current).toMatchObject({ doc: null, pending: true });
  });
  it("keeps each scenario's own, and the base scenario takes over what was kept before scenarios had their own", async () => {
    keepAnswersFor("p1", store(), true);
    await answersReady();
    rememberAnswer(calculatedKey("p1", "railway"), '{"tracks":[7]}');
    const base = scenarioCalculatedName("railway", "default");
    const other = scenarioCalculatedName("railway", "s2");
    const h = renderHook(
      ({ name, former, doc }) => useCalculatedDoc("p1", name, doc, true, empty, true, former),
      { initialProps: { name: base, former: "railway" as string | undefined, doc: { tracks: [7] } as Doc } },
    );
    await waitFor(() => expect(h.result.current.ready).toBe(true));
    expect(h.result.current).toMatchObject({ doc: { tracks: [7] }, stale: false, pending: false });
    // Another scenario has nothing calculated yet; once calculated, switching back and forth keeps both.
    h.rerender({ name: other, former: undefined, doc: { tracks: [8] } });
    await waitFor(() => expect(h.result.current.pending).toBe(true));
    act(() => h.result.current.recalculate());
    expect(recallAnswer(calculatedKey("p1", other))).toBe('{"tracks":[8]}');
    h.rerender({ name: base, former: "railway", doc: { tracks: [7] } });
    await waitFor(() => expect(h.result.current).toMatchObject({ doc: { tracks: [7] }, stale: false }));
    h.rerender({ name: other, former: undefined, doc: { tracks: [8] } });
    await waitFor(() => expect(h.result.current).toMatchObject({ doc: { tracks: [8] }, stale: false }));
  });
  it("cancels a calculation started in another scenario there, leaving the scenario shown as it is", async () => {
    keepAnswersFor("p1", store(), true);
    await answersReady();
    const a = scenarioCalculatedName("railway", "a");
    const b = scenarioCalculatedName("railway", "b");
    rememberAnswer(calculatedKey("p1", a), '{"tracks":[1]}');
    rememberAnswer(calculatedKey("p1", b), '{"tracks":[2]}');
    const h = renderHook(({ name, doc }) => useCalculatedDoc("p1", name, doc, true, empty), {
      initialProps: { name: a, doc: { tracks: [1, 9] } as Doc },
    });
    await waitFor(() => expect(h.result.current.stale).toBe(true));
    act(() => h.result.current.recalculate());
    h.rerender({ name: b, doc: { tracks: [2] } });
    await waitFor(() => expect(h.result.current).toMatchObject({ doc: { tracks: [2] }, stale: false }));
    act(() => h.result.current.cancel());
    expect(h.result.current).toMatchObject({ doc: { tracks: [2] }, stale: false, pending: false });
    expect(recallAnswer(calculatedKey("p1", a))).toBe('{"tracks":[1]}');
  });
});
