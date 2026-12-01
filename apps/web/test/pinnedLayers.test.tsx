import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { Map as MapLibreMap } from "maplibre-gl";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("maplibre-gl", () => ({ Marker: undefined }));

import { DEFAULT_BASEMAP } from "../src/map/basemaps";
import { MapControls } from "../src/map/MapControls";
import { type PinnedLayer, PinnedLayersContext } from "../src/map/pinnedLayers";
import { trackLayoutKey } from "../src/features/railways/linePaths";
import type { Network } from "../src/features/railways/types";
import { pinnableLayers, pinnedFeatures, type ProjectContent } from "../src/workspace/PinnedLayers";

afterEach(cleanup);

const map = {
  getStyle: () => ({ layers: [] }),
  on: () => {},
  off: () => {},
  getCenter: () => ({ lng: 8.5, lat: 47.4 }),
  getZoom: () => 12,
} as unknown as MapLibreMap;

const empty: ProjectContent = {
  railway: null,
  streetLines: [],
  pluginLines: {},
  setups: [],
  junctions: [],
  regions: [],
};

describe("project layers kept shown on every map tab", () => {
  it("offers the layers the project has, and ticks one to keep it shown", () => {
    const onChange = vi.fn();
    render(
      <PinnedLayersContext.Provider
        value={{
          available: ["tracks", "stations", "regions"],
          pinned: new Set<PinnedLayer>(["regions"]),
          onChange,
        }}
      >
        <MapControls
          map={map}
          basemap={DEFAULT_BASEMAP}
          onBasemap={vi.fn()}
          hidden={new Set()}
          onHidden={vi.fn()}
        />
      </PinnedLayersContext.Provider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Map layers" }));
    expect(screen.getByText("Always show")).toBeTruthy();
    expect((screen.getByRole("checkbox", { name: "Regions" }) as HTMLInputElement).checked).toBe(true);
    expect(screen.queryByRole("checkbox", { name: "Stops" })).toBeNull();
    fireEvent.click(screen.getByRole("checkbox", { name: "Tracks" }));
    expect([...onChange.mock.calls[0]![0]].sort()).toEqual(["regions", "tracks"]);
  });

  it("has no Always show outside a project", () => {
    render(
      <MapControls
        map={map}
        basemap={DEFAULT_BASEMAP}
        onBasemap={vi.fn()}
        hidden={new Set()}
        onHidden={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Map layers" }));
    expect(screen.queryByText("Always show")).toBeNull();
  });

  it("lists only what the project holds, and draws regions, street setups and rail service lines", () => {
    expect(pinnableLayers(empty)).toEqual([]);
    const railway = {
      tracks: [{ id: 1 }],
      stations: [{ id: 1 }, { id: 2 }],
      lines: [{ id: "l1", color: "#f00", stations: [1, 2] }],
    } as unknown as Network;
    const content: ProjectContent = {
      ...empty,
      railway,
      setups: [{ way: 7, at: [8.5, 47.4] }],
      regions: [
        {
          id: "r1",
          name: "North",
          ring: [
            [8, 47],
            [9, 47],
            [9, 48],
          ],
          source: "drawn",
          values: {} as never,
        },
      ],
    };
    expect(pinnableLayers(content)).toEqual([
      "serviceLines",
      "tracks",
      "stations",
      "streetSetups",
      "regions",
    ]);
    const view = {
      stations: [
        { id: 1, name: "A", lonlat: [8.1, 47.1] },
        { id: 2, name: "B", lonlat: [8.2, 47.2] },
      ],
      layers: { tracks: { features: [] }, platforms: { features: [] } },
    } as never;
    const f = pinnedFeatures(content, view);
    expect(f.serviceLines[0]!.geometry).toEqual({
      type: "MultiLineString",
      coordinates: [
        [
          [8.1, 47.1],
          [8.2, 47.2],
        ],
      ],
    });
    expect(f.stations).toHaveLength(2);
    expect(f.streetSetups).toHaveLength(1);
    expect((f.regions[0]!.geometry as { coordinates: number[][][] }).coordinates[0]).toHaveLength(4);
  });

  it("draws a rail service line along the tracks and through a switch, not straight between its stations", () => {
    // Track 1 runs from A east and then north to B (1,000 m along it); a switch 500 m along it leads track 2
    // north-east to C.
    const railway = {
      tracks: [
        { id: 1, start: { type: "station", station: 1 }, end: { type: "station", station: 2 } },
        { id: 2, start: { type: "switch", switch: 10, leg: 1 }, end: { type: "station", station: 3 } },
      ],
      switches: [{ id: 10, track: 1, s: 500 }],
      stations: [{ id: 1 }, { id: 2 }, { id: 3 }],
      lines: [
        { id: "l1", color: "#f00", stations: [1, 3] },
        { id: "l2", color: "#00f", stations: [1, 2] },
      ],
    } as unknown as Network;
    const view = {
      stations: [
        { id: 1, name: "A", lonlat: [8, 47] },
        { id: 2, name: "B", lonlat: [8.01, 47.01] },
        { id: 3, name: "C", lonlat: [8.02, 47.005] },
      ],
      tracks: [
        {
          id: 1,
          length_m: 1000,
          centre: [
            [8, 47],
            [8.01, 47],
            [8.01, 47.01],
          ],
        },
        {
          id: 2,
          length_m: 800,
          centre: [
            [8.01, 47],
            [8.02, 47.005],
          ],
        },
      ],
      layers: { tracks: { features: [] }, platforms: { features: [] } },
    } as never;
    const f = pinnedFeatures({ ...empty, railway }, view);
    const coords = (i: number) =>
      (f.serviceLines[i]!.geometry as { coordinates: number[][][] }).coordinates[0]!;
    // A to C: east along track 1 to the switch at its corner, then track 2.
    expect(coords(0)[0]).toEqual([8, 47]);
    expect(coords(0)).toContainEqual([8.01, 47]);
    expect(coords(0)[coords(0).length - 1]).toEqual([8.02, 47.005]);
    expect(coords(0)).not.toContainEqual([8.01, 47.01]);
    // A to B: the whole of track 1, round its corner.
    expect(coords(1)).toContainEqual([8.01, 47]);
    expect(coords(1)[coords(1).length - 1]).toEqual([8.01, 47.01]);

    // Published: the line takes the stretches of track its trains use in the timetable, as long as the tracks are
    // the ones it was published on.
    const railPaths = {
      key: trackLayoutKey(railway),
      lines: {
        l2: [
          [1, 0, 500],
          [2, 0, 800],
        ] as [number, number, number][],
      },
    };
    const parts = (c: ProjectContent) =>
      (pinnedFeatures(c, view).serviceLines[1]!.geometry as { coordinates: number[][][] }).coordinates;
    const published = parts({ ...empty, railway, railPaths });
    expect(published).toHaveLength(2);
    expect(published[0]![0]).toEqual([8, 47]);
    expect(published[0]).not.toContainEqual([8.01, 47.01]);
    expect(published[1]![published[1]!.length - 1]).toEqual([8.02, 47.005]);
    // A track moved since: the shortest way again.
    const moved = { ...railway, switches: [{ id: 10, track: 1, s: 400 }] } as unknown as Network;
    expect(parts({ ...empty, railway: moved, railPaths })).toHaveLength(1);
  });
});
