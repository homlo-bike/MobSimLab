import { describe, expect, it } from "vitest";
import { jsonEntries, RestDiffer, RestState } from "../src/features/railways/editorRest";

const big = (n: number, mark = "") =>
  Array.from({ length: n }, (_, i) => ({
    id: i,
    name: `t${i}${mark}`,
    centre: [[i, i + 0.5]],
    note: 'a "q" , ] }',
  }));

describe("the rail editor's view sent as what changed", () => {
  it("splits compact JSON into members and entries, past strings with brackets, commas and escapes", () => {
    const text = JSON.stringify({ a: [1, { b: 'x,]}\\"' }], c: "d", e: { f: [2, 3] } });
    const m = jsonEntries(text, 0, text.length);
    expect(m.map((e) => e.key)).toEqual(["a", "c", "e"]);
    expect(m.map((e) => JSON.parse(text.slice(e.from, e.to)) as unknown)).toEqual([
      [1, { b: 'x,]}\\"' }],
      "d",
      { f: [2, 3] },
    ]);
    const a = text.slice(m[0]!.from, m[0]!.to);
    expect(jsonEntries(a, 0, a.length).map((e) => a.slice(e.from, e.to))).toEqual([
      "1",
      '{"b":"x,]}\\\\\\""}',
    ]);
  });

  it("gives the page the same view as parsing it whole, build after build, sending only what changed", () => {
    const differ = new RestDiffer();
    const state = new RestState();
    const tracks = big(2000);
    const views = [
      { counts: { errors: 1 }, layers: {}, tracks, signals: big(3000, "s") },
      // One track changed, one gone, one new.
      {
        counts: { errors: 2 },
        layers: {},
        tracks: [
          ...tracks.slice(0, 5),
          { ...tracks[5]!, name: "moved" },
          ...tracks.slice(7),
          ...big(1, "new"),
        ],
        signals: big(3000, "s"),
      },
      { counts: { errors: 2 }, layers: {}, tracks: [], signals: big(3000, "s") },
    ];
    const sent: number[] = [];
    let before: Record<string, unknown> | null = null;
    for (const v of views) {
      const patch = differ.diff(JSON.stringify(v));
      sent.push(JSON.stringify(patch).length);
      const got = state.apply(JSON.parse(JSON.stringify(patch)) as typeof patch);
      expect(got).toEqual(v);
      if (before) expect(got.signals).toBe(before.signals);
      before = got;
    }
    // The second build sends the changed tracks only, not the lists again.
    expect(sent[1]).toBeLessThan(sent[0]! / 10);
  });

  it("keeps an unchanged entry as the same object, and starts again after a missed build", () => {
    const differ = new RestDiffer();
    const state = new RestState();
    const v1 = { tracks: big(3000) };
    const a = state.apply(differ.diff(JSON.stringify(v1))) as { tracks: unknown[] };
    const v2 = {
      tracks: [...v1.tracks.slice(0, 10), { ...v1.tracks[10]!, name: "x" }, ...v1.tracks.slice(11)],
    };
    const b = state.apply(differ.diff(JSON.stringify(v2))) as { tracks: unknown[] };
    expect(b.tracks[0]).toBe(a.tracks[0]);
    expect(b.tracks[10]).not.toBe(a.tracks[10]);
    differ.diff(JSON.stringify(v1));
    expect(() => state.apply(differ.diff(JSON.stringify(v2)))).toThrow();
    differ.reset();
    expect(state.apply(differ.diff(JSON.stringify(v2)))).toEqual(v2);
  });
});
