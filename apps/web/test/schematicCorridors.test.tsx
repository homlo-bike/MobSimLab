import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { callsAt, routeOf, withCorridors } from "../src/features/schematic/corridors";
import { edgesOf } from "../src/features/schematic/layout";
import type { SchematicLine, SchematicNetwork } from "../src/features/schematic/lines";
import { linesAtStations, StationMark } from "../src/features/schematic/marks";
import { bundles, offsetPolyline, sectionStarts } from "../src/features/schematic/paths";

afterEach(cleanup);

/** A line with what the corridors and the drawing read. */
function line(id: string, stops: number[], layer: SchematicLine["layer"] = "regional"): SchematicLine {
  return {
    id,
    name: id,
    mode: "regional_rail",
    layer,
    color: "#123456",
    stops,
    paths: stops.slice(1).map(() => []),
  } as unknown as SchematicLine;
}

/** Stations on a line running north, about 10 km apart, like Daraa – Damascus. */
const NET: SchematicNetwork = {
  stations: [0, 1, 2, 3].map((k) => ({
    key: `s${k}`,
    name: `S${k}`,
    lonlat: [36.2 + k * 0.001, 32.6 + k * 0.09] as [number, number],
    parts: [],
  })),
  lines: [line("rail:R1", [0, 1, 2, 3]), line("rail:IC", [0, 3]), line("rail:S1", [2, 3])],
};

describe("shared corridors", () => {
  it("draws an express through the stations its corridor's stopping line serves, without stopping", () => {
    const net = withCorridors(NET);
    const ic = net.lines.find((l) => l.id === "rail:IC")!;
    expect(routeOf(ic)).toEqual([0, 1, 2, 3]);
    expect(routeOf(ic).map((_, k) => callsAt(ic, k))).toEqual([true, false, false, true]);
    // Its stops are kept, and there is no separate section from end to end any more.
    expect(ic.stops).toEqual([0, 3]);
    expect(edgesOf(net)).toEqual([
      [0, 1],
      [1, 2],
      [2, 3],
    ]);
  });

  it("does not share between rail and street lines, or take a long detour", () => {
    const bus = withCorridors({
      ...NET,
      lines: [line("rail:R1", [0, 1, 2, 3]), line("street:B", [0, 3], "bus")],
    });
    expect(routeOf(bus.lines[1]!)).toEqual([0, 3]);
    const far: SchematicNetwork = {
      ...NET,
      stations: NET.stations.map((s, k) => (k === 1 ? { ...s, lonlat: [37.2, 32.7] } : s)),
      lines: [line("rail:R1", [0, 1, 2]), line("rail:IC", [0, 2])],
    };
    expect(routeOf(withCorridors(far).lines[1]!)).toEqual([0, 2]);
  });

  it("puts the stopping lines together and keeps every line on its side along a corridor", () => {
    const net = withCorridors(NET);
    const b = bundles(net.lines);
    // R1 stops everywhere, S1 too, IC passes: IC runs on the outside.
    expect(b.get("2-3")).toEqual(["rail:R1", "rail:S1", "rail:IC"]);
    const starts = sectionStarts(net.lines);
    expect(starts.get("0-1")).toBe(0);
    expect(starts.get("1-2")).toBe(1);
    const pos = [0, 1, 2, 3].map((k) => [100, 400 - k * 100] as [number, number]);
    const drawn = net.lines.map((l) => ({ line: l, ...offsetPolyline(l, pos, b, 8, true, starts) }));
    // Along the straight corridor the express keeps to the same side of R1 in every section (no crossing).
    const xs = (id: string) => drawn.find((d) => d.line.id === id)!.pts.map((p) => p[0]);
    const r1 = xs("rail:R1");
    const ic = xs("rail:IC");
    expect(new Set(r1.map((x, k) => Math.sign(ic[k]! - x))).size).toBe(1);
    const hits = linesAtStations(drawn);
    expect(hits.get(1)!.map((h) => [h.line.id, h.stops])).toEqual([
      ["rail:R1", true],
      ["rail:IC", false],
    ]);
  });

  it("marks a stop of one line with a tick and a stop of several lines with a bar", () => {
    const net = withCorridors(NET);
    const pos = [0, 1, 2, 3].map((k) => [100, 400 - k * 100] as [number, number]);
    const b = bundles(net.lines);
    const starts = sectionStarts(net.lines);
    const hits = linesAtStations(
      net.lines.map((l) => ({ line: l, ...offsetPolyline(l, pos, b, 8, true, starts) })),
    );
    const one = render(
      <svg>
        <StationMark hits={hits.get(1)!} label={[1, 0]} straight />
      </svg>,
    );
    const tick = one.container.querySelectorAll("line");
    expect(tick).toHaveLength(1);
    expect(tick[0]!.getAttribute("stroke")).toBe("#123456");
    // The tick points away from the express running beside R1.
    const ic = hits.get(1)!.find((h) => h.line.id === "rail:IC")!;
    const r1 = hits.get(1)!.find((h) => h.line.id === "rail:R1")!;
    const x2 = Number(tick[0]!.getAttribute("x2"));
    expect(Math.sign(x2 - r1.p[0])).toBe(Math.sign(r1.p[0] - ic.p[0]));
    cleanup();
    const many = render(
      <svg>
        <StationMark hits={hits.get(3)!} label={[1, 0]} straight />
      </svg>,
    );
    // An ink outline and a white inside, across the three lines that end there.
    expect(many.container.querySelectorAll("line")).toHaveLength(2);
  });
});
