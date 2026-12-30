/** Zooming out while the street overview loads must not then list the tiles of the whole view (M14). */
import { renderHook, waitFor } from "@testing-library/react";
import type { Map as MapLibreMap } from "maplibre-gl";
import { describe, expect, it, vi } from "vitest";
import { useStreetLayout } from "../src/features/street-layout/useStreetLayout";

describe("street layout zoomed out while the overview loads", () => {
  it("asks for no tiles", async () => {
    let zoom = 13;
    const sources = new Set<string>();
    const layers = new Set<string>();
    const map = {
      on: vi.fn(),
      off: vi.fn(),
      getZoom: () => zoom,
      getBounds: () => ({
        getWest: () => 7.41,
        getSouth: () => 43.73,
        getEast: () => 7.42,
        getNorth: () => 43.735,
      }),
      getSource: (id: string) => (sources.has(id) ? { setData: vi.fn() } : undefined),
      addSource: (id: string) => sources.add(id),
      removeSource: (id: string) => sources.delete(id),
      getLayer: (id: string) => (layers.has(id) ? { id } : undefined),
      addLayer: (l: { id: string }) => layers.add(l.id),
      removeLayer: (id: string) => layers.delete(id),
      moveLayer: vi.fn(),
      setFilter: vi.fn(),
      setLayerZoomRange: vi.fn(),
      setPaintProperty: vi.fn(),
      getStyle: () => ({ layers: [] }),
    } as unknown as MapLibreMap;
    let answer: (xml: string | null) => void = () => {};
    const fetchOverview = vi.fn(() => new Promise<string | null>((r) => (answer = r)));
    const fetchTile = vi.fn(async () => "<osm/>");
    const loadInfos = async () => () => [];
    const loadLanes = async () => null;
    const { result } = renderHook(() =>
      useStreetLayout(map, { setups: [], fetchOverview, fetchTile, loadInfos, loadLanes }),
    );
    await waitFor(() => expect(fetchOverview).toHaveBeenCalled());
    zoom = 5;
    answer(null);
    await waitFor(() => expect(result.current.note).toMatch(/13/));
    expect(fetchTile).not.toHaveBeenCalled();
  });
});
