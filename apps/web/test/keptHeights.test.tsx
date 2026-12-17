import { afterEach, describe, expect, it, vi } from "vitest";
import { setDataProject, setTerrainImports } from "../src/geodata/projectData";
import { fetchTerrainHeights } from "../src/features/railways/terrainTiles";
import { forgetAnswers, keepAnswersFor, SAVE_AFTER_MS } from "../src/projects/keptAnswers";
import type { ResultsApi } from "../src/projects/results";

const POINTS: [number, number][] = [
  [36.3, 33.5],
  [36.31, 33.51],
];

const calls = vi.hoisted(() => vi.fn());
vi.mock("../src/terrain/terrain", () => ({ fetchElevations: calls }));

/** A terrain API answering 700 m everywhere, counting its requests. */
function terrainApi() {
  calls.mockReset();
  calls.mockImplementation(async (pts: unknown[]) => ({ elevationsM: pts.map(() => 700), source: {} }));
  return calls;
}

/** A project's saved results in memory. */
function results(): ResultsApi & { saved: Map<string, { value: unknown; inputs: string }> } {
  const saved = new Map<string, { value: unknown; inputs: string }>();
  return {
    saved,
    load: async (name: string) => saved.get(name) ?? null,
    save: async (name: string, value: unknown, inputs: string) => void saved.set(name, { value, inputs }),
  } as unknown as ResultsApi & { saved: Map<string, { value: unknown; inputs: string }> };
}

afterEach(() => {
  setDataProject(null);
  forgetAnswers();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("terrain heights kept with the project", () => {
  it("reads a tile's heights once and answers from the project after that", async () => {
    const calls = terrainApi();
    setDataProject("p1");
    setTerrainImports("a|");
    keepAnswersFor("p1", results(), true);
    expect(await fetchTerrainHeights(POINTS)).toEqual([700, 700]);
    expect(calls).toHaveBeenCalledTimes(1);
    expect(await fetchTerrainHeights(POINTS)).toEqual([700, 700]);
    expect(calls).toHaveBeenCalledTimes(1);
  });

  it("saves them with the project, so a page opened again does not ask the API", async () => {
    vi.useFakeTimers();
    const calls = terrainApi();
    const api = results();
    setDataProject("p1");
    setTerrainImports("a|");
    keepAnswersFor("p1", api, true);
    await fetchTerrainHeights(POINTS);
    await vi.advanceTimersByTimeAsync(SAVE_AFTER_MS + 1_000);
    expect(api.saved.has("kept-answers")).toBe(true);

    // The page opened again: nothing in memory, the saved answers are read back.
    forgetAnswers();
    setDataProject(null);
    setDataProject("p1");
    setTerrainImports("a|");
    keepAnswersFor("p1", api, true);
    calls.mockClear();
    expect(await fetchTerrainHeights(POINTS)).toEqual([700, 700]);
    expect(calls).not.toHaveBeenCalled();
  });

  it("reads them again after a new elevation import", async () => {
    const calls = terrainApi();
    setDataProject("p1");
    setTerrainImports("a|");
    keepAnswersFor("p1", results(), true);
    await fetchTerrainHeights(POINTS);
    setTerrainImports("b|");
    await fetchTerrainHeights(POINTS);
    expect(calls).toHaveBeenCalledTimes(2);
  });

  it("does not keep heights while the project's elevation imports are not known", async () => {
    vi.useFakeTimers();
    setDataProject("p2");
    const calls = terrainApi();
    keepAnswersFor("p2", results(), true);
    const first = fetchTerrainHeights(POINTS);
    await vi.advanceTimersByTimeAsync(3_000);
    await first;
    const second = fetchTerrainHeights(POINTS);
    await vi.advanceTimersByTimeAsync(0);
    await second;
    expect(calls).toHaveBeenCalledTimes(2);
  });
});

describe("terrain height requests", () => {
  it("sends at most three at once, so the rest of the project's requests are not held up (retest O14)", async () => {
    calls.mockReset();
    let running = 0;
    let most = 0;
    calls.mockImplementation(async (pts: unknown[]) => {
      running++;
      most = Math.max(most, running);
      await new Promise((r) => setTimeout(r, 5));
      running--;
      return { elevationsM: pts.map(() => 700), source: {} };
    });
    const asks = Array.from({ length: 10 }, (_, i) => fetchTerrainHeights([[36 + i / 100, 33.5]]));
    expect(await Promise.all(asks)).toEqual(Array.from({ length: 10 }, () => [700]));
    expect(calls).toHaveBeenCalledTimes(10);
    expect(most).toBe(3);
  });
});
