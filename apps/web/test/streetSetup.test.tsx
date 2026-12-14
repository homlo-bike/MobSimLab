import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { Map as MapLibreMap } from "maplibre-gl";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { strips, stripsFromLanes } from "../src/features/street-setup/CrossSection";
import {
  effective,
  forgetSetups,
  loadSetups,
  parsePeakCars,
  peakCarsDefault,
  upsert,
  verdicts,
} from "../src/features/street-setup/model";
import type { LaneEngine, LaneEngineLoader, LaneGeometry } from "../src/features/street-setup/lanes";
import { StreetSetupEditor } from "../src/features/street-setup/StreetSetupEditor";
import { overviewCells } from "../src/features/street-layout/overview";
import { PLAIN_STREET_COLOR } from "../src/features/street-layout/layers";
import { StreetLayoutLayer } from "../src/features/street-layout/StreetLayoutLayer";
import {
  layoutOf,
  newSection,
  sectionName,
  sectionsFromLanes,
  template,
  totalWidth,
} from "../src/features/street-setup/sections";
import type { JunctionSetup, StreetInfo, StreetSetup } from "../src/features/street-setup/types";
import { addsToSelection, toggleSelection } from "../src/features/street-setup/selection";
import { busDirections, drivenDirections, reroutedLines } from "../src/features/street-setup/reroutes";
import type { LegView, LineView } from "../src/features/street-lines/types";
import { withConsole } from "./console";

afterEach(cleanup);

const HIGH: StreetInfo = {
  way: 100,
  name: "High Street",
  class: "primary",
  main_road: true,
  oneway: false,
  lanes: 2,
  width_m: null,
  maxspeed_kmh: 50,
  bus_lane: false,
  bike_lane: false,
  tram: true,
  coords: [
    [7.414, 43.733],
    [7.416, 43.733],
  ],
};
const BACK: StreetInfo = {
  ...HIGH,
  way: 200,
  name: "Back Lane",
  class: "residential",
  main_road: false,
  tram: false,
};

describe("Street sections", () => {
  it("reduces a layout to what routing reads, like the Rust engine", () => {
    const centre = layoutOf(template("centreBus"));
    expect(centre).toMatchObject({
      carsForward: 2,
      carsBackward: 2,
      busLanes: 2,
      separated: true,
      tram: false,
    });
    // The same bus lanes painted next to the cars are not separated.
    const painted = layoutOf([
      newSection("lane", ["car"], "backward"),
      newSection("lane", ["bus"], "backward"),
      newSection("lane", ["bus"], "forward"),
      newSection("lane", ["car"], "forward"),
    ]);
    expect(painted.separated).toBe(false);
    const tram = layoutOf(template("tramPeople"));
    expect(tram).toMatchObject({
      carsForward: 0,
      carsBackward: 0,
      busForward: false,
      tram: true,
      tramOwnLane: true,
    });
    expect(layoutOf(template("tramBus"))).toMatchObject({ tramOwnLane: true, busLanes: 2 });
    // A tram sharing a lane with cars runs in mixed traffic.
    expect(
      layoutOf([newSection("lane", ["car", "tram"], "backward"), newSection("lane", ["tram"], "forward")])
        .tramOwnLane,
    ).toBe(false);
  });

  it("names sections by who uses them", () => {
    expect(sectionName(newSection("lane"))).toEqual({ key: "new" });
    expect(sectionName(newSection("lane", ["bus"]))).toEqual({ key: "one", user: "bus" });
    expect(sectionName(newSection("lane", ["bus", "car", "taxi"]))).toEqual({ key: "general" });
    expect(sectionName(newSection("lane", ["walk", "bike"]))).toEqual({ key: "shared" });
    expect(sectionName(newSection("lane", ["tram", "car"]))).toEqual({
      key: "mixed",
      users: ["car", "tram"],
    });
    expect(sectionName(newSection("green"))).toEqual({ key: "green" });
    expect(newSection("green").style).toBe("trees");
  });

  it("starts a custom layout from the street's lanes", () => {
    const s = sectionsFromLanes([
      { kind: "pavement", dir: "backward", width: 2.04, rails: false },
      { kind: "kerb", dir: "backward", width: 0.1, rails: false },
      { kind: "traffic", dir: "backward", width: 3.25, rails: true },
      { kind: "bus", dir: "forward", width: 3.3, rails: false },
      { kind: "green", dir: "forward", width: 2, rails: false },
    ]);
    expect(s.map((x) => [x.kind, x.users, x.dir ?? null, x.width])).toEqual([
      ["lane", ["walk"], null, 2],
      ["protection", [], null, 0.3],
      ["lane", ["car", "bus", "taxi", "bike", "tram"], "backward", 3.3],
      ["lane", ["bus", "taxi"], "forward", 3.3],
      ["green", [], null, 2],
    ]);
    expect(totalWidth(s)).toBeCloseTo(10.9);
  });

  it("gives a custom layout's street its values", () => {
    const e = effective(HIGH, { way: 100, sections: template("protectedBike") });
    expect(e).toMatchObject({
      oneway: false,
      trafficLanes: 2,
      busLane: false,
      bikeLane: true,
      separated: true,
    });
    expect(verdicts(HIGH, e).map((v) => v.who)).toEqual(["Cars", "Buses"]);
    const oneWay = effective(HIGH, { way: 100, sections: [newSection("lane", ["car"], "backward")] });
    expect(oneWay.oneway).toBe(true);
  });
});

describe("Street setup model", () => {
  it("takes each value from the setup, else from OpenStreetMap", () => {
    const e = effective(HIGH, undefined);
    expect(e).toMatchObject({
      trafficLanes: 2,
      busLane: false,
      bikeLane: false,
      separated: false,
      tram: null,
    });
    expect(effective({ ...HIGH, lanes: 4, bus_lane: true }, undefined).trafficLanes).toBe(2);
    expect(effective(HIGH, { way: 100, traffic_lanes: 4, bus_lane: true, tram: "own_lane" })).toMatchObject({
      trafficLanes: 4,
      busLane: true,
      tram: "own_lane",
    });
  });

  it("warns for a tram and buses in main-road traffic, and a separated own lane resolves it", () => {
    const mixed = verdicts(HIGH, effective(HIGH, { way: 100, tram: "mixed" }));
    expect(mixed.filter((v) => v.level === "warning").map((v) => v.who)).toEqual([
      "Buses",
      "Trams",
      "Cyclists",
    ]);
    const fixed = verdicts(
      HIGH,
      effective(HIGH, { way: 100, tram: "own_lane", bus_lane: true, separated: true, bike_lane: true }),
    );
    expect(fixed.every((v) => v.level === "ok")).toBe(true);
    const painted = verdicts(HIGH, effective(HIGH, { way: 100, tram: "own_lane" }));
    expect(painted.find((v) => v.who === "Trams")).toMatchObject({ level: "info" });
    // The project's preferences change the delay the texts quote.
    const project = verdicts(HIGH, effective(HIGH, undefined), { mixed_traffic: 0.4, bus_lane: 0.05 });
    expect(project.find((v) => v.who === "Buses")?.text).toMatch(/about 40 % longer/);
  });

  it("draws the cross-section kerb to kerb", () => {
    const e = effective(HIGH, {
      way: 100,
      tram: "own_lane",
      separated: true,
      bus_lane: true,
      bike_lane: true,
    });
    expect(strips(e, false).every((s) => s.width === undefined)).toBe(true);
    expect(strips(e, false).map((s) => s.kind)).toEqual([
      "walk",
      "bike",
      "kerb",
      "bus",
      "kerb",
      "car",
      "kerb",
      "tram",
      "kerb",
      "car",
      "kerb",
      "bus",
      "kerb",
      "bike",
      "walk",
    ]);
  });

  it("takes the street's own lanes, widths and rails when the lane engine has them", () => {
    const list = stripsFromLanes([
      { kind: "footway", dir: "backward", width: 2, rails: false },
      { kind: "kerb", dir: "backward", width: 0.1, rails: false },
      { kind: "tram", dir: "backward", width: 3.1, rails: true },
      { kind: "traffic", dir: "forward", width: 3.2, rails: false },
      { kind: "construction", dir: "forward", width: 1, rails: false },
    ]);
    expect(list).toEqual([
      { kind: "walk", dir: "down", width: 2, rails: false },
      { kind: "kerb", dir: "down", width: 0.1, rails: false },
      { kind: "tram", dir: "down", width: 3.1, rails: true },
      { kind: "car", dir: "up", width: 3.2, rails: false },
      { kind: "buffer", dir: "up", width: 1, rails: false },
    ]);
  });

  it("keeps one setup per street and drops empty ones", () => {
    let list = upsert([], { way: 1, bus_lane: true });
    list = upsert(list, { way: 1, bus_lane: true, bike_lane: true });
    expect(list).toEqual([{ way: 1, bus_lane: true, bike_lane: true }]);
    expect(upsert(list, { way: 1, bus_lane: null, bike_lane: null })).toEqual([]);
    // Setups an older release kept in this browser are read once, then forgotten.
    window.localStorage.setItem("mobsimlab.streetSetups.p1", JSON.stringify(list));
    expect(loadSetups("p1")).toEqual(list);
    expect(loadSetups("other")).toEqual([]);
    forgetSetups("p1");
    expect(loadSetups("p1")).toEqual([]);
  });

  it("takes traffic peaks from the setup, else the default for the road type", () => {
    expect(effective(HIGH, undefined)).toMatchObject({ carsMorningPeak: 900, carsEveningPeak: 900 });
    expect(effective(BACK, undefined).carsMorningPeak).toBe(50);
    expect(peakCarsDefault("trunk_link")).toBe(1500);
    expect(peakCarsDefault("secondary")).toBe(600);
    expect(peakCarsDefault("tertiary")).toBe(300);
    expect(peakCarsDefault("busway")).toBe(0);
    expect(effective(HIGH, { way: 100, cars_morning_peak: 1200, cars_evening_peak: 0 })).toMatchObject({
      carsMorningPeak: 1200,
      carsEveningPeak: 0,
    });
    // A street with only traffic peaks set is kept; clearing them drops it.
    expect(upsert([], { way: 1, cars_evening_peak: 400 })).toEqual([{ way: 1, cars_evening_peak: 400 }]);
    expect(upsert([], { way: 1, cars_evening_peak: null })).toEqual([]);
    expect(parsePeakCars("")).toBeNull();
    expect(parsePeakCars("-5")).toBeNull();
    expect(parsePeakCars("812.6")).toBe(813);
    expect(parsePeakCars("99999")).toBe(8000);
  });
});

/** A map with only what the editor touches. */
const canvasEl = document.createElement("canvas");

function fakeMap(zoom = 16) {
  const handlers = new Map<string, Set<(ev: unknown) => void>>();
  const sources = new Map<string, { setData: ReturnType<typeof vi.fn> }>();
  const layers = new Set<string>();
  const hit = { way: null as number | null, junction: null as string | null };
  const map = {
    on: (t: string, f: (ev: unknown) => void) => handlers.set(t, (handlers.get(t) ?? new Set()).add(f)),
    off: (t: string, f: (ev: unknown) => void) => handlers.get(t)?.delete(f),
    getZoom: () => zoom,
    getBounds: () => ({
      getWest: () => 7.41,
      getSouth: () => 43.73,
      getEast: () => 7.42,
      getNorth: () => 43.735,
    }),
    getSource: (id: string) => sources.get(id),
    addSource: (id: string) => sources.set(id, { setData: vi.fn() }),
    removeSource: (id: string) => sources.delete(id),
    getLayer: (id: string) => (layers.has(id) ? { id } : undefined),
    addLayer: (l: { id: string }) => layers.add(l.id),
    removeLayer: (id: string) => layers.delete(id),
    moveLayer: vi.fn(),
    setFilter: vi.fn(),
    setLayerZoomRange: vi.fn(),
    setPaintProperty: vi.fn(),
    easeTo: vi.fn(),
    boxZoom: { disable: vi.fn(), enable: vi.fn() },
    getCanvas: () => canvasEl,
    queryRenderedFeatures: (_at: unknown, o?: { layers?: string[] }) =>
      o?.layers?.includes("ss-junctions")
        ? hit.junction === null
          ? []
          : [{ properties: { key: hit.junction, crossing: true } }]
        : hit.way === null
          ? []
          : [{ properties: { way: hit.way } }],
  };
  const click = (shiftKey: boolean) =>
    act(() => {
      for (const f of handlers.get("click") ?? [])
        f({ point: { x: 5, y: 5 }, lngLat: { lng: 7.415, lat: 43.733 }, originalEvent: { shiftKey } });
    });
  const tap = (way: number | null) => {
    hit.way = way;
    hit.junction = null;
    click(false);
  };
  /** A click on a street with Shift held: it adds the street to the selection, or takes it out. */
  const tapShift = (way: number) => {
    hit.way = way;
    hit.junction = null;
    click(true);
  };
  /** A click on the junction with this key; with Shift held, it adds to the selection. */
  const tapJunction = (key: string, shift = false) => {
    hit.junction = key;
    click(shift);
  };
  return {
    map: map as unknown as MapLibreMap,
    sources,
    tap,
    tapShift,
    tapJunction,
    setFilter: map.setFilter,
    setLayerZoomRange: map.setLayerZoomRange,
    boxZoom: map.boxZoom,
  };
}

const NO_LANES: LaneEngineLoader = async () => null;

function Harness({
  map,
  onChange,
  loadLanes = NO_LANES,
  trafficSide = "right",
  onJunctionsChange,
  streetLines,
  initialJunctions = [],
}: {
  initialJunctions?: JunctionSetup[];
  map: MapLibreMap;
  onChange: (s: StreetSetup[]) => void;
  loadLanes?: LaneEngineLoader;
  trafficSide?: "right" | "left";
  onJunctionsChange?: (j: JunctionSetup[]) => void;
  streetLines?: { name: string; view: LineView }[];
}) {
  const [setups, setSetups] = useState<StreetSetup[]>([]);
  const [junctions, setJunctions] = useState<JunctionSetup[]>(initialJunctions);
  return (
    <StreetSetupEditor
      map={map}
      setups={setups}
      onChange={(s) => {
        setSetups(s);
        onChange(s);
      }}
      fetchTile={async () => "<osm/>"}
      loadInfos={async () => () => [HIGH, BACK]}
      loadLanes={loadLanes}
      trafficSide={trafficSide}
      streetLines={streetLines}
      junctions={junctions}
      onJunctionsChange={(j) => {
        setJunctions(j);
        onJunctionsChange?.(j);
      }}
    />
  );
}

describe("Selecting several things on the map", () => {
  it("adds or takes out with Shift, Ctrl or Cmd, else selects only the one clicked", () => {
    const key = (x: { id: number }) => x.id;
    const a = { id: 1 };
    const b = { id: 2 };
    expect(addsToSelection({ shiftKey: true })).toBe(true);
    expect(addsToSelection({ metaKey: true })).toBe(true);
    expect(addsToSelection({})).toBe(false);
    expect(addsToSelection(undefined)).toBe(false);
    expect(toggleSelection([a], b, key, false)).toEqual([b]);
    expect(toggleSelection([a], b, key, true)).toEqual([a, b]);
    expect(toggleSelection([a, b], a, key, true)).toEqual([b]);
  });
});

describe("Street setup editor", () => {
  it("loads the streets on screen, sets up a tapped street and shows what it means", async () => {
    const { map, sources, tap } = fakeMap();
    const onChange = vi.fn();
    render(<Harness map={map} onChange={onChange} />);
    await waitFor(() => expect(sources.get("ss-streets")!.setData).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByText("Loading streets…")).toBeNull());
    tap(100);
    const form = screen.getByRole("region", { name: "Street setup: High Street" });
    expect(within(form).getByText(/Mixed traffic on a main road|Inferred from the street/)).toBeTruthy();
    expect(within(form).getByText(/Buses and trolleybuses run in the traffic of a main road/)).toBeTruthy();

    // OpenStreetMap's lanes until the planner customises the street: then a typical layout of it.
    const layout = screen.getByRole("group", { name: "Street layout" });
    expect(within(layout).getByRole("button", { name: "OSM default" }).getAttribute("aria-pressed")).toBe(
      "true",
    );
    fireEvent.click(
      within(screen.getByRole("group", { name: "Street layout" })).getByRole("button", {
        name: "Custom layout",
      }),
    );
    expect(onChange).toHaveBeenLastCalledWith([
      expect.objectContaining({
        way: 100,
        sections: [
          expect.objectContaining({ kind: "lane", users: ["walk"] }),
          expect.objectContaining({ users: ["car", "bus", "taxi", "bike"], dir: "backward" }),
          expect.objectContaining({ users: ["car", "bus", "taxi", "bike"], dir: "forward" }),
          expect.objectContaining({ kind: "lane", users: ["walk"] }),
        ],
      }),
    ]);
    expect(within(form).getByText("Lanes: 1 ↑ with the street, 1 ↓ against it.")).toBeTruthy();

    // A template: bus lanes in the middle behind kerbs, so buses are not held up.
    fireEvent.click(screen.getByRole("button", { name: "Centre bus lanes" }));
    expect(within(form).getByText(/Separated bus lane/)).toBeTruthy();
    const strip = screen.getByRole("listbox", { name: "Sections, left to right" });
    expect(within(strip).getAllByRole("option")).toHaveLength(11);

    // Add a section after the first one and make it a tram lane both ways: a tram in its own lane.
    fireEvent.click(screen.getByRole("button", { name: "+ Add section" }));
    const picked = screen.getByRole("region", { name: "Selected section: New section" });
    expect(within(picked).getByText("2 of 12")).toBeTruthy();
    fireEvent.click(within(picked).getByRole("button", { name: "Trams" }));
    expect(screen.getByRole("region", { name: "Selected section: Tram lane" })).toBeTruthy();
    fireEvent.click(
      within(screen.getByRole("group", { name: "Direction" })).getByRole("button", { name: "↕ Both" }),
    );
    let last = onChange.mock.lastCall![0][0] as StreetSetup;
    expect(last.sections![1]).toMatchObject({ kind: "lane", users: ["tram"], dir: "both" });
    // Buses may share it: mixed traffic of trams and buses, still no cars.
    fireEvent.click(
      within(screen.getByRole("group", { name: "Who can use it?" })).getByRole("button", { name: "Buses" }),
    );
    expect(screen.getByRole("region", { name: "Selected section: Buses + Trams" })).toBeTruthy();
    // Move it next to the centre, then remove it again.
    fireEvent.click(screen.getByRole("button", { name: "Move right" }));
    last = onChange.mock.lastCall![0][0] as StreetSetup;
    expect(last.sections![2]).toMatchObject({ users: ["tram", "bus"] });
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    expect((onChange.mock.lastCall![0][0] as StreetSetup).sections).toHaveLength(11);

    // Trams and people only: no cars and no buses on the street.
    fireEvent.click(screen.getByRole("button", { name: "Trams and people only" }));
    expect(within(form).getByText(/No lane for cars/)).toBeTruthy();
    expect(within(form).getByText(/No lane lets buses in/)).toBeTruthy();
    expect(screen.queryByRole("group", { name: "Traffic at peak" })).toBeNull();
    // Back to OpenStreetMap's lanes.
    fireEvent.click(within(layout).getByRole("button", { name: "OSM default" }));
    expect(onChange).toHaveBeenLastCalledWith([]);
    fireEvent.click(
      within(screen.getByRole("group", { name: "Street layout" })).getByRole("button", {
        name: "Custom layout",
      }),
    );
    expect(screen.getByText("Streets set up · 1")).toBeTruthy();

    // Traffic peaks: empty shows the road type's default; a typed value is saved per direction.
    const traffic = screen.getByRole("group", { name: "Traffic at peak" });
    expect(within(traffic).getByText(/Empty: 900, the default/)).toBeTruthy();
    const morning = within(traffic).getByLabelText(/Morning peak, 7:00–9:00/) as HTMLInputElement;
    expect(morning.placeholder).toBe("900");
    fireEvent.change(morning, { target: { value: "1200" } });
    fireEvent.change(within(traffic).getByLabelText(/Evening peak, 16:00–19:00/), {
      target: { value: "1400" },
    });
    expect(onChange).toHaveBeenLastCalledWith([
      expect.objectContaining({ way: 100, cars_morning_peak: 1200, cars_evening_peak: 1400 }),
    ]);
    expect(screen.getByText(/1200 cars\/h morning · 1400 cars\/h evening/)).toBeTruthy();
    fireEvent.change(morning, { target: { value: "" } });
    expect(onChange).toHaveBeenLastCalledWith([expect.objectContaining({ cars_morning_peak: null })]);

    fireEvent.click(screen.getByRole("button", { name: "Reset to OpenStreetMap" }));
    expect(onChange).toHaveBeenLastCalledWith([]);

    tap(null);
    expect(screen.getByText(/No street selected/)).toBeTruthy();
  });

  it("draws the lanes of the streets on screen and redraws them when a setup changes", async () => {
    const { map, sources, tap, setLayerZoomRange } = fakeMap();
    const shapes: LaneGeometry = {
      lanes: [
        {
          kind: "bus",
          way: 100,
          layer: 0,
          ring: [7.411, 43.731, 7.412, 43.731, 7.412, 43.732, 7.411, 43.731],
        },
      ],
      junctions: [
        {
          ring: [7.412, 43.731, 7.413, 43.731, 7.413, 43.732, 7.412, 43.731],
          nodes: [1],
          ways: [100],
          crossing: true,
          signals: false,
        },
      ],
      lines: [{ kind: "centre", layer: 0, path: [7.411, 43.731, 7.412, 43.731] }],
      roads: [
        {
          way: 100,
          lanes: [
            { kind: "pavement", dir: "backward", width: 1.5, rails: false },
            { kind: "parking", dir: "backward", width: 2.5, rails: false },
            { kind: "traffic", dir: "backward", width: 3, rails: true },
            { kind: "traffic", dir: "forward", width: 3, rails: true },
            { kind: "bus", dir: "forward", width: 3.05, rails: false },
            { kind: "pavement", dir: "forward", width: 1.5, rails: false },
          ],
        },
      ],
      driving_side: "right",
    };
    const engine = {
      addTile: vi.fn(),
      build: vi.fn(async () => shapes),
      swept: vi.fn(async () => ({ places: [], min_radius_m: 0 })),
      dispose: vi.fn(),
    } satisfies LaneEngine;
    const { unmount } = render(
      <Harness map={map} onChange={() => {}} loadLanes={async () => engine} trafficSide="left" />,
    );
    await waitFor(() => expect(engine.build).toHaveBeenCalled());
    // Every loaded tile goes to the engine, and the tiles on screen are built.
    const keys = engine.addTile.mock.calls.map((c) => c[0]);
    expect(keys.length).toBeGreaterThan(0);
    expect(engine.addTile).toHaveBeenCalledWith(keys[0], "<osm/>");
    // Traffic keeps to the project's side (Project preferences).
    expect(engine.build).toHaveBeenLastCalledWith(keys, [], "left");
    await waitFor(() => expect(sources.get("st-lanes")!.setData).toHaveBeenCalled());
    const drawn = sources.get("st-lanes")!.setData.mock.lastCall![0];
    expect(drawn.features[0]).toMatchObject({
      properties: { kind: "bus", way: 100 },
      geometry: {
        type: "Polygon",
        coordinates: [
          [
            [7.411, 43.731],
            [7.412, 43.731],
            [7.412, 43.732],
            [7.411, 43.731],
          ],
        ],
      },
    });
    // The street layout draws the junctions; the tool keeps them to tap.
    expect(sources.get("st-junctions")!.setData.mock.lastCall![0].features).toHaveLength(1);
    expect(sources.get("ss-junctions")!.setData.mock.lastCall![0].features).toHaveLength(1);
    expect(sources.get("st-markings")!.setData.mock.lastCall![0].features[0].properties.kind).toBe("centre");
    // The street lines make way for the lanes from zoom 16, fading out over half a zoom level.
    expect(setLayerZoomRange).toHaveBeenCalledWith("st-streets", 13, 16.5);
    expect(screen.getByText("Lanes, from zoom 16")).toBeTruthy();

    // The cross-section shows the street's own lanes, at their widths.
    tap(100);
    const section = screen.getByRole("img", { name: /^Cross-section/ });
    expect(section.getAttribute("aria-label")).toBe(
      "Cross-section: pavement, parking lane, traffic lane, traffic lane, bus lane, pavement",
    );
    expect((section.children[1] as HTMLElement).style.flex).toMatch(/^2\.5 1 0/);

    // Customising starts from the street's own lanes, and the layout is drawn on the map.
    fireEvent.click(
      within(screen.getByRole("group", { name: "Street layout" })).getByRole("button", {
        name: "Custom layout",
      }),
    );
    await waitFor(() =>
      expect(engine.build).toHaveBeenLastCalledWith(
        keys,
        [
          expect.objectContaining({
            way: 100,
            sections: [
              expect.objectContaining({ users: ["walk"], width: 1.5 }),
              expect.objectContaining({ kind: "parking", width: 2.5 }),
              expect.objectContaining({ users: ["car", "bus", "taxi", "bike", "tram"], dir: "backward" }),
              expect.objectContaining({ users: ["car", "bus", "taxi", "bike", "tram"], dir: "forward" }),
              expect.objectContaining({ users: ["bus", "taxi"], dir: "forward", width: 3.1 }),
              expect.objectContaining({ users: ["walk"] }),
            ],
          }),
        ],
        "left",
      ),
    );
    unmount();
    expect(engine.dispose).toHaveBeenCalled();
  });

  it("shows the traffic control only for selected junctions, and sets several at once", async () => {
    const { map, tap, tapJunction, setFilter } = fakeMap();
    const ring = (x: number) => [x, 43.731, x + 0.001, 43.731, x + 0.001, 43.732, x, 43.731];
    const shapes: LaneGeometry = {
      lanes: [],
      junctions: [
        { ring: ring(7.411), nodes: [1], ways: [100, 200], crossing: true, signals: true },
        { ring: ring(7.413), nodes: [2], ways: [100], crossing: true, signals: false },
      ],
      lines: [],
      roads: [],
      driving_side: "right",
    };
    const engine = {
      addTile: vi.fn(),
      build: vi.fn(async () => shapes),
      swept: vi.fn(async () => ({ places: [], min_radius_m: 0 })),
      dispose: vi.fn(),
    } satisfies LaneEngine;
    const onJunctionsChange = vi.fn();
    render(
      <Harness
        map={map}
        onChange={() => {}}
        loadLanes={async () => engine}
        onJunctionsChange={onJunctionsChange}
      />,
    );
    await waitFor(() => expect(engine.build).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByText("Loading streets…")).toBeNull());
    // Nothing selected: no traffic control settings.
    expect(screen.queryByRole("group", { name: "Traffic control" })).toBeNull();

    // One junction: its name, what OSM maps, and the choices.
    tapJunction("1");
    expect(screen.getByRole("heading", { name: "High Street / Back Lane" })).toBeTruthy();
    expect(screen.getByText("OpenStreetMap: traffic lights")).toBeTruthy();
    expect(setFilter).toHaveBeenLastCalledWith("ss-junction-selected", [
      "in",
      ["get", "key"],
      ["literal", ["1"]],
    ]);
    // A click on a selected junction takes it out again.
    tapJunction("1");
    expect(screen.queryByRole("group", { name: "Traffic control" })).toBeNull();
    tapJunction("2");
    expect(screen.getByText("OpenStreetMap: no traffic lights or stop signs")).toBeTruthy();

    // A click on another junction adds it: one choice for both.
    tapJunction("1");
    const panel = screen.getByRole("region", { name: "Junctions selected: 2" });
    expect(within(panel).getByText("Traffic lights: 1 · No control: 1")).toBeTruthy();
    const control = within(panel).getByRole("group", { name: "Traffic control" });
    // Both follow OpenStreetMap, so that choice is marked.
    expect(within(control).getByRole("button", { name: "As in OpenStreetMap", pressed: true })).toBeTruthy();
    fireEvent.click(within(control).getByRole("button", { name: "All-way stop" }));
    expect(onJunctionsChange).toHaveBeenLastCalledWith([
      expect.objectContaining({ nodes: [2], control: "all_way_stop", signals: false }),
      expect.objectContaining({
        nodes: [1],
        control: "all_way_stop",
        signals: false,
        name: "High Street / Back Lane",
      }),
    ]);
    expect(within(control).getByRole("button", { name: "All-way stop", pressed: true })).toBeTruthy();
    expect(screen.getByText("Junctions set up · 2")).toBeTruthy();
    // Different settings: no choice is marked until one is made for all.
    fireEvent.click(
      within(panel).getByRole("button", { name: "Take High Street / Back Lane out of the selection" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Traffic lights", pressed: false }));
    tapJunction("1", true);
    const mixed = screen.getByRole("region", { name: "Junctions selected: 2" });
    expect(within(mixed).getByText(/They differ now/)).toBeTruthy();
    expect(
      within(within(mixed).getByRole("group", { name: "Traffic control" })).queryByRole("button", {
        pressed: true,
      }),
    ).toBeNull();
    // At traffic lights people cross on their green: no priority crossings to set.
    expect(
      within(within(mixed).getByRole("group", { name: "Pedestrian crossings" })).getByRole("button", {
        name: "People go first",
      }),
    ).toHaveProperty("disabled", false);

    // Take one out of the selection; back to the panel of one junction.
    fireEvent.click(
      within(mixed).getByRole("button", { name: "Take High Street / Back Lane out of the selection" }),
    );
    expect(screen.getByRole("region", { name: "Junction" })).toBeTruthy();
    expect(
      within(screen.getByRole("group", { name: "Pedestrian crossings" })).getByRole("button", {
        name: "People go first",
      }),
    ).toHaveProperty("disabled", true);
    // As OSM maps it: its setup is removed.
    fireEvent.click(
      within(screen.getByRole("group", { name: "Traffic control" })).getByRole("button", {
        name: "As in OpenStreetMap",
      }),
    );
    expect(onJunctionsChange).toHaveBeenLastCalledWith([expect.objectContaining({ nodes: [1] })]);
    // A click on a street clears the junctions.
    tap(100);
    expect(screen.queryByRole("group", { name: "Traffic control" })).toBeNull();
  });

  it("makes a two-way stop with the biggest street as its main road, which the planner can change", async () => {
    const { map, tapJunction } = fakeMap();
    const ring = [7.411, 43.731, 7.412, 43.731, 7.412, 43.732, 7.411, 43.731];
    // High Street (100) runs west-east through the junction; Back Lane (200) comes in from the south.
    const end = (way: number, across: number[]) => ({
      way,
      across,
      stop_line: [],
      crossing: [],
      zebra: [],
      sign: [],
      walk_left: true,
      walk_right: true,
      osm_stop: false,
    });
    const shapes: LaneGeometry = {
      lanes: [],
      junctions: [
        {
          ring,
          nodes: [1],
          ways: [100, 200],
          crossing: true,
          signals: false,
          approaches: [
            end(100, [7.411, 43.7316, 7.411, 43.7314]),
            end(100, [7.412, 43.7314, 7.412, 43.7316]),
            end(200, [7.4114, 43.731, 7.4116, 43.731]),
          ],
          osm_control: "none",
          osm_zebra: false,
        },
      ],
      lines: [],
      roads: [],
      driving_side: "right",
    };
    const engine = {
      addTile: vi.fn(),
      build: vi.fn(async () => shapes),
      swept: vi.fn(async () => ({ places: [], min_radius_m: 0 })),
      dispose: vi.fn(),
    } satisfies LaneEngine;
    const onJunctionsChange = vi.fn();
    render(
      <Harness
        map={map}
        onChange={() => {}}
        loadLanes={async () => engine}
        onJunctionsChange={onJunctionsChange}
      />,
    );
    await waitFor(() => expect(engine.build).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByText("Loading streets…")).toBeNull());
    tapJunction("1");
    fireEvent.click(screen.getByRole("button", { name: "Two-way stop" }));
    expect(onJunctionsChange).toHaveBeenLastCalledWith([
      expect.objectContaining({ nodes: [1], control: "two_way_stop", signals: false, main: [100] }),
    ]);
    const main = screen.getByRole("group", { name: "Main road" });
    expect(within(main).getByRole("button", { name: "High Street", pressed: true })).toBeTruthy();
    // Back Lane joins the main road.
    fireEvent.click(within(main).getByRole("button", { name: "Back Lane", pressed: false }));
    expect(onJunctionsChange).toHaveBeenLastCalledWith([
      expect.objectContaining({ control: "two_way_stop", main: [100, 200] }),
    ]);
    // Zebra crossings where people on foot go first.
    fireEvent.click(screen.getByRole("button", { name: "People go first" }));
    expect(onJunctionsChange).toHaveBeenLastCalledWith([
      expect.objectContaining({ control: "two_way_stop", main: [100, 200], priority_crossings: true }),
    ]);
  });

  it("names a junction saved without its streets' names once its streets are drawn, and saves the name", async () => {
    const { map, tapJunction } = fakeMap();
    const ring = (x: number) => [x, 43.731, x + 0.001, 43.731, x + 0.001, 43.732, x, 43.731];
    const shapes: LaneGeometry = {
      lanes: [],
      junctions: [
        { ring: ring(7.411), nodes: [1], ways: [100, 200], crossing: true, signals: false },
        { ring: ring(7.413), nodes: [2], ways: [100], crossing: true, signals: false },
      ],
      lines: [],
      roads: [],
      driving_side: "right",
    };
    const engine = {
      addTile: vi.fn(),
      build: vi.fn(async () => shapes),
      swept: vi.fn(async () => ({ places: [], min_radius_m: 0 })),
      dispose: vi.fn(),
    } satisfies LaneEngine;
    const onJunctionsChange = vi.fn();
    render(
      <Harness
        map={map}
        onChange={() => {}}
        loadLanes={async () => engine}
        onJunctionsChange={onJunctionsChange}
        initialJunctions={[{ nodes: [1], signals: true, lonlat: [7.4115, 43.7315] }]}
      />,
    );
    const list = await screen.findByRole("region", { name: "Junctions set up · 1" });
    await waitFor(() => expect(within(list).getByText("High Street / Back Lane")).toBeTruthy());
    // Saved with the junction, so the list names it after a reload too.
    await waitFor(() =>
      expect(onJunctionsChange).toHaveBeenCalledWith([
        expect.objectContaining({ nodes: [1], signals: true, name: "High Street / Back Lane" }),
      ]),
    );
    expect(onJunctionsChange).toHaveBeenCalledTimes(1);
    // The next change of control stores the name with the junction.
    tapJunction("2");
    fireEvent.click(screen.getByRole("button", { name: "No control" }));
    expect(onJunctionsChange).toHaveBeenLastCalledWith([
      expect.objectContaining({ nodes: [1], signals: true, name: "High Street / Back Lane" }),
      expect.objectContaining({ nodes: [2], control: "none", signals: false, name: "High Street" }),
    ]);
  });

  it("turns off box zoom while open, so Shift-click reaches junctions and streets", () => {
    const { map, boxZoom } = fakeMap();
    const { unmount } = render(<Harness map={map} onChange={vi.fn()} />);
    // MapLibre's box zoom takes Shift and swallows the click that follows.
    expect(boxZoom.disable).toHaveBeenCalled();
    expect(boxZoom.enable).not.toHaveBeenCalled();
    unmount();
    expect(boxZoom.enable).toHaveBeenCalled();
  });

  it("sets several streets at once: one street's layout for all, and their peak traffic", async () => {
    const { map, sources, tap } = fakeMap();
    const onChange = vi.fn();
    render(<Harness map={map} onChange={onChange} />);
    await waitFor(() => expect(sources.get("ss-streets")!.setData).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByText("Loading streets…")).toBeNull());
    tap(100);
    fireEvent.click(
      within(screen.getByRole("group", { name: "Street layout" })).getByRole("button", {
        name: "Custom layout",
      }),
    );
    const sections = (onChange.mock.lastCall![0] as StreetSetup[])[0]!.sections;
    // A click on another street adds it to the selection.
    tap(200);
    const panel = screen.getByRole("region", { name: "Streets selected: 2" });
    // Only what they share: no cross-section of one street.
    expect(screen.queryByRole("listbox", { name: "Sections, left to right" })).toBeNull();
    fireEvent.click(within(panel).getByRole("button", { name: "Use the layout of High Street for all" }));
    let last = onChange.mock.lastCall![0] as StreetSetup[];
    expect(last.find((s) => s.way === 200)?.sections).toEqual(sections);
    // Peak traffic differs until it is typed once for both.
    const morning = within(panel).getAllByRole("spinbutton")[0] as HTMLInputElement;
    expect(morning.value).toBe("");
    fireEvent.change(morning, { target: { value: "600" } });
    last = onChange.mock.lastCall![0] as StreetSetup[];
    expect(last.map((s) => s.cars_morning_peak)).toEqual([600, 600]);
    // A click on a selected street takes it out again: one street shows its own panel.
    tap(100);
    expect(screen.getByRole("region", { name: "Street setup: Back Lane" })).toBeTruthy();
    tap(200);
    tap(100);
    expect(screen.getByRole("region", { name: "Street setup: High Street" })).toBeTruthy();
  });

  it("says so when the lanes cannot be drawn, and keeps the street lines", async () => {
    const { map, setLayerZoomRange } = fakeMap();
    const engine: LaneEngine = {
      addTile: () => {},
      build: async () => {
        throw new Error("no junctions");
      },
      swept: async () => ({ places: [], min_radius_m: 0 }),
      dispose: () => {},
    };
    render(withConsole(<Harness map={map} onChange={() => {}} loadLanes={async () => engine} />));
    expect(await screen.findByText(/The lanes could not be drawn/)).toBeTruthy();
    // The street lines stay at every zoom.
    expect(setLayerZoomRange).toHaveBeenCalledWith("st-streets", 13, 24);
  });

  it("asks to zoom in before loading streets", async () => {
    const { map } = fakeMap(11);
    render(withConsole(<Harness map={map} onChange={() => {}} />));
    expect(await screen.findByText(/Zoom in to street level/)).toBeTruthy();
  });
});

/** A saved line whose one leg drives along High Street from west to east (with the way as drawn). */
function lineAlongHigh(name: string, eastward = true): { name: string; view: LineView } {
  const coords: [number, number][] = [
    [7.4145, 43.733],
    [7.415, 43.733],
    [7.4155, 43.733],
  ];
  const leg = {
    index: 0,
    ways: [100],
    coords: eastward ? coords : [...coords].reverse(),
  } as unknown as LegView;
  return { name, view: { legs: [leg] } as unknown as LineView };
}

describe("Street setup changes that re-route saved bus lines", () => {
  const walkOnly: StreetSetup = {
    way: 100,
    sections: [newSection("lane", ["walk"]), newSection("lane", ["walk"])],
  };

  it("reads which ways buses may drive, as the street routing does", () => {
    expect(busDirections(HIGH, undefined)).toEqual([true, true]);
    expect(busDirections(HIGH, { way: 100, oneway: true })).toEqual([true, false]);
    expect(busDirections(HIGH, walkOnly)).toEqual([false, false]);
    expect(busDirections(HIGH, { way: 100, sections: template("tramPeople") })).toEqual([false, false]);
    expect(busDirections(HIGH, { way: 100, sections: template("centreBus") })).toEqual([true, true]);
    expect(busDirections({ ...HIGH, class: "pedestrian" }, undefined)).toEqual([false, false]);
  });

  it("reads which way a route drives along a street", () => {
    expect(drivenDirections(lineAlongHigh("A").view.legs[0]!.coords, HIGH.coords)).toEqual([true, false]);
    expect(drivenDirections(lineAlongHigh("A", false).view.legs[0]!.coords, HIGH.coords)).toEqual([
      false,
      true,
    ]);
  });

  it("lists lines driving along a street closed to buses, or against a street made one-way", () => {
    const infos = new Map([[100, HIGH]]);
    const lines = [lineAlongHigh("East"), lineAlongHigh("West", false)];
    expect(reroutedLines([], [walkOnly], infos, lines).map((r) => r.line)).toEqual(["East", "West"]);
    expect(reroutedLines([], [{ way: 100, oneway: true }], infos, lines)).toEqual([
      { line: "West", street: "High Street", way: 100 },
    ]);
    expect(reroutedLines([], [{ way: 100, bus_lane: true }], infos, lines)).toEqual([]);
    // Opening a street again re-routes no one.
    expect(reroutedLines([walkOnly], [], infos, lines)).toEqual([]);
  });

  it("asks before a change that sends saved lines round a street", async () => {
    const { map, sources, tap } = fakeMap();
    const onChange = vi.fn();
    render(<Harness map={map} onChange={onChange} streetLines={[lineAlongHigh("Line 12")]} />);
    await waitFor(() => expect(sources.get("ss-streets")!.setData).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByText("Loading streets…")).toBeNull());
    tap(100);
    fireEvent.click(
      within(screen.getByRole("group", { name: "Street layout" })).getByRole("button", {
        name: "Custom layout",
      }),
    );
    expect(onChange).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Trams and people only" }));
    const ask = screen.getByRole("alertdialog", { name: /sends saved bus lines round a street/ });
    expect(within(ask).getByText("Line 12 no longer drives along High Street")).toBeTruthy();
    expect(onChange).toHaveBeenCalledTimes(1);
    fireEvent.click(within(ask).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(onChange).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Trams and people only" }));
    fireEvent.click(screen.getByRole("button", { name: "Save anyway" }));
    expect(onChange).toHaveBeenCalledTimes(2);
    expect((onChange.mock.lastCall![0][0] as StreetSetup).sections).toHaveLength(6);
  });
});

describe("The street layout on every map tab", () => {
  it("draws the streets lane by lane, with the street setups, and a tram lane without track as an empty strip", async () => {
    const { map, sources } = fakeMap(17);
    const added: string[] = [];
    const build = vi.fn(async (): Promise<LaneGeometry> => ({
      lanes: [
        {
          kind: "traffic",
          way: 100,
          layer: 0,
          ring: [7.414, 43.733, 7.416, 43.733, 7.416, 43.7331, 7.414, 43.733],
        },
        {
          kind: "tram_space",
          way: 100,
          layer: 1,
          structure: "bridge",
          ring: [7.414, 43.7331, 7.416, 43.7331, 7.416, 43.7332, 7.414, 43.7331],
        },
      ],
      junctions: [],
      lines: [],
      roads: [],
      driving_side: "right",
    }));
    const engine = {
      addTile: (k: string) => added.push(k),
      build,
      dispose: vi.fn(),
    } as unknown as LaneEngine;
    const setups: StreetSetup[] = [{ way: 100, tram: "own_lane" }];
    const fetchTile = async () => "<osm/>";
    const { unmount } = render(
      <StreetLayoutLayer
        map={map}
        setups={setups}
        fetchTile={fetchTile}
        loadInfos={async () => () => [HIGH, BACK]}
        loadLanes={async () => engine}
      />,
    );
    await waitFor(() => expect(sources.get("st-lanes")!.setData).toHaveBeenCalled());
    expect(added.length).toBeGreaterThan(0);
    expect(build).toHaveBeenLastCalledWith(expect.any(Array), setups, "right");
    const data = sources.get("st-lanes")!.setData.mock.lastCall![0] as {
      features: { properties: { kind: string; structure: string } }[];
    };
    expect(data.features.map((f) => [f.properties.kind, f.properties.structure])).toEqual([
      ["traffic", "ground"],
      ["tram_space", "bridge"],
    ]);
    // Street lines coloured by transit priority with the setups applied: High Street's own tram lane is painted.
    const lines = sources.get("st-streets")!.setData.mock.lastCall![0] as {
      features: { properties: { way: number; priority: string; setup: boolean } }[];
    };
    expect(lines.features.find((f) => f.properties.way === 100)!.properties).toMatchObject({
      priority: "painted",
      setup: true,
    });
    unmount();
    expect(sources.has("st-lanes")).toBe(false);
  });

  it("draws the street lines in one grey outside the GIS tab, without the priority colours (O23)", () => {
    const { map } = fakeMap(14);
    const m = map as unknown as { addLayer: (l: { id: string; paint?: Record<string, unknown> }) => void };
    const add = m.addLayer;
    const specs: { id: string; paint?: Record<string, unknown> }[] = [];
    m.addLayer = (l) => {
      specs.push(l);
      add(l);
    };
    render(<StreetLayoutLayer map={map} setups={[]} loadInfos={async () => () => []} loadLanes={NO_LANES} />);
    for (const id of ["st-tunnels", "st-streets", "st-bridges"])
      expect(specs.find((l) => l.id === id)!.paint!["line-color"]).toBe(PLAIN_STREET_COLOR);
  });

  it("reads the street lines of the whole view from the project's import when zoomed out, with bridges and tunnels", async () => {
    const { map, sources } = fakeMap(14);
    const fetchTile = vi.fn(async () => "<osm/>");
    const fetchOverview = vi.fn(async () => "<osm overview/>");
    const parse = vi.fn((xml: string) =>
      xml.includes("overview")
        ? [
            { ...HIGH, bridge: true, layer: 1 },
            { ...BACK, tunnel: true, layer: -1 },
          ]
        : [],
    );
    render(
      <StreetLayoutLayer
        map={map}
        setups={[]}
        fetchTile={fetchTile}
        fetchOverview={fetchOverview}
        loadInfos={async () => parse}
        loadLanes={NO_LANES}
      />,
    );
    await waitFor(() =>
      expect(sources.get("st-streets")!.setData.mock.lastCall![0].features).toHaveLength(2),
    );
    // One read for the view, snapped outwards to the 0.05° grid; no street tiles.
    expect(fetchOverview).toHaveBeenCalledWith([7.4, 43.7, 7.45, 43.75]);
    expect(fetchTile).not.toHaveBeenCalled();
    const props = (
      sources.get("st-streets")!.setData.mock.lastCall![0] as {
        features: { properties: { way: number; bridge: boolean; tunnel: boolean; layer: number } }[];
      }
    ).features.map((f) => f.properties);
    expect(props).toEqual([
      expect.objectContaining({ way: 100, bridge: true, tunnel: false, layer: 1 }),
      expect.objectContaining({ way: 200, bridge: false, tunnel: true, layer: -1 }),
    ]);
  });

  it("splits a wide view into 0.05° squares, nearest to the centre first", () => {
    const cells = overviewCells([36.21, 33.46, 36.34, 33.54]);
    expect(cells).toHaveLength(3 * 2);
    expect(cells[0]).toEqual([36.25, 33.45, 36.3, 33.5]);
    for (const [w, s, e, n] of cells) {
      expect(e - w).toBeCloseTo(0.05);
      expect(n - s).toBeCloseTo(0.05);
    }
    // A view inside one square reads that square only.
    expect(overviewCells([7.41, 43.71, 7.44, 43.74])).toEqual([[7.4, 43.7, 7.45, 43.75]]);
  });

  it("reads the street tiles when the project's import does not hold the view", async () => {
    const { map, sources } = fakeMap(14);
    const fetchTile = vi.fn(async () => "<osm/>");
    render(
      <StreetLayoutLayer
        map={map}
        setups={[]}
        fetchTile={fetchTile}
        fetchOverview={async () => null}
        loadInfos={async () => () => [HIGH]}
        loadLanes={NO_LANES}
      />,
    );
    await waitFor(() => expect(fetchTile).toHaveBeenCalled());
    await waitFor(() =>
      expect(sources.get("st-streets")!.setData.mock.lastCall![0].features).toHaveLength(1),
    );
  });
});
