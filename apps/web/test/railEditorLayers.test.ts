import { describe, expect, it } from "vitest";
import { LayerDiffer, RailLayers } from "../src/features/railways/editorLayers";

const line = (name: string) =>
  JSON.stringify({
    type: "Feature",
    geometry: { type: "LineString", coordinates: [[7, 50.9]] },
    properties: { name },
  });
const names = (l: RailLayers) => l.collection("tracks").features.map((f) => f.properties!.name);

describe("the layers of the railway being edited", () => {
  it("names only the features that came and went between two builds", () => {
    const d = new LayerDiffer();
    expect(d.diff("tracks", "")).toBeNull();
    const first = d.diff("tracks", [line("a"), line("b"), line("b")].join("\n"))!;
    expect(first.remove).toEqual([]);
    expect(first.add).toHaveLength(3);
    expect(new Set(first.ids).size).toBe(3);
    // The same build again: nothing to do.
    expect(d.diff("tracks", [line("a"), line("b"), line("b")].join("\n"))).toBeNull();
    // One of the two equal features goes, "a" changes; the other "b" stays as it is.
    const second = d.diff("tracks", [line("a2"), line("b")].join("\n"))!;
    expect(second.add).toEqual([line("a2")]);
    expect(second.remove).toHaveLength(2);
    expect(second.remove).toContain(first.ids[0]);
    expect(first.ids.slice(1).filter((id) => second.remove.includes(id))).toHaveLength(1);
    // Everything goes.
    const third = d.diff("tracks", "")!;
    expect(third.add).toEqual([]);
    expect(third.remove).toHaveLength(2);
  });

  it("replaces only the features of the refs a part build drew, and a whole build after it changes little", () => {
    const f = (ref: number, name: string) =>
      JSON.stringify({
        type: "Feature",
        geometry: { type: "LineString", coordinates: [[7, 50.9]] },
        properties: { name, ref },
      });
    const d = new LayerDiffer();
    const whole = d.diff("tracks", [f(1, "a"), f(2, "b"), f(3, "c")].join("\n"))!;
    // A part with tracks 2 and 3 in it, of which only 2 moved: 3 is the track 2 hangs from and stays as it was.
    const part = d.replace("tracks", new Set([2]), [f(2, "b2"), f(3, "c-in-part")].join("\n"))!;
    expect(part.add).toEqual([f(2, "b2")]);
    expect(part.remove).toEqual([whole.ids[1]]);
    // The same part again changes nothing.
    expect(d.replace("tracks", new Set([2]), f(2, "b2"))).toBeNull();
    // The whole build after it: only what the part did not draw as the whole build does.
    const after = d.diff("tracks", [f(1, "a"), f(2, "b2"), f(3, "c2")].join("\n"))!;
    expect(after.add).toEqual([f(3, "c2")]);
    expect(after.remove).toEqual([whole.ids[2]]);
  });

  it("keeps every feature by its id and tells a map source what it missed", async () => {
    const d = new LayerDiffer();
    const l = new RailLayers();
    expect(l.since("tracks", 0)).toBeNull();
    await l.apply([d.diff("tracks", [line("a"), line("b")].join("\n"))!]);
    expect(names(l)).toEqual(["a", "b"]);
    expect(l.version("tracks")).toBe(1);
    // A source that shows nothing yet takes the whole layer.
    expect(l.since("tracks", undefined)).toBe("all");
    expect(l.since("tracks", 1)).toBeNull();
    const kept = l.collection("tracks");
    await l.apply([d.diff("tracks", [line("a"), line("c")].join("\n"))!]);
    expect(names(l).sort()).toEqual(["a", "c"]);
    expect(l.collection("tracks")).not.toBe(kept);
    expect(l.collection("tracks")).toBe(l.collection("tracks"));
    const steps = l.since("tracks", 1);
    if (!Array.isArray(steps)) throw new Error("expected the difference");
    expect(steps).toHaveLength(1);
    expect(steps[0]!.add.map((f) => f.properties!.name)).toEqual(["c"]);
    expect(steps[0]!.remove).toHaveLength(1);
    // A source too far behind takes the whole layer again.
    for (let i = 0; i < 12; i++) await l.apply([d.diff("tracks", line(`n${i}`))!]);
    expect(l.since("tracks", 1)).toBe("all");
    expect(l.since("tracks", l.version("tracks") - 2)).toHaveLength(2);
    expect(l.all().platforms.features).toEqual([]);
  });

  it("replaces a layer built in the page as a whole", async () => {
    const l = new RailLayers();
    const f = (name: string) => JSON.parse(line(name)) as never;
    await l.apply([{ layer: "tracks", reset: true, remove: [], ids: [1, 2], add: [f("a"), f("b")] }]);
    await l.apply([{ layer: "tracks", reset: true, remove: [], ids: [3], add: [f("c")] }]);
    expect(names(l)).toEqual(["c"]);
    const steps = l.since("tracks", 1);
    if (!Array.isArray(steps)) throw new Error("expected the difference");
    expect(steps[0]!.remove).toEqual([1, 2]);
  });
});
