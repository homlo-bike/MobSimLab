import { describe, expect, it } from "vitest";
import { controlFeatures } from "../src/features/street-layout/layers";
import type { JunctionApproach, JunctionGeometry } from "../src/features/street-setup/lanes";
import { controlOf, defaultMain, setJunction } from "../src/features/street-setup/model";

/** A street end with every shape, looking into the junction from `dir` (degrees, 0 = from the south). */
const end = (way: number, dir: number, osm_stop = false): JunctionApproach => {
  const a = (dir * Math.PI) / 180;
  // Across: left kerb to right kerb, a quarter turn right of the heading into the junction.
  const [dx, dy] = [Math.cos(a) * 0.0001, -Math.sin(a) * 0.0001];
  return {
    way,
    across: [-dx, -dy, dx, dy],
    stop_line: [0, 0, dx, dy],
    crossing: [0, 0, 1, 0, 1, 1, 0, 1, 0, 0],
    zebra: [[0, 0, 1, 0, 1, 1, 0, 0]],
    sign: [dx, dy],
    walk_left: true,
    walk_right: true,
    osm_stop,
  };
};

const crossroads = (extra: Partial<JunctionGeometry> = {}): JunctionGeometry => ({
  ring: [0, 0, 1, 0, 1, 1, 0, 0],
  nodes: [1],
  ways: [100, 200, 300, 400],
  crossing: true,
  signals: false,
  approaches: [end(100, 90), end(200, 0), end(300, 270), end(400, 180)],
  osm_control: "none",
  osm_zebra: false,
  ...extra,
});

const kinds = (fs: unknown[]) =>
  (fs as { properties: { kind: string; icon?: string } }[]).map(
    (f) => f.properties.icon ?? f.properties.kind,
  );
const count = (fs: unknown[], k: string) => kinds(fs).filter((x) => x === k).length;
const none = () => undefined;

describe("junction controls on the map", () => {
  it("draws signal heads, stop lines and painted crossings at traffic lights", () => {
    const f = controlFeatures(crossroads(), undefined, "signals", none);
    expect(count(f, "st-sign-signal")).toBe(4);
    expect(count(f, "stop_line")).toBe(4);
    expect(count(f, "crossing_edge")).toBe(8);
    expect(count(f, "zebra")).toBe(0);
  });

  it("puts STOP signs on the minor streets of a two-way stop and give-way diamonds on its main road", () => {
    const setup = {
      nodes: [1],
      lonlat: [0, 0] as [number, number],
      control: "two_way_stop" as const,
      main: [100, 300],
    };
    const f = controlFeatures(crossroads(), setup, "two_way_stop", none);
    expect(count(f, "st-sign-stop")).toBe(2);
    expect(count(f, "st-sign-give-way")).toBe(2);
    // Only the streets that stop have a stop line.
    expect(count(f, "stop_line")).toBe(2);
  });

  it("stops every street of an all-way stop, and paints zebras where people go first", () => {
    const f = controlFeatures(crossroads({ osm_zebra: true }), undefined, "all_way_stop", none);
    expect(count(f, "st-sign-stop")).toBe(4);
    expect(count(f, "stop_line")).toBe(4);
    expect(count(f, "zebra")).toBe(4);
    // The planner can take OSM's zebras away.
    const off = { nodes: [1], lonlat: [0, 0] as [number, number], priority_crossings: false };
    expect(count(controlFeatures(crossroads({ osm_zebra: true }), off, "none", none), "zebra")).toBe(0);
  });
});

describe("junction setups", () => {
  it("keeps the lights alone of older setups and OSM's stop signs with them", () => {
    expect(controlOf({ nodes: [1], lonlat: [0, 0], signals: true }, "two_way_stop")).toBe("signals");
    expect(controlOf({ nodes: [1], lonlat: [0, 0], signals: false }, "two_way_stop")).toBe("two_way_stop");
    expect(controlOf({ nodes: [1], lonlat: [0, 0], signals: false }, "signals")).toBe("none");
    expect(controlOf(undefined, "all_way_stop")).toBe("all_way_stop");
  });

  it("sets the control with lights to match, and removes a setup left with nothing of its own", () => {
    const j = { nodes: [1], lonlat: [0, 0] as [number, number] };
    const a = setJunction([], j, { control: "two_way_stop", main: [100] });
    expect(a).toEqual([{ ...j, control: "two_way_stop", signals: false, main: [100] }]);
    const b = setJunction(a, j, { control: "signals" });
    expect(b).toEqual([{ ...j, control: "signals", signals: true }]);
    const c = setJunction(b, j, { priority_crossings: true });
    expect(c[0]).toMatchObject({ control: "signals", priority_crossings: true });
    expect(setJunction(setJunction(c, j, { control: null }), j, { priority_crossings: null })).toEqual([]);
  });

  it("keeps the people crossing an hour, and drops it when put back to the typical number", () => {
    const j = { nodes: [1], lonlat: [0, 0] as [number, number] };
    const a = setJunction([], j, { priority_crossings: true, pedestrians_per_hour: 250 });
    expect(a).toEqual([{ ...j, priority_crossings: true, pedestrians_per_hour: 250 }]);
    const b = setJunction(a, j, { priority_crossings: null });
    expect(b).toEqual([{ ...j, pedestrians_per_hour: 250 }]);
    expect(setJunction(b, j, { pedestrians_per_hour: null })).toEqual([]);
  });

  it("takes the biggest street as a two-way stop's main road, else the one that goes through or in line", () => {
    const classes: Record<number, string> = { 100: "primary", 200: "residential", 300: "residential" };
    const ends = [end(100, 90), end(200, 0), end(100, 270), end(300, 180)];
    expect(defaultMain(ends, (w) => classes[w])).toEqual([100]);
    // Four separate residential streets: the two most nearly in line.
    const four = [end(1, 90), end(2, 10), end(3, 270), end(4, 200)];
    expect(defaultMain(four, () => "residential")).toEqual([1, 3]);
    // OSM's stop signs say which streets stop.
    const mapped = [end(1, 90, true), end(2, 0), end(3, 270, true), end(4, 180)];
    expect(defaultMain(mapped, () => "residential")).toEqual([2, 4]);
  });
});
