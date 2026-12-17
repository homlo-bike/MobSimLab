import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Map as MapLibreMap } from "maplibre-gl";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("maplibre-gl", () => ({ Marker: undefined, Popup: class {} }));
// The railway engine is handed in where a test needs one.
vi.mock("../src/features/railways/engine", () => ({
  loadRailEngine: () => Promise.reject(new Error("no engine")),
  buildRailView: async (
    doc: unknown,
    load: () => Promise<{ build(d: unknown, t: null): unknown; dispose(): void }>,
  ) => {
    const e = await load();
    try {
      return e.build(doc, null);
    } finally {
      e.dispose();
    }
  },
}));

import {
  setOtherProjectSnapPoints,
  snappedOr,
  snapToOtherProjects,
} from "../src/features/other-projects/snap";
import {
  ALL_SHOWN,
  type OtherProjectLayer,
  type OtherProjectsDoc,
  shownFeatures,
  snapPointsOf,
  snapshotOf,
  type SnapshotSource,
  takeSnapshot,
} from "../src/features/other-projects/snapshot";
import type { RailEngine, RailView } from "../src/features/railways/types";
import type { SavedStreetLine } from "../src/features/street-lines/saved";
import { LayerList } from "../src/map/LayerPanel";
import { layerRows, ownerOf, switchesOf } from "../src/map/layerStack";
import type { Project } from "../src/projects/api";
import { clickedItems } from "../src/workspace/OtherProjectLayers";
import { useOtherProjectRows } from "../src/workspace/OtherProjectsPanel";

afterEach(() => {
  cleanup();
  setOtherProjectSnapPoints([]);
});

const SYRIA = "11111111-1111-4111-8111-111111111111";
const DAMASCUS = "22222222-2222-4222-8222-222222222222";
const HOMS = "33333333-3333-4333-8333-333333333333";

const bus = {
  id: "l1",
  name: "Bus 12",
  color: "#dc2626",
  profile: { mode: "bus" },
  view: {
    legs: [
      {
        index: 0,
        status: "ok",
        coords: [
          [36.29123456, 33.51123456],
          [36.3, 33.52],
        ],
      },
    ],
    points: [
      { kind: "stop", name: "Marjeh", lonlat: [36.29123456, 33.51123456] },
      { kind: "via", name: "", lonlat: [36.295, 33.515] },
      { kind: "stop", name: "Hejaz", lonlat: [36.3, 33.52] },
    ],
  },
} as unknown as SavedStreetLine;

/** A railway as the engine builds it: one station with its platform, one track and one service line. */
const view = {
  stations: [{ id: 1, name: "Damascus Kadam", lonlat: [36.28, 33.48] }],
  tracks: [],
  layers: {
    platforms: {
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          properties: {},
          geometry: {
            type: "Polygon",
            coordinates: [
              [
                [36.28, 33.48],
                [36.281, 33.48],
                [36.281, 33.481],
                [36.28, 33.48],
              ],
            ],
          },
        },
      ],
    },
    tracks: {
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          properties: {},
          geometry: {
            type: "LineString",
            coordinates: [
              [36.28, 33.48],
              [36.4, 33.6],
            ],
          },
        },
      ],
    },
  },
} as unknown as RailView;

const source: SnapshotSource = {
  railway: null,
  railPaths: null,
  streetLines: [bus],
  pluginLines: {
    ferry: {
      kit: "water-route",
      doc: {},
      line: {
        id: "ferry",
        name: "Ferry A",
        mode: "ferry",
        color: "#0369a1",
        stops: [
          { name: "Pier 1", lonlat: [35.5, 33.9] },
          { name: "Pier 2", lonlat: [35.6, 34.0] },
        ],
        directions: [],
        headwayS: 1800,
      },
      noise: null,
    },
  },
  depots: [
    {
      id: "d1",
      name: "Qadam depot",
      modes: ["bus"],
      boundary: [
        [36.27, 33.47],
        [36.271, 33.47],
        [36.271, 33.471],
      ],
      gates: [],
      zones: [],
      layout: null,
    } as never,
  ],
};

const layer = (over: Partial<OtherProjectLayer> = {}): OtherProjectLayer => ({
  projectId: SYRIA,
  name: "Syria rail",
  show: ALL_SHOWN,
  takenAt: "2026-12-08T09:00:00.000Z",
  snapshot: snapshotOf(source, view),
  ...over,
});

describe("a snapshot of another project", () => {
  it("holds its lines, stops and stations, depots and track, with coordinates to 6 decimals", () => {
    const s = snapshotOf(source, view);
    expect(s.lines.map((f) => [f.properties.name, f.geometry.type])).toEqual([
      ["Bus 12", "LineString"],
      ["Ferry A", "LineString"],
    ]);
    // Stops, not via points; the station and its platform.
    expect(s.stops.map((f) => [f.properties.kind, f.properties.name ?? null])).toEqual([
      ["stop", "Marjeh"],
      ["stop", "Hejaz"],
      ["stop", "Pier 1"],
      ["stop", "Pier 2"],
      ["station", "Damascus Kadam"],
      ["platform", null],
    ]);
    expect(s.stops[0]).toMatchObject({
      properties: { line: "Bus 12", color: "#dc2626" },
      geometry: { coordinates: [36.291235, 33.511235] },
    });
    // The depot's outline closed.
    expect(s.depots).toHaveLength(1);
    expect(s.depots[0]!.properties).toEqual({ kind: "depot", name: "Qadam depot" });
    const ring = (s.depots[0]!.geometry as { coordinates: number[][][] }).coordinates[0]!;
    expect(ring[0]).toEqual(ring[ring.length - 1]);
    expect(s.tracks.map((f) => f.properties.kind)).toEqual(["track"]);
  });

  it("builds the railway with the engine, and leaves the railway out when the engine cannot", async () => {
    const railway = { origin: [36, 33], mode: "metro", stations: [{ id: 1 }], tracks: [], switches: [] };
    const drawings = {
      railway: { doc: railway },
      "street-lines": { doc: { lines: [bus] } },
    } as never;
    const dispose = vi.fn();
    const ok = await takeSnapshot(
      drawings,
      async () => ({ build: () => view, dispose }) as unknown as RailEngine,
    );
    expect(ok.stops.some((f) => f.properties.kind === "station")).toBe(true);
    expect(dispose).toHaveBeenCalled();
    const broken = await takeSnapshot(drawings, async () => {
      throw new Error("no engine");
    });
    expect(broken.stops.map((f) => f.properties.kind)).toEqual(["stop", "stop"]);
    expect(broken.tracks).toEqual([]);
  });

  it("shows only the elements switched on, and snaps only to the stops and stations shown", () => {
    const l = layer({ show: { lines: false, stops: true, depots: false, tracks: false } });
    expect(new Set(shownFeatures(l).map((f) => f.properties.kind))).toEqual(
      new Set(["stop", "station", "platform"]),
    );
    expect(snapPointsOf(l).map((p) => p.name)).toEqual([
      "Marjeh",
      "Hejaz",
      "Pier 1",
      "Pier 2",
      "Damascus Kadam",
    ]);
    expect(snapPointsOf(layer({ show: { ...ALL_SHOWN, stops: false } }))).toEqual([]);
  });
});

describe("snapping new stops and stations", () => {
  // One pixel per 0.001 degree.
  const map = {
    project: ([x, y]: [number, number]) => ({ x: x * 1000, y: -y * 1000 }),
  } as unknown as MapLibreMap;

  it("moves a point within 12 px onto the nearest stop or station shown, and leaves others alone", () => {
    setOtherProjectSnapPoints([
      { lonlat: [36.28, 33.48], name: "Damascus Kadam" },
      { lonlat: [36.29, 33.48], name: "Other" },
    ]);
    expect(snapToOtherProjects(map, [36.283, 33.488])).toEqual({
      lonlat: [36.28, 33.48],
      name: "Damascus Kadam",
    });
    expect(snappedOr(map, [36.2, 33.4])).toEqual([36.2, 33.4]);
    expect(snappedOr(null, [36.281, 33.48])).toEqual([36.281, 33.48]);
    setOtherProjectSnapPoints([]);
    expect(snappedOr(map, [36.281, 33.48])).toEqual([36.281, 33.48]);
  });
});

describe("other projects in the layer list", () => {
  it("are a row each, under the project's own elements, owning their map layers", () => {
    const map = { getStyle: () => ({ layers: [] }) } as unknown as MapLibreMap;
    const { rows } = layerRows(map, ["stations", "tracks"], false, [], {}, [], [SYRIA, HOMS]);
    expect(rows).toEqual(["element:stations", "element:tracks", `project:${SYRIA}`, `project:${HOMS}`]);
    expect(ownerOf(`xp-${SYRIA}~stations`)).toBe(`project:${SYRIA}`);
    expect(switchesOf(`xp-${SYRIA}~lines`)).toEqual([`project:${SYRIA}`]);
  });

  it("say what a click found, a stop of several lines once", () => {
    const f = (part: string, properties: Record<string, unknown>) => ({
      layer: { id: `xp-${SYRIA}~${part}` },
      properties,
    });
    const found = clickedItems([
      f("stops", { kind: "stop", name: "Marjeh", line: "Bus 12" }),
      f("stops", { kind: "stop", name: "Marjeh", line: "Bus 7" }),
      f("stations", { kind: "station", name: "Kadam" }),
      { layer: { id: "om-stops" }, properties: { kind: "stop", name: "Own stop" } },
    ] as never);
    expect([...found.keys()]).toEqual([SYRIA]);
    expect(found.get(SYRIA)).toEqual([
      { kind: "stop", name: "Marjeh", lines: ["Bus 12", "Bus 7"] },
      { kind: "station", name: "Kadam", lines: [] },
    ]);
  });
});

/** The layer list with the other projects' rows, as the workspace gives it. */
function Panel({
  doc,
  onDoc,
  api,
}: {
  doc: OtherProjectsDoc | null;
  onDoc?: (d: OtherProjectsDoc) => void;
  api: Parameters<typeof useOtherProjectRows>[0]["api"];
}) {
  const projects = useOtherProjectRows({ api, projectId: DAMASCUS, doc, onDoc });
  return (
    <LayerList
      rows={projects.rows.map((r) => `project:${r.id}`)}
      marks={[]}
      stack={{}}
      onStack={() => {}}
      overlays={[]}
      shownOverlays={new Set()}
      onOverlays={() => {}}
      projects={projects}
    />
  );
}

const project = (id: string, name: string, myRole: Project["myRole"]) =>
  ({ id, name, myRole, viaPublic: false }) as Project;

describe("picking other projects", () => {
  it("offers the person's other projects of any role, and adds one with its snapshot", async () => {
    const onDoc = vi.fn();
    const api = {
      list: vi.fn(async () => [
        project(DAMASCUS, "Damascus transit", "owner"),
        project(SYRIA, "Syria rail", "viewer"),
        project(HOMS, "Homs", "commenter"),
      ]),
      get: vi.fn(async (id: string) => project(id, "Syria rail", "viewer")),
      drawings: vi.fn(async () => ({ "street-lines": { doc: { lines: [bus] } } }) as never),
    };
    render(<Panel doc={null} onDoc={onDoc} api={api} />);
    fireEvent.click(screen.getByRole("button", { name: "Show another project…" }));
    const select = await screen.findByRole("combobox", { name: "Project to show" });
    await waitFor(() => expect(screen.getByRole("option", { name: "Syria rail" })).toBeTruthy());
    // Not the project open now.
    expect(screen.queryByRole("option", { name: "Damascus transit" })).toBeNull();
    expect(screen.getByRole("option", { name: "Homs" })).toBeTruthy();
    fireEvent.change(select, { target: { value: SYRIA } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Show it" }));
    });
    await waitFor(() => expect(onDoc).toHaveBeenCalled());
    expect(api.drawings).toHaveBeenCalledWith(SYRIA);
    const saved = onDoc.mock.calls[0]![0] as OtherProjectsDoc;
    expect(saved.layers).toHaveLength(1);
    expect(saved.layers[0]).toMatchObject({ projectId: SYRIA, name: "Syria rail", show: ALL_SHOWN });
    expect(saved.layers[0]!.snapshot.stops.map((f) => f.properties.name)).toEqual(["Marjeh", "Hejaz"]);
  });

  it("switches elements, refreshes and removes a layer; says so when the project cannot be opened", async () => {
    const onDoc = vi.fn();
    const api = {
      list: vi.fn(async () => []),
      get: vi.fn(async () => {
        throw new Error("project not found");
      }),
      drawings: vi.fn(async () => ({}) as never),
    };
    render(<Panel doc={{ layers: [layer()] }} onDoc={onDoc} api={api} />);
    fireEvent.click(screen.getByRole("button", { name: "Settings of Syria rail" }));
    expect(screen.getByText(/1 lines|2 lines/)).toBeTruthy();
    fireEvent.click(screen.getByRole("checkbox", { name: "Railway track" }));
    expect((onDoc.mock.calls[0]![0] as OtherProjectsDoc).layers[0]!.show).toEqual({
      ...ALL_SHOWN,
      tracks: false,
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Refresh snapshot" }));
    });
    expect((await screen.findByRole("alert")).textContent).toContain("Syria rail");
    // The old snapshot stays.
    expect(onDoc).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    expect(onDoc).toHaveBeenLastCalledWith({ layers: [] });
  });

  it("counts what the snapshot holds, one and more in the right form", () => {
    // Damascus bug log 11:59Z: a railway of one station read "0 lines, 0 stops, 1 stations, 0 depots".
    const api = { list: vi.fn(), get: vi.fn(), drawings: vi.fn() };
    const station = {
      type: "Feature" as const,
      properties: { kind: "station" as const, name: "Damascus Kadam" },
      geometry: { type: "Point" as const, coordinates: [36.28, 33.48] as [number, number] },
    };
    const railOnly = layer({ snapshot: { lines: [], stops: [station], depots: [], tracks: [] } });
    render(<Panel doc={{ layers: [railOnly] }} api={api as never} />);
    fireEvent.click(screen.getByRole("button", { name: "Settings of Syria rail" }));
    expect(screen.getByText(/0 lines, 0 stops, 1 station, 0 depots\./)).toBeTruthy();
    cleanup();
    render(<Panel doc={{ layers: [layer()] }} api={api as never} />);
    fireEvent.click(screen.getByRole("button", { name: "Settings of Syria rail" }));
    expect(screen.getByText(/2 lines, 4 stops, 1 station, 1 depot\./)).toBeTruthy();
  });

  it("shows the layers to members who cannot edit, without changing them", () => {
    const api = { list: vi.fn(), get: vi.fn(), drawings: vi.fn() };
    render(<Panel doc={{ layers: [layer()] }} api={api as never} />);
    expect(screen.queryByRole("button", { name: "Show another project…" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Settings of Syria rail" }));
    expect((screen.getByRole("checkbox", { name: "Lines" }) as HTMLInputElement).disabled).toBe(true);
    expect(screen.queryByRole("button", { name: "Refresh snapshot" })).toBeNull();
  });
});
