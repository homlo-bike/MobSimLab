import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * The street line editor as a whole: what it does with map clicks, markers, depots, the stop settings it saves and
 * what it tells the rest of the workspace. These are the parts `streetLineEditor.test.tsx` does not go through, so
 * the editor can be split into hooks without changing any of them.
 */

const { markers } = vi.hoisted(() => ({
  markers: [] as {
    el: HTMLElement;
    draggable: boolean;
    lngLat: [number, number];
    on: Map<string, () => void>;
    removed: boolean;
  }[],
}));

vi.mock("maplibre-gl", () => ({
  Marker: class {
    rec: (typeof markers)[number];
    constructor(o: { element: HTMLElement; draggable?: boolean }) {
      this.rec = { el: o.element, draggable: !!o.draggable, lngLat: [0, 0], on: new Map(), removed: false };
      markers.push(this.rec);
    }
    setLngLat(at: [number, number]) {
      this.rec.lngLat = at;
      return this;
    }
    getLngLat() {
      return { lng: this.rec.lngLat[0], lat: this.rec.lngLat[1] };
    }
    setRotation() {
      return this;
    }
    addTo() {
      return this;
    }
    on(t: string, f: () => void) {
      this.rec.on.set(t, f);
      return this;
    }
    remove() {
      this.rec.removed = true;
    }
  },
}));
vi.mock("../src/features/street-lines/mapLayers", () => ({
  HIT_LAYER: "sl-legs-hit",
  OTHERS_HIT_LAYER: "sl-others-hit",
  ensureLayers: vi.fn(),
  removeLayers: vi.fn(),
  setLineColor: vi.fn(),
  drawLine: vi.fn(),
  drawRoads: vi.fn(),
  drawOtherLines: vi.fn(),
  drawStopNames: vi.fn(),
  drawSwept: vi.fn(),
}));

import { drawRoads, drawStopNames } from "../src/features/street-lines/mapLayers";
import { clearPlaces, placesOtherThan } from "../src/features/naming/registry";
import { setOtherProjectSnapPoints } from "../src/features/other-projects/snap";
import { DEFAULT_TIMING } from "../src/features/street-lines/modes";
import type { SavedStreetLine } from "../src/features/street-lines/saved";
import { StreetLineEditor } from "../src/features/street-lines/StreetLineEditor";
import type { LegView, LineView } from "../src/features/street-lines/types";
import { DEFAULT_DELAYS } from "../src/features/street-setup/model";
import { MAP_CURSOR } from "../src/map/mapCursor";
import { consoleText, withConsole } from "./console";
import { fakeEngine, fakeMap, type MapHits, sampleDepot, sampleView } from "./streetLineFakes";

afterEach(() => {
  cleanup();
  markers.length = 0;
  clearPlaces();
  setOtherProjectSnapPoints([]);
  vi.clearAllMocks();
});

type Engine = ReturnType<typeof fakeEngine>;
type Props = Partial<Parameters<typeof StreetLineEditor>[0]>;

/** Renders the editor on a fake map with a fake engine, and waits for its first build. */
async function editor(
  props: Props = {},
  opts: { hits?: MapHits; sources?: boolean; engine?: Engine } = {},
): Promise<{
  engine: Engine;
  fake: ReturnType<typeof fakeMap>["fake"];
  handlers: Map<string, (ev: unknown) => void>;
  rerender: (p: Props) => void;
}> {
  const engine = opts.engine ?? fakeEngine();
  const { map, fake, handlers } = fakeMap(15, opts);
  const ui = (p: Props): ReactElement =>
    withConsole(
      <StreetLineEditor map={map} loadEngine={async () => engine} fetchTile={async () => "<osm/>"} {...p} />,
    );
  const r = render(ui(props));
  await waitFor(() => expect(engine.rebuild).toHaveBeenCalled());
  await waitFor(() => expect(screen.getByRole("radiogroup", { name: "Mode" })).toBeTruthy());
  // A new line opens with Add stop in hand; these tests start from Select, as a line opened from the list does.
  fireEvent.keyDown(window, { key: "v" });
  return { engine, fake, handlers, rerender: (p) => r.rerender(ui({ ...props, ...p })) };
}

const click = (handlers: Map<string, (ev: unknown) => void>, lng = 7.415, lat = 43.733) =>
  act(() => handlers.get("click")!({ lngLat: { lng, lat }, point: { x: 10, y: 10 } }));

/** The markers on the map now, for the point numbered `n` (1, 2…) or the depot. */
const live = () => markers.filter((m) => !m.removed);
const pointMarker = (n: number) => live().find((m) => m.el.title.startsWith(`${n}. `))!;
const depotMarker = () => live().find((m) => m.el.title === "Depot gate");

/** A saved line with its whole route and fingerprint, of the fake engine's three sample points. */
const savedLine: SavedStreetLine = {
  name: "Harbour shuttle",
  profile: {
    mode: "bus",
    height_m: 3.1,
    weight_t: 19,
    length_m: 12,
    max_speed_kmh: 80,
    battery_range_m: 0,
    doors_both_sides: false,
  },
  rules: {
    traffic_side: "right",
    detour_warn_m: 500,
    detour_warn_ratio: 0.25,
    grouping_distance_m: 150,
    max_snap_m: 150,
  },
  timing: { ...DEFAULT_TIMING },
  points: sampleView(["end_stop", "via", "stop"]).points.map((p) => ({
    lonlat: p.lonlat,
    kind: p.kind,
    name: null,
  })),
  depot: null,
  depotStops: {},
  view: sampleView(["end_stop", "via", "stop"]),
};

describe("Street line editor map clicks", () => {
  it("makes a depot clicked on the map the line's depot", async () => {
    const hits: MapHits = { "om-depot-fill": [{ properties: { depot: "dp1" } }] };
    const depots = [
      sampleDepot("dp1", "North depot", ["bus"]),
      sampleDepot("dp2", "Coach yard", ["intercity_bus"]),
    ];
    const { engine, handlers } = await editor({ depots }, { hits });
    click(handlers);
    await waitFor(() => expect(engine.setDepotGates).toHaveBeenCalled());
    expect(engine.setDepotGates).toHaveBeenLastCalledWith(
      [
        [7.412, 43.73],
        [7.41, 43.73],
      ],
      [
        [7.411, 43.729],
        [7.41, 43.73],
      ],
    );
    expect(consoleText()).toContain("Depot: North depot");
    expect((screen.getByRole("combobox", { name: "Depot" }) as HTMLSelectElement).value).toBe("dp1");
    // No point is added by the click.
    expect(engine.insertPoint).not.toHaveBeenCalled();
  });

  it("says why a depot clicked on the map cannot take the line's vehicle", async () => {
    const hits: MapHits = { "om-depot-fill": [{ properties: { depot: "dp2" } }] };
    const { engine, handlers } = await editor(
      { depots: [sampleDepot("dp2", "Coach yard", ["intercity_bus"])] },
      { hits },
    );
    click(handlers);
    expect(consoleText()).toMatch(/Coach yard: wrong mode/);
    expect(engine.setDepotGates).not.toHaveBeenCalled();
  });

  it("opens another line clicked with Select, and clears the selection on an empty click", async () => {
    const onPickLine = vi.fn();
    const hits: MapHits = { "sl-others-hit": [{ properties: { line: "L2" } }] };
    const { handlers } = await editor({ onPickLine }, { hits });
    click(handlers);
    expect(onPickLine).toHaveBeenCalledWith("L2");
    // With nothing under the click, the open point closes.
    cleanup();
    const second = await editor({ onPickLine });
    fireEvent.click(screen.getByText("Street 3"));
    expect(screen.getByRole("button", { name: "Switch side" })).toBeTruthy();
    click(second.handlers);
    expect(screen.queryByRole("button", { name: "Switch side" })).toBeNull();
    expect(onPickLine).toHaveBeenCalledTimes(1);
  });
});

describe("Street line editor pointer and keyboard", () => {
  it("shows a pointer over lines with Select, and the pin while adding points", async () => {
    const hits: MapHits = { "sl-legs-hit": [{ properties: { index: 0 } }] };
    const { fake, handlers } = await editor({}, { hits });
    act(() => handlers.get("mousemove")!({ point: { x: 5, y: 5 } }));
    expect(fake.getCanvas().style.cursor).toBe(MAP_CURSOR.pointer);
    // With Add point the lines show no pointer: the pin shows over them.
    fireEvent.click(screen.getByRole("button", { name: /Add point/ }));
    act(() => handlers.get("mousemove")!({ point: { x: 5, y: 5 } }));
    expect(fake.getCanvas().style.cursor).toBe(MAP_CURSOR.pin);
  });

  it("deletes the selected point with the Delete key, but not while typing", async () => {
    const { engine } = await editor();
    fireEvent.click(screen.getByText("Street 3"));
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Name of point 3" }), { key: "Delete" });
    expect(engine.deletePoint).not.toHaveBeenCalled();
    fireEvent.keyDown(window, { key: "Delete" });
    expect(engine.deletePoint).toHaveBeenCalledWith(3);
    expect(screen.queryByRole("button", { name: "Switch side" })).toBeNull();
  });
});

describe("Street line editor markers", () => {
  it("moves a point by dragging its marker, and a stop dropped by another project's stop onto it", async () => {
    setOtherProjectSnapPoints([{ lonlat: [7.42005, 43.73505], name: "Other stop" }]);
    const { engine } = await editor();
    await waitFor(() => expect(pointMarker(3)).toBeTruthy());
    expect(pointMarker(3).draggable).toBe(true);
    // A via point goes where it is dropped, even next to another project's stop.
    const via = pointMarker(2);
    via.lngLat = [7.42, 43.735];
    act(() => via.on.get("dragend")!());
    expect(engine.movePoint).toHaveBeenLastCalledWith(2, [7.42, 43.735]);
    // A stop dropped there snaps onto it, and is selected.
    const stop = pointMarker(3);
    stop.lngLat = [7.42, 43.735];
    act(() => stop.on.get("dragend")!());
    expect(engine.movePoint).toHaveBeenLastCalledWith(3, [7.42005, 43.73505]);
    expect(screen.getByRole("button", { name: "Switch side" })).toBeTruthy();
    // A click on a marker selects its point.
    act(() => pointMarker(1).el.click());
    expect(screen.getByRole("textbox", { name: "Name of point 1" })).toBeTruthy();
  });

  it("lets the line's own depot gate be dragged, but not a shared depot's", async () => {
    const own = await editor({ initial: { ...savedLine, depot: [7.412, 43.73] } });
    await waitFor(() => expect(depotMarker()).toBeTruthy());
    const m = depotMarker()!;
    expect(m.draggable).toBe(true);
    m.lngLat = [7.413, 43.731];
    act(() => m.on.get("dragend")!());
    await waitFor(() => expect(own.engine.setDepot).toHaveBeenLastCalledWith([7.413, 43.731]));
    cleanup();
    markers.length = 0;
    const shared = fakeEngine((v) => ({ ...v, depot: [7.412, 43.73] }));
    await editor(
      {
        initial: { ...savedLine, routedWith: undefined, depotId: "dp1" },
        depots: [sampleDepot("dp1", "North depot", ["bus"])],
      },
      { engine: shared },
    );
    await waitFor(() => expect(depotMarker()).toBeTruthy());
    expect(depotMarker()!.draggable).toBe(false);
  });

  it("names a stop group once on the map, at its first stop", async () => {
    const engine = fakeEngine((v) =>
      v.points.length === 3 ? { ...v, station_groups: [{ name: "Harbour", stops: [1, 3] }] } : v,
    );
    await editor({}, { engine, sources: true });
    await waitFor(() =>
      expect(vi.mocked(drawStopNames)).toHaveBeenLastCalledWith(expect.anything(), [
        { lonlat: [7, 50], name: "Harbour", selected: false },
      ]),
    );
  });
});

describe("Street line editor depots", () => {
  it("takes the depot step's choice with Auto, keeping the line's depot until it answers", async () => {
    let answer: (id: string | null) => void = () => {};
    const pickDepot = vi.fn<(line: unknown) => Promise<string | null>>(
      () => new Promise<string | null>((r) => (answer = r)),
    );
    const engine = Object.assign(fakeEngine(), {
      depotDeadRuns: vi.fn((d: { id: string }[]) => d.map((x, i) => ({ depot: x.id, length_m: 1000.4 + i }))),
    });
    const depots = [sampleDepot("dp1", "North depot", ["bus"]), sampleDepot("dp2", "South depot", ["bus"])];
    await editor({ depots, pickDepot }, { engine });
    await waitFor(() => expect(pickDepot).toHaveBeenCalled());
    const input = pickDepot.mock.calls.at(-1)![0] as unknown as SavedStreetLine;
    expect(input).toMatchObject({ depotAuto: true, depotId: null });
    expect(input.deadRuns).toEqual([
      { depot: "dp1", exits: expect.any(Array), m: 1000 },
      { depot: "dp2", exits: expect.any(Array), m: 1001 },
    ]);
    // No depot until the step answers.
    expect(engine.setDepotGates).not.toHaveBeenCalled();
    await act(async () => answer("dp2"));
    await waitFor(() => expect(engine.setDepotGates).toHaveBeenCalled());
    const select = screen.getByRole("combobox", { name: "Depot" }) as HTMLSelectElement;
    expect(select.value).toBe("auto");
    expect(select.options[0]!.textContent).toContain("South depot");
  });
});

describe("Street line editor and the workspace", () => {
  it("tells the journey planner about the line after every change", async () => {
    const onLineChange = vi.fn();
    const { handlers } = await editor({ onLineChange, defaultName: "Line 4" });
    await waitFor(() =>
      expect(onLineChange.mock.calls.at(-1)![0]).toMatchObject({
        name: "Line 4",
        mode: "bus",
        dwellS: DEFAULT_TIMING.dwellS,
        headwayMin: DEFAULT_TIMING.headwayMin,
      }),
    );
    expect((onLineChange.mock.calls.at(-1)![0] as { view: LineView }).view.points).toHaveLength(3);
    fireEvent.click(screen.getByRole("button", { name: /Add point/ }));
    click(handlers);
    expect((onLineChange.mock.calls.at(-1)![0] as { view: LineView }).view.points).toHaveLength(4);
  });

  it("moves the map onto a picked line and says so, but not when the line opens again", async () => {
    const onFramed = vi.fn();
    const first = await editor({ initial: { ...savedLine, routedWith: undefined }, onFramed });
    expect(first.fake.fitBounds).toHaveBeenCalledTimes(1);
    expect(onFramed).toHaveBeenCalledTimes(1);
    cleanup();
    const again = await editor({ initial: { ...savedLine, routedWith: undefined }, onFramed, frame: false });
    expect(again.fake.fitBounds).not.toHaveBeenCalled();
    expect(onFramed).toHaveBeenCalledTimes(1);
  });

  it("shows the line's stops to the other tools, so a station drawn next to one takes its name", async () => {
    await editor();
    await waitFor(() =>
      expect(placesOtherThan("rail")).toEqual([
        { id: "street:1", name: "Street 1", lonlat: [7, 50] },
        { id: "street:3", name: "Street 3", lonlat: [7.002, 50] },
      ]),
    );
  });

  it("says when the routing engine cannot start", async () => {
    const { map } = fakeMap(15);
    render(
      withConsole(
        <StreetLineEditor
          map={map}
          loadEngine={async () => {
            throw new Error("no WebAssembly here");
          }}
          fetchTile={async () => "<osm/>"}
        />,
      ),
    );
    await waitFor(() => expect(consoleText()).toMatch(/Routing engine failed: .*no WebAssembly here/));
  });
});

describe("Street line editor saving", () => {
  /** The last line saved. */
  const last = (onSave: ReturnType<typeof vi.fn>) => onSave.mock.calls.at(-1)![0] as SavedStreetLine;

  it("saves a stop's facilities, loading areas, length and kerb height with its point", async () => {
    const onSave = vi.fn();
    await editor({ onSave, defaultAreas: 2 });
    fireEvent.click(screen.getByText("Street 3"));
    const features = screen.getByRole("group", { name: "Features" });
    fireEvent.click(within(features).getAllByRole("button")[0]!);
    const areas = screen.getByPlaceholderText("2");
    fireEvent.change(areas, { target: { value: "12" } });
    fireEvent.blur(areas);
    const length = screen.getByText("Length (m)").querySelector("input")!;
    fireEvent.change(length, { target: { value: "30" } });
    fireEvent.blur(length);
    const kerb = screen.getByText("Kerb height (mm)").querySelector("input")!;
    fireEvent.change(kerb, { target: { value: "180" } });
    fireEvent.blur(kerb);
    await waitFor(() =>
      expect(last(onSave).points[2]).toMatchObject({
        features: [expect.any(String)],
        loading_areas: 9,
        length_m: 30,
        kerb_height_mm: 180,
      }),
    );
    // Emptied fields are no longer saved.
    const areasNow = screen.getByPlaceholderText("2");
    fireEvent.change(areasNow, { target: { value: "" } });
    fireEvent.blur(areasNow);
    const kerbNow = screen.getByText("Kerb height (mm)").querySelector("input")!;
    fireEvent.change(kerbNow, { target: { value: "" } });
    fireEvent.blur(kerbNow);
    await waitFor(() => expect(last(onSave).points[2]).not.toHaveProperty("loading_areas"));
    expect(last(onSave).points[2]).not.toHaveProperty("kerb_height_mm");
    expect(last(onSave).points[2]).toMatchObject({ length_m: 30 });
  });

  it("saves the line's colour, note and BRT layout", async () => {
    const onSave = vi.fn();
    await editor({ onSave });
    fireEvent.change(screen.getByLabelText("Line colour"), { target: { value: "#123456" } });
    const note = screen.getByLabelText("Notes");
    fireEvent.change(note, { target: { value: "Runs past the port" } });
    fireEvent.blur(note);
    fireEvent.click(screen.getByRole("radio", { name: "BRT" }));
    const busway = screen.getByText("Busway").querySelector("select")!;
    fireEvent.change(busway, { target: { value: "median" } });
    fireEvent.click(screen.getByText("Station passing lanes").querySelector("input")!);
    await waitFor(() =>
      expect(last(onSave)).toMatchObject({
        color: "#123456",
        note: "Runs past the port",
        brt: { running: "median", passing_lanes: true },
        profile: { mode: "brt" },
      }),
    );
  });

  it("keeps a saved stop's facilities, loading areas, length and kerb height when its line is routed again", async () => {
    const onSave = vi.fn();
    const points = savedLine.points.map((p, i) =>
      i === 2 ? { ...p, features: ["shelter"], loading_areas: 3, length_m: 40, kerb_height_mm: 160 } : p,
    );
    const { engine } = await editor({ onSave, initial: { ...savedLine, points, routedWith: undefined } });
    await waitFor(() => expect(engine.insertPoint).toHaveBeenCalledTimes(3));
    await waitFor(() => expect(onSave).toHaveBeenCalled());
    expect(last(onSave).points[2]).toMatchObject({
      features: ["shelter"],
      loading_areas: 3,
      length_m: 40,
      kerb_height_mm: 160,
    });
  });

  it("saves short turns with the route the engine finds between their two stops", async () => {
    const onSave = vi.fn();
    const leg: LegView = {
      ...sampleView(["end_stop", "via", "stop"]).legs[0]!,
      length_m: 812.6,
      time_s: 95.4,
      status: "warning",
      message: "Turning round adds 300 m",
    };
    const engine = Object.assign(fakeEngine(), { turnLeg: vi.fn(() => leg) });
    await editor(
      {
        onSave,
        initial: {
          ...savedLine,
          routedWith: undefined,
          timing: { ...DEFAULT_TIMING, shortTurns: [{ turnAt: 2, backFrom: 0, trips: { every: 2 } }] },
        },
      },
      { engine },
    );
    await waitFor(() => expect(onSave).toHaveBeenCalled());
    expect(engine.turnLeg).toHaveBeenCalledWith(3, 1);
    expect(last(onSave).timing.shortTurns![0]!.route).toEqual({
      coords: leg.coords,
      length_m: 813,
      time_s: 95,
      status: "warning",
      message: "Turning round adds 300 m",
      message_msg: null,
    });
  });
});

describe("Street line editor panel buttons", () => {
  it("optimises and clears the line, and shows the roads the vehicle may use", async () => {
    const { engine } = await editor({}, { sources: true });
    fireEvent.click(screen.getByRole("button", { name: "Optimise" }));
    expect(engine.optimise).toHaveBeenCalled();
    fireEvent.click(screen.getByText("Show usable roads").querySelector("input")!);
    await waitFor(() =>
      expect(vi.mocked(drawRoads)).toHaveBeenLastCalledWith(expect.anything(), {
        type: "FeatureCollection",
        features: [],
      }),
    );
    expect(engine.usableRoads).toHaveBeenCalled();
    fireEvent.click(screen.getByText("Street 3"));
    fireEvent.click(screen.getByRole("button", { name: "Clear line" }));
    expect(engine.clear).toHaveBeenCalled();
    expect(screen.getByText(/^No points yet/)).toBeTruthy();
  });
});

describe("Street line editor project rules", () => {
  it("applies a project rule changed after the line opened", async () => {
    const { engine, rerender } = await editor({ projectRules: { grouping_distance_m: 150 } });
    engine.setSettings.mockClear();
    rerender({ projectRules: { grouping_distance_m: 300 } });
    await waitFor(() =>
      expect(engine.setSettings).toHaveBeenCalledWith(
        expect.objectContaining({ mode: "bus" }),
        expect.objectContaining({ grouping_distance_m: 300 }),
      ),
    );
  });
});

describe("Street line editor junctions", () => {
  it("adds the waits at the GIS tab's junctions and takes the lights out of the traffic delay", async () => {
    const waits = {
      signals_s: 25,
      stop_s: 6,
      all_way_stop_s: 9,
      zebra_s: 2,
      zebra_person_s: 1.5,
      people_per_hour: 300,
    };
    const junctions = [
      { nodes: [42], lonlat: [7.41, 43.73] as [number, number], control: "signals" as const },
    ];
    const { engine } = await editor({ junctions, junctionTiming: { waits, signal_share: 0.25 } });
    await waitFor(() => expect(engine.setJunctions).toHaveBeenCalledWith(junctions));
    expect(engine.setJunctionWaits).toHaveBeenCalledWith(waits);
    expect(engine.setDelayShares).toHaveBeenCalledWith({
      ...DEFAULT_DELAYS,
      mixed_traffic: DEFAULT_DELAYS.mixed_traffic * 0.75,
    });
  });
});
