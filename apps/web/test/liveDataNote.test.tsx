import { afterEach, describe, expect, it } from "vitest";
import {
  type LiveData,
  noteLiveHeights,
  setDataProject,
  setTerrainImports,
  watchLiveData,
} from "../src/geodata/projectData";

afterEach(() => setDataProject(null));

describe("what the tools read live (#329)", () => {
  it("says when the project has no map data import at all, and stops saying so once it has one", () => {
    let seen: LiveData | null = null;
    const stop = watchLiveData((l) => (seen = l));
    setDataProject("p1");
    noteLiveHeights(40);
    // Not known yet whether anything is imported: the usual wording.
    expect(seen).toEqual({ tiles: 0, heights: 40, noImport: false });
    // The project's import state arrived: no OpenStreetMap import and no elevation import.
    setDataProject("p1", null);
    setTerrainImports("|");
    expect(seen).toEqual({ tiles: 0, heights: 40, noImport: true });
    // An elevation import, or an OpenStreetMap import, ends it.
    setTerrainImports("d1|");
    expect(seen!.noImport).toBe(false);
    setTerrainImports("|");
    setDataProject("p1", "osm1");
    expect(seen!.noImport).toBe(false);
    // Another project starts from not known.
    setDataProject("p2");
    expect(seen).toEqual({ tiles: 0, heights: 0, noImport: false });
    stop();
  });
});
