import { describe, expect, it } from "vitest";
import { RailLayers, type LayerPatch } from "../src/features/railways/editorLayers";

const line = (name: string) =>
  JSON.stringify({
    type: "Feature",
    geometry: { type: "LineString", coordinates: [[7, 50.9]] },
    properties: { name },
  });
const names = (l: RailLayers) => l.collection("tracks").features.map((f) => f.properties!.name);

/**
 * What the engine answers of the tracks layer (rail-design `view::ViewSent`): features by name, each new one
 * numbered, those gone by the numbers they were sent with.
 */
class Engine {
  private sent = new Map<string, number>();
  private next = 1;
  build(now: string[]): LayerPatch {
    const patch: LayerPatch = { layer: "tracks", reset: false, remove: [], ids: [], add: [] };
    const kept = new Map<string, number>();
    for (const n of now) {
      let id = this.sent.get(n);
      if (id === undefined) {
        id = this.next++;
        patch.ids.push(id);
        (patch.add as string[]).push(line(n));
      }
      this.sent.delete(n);
      kept.set(n, id);
    }
    patch.remove.push(...this.sent.values());
    this.sent = kept;
    return patch;
  }
}

describe("the layers of the railway being edited", () => {
  it("keeps every feature by its id and tells a map source what it missed", async () => {
    const d = new Engine();
    const l = new RailLayers();
    expect(l.since("tracks", 0)).toBeNull();
    await l.apply([d.build(["a", "b"])]);
    expect(names(l)).toEqual(["a", "b"]);
    expect(l.version("tracks")).toBe(1);
    // A source that shows nothing yet takes the whole layer.
    expect(l.since("tracks", undefined)).toBe("all");
    expect(l.since("tracks", 1)).toBeNull();
    const kept = l.collection("tracks");
    await l.apply([d.build(["a", "c"])]);
    expect(names(l).sort()).toEqual(["a", "c"]);
    expect(l.collection("tracks")).not.toBe(kept);
    expect(l.collection("tracks")).toBe(l.collection("tracks"));
    const steps = l.since("tracks", 1);
    if (!Array.isArray(steps)) throw new Error("expected the difference");
    expect(steps).toHaveLength(1);
    expect(steps[0]!.add.map((f) => f.properties!.name)).toEqual(["c"]);
    expect(steps[0]!.remove).toHaveLength(1);
    // A source too far behind takes the whole layer again.
    for (let i = 0; i < 12; i++) await l.apply([d.build([`n${i}`])]);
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
