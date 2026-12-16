import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { Map as MapLibreMap, StyleSpecification } from "maplibre-gl";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("maplibre-gl", () => ({ Marker: undefined }));

import {
  availableBasemaps,
  BASEMAPS,
  basemapById,
  basemapStyle,
  DEFAULT_BASEMAP,
  imageryTiles,
  loadServerBasemaps,
  newestDay,
  onServerBasemaps,
  refreshServerBasemaps,
  rememberBasemap,
  rememberedBasemapId,
  pluginBasemap,
} from "../src/map/basemaps";
import { MapControls } from "../src/map/MapControls";
import { applyStack } from "../src/map/applyStack";
import { groupOf, groupsOnMap, switchBasemap } from "../src/map/mapLayers";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** A map with layers and layout visibility, enough for the layer control. */
function fakeMap(ids: string[], visibility: Record<string, string> = {}) {
  const vis = { ...visibility };
  const handlers: (() => void)[] = [];
  const map = {
    getStyle: () => ({ layers: ids.map((id) => ({ id })) }),
    getLayoutProperty: (id: string) => vis[id],
    setLayoutProperty: vi.fn((id: string, _k: string, v: string) => (vis[id] = v)),
    on: (_e: string, f: () => void) => handlers.push(f),
    off: vi.fn(),
    getCenter: () => ({ lng: 8.5, lat: 47.4 }),
    getZoom: () => 12,
    fitBounds: vi.fn(),
    flyTo: vi.fn(),
  };
  return { map: map as unknown as MapLibreMap, vis, raw: map };
}

describe("basemaps and project layers", () => {
  it("offers the OpenFreeMap styles and Sentinel-2 imagery, each credited", () => {
    expect(BASEMAPS.map((b) => b.kind)).toEqual(["street", "street", "street", "aerial"]);
    expect(BASEMAPS.map((b) => b.family?.name ?? null)).toEqual([
      "OpenFreeMap",
      "OpenFreeMap",
      "OpenFreeMap",
      null,
    ]);
    for (const b of BASEMAPS) expect(b.attribution).toContain("OpenStreetMap contributors");
    expect(basemapById("eox-s2cloudless-2016").attribution).toContain("Copernicus Sentinel data 2016");
    expect(basemapById("nope")).toBe(DEFAULT_BASEMAP);
  });

  it("draws imagery under the labels and borders, keeping the vector source for the naming rules", () => {
    const loaded = {
      version: 8,
      sources: { openmaptiles: { type: "vector", url: "x" } },
      layers: [
        { id: "background", type: "background" },
        { id: "water", type: "fill", source: "openmaptiles", "source-layer": "water" },
        { id: "road", type: "line", source: "openmaptiles", "source-layer": "transportation" },
        { id: "border", type: "line", source: "openmaptiles", "source-layer": "boundary" },
        { id: "label", type: "symbol", source: "openmaptiles", "source-layer": "place" },
      ],
    } as StyleSpecification;
    const aerial = basemapStyle(basemapById("eox-s2cloudless-2016"), loaded);
    expect(aerial.layers.map((l) => l.id)).toEqual(["background", "eox-s2cloudless-2016", "border", "label"]);
    expect(Object.keys(aerial.sources)).toEqual(["openmaptiles", "eox-s2cloudless-2016"]);
    expect(basemapStyle(DEFAULT_BASEMAP, loaded)).toBe(loaded);
  });

  it("draws the stations' and stops' names of the basemap in layers of their own", () => {
    const rank = [">=", ["get", "rank"], 1];
    const loaded = {
      version: 8,
      sources: { openmaptiles: { type: "vector", url: "https://tiles.openfreemap.org/planet" } },
      layers: [
        { id: "background", type: "background" },
        { id: "poi_r1", type: "symbol", source: "openmaptiles", "source-layer": "poi", filter: rank },
        { id: "poi_any", type: "symbol", source: "openmaptiles", "source-layer": "poi" },
        // The older filter syntax cannot be joined to an expression: kept as it is.
        {
          id: "poi_old",
          type: "symbol",
          source: "openmaptiles",
          "source-layer": "poi",
          filter: ["==", "class", "x"],
        },
        { id: "label", type: "symbol", source: "openmaptiles", "source-layer": "place" },
      ],
    } as unknown as StyleSpecification;
    const style = basemapStyle(DEFAULT_BASEMAP, loaded);
    expect(style.layers.map((l) => l.id)).toEqual([
      "background",
      "poi_r1",
      "poi_r1~stations",
      "poi_any",
      "poi_any~stations",
      "poi_old",
      "label",
    ]);
    const station = [
      "match",
      ["get", "class"],
      ["railway", "rail", "bus", "ferry_terminal", "aerialway"],
      true,
      false,
    ];
    const byId = (id: string) => style.layers.find((l) => l.id === id) as { filter?: unknown };
    expect(byId("poi_r1").filter).toEqual(["all", rank, ["!", station]]);
    expect(byId("poi_r1~stations").filter).toEqual(["all", rank, station]);
    expect(byId("poi_any~stations").filter).toEqual(station);
    expect(byId("poi_old").filter).toEqual(["==", "class", "x"]);
    // Kept over aerial imagery with the other names.
    const aerial = basemapStyle(basemapById("eox-s2cloudless-2016"), loaded);
    expect(aerial.layers.map((l) => l.id)).toContain("poi_r1~stations");
  });

  it("shows the OpenFreeMap credit once: the basemap's own, not the tiles' as well", () => {
    const loaded = {
      version: 8,
      sources: {
        openmaptiles: { type: "vector", url: "https://tiles.openfreemap.org/planet" },
        other: { type: "vector", url: "https://example.org/tiles", attribution: "Other" },
      },
      layers: [],
    } as unknown as StyleSpecification;
    const street = basemapStyle(DEFAULT_BASEMAP, loaded);
    expect(street.sources.openmaptiles).toMatchObject({ attribution: "" });
    expect(street.sources.other).toMatchObject({ attribution: "Other" });
    expect(DEFAULT_BASEMAP.attribution).toContain("OpenStreetMap contributors");
    const aerial = basemapStyle(basemapById("eox-s2cloudless-2016"), loaded);
    expect(aerial.sources.openmaptiles).toMatchObject({ attribution: "" });
  });

  it("adds the NASA GIBS plugin's daily imagery, for the newest day or a picked one", () => {
    const ids = availableBasemaps().map((b) => b.id);
    expect(ids.slice(0, BASEMAPS.length)).toEqual(BASEMAPS.map((b) => b.id));
    expect(ids).toContain("gibs-hls-sentinel-2");
    expect(availableBasemaps([]).map((b) => b.id)).toEqual(BASEMAPS.map((b) => b.id));
    const hls = basemapById("gibs-hls-sentinel-2");
    expect(hls.kind).toBe("aerial");
    expect(hls.attribution).toContain("NASA GIBS");
    expect(hls.attribution).toContain("OpenStreetMap contributors");
    expect(hls.note).toContain("30 m");
    const now = new Date("2026-11-17T12:00:00Z");
    expect(newestDay(hls, now)).toBe("2026-11-13");
    expect(imageryTiles(hls, now)[0]).toBe(
      "https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/HLS_S30_Nadir_BRDF_Adjusted_Reflectance/default/2026-11-13/GoogleMapsCompatible_Level12/{z}/{y}/{x}.png",
    );
    expect(imageryTiles({ ...hls, day: "2024-06-01" }, now)[0]).toContain("/default/2024-06-01/");
    expect(newestDay(DEFAULT_BASEMAP)).toBeNull();
  });

  it("offers Esri World Imagery only once the API says an Admin saved the key, with tiles through the API", async () => {
    expect(availableBasemaps().map((b) => b.id)).not.toContain("esri-world-imagery");
    const answer = (available: string[]) =>
      vi.fn(
        async () => new Response(JSON.stringify({ available }), { status: 200 }),
      ) as unknown as typeof fetch;
    expect(await loadServerBasemaps(answer(["esri"]))).toBe(true);
    const esri = basemapById("esri-world-imagery");
    expect(esri.id).toBe("esri-world-imagery");
    expect(esri.attribution).toContain("Powered by Esri");
    expect(imageryTiles(esri)).toEqual([`${window.location.origin}/api/basemaps/esri/tiles/{z}/{y}/{x}`]);
    expect(await loadServerBasemaps(answer([]))).toBe(true);
    expect(availableBasemaps().map((b) => b.id)).not.toContain("esri-world-imagery");
    // Without an API (the static viewer) nothing keyed is offered.
    const down = vi.fn(async () => {
      throw new TypeError("offline");
    }) as unknown as typeof fetch;
    expect(await loadServerBasemaps(down)).toBe(false);
  });

  it("tells open maps when an Admin's key changes what is offered, and keeps a keyed pick across reloads", async () => {
    const answer = (available: string[]) =>
      vi.fn(
        async () => new Response(JSON.stringify({ available }), { status: 200 }),
      ) as unknown as typeof fetch;
    const heard = vi.fn();
    const stop = onServerBasemaps(heard);
    await refreshServerBasemaps(answer(["esri"]));
    await refreshServerBasemaps(answer(["esri"]));
    expect(heard).toHaveBeenCalledTimes(1);
    stop();
    await refreshServerBasemaps(answer([]));
    expect(heard).toHaveBeenCalledTimes(1);
    // Picked before a reload, Esri is not offered yet when the map opens; its id is kept to restore it then.
    rememberBasemap("esri-world-imagery");
    expect(rememberedBasemapId()).toBe("esri-world-imagery");
    expect(basemapById(rememberedBasemapId()).id).toBe(DEFAULT_BASEMAP.id);
    localStorage.clear();
  });

  it("switches the basemap while another style is still loading", () => {
    // MapLibre throws "Style is not done loading" from listImages then; that blanked every project page.
    const setStyle = vi.fn();
    const map = {
      listImages: () => {
        throw new Error("Style is not done loading");
      },
      getImage: vi.fn(),
      setStyle,
      once: vi.fn(),
    } as unknown as MapLibreMap;
    expect(() => switchBasemap(map, DEFAULT_BASEMAP)).not.toThrow();
    expect(setStyle).toHaveBeenCalledWith(DEFAULT_BASEMAP.styleUrl, expect.anything());
  });

  it("escapes a plugin's attribution", () => {
    const b = pluginBasemap({
      id: "x",
      label: "X",
      tiles: ["https://gibs.earthdata.nasa.gov/{z}/{x}/{y}.jpg"],
      tileSize: 256,
      maxzoom: 9,
      attribution: { text: "<img src=x onerror=alert(1)>", url: 'https://example.org/"a' },
    });
    expect(b.attribution).not.toContain("<img");
    expect(b.attribution).toContain("&#60;img");
    expect(b.attribution).toContain('href="https://example.org/&#34;a"');
  });

  it("groups the tools' layers by their id and hides and restores them", () => {
    expect(groupOf("sl-legs")).toBe("streetLines");
    expect(groupOf("rd-tracks")).toBe("railways");
    expect(groupOf("noise-band")).toBe("noise");
    expect(groupOf("water")).toBeNull();
    const { map, vis } = fakeMap(["background", "sl-legs", "rd-tracks", "rd-connections"], {
      "rd-connections": "none",
    });
    expect(groupsOnMap(map)).toEqual(["streetLines", "railways"]);
    const rows = ["tool:streetLines", "tool:railways"];
    applyStack(map, { visible: { "tool:railways": false } }, rows);
    expect(vis).toMatchObject({ "rd-tracks": "none", "rd-connections": "none" });
    expect(vis["sl-legs"]).toBeUndefined();
    applyStack(map, {}, rows);
    // Each layer gets back what its tool gave it.
    expect(vis).toMatchObject({ "rd-tracks": "visible", "rd-connections": "none" });
  });

  it("hides the errors and the warnings on their own, apart from their tool's layers", () => {
    expect(groupOf("rd-issues-error")).toBe("errors");
    expect(groupOf("sl-legs-error")).toBe("errors");
    expect(groupOf("sl-closed")).toBe("errors");
    expect(groupOf("rd-issues-warn")).toBe("warnings");
    expect(groupOf("sl-legs-warn")).toBe("warnings");
    const { map, vis } = fakeMap([
      "sl-legs",
      "sl-legs-warn",
      "sl-legs-error",
      "rd-tracks",
      "rd-issues-error",
    ]);
    expect(groupsOnMap(map)).toEqual(["streetLines", "railways", "errors", "warnings"]);
    const rows = ["tool:streetLines", "tool:railways"];
    applyStack(map, { visible: { "mark:errors": false } }, rows);
    expect(vis).toMatchObject({ "sl-legs-error": "none", "rd-issues-error": "none" });
    expect(vis["sl-legs-warn"]).toBeUndefined();
    expect(vis["rd-tracks"]).toBeUndefined();
    applyStack(map, { visible: { "mark:warnings": false } }, rows);
    expect(vis).toMatchObject({ "sl-legs-error": "visible", "sl-legs-warn": "none" });
    // Hiding a tool's layers hides its errors and warnings too.
    applyStack(map, { visible: { "tool:streetLines": false } }, rows);
    expect(vis).toMatchObject({ "sl-legs": "none", "sl-legs-error": "none", "sl-legs-warn": "none" });
    expect(vis["rd-issues-error"]).toBe("visible");
  });
});

describe("map controls", () => {
  it("switches a layer of the list off, and an imagery basemap on", () => {
    const { map } = fakeMap(["sl-legs"]);
    const onStack = vi.fn();
    const eox = basemapById("eox-s2cloudless-2016");
    render(
      <MapControls
        map={map}
        basemap={DEFAULT_BASEMAP}
        onBasemap={vi.fn()}
        layers={{
          rows: ["tool:streetLines", "element:tracks"],
          marks: [],
          base: ["base:labels", "base:eox-s2cloudless-2016", "base:map"],
          imagery: [eox],
          stack: {},
          onStack,
          overlays: new Set(),
          onOverlays: vi.fn(),
        }}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Map layers" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Street lines" }));
    expect(onStack).toHaveBeenLastCalledWith({ visible: { "tool:streetLines": false } });
    fireEvent.click(screen.getByRole("checkbox", { name: "Tracks" }));
    expect(onStack).toHaveBeenLastCalledWith({ visible: { "element:tracks": false } });
    // The basemap group: the map and its names are on, imagery is off until switched on; several can be on.
    const basemaps = screen.getByRole("list", { name: "Basemap" });
    const boxes = within(basemaps).getAllByRole("checkbox") as HTMLInputElement[];
    expect(boxes.map((b) => [b.closest("li")!.dataset.row, b.checked])).toEqual([
      ["base:labels", true],
      ["base:eox-s2cloudless-2016", false],
      ["base:map", true],
    ]);
    fireEvent.click(within(basemaps).getByRole("checkbox", { name: "Sentinel-2 cloudless 2016" }));
    expect(onStack).toHaveBeenLastCalledWith({ visible: { "base:eox-s2cloudless-2016": true } });
    fireEvent.click(within(basemaps).getByRole("checkbox", { name: "Place and street names" }));
    expect(onStack).toHaveBeenLastCalledWith({ visible: { "base:labels": false } });
    // Imagery can blend; the map cannot.
    fireEvent.click(screen.getByRole("button", { name: "Settings of Sentinel-2 cloudless 2016" }));
    expect(screen.getByRole("combobox", { name: "Blend" })).toBeTruthy();
  });

  it("closes Map layers on a press anywhere outside it, the map included, but not on a press inside it", () => {
    const { container } = render(
      <div className="maplibregl-map">
        <canvas data-testid="canvas" />
        <MapControls map={fakeMap([]).map} basemap={DEFAULT_BASEMAP} onBasemap={vi.fn()} />
      </div>,
    );
    const open = () => fireEvent.click(screen.getByRole("button", { name: "Map layers" }));
    const panel = () => screen.queryByRole("group", { name: "Map layers" });
    open();
    fireEvent.pointerDown(panel()!);
    expect(panel()).toBeTruthy();
    fireEvent.pointerDown(screen.getByTestId("canvas"));
    expect(panel()).toBeNull();
    open();
    fireEvent.pointerDown(container.ownerDocument.body);
    expect(panel()).toBeNull();
  });

  it("picks the OpenFreeMap style in the map row of the basemap group", () => {
    const onBasemap = vi.fn();
    render(<MapControls map={fakeMap([]).map} basemap={DEFAULT_BASEMAP} onBasemap={onBasemap} />);
    fireEvent.click(screen.getByRole("button", { name: "Map layers" }));
    expect(screen.getByText("OpenFreeMap · Positron")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Settings of OpenFreeMap · Positron" }));
    const style = screen.getByRole("combobox", { name: "Style of OpenFreeMap" }) as HTMLSelectElement;
    expect([...style.options].map((o) => o.text)).toEqual(["Positron", "Liberty", "Bright"]);
    fireEvent.change(style, { target: { value: "openfreemap-liberty" } });
    expect(onBasemap).toHaveBeenCalledWith(basemapById("openfreemap-liberty"));
    // No colour vision preview in the map's layers any more.
    expect(screen.queryByText("Colour vision preview")).toBeNull();
  });

  it("offers a date for daily imagery in its row and shows its own note", () => {
    const onStack = vi.fn();
    const hls = basemapById("gibs-hls-sentinel-2");
    render(
      <MapControls
        map={fakeMap([]).map}
        basemap={DEFAULT_BASEMAP}
        onBasemap={vi.fn()}
        layers={{
          rows: [],
          marks: [],
          base: ["base:labels", `base:${hls.id}`, "base:map"],
          imagery: [hls],
          stack: {},
          onStack,
          overlays: new Set(),
          onOverlays: vi.fn(),
        }}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Map layers" }));
    fireEvent.click(screen.getByRole("button", { name: `Settings of ${hls.label}` }));
    expect(screen.getByText(/About 30 m per pixel/)).toBeTruthy();
    const date = screen.getByLabelText("Imagery date") as HTMLInputElement;
    expect(date.min).toBe("2015-11-28");
    fireEvent.change(date, { target: { value: "2024-06-01" } });
    expect(onStack).toHaveBeenCalledWith({ day: { [`base:${hls.id}`]: "2024-06-01" } });
  });

  it("finds a place and moves the map to it", async () => {
    const fetch = vi.fn(async (url: string) => {
      expect(url).toContain("/api/places/search?q=zurich");
      expect(url).toContain("lat=47.4000");
      // Towns and regions before streets of the same name (B045).
      expect(url).toContain("areas=1");
      return new Response(
        JSON.stringify({
          places: [
            {
              name: "Zürich",
              context: "Switzerland",
              kind: "place/city",
              lonLat: [8.54, 47.37],
              bbox: [8.4, 47.3, 8.6, 47.4],
            },
            {
              name: "Zürich HB",
              context: "Bahnhofplatz",
              kind: "railway/station",
              lonLat: [8.54, 47.378],
              bbox: null,
            },
          ],
        }),
      );
    });
    vi.stubGlobal("fetch", fetch);
    const { map, raw } = fakeMap([]);
    render(<MapControls map={map} basemap={DEFAULT_BASEMAP} onBasemap={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Search places" }));
    const input = screen.getByRole("searchbox", { name: "Town, street, station or address" });
    fireEvent.change(input, { target: { value: "zurich" } });
    fireEvent.submit(input.closest("form")!);
    fireEvent.click(await screen.findByRole("button", { name: /Zürich HB/ }));
    expect(raw.flyTo).toHaveBeenCalledWith({ center: [8.54, 47.378], zoom: 16 });
    await waitFor(() => expect(screen.queryByRole("searchbox")).toBeNull());
  });

  it("says when the search fails", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify({ message: "Place search is unavailable right now" }), { status: 502 }),
      ),
    );
    const { map } = fakeMap([]);
    render(<MapControls map={map} basemap={DEFAULT_BASEMAP} onBasemap={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Search places" }));
    const input = screen.getByRole("searchbox");
    fireEvent.change(input, { target: { value: "zurich" } });
    fireEvent.submit(input.closest("form")!);
    expect(
      await screen.findByText("Place search failed: Place search is unavailable right now"),
    ).toBeTruthy();
  });
});
