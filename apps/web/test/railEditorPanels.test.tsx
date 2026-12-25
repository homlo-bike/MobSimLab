import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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
import { addStation, emptyNetwork, newTrack } from "../src/features/railways/doc";
import { loadRailEngine } from "../src/features/railways/engine";
import { RailwayEditor } from "../src/features/railways/RailwayEditor";
import { addLine, updateLine } from "../src/features/railways/serviceLines";
import type { Network, RailEngine, RailMode } from "../src/features/railways/types";
import { consoleText, withConsole } from "./console";
import { type CheckGroup, ChecksProvider, useCheckGroups } from "../src/shell/checks";
import type { ReactElement } from "react";

beforeAll(async () => {
  const file = resolve(__dirname, "../src/wasm/rail-design/rail_design_wasm_bg.wasm");
  await wasm.default({ module_or_path: readFileSync(file) });
});

const ORIGIN: [number, number] = [7, 50.9];

function sample(mode: RailMode): Network {
  return JSON.parse(wasm.RailDesigner.sample(mode, ORIGIN[0], ORIGIN[1])) as Network;
}

/** A single storage track along the x axis through the origin, 800 m long. */
function lineAcross(mode: RailMode, use: "storage" | "running" = "storage"): Network {
  const net = emptyNetwork(mode, ORIGIN);
  const t = newTrack(
    net,
    { type: "free", x: -400, y: 0 },
    { tracks: 1, level: "street", power: "auto", use },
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

/** Open the editor on a drawing, inside `wrap` when given; the latest drawing it reports is in `doc()`. */
async function opened(initial: Network | null, wrap?: (ui: ReactElement) => ReactElement) {
  let engine: RailEngine | null = null;
  let latest: Network | null = initial;
  const { map, fire, under } = fakeMap();
  const ui = withConsole(
    <RailwayEditor
      map={map}
      fetchTile={() => Promise.reject(new Error("offline"))}
      initial={initial}
      onDocChange={(d) => (latest = d)}
      loadEngine={async () => (engine = await loadRailEngine())}
    />,
  );
  render(wrap ? wrap(ui) : ui);
  await waitFor(() => expect(engine).not.toBeNull());
  // In a project (a checks list around it) the panel lists no checks of its own.
  if (initial && !wrap) await screen.findByText(/\d+ errors?/);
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
  // Files served from the checkout (vehicle side views) are named from its root, which differs between machines.
  const root = resolve(__dirname, "../../..");
  return panel.outerHTML
    .split(root)
    .join("<root>")
    .replace(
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

  it("line: refuses a station trains cannot reach from the last stop", async () => {
    const [net] = addStation(sample("metro"), [3000, 3000], {
      level: "street",
      sides: 2,
      islands: 0,
      platformLength: 120,
      name: "Faraway",
    });
    const { tool, engine, clickAt, doc } = await opened(net);
    tool(/Create service line/);
    await screen.findByText("Service lines · 1");
    const v = engine().build(doc(), null);
    const local = (name: string) => {
      const id = doc().stations.find((s) => s.name === name)!.id;
      return engine().toLocal(ORIGIN, v.stations.find((s) => s.id === id)!.lonlat);
    };
    clickAt(...local(doc().stations[0]!.name));
    await waitFor(() => expect(screen.getByRole("list", { name: "Stops" }).children).toHaveLength(1));
    clickAt(...local("Faraway"));
    await waitFor(() => expect(consoleText()).toMatch(/Faraway/));
    expect(screen.getByRole("list", { name: "Stops" }).children).toHaveLength(1);
  });

  it("station: dropped on a track, it sits on the track, which runs through it, and is selected", async () => {
    const { tool, clickAt, doc } = await opened(lineAcross("tram"));
    tool(/^Station/);
    clickAt(0, 0);
    await waitFor(() =>
      expect(consoleText()).toMatch(/The station is on the track, which now runs through it/),
    );
    // The drawing reaches the page a render after the note.
    await waitFor(() => expect(doc().stations).toHaveLength(1));
    // The track is split at the station: one half ends at it, the other starts there.
    const st = doc().stations[0]!.id;
    expect(doc().tracks).toHaveLength(2);
    expect(
      doc().tracks.map(
        (t) => [t.start, t.end].filter((a) => a?.type === "station" && a.station === st).length,
      ),
    ).toEqual([1, 1]);
    expect(screen.getByRole("button", { name: "Back" })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Select and move/ }).getAttribute("aria-pressed")).toBe("true");
  });

  it("station: away from any track, it is placed where clicked and named", async () => {
    const { clickAt, doc, tool } = await opened(null);
    tool(/^Station/);
    clickAt(0, 0);
    expect(await screen.findByDisplayValue("Riverside")).toBeTruthy();
    // The drawing reaches the page a render after the note.
    await waitFor(() => expect(doc().stations).toHaveLength(1));
    expect(doc().tracks).toHaveLength(0);
  });

  it("track: starts with a click, adds points, and a double-click ends it there", async () => {
    const { tool, clickAt, doc, fire, lonLatAt } = await opened(lineAcross("tram"));
    tool(/^Track/);
    clickAt(-400, 300);
    await screen.findByText("Drawing track");
    clickAt(0, 300);
    clickAt(400, 300);
    const [lng, lat] = lonLatAt(400, 300);
    act(() => fire("dblclick", { lngLat: { lng, lat }, point: { x: 0, y: 0 }, preventDefault: () => {} }));
    await waitFor(() => expect(doc().tracks).toHaveLength(2));
    expect(doc().tracks[1]!.start).toMatchObject({
      type: "free",
      x: expect.closeTo(-400, 0),
      y: expect.closeTo(300, 0),
    });
    expect(screen.getByRole("button", { name: /^Track/ }).getAttribute("aria-pressed")).toBe("true");
  });

  it("track: a click on a track end ends the track there, joined to it", async () => {
    const { tool, clickAt, doc } = await opened(lineAcross("tram"));
    tool(/^Track/);
    fireEvent.click(screen.getAllByRole("radio", { name: "Single" })[0]!);
    clickAt(0, 300);
    await screen.findByText("Drawing track");
    clickAt(400, 0);
    await waitFor(() => expect(doc().tracks).toHaveLength(2));
    expect(doc().tracks[1]!.end).toMatchObject({
      type: "free",
      x: expect.closeTo(400, 0),
      y: expect.closeTo(0, 0),
    });
    await waitFor(() => expect(screen.queryByText("Drawing track")).toBeNull());
  });

  it("track: a first click on a track end starts the track there", async () => {
    const { tool, clickAt, doc, fire, lonLatAt } = await opened(lineAcross("tram"));
    tool(/^Track/);
    fireEvent.click(screen.getAllByRole("radio", { name: "Single" })[0]!);
    clickAt(-400, 0);
    await screen.findByText("Drawing track");
    clickAt(-400, 300);
    clickAt(-400, 600);
    const [lng, lat] = lonLatAt(-400, 600);
    act(() => fire("dblclick", { lngLat: { lng, lat }, point: { x: 0, y: 0 }, preventDefault: () => {} }));
    await waitFor(() => expect(doc().tracks).toHaveLength(2));
    expect(doc().tracks[1]!.start).toMatchObject({
      type: "free",
      x: expect.closeTo(-400, 0),
      y: expect.closeTo(0, 0),
    });
  });

  it("track: ended on a drawn track's side, a turnout there takes its end", async () => {
    const { tool, clickAt, doc } = await opened(lineAcross("tram", "running"));
    tool(/^Track/);
    fireEvent.click(screen.getAllByRole("radio", { name: "Single" })[0]!);
    clickAt(150, 300);
    await screen.findByText("Drawing track");
    clickAt(0, 0);
    await waitFor(() => expect(doc().switches).toHaveLength(1));
    const sw = doc().switches[0]!;
    expect(sw).toMatchObject({ kind: "turnout", track: doc().tracks[0]!.id });
    expect(doc().tracks[1]!.end).toEqual({ type: "switch", switch: sw.id, leg: 0 });
    expect(consoleText()).toMatch(/turnout/i);
  });

  it("track: a double track ended on a single track's side merges into a short single track to the turnout", async () => {
    const { tool, clickAt, doc } = await opened(lineAcross("tram", "running"));
    tool(/^Track/);
    fireEvent.click(screen.getAllByRole("radio", { name: "Double" })[0]!);
    clickAt(0, 600);
    await screen.findByText("Drawing track");
    clickAt(0, 0);
    await waitFor(() => expect(doc().switches.length).toBeGreaterThanOrEqual(2));
    const kinds = doc()
      .switches.map((x) => x.kind)
      .sort();
    expect(kinds).toContain("turnout");
    expect(doc().tracks.length).toBe(3);
    expect(doc().tracks.some((t) => t.tracks === 2)).toBe(true);
  });

  it("track: a single track from a station's two-track point leaves a short double track that merges into it", async () => {
    const [net] = addStation(emptyNetwork("tram", ORIGIN), [0, 0], {
      level: "street",
      sides: 2,
      islands: 0,
      platformLength: 40,
      name: "Old Town",
    });
    const { tool, doc, engine, fire, map } = await opened(net);
    tool(/^Track/);
    fireEvent.click(screen.getAllByRole("radio", { name: "Single" })[0]!);
    const v = engine().build(doc(), null);
    const two = v.connections.find((c) => c.anchor.type === "station" && c.anchor.tracks.length === 2)!;
    const [lng, lat] = two.lonlat;
    act(() =>
      fire("click", { lngLat: { lng, lat }, point: map.project([lng, lat]), originalEvent: { detail: 1 } }),
    );
    await screen.findByText("Drawing track");
    await waitFor(() => expect(doc().tracks).toHaveLength(1));
    expect(doc().tracks[0]!.tracks).toBe(2);
    expect(doc().switches).toHaveLength(1);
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

  it("signal: a click on a track places the planner's main signal there, selected", async () => {
    const { tool, clickAt, doc } = await opened(lineAcross("tram", "running"));
    tool(/^Signal/);
    clickAt(0, 0);
    await waitFor(() => expect(doc().signals ?? []).toHaveLength(1));
    expect(doc().signals![0]).toMatchObject({ kind: "main" });
    expect(await screen.findByRole("button", { name: /Turn round/ })).toBeTruthy();
  });

  it("crossover: a click on a double track places a crossover there, selected; scissors when ticked", async () => {
    const net = emptyNetwork("tram", ORIGIN);
    const t = newTrack(
      net,
      { type: "free", x: -600, y: 0 },
      { tracks: 2, level: "street", power: "auto", use: "running" },
    );
    const { tool, clickAt, doc } = await opened({
      ...net,
      tracks: [{ ...t, end: { type: "free", x: 600, y: 0 } }],
    });
    tool(/Crossover/);
    clickAt(0, 0);
    await waitFor(() => expect(doc().switches).toHaveLength(1));
    expect(doc().switches[0]).toMatchObject({ kind: "crossover", track: t.id });
    expect(screen.getByRole("button", { name: "Back" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    tool(/Crossover/);
    fireEvent.click(screen.getByRole("checkbox", { name: "Scissors crossover" }));
    clickAt(-300, 0);
    await waitFor(() => expect(doc().switches).toHaveLength(2));
    expect(doc().switches[1]).toMatchObject({ kind: "scissors" });
  });

  it("turnout: on a double track with Double junction ticked, a double junction", async () => {
    const net = emptyNetwork("tram", ORIGIN);
    const t = newTrack(
      net,
      { type: "free", x: -600, y: 0 },
      { tracks: 2, level: "street", power: "auto", use: "running" },
    );
    const { tool, clickAt, doc } = await opened({
      ...net,
      tracks: [{ ...t, end: { type: "free", x: 600, y: 0 } }],
    });
    tool(/Turnout/);
    fireEvent.click(screen.getByRole("checkbox", { name: "Double junction" }));
    clickAt(0, 0);
    await waitFor(() => expect(doc().switches).toHaveLength(1));
    expect(doc().switches[0]).toMatchObject({ kind: "double_junction" });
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

describe("railway panel settings and fixes at work", () => {
  it("places the next station at the level and with the platforms chosen", async () => {
    const { tool, clickAt, doc } = await opened(null);
    tool(/^Station/);
    const levels = screen.getByRole("radiogroup", { name: "Station level" });
    fireEvent.click(within(levels).getByRole("radio", { name: "+1" }));
    fireEvent.change(screen.getByRole("spinbutton", { name: "Island platforms" }), {
      target: { value: "2" },
    });
    clickAt(0, 0);
    await waitFor(() => expect(doc().stations).toHaveLength(1));
    expect(doc().stations[0]).toMatchObject({ level: "elevated" });
    expect(doc().stations[0]!.island_platforms).toBe(2);
  });

  it("draws the next track with the number of tracks and level chosen, and Finish and Cancel do what they say", async () => {
    const { tool, clickAt, doc } = await opened(lineAcross("tram"));
    tool(/^Track/);
    fireEvent.click(screen.getAllByRole("radio", { name: "Double" })[0]!);
    fireEvent.click(
      within(screen.getByRole("radiogroup", { name: "Level" })).getByRole("radio", { name: "+1" }),
    );
    fireEvent.change(screen.getByRole("combobox", { name: "Electrification" }), {
      target: { value: "third_rail" },
    });
    clickAt(-400, 400);
    await screen.findByText("Drawing track");
    clickAt(0, 400);
    fireEvent.click(screen.getByRole("button", { name: "Finish (Enter)" }));
    await waitFor(() => expect(doc().tracks).toHaveLength(2));
    expect(doc().tracks[1]).toMatchObject({ tracks: 2, power: "third_rail" });
    expect(doc().tracks[1]!.start).toMatchObject({ level: "elevated" });
    clickAt(-400, 800);
    await screen.findByText("Drawing track");
    clickAt(0, 800);
    fireEvent.click(screen.getByRole("button", { name: "Cancel (Esc)" }));
    await waitFor(() => expect(screen.queryByText("Drawing track")).toBeNull());
    expect(doc().tracks).toHaveLength(2);
  });

  it("mends a check with the fix offered for it in the Checks list", async () => {
    let groups: CheckGroup[] = [];
    function Groups() {
      groups = useCheckGroups();
      return null;
    }
    const { doc } = await opened(lineAcross("tram", "running"), (ui) => (
      <ChecksProvider>
        <Groups />
        {ui}
      </ChecksProvider>
    ));
    const storage = () =>
      groups
        .find((g) => g.source === "rail")
        ?.items.flatMap((i) => i.fixes ?? [])
        .find((f) => f.label === "Set to storage");
    await waitFor(() => expect(storage()).toBeTruthy());
    act(() => storage()!.run());
    await waitFor(() => expect(doc().tracks[0]!.use).toBe("storage"));
  });
});

describe("service lines panel parts", () => {
  it("lists the lines, opens a line's details, and its name, stop order and units change the line", async () => {
    const [lined, lineId] = addLine(sample("metro"), 115);
    // Three stops, so the middle one has its own dwell and reversal.
    const [two, middle] = addStation(lined, [600, 600], {
      level: "street",
      sides: 2,
      islands: 0,
      platformLength: 120,
      name: "Midway",
    });
    const net = updateLine(two, lineId, (l) => ({
      ...l,
      stations: [l.stations[0]!, middle, l.stations[1]!],
    }));
    const { tool, doc } = await opened(net);
    tool(/Select and move/);
    const list = await screen.findByText("Service lines · 1");
    expect(list).toBeTruthy();
    expect(panelMarkup()).toMatchSnapshot("list");
    fireEvent.click(screen.getByRole("button", { name: /M1/, expanded: false }));
    expect(await screen.findByLabelText("Line name")).toBeTruthy();
    expect(screen.getByRole("list", { name: "Stops" }).children).toHaveLength(3);
    expect(panelMarkup()).toMatchSnapshot("line open");
    // Its settings change the line in the drawing.
    fireEvent.change(screen.getByLabelText("Line name"), { target: { value: "Ring" } });
    await waitFor(() => expect(doc().lines![0]!.name).toBe("Ring"));
    const [first, second, third] = doc().lines![0]!.stations;
    const firstName = doc().stations.find((x) => x.id === first)!.name;
    fireEvent.click(screen.getByRole("button", { name: `Move ${firstName} later` }));
    await waitFor(() => expect(doc().lines![0]!.stations).toEqual([second, first, third]));
    fireEvent.click(screen.getByRole("button", { name: `Move ${firstName} earlier` }));
    await waitFor(() => expect(doc().lines![0]!.stations).toEqual([first, second, third]));
    fireEvent.change(screen.getByLabelText("Units coupled"), { target: { value: "2" } });
    await waitFor(() => expect(doc().lines![0]!.units).toBe(2));
    // At most 4 units.
    fireEvent.change(screen.getByLabelText("Units coupled"), { target: { value: "9" } });
    fireEvent.blur(screen.getByLabelText("Units coupled"));
    await waitFor(() => expect(doc().lines![0]!.units).toBe(4));
    fireEvent.change(screen.getByLabelText("Line colour"), { target: { value: "#123456" } });
    await waitFor(() => expect(doc().lines![0]!.color).toBe("#123456"));
    // Each time and value of the line reaches the drawing.
    const line = () => JSON.stringify(doc().lines![0]);
    const edits: [string, string, string][] = [
      ["First departure", "06:15", "375"],
      ["Peak headway", "7", "7"],
      ["Dwell at stops", "45", "45"],
      ["Min turnaround", "9", "9"],
    ];
    for (const [label, value, saved] of edits) {
      const before = line();
      const input = screen.getByLabelText(label);
      fireEvent.change(input, { target: { value } });
      fireEvent.blur(input);
      await waitFor(() => expect(line()).not.toBe(before));
      expect(line()).toContain(saved);
    }
    const firstStop = doc().stations.find((x) => x.id === first)!.name;
    const middleStop = doc().stations.find((x) => x.id === second)!.name;
    const dwell = screen.getByLabelText(`Dwell at ${middleStop}, s (empty: the line's)`);
    fireEvent.change(dwell, { target: { value: "77" } });
    fireEvent.blur(dwell);
    await waitFor(() => expect(line()).toContain("77"));
    const turning = line();
    fireEvent.click(screen.getByRole("button", { name: `Trains reverse at ${middleStop}` }));
    await waitFor(() => expect(line()).not.toBe(turning));
    // Adding stops is a toggle; while it is on, a stop can be removed even from a line of two.
    fireEvent.click(screen.getByRole("button", { name: "Add stops" }));
    expect(screen.getByText(/Click the next station on the map/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: `Remove ${firstStop}` }));
    await waitFor(() => expect(doc().lines![0]!.stations).toEqual([second, third]));
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    await waitFor(() => expect(screen.queryByText(/Click the next station on the map/)).toBeNull());
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(screen.queryByLabelText("Line name")).toBeNull());
  });
});
