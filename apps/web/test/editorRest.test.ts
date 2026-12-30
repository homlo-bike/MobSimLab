import { describe, expect, it } from "vitest";
import { RestState } from "../src/features/railways/editorRest";

const tracks = Array.from({ length: 30 }, (_, i) => ({ id: i, name: `track "${i}" \\ ok` }));
const listed = (n: number) => Array.from({ length: n }, (_, i) => i);

describe("the rest of the railway view, sent as it changed", () => {
  it("is the view sent, member by member and entry by entry", () => {
    const state = new RestState();
    const first = state.apply(
      JSON.stringify([
        ["checks", 1, ["a"]],
        ["draft", 1, 1],
        ["tracks", 2, tracks.map(() => -1), tracks],
      ]),
    );
    expect(first).toEqual({ checks: ["a"], draft: 1, tracks });
    // Track 7 changed, track 0 is gone and a new one came at the end; the checks are the same.
    const moved = { id: 7, name: "moved" };
    const places = listed(30)
      .slice(1)
      .map((k) => (k === 7 ? -1 : k));
    const second = state.apply(
      JSON.stringify([
        ["checks", 0],
        ["draft", 1, 2],
        ["tracks", 2, [...places, -1], [moved, { id: 30, name: "new" }]],
      ]),
    ) as { checks: unknown; tracks: unknown[]; draft: number };
    expect(second.checks).toBe(first.checks);
    expect(second.draft).toBe(2);
    expect(second.tracks).toEqual([
      ...tracks.slice(1, 7),
      moved,
      ...tracks.slice(8),
      { id: 30, name: "new" },
    ]);
    expect(second.tracks[0]).toBe((first.tracks as unknown[])[1]);
    // A list the same as before is the same list.
    const third = state.apply(
      JSON.stringify([
        ["checks", 0],
        ["draft", 0],
        ["tracks", 0],
      ]),
    );
    expect(third.tracks).toBe(second.tracks);
    // Members not sent are gone.
    expect(state.apply(JSON.stringify([["draft", 0]]))).toEqual({ draft: 2 });
  });

  it("fails loudly when it was sent less than the engine thinks", () => {
    const state = new RestState();
    expect(() => state.apply(JSON.stringify([["tracks", 0]]))).toThrow(/never sent/);
    state.apply(JSON.stringify([["tracks", 1, [1]]]));
    expect(() => state.apply(JSON.stringify([["tracks", 2, [3], []]]))).toThrow(/entry 3/);
  });
});
