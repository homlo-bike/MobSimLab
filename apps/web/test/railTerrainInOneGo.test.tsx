import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { RailEditorEngine } from "../src/features/railways/editorEngine";
import { useTerrainHeights } from "../src/features/railways/useTerrainHeights";
import type { LonLat, RailView } from "../src/features/railways/types";

/** An engine that needs the given terrain tiles until they are added (four points a tile). */
function engineNeeding(tiles: [number, number][]) {
  const missing = new Map(tiles.map((t) => [t.join("/"), t]));
  const e = {
    missingTerrainTiles: async () => [...missing.values()],
    terrainTilePoints: (x: number, y: number): LonLat[] => [0, 1, 2, 3].map((k) => [x + k / 10, y]),
    addTerrainTile: vi.fn((x: number, y: number) => void missing.delete(`${x}/${y}`)),
  };
  return e as typeof e & RailEditorEngine;
}

const tiles = (n: number): [number, number][] => Array.from({ length: n }, (_, i) => [i, 7]);

function mounted(e: RailEditorEngine, fetchHeights: (points: LonLat[]) => Promise<(number | null)[]>) {
  const setStreets = vi.fn();
  const engine = { current: e };
  const hook = renderHook(
    ({ view }: { view: RailView }) =>
      useTerrainHeights({ engine, view, draft: null, fetchHeights, setStreets }),
    { initialProps: { view: {} as RailView } },
  );
  return { ...hook, setStreets };
}

describe("terrain heights under the railway being edited", () => {
  it("loads every tile a national network needs in one go, with one rebuild at the end", async () => {
    const e = engineNeeding(tiles(200));
    const fetchHeights = vi.fn(async (points: LonLat[]) => points.map(() => 100));
    const { setStreets } = mounted(e, fetchHeights);
    await waitFor(() => expect(setStreets).toHaveBeenCalled(), { timeout: 3000 });
    expect(e.addTerrainTile).toHaveBeenCalledTimes(200);
    // Every point was asked for, and the editor was told to build again once.
    expect(fetchHeights.mock.calls.reduce((n, [points]) => n + points.length, 0)).toBe(800);
    expect(setStreets).toHaveBeenCalledTimes(1);
  });

  it("asks again for tiles that did not load only on a retry, not after every build", async () => {
    const e = engineNeeding(tiles(3));
    let down = true;
    const fetchHeights = vi.fn(async (points: LonLat[]) => {
      if (down) throw new Error("terrain source offline");
      return points.map(() => 100);
    });
    const { result, rerender, setStreets } = mounted(e, fetchHeights);
    await waitFor(() => expect(result.current.terrainError).toMatch(/offline/), { timeout: 3000 });
    const asked = fetchHeights.mock.calls.length;
    // The next build does not ask for them again.
    rerender({ view: {} as RailView });
    await new Promise((r) => setTimeout(r, 600));
    expect(fetchHeights).toHaveBeenCalledTimes(asked);
    down = false;
    act(() => result.current.retryTerrain());
    await waitFor(() => expect(result.current.terrainError).toBeNull(), { timeout: 3000 });
    expect(e.addTerrainTile).toHaveBeenCalledTimes(3);
    expect(setStreets).toHaveBeenCalledTimes(1);
  });
});
