/**
 * The replay as the page plays it: the map layers and the deck.gl overlay (dots zoomed out, to scale zoomed in),
 * the player, the Checks list of what the server's checks found, and the call to the server's replay engine.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

// deck.gl draws with WebGL, which the tests do not have: the overlay keeps the layers it is given.
const overlays: { props: { layers: { id: string; props: Record<string, unknown> }[] } }[] = [];
vi.mock("@deck.gl/mapbox", () => ({
  MapboxOverlay: class {
    props: { layers: unknown[] } = { layers: [] };
    constructor() {
      overlays.push(this as never);
    }
    setProps(p: { layers: unknown[] }) {
      this.props = p;
    }
  },
}));

import {
  ensureReplayLayers,
  hasServiceTimes,
  REPLAY_LAYERS,
  removeReplayLayers,
  replaySize,
  setReplayTime,
  TO_SCALE_ZOOM,
} from "../src/features/road-sim/replay";
import { ReplayDeck, TRAIL_S } from "../src/features/road-sim/replayDeck";
import { ReplayPlayer } from "../src/features/road-sim/ReplayPlayer";
import type { Replay } from "../src/features/road-sim/types";
import { ReplayChecks } from "../src/features/capacity/ReplayChecks";
import { clockTime } from "../src/features/capacity/simulationFindings";
import { makeReplayOnServer, NoReplayServer } from "../src/features/capacity/replayClient";
import { alongLine } from "../src/features/capacity/systemReplay";
import { plannedOffsets, runTrips, stopName, type Step } from "../src/features/capacity/streetRun";
import { ChecksProvider, useCheckGroups } from "../src/shell/checks";
import { vehicleVisualsFrom } from "../src/workspace/preferences";
import type { Map as MapLibreMap } from "maplibre-gl";

afterEach(cleanup);

const H = 3600;
const visuals = vehicleVisualsFrom({ values: {}, visuals: undefined });

const REPLAY: Replay = {
  version: 1,
  begin: 7 * H,
  frame_s: 2,
  frames: 3,
  lines: [
    { index: 0, name: "Line 2", color: "#123456", mode: "bus", length_m: 18, width_m: 2.55 },
    { index: 1, name: "Metro 1", color: "#0055aa", mode: "rail" },
  ],
  vehicles: [
    {
      id: "street:0:0",
      line: 0,
      number: 1,
      slot_out: null,
      slot_in: null,
      f0: 0,
      s: [850000, 4737000, 90, 30, -1, 850010, 4737000, 90, 30, -1, 850020, 4737000, 90, 30, -1],
      st: [7 * H, 7 * H, 7 * H, 1],
    },
    {
      id: "rail:0",
      line: 1,
      number: 1,
      slot_out: null,
      slot_in: null,
      f0: 0,
      s: [850000, 4738000, 0, 0, -1],
    },
  ],
  events: [],
};

/** A map that keeps its sources and layers, at a zoom. */
function fakeMap(zoom = 14) {
  const sources = new Map<string, { setData: ReturnType<typeof vi.fn> }>();
  const layers = new Map<string, Record<string, unknown>>();
  const handlers = new Map<string, () => void>();
  const map = {
    zoom,
    getZoom: () => map.zoom,
    getSource: (id: string) => sources.get(id),
    addSource: (id: string) => sources.set(id, { setData: vi.fn() }),
    removeSource: (id: string) => sources.delete(id),
    getLayer: (id: string) => layers.get(id),
    addLayer: (l: { id: string }) => layers.set(l.id, l),
    removeLayer: (id: string) => layers.delete(id),
    addControl: vi.fn(),
    removeControl: vi.fn(),
    getBounds: () => ({
      getWest: () => 8.5,
      getEast: () => 8.6,
      getSouth: () => 47.35,
      getNorth: () => 47.4,
    }),
    getCenter: () => ({ toArray: () => [8.55, 47.37] }),
    on: (e: string, f: () => void) => handlers.set(e, f),
    off: (e: string) => handlers.delete(e),
    flyTo: vi.fn(),
    sources,
    layers,
    handlers,
  };
  return map;
}

describe("vehicle sizes and service times", () => {
  it("draws a line's vehicle at its own size, else its mode's usual size (a train too)", () => {
    expect(replaySize(REPLAY, 0)).toEqual([18, 2.55]);
    expect(replaySize(REPLAY, 1)).toEqual([30, 2.65]);
    expect(replaySize(REPLAY, 9)).toEqual([12, 2.55]);
  });

  it("knows whether the vehicles have stop times", () => {
    expect(hasServiceTimes(REPLAY)).toBe(true);
    expect(hasServiceTimes({ ...REPLAY, vehicles: [REPLAY.vehicles[1]!] })).toBe(false);
  });
});

describe("map layers of the replay", () => {
  it("shows a dot below the to-scale zoom and the vehicle's shape from it", () => {
    const map = fakeMap();
    ensureReplayLayers(map as unknown as MapLibreMap);
    expect(TO_SCALE_ZOOM).toBe(15.5);
    expect(map.layers.get(REPLAY_LAYERS.body)).toMatchObject({ maxzoom: TO_SCALE_ZOOM });
    expect(map.layers.get(REPLAY_LAYERS.shape)).toMatchObject({ minzoom: TO_SCALE_ZOOM });
    expect(map.layers.get(REPLAY_LAYERS.outline)).toMatchObject({ minzoom: TO_SCALE_ZOOM });
    // Added once only.
    ensureReplayLayers(map as unknown as MapLibreMap);
    expect(map.layers.size).toBe(4);
  });

  it("moves the vehicles to a moment, and comes off the map", () => {
    const map = fakeMap();
    ensureReplayLayers(map as unknown as MapLibreMap);
    setReplayTime(map as unknown as MapLibreMap, REPLAY, 7 * H + 2, visuals);
    const data = map.sources.get("road-replay")!.setData.mock.calls[0]![0] as { features: unknown[] };
    // A point and a shape per vehicle.
    expect(data.features.length).toBe(4);
    removeReplayLayers(map as unknown as MapLibreMap);
    expect(map.layers.size).toBe(0);
    expect(map.sources.size).toBe(0);
  });
});

describe("the replay overlay", () => {
  const layer = (id: string) => overlays.at(-1)!.props.layers.find((l) => l.id === id)!;

  it("shows dots zoomed out and shapes at their size zoomed in, with labels close up", () => {
    const map = fakeMap(14);
    const deck = new ReplayDeck(map as unknown as MapLibreMap, REPLAY);
    deck.setTime(7 * H + 2, visuals);
    expect(layer("replay-dots").props.visible).toBe(true);
    expect(layer("replay-shapes").props.visible).toBe(false);
    expect((layer("replay-labels").props.data as unknown[]).length).toBe(0);
    expect(layer("replay-trails").props.trailLength).toBe(TRAIL_S);
    // Zoomed in past the to-scale zoom: the overlay draws again on its own.
    map.zoom = 16;
    map.handlers.get("moveend")!();
    expect(layer("replay-dots").props.visible).toBe(false);
    expect(layer("replay-shapes").props.visible).toBe(true);
    expect((layer("replay-labels").props.data as unknown[]).length).toBe(2);
    // The bus is its 18 m length, in its two bodies.
    const drawn = layer("replay-shapes").props.data as { id: string; ring: [number, number][] }[];
    const bus = drawn.filter((d) => d.id === "street:0:0");
    expect(bus).toHaveLength(2);
    const xs = bus.flatMap((d) => d.ring.map((p) => p[0]));
    const lengthM = (Math.max(...xs) - Math.min(...xs)) * 111_320 * Math.cos((47.37 * Math.PI) / 180);
    expect(lengthM).toBeCloseTo(18, 0);
    // The layer not shown gets no vehicles, so deck.gl does not rebuild it every frame.
    expect((layer("replay-dots").props.data as unknown[]).length).toBe(0);
    map.zoom = 14;
    map.handlers.get("moveend")!();
    expect((layer("replay-shapes").props.data as unknown[]).length).toBe(0);
    expect((layer("replay-dots").props.data as unknown[]).length).toBeGreaterThan(0);
    deck.remove();
    expect(map.removeControl).toHaveBeenCalled();
    expect(map.handlers.has("moveend")).toBe(false);
  });
});

describe("the player", () => {
  it("says it is loading, then offers play, reset, speed and the time", async () => {
    let done: (r: Replay) => void = () => {};
    const load = () => new Promise<Replay>((ok) => (done = ok));
    render(<ReplayPlayer load={load} map={null} visuals={visuals} title="Map replay" />);
    expect(screen.getByText(/Loading the replay/)).toBeTruthy();
    await act(async () => done(REPLAY));
    expect(screen.getByRole("heading", { name: "Map replay" })).toBeTruthy();
    const slider = screen.getByRole("slider") as HTMLInputElement;
    expect(slider.step).toBe("2");
    expect(slider.min).toBe(String(7 * H));
    expect(slider.max).toBe(String(7 * H + 4));
    fireEvent.change(slider, { target: { value: String(7 * H + 4) } });
    expect(slider.value).toBe(String(7 * H + 4));
    fireEvent.click(screen.getByRole("button", { name: "Reset" }));
    expect(slider.value).toBe(String(7 * H));
    expect(screen.getByRole("button", { name: "Play" })).toBeTruthy();
  });

  it("stops at the end of the replay and offers Play again", async () => {
    // Frames at 0, 0.5 s and then every second of wall time: at 60× the 4 s replay ends on the third frame.
    let now = 0;
    const frames: FrameRequestCallback[] = [];
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => frames.push(cb));
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});
    render(<ReplayPlayer load={async () => REPLAY} map={null} visuals={visuals} />);
    await waitFor(() => expect(screen.getByRole("button", { name: "Play" })).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "Play" }));
    for (let i = 0; i < 5 && frames.length; i++) {
      const cb = frames.shift()!;
      act(() => cb((now += i === 0 ? 0 : 1000)));
    }
    expect((screen.getByRole("slider") as HTMLInputElement).value).toBe(String(7 * H + 4));
    expect(screen.getByRole("button", { name: "Play" })).toBeTruthy();
    expect(frames.length).toBe(0);
    vi.restoreAllMocks();
  });

  it("shows nothing when there is nothing to replay, or when it failed", async () => {
    const { container } = render(<ReplayPlayer load={async () => null} map={null} visuals={visuals} />);
    await waitFor(() => expect(container.textContent).toBe(""));
    cleanup();
    const failed = render(
      <ReplayPlayer load={async () => Promise.reject(new Error("no"))} map={null} visuals={visuals} />,
    );
    await waitFor(() => expect(failed.container.textContent).toBe(""));
  });
});

describe("the replay's checks", () => {
  it("writes a time of day", () => {
    expect(clockTime(7 * H + 65.4)).toBe("07:01:05");
    expect(clockTime(-3)).toBe("00:00:00");
  });

  it("lists each problem in Checks: fixed ones as information, the rest as warnings, with their place", () => {
    const map = fakeMap();
    let groups: ReturnType<typeof useCheckGroups> = [];
    const Spy = () => {
      groups = useCheckGroups();
      return null;
    };
    render(
      <ChecksProvider>
        <ReplayChecks
          map={map as unknown as MapLibreMap}
          problems={[
            { kind: "teleport", vehicle: "Line 2 3", t: 8 * H, at: [8.5, 47.37], fixed: true, detail: "" },
            {
              kind: "collision",
              vehicle: "Metro 1 1 + Metro 1 2",
              t: 8 * H + 30,
              at: null,
              fixed: false,
              detail: "",
            },
          ]}
        />
        <Spy />
      </ChecksProvider>,
    );
    const g = groups.find((x) => x.source === "replay")!;
    expect(g.label).toBe("Map replay");
    expect(g.items.map((i) => [i.severity, i.text, i.detail])).toEqual([
      ["info", "Line 2 3 jumps ahead at 08:00:00.", "Fixed in the replay."],
      [
        "warning",
        "Metro 1 1 + Metro 1 2 run into each other at 08:00:30.",
        "Not fixed: the replay still shows it.",
      ],
    ]);
    g.items[0]!.onShow!();
    expect(map.flyTo).toHaveBeenCalledWith({ center: [8.5, 47.37], zoom: 16 });
    expect(g.items[1]!.onShow).toBeUndefined();
  });
});

describe("the call to the server's replay engine", () => {
  it("sends what the replay is made from and gives back the answer; the engine is stopped after", async () => {
    const sent: unknown[] = [];
    const terminate = vi.fn();
    class FakeWorker {
      onmessage: ((e: MessageEvent) => void) | null = null;
      onerror: ((e: ErrorEvent) => void) | null = null;
      postMessage(m: { id: number }) {
        sent.push(m);
        setTimeout(() =>
          this.onmessage?.({
            data: { id: m.id, ok: true, value: { replay: null, problems: [], stopped: null } },
          } as MessageEvent),
        );
      }
      terminate = terminate;
    }
    vi.stubGlobal("Worker", FakeWorker);
    try {
      const input = { rail: null, streetParams: {} as never, streets: [] };
      await expect(makeReplayOnServer(input)).resolves.toEqual({ replay: null, problems: [], stopped: null });
      expect(sent).toEqual([{ id: 0, op: "replay", input }]);
      expect(terminate).toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("fails with the engine's error", async () => {
    class FailingWorker {
      onmessage: ((e: MessageEvent) => void) | null = null;
      onerror: ((e: ErrorEvent) => void) | null = null;
      postMessage(m: { id: number }) {
        setTimeout(() =>
          this.onmessage?.({ data: { id: m.id, ok: false, error: "no network" } } as MessageEvent),
        );
      }
      terminate() {}
    }
    vi.stubGlobal("Worker", FailingWorker);
    try {
      await expect(
        makeReplayOnServer({ rail: null, streetParams: {} as never, streets: [] }),
      ).rejects.toThrow("no network");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("has an error of its own for where there is no server", () => {
    expect(new NoReplayServer()).toBeInstanceOf(Error);
    expect(new NoReplayServer().name).toBe("NoReplayServer");
  });
});

describe("street run steps", () => {
  it("names a stop by its name, else by its place in the line", () => {
    expect(stopName({ name: "Souk", seq: 2 })).toBe("Souk");
    expect(stopName({ name: "", seq: 2 })).toBe("Stop 3");
  });

  it("finds a point along a polyline and its heading", () => {
    const { at, heading } = alongLine(
      [
        [8, 47],
        [8, 47.001],
        [8.001, 47.001],
      ],
      0.25,
    );
    expect(at[0]).toBeCloseTo(8, 9);
    expect(heading).toBeCloseTo(0, 3);
    expect(
      alongLine(
        [
          [8, 47],
          [8.001, 47],
        ],
        1,
      ).heading,
    ).toBeCloseTo(90, 1);
    expect(alongLine([], 0.5).at).toEqual([0, 0]);
    expect(alongLine([[8, 47]], 0.5).at).toEqual([8, 47]);
  });

  /** A line of two stops 5 min apart each way, waiting 1 min at each end. */
  const steps: Step[] = [
    {
      free_s: 300,
      traffic_s: 0,
      stop_s: 60,
      end: true,
      stop: true,
      name: "B",
      point: 1,
      at: [8, 47],
      coords: [],
      leg: 0,
    },
    {
      free_s: 300,
      traffic_s: 0,
      stop_s: 60,
      end: true,
      stop: true,
      name: "A",
      point: 0,
      at: [8, 47],
      coords: [],
      leg: 1,
    },
  ];

  it("plans each step's departure from the trip's start", () => {
    expect(plannedOffsets(steps)).toEqual([360, 720]);
  });

  it("runs the departures with the vehicle back first, never before they are due", () => {
    const line = { timing: { dwellS: 20 } } as never;
    const trips = runTrips(
      line,
      steps,
      [{ at: 0 }, { at: 600 }, { at: 1200 }],
      plannedOffsets(steps),
      2,
      () => 0.5,
    );
    expect(trips.map((x) => x.vehicle)).toEqual([0, 1, 0]);
    for (const x of trips) {
      expect(x.start).toBeGreaterThanOrEqual(x.at);
      expect(x.arrive.length).toBe(2);
    }
    // The first vehicle is back after 720 s and ready 20 s later, in time for the 1200 s departure.
    expect(trips[2]!.start).toBe(1200);
  });
});

describe("street lines run on the server", () => {
  it("sends the lines, the settings and the shared stops' settings to the replay engine", async () => {
    const sent: unknown[] = [];
    class FakeWorker {
      onmessage: ((e: MessageEvent) => void) | null = null;
      onerror: ((e: ErrorEvent) => void) | null = null;
      postMessage(m: { id: number }) {
        sent.push(m);
        setTimeout(() =>
          this.onmessage?.({ data: { id: m.id, ok: true, value: { lines: [], stops: [] } } } as MessageEvent),
        );
      }
      terminate() {}
    }
    vi.stubGlobal("Worker", FakeWorker);
    try {
      const { runStreetsOnServer } = await import("../src/features/capacity/replayClient");
      const p = { from_s: 1 } as never;
      const s = { loading_areas: 1, same_name_m: 150 };
      await expect(runStreetsOnServer([], p, s)).resolves.toEqual({ lines: [], stops: [] });
      expect(sent).toEqual([{ id: 0, op: "streets", streets: [], params: p, stops: s }]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("runs in the page where there are no workers (the unit tests)", async () => {
    const { runStreetsOnServer } = await import("../src/features/capacity/replayClient");
    const params = { from_s: 7 * H, to_s: 8 * H, warmup_s: 0, recovery_s: 0 } as never;
    await expect(
      runStreetsOnServer([], params, { loading_areas: 1, same_name_m: 150 }),
    ).resolves.toMatchObject({
      lines: [],
    });
  });
});
