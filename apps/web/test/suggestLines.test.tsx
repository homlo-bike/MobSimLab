import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Map as MapLibreMap } from "maplibre-gl";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DemandResult, DemandRunDetail, DemandRunsApi } from "../src/features/demand/api";
import { demandInput, draftLine, estimateInput, settingsFrom } from "../src/features/line-suggest/input";
import { SuggestLines } from "../src/features/line-suggest/SuggestLines";
import type { PopulationAnswer } from "../src/features/noise/population";
import type { SavedStreetLine } from "../src/features/street-lines/saved";
import type { LineView, PointKind, StreetEngine } from "../src/features/street-lines/types";

afterEach(cleanup);

/** The search takes a moment; a full test run on a busy machine can take longer than the default second. */
const SLOW = { timeout: 5000 };

const LAT = 47.37;
const KM_LON = 1 / (111.32 * Math.cos((LAT * Math.PI) / 180));
const KM_LAT = 1 / 110.574;
const at = (x: number, y: number): [number, number] => [8.5 + x * KM_LON, LAT + y * KM_LAT];

/** A demand run's result with zones in a 7 × 7 km grid and strong badly served trips along row 3. */
function result(): DemandResult {
  const zones = [];
  for (let y = 0; y < 7; y++)
    for (let x = 0; x < 7; x++) zones.push({ id: `z${x}${y}`, lonlat: at(x, y), people: 3000 });
  return {
    zones: zones.map((z) => ({
      ...z,
      centre: false,
      productions: {},
      attractions: {},
      origins: {},
      destinations: {},
    })),
    unserved_lines: [
      { from: "z03", to: "z63", trips: 9000, car: 8000, transit: 1000, car_min: 12, transit_min: null },
      { from: "z13", to: "z53", trips: 4000, car: 3500, transit: 500, car_min: 9, transit_min: 40 },
    ],
  } as unknown as DemandResult;
}

function runs(r: DemandResult | null): DemandRunsApi {
  const run = {
    id: "r1",
    kind: "demand",
    status: "done",
    finishedAt: "2026-11-30T10:00:00Z",
    createdAt: "2026-11-30T09:00:00Z",
  };
  return {
    list: vi.fn(async () => (r ? [run] : [])),
    get: vi.fn(async () => ({ ...run, result: r }) as unknown as DemandRunDetail),
  } as unknown as DemandRunsApi;
}

function fakeMap() {
  const layers = new Set<string>();
  const sources = new Map<string, { data: unknown; setData: (d: unknown) => void }>();
  const map = {
    getSource: (id: string) => sources.get(id),
    addSource: (id: string, s: { data: unknown }) => {
      const src = { data: s.data, setData: (d: unknown) => (src.data = d) };
      sources.set(id, src);
    },
    removeSource: (id: string) => sources.delete(id),
    getLayer: (id: string) => (layers.has(id) ? {} : undefined),
    addLayer: (l: { id: string }) => layers.add(l.id),
    removeLayer: (id: string) => layers.delete(id),
    setPaintProperty: () => {},
    getBounds: () => ({
      getWest: () => 8.49,
      getSouth: () => 47.36,
      getEast: () => 8.6,
      getNorth: () => 47.44,
    }),
  };
  return { map: map as unknown as MapLibreMap, sources, layers };
}

/** A street engine that routes straight between the stops; `failAfter` makes the legs from that stop on fail. */
function fakeEngine(failAfter = Infinity) {
  const pts: { lonlat: [number, number]; kind: PointKind }[] = [];
  const view = (): LineView =>
    ({
      points: pts.map((p, i) => ({
        id: i + 1,
        seq: i,
        kind: p.kind,
        name: "",
        lonlat: p.lonlat,
        status: "ok",
        message: null,
        bearing_deg: null,
        bay: null,
      })),
      legs: pts.map((p, i) => ({
        index: i,
        from: i + 1,
        to: ((i + 1) % pts.length) + 1,
        coords: [p.lonlat, pts[(i + 1) % pts.length]!.lonlat],
        length_m: 1000,
        time_s: 120,
        direct_m: 1000,
        status: i >= failAfter ? "error" : "ok",
        message: i >= failAfter ? "No street connects these stops." : null,
        ways: [],
        crossing_wait_s: 0,
      })),
      directions: [],
      station_groups: [],
      depot: null,
      depot_trips: [],
      issues: [],
      length_m: 1000 * pts.length,
      time_s: 120 * pts.length,
      level_crossings: [],
      crossing_wait_s: 0,
    }) as unknown as LineView;
  const engine = {
    addOsm: vi.fn(),
    rebuild: vi.fn(view),
    setSettings: vi.fn(view),
    defaultRules: () => ({}),
    insertPoint: vi.fn((seq: number, lonlat: [number, number], kind: PointKind) => {
      pts.splice(seq, 0, { lonlat, kind });
      return view();
    }),
    view,
    dispose: vi.fn(),
  };
  return engine as unknown as StreetEngine & typeof engine;
}

describe("Suggest lines", () => {
  it("drafts lines from the latest demand run, shows them dashed and adds them as street lines", async () => {
    const { map, sources, layers } = fakeMap();
    const onAdd = vi.fn<(l: SavedStreetLine[]) => void>();
    const engine = fakeEngine();
    const fetchTile = vi.fn(async () => "<osm/>");
    render(
      <SuggestLines
        map={map}
        lines={[]}
        preferences={null}
        demandRuns={runs(result())}
        area={undefined}
        onAdd={onAdd}
        onClose={() => {}}
        loadEngine={async () => engine}
        fetchTile={fetchTile}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Suggest" }));
    await screen.findByText(/From the demand run of/, {}, SLOW);
    expect(screen.getByRole("heading", { name: "Frequent lines" })).toBeTruthy();
    expect(screen.getByText(/1 lines · every 10 min · \d+ buses/)).toBeTruthy();
    expect(screen.getByText(/Trips served a weekday: 13,000 direct/)).toBeTruthy();
    // Drawn dashed on the map: one line and its stops (drawn by an effect after the text shows).
    await waitFor(() => expect(layers.has("line-suggest-lines")).toBe(true), SLOW);
    const drawn = sources.get("line-suggest")!.data as { features: { geometry: { type: string } }[] };
    expect(drawn.features.filter((f) => f.geometry.type === "LineString")).toHaveLength(1);

    fireEvent.click(screen.getAllByRole("button", { name: "Add these lines" })[0]!);
    await waitFor(() => expect(onAdd).toHaveBeenCalledTimes(1), SLOW);
    const [line] = onAdd.mock.calls[0]![0];
    expect(line!.name).toBe("Suggested line 1");
    expect(line!.profile.mode).toBe("bus");
    expect(line!.timing.headwayMin).toBe(10);
    expect(line!.points[0]!.kind).toBe("end_stop");
    expect(line!.points.at(-1)!.kind).toBe("end_stop");
    expect(line!.points.slice(1, -1).every((p) => p.kind === "stop")).toBe(true);
    // Routed on the streets under its stops, and worked out again with the project's setups when opened.
    expect(fetchTile).toHaveBeenCalled();
    expect(engine.addOsm).toHaveBeenCalledWith("<osm/>");
    expect(line!.view.points).toHaveLength(line!.points.length);
    expect(line!.routedWith).toBeUndefined();
    expect(engine.dispose).toHaveBeenCalled();
    expect(screen.getByText(/Added 1 lines, routed/)).toBeTruthy();
  });

  it("lists the streets an added line could not be routed on, and keeps a line whose engine fails", async () => {
    const { map } = fakeMap();
    const onAdd = vi.fn<(l: SavedStreetLine[]) => void>();
    render(
      <SuggestLines
        map={map}
        lines={[]}
        preferences={null}
        demandRuns={runs(result())}
        area={undefined}
        onAdd={onAdd}
        onClose={() => {}}
        loadEngine={async () => fakeEngine(1)}
        fetchTile={async () => "<osm/>"}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Suggest" }));
    await screen.findByText(/From the demand run of/, {}, SLOW);
    fireEvent.click(screen.getAllByRole("button", { name: "Add these lines" })[0]!);
    await screen.findByText(/Suggested line 1: no full route was found on the streets/, {}, SLOW);
    cleanup();

    const failing = vi.fn<(l: SavedStreetLine[]) => void>();
    render(
      <SuggestLines
        map={map}
        lines={[]}
        preferences={null}
        demandRuns={runs(result())}
        area={undefined}
        onAdd={failing}
        onClose={() => {}}
        loadEngine={async () => {
          throw new Error("no wasm");
        }}
        fetchTile={async () => "<osm/>"}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Suggest" }));
    await screen.findByText(/From the demand run of/, {}, SLOW);
    fireEvent.click(screen.getAllByRole("button", { name: "Add these lines" })[0]!);
    await waitFor(() => expect(failing).toHaveBeenCalledTimes(1), SLOW);
    expect(failing.mock.calls[0]![0][0]!.view.points).toEqual([]);
    expect(screen.getByText(/no full route was found/)).toBeTruthy();
  });

  it("drafts lines from the latest full simulation's trips before any demand run", async () => {
    const list = vi.fn(async () => []);
    render(
      <SuggestLines
        map={fakeMap().map}
        lines={[]}
        preferences={null}
        simulated={{ finishedAt: "2026-12-20T10:00:00Z", result: result() }}
        demandRuns={{ ...runs(null), list } as never}
        area={undefined}
        onAdd={() => {}}
        onClose={() => {}}
        loadEngine={async () => fakeEngine()}
        fetchTile={async () => "<osm/>"}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Suggest" }));
    await screen.findByText(/From the simulation of/, {}, SLOW);
    expect(list).not.toHaveBeenCalled();
  });

  it("estimates trips from where people live without a demand run, and says so", async () => {
    const { map } = fakeMap();
    const grid = { x0: 8.5, y0: 47.37, dx: 0.01, dy: 0.01, nx: 8, ny: 6, people: Array(48).fill(2000) };
    const fetchPeople = vi.fn(
      async (): Promise<PopulationAnswer> =>
        ({ status: "ready", grid, source: { name: "WorldPop" } }) as unknown as PopulationAnswer,
    );
    render(
      <SuggestLines
        map={map}
        lines={[]}
        preferences={{ values: { "analysis.suggest_min_trips_per_bus_hour": 1 } } as never}
        demandRuns={runs(null)}
        area={undefined}
        onAdd={() => {}}
        onClose={() => {}}
        fetchPeople={fetchPeople}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Suggest" }));
    await screen.findByText(/Estimate, uncalibrated/);
    expect(screen.getByText(/the map view/)).toBeTruthy();
    expect(fetchPeople).toHaveBeenCalled();
  });

  it("offers GIS › Population when the area has no population data", async () => {
    const { map } = fakeMap();
    const onOpenPopulation = vi.fn();
    const fetchPeople = vi.fn(async (): Promise<PopulationAnswer> => ({
      status: "unavailable",
      reason: "no WorldPop grid",
    }));
    render(
      <SuggestLines
        map={map}
        lines={[]}
        preferences={null}
        demandRuns={runs(null)}
        area={undefined}
        onAdd={() => {}}
        onClose={() => {}}
        onOpenPopulation={onOpenPopulation}
        fetchPeople={fetchPeople}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Suggest" }));
    fireEvent.click(await screen.findByRole("button", { name: "Open GIS › Population" }));
    expect(onOpenPopulation).toHaveBeenCalledTimes(1);
  });

  it("refuses an area too large for an estimate, and a demand run with too few trips", async () => {
    const { map } = fakeMap();
    render(
      <SuggestLines
        map={map}
        lines={[]}
        preferences={null}
        demandRuns={null}
        area={[{ ring: [at(0, 0), at(100, 0), at(100, 100), at(0, 0)] }]}
        onAdd={() => {}}
        onClose={() => {}}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Suggest" }));
    await screen.findByText(/too large for an estimate/);
    cleanup();

    const weak = result();
    weak.unserved_lines = [
      { from: "z03", to: "z63", trips: 50, car: 50, transit: 0, car_min: 12, transit_min: null },
    ];
    render(
      <SuggestLines
        map={map}
        lines={[]}
        preferences={null}
        demandRuns={runs(weak)}
        area={undefined}
        onAdd={() => {}}
        onClose={() => {}}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Suggest" }));
    await waitFor(() => expect(screen.getByText(/Too little demand for a line worth running/)).toBeTruthy());
    expect(screen.queryByRole("button", { name: "Add these lines" })).toBeNull();
  });
});

describe("line suggestion input", () => {
  it("reads zones and badly served trips from a demand run; older runs without zone centres give none", () => {
    const input = demandInput(result())!;
    expect(input.source).toBe("demand");
    expect(input.centres).toHaveLength(49);
    expect(input.flows.map((f) => f.trips)).toEqual([9000, 4000]);
    const old = result();
    old.zones.forEach((z) => delete z.lonlat);
    expect(demandInput(old)).toBeNull();
  });

  it("gathers people into places and spreads their trips", () => {
    const grid = {
      x0: 8.5,
      y0: 47.37,
      dx: 0.01,
      dy: 0.01,
      nx: 4,
      ny: 2,
      people: [100, 0, 300, 0, 0, 0, 0, 500],
    };
    const input = estimateInput(grid, [8.4, 47.3, 8.6, 47.4], undefined);
    expect(input.source).toBe("estimate");
    expect(input.centres.reduce((a, c) => a + c.people, 0)).toBe(900);
    expect(input.flows.reduce((a, f) => a + f.trips, 0)).toBeCloseTo(900 * 1.5, 6);
  });

  it("takes the mode's stop spacing, dwell and layover and the project's limits", () => {
    const s = settingsFrom({ mode: "brt", buses: 1000, maxLines: 3, headwayMin: 6, walkM: 600 }, {
      values: { "street.directness_warn_ratio": 1.3, "analysis.suggest_speed_kmh": 30 },
    } as never);
    expect(s.buses).toBe(500);
    expect(s.stopSpacingM).toBe(800);
    expect(s.dwellS).toBe(20);
    expect(s.maxDirectness).toBe(1.3);
    expect(s.speedKmh).toBe(30);
    expect(s.minLineM).toBe(4000);
  });

  it("makes a draft a street line of the mode with the option's headway", () => {
    const l = draftLine(
      {
        stops: [
          { lonlat: at(0, 0), centre: "a" },
          { lonlat: at(1, 0), centre: null },
          { lonlat: at(2, 0), centre: "b" },
        ],
        lengthM: 2000,
        directness: 1,
        cycleMin: 30,
        buses: 3,
        trips: 100,
      },
      { mode: "trolleybus", buses: 5, maxLines: 0, headwayMin: 8, walkM: 400 },
      12,
      "Suggested line 4",
      ["#d2392c"],
      null,
    );
    expect(l.profile.mode).toBe("trolleybus");
    expect(l.profile.length_m).toBe(18);
    expect(l.timing.headwayMin).toBe(12);
    expect(l.timing.offPeakHeadwayMin).toBe(24);
    expect(l.points.map((p) => p.kind)).toEqual(["end_stop", "stop", "end_stop"]);
    expect(l.color).not.toBe("#d2392c");
  });
});
