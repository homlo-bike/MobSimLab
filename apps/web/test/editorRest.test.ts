import { describe, expect, it } from "vitest";
import { jsonEntries, RestState, viewPieces } from "../src/features/railways/editorRest";

/** A view's text like the engine's: short members, and a long list of tracks. */
function viewText(tracks: { id: number; name: string }[], checks: string[]): string {
  const list = tracks.map((t) => ({
    ...t,
    line: Array.from({ length: 200 }, (_, i) => [t.id + i / 1000, i]),
  }));
  return JSON.stringify({ draft: 1, tracks: list, checks, layers: {}, empty: [], note: null });
}

const tracks = Array.from({ length: 30 }, (_, i) => ({ id: i, name: `track "${i}" \\ ok` }));

describe("rail view pieces", () => {
  it("finds the entries of an object and an array, past strings with escapes and brackets", () => {
    const t = JSON.stringify({ a: 'x,}"]', b: [1, [2, 3], { c: "{" }], d: null });
    expect(jsonEntries(t, 0, t.length).map((e) => [e.key, JSON.parse(t.slice(e.from, e.to))])).toEqual([
      ["a", 'x,}"]'],
      ["b", [1, [2, 3], { c: "{" }]],
      ["d", null],
    ]);
    const a = '[{"x":"]"},[],"a\\"b"]';
    expect(jsonEntries(a, 0, a.length).map((e) => JSON.parse(a.slice(e.from, e.to)))).toEqual([
      { x: "]" },
      [],
      'a"b',
    ]);
    expect(jsonEntries("[]", 0, 2)).toEqual([]);
  });

  it("gives the same view as parsing the whole text, build after build", () => {
    const state = new RestState();
    const builds = [
      viewText(tracks, ["a"]),
      viewText(tracks, ["a"]),
      viewText(
        tracks.map((t) => (t.id === 7 ? { ...t, name: "moved" } : t)),
        ["a", "b"],
      ),
      viewText(tracks.slice(3), []),
      viewText([...tracks, tracks[0]!], ["c"]),
    ];
    for (const text of builds) expect(state.apply(viewPieces(text))).toEqual(JSON.parse(text));
  });

  it("cuts only long lists into entries", () => {
    const p = viewPieces(viewText(tracks, ["a"]));
    const kinds = Object.fromEntries(
      p.members.map(([k, v]) => [k, typeof v === "string" ? "text" : v.length]),
    );
    expect(kinds).toEqual({
      draft: "text",
      tracks: 30,
      checks: "text",
      layers: "text",
      empty: "text",
      note: "text",
    });
  });

  it("keeps what did not change as the same objects, and parses what changed", () => {
    const state = new RestState();
    const a = state.apply(viewPieces(viewText(tracks, ["a"]))) as { tracks: unknown[]; checks: unknown };
    const moved = tracks.map((t) => (t.id === 7 ? { ...t, name: "moved" } : t));
    const b = state.apply(viewPieces(viewText(moved, ["a"]))) as { tracks: unknown[]; checks: unknown };
    expect(b.checks).toBe(a.checks);
    expect(b.tracks[6]).toBe(a.tracks[6]);
    expect(b.tracks[7]).not.toBe(a.tracks[7]);
    expect(b.tracks[7]).toMatchObject({ name: "moved" });
    // Only the build just before is remembered: a track back as it was two builds ago is parsed again.
    const c = state.apply(viewPieces(viewText(tracks, ["a"]))) as { tracks: unknown[] };
    expect(c.tracks[7]).toEqual(a.tracks[7]);
    expect(c.tracks[6]).toBe(a.tracks[6]);
  });
});
