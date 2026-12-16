import { streetLayoutLayers } from "../src/features/street-layout/layers";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { Map as MapLibreMap } from "maplibre-gl";
import { afterEach, describe, expect, it, vi } from "vitest";
import { applyStack, scaleOpacity } from "../src/map/applyStack";
import { tilesInView } from "../src/map/blendRaster";
import { LayerList } from "../src/map/LayerPanel";
import { isOn, layerRows, opacityOf, orderRows, ownerOf, switchesOf, withRow } from "../src/map/layerStack";
import { markBasemap } from "../src/map/mapLayers";
import type { RailView } from "../src/features/railways/types";
import type { SavedStreetLine } from "../src/features/street-lines/saved";
import { clashItems, gradeOfOrder, HelperLayers, serviceStreets } from "../src/workspace/HelperLayers";
import {
  DEFAULT_HELPER_COLORS,
  helperColorsFrom,
  withHelperColor,
  withVehicleVisuals,
} from "../src/workspace/preferences";

afterEach(cleanup);

/** A map with typed layers, their visibility, opacity and order, enough for the layer list. */
type FakeLayer = { id: string; type: string; "source-layer"?: string; paint?: Record<string, unknown> };

function fakeMap(layers: FakeLayer[]) {
  let stack = layers.map((l) => ({ ...l, paint: { ...(l.paint ?? {}) } }));
  const vis: Record<string, string> = {};
  const map = {
    getStyle: () => ({
      layers: stack.map(({ id, type, ...l }) => ({
        id,
        type,
        ...(l["source-layer"] ? { "source-layer": l["source-layer"] } : {}),
      })),
    }),
    getLayoutProperty: (id: string) => vis[id],
    setLayoutProperty: vi.fn((id: string, _k: string, v: string) => (vis[id] = v)),
    getPaintProperty: (id: string, p: string) => stack.find((l) => l.id === id)!.paint[p],
    setPaintProperty: vi.fn((id: string, p: string, v: unknown) => {
      const l = stack.find((x) => x.id === id)!;
      if (v === undefined) delete l.paint[p];
      else l.paint[p] = v;
    }),
    moveLayer: vi.fn((id: string, before?: string) => {
      const l = stack.find((x) => x.id === id)!;
      stack = stack.filter((x) => x.id !== id);
      const i = before ? stack.findIndex((x) => x.id === before) : stack.length;
      stack.splice(i, 0, l);
    }),
  };
  return {
    map: map as unknown as MapLibreMap,
    raw: map,
    ids: () => stack.map((l) => l.id),
    vis,
    layer: (id: string) => stack.find((l) => l.id === id)!,
    add: (l: FakeLayer) => stack.push({ ...l, paint: { ...(l.paint ?? {}) } }),
  };
}

describe("the layer list", () => {
  it("knows which row draws and switches each map layer", () => {
    expect(ownerOf("om-rail-tracks")).toBe("element:tracks");
    expect(ownerOf("pin-regions-fill")).toBe("element:regions");
    expect(ownerOf("rd-z3-track-line")).toBe("tool:railways");
    expect(ownerOf("hl-buildings-fill")).toBe("helper:buildings");
    expect(ownerOf("ogc-1-0~credit")).toBe("overlay:ogc-1-0");
    expect(ownerOf("water")).toBeNull();
    // The railway tool's tracks are switched off with the Tracks element too, its stations with Stations.
    expect(switchesOf("rd-z3-track-line")).toEqual(["tool:railways", "element:tracks"]);
    expect(switchesOf("rd-z2-platforms")).toEqual(["tool:railways", "element:stations"]);
    expect(switchesOf("sl-stop-names")).toEqual(["tool:streetLines", "element:stops"]);
    expect(switchesOf("sl-legs-error")).toEqual(["tool:streetLines", "mark:errors"]);
    // The street setup tool's layers stay tappable while Street setups (off by default) is off.
    expect(switchesOf("ss-streets-hit")).toEqual(["tool:streetSetups"]);
    expect(switchesOf("ss-junctions")).toEqual(["tool:streetSetups"]);
  });

  it("gives every layer of the street layout a row, and hides a bridge's lanes with Bridges or Lanes", () => {
    for (const id of streetLayoutLayers()) expect(ownerOf(id), id).toMatch(/^street:/);
    expect(ownerOf("st-streets")).toBe("street:streets");
    expect(ownerOf("st-lanes")).toBe("street:lanes");
    expect(ownerOf("st-junctions")).toBe("street:junctions");
    expect(ownerOf("st-markings-centre")).toBe("street:markings");
    expect(switchesOf("st-lanes")).toEqual(["street:lanes"]);
    // A bridge's and a tunnel's layers move with their row, so bridges stay over the streets they cross.
    expect(switchesOf("st-lanes-bridge")).toEqual(["street:bridges", "street:lanes"]);
    expect(switchesOf("st-markings-bridge-lane")).toEqual(["street:bridges", "street:markings"]);
    expect(switchesOf("st-junctions-bridge")).toEqual(["street:bridges", "street:junctions"]);
    expect(switchesOf("st-bridges")).toEqual(["street:bridges", "street:streets"]);
    expect(switchesOf("st-tunnels-casing")).toEqual(["street:tunnels", "street:streets"]);
    expect(switchesOf("st-lanes-tunnel")).toEqual(["street:tunnels", "street:lanes"]);
  });

  it("keeps only changes from the defaults", () => {
    expect(isOn({}, "element:tracks")).toBe(true);
    expect(isOn({}, "element:regions")).toBe(false);
    expect(isOn({}, "helper:buildings")).toBe(false);
    let s = withRow({}, "element:tracks", { on: false });
    expect(s).toEqual({ visible: { "element:tracks": false } });
    s = withRow(s, "element:tracks", { on: true });
    expect(s).toEqual({});
    expect(opacityOf({}, "overlay:ogc-1-0")).toBe(0.85);
    expect(withRow({}, "overlay:ogc-1-0", { opacity: 0.85 })).toEqual({});
    expect(withRow({}, "element:tracks", { opacity: 0.333 })).toEqual({
      opacity: { "element:tracks": 0.33 },
    });
    expect(withRow({}, "overlay:x", { blend: "multiply" })).toEqual({ blend: { "overlay:x": "multiply" } });
    expect(withRow({ blend: { "overlay:x": "multiply" } }, "overlay:x", { blend: "normal" })).toEqual({});
  });

  it("puts rows nobody moved in their default place", () => {
    expect(orderRows(["overlay:a", "element:tracks", "tool:noise", "helper:streets"])).toEqual([
      "tool:noise",
      "element:tracks",
      "helper:streets",
      "overlay:a",
    ]);
    expect(orderRows(["element:tracks", "element:stops"], ["element:tracks", "gone:row"])).toEqual([
      "element:stops",
      "element:tracks",
    ]);
  });

  it("orders, hides and fades the map's layers, and leaves the basemap and others alone", () => {
    const m = fakeMap([
      { id: "background", type: "background" },
      { id: "ogc-1-0", type: "raster", paint: { "raster-opacity": 1 } },
      { id: "om-rail-tracks", type: "line", paint: { "line-opacity": 0.55 } },
      { id: "om-stops", type: "circle" },
      {
        id: "rd-z3-track-line",
        type: "line",
        paint: { "line-opacity": ["interpolate", ["linear"], ["zoom"], 10, 0.2, 16, 1] },
      },
      { id: "vehicles", type: "circle" },
    ]);
    const rows = ["overlay:ogc-1-0", "tool:railways", "element:stops", "element:tracks"];
    applyStack(
      m.map,
      { opacity: { "element:tracks": 0.5, "tool:railways": 0.5 }, visible: { "element:stops": false } },
      rows,
    );
    // The overlay on top, the stops above the tracks; "vehicles" (no row) stays on top of the list's layers.
    expect(m.ids()).toEqual([
      "background",
      "om-rail-tracks",
      "om-stops",
      "rd-z3-track-line",
      "ogc-1-0",
      "vehicles",
    ]);
    expect(m.vis["om-stops"]).toBe("none");
    expect(m.layer("om-rail-tracks").paint["line-opacity"]).toBe(0.275);
    expect(m.layer("rd-z3-track-line").paint["line-opacity"]).toEqual([
      "interpolate",
      ["linear"],
      ["zoom"],
      10,
      0.1,
      16,
      0.5,
    ]);
    // The overlay's own opacity is its default 0.85.
    expect(m.layer("ogc-1-0").paint["raster-opacity"]).toBe(0.85);
    // Nothing changes when the map already matches.
    m.raw.moveLayer.mockClear();
    m.raw.setPaintProperty.mockClear();
    applyStack(
      m.map,
      { opacity: { "element:tracks": 0.5, "tool:railways": 0.5 }, visible: { "element:stops": false } },
      rows,
    );
    expect(m.raw.moveLayer).not.toHaveBeenCalled();
    expect(m.raw.setPaintProperty).not.toHaveBeenCalled();
    // Back to the defaults: the tools' own values come back.
    applyStack(m.map, {}, rows);
    expect(m.layer("om-rail-tracks").paint["line-opacity"]).toBe(0.55);
    expect(m.vis["om-stops"]).toBe("visible");
  });

  it("draws the basemap group at the bottom in its own order: the map, its names and imagery", () => {
    const m = fakeMap([
      { id: "background", type: "background" },
      { id: "water", type: "fill", paint: { "fill-opacity": 0.8 } },
      { id: "boundary_2", type: "line", "source-layer": "boundary" },
      { id: "place_city", type: "symbol" },
    ]);
    markBasemap(m.map);
    // A tool's layer, and imagery added at the bottom (overlays.ts) and a day later than the newest.
    m.add({ id: "om-rail-tracks", type: "line" });
    m.add({ id: "bm-gibs@2024-06-01", type: "raster" });
    expect(ownerOf("bm-gibs@2024-06-01")).toBe("base:gibs");
    expect(ownerOf("bm-eox~credit")).toBe("base:eox");
    // Imagery over the names, over the map; the layers group above all of it.
    const base = ["base:gibs", "base:labels", "base:map"];
    applyStack(m.map, { opacity: { "base:map": 0.5 } }, ["element:tracks"], base);
    expect(m.ids()).toEqual([
      "background",
      "water",
      "boundary_2",
      "place_city",
      "bm-gibs@2024-06-01",
      "om-rail-tracks",
    ]);
    expect(m.layer("water").paint["fill-opacity"]).toBe(0.4);
    expect(m.layer("background").paint["background-opacity"]).toBe(0.5);
    // The map switched off hides all its layers but not its names; imagery has its own switch (not hidden here).
    applyStack(m.map, { visible: { "base:map": false } }, ["element:tracks"], base);
    expect(m.vis).toMatchObject({ background: "none", water: "none" });
    expect(m.vis["place_city"]).toBeUndefined();
    expect(m.vis["bm-gibs@2024-06-01"]).toBeUndefined();
    // Names to the bottom, under the map.
    applyStack(m.map, {}, ["element:tracks"], ["base:gibs", "base:map", "base:labels"]);
    expect(m.ids().slice(0, 5)).toEqual([
      "boundary_2",
      "place_city",
      "background",
      "water",
      "bm-gibs@2024-06-01",
    ]);
    expect(m.vis).toMatchObject({ background: "visible", water: "visible" });
  });

  it("draws the basemap's station names over the project's shapes and under its own station names", () => {
    const m = fakeMap([
      { id: "background", type: "background" },
      { id: "poi_r1", type: "symbol", "source-layer": "poi" },
      { id: "poi_r1~stations", type: "symbol", "source-layer": "poi" },
      { id: "place_city", type: "symbol" },
    ]);
    markBasemap(m.map);
    m.add({ id: "om-rail-platforms", type: "fill" });
    m.add({ id: "om-lines", type: "line" });
    const rows = ["element:serviceLines", "element:stations"];
    const base = ["base:labels", "base:map"];
    applyStack(m.map, {}, rows, base);
    expect(m.ids()).toEqual([
      "background",
      "poi_r1",
      "place_city",
      "om-rail-platforms",
      "om-lines",
      "poi_r1~stations",
    ]);
    // Already there: nothing moves; the names' switch hides them with the other names.
    m.raw.moveLayer.mockClear();
    applyStack(m.map, { visible: { "base:labels": false } }, rows, base);
    expect(m.raw.moveLayer).not.toHaveBeenCalled();
    expect(m.vis["poi_r1~stations"]).toBe("none");
    // The project's own station names stay on top of them, so they keep their place where the two overlap.
    m.add({ id: "rd-z3-platforms", type: "fill" });
    m.add({ id: "rd-station-name-bus", type: "symbol" });
    m.add({ id: "rd-station-name-hub", type: "symbol" });
    applyStack(m.map, {}, ["tool:railways", ...rows], base);
    expect(m.ids().slice(-4)).toEqual([
      "rd-z3-platforms",
      "poi_r1~stations",
      "rd-station-name-bus",
      "rd-station-name-hub",
    ]);
  });

  it("starts with the map and its names on, imagery off, names over imagery over the map", () => {
    expect(isOn({}, "base:map")).toBe(true);
    expect(isOn({}, "base:labels")).toBe(true);
    expect(isOn({}, "base:eox")).toBe(false);
    expect(withRow({ visible: { "base:eox": true } }, "base:eox", { on: false })).toEqual({});
    expect(layerRows(null, [], false, [], {}, ["eox", "gibs"]).base).toEqual([
      "base:labels",
      "base:eox",
      "base:gibs",
      "base:map",
    ]);
    // The person's order of either group is kept apart from the other's.
    const stack = { order: ["element:tracks", "base:map", "base:eox", "base:labels"] };
    expect(layerRows(null, ["tracks"], false, [], stack, ["eox", "gibs"]).base).toEqual([
      "base:map",
      "base:eox",
      "base:gibs",
      "base:labels",
    ]);
  });

  it("scales opacity values and zoom curves, and leaves a nested zoom expression alone", () => {
    expect(scaleOpacity(undefined, 0.5)).toBe(0.5);
    expect(scaleOpacity(["step", ["zoom"], 0, 12, 1], 0.5)).toEqual(["step", ["zoom"], 0, 12, 0.5]);
    expect(scaleOpacity(["get", "o"], 0.5)).toEqual(["*", 0.5, ["get", "o"]]);
    expect(scaleOpacity(["case", [">", ["zoom"], 3], 1, 0], 0.5)).toBeNull();
  });

  it("asks a blended overlay for the tiles in view, fewer at a lower zoom when there are too many", () => {
    const small = tilesInView({ west: 8.5, south: 47.3, east: 8.6, north: 47.4 }, 13, 256, 0, 18);
    expect(small.z).toBe(14);
    expect(small.tiles.length).toBeGreaterThan(0);
    const wide = tilesInView({ west: -170, south: -80, east: 170, north: 80 }, 13, 256, 0, 18);
    expect(wide.tiles.length).toBeLessThanOrEqual(64);
  });

  it("switches, fades and blends rows from the panel; only imagery blends", () => {
    const onStack = vi.fn();
    const onOverlays = vi.fn();
    render(
      <LayerList
        rows={["element:tracks", "overlay:ogc-1-0"]}
        marks={["errors"]}
        stack={{}}
        onStack={onStack}
        overlays={[{ id: "ogc-1-0", label: "Hill shade" } as never]}
        shownOverlays={new Set()}
        onOverlays={onOverlays}
      />,
    );
    fireEvent.click(screen.getByRole("checkbox", { name: "Hill shade" }));
    expect(onOverlays).toHaveBeenCalledWith(new Set(["ogc-1-0"]));
    fireEvent.click(screen.getByRole("button", { name: "Settings of Tracks" }));
    fireEvent.change(screen.getByRole("slider"), { target: { value: "40" } });
    expect(onStack).toHaveBeenLastCalledWith({ opacity: { "element:tracks": 0.4 } });
    expect(screen.queryByRole("combobox")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Settings of Hill shade" }));
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "multiply" } });
    expect(onStack).toHaveBeenLastCalledWith({ blend: { "overlay:ogc-1-0": "multiply" } });
    fireEvent.click(screen.getByRole("checkbox", { name: "Errors" }));
    expect(onStack).toHaveBeenLastCalledWith({ visible: { "mark:errors": false } });
    expect(screen.getByRole("button", { name: "Move Tracks" })).toBeTruthy();
  });
});

describe("helper layers", () => {
  const view = {
    stations: [{ id: 1, name: "A", lonlat: [8.5, 47.4] }],
    layers: {
      tracks: {
        features: [
          {
            type: "Feature",
            properties: { z: 1 },
            geometry: {
              type: "LineString",
              coordinates: [
                [8.5, 47.4],
                [8.51, 47.4],
              ],
            },
          },
          {
            type: "Feature",
            properties: { z: 3 },
            geometry: {
              type: "LineString",
              coordinates: [
                [8.51, 47.4],
                [8.52, 47.4],
              ],
            },
          },
          {
            type: "Feature",
            properties: { z: 4 },
            geometry: {
              type: "LineString",
              coordinates: [
                [8.52, 47.4],
                [8.53, 47.4],
              ],
            },
          },
        ],
      },
    },
  } as unknown as RailView;
  const bus = {
    view: {
      legs: [
        {
          index: 0,
          status: "ok",
          coords: [
            [8.6, 47.4],
            [8.61, 47.41],
          ],
        },
      ],
      points: [
        { kind: "stop", lonlat: [8.6, 47.4] },
        { kind: "via", lonlat: [8.605, 47.405] },
      ],
    },
  } as unknown as SavedStreetLine;

  it("tells below, at and above street level apart", () => {
    expect([0, 1, 2, 3, 4, 5].map(gradeOfOrder)).toEqual([
      "below",
      "below",
      "below",
      "street",
      "above",
      "above",
    ]);
    expect(serviceStreets(view, [bus]).map((f) => f.properties.grade)).toEqual([
      "below",
      "street",
      "above",
      "street",
    ]);
  });

  it("sends the tracks with their level, stations, stops and bus routes to check the buildings", () => {
    const railway = { stations: [{ id: 1, level: "underground" }] } as never;
    const items = clashItems(railway, view, [bus]);
    expect(items.map((i) => `${i.kind}:${i.level}`)).toEqual([
      "line:below",
      "line:street",
      "line:above",
      "point:below",
      "route:street",
      "point:street",
    ]);
    // Via points are not stops.
    expect(items[5]!.coords).toEqual([[8.6, 47.4]]);
  });

  it("asks for one building check at a time, cancelling the one for a network no longer shown", async () => {
    vi.useFakeTimers();
    try {
      const asked: { signal?: AbortSignal; settle: () => void }[] = [];
      const check = vi.fn(
        (_body: unknown, signal?: AbortSignal) =>
          new Promise<never>((_, reject) => {
            const settle = () => reject(new Error("aborted"));
            signal?.addEventListener("abort", settle);
            asked.push({ signal, settle });
          }),
      );
      const moved = {
        ...bus,
        view: { ...bus.view, points: [{ kind: "stop", lonlat: [8.7, 47.5] }] },
      } as unknown as SavedStreetLine;
      const props = {
        map: null,
        buildings: true,
        streets: false,
        railway: null,
        colors: DEFAULT_HELPER_COLORS,
        checkBuildings: check,
      };
      const { rerender } = render(<HelperLayers {...props} streetLines={[bus]} />);
      await vi.advanceTimersByTimeAsync(1000);
      expect(check).toHaveBeenCalledTimes(1);
      rerender(<HelperLayers {...props} streetLines={[moved]} />);
      // The first answer is no longer wanted: its request is cancelled before the next is sent.
      expect(asked[0]!.signal?.aborted).toBe(true);
      await vi.advanceTimersByTimeAsync(1000);
      expect(check).toHaveBeenCalledTimes(2);
      expect(asked[1]!.signal?.aborted).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps the project's helper colours, and only those changed", () => {
    expect(helperColorsFrom(null)).toEqual(DEFAULT_HELPER_COLORS);
    const doc = withHelperColor(null, "building_under", "#123ABC");
    expect(doc.visuals).toEqual({ map_colors: { building_under: "#123abc" } });
    expect(helperColorsFrom(doc).building_under).toBe("#123abc");
    // Changing a vehicle colour keeps the map colours.
    expect(withVehicleVisuals(doc, { late_min: 5 }).visuals?.map_colors).toEqual({
      building_under: "#123abc",
    });
    expect(withHelperColor(doc, "building_under", null).visuals).toBeUndefined();
  });
});
