/**
 * The schematic layout worked out away from the page (features/schematic/away.ts): the same layout as on the page,
 * the one before shown with a dragged station at its pin while the new one is worked out, a layout already worked
 * out shown at once, and a failed engine tried once more before the error shows.
 */
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const calls: string[] = [];
const sent: string[] = [];
let answer: (() => void)[] = [];
let fail = 0;
vi.mock("../src/shell/awayCalls", async (original) => ({
  ...(await original<typeof import("../src/shell/awayCalls")>()),
  canRunAway: () => true,
}));
// The engine: each call waits until the test answers it, worked out as the worker does.
vi.mock("../src/shell/serverWorker", () => ({
  startEngine: () => {
    const w = {
      onmessage: null as ((e: MessageEvent) => void) | null,
      onerror: null as ((e: ErrorEvent) => void) | null,
      postMessage(m: { id: number; method: string; args: string[] }) {
        calls.push(m.method);
        sent.push(m.args[0]!);
        answer.push(() =>
          w.onmessage?.({
            data:
              fail > 0 && fail--
                ? { id: m.id, error: "lost" }
                : { id: m.id, out: JSON.stringify(layoutOf(JSON.parse(m.args[0]!) as LayoutAsk)) },
          } as MessageEvent),
        );
      },
      terminate() {},
    };
    return w;
  },
}));

import { useLayout } from "../src/features/schematic/away";
import { layout, type LayoutAsk, layoutOf, type Pt } from "../src/features/schematic/layout";
import type { SchematicLine, SchematicNetwork } from "../src/features/schematic/lines";

afterEach(() => {
  calls.length = 0;
  sent.length = 0;
  answer = [];
  fail = 0;
});

function line(id: string, stops: number[]): SchematicLine {
  return {
    id,
    name: id,
    mode: "tram",
    color: "#c00",
    stops,
    times: stops.map(() => null),
    paths: stops.slice(1).map(() => []),
  } as unknown as SchematicLine;
}

/** A small network of its own per test, so no layout is kept from another test. */
const network = (lat: number): SchematicNetwork => ({
  stations: [0, 1, 2, 3, 4].map((k) => ({
    key: `s${k}`,
    name: `S${k}`,
    lonlat: [36.2 + k * 0.004 + (k % 2) * 0.001, lat + k * 0.003] as [number, number],
    parts: [],
  })),
  lines: [line("tram:T1", [0, 1, 2, 3, 4])],
});
const ORIGIN: [number, number] = [36.2, 33.5];
const NO_PINS: Record<string, Pt> = {};

describe("the schematic layout away from the page", () => {
  it("is the layout worked out on the page, and is kept for the next time", async () => {
    const net = network(33.5);
    const { result } = renderHook(() => useLayout(net, ORIGIN, NO_PINS, true, 0, null));
    expect(result.current.busy).toBe(true);
    // Meanwhile the stations show on the ground.
    expect(result.current.laid.pos).toHaveLength(5);
    expect(calls).toEqual(["layout"]);
    act(() => answer.shift()!());
    await waitFor(() => expect(result.current.busy).toBe(false));
    const onPage = layout(net, ORIGIN, NO_PINS, true, 0, null);
    expect(result.current.laid).toEqual(onPage);
    // Opened again: the kept layout, without a call.
    const again = renderHook(() => useLayout(net, ORIGIN, NO_PINS, true, 0, null));
    expect(again.result.current.busy).toBe(false);
    expect(again.result.current.laid).toEqual(onPage);
    expect(calls).toEqual(["layout"]);
  });

  it("keeps the layout before with a dragged station at its pin until the new one comes", async () => {
    const net = network(33.6);
    const { result, rerender } = renderHook(({ pins }) => useLayout(net, ORIGIN, pins, true, 0, null), {
      initialProps: { pins: NO_PINS },
    });
    act(() => answer.shift()!());
    await waitFor(() => expect(result.current.busy).toBe(false));
    const before = result.current.laid;
    const pins = { s2: [5000, 7000] as Pt };
    rerender({ pins });
    expect(result.current.busy).toBe(true);
    expect(result.current.laid.pos[2]).toEqual([5000, 7000]);
    expect(result.current.laid.pos[0]).toEqual(before.pos[0]);
    expect(result.current.laid.unit).toBe(before.unit);
    // Two more drags while it works: only the last is sent once the first is done.
    const later = { s2: [5100, 7100] as Pt };
    rerender({ pins: { s2: [5050, 7050] as Pt } });
    rerender({ pins: later });
    expect(calls).toHaveLength(2);
    act(() => answer.shift()!());
    await waitFor(() => expect(calls).toHaveLength(3));
    act(() => answer.shift()!());
    await waitFor(() => expect(result.current.busy).toBe(false));
    expect(result.current.laid).toEqual(layout(net, ORIGIN, later, true, 0, null));
  });

  it("sends only what the layout reads, and asks once for an equal network made anew", async () => {
    const { result, rerender } = renderHook(({ net }) => useLayout(net, ORIGIN, NO_PINS, true, 0, null), {
      initialProps: { net: network(33.8) },
    });
    rerender({ net: network(33.8) });
    expect(calls).toHaveLength(1);
    const ask = JSON.parse(sent[0]!) as LayoutAsk;
    expect(ask.net.stations[0]).toEqual({ key: "s0", lonlat: network(33.8).stations[0]!.lonlat });
    expect(ask.net.lines).toEqual([{ stops: [0, 1, 2, 3, 4] }]);
    act(() => answer.shift()!());
    await waitFor(() => expect(result.current.busy).toBe(false));
    expect(calls).toHaveLength(1);
    expect(result.current.laid).toEqual(layout(network(33.8), ORIGIN, NO_PINS, true, 0, null));
  });

  it("tries a failed layout once more, then says why", async () => {
    const net = network(33.7);
    fail = 2;
    const { result } = renderHook(() => useLayout(net, ORIGIN, NO_PINS, true, 0, null));
    act(() => answer.shift()!());
    await waitFor(() => expect(calls).toHaveLength(2));
    act(() => answer.shift()!());
    await waitFor(() => expect(result.current.failed).not.toBeNull());
    expect(result.current.busy).toBe(false);
    expect(result.current.laid.pos).toHaveLength(5);
  });
});
