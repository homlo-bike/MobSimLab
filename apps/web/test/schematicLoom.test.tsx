import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { withCorridors } from "../src/features/schematic/corridors";
import { layout } from "../src/features/schematic/layout";
import type { SchematicLine, SchematicNetwork } from "../src/features/schematic/lines";
import { loomInput, loomPlaces } from "../src/features/schematic/loom";
import { Schematic } from "../src/features/schematic/Schematic";
import { RAILWAY, STREET_LINES } from "./fixtures/schematic";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function line(id: string, stops: number[]): SchematicLine {
  return {
    id,
    name: id,
    mode: "regional_rail",
    layer: "regional",
    color: "#123456",
    stops,
    paths: stops.slice(1).map(() => []),
  } as unknown as SchematicLine;
}

/** Stations on a line running north about 10 km apart, a stopping line and an express that passes 1 and 2. */
const NET: SchematicNetwork = withCorridors({
  stations: [0, 1, 2, 3].map((k) => ({
    key: `s${k}`,
    name: `S${k}`,
    lonlat: [36.2 + k * 0.01, 32.6 + k * 0.09] as [number, number],
    parts: [],
  })),
  lines: [line("rail:R1", [0, 1, 2, 3]), line("rail:IC", [0, 3])],
});

describe("LOOM layout", () => {
  it("sends the stations, the sections with their lines, and the stations a line passes", () => {
    const { body, input } = loomInput(NET, [36.2, 32.7], 0);
    expect(body.stations.map((s) => s.id)).toEqual(["s0", "s1", "s2", "s3"]);
    expect(body.stations[1]!.notServing).toEqual(["1"]);
    expect(body.stations[0]!.notServing).toBeUndefined();
    expect(body.edges).toHaveLength(3);
    expect(body.edges[1]).toEqual({
      from: "s1",
      to: "s2",
      lines: [
        { id: "0", color: "#123456" },
        { id: "1", color: "#123456" },
      ],
    });
    expect(loomInput(NET, [36.2, 32.7], 0).input).toBe(input);
    expect(loomInput({ ...NET, lines: NET.lines.slice(0, 1) }, [36.2, 32.7], 0).input).not.toBe(input);
  });

  it("draws LOOM's places, at the diagram's scale, when they were made for the network as it is", () => {
    const origin: [number, number] = [36.2, 32.7];
    const { input } = loomInput(NET, origin, 0);
    // LOOM put the four stations in a straight vertical line.
    const pos = { s0: [36.0, 32.0], s1: [36.0, 32.01], s2: [36.0, 32.02], s3: [36.0, 32.03] } as Record<
      string,
      [number, number]
    >;
    const base = loomPlaces(NET, { loom: { input, pos } }, origin, 0);
    expect(base).toBe(pos);
    expect(loomPlaces(NET, { loom: { input: "other", pos } }, origin, 0)).toBeNull();
    expect(loomPlaces(NET, { loom: { input, pos }, straighten: false }, origin, 0)).toBeNull();
    const quick = layout(NET, origin, {}, true, 0);
    const laid = layout(NET, origin, { s3: [5, 5] }, true, 0, base);
    expect(laid.unit).toBe(quick.unit);
    const xs = laid.pos.slice(0, 3).map((p) => p[0]);
    expect(Math.max(...xs) - Math.min(...xs)).toBeLessThan(1e-6);
    // A section is as long as the typical section on the ground; a moved station stays where it was put.
    expect(Math.abs(laid.pos[1]![1] - laid.pos[0]![1] - laid.unit)).toBeLessThan(laid.unit * 0.01);
    expect(laid.pos[3]).toEqual([5, 5]);
  });

  it("asks the server for the layout and saves it with the project", async () => {
    const answers = [
      { key: "a".repeat(32), status: "running" },
      { key: "a".repeat(32), status: "done", positions: { centraal: [4.9, 52.37] } },
    ];
    const fetch = vi.fn(async (url: string) =>
      url.startsWith("/api/schematic/layout")
        ? new Response(JSON.stringify(answers.shift()), { status: 200 })
        : new Response("{}", { status: 404 }),
    );
    vi.stubGlobal("fetch", fetch);
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const onDoc = vi.fn();
    render(
      <Schematic railway={RAILWAY} streetLines={STREET_LINES} doc={null} onDoc={onDoc} projectName="A" />,
    );
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    const calls = () => fetch.mock.calls.filter(([u]) => u.startsWith("/api/schematic/layout"));
    expect(calls()[0]).toEqual(["/api/schematic/layout", expect.objectContaining({ method: "POST" })]);
    await vi.advanceTimersByTimeAsync(2_100);
    const saved = () => onDoc.mock.calls.map(([d]) => (d as { loom?: unknown }).loom).filter(Boolean);
    await waitFor(() => expect(saved()).toHaveLength(1));
    expect(calls()[1]![0]).toBe(`/api/schematic/layout/${"a".repeat(32)}`);
    expect(saved()[0]).toEqual({ input: expect.any(String), pos: { centraal: [4.9, 52.37] } });
    vi.useRealTimers();
  });
});
