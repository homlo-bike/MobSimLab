import { describe, expect, it } from "vitest";
import { sideBySide, sideOffset } from "../src/map/sideBySide";

describe("lines side by side", () => {
  const a: [number, number] = [7, 50];
  const b: [number, number] = [7.001, 50];
  const c: [number, number] = [7.002, 50];
  const d: [number, number] = [7.003, 50.001];

  it("leaves a line nobody shares where it is", () => {
    expect(sideBySide([{ coords: [a, b, c], group: "1", props: {} }])).toEqual([
      { coords: [a, b, c], props: {}, off: 0 },
    ]);
  });

  it("puts two lines on one stretch apart, and each back in place where it runs alone", () => {
    const runs = sideBySide([
      { coords: [a, b, c], group: "1", props: { n: 1 } },
      { coords: [a, b, c, d], group: "2", props: { n: 2 } },
    ]);
    expect(runs.map((r) => [r.props.n, r.off, r.coords.length])).toEqual([
      [1, -0.5, 3],
      [2, 0.5, 3],
      [2, 0, 2],
    ]);
  });

  it("keeps each line on its side whichever way it runs", () => {
    // Line 2 runs the other way: its slot is turned round, so `line-offset` (right of travel) still puts it on
    // the other side of line 1.
    const runs = sideBySide([
      { coords: [a, b, c], group: "1", props: {} },
      { coords: [c, b, a], group: "2", props: {} },
    ]);
    expect(runs.map((r) => r.off)).toEqual([-0.5, -0.5]);
  });

  it("does not move a line apart from itself", () => {
    const runs = sideBySide([
      { coords: [a, b], group: "1", props: {} },
      { coords: [b, a], group: "1", props: {} },
    ]);
    expect(runs.map((r) => r.off)).toEqual([0, 0]);
  });

  it("adds the slot to the layer's own offset, inside a zoom curve", () => {
    expect(sideOffset(4)).toEqual(["*", ["coalesce", ["get", "off"], 0], 4]);
    expect(sideOffset(7, ["interpolate", ["linear"], ["zoom"], 15, 3, 17, 0])).toEqual([
      "interpolate",
      ["linear"],
      ["zoom"],
      15,
      ["+", 3, ["*", ["coalesce", ["get", "off"], 0], 7]],
      17,
      ["+", 0, ["*", ["coalesce", ["get", "off"], 0], 7]],
    ]);
  });
});
