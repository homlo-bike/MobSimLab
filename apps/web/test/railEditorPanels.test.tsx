import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Map as MapLibreMap } from "maplibre-gl";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * Safety tests for the railway editor's map clicks (one per tool) and its two panels, the railway panel and the
 * service lines panel. They pin what the planner sees today, so moving the code into smaller parts changes nothing.
 */

afterEach(cleanup);

vi.mock("maplibre-gl", () => ({
  Marker: class {
    at = { lng: 0, lat: 0 };
    el: HTMLElement | undefined;
    constructor(opts?: { element?: HTMLElement }) {
      this.el = opts?.element;
    }
    setLngLat(ll?: [number, number]) {
      if (ll) this.at = { lng: ll[0], lat: ll[1] };
      return this;
    }
    addTo() {
      return this;
    }
    on() {
      return this;
    }
    getLngLat() {
      return this.at;
    }
    setOffset() {
      return this;
    }
    getElement() {
      return this.el ?? document.createElement("div");
    }
    remove() {}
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
import { emptyNetwork, newTrack } from "../src/features/railways/doc";
import { loadRailEngine } from "../src/features/railways/engine";
import { RailwayEditor } from "../src/features/railways/RailwayEditor";
import { addLine } from "../src/features/railways/serviceLines";
import type { Network, RailEngine, RailMode } from "../src/features/railways/types";
import { consoleText, withConsole } from "./console";

beforeAll(async () => {
  const file = resolve(__dirname, "../src/wasm/rail-design/rail_design_wasm_bg.wasm");
  await wasm.default({ module_or_path: readFileSync(file) });
});

const ORIGIN: [number, number] = [7, 50.9];

function sample(mode: RailMode): Network {
  return JSON.parse(wasm.RailDesigner.sample(mode, ORIGIN[0], ORIGIN[1])) as Network;
}

/** A single storage track along the x axis through the origin, 800 m long. */
function lineAcross(mode: RailMode): Network {
  const net = emptyNetwork(mode, ORIGIN);
  const t = newTrack(
    net,
    { type: "free", x: -400, y: 0 },
    { tracks: 1, level: "street", power: "auto", use: "storage" },
  );
  return { ...net, tracks: [{ ...t, end: { type: "free", x: 400, y: 0 } }] };
}

/** A map with only what the editor touches; `under` is what a click or hover finds rendered there. */
function fakeMap() {
  const listeners = new Map<string, ((ev: unknown) => void)[]>();
  const under: { refs: number[] } = { refs: [] };
  const canvas = { style: {} as CSSStyleDeclaration };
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
    getLayer: () => ({}),
    setPaintProperty: () => {},
    queryRenderedFeatures: (_box: unknown, o?: { layers?: string[] }) =>
      o?.layers?.some((l) => l.startsWith("rd-issues"))
        ? []
        : under.refs.map((ref) => ({ properties: { ref } })),
    getCanvas: () => canvas,
    isMoving: () => false,
    doubleClickZoom: { disable: vi.fn(), enable: vi.fn() },
    dragPan: { disable: vi.fn(), enable: vi.fn() },
    boxZoom: { disable: vi.fn(), enable: vi.fn() },
    fitBounds: vi.fn(),
    easeTo: vi.fn(),
    // About a pixel a metre around the origin.
    project: ([lng, lat]: [number, number]) => ({
      x: (lng - ORIGIN[0]) * 70_000,
      y: -(lat - ORIGIN[1]) * 111_000,
    }),
  };
  const fire = (t: string, ev: unknown) => (listeners.get(t) ?? []).forEach((f) => f(ev));
  return { map: map as unknown as MapLibreMap, fire, under };
}

/** Open the editor on a drawing; the latest drawing it reports is in `doc()`. */
async function opened(initial: Network | null) {
  let engine: RailEngine | null = null;
  let latest: Network | null = initial;
  const { map, fire, under } = fakeMap();
  render(
    withConsole(
      <RailwayEditor
        map={map}
        fetchTile={() => Promise.reject(new Error("offline"))}
        initial={initial}
        onDocChange={(d) => (latest = d)}
        loadEngine={async () => (engine = await loadRailEngine())}
      />,
    ),
  );
  await waitFor(() => expect(engine).not.toBeNull());
  if (initial) await screen.findByText(/\d+ errors?/);
  const e = () => engine!;
  /** The point at local metres `x`, `y` of the drawing, found by stepping onto it with the engine's own projection. */
  const lonLatAt = (x: number, y: number): [number, number] => {
    let ll: [number, number] = [ORIGIN[0], ORIGIN[1]];
    for (let i = 0; i < 4; i++) {
      const [lx, ly] = e().toLocal(ORIGIN, ll);
      ll = [ll[0] + (x - lx) / (111_320 * Math.cos((ORIGIN[1] * Math.PI) / 180)), ll[1] + (y - ly) / 111_320];
    }
    return ll;
  };
  /** A click at a point given in the drawing's local metres. */
  const clickAt = (x: number, y: number, extra: { shiftKey?: boolean } = {}) => {
    const [lng, lat] = lonLatAt(x, y);
    act(() =>
      fire("click", {
        lngLat: { lng, lat },
        point: map.project([lng, lat]),
        originalEvent: { detail: 1, shiftKey: !!extra.shiftKey },
      }),
    );
  };
  const tool = (name: RegExp) => fireEvent.click(screen.getByRole("button", { name }));
  return { map, fire, under, engine: e, doc: () => latest!, clickAt, tool, lonLatAt };
}

/** The railway panel, its element ids replaced by their order so the markup compares across renders. */
function panelMarkup(): string {
  const panel = screen.getByRole("heading", { name: "Railway", level: 2 }).parentElement!;
  const ids = new Map<string, string>();
  const named = (id: string) => {
    if (!ids.has(id)) ids.set(id, `id${ids.size}`);
    return ids.get(id)!;
  };
  return panel.outerHTML.replace(
    /(id|for|aria-labelledby|aria-describedby|aria-controls)="([^"]*)"/g,
    (_m, a, v) =>
      `${a}="${String(v)
        .split(" ")
        .map((x) => (/[:«»]|^_r_/.test(x) ? named(x) : x))
        .join(" ")}"`,
  );
}

describe("map clicks, one per tool", () => {
  it("line: says to click a station, and refuses the last stop or an earlier one again", async () => {
    const { tool, engine, clickAt, doc } = await opened(sample("metro"));
    tool(/Create service line/);
    await screen.findByText("Service lines · 1");
    clickAt(5000, 5000);
    await waitFor(() => expect(consoleText()).toMatch(/Click a station to add it to the line/));
    const v = engine().build(doc(), null);
    const local = (id: number) => engine().toLocal(ORIGIN, v.stations.find((s) => s.id === id)!.lonlat);
    const [a, b] = [doc().stations[0]!, doc().stations[1]!];
    clickAt(...local(a.id));
    await waitFor(() => expect(screen.getByRole("list", { name: "Stops" }).children).toHaveLength(1));
    expect(consoleText()).toMatch(new RegExp(`${a.name} is the first stop`));
    clickAt(...local(a.id));
    await waitFor(() => expect(consoleText()).toMatch(new RegExp(`${a.name} is the last stop already`)));
    clickAt(...local(b.id));
    await waitFor(() => expect(screen.getByRole("list", { name: "Stops" }).children).toHaveLength(2));
    clickAt(...local(a.id));
    await waitFor(() =>
      expect(consoleText()).toMatch(new RegExp(`${a.name} is a stop of this line already`)),
    );
    expect(screen.getByRole("list", { name: "Stops" }).children).toHaveLength(2);
  });

  it("station: dropped on a track, it sits on the track, which runs through it, and is selected", async () => {
    const { tool, clickAt, doc } = await opened(lineAcross("tram"));
    tool(/^Station/);
    clickAt(0, 0);
    await waitFor(() =>
      expect(consoleText()).toMatch(/The station is on the track, which now runs through it/),
    );
    expect(doc().stations).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Back" })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Select and move/ }).getAttribute("aria-pressed")).toBe("true");
  });

  it("station: away from any track, it is placed where clicked and named", async () => {
    const { clickAt, doc, tool } = await opened(null);
    tool(/^Station/);
    clickAt(0, 0);
    expect(await screen.findByDisplayValue("Riverside")).toBeTruthy();
    expect(doc().stations).toHaveLength(1);
    expect(doc().tracks).toHaveLength(0);
  });

  it("track: starts with a click, adds a point and ends on a track end", async () => {
    const { tool, clickAt, doc, fire, lonLatAt } = await opened(lineAcross("tram"));
    tool(/^Track/);
    clickAt(-400, 300);
    await screen.findByText("Drawing track");
    clickAt(0, 300);
    clickAt(400, 300);
    const [lng, lat] = lonLatAt(400, 300);
    act(() => fire("dblclick", { lngLat: { lng, lat }, point: { x: 0, y: 0 }, preventDefault: () => {} }));
    await waitFor(() => expect(doc().tracks).toHaveLength(2));
    expect(screen.getByRole("button", { name: /^Track/ }).getAttribute("aria-pressed")).toBe("true");
  });

  it("turnout: a click on a track places a turnout there", async () => {
    const { tool, clickAt, doc } = await opened(lineAcross("tram"));
    tool(/Turnout/);
    clickAt(0, 0);
    await waitFor(() => expect(doc().switches).toHaveLength(1));
  });

  it("changeover: only on a track end, and the new one is selected", async () => {
    const { tool, clickAt, doc } = await opened(lineAcross("tram"));
    tool(/System changeover/);
    clickAt(0, 300);
    await waitFor(() => expect(consoleText()).toMatch(/Click a track end to place a system changeover/));
    expect(doc().changeovers ?? []).toHaveLength(0);
    clickAt(400, 0);
    await waitFor(() => expect(doc().changeovers ?? []).toHaveLength(1));
    expect(screen.getByRole("button", { name: "Back" })).toBeTruthy();
  });

  it("signal: off the track it says where to click", async () => {
    const { tool, clickAt, doc } = await opened(lineAcross("tram"));
    tool(/^Signal/);
    clickAt(0, 2000);
    await waitFor(() => expect(consoleText()).toMatch(/Click on a track, station track or switch leg/));
    expect(doc().signals ?? []).toHaveLength(0);
  });

  it("split: off the track it says so beside the click; on it the track is split and Select comes back", async () => {
    const { tool, clickAt, doc } = await opened(lineAcross("tram"));
    tool(/Split track/);
    clickAt(0, 2000);
    await waitFor(() => expect(consoleText()).toMatch(/Click on a track to split it/));
    expect(doc().tracks).toHaveLength(1);
    clickAt(0, 0);
    await waitFor(() => expect(doc().tracks).toHaveLength(2));
    expect(screen.getByRole("button", { name: /Select and move/ }).getAttribute("aria-pressed")).toBe("true");
  });

  it("select: picks what is under the click, Shift adds to it, and a click on nothing puts it down", async () => {
    const net = sample("regional_rail");
    const { tool, clickAt, under } = await opened(net);
    tool(/Select and move/);
    const [t1, t2] = [net.tracks[0]!.id, net.tracks[1]!.id];
    under.refs = [t1];
    clickAt(0, 0);
    expect(await screen.findByRole("button", { name: "Back" })).toBeTruthy();
    under.refs = [t2];
    clickAt(0, 0, { shiftKey: true });
    await screen.findByText("Tracks selected: 2");
    under.refs = [];
    clickAt(0, 0);
    await waitFor(() => expect(screen.queryByRole("button", { name: "Back" })).toBeNull());
  });
});

describe("railway panel parts", () => {
  it("shows each placing tool's settings", async () => {
    const { tool } = await opened(sample("regional_rail"));
    for (const [name, title] of [
      [/^Station/, "New station"],
      [/^Track/, "New track"],
      [/Turnout/, "New turnout"],
      [/Crossover/, "New crossover"],
    ] as const) {
      tool(name);
      expect(screen.getByText(title)).toBeTruthy();
      expect(panelMarkup()).toMatchSnapshot(title);
    }
    tool(/^Signal/);
    expect(panelMarkup()).toMatchSnapshot("signal tool");
  });

  it("shows the network with its lists and checks when nothing is selected", async () => {
    const { tool } = await opened(sample("regional_rail"));
    tool(/Select and move/);
    await screen.findByRole("list", { name: "Switches" });
    expect(panelMarkup()).toMatchSnapshot();
  });

  it("shows the selected element's own part, for each kind", async () => {
    const net = sample("regional_rail");
    const { tool, clickAt, under } = await opened(net);
    tool(/Select and move/);
    const pick = async (refs: number[], label: string, shiftKey = false) => {
      under.refs = refs;
      clickAt(0, 0, { shiftKey });
      await screen.findByRole("button", { name: "Back" });
      expect(panelMarkup()).toMatchSnapshot(label);
    };
    const back = () => fireEvent.click(screen.getByRole("button", { name: "Back" }));
    await pick([net.stations[0]!.id], "station");
    back();
    await pick([net.tracks[0]!.id], "track");
    await pick([net.tracks[1]!.id], "two tracks", true);
    back();
    await pick([net.switches[0]!.id], "switch");
    back();
  });
});

describe("service lines panel parts", () => {
  it("lists the lines, and opens a line's details with its stops, times and platform access", async () => {
    const [net] = addLine(sample("metro"), 115);
    const { tool } = await opened(net);
    tool(/Select and move/);
    const list = await screen.findByText("Service lines · 1");
    expect(list).toBeTruthy();
    expect(panelMarkup()).toMatchSnapshot("list");
    fireEvent.click(screen.getByRole("button", { name: /M1/, expanded: false }));
    expect(await screen.findByLabelText("Line name")).toBeTruthy();
    expect(screen.getByRole("list", { name: "Stops" }).children).toHaveLength(2);
    expect(panelMarkup()).toMatchSnapshot("line open");
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(screen.queryByLabelText("Line name")).toBeNull());
  });
});
