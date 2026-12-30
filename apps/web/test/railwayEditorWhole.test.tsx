/**
 * The railway editor's own wiring that the tests in railwayEditor.test.tsx don't reach: what it does with a
 * take-over, OSM changes under taken-over tracks, comment focus, station renaming, the panel's map buttons, the
 * topology and busy signals it sends out, the selection it shares, Join, the station stub and withChecksOf.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Map as MapLibreMap } from "maplibre-gl";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("maplibre-gl", () => ({
  Marker: class {
    setLngLat() {
      return this;
    }
    addTo() {
      return this;
    }
    on() {
      return this;
    }
    getLngLat() {
      return { lng: 0, lat: 0 };
    }
    setOffset() {
      return this;
    }
    getElement() {
      return document.createElement("div");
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
  drawStorageLabels: vi.fn(),
  drawNeeds: vi.fn(),
  drawTrackEnds: vi.fn(),
  drawStationMarks: vi.fn(),
}));
vi.mock("../src/features/railways/linePaths", async (orig) => ({
  ...(await orig<typeof import("../src/features/railways/linePaths")>()),
  drawServiceLines: vi.fn(),
  removeServiceLines: vi.fn(),
}));

import * as wasm from "../src/wasm/rail-design/rail_design_wasm.js";
import { addStation, emptyNetwork, newTrack } from "../src/features/railways/doc";
import { loadRailEngine } from "../src/features/railways/engine";
import { RailwayEditor } from "../src/features/railways/RailwayEditor";
import { withChecksOf } from "../src/features/railways/railEditorDefaults";
import { clearPlaces, publishPlaces } from "../src/features/naming/registry";
import { focusCommentObject } from "../src/features/comments/focus";
import { LiveSelectionContext, type Selected } from "../src/collab/live";
import { setDataProject } from "../src/geodata/projectData";
import { addLine } from "../src/features/railways/serviceLines";
import * as mapLayers from "../src/features/railways/mapLayers";
import * as linePaths from "../src/features/railways/linePaths";
import { consoleText, withConsole } from "./console";
import type { Network, RailEngine, RailMode, RailView } from "../src/features/railways/types";

beforeAll(async () => {
  const file = resolve(__dirname, "../src/wasm/rail-design/rail_design_wasm_bg.wasm");
  await wasm.default({ module_or_path: readFileSync(file) });
});

afterEach(() => {
  cleanup();
  clearPlaces();
  setDataProject(null);
});

const ORIGIN: [number, number] = [7, 50.9];

function sample(mode: RailMode): Network {
  return JSON.parse(wasm.RailDesigner.sample(mode, ORIGIN[0], ORIGIN[1])) as Network;
}

/** The view the engine builds of a drawing, worked out here for what the editor shows. */
async function viewOf(doc: Network): Promise<RailView> {
  const e = await loadRailEngine();
  const v = e.build(doc, null);
  e.dispose();
  return v;
}

/** A map with only what the editor touches; about a pixel a metre around the origin. */
function fakeMap(sources = false) {
  const listeners = new Map<string, ((ev: unknown) => void)[]>();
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
    getSource: () => (sources ? { setData: () => {} } : undefined),
    getLayer: () => undefined,
    addSource: () => {},
    addLayer: () => {},
    removeLayer: () => {},
    removeSource: () => {},
    setPaintProperty: () => {},
    queryRenderedFeatures: () => [],
    getCanvas: () => ({ style: {} }),
    isMoving: () => false,
    doubleClickZoom: { disable: vi.fn(), enable: vi.fn() },
    dragPan: { disable: vi.fn(), enable: vi.fn() },
    boxZoom: { disable: vi.fn(), enable: vi.fn() },
    fitBounds: vi.fn(),
    easeTo: vi.fn(),
    project: ([lng, lat]: [number, number]) => ({
      x: (lng - ORIGIN[0]) * 70_000,
      y: -(lat - ORIGIN[1]) * 111_000,
    }),
  };
  const fire = (t: string, ev: unknown) => act(() => (listeners.get(t) ?? []).forEach((f) => f(ev)));
  /** A click on the map at a place. */
  const click = (ll: [number, number]) =>
    fire("click", { lngLat: { lng: ll[0], lat: ll[1] }, point: map.project(ll) });
  return { map: map as unknown as MapLibreMap & typeof map, fire, click };
}

type EditorProps = Partial<Parameters<typeof RailwayEditor>[0]>;

/** Open the editor on a drawing, wait for its first build and return the map and the drawings it sent. */
async function open(
  initial: Network | null,
  props: EditorProps = {},
  wrap = (ui: React.ReactElement) => ui,
  sources = false,
) {
  const m = fakeMap(sources);
  const onDocChange = vi.fn();
  let engine: RailEngine | null = null;
  const ui = (p: EditorProps) =>
    withConsole(
      wrap(
        <RailwayEditor
          map={m.map}
          fetchTile={() => Promise.reject(new Error("offline"))}
          fetchRails={() => Promise.reject(new Error("offline"))}
          fetchHeights={async (pts) => pts.map(() => null)}
          initial={initial}
          onDocChange={onDocChange}
          loadEngine={async () => (engine = await loadRailEngine())}
          {...p}
        />,
      ),
    );
  const r = render(ui(props));
  await waitFor(() => expect(engine).not.toBeNull());
  if (initial) await screen.findByText(/\d+ errors?/);
  const doc = () => onDocChange.mock.lastCall![0] as Network;
  return {
    ...m,
    onDocChange,
    doc,
    rerender: (p: EditorProps) => r.rerender(ui({ ...props, ...p })),
    unmount: r.unmount,
  };
}

/** A tram network of two single tracks that meet end to end at x = 0, and nothing else. */
function twoTracks(): Network {
  const net = emptyNetwork("tram", ORIGIN);
  const opts = { tracks: 1, level: "street", power: "auto", use: "running" } as const;
  const a = newTrack(net, { type: "free", x: -400, y: 0 }, opts);
  const withA = { ...net, tracks: [{ ...a, end: { type: "free" as const, x: 0, y: 0 } }] };
  const b = newTrack(withA, { type: "free", x: 0, y: 0 }, opts);
  return { ...withA, tracks: [...withA.tracks, { ...b, end: { type: "free" as const, x: 400, y: 0 } }] };
}

/** An OSM area with one tram line from the origin 700 m east, at a speed. */
function osmArea(maxspeed: number): string {
  return `<osm version="0.6">
  <node id="11" lon="${ORIGIN[0]}" lat="${ORIGIN[1]}"/>
  <node id="12" lon="${ORIGIN[0] + 0.005}" lat="${ORIGIN[1]}"/>
  <node id="13" lon="${ORIGIN[0] + 0.01}" lat="${ORIGIN[1]}"/>
  <way id="200"><nd ref="11"/><nd ref="12"/><nd ref="13"/><tag k="railway" v="tram"/><tag k="name" v="Harbour Tram"/><tag k="gauge" v="1435"/><tag k="electrified" v="contact_line"/><tag k="maxspeed" v="${maxspeed}"/></way>
</osm>`;
}

describe("Railway editor wiring", () => {
  it("takes over OSM railways: adds the tracks, selects them and says what it made", async () => {
    setDataProject("p-take", "import-1");
    const { doc } = await open(null, { optsKey: "take-1", fetchArea: async () => osmArea(50) });
    fireEvent.click(screen.getByRole("button", { name: /OSM rail/ }));
    const take = await screen.findByRole("button", { name: /^Take over \(1\)/ }, { timeout: 10_000 });
    await waitFor(() => expect(take).toHaveProperty("disabled", false));
    fireEvent.click(take);
    await waitFor(() => expect(doc().tracks.length).toBeGreaterThan(0));
    const taken = doc().tracks;
    expect(taken.every((t) => t.osm_ways?.includes(200))).toBe(true);
    expect(taken[0]!.osm_source?.osm_import).toBe("import-1");
    // Back to Select and move, with what was taken over selected and said in the console.
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /Select and move/ }).getAttribute("aria-pressed")).toBe(
        "true",
      ),
    );
    expect(consoleText()).toMatch(
      /Taken over as tracks: 1 lines, 0\.7 km\. They can now be edited like drawn tracks\. With \d+ stations and \d+ switches\./,
    );
    expect(screen.getByRole("button", { name: /Delete track/ })).toBeTruthy();
  });

  it("takes railways over from the map view in a project without an area yet, and from the area once it has one", async () => {
    setDataProject("p-view", null);
    const fetchArea = vi.fn(async () => osmArea(50));
    const { rerender } = await open(null, { optsKey: "take-view", fetchArea });
    fireEvent.click(screen.getByRole("button", { name: /OSM rail/ }));
    expect(await screen.findByRole("button", { name: /^Take over \(1\)/ }, { timeout: 10_000 })).toBeTruthy();
    // The map view, rounded in to 0.01°.
    expect(fetchArea).toHaveBeenLastCalledWith([6.99, 50.89, 7.01, 50.91]);
    const ring: [number, number][] = [
      [6.9, 50.8],
      [7.1, 50.8],
      [7.1, 51],
      [6.9, 51],
      [6.9, 50.8],
    ];
    rerender({ optsKey: "take-view", fetchArea, area: [{ ring }] });
    await waitFor(() => expect(fetchArea).toHaveBeenLastCalledWith());
  });

  it("lists what OSM changed under taken-over tracks after a new import, and marks it checked", async () => {
    setDataProject("p-osm", "import-1");
    let area = osmArea(50);
    const { doc, onDocChange, rerender } = await open(null, {
      optsKey: "take-2",
      fetchArea: async () => area,
    });
    fireEvent.click(screen.getByRole("button", { name: /OSM rail/ }));
    const take = await screen.findByRole("button", { name: /^Take over \(1\)/ }, { timeout: 10_000 });
    await waitFor(() => expect(take).toHaveProperty("disabled", false));
    fireEvent.click(take);
    await waitFor(() => expect(doc().tracks.length).toBeGreaterThan(0));
    expect(screen.queryByText(/OpenStreetMap changed under taken-over tracks/)).toBeNull();
    // A new import where the line runs faster.
    area = osmArea(70);
    act(() => setDataProject("p-osm", "import-2"));
    rerender({});
    fireEvent.click(screen.getByRole("button", { name: /Select and move/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Back" }));
    expect(
      await screen.findByText(/OpenStreetMap changed under taken-over tracks \(1\)/, {}, { timeout: 10_000 }),
    ).toBeTruthy();
    // Only with "Select and move" and nothing selected: another tool hides it.
    fireEvent.click(screen.getByRole("button", { name: /OSM rail/ }));
    expect(screen.queryByText(/OpenStreetMap changed under taken-over tracks/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Select and move/ }));
    expect(screen.getByText(/OpenStreetMap changed under taken-over tracks \(1\)/)).toBeTruthy();
    const list = screen.getByTestId("osm-changes");
    expect(within(list).getByText("OSM speed: 70 km/h")).toBeTruthy();
    const calls = onDocChange.mock.calls.length;
    fireEvent.click(within(list).getByRole("button", { name: "Checked" }));
    await waitFor(() => expect(onDocChange.mock.calls.length).toBeGreaterThan(calls));
    expect(doc().tracks.some((t) => t.osm_source?.osm_import === "import-2")).toBe(true);
    await waitFor(() => expect(screen.queryByTestId("osm-changes")).toBeNull());
  });

  it("says in the console when the engine does not start", async () => {
    const { map } = fakeMap();
    render(
      withConsole(
        <RailwayEditor
          map={map}
          fetchTile={() => Promise.reject(new Error("offline"))}
          loadEngine={() => Promise.reject(new Error("no memory"))}
        />,
      ),
    );
    await waitFor(() => expect(consoleText()).toMatch(/Railway engine failed: .*no memory/));
  });

  it("draws the drawing, its labels, track ends, needs, station marks and service lines once the map has its sources", async () => {
    vi.mocked(mapLayers.drawRail).mockClear();
    const [d] = addLine(sample("metro"), 120);
    await open(d, {}, undefined, true);
    await waitFor(() => expect(mapLayers.drawRail).toHaveBeenCalled());
    expect(mapLayers.drawStorageLabels).toHaveBeenCalled();
    expect(mapLayers.drawTrackEnds).toHaveBeenCalled();
    expect(mapLayers.drawNeeds).toHaveBeenCalled();
    expect(mapLayers.drawStationMarks).toHaveBeenCalled();
    expect(linePaths.drawServiceLines).toHaveBeenCalled();
  });

  it("changes the track being drawn from the panel, finishes or cancels it there, and deletes a track", async () => {
    const { click, doc } = await open(sample("tram"));
    fireEvent.keyDown(window, { key: "t" });
    click([ORIGIN[0] + 0.02, ORIGIN[1] + 0.02]);
    expect(await screen.findByText("Drawing track")).toBeTruthy();
    // Settings changed while drawing apply to the track being drawn.
    fireEvent.click((await screen.findAllByRole("radio", { name: "Single" }))[0]!);
    click([ORIGIN[0] + 0.025, ORIGIN[1] + 0.02]);
    click([ORIGIN[0] + 0.03, ORIGIN[1] + 0.02]);
    fireEvent.click(screen.getByRole("button", { name: "Finish (Enter)" }));
    await waitFor(() => expect(screen.queryByText("Drawing track")).toBeNull());
    const drawn = doc().tracks.at(-1)!;
    expect(drawn.tracks).toBe(1);
    // Cancel drops a track being drawn.
    const count = doc().tracks.length;
    click([ORIGIN[0] + 0.02, ORIGIN[1] + 0.03]);
    click([ORIGIN[0] + 0.025, ORIGIN[1] + 0.03]);
    fireEvent.click(await screen.findByRole("button", { name: "Cancel (Esc)" }));
    await waitFor(() => expect(screen.queryByText("Drawing track")).toBeNull());
    expect(doc().tracks).toHaveLength(count);
    // The track drawn is deleted from its panel.
    act(() => focusCommentObject("track", drawn.id));
    fireEvent.click(await screen.findByRole("button", { name: "Delete track (Del)" }));
    await waitFor(() => expect(doc().tracks).toHaveLength(count - 1));
  });

  it("splits a double track into two single tracks from its panel", async () => {
    const net = emptyNetwork("tram", ORIGIN);
    const t = newTrack(
      net,
      { type: "free", x: -400, y: 0 },
      { tracks: 2, level: "street", power: "auto", use: "running" },
    );
    const d = { ...net, tracks: [{ ...t, end: { type: "free" as const, x: 400, y: 0 } }] };
    const { doc } = await open(d);
    act(() => focusCommentObject("track", t.id));
    fireEvent.click(await screen.findByRole("button", { name: "Split into singles" }));
    await waitFor(() => expect(doc().tracks).toHaveLength(2));
    expect(doc().tracks.every((x) => x.tracks === 1)).toBe(true);
    expect(consoleText()).toMatch(/is now two single tracks/);
  });

  it("asks the planner to check the turnouts made for an OSM three-way switch", async () => {
    const d = sample("regional_rail");
    const sw = d.switches[0]!;
    const three = {
      ...d,
      switches: d.switches.map((w) => (w.id === sw.id ? { ...w, osm_three_way: true } : w)),
    };
    await open(three);
    fireEvent.click(screen.getByRole("button", { name: /Select and move/ }));
    const item = await screen.findByText(/stand for a three-way switch in OpenStreetMap/);
    // It points at the switch: a click selects it.
    fireEvent.click(item);
    expect(await screen.findByRole("button", { name: "Back" })).toBeTruthy();
  });

  it("selects the station, track, switch or signal a comment is about and moves the map to it", async () => {
    const d = sample("tram");
    const v = await viewOf(d);
    const { map } = await open(d);
    const st = v.stations[0]!;
    act(() => focusCommentObject("station", st.id));
    expect(await screen.findByDisplayValue(d.stations.find((s) => s.id === st.id)!.name)).toBeTruthy();
    expect(map.easeTo).toHaveBeenLastCalledWith({ center: st.lonlat, zoom: 16 });
    const tr = v.tracks[0]!;
    act(() => focusCommentObject("track", tr.id));
    expect(await screen.findByRole("button", { name: /Delete track/ })).toBeTruthy();
    await waitFor(() =>
      expect(map.easeTo).toHaveBeenLastCalledWith({
        center: tr.centre[Math.floor(tr.centre.length / 2)],
        zoom: 16,
      }),
    );
    const sw = v.switches[0]!;
    const host = v.tracks.find((x) => x.id === sw.track)!;
    act(() => focusCommentObject("switch", sw.id));
    await waitFor(() =>
      expect(map.easeTo).toHaveBeenLastCalledWith({
        center: host.centre[Math.floor(host.centre.length / 2)],
        zoom: 16,
      }),
    );
    const sg = v.signals[0]!;
    act(() => focusCommentObject("signal", sg.id));
    await waitFor(() => expect(map.easeTo).toHaveBeenLastCalledWith({ center: sg.lonlat, zoom: 16 }));
  });

  it("goes to Select and move for a comment on a service line", async () => {
    const [d, id] = addLine(sample("metro"), 120);
    await open(d);
    fireEvent.keyDown(window, { key: "t" });
    expect(screen.getByRole("button", { name: /^Track/ }).getAttribute("aria-pressed")).toBe("true");
    act(() => focusCommentObject("service-line", id));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /Select and move/ }).getAttribute("aria-pressed")).toBe(
        "true",
      ),
    );
  });

  it("renames a station from its panel, and gives it another name when that one is used farther away", async () => {
    publishPlaces("street", [{ id: "street:1", name: "Harbour", lonlat: [ORIGIN[0] + 0.05, ORIGIN[1]] }]);
    const [d, id] = addStation(emptyNetwork("tram", ORIGIN), [0, 0], {
      level: "street",
      sides: 2,
      islands: 0,
      platformLength: 40,
      name: "Old Town",
    });
    const { doc } = await open(d);
    act(() => focusCommentObject("station", id));
    const field = await screen.findByRole("textbox", { name: "Station name" });
    fireEvent.change(field, { target: { value: "Central" } });
    fireEvent.blur(field, { target: { value: "Central" } });
    await waitFor(() => expect(doc().stations[0]!.name).toBe("Central"));
    fireEvent.change(field, { target: { value: "Harbour" } });
    fireEvent.blur(field, { target: { value: "Harbour" } });
    await waitFor(() => expect(doc().stations[0]!.name).toBe("Harbour 2"));
    expect(consoleText()).toMatch(
      /“Harbour” is already the name of a stop or station .* so this one is called “Harbour 2”/,
    );
  });

  it("fits the map to the drawing, and moves it to a check's track", async () => {
    const { map } = await open(sample("tram"));
    fireEvent.click(screen.getByRole("button", { name: /Select and move/ }));
    map.fitBounds.mockClear();
    fireEvent.click(await screen.findByRole("button", { name: "Zoom to all" }));
    expect(map.fitBounds).toHaveBeenCalledTimes(1);
    expect(map.fitBounds.mock.lastCall![1]).toEqual({ padding: 60 });
    map.easeTo.mockClear();
    fireEvent.click(await screen.findByText(/Diamond crossing at/));
    await waitFor(() => expect(map.easeTo).toHaveBeenCalled());
    expect(map.easeTo.mock.lastCall![0]).toMatchObject({ zoom: 16 });
  });

  it("tells the street line tool the track topology once the drawing is built", async () => {
    const onTopologyChange = vi.fn();
    await open(sample("tram"), { onTopologyChange });
    await waitFor(() => expect(onTopologyChange).toHaveBeenCalled());
    expect(onTopologyChange.mock.lastCall![0]).toBeTruthy();
  });

  it("says it is busy while a track is drawn, and not once it is dropped or the editor closes", async () => {
    const onBusy = vi.fn();
    const { click, unmount } = await open(sample("tram"), { onBusy });
    expect(onBusy).toHaveBeenLastCalledWith(false);
    fireEvent.keyDown(window, { key: "t" });
    click([ORIGIN[0] + 0.02, ORIGIN[1] + 0.02]);
    expect(await screen.findByText("Drawing track")).toBeTruthy();
    expect(onBusy).toHaveBeenLastCalledWith(true);
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(onBusy).toHaveBeenLastCalledWith(false));
    click([ORIGIN[0] + 0.02, ORIGIN[1] + 0.02]);
    await waitFor(() => expect(onBusy).toHaveBeenLastCalledWith(true));
    unmount();
    expect(onBusy).toHaveBeenLastCalledWith(false);
  });

  it("shows the selected element to the others in the project, and nothing once it closes", async () => {
    const share = vi.fn<(s: Selected | null) => void>();
    const d = sample("tram");
    const v = await viewOf(d);
    const { unmount } = await open(d, {}, (ui) => (
      <LiveSelectionContext.Provider value={share}>{ui}</LiveSelectionContext.Provider>
    ));
    expect(share).toHaveBeenLastCalledWith(null);
    const tr = v.tracks[0]!;
    act(() => focusCommentObject("track", tr.id));
    await waitFor(() =>
      expect(share).toHaveBeenLastCalledWith(
        expect.objectContaining({ object: { type: "track", id: String(tr.id) } }),
      ),
    );
    unmount();
    expect(share).toHaveBeenLastCalledWith(null);
  });

  it("joins the selected track with its neighbour from the tool palette", async () => {
    const { doc } = await open(twoTracks());
    const join = screen.getByRole("button", { name: /Join tracks|Select a track first/ });
    expect(join).toHaveProperty("disabled", true);
    act(() => focusCommentObject("track", 2));
    await waitFor(() => expect(join).toHaveProperty("disabled", false));
    fireEvent.click(join);
    await waitFor(() => expect(doc().tracks).toHaveLength(1));
    expect(consoleText()).toMatch(/Tracks joined into \d+\./);
  });

  it("takes a station stub away again when the single track drawn from it is dropped", async () => {
    const [d, id] = addStation(emptyNetwork("tram", ORIGIN), [0, 0], {
      level: "street",
      sides: 2,
      islands: 0,
      platformLength: 40,
      name: "Old Town",
    });
    const v = await viewOf(d);
    const two = v.connections.find(
      (c) => c.anchor.type === "station" && c.anchor.station === id && c.tracks === 2,
    )!;
    expect(two).toBeTruthy();
    const { click, doc } = await open(d);
    fireEvent.keyDown(window, { key: "t" });
    fireEvent.click((await screen.findAllByRole("radio", { name: "Single" }))[0]!);
    click(two.lonlat);
    expect(await screen.findByText("Drawing track")).toBeTruthy();
    // The stub: a short double track out of the station, with the merge the single track leaves by.
    await waitFor(() => expect(doc().tracks).toHaveLength(1));
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(doc().tracks).toHaveLength(0));
    expect(doc().switches).toHaveLength(0);
  });
});

describe("withChecksOf", () => {
  it("gives a quick build's view the checks of the last full build", async () => {
    const built = await viewOf(sample("tram"));
    const full: RailView = { ...built, counts: { ...built.counts, errors: 3, warnings: 4 } };
    const quick: RailView = {
      ...full,
      quick: true,
      issues: [],
      counts: { ...full.counts, errors: 7, warnings: 9 },
      signals: [],
      level_crossings: [],
      street_running: [],
      existing_joins: [],
    };
    expect(withChecksOf(quick, null)).toBe(quick);
    const v = withChecksOf(quick, full);
    expect(v.quick).toBe(true);
    expect(v.issues).toBe(full.issues);
    expect(v.counts).toEqual({ ...quick.counts, errors: full.counts.errors, warnings: full.counts.warnings });
    expect(v.signals).toBe(full.signals);
    expect(v.level_crossings).toBe(full.level_crossings);
    expect(v.street_running).toBe(full.street_running);
    expect(v.existing_joins).toBe(full.existing_joins);
    expect(v.layers).toBe(quick.layers);
  });
});
