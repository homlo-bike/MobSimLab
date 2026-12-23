/**
 * Ferries and lines drawn where they run (bug log batch 4: JP-1, BEI-8, BEI-S, BEI-V, Beirut ferries test):
 * the journey planner's network and rides follow street lines, tracks and a ferry's legs; the strip map of a
 * ferry measures along its legs, counts its layover, shows no ground and fits its heading; the network map keeps
 * names inside the drawing; a via-point click on a pier marker is kept.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

// Markers keep their element, so a test can click a pier marker.
const markers: HTMLElement[] = [];
vi.mock("maplibre-gl", () => ({
  Marker: class {
    constructor(opts: { element: HTMLElement }) {
      markers.push(opts.element);
    }
    setLngLat() {
      return this;
    }
    addTo() {
      return this;
    }
    on() {
      return this;
    }
    remove() {}
  },
}));
vi.mock("../src/kits/mapLayers", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/kits/mapLayers")>()),
  ensureKitLayers: vi.fn(),
  removeKitLayers: vi.fn(),
  setKitColor: vi.fn(),
  drawKit: vi.fn(),
}));
vi.mock("../src/map/mapCursor", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/map/mapCursor")>()),
  useMapCursor: vi.fn(),
}));

import type { Map as MapLibreMap } from "maplibre-gl";
import * as wasm from "../src/wasm/mode-kits/mode_kits_wasm.js";
import { networkToGeoJson } from "../src/features/journey-planner/mapLayers";
import { pluginLineTimetable, type PluginLineInput } from "../src/features/journey-planner/network";
import { pluginRidePath, ridePath } from "../src/features/journey-planner/rides";
import type { LonLat } from "../src/features/journey-planner/types";
import { onWater, schematicNetwork } from "../src/features/schematic/lines";
import { placeLabels } from "../src/features/schematic/paths";
import { StripMap } from "../src/features/schematic/StripMap";
import { pluginLineOf, type SavedPluginLine } from "../src/kits/saved";
import { WaterRouteEditor, type WaterDoc } from "../src/kits/WaterRouteEditor";
import { pluginTools } from "../src/plugins/registry";

beforeAll(async () => {
  // Built by tools/wasm/build-mode-kits.sh; load its bytes from disk.
  const file = resolve(__dirname, "../src/wasm/mode-kits/mode_kits_wasm_bg.wasm");
  await wasm.default({ module_or_path: readFileSync(file) });
});

afterEach(() => {
  cleanup();
  markers.length = 0;
});

// A coastal ferry of three piers: each leg bends out to sea (north) and back, so it is longer than the straight
// line between its piers, which crosses the land.
const piers: LonLat[] = [
  [35.5, 33.9],
  [35.52, 33.9],
  [35.54, 33.9],
];
const legs: LonLat[][] = [
  [piers[0]!, [35.51, 33.91], piers[1]!],
  [piers[1]!, [35.53, 33.91], piers[2]!],
];
const ferry: PluginLineInput = {
  id: "ferry",
  name: "F1",
  mode: "ferry",
  color: "#0369a1",
  stops: piers.map((lonlat, i) => ({ name: `Pier ${i + 1}`, lonlat })),
  directions: [
    [
      { stop: 0, run_s: 0, dwell_s: 60 },
      { stop: 1, run_s: 600, dwell_s: 60 },
      { stop: 2, run_s: 600, dwell_s: 60 },
    ],
    [
      { stop: 2, run_s: 0, dwell_s: 60 },
      { stop: 1, run_s: 600, dwell_s: 60 },
      { stop: 0, run_s: 600, dwell_s: 60 },
    ],
  ],
  headwayS: 1800,
};
const withLegs: PluginLineInput = { ...ferry, legPaths: legs, layoverS: 600 };

describe("a ferry's way over the water", () => {
  it("is taken from the noise shape saved with the line, with the layover", () => {
    const saved: SavedPluginLine = {
      kit: "water-route",
      doc: {},
      line: ferry,
      noise: {
        kit: "water-route",
        mode: "ferry",
        vessel: "monohull",
        headway_s: 1800,
        legs: legs.map((path) => ({ path, length_m: 2000, time_s: 600 })),
        // Dwell 60 s at every call both ways (6 calls) and 300 s of layover at each end.
        berths: [
          { lonlat: piers[0]!, name: "Pier 1", docked_s: 60 + 60 + 300 },
          { lonlat: piers[1]!, name: "Pier 2", docked_s: 60 + 60 },
          { lonlat: piers[2]!, name: "Pier 3", docked_s: 60 + 60 + 300 },
        ],
      },
    };
    const line = pluginLineOf(saved)!;
    expect(line.legPaths).toEqual(legs);
    expect(line.layoverS).toBe(600);
    // A cable car keeps its straight spans; a line not drawn yet is none.
    expect(pluginLineOf({ ...saved, kit: "straight-spans", noise: null })).toBe(ferry);
    expect(pluginLineOf({ ...saved, line: null })).toBeNull();
    // Legs that do not match the calls are not used.
    expect(
      pluginLineOf({ ...saved, noise: { ...saved.noise!, legs: [] } as never })!.legPaths,
    ).toBeUndefined();
  });

  it("is where a ride on the ferry is drawn, both ways and across a pier", () => {
    expect(pluginRidePath(withLegs, 0, 1)).toEqual(legs[0]);
    expect(pluginRidePath(withLegs, 0, 2)).toEqual([...legs[0]!, ...legs[1]!.slice(1)]);
    expect(pluginRidePath(withLegs, 2, 1)).toEqual([...legs[1]!].reverse());
    expect(pluginRidePath(ferry, 0, 1)).toBeNull();
    // A loop calling at pier 0 again: from pier 2 back to pier 0 runs on along the last leg.
    const back: LonLat[] = [piers[2]!, [35.52, 33.92], piers[0]!];
    const loop: PluginLineInput = {
      ...withLegs,
      directions: [[0, 1, 2, 0].map((stop) => ({ stop, run_s: 600, dwell_s: 60 }))],
      legPaths: [...legs, back],
    };
    expect(pluginRidePath(loop, 2, 0)).toEqual(back);
    expect(pluginRidePath(loop, 0, 1)).toEqual(legs[0]);
    const sources = { street: new Map(), tracks: [], plugin: new Map([["plugin:ferry", withLegs]]) };
    const place = (k: number) => ({
      name: "",
      stop_id: `plugin:ferry:${k}`,
      lon: piers[k]![0],
      lat: piers[k]![1],
    });
    expect(ridePath({ route_id: "plugin:ferry", from: place(1), to: place(0) }, sources)).toEqual(
      [...legs[0]!].reverse(),
    );
  });

  it("is how the journey planner draws the ferry, not straight across the land", () => {
    const tt = pluginLineTimetable(withLegs)!;
    const sources = { street: new Map(), tracks: [], plugin: new Map([["plugin:ferry", withLegs]]) };
    const along = networkToGeoJson(tt, sources).features;
    expect(along).toHaveLength(1);
    expect((along[0]!.geometry as { coordinates: LonLat[] }).coordinates).toEqual([
      ...legs[0]!,
      ...legs[1]!.slice(1),
    ]);
    // Without a known way (an imported feed) the stops are joined straight.
    const straight = networkToGeoJson(tt).features;
    expect((straight[0]!.geometry as { coordinates: LonLat[] }).coordinates).toEqual(piers);
  });
});

describe("the strip map of a ferry", () => {
  it("measures along the legs and counts the layover in the round trip", () => {
    const straight = schematicNetwork(null, null, [ferry]).lines[0]!;
    const line = schematicNetwork(null, null, [withLegs]).lines[0]!;
    expect(line.paths).toEqual(legs);
    expect(line.distM[0]!).toBeGreaterThan(straight.distM[0]! * 1.2);
    expect(line.service.lengthKm).toBeGreaterThan(straight.service.lengthKm * 1.2);
    // 2 × (60 + 600 + 60 + 600 + 60) s running and dwell, and 600 s layover.
    expect(straight.service.roundTripMin).toBe(46);
    expect(line.service.roundTripMin).toBe(56);
    expect(onWater(line)).toBe(true);
  });

  it("shows no ground under a ferry and fits its heading", () => {
    const long: PluginLineInput = {
      ...withLegs,
      stops: [
        { name: "Beirut – Zaitunay Bay", lonlat: piers[0]! },
        { name: "Dbayeh", lonlat: piers[1]! },
        { name: "Byblos – Old Harbour", lonlat: piers[2]! },
      ],
    };
    const net = schematicNetwork(null, null, [long]);
    const { container } = render(
      <StripMap
        svgRef={{ current: null }}
        net={net}
        line={net.lines[0]!}
        doc={{ pins: {}, labels: {} }}
        profile={null}
        zoom={null}
        modeLabel={() => "Ferry"}
        title="Beirut"
      />,
    );
    expect(screen.getByText(/runs on water the whole way/)).toBeTruthy();
    expect(screen.queryByText(/Loading ground heights/)).toBeNull();
    const heading = screen.getByText("Ferry · Beirut – Zaitunay Bay – Byblos – Old Harbour");
    const width = Number(container.querySelector("svg")!.getAttribute("width"));
    const x = Number(heading.getAttribute("x"));
    // About 8.4 px a character at 14 px.
    expect(x + heading.textContent!.length * 8.4).toBeLessThanOrEqual(width);
  });
});

describe("the network map's names", () => {
  it("stay inside the drawing where another place is free", () => {
    // A terminus at the left edge whose line leaves to the east: its name would go west, out of the drawing.
    const st = [
      { i: 0, at: [130, 300] as [number, number], name: "Beirut – Zaitunay Bay", r: 6, neighbours: [] },
    ];
    const line: [number, number][][] = [
      [
        [130, 300],
        [400, 300],
      ],
    ];
    const free = placeLabels(st, line, new Map(), 13).get(0)!;
    const framed = placeLabels(st, line, new Map(), 13, [0, 52, 600, 600]).get(0)!;
    // East is the line: without the frame the name goes west.
    expect(free).toBe(4);
    expect(framed).not.toBe(4);
  });
});

describe("the ferry editor", () => {
  it("keeps a via point clicked on a pier marker", async () => {
    const ferryTool = pluginTools().find((t) => t.id === "ferry")!;
    const doc: WaterDoc = {
      name: "Coast",
      mode: "ferry",
      vessel: "monohull",
      piers: [
        { name: "Beirut", lonlat: piers[0]!, berths: 1, gangways: 1 },
        { name: "Jounieh", lonlat: piers[2]!, berths: 1, gangways: 1 },
      ],
      calls: [
        { pier: 0, via: [] },
        { pier: 1, via: [] },
      ],
      zones: [],
      headwayMin: 30,
      layoverS: null,
      paxPerCall: null,
      speedKn: null,
    };
    const container = document.createElement("div");
    const map = {
      on: vi.fn(),
      off: vi.fn(),
      getZoom: () => 10.5,
      getCanvasContainer: () => container,
      getCanvas: () => document.createElement("canvas"),
      unproject: ([x, y]: [number, number]) => ({ lng: 35.5 + x / 1000, lat: 33.9 + y / 1000 }),
    } as unknown as MapLibreMap;
    const onSave = vi.fn();
    render(
      <WaterRouteEditor
        map={map}
        tool={ferryTool}
        storageKey="k-via-pier"
        initial={doc}
        onSave={onSave}
        loadSurroundings={async () => {
          throw new Error("offline");
        }}
        fetchDepths={async (p) => p.map(() => 20)}
      />,
    );
    await waitFor(() => expect(markers.length).toBe(2));
    await waitFor(() => expect(onSave).toHaveBeenCalled());
    fireEvent.click(screen.getByTestId("ferry-via"));
    act(() => {
      markers[0]!.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: 4, clientY: 6 }));
    });
    await waitFor(() => {
      const saved = onSave.mock.lastCall?.[0] as SavedPluginLine | undefined;
      expect((saved?.doc as WaterDoc | undefined)?.calls[1]!.via).toEqual([[35.504, 33.906]]);
    });
  });

  it("runs the catalogue vessel picked in the list, and the typical vessel again when it is cleared", async () => {
    const ferryTool = pluginTools().find((t) => t.id === "ferry")!;
    const doc: WaterDoc = {
      name: "Bay",
      mode: "ferry",
      vessel: "catamaran",
      piers: [
        { name: "Beirut", lonlat: piers[0]!, berths: 1, gangways: 1 },
        { name: "Jounieh", lonlat: piers[2]!, berths: 1, gangways: 1 },
      ],
      calls: [
        { pier: 0, via: [] },
        { pier: 1, via: [] },
      ],
      zones: [],
      headwayMin: 30,
      layoverS: null,
      paxPerCall: null,
      speedKn: null,
    };
    const map = {
      on: vi.fn(),
      off: vi.fn(),
      getZoom: () => 10.5,
      getCanvasContainer: () => document.createElement("div"),
      getCanvas: () => document.createElement("canvas"),
      unproject: () => ({ lng: 35.5, lat: 33.9 }),
    } as unknown as MapLibreMap;
    render(
      <WaterRouteEditor
        map={map}
        tool={ferryTool}
        storageKey="k-catalogue-vessel"
        initial={doc}
        onSave={vi.fn()}
        loadSurroundings={async () => {
          throw new Error("offline");
        }}
        fetchDepths={async (p) => p.map(() => 20)}
      />,
    );
    const speed = () => (screen.getByLabelText("Service speed (kn)") as HTMLInputElement).value;
    const typical = speed();
    fireEvent.change(screen.getByLabelText("Vessel"), { target: { value: "damen_fast-ferry-4212" } });
    expect(speed()).toBe("28");
    fireEvent.change(screen.getByLabelText("Vessel"), { target: { value: "" } });
    expect(speed()).toBe(typical);
  });
});
