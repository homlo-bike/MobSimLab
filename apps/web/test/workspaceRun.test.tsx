import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// Safety tests for the parts of Workspace.tsx that tie Sim Lab's Run to the timetable and the calculation, the
// results notice after a run and the big removal notice. The tools they reach are stand-ins here, so the tests
// pin what the workspace does with them.

const h = vi.hoisted(() => ({
  saveRun: vi.fn(),
  startCalc: vi.fn(),
  calc: null as null | { ready: boolean; pending: boolean; stale: boolean },
  riders: null as null | { id: string; finishedAt: string; result: unknown; ridership: unknown },
}));

vi.mock("maplibre-gl", () => {
  class Map {
    addControl() {}
    on() {}
    remove() {}
  }
  class Control {}
  return {
    Map,
    AttributionControl: Control,
    NavigationControl: Control,
    ScaleControl: Control,
    setWorkerUrl: () => {},
  };
});
// Sim Lab's Run calls `onCalculate` first: a stand-in with only that button.
vi.mock("../src/features/sim-lab/SimLabTest", () => ({
  SimLabTest: ({ onCalculate }: { onCalculate?: () => void }) => (
    <button type="button" onClick={() => onCalculate?.()}>
      Run (stand-in)
    </button>
  ),
}));
vi.mock("../src/workspace/useRunTimetable", () => ({ useRunTimetable: () => h.saveRun }));
// The calculated results as the test sets them, with Calculate counted.
vi.mock("../src/workspace/useCalculatedResults", async (original) => {
  const m = await original<typeof import("../src/workspace/useCalculatedResults")>();
  return {
    ...m,
    useCalculatedResults: (a: Parameters<typeof m.useCalculatedResults>[0]) => {
      const r = m.useCalculatedResults(a);
      if (!h.calc) return { ...r, startCalculation: h.startCalc };
      return {
        ...r,
        calculated: { ...r.calculated, ready: h.calc.ready, pending: h.calc.pending, stale: h.calc.stale },
        resultsStale: h.calc.stale,
        startCalculation: h.startCalc,
      };
    },
  };
});
vi.mock("../src/workspace/useScenarioRiders", async (original) => ({
  ...(await original<typeof import("../src/workspace/useScenarioRiders")>()),
  useScenarioRiders: () => ({ riders: h.riders, reading: false, chosen: false }),
}));
// The track import replaces the railway: a stand-in that replaces it with one station.
vi.mock("../src/features/railways/TrackImport", () => ({
  TrackImport: ({ onRailway }: { onRailway: (d: unknown) => void }) => (
    <button
      type="button"
      onClick={() =>
        onRailway({
          mode: "tram",
          origin: [7, 50],
          stations: [{ id: 1 }],
          tracks: [],
          switches: [],
          signals: [],
        })
      }
    >
      Replace railway (stand-in)
    </button>
  ),
}));
import { loadMessages } from "../src/i18n/messages";
import { drawing, open, P1, stubApi } from "./workspaceHarness";

beforeAll(async () => {
  await Promise.all([loadMessages("en"), import("../src/workspace/Workspace")]);
}, 120_000);
beforeEach(() => {
  vi.spyOn(navigator, "languages", "get").mockImplementation(() => ["en-GB", "en"]);
  window.localStorage.clear();
  h.saveRun.mockClear();
  h.startCalc.mockClear();
  h.calc = null;
  h.riders = null;
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.history.replaceState(null, "", "/");
});

describe("Run in Sim Lab", () => {
  it("saves the timetable and starts the calculation when the results need it", async () => {
    h.calc = { ready: true, pending: true, stale: false };
    stubApi();
    open("simulator");
    fireEvent.click(await screen.findByRole("button", { name: "Run (stand-in)" }, { timeout: 5000 }));
    expect(h.saveRun).toHaveBeenCalledTimes(1);
    expect(h.startCalc).toHaveBeenCalledTimes(1);
  });

  it("starts the calculation for results that are out of date", async () => {
    h.calc = { ready: true, pending: false, stale: true };
    stubApi();
    open("simulator");
    fireEvent.click(await screen.findByRole("button", { name: "Run (stand-in)" }, { timeout: 5000 }));
    expect(h.saveRun).toHaveBeenCalledTimes(1);
    expect(h.startCalc).toHaveBeenCalledTimes(1);
  });

  it("saves the timetable but calculates nothing when the results are up to date", async () => {
    h.calc = { ready: true, pending: false, stale: false };
    stubApi();
    open("simulator");
    fireEvent.click(await screen.findByRole("button", { name: "Run (stand-in)" }, { timeout: 5000 }));
    expect(h.saveRun).toHaveBeenCalledTimes(1);
    expect(h.startCalc).not.toHaveBeenCalled();
  });
});

describe("results notice", () => {
  it("says the project changed since the full simulation shown, with the way to Sim Lab", async () => {
    h.calc = { ready: true, pending: false, stale: true };
    h.riders = {
      id: "sim-1",
      finishedAt: "2026-12-01T09:30:00Z",
      result: { trips: [] },
      ridership: { lines: {} },
    };
    stubApi();
    open("schematic");
    const log = await screen.findByRole("log", {}, { timeout: 5000 });
    await waitFor(() =>
      expect(log.textContent).toMatch(/The project has changed since the full simulation of .*run it again/),
    );
    fireEvent.click((await screen.findAllByRole("button", { name: "Open Sim Lab" }))[0]!);
    await waitFor(() => expect(window.location.pathname).toBe(`/projects/${P1}/simulator`));
  });
});

describe("big removal notice", () => {
  const railway = drawing("railway", {
    mode: "tram",
    origin: [7, 50],
    stations: [1, 2, 3, 4, 5, 6].map((id) => ({ id })),
    tracks: [],
    switches: [],
    signals: [],
  });

  /** Purpose: open Project preferences, replace the six stations with one and wait for the notice. */
  async function replaceRailway() {
    const calls = stubApi(undefined, { railway });
    open("preferences");
    const log = await screen.findByRole("log", {}, { timeout: 5000 });
    // The track import is under Import and export.
    fireEvent.click(
      (await screen.findAllByRole("button", { name: "Import and export" }, { timeout: 5000 }))[0]!,
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Replace railway (stand-in)" }, { timeout: 5000 }),
    );
    await waitFor(
      () => expect(log.textContent).toMatch(/This change removes 5 of the railway's 6 stations/),
      {
        timeout: 5000,
      },
    );
    const puts = () => calls.filter((c) => c.method === "PUT" && c.url.endsWith("/drawings/railway"));
    expect(puts()).toHaveLength(0);
    return { log, puts };
  }

  it("saves the removal only on Save anyway", async () => {
    const { log, puts } = await replaceRailway();
    fireEvent.click(within(log).getByRole("button", { name: "Save anyway" }));
    await waitFor(() => expect(puts()).toHaveLength(1));
    expect((puts()[0]!.body as { doc: { stations: unknown[] } }).doc.stations).toHaveLength(1);
    await waitFor(() => expect(within(log).queryByRole("button", { name: "Save anyway" })).toBeNull());
  });

  it("puts the railway back on Undo, without saving", async () => {
    const { log, puts } = await replaceRailway();
    fireEvent.click(within(log).getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(within(log).queryByRole("button", { name: "Save anyway" })).toBeNull());
    expect(puts()).toHaveLength(0);
  });
});
