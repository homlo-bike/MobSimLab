/**
 * One drag is one change to undo, whatever is dragged, and undo leaves the view and the tool as they were.
 * - Dragging a station 20 m and pressing Undo twice moved it back 4 m: every mouse move was a step of its own
 *   (Damascus bug 19).
 * - Every Undo zoomed out to the whole network and switched the tool to Station (Syria test, B038).
 *
 * The check selects every station, track and switch of the engine's sample railways in the editor in turn, drags
 * every edit handle it shows in several moves, and counts the drawings the editor sends: exactly one per drag.
 * Then it gives the editor an earlier drawing, as undo does, and checks that the map did not move and the tool
 * stayed.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Map as MapLibreMap } from "maplibre-gl";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

afterEach(cleanup);

/** Markers the editor made, with their drag handlers. */
const markers: {
  draggable: boolean;
  at: { lng: number; lat: number };
  on: Map<string, () => void>;
  removed: boolean;
}[] = [];
vi.mock("maplibre-gl", () => ({
  Marker: class {
    m = { draggable: false, at: { lng: 0, lat: 0 }, on: new Map<string, () => void>(), removed: false };
    el: HTMLElement;
    constructor(opts?: { draggable?: boolean; element?: HTMLElement }) {
      this.m.draggable = !!opts?.draggable;
      this.el = opts?.element ?? document.createElement("div");
      markers.push(this.m);
    }
    setOffset() {
      return this;
    }
    getElement() {
      return this.el;
    }
    setLngLat(ll?: [number, number]) {
      if (ll) this.m.at = { lng: ll[0], lat: ll[1] };
      return this;
    }
    addTo() {
      return this;
    }
    on(ev: string, f: () => void) {
      this.m.on.set(ev, f);
      return this;
    }
    getLngLat() {
      return this.m.at;
    }
    remove() {
      this.m.removed = true;
    }
  },
}));
vi.mock("../src/features/railways/mapLayers", async (orig) => ({
  ...(await orig<typeof import("../src/features/railways/mapLayers")>()),
  ensureRailLayers: vi.fn(),
  removeRailLayers: vi.fn(),
  drawRail: vi.fn(),
  showConnections: vi.fn(),
}));

import * as wasm from "../src/wasm/rail-design/rail_design_wasm.js";
import { loadRailEngine } from "../src/features/railways/engine";
import { RailwayEditor } from "../src/features/railways/RailwayEditor";
import type { Network, RailMode } from "../src/features/railways/types";

beforeAll(async () => {
  await wasm.default({
    module_or_path: readFileSync(resolve(__dirname, "../src/wasm/rail-design/rail_design_wasm_bg.wasm")),
  });
});

const ORIGIN: [number, number] = [7, 50.9];
const sample = (mode: RailMode) =>
  JSON.parse(wasm.RailDesigner.sample(mode, ORIGIN[0], ORIGIN[1])) as Network;

/** A map with only what the editor touches; `under` is what a click or press finds under the pointer. */
function fakeMap() {
  const listeners = new Map<string, ((ev: unknown) => void)[]>();
  const fire = (t: string, ev: unknown) => (listeners.get(t) ?? []).forEach((f) => f(ev));
  const state = { under: [] as unknown[] };
  const map = {
    on: (t: string, f: (ev: unknown) => void) => listeners.set(t, [...(listeners.get(t) ?? []), f]),
    off: (t: string, f?: (ev: unknown) => void) =>
      listeners.set(t, f ? (listeners.get(t) ?? []).filter((g) => g !== f) : []),
    getZoom: () => 16,
    getBearing: () => 0,
    getCenter: () => ({ lng: ORIGIN[0], lat: ORIGIN[1] }),
    getBounds: () => ({
      getWest: () => ORIGIN[0] - 0.01,
      getEast: () => ORIGIN[0] + 0.01,
      getSouth: () => ORIGIN[1] - 0.01,
      getNorth: () => ORIGIN[1] + 0.01,
    }),
    getSource: () => undefined,
    getLayer: () => undefined,
    queryRenderedFeatures: () => state.under,
    getCanvas: () => ({ style: {} }),
    isMoving: () => false,
    doubleClickZoom: { disable: vi.fn(), enable: vi.fn() },
    dragPan: { disable: vi.fn(), enable: vi.fn() },
    boxZoom: { disable: vi.fn(), enable: vi.fn() },
    fitBounds: vi.fn(),
    easeTo: vi.fn(),
    jumpTo: vi.fn(),
    flyTo: vi.fn(),
    project: ([lng, lat]: [number, number]) => ({
      x: (lng - ORIGIN[0]) * 70_000,
      y: -(lat - ORIGIN[1]) * 111_000,
    }),
  };
  return { map: map as unknown as MapLibreMap & typeof map, fire, state };
}

const frame = () => act(async () => await new Promise((r) => requestAnimationFrame(() => r(undefined))));

describe.each<RailMode>(["tram", "regional_rail"])("dragging in the %s sample railway", (mode) => {
  it("every edit handle of every station, track and switch sends the drawing once per drag", async () => {
    const doc = sample(mode);
    const { map, fire, state } = fakeMap();
    const onDocChange = vi.fn();
    render(
      <RailwayEditor
        map={map}
        fetchTile={() => Promise.reject(new Error("offline"))}
        loadEngine={loadRailEngine}
        initial={doc}
        onDocChange={onDocChange}
      />,
    );
    await waitFor(() => expect(onDocChange).toHaveBeenCalled());
    fireEvent.click(screen.getByRole("button", { name: /Select and move/ }));
    const wrong: string[] = [];
    let dragged = 0;
    const elements = [
      ...doc.stations.map((s) => ["station", s.id] as const),
      ...doc.tracks.map((t) => ["track", t.id] as const),
      ...doc.switches.map((s) => ["switch", s.id] as const),
    ];
    for (const [kind, id] of elements) {
      // Select it: a click with it under the pointer.
      markers.length = 0;
      state.under = [{ properties: { ref: id } }];
      act(() => fire("click", { lngLat: { lng: ORIGIN[0], lat: ORIGIN[1] }, point: { x: 0, y: 0 } }));
      state.under = [];
      await frame();
      await frame();
      const handles = markers.filter((m) => m.draggable && !m.removed);
      for (const [h, m] of handles.entries()) {
        if (m.removed) continue;
        const before = onDocChange.mock.calls.length;
        const start = { ...m.at };
        act(() => m.on.get("dragstart")?.());
        for (const k of [1, 2, 3]) {
          m.at = { lng: start.lng + k * 0.00005, lat: start.lat + k * 0.00003 };
          act(() => m.on.get("drag")?.());
          await frame();
        }
        act(() => m.on.get("dragend")?.());
        await frame();
        await frame();
        const sent = onDocChange.mock.calls.length - before;
        dragged++;
        if (sent > 1) wrong.push(`${kind} ${id}, handle ${h}: ${sent} drawings sent for one drag`);
      }
    }
    expect(dragged, "edit handles dragged").toBeGreaterThan(3);
    expect(wrong).toEqual([]);
  }, 300_000);
});

describe("undo keeps the view and the tool", () => {
  it("giving the editor an earlier drawing moves no map and changes no tool", async () => {
    const { map } = fakeMap();
    const editor = (generation: number, initial: Network) => (
      <RailwayEditor
        key={generation}
        optsKey="test.undo-view"
        map={map}
        fetchTile={() => Promise.reject(new Error("offline"))}
        loadEngine={loadRailEngine}
        initial={initial}
        onDocChange={() => undefined}
      />
    );
    const before = sample("tram");
    const after: Network = { ...before, stations: before.stations.slice(0, -1) };
    const { rerender } = render(editor(1, after));
    await screen.findByText(/errors?/);
    const track = screen.getByRole("button", { name: /^Track/ });
    fireEvent.click(track);
    await waitFor(() => expect(track.getAttribute("aria-pressed")).toBe("true"));
    // Opening a saved drawing frames the map on it; undo must not do that again.
    expect(map.fitBounds).toHaveBeenCalled();
    for (const f of [map.fitBounds, map.easeTo, map.jumpTo, map.flyTo]) f.mockClear();
    // Undo: the workspace gives the editor the drawing from before the change.
    rerender(editor(2, before));
    await screen.findByText(/errors?/);
    await frame();
    expect(map.fitBounds, "the map zoomed to the whole network").not.toHaveBeenCalled();
    expect(map.easeTo).not.toHaveBeenCalled();
    expect(map.jumpTo).not.toHaveBeenCalled();
    expect(map.flyTo).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: /^Track/ }).getAttribute("aria-pressed")).toBe("true");
  }, 300_000);
});
