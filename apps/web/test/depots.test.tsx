import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Map as MapLibreMap } from "maplibre-gl";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DepotEditor } from "../src/features/depots/DepotEditor";
import { withTrackInYard, YardControl } from "../src/features/railways/YardControl";
import {
  depotFit,
  depotGates,
  fits,
  depotRules,
  moveLane,
  resizeLane,
  newDepot,
  ringArea,
  scaledOutline,
  snapToRing,
  toXY,
  withCornerEdit,
  withOutline,
  zonesOutside,
} from "../src/features/depots/model";
import type { DepotEngine, DepotsDoc, Lane, Report, SavedDepot } from "../src/features/depots/types";
import type { SavedStreetLine } from "../src/features/street-lines/saved";
import { storageLabels, storageRole, trainsThatFit } from "../src/features/railways/storage";
import type { Network, RailView, Track } from "../src/features/railways/types";

afterEach(cleanup);

/** Map markers as elements in the page, with their drag handlers kept so a test can drag them. */
const markers: { el: HTMLElement; at: [number, number]; on: Map<string, () => void> }[] = [];
vi.mock("maplibre-gl", () => ({
  Marker: class {
    m: { el: HTMLElement; at: [number, number]; on: Map<string, () => void> };
    constructor({ element }: { element: HTMLElement }) {
      this.m = { el: element, at: [0, 0], on: new Map() };
    }
    setLngLat(p: [number, number]) {
      this.m.at = p;
      return this;
    }
    addTo() {
      document.body.appendChild(this.m.el);
      markers.push(this.m);
      return this;
    }
    on(t: string, f: () => void) {
      this.m.on.set(t, f);
      return this;
    }
    getLngLat() {
      return { lng: this.m.at[0], lat: this.m.at[1] };
    }
    remove() {
      this.m.el.remove();
      markers.splice(markers.indexOf(this.m), 1);
    }
  },
}));

vi.mock("../src/features/depots/mapLayers", () => ({
  DEPOT_LAYERS: { slots: "depots-slots" },
  depotsGeoJson: vi.fn(() => ({})),
  draftGeoJson: vi.fn(() => ({})),
  sweptGeoJson: vi.fn(() => ({})),
  ensureDepotLayers: vi.fn(),
  removeDepotLayers: vi.fn(),
  setDepotData: vi.fn(),
}));

const RING: [number, number][] = [
  [7.41, 43.73],
  [7.4115, 43.73],
  [7.4115, 43.731],
  [7.41, 43.731],
];

/** A lane of three 12 m slots heading east. */
function lane(): Lane {
  const o: [number, number] = [7.4105, 43.7305];
  const east = (m: number): [number, number] => [
    o[0] + m / (111_195 * Math.cos((o[1] * Math.PI) / 180)),
    o[1],
  ];
  return {
    id: "ln1",
    zone: "z1",
    kind: "parking",
    entry: east(0),
    exit: east(39),
    width_m: 3.5,
    aisle_in: "a1",
    aisle_out: "a2",
    slots: [32.5, 19.5, 6.5].map((m, k) => ({
      id: `ln1-s${k + 1}`,
      center: east(m),
      heading_deg: 90,
      length_m: 12,
      width_m: 3.5,
      charger: false,
    })),
  };
}

function depot(over: Partial<SavedDepot> = {}): SavedDepot {
  return {
    id: "dp1",
    name: "North",
    modes: ["bus", "trolleybus"],
    boundary: RING,
    gates: [
      { id: "g1", kind: "entrance", lonlat: [7.4105, 43.73] },
      { id: "g2", kind: "exit", lonlat: [7.4115, 43.7305] },
      { id: "g3", kind: "both", lonlat: [7.41, 43.7305] },
    ],
    zones: [],
    layout: { lanes: [lane()], aisles: [] },
    ...over,
  };
}

const line = (mode: "bus" | "brt", length_m: number) =>
  ({ profile: { mode, length_m }, vehicle: null }) as unknown as SavedStreetLine;

describe("Depot model", () => {
  it("parks a slightly longer bus in a 12 m slot, as the depot step does (retest 2026-12-08)", () => {
    const slot = { length_m: 12, width_m: 3.55 };
    expect(fits({ length_m: 12.135, width_m: 2.55 }, slot)).toBe(true);
    expect(fits({ length_m: 12.5, width_m: 2.55 }, slot)).toBe(false);
    expect(fits({ length_m: 12, width_m: 3.4 }, slot)).toBe(false);
  });

  it("drawing the outline again keeps only the slots that fit and moves a whole-outline zone with it", () => {
    const sq = (x0: number, y0: number, x1: number, y1: number): [number, number][] => [
      [x0, y0],
      [x1, y0],
      [x1, y1],
      [x0, y1],
    ];
    const old = sq(0, 0, 0.004, 0.004);
    const slot = (id: string, x: number) => ({
      id,
      center: [x, 0.0005] as [number, number],
      heading_deg: 0,
      length_m: 12,
      width_m: 3,
      charger: false,
    });
    const zone = (id: string, ring: [number, number][]) => ({
      id,
      kind: "parking" as const,
      ring,
      angle_deg: 90 as const,
      vehicles_per_lane: null,
      vehicle: null,
      aisle_width_m: null,
      heading_deg: null,
    });
    const lane = (id: string, x: number) => ({
      id,
      zone: "z1",
      kind: "parking" as const,
      entry: [x, 0] as [number, number],
      exit: [x, 0.002] as [number, number],
      width_m: 3.5,
      aisle_in: null,
      aisle_out: null,
      slots: [slot(`${id}s`, x)],
    });
    const d = {
      ...newDepot("East"),
      boundary: old,
      zones: [zone("z1", old), zone("z2", sq(0.003, 0.003, 0.0035, 0.0035))],
      layout: { lanes: [lane("near", 0.0005), lane("far", 0.0035)], aisles: [] },
    };
    const smaller = sq(0, 0, 0.001, 0.001);
    const n = withOutline(d, smaller);
    expect(n.boundary).toEqual(smaller);
    expect(n.zones[0]!.ring).toEqual(smaller);
    expect(n.layout!.lanes.map((l) => l.id)).toEqual(["near"]);
    expect(zonesOutside(n)).toEqual([2]);
    expect(zonesOutside(d)).toEqual([]);
  });

  it("gives exits for pull-out and entrances for pull-in", () => {
    expect(depotGates(depot())).toEqual({
      exits: [
        [7.4115, 43.7305],
        [7.41, 43.7305],
      ],
      entrances: [
        [7.4105, 43.73],
        [7.41, 43.7305],
      ],
    });
  });

  it("lets a line use a depot that takes its mode and has a slot its vehicle fits", () => {
    expect(depotFit(depot(), line("bus", 12))).toBeNull();
    expect(depotFit(depot(), line("brt", 12))).toBe("depot.fit.mode");
    expect(depotFit(depot(), line("bus", 18))).toBe("depot.fit.size");
    // Before the first layout any line of its modes may use it.
    expect(depotFit(depot({ layout: null }), line("bus", 18))).toBeNull();
  });

  it("takes the project's depot values over the library's", () => {
    const r = depotRules({ "depot.vehicles_per_lane": 2 });
    expect(r.vehicles_per_lane).toBe(2);
    expect(r.turning_circle_m).toBeGreaterThan(20);
    expect(r.swept_clearance_m).toBeGreaterThan(0);
  });

  it("resizes a lane at its entry end and moves it whole", () => {
    const l = lane();
    const shorter = resizeLane(l, 2);
    expect(shorter.slots).toHaveLength(2);
    expect(shorter.exit).toEqual(l.exit);
    expect(toXY(shorter.exit, shorter.entry)[0]).toBeCloseTo(-26, 0);
    const longer = resizeLane(l, 4);
    expect(longer.slots.map((s) => s.id)).toEqual(["ln1-s1", "ln1-s2", "ln1-s3", "ln1-s4"]);
    expect(toXY(longer.exit, longer.entry)[0]).toBeCloseTo(-52, 0);
    const to: [number, number] = [7.4106, 43.7306];
    const moved = moveLane(l, to, "ln2");
    expect(moved.entry).toEqual(to);
    expect(moved.slots[0]!.id).toBe("ln2-s1");
    expect(moved.aisle_in).toBeNull();
    const [dx, dy] = toXY(moved.entry, moved.exit);
    expect(dx).toBeCloseTo(39, 0);
    expect(dy).toBeCloseTo(0, 1);
  });

  it("snaps a gate onto the outline", () => {
    const p = snapToRing(RING, [7.4108, 43.7299]);
    expect(p[1]).toBeCloseTo(43.73, 6);
    expect(p[0]).toBeCloseTo(7.4108, 6);
  });
});

function fakeEngine(): DepotEngine {
  const report: Report = {
    lanes: [{ lane: "ln1", vehicle: "mode:bus:12", entry_ok: true, exit_ok: true, message: null }],
    network: { nodes: [], edges: [] },
    reach: [{ lane: "ln1", from_entrance: true, to_exit: true, in_m: 40, out_m: 30 }],
    capacity: {
      slots: { parking: 3, charging: 0, maintenance: 0, reserve: 0 },
      chargers: 0,
      charger_power_kw: 150,
      rows: [],
      fleet: 0,
      assignments: [],
      issues: [],
    },
    issues: [{ severity: "warning", subject: null, message: "No line uses the depot yet." }],
  };
  return {
    generate: vi.fn(() => ({ layout: { lanes: [lane()], aisles: [] }, issues: [] })),
    analyse: vi.fn(() => report),
    assignFleet: vi.fn(() => ({ groups: [], slots: [], depots: [] })),
    size: vi.fn(() => ({
      vehicle: "mode:bus:12",
      area_m2: 2400,
      fleet: 20,
      footprints: [
        { angle_deg: 90, area_m2: 2400, width_m: 60, depth_m: 40, bands: 2, lanes_per_band: 10, aisle_m: 12 },
      ],
      holds: [{ angle_deg: 90, vehicles: 30 }],
    })),
    envelope: vi.fn(() => []),
  };
}

function fakeMap() {
  const handlers = new Map<string, (ev: unknown) => void>();
  const map = {
    on: (t: string, f: (ev: unknown) => void) => handlers.set(t, f),
    off: (t: string) => handlers.delete(t),
    getLayer: () => undefined,
    queryRenderedFeatures: () => [],
    project: () => ({ x: 9999, y: 9999 }),
    fitBounds: vi.fn(),
    getCanvas: () => ({ style: {} as CSSStyleDeclaration }),
  };
  return { map: map as unknown as MapLibreMap, handlers };
}

function Harness({ engine, map, docs }: { engine: DepotEngine; map: MapLibreMap; docs: DepotsDoc[] }) {
  const [doc, setDoc] = useState<DepotsDoc | null>(null);
  return (
    <DepotEditor
      map={map}
      doc={doc}
      onDoc={(d) => {
        docs.push(d);
        setDoc(d);
      }}
      loadEngine={async () => engine}
    />
  );
}

describe("Depot tool", () => {
  it("draws a depot, puts gates on its outline, fills a zone and checks it", async () => {
    const engine = fakeEngine();
    const { map, handlers } = fakeMap();
    const docs: DepotsDoc[] = [];
    render(<Harness engine={engine} map={map} docs={docs} />);
    fireEvent.click(screen.getByRole("button", { name: "New depot" }));
    const click = (lng: number, lat: number) =>
      act(() => handlers.get("click")!({ lngLat: { lng, lat }, point: { x: 0, y: 0 } }));
    for (const [lng, lat] of RING) click(lng, lat);
    fireEvent.click(screen.getByRole("button", { name: "Finish" }));
    expect(docs.at(-1)!.depots[0]!.boundary).toEqual(RING);

    fireEvent.click(screen.getByRole("button", { name: "Add: Entrance and exit" }));
    click(7.4108, 43.7299);
    const gate = docs.at(-1)!.depots[0]!.gates[0]!;
    expect(gate.kind).toBe("both");
    expect(gate.lonlat[1]).toBeCloseTo(43.73, 6);

    fireEvent.click(screen.getByRole("button", { name: "Whole-outline zone" }));
    expect(docs.at(-1)!.depots[0]!.zones[0]).toMatchObject({ kind: "parking", ring: RING, angle_deg: 90 });

    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Auto layout" })).toHaveProperty("disabled", false),
    );
    fireEvent.click(screen.getByRole("button", { name: "Auto layout" }));
    await waitFor(() => expect(docs.at(-1)!.depots[0]!.layout?.lanes).toHaveLength(1));
    expect(engine.generate).toHaveBeenCalledWith(expect.objectContaining({ boundary: RING, layout: null }));
    // The depot is checked again a moment after the layout changes. Wait for the check of the laid-out depot: the
    // one from before the layout can still show for a moment before it is cleared.
    await waitFor(() => {
      expect(vi.mocked(engine.analyse).mock.lastCall?.[0].layout?.lanes).toHaveLength(1);
      expect(screen.getByText(/Parking 3, charging 0/)).toBeTruthy();
      expect(screen.getByText("No line uses the depot yet.")).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: "Size the depot" }));
    await waitFor(() => expect(screen.getByText("60 × 40 m")).toBeTruthy());

    // The outline (about 1.3 ha) is far bigger than the 2,400 m² the fleet needs: shrink it, keeping its shape.
    fireEvent.click(
      screen.getByRole("button", {
        name: "Shrink to 90° area",
      }),
    );
    await waitFor(() => expect(ringArea(docs.at(-1)!.depots[0]!.boundary)).toBeCloseTo(2400, -1));
    const shrunk = docs.at(-1)!.depots[0]!;
    // The gate moved onto the new outline, the whole-outline zone shrank with it, and the slots were laid out again.
    expect(shrunk.zones[0]!.ring).toEqual(shrunk.boundary);
    expect(snapToRing(shrunk.boundary, shrunk.gates[0]!.lonlat)).toEqual(shrunk.gates[0]!.lonlat);
    expect(engine.generate).toHaveBeenLastCalledWith(
      expect.objectContaining({ boundary: shrunk.boundary, layout: null }),
    );
  });

  it("edits the outline's corners on the map instead of drawing it again", async () => {
    const engine = fakeEngine();
    const { map, handlers } = fakeMap();
    const docs: DepotsDoc[] = [];
    render(<Harness engine={engine} map={map} docs={docs} />);
    fireEvent.click(screen.getByRole("button", { name: "New depot" }));
    const click = (lng: number, lat: number) =>
      act(() => handlers.get("click")!({ lngLat: { lng, lat }, point: { x: 0, y: 0 } }));
    for (const [lng, lat] of RING) click(lng, lat);
    fireEvent.click(screen.getByRole("button", { name: "Finish" }));
    fireEvent.click(screen.getByRole("button", { name: "Add: Entrance" }));
    click(7.4108, 43.7299);
    const depot = () => docs.at(-1)!.depots[0]!;
    // No "Redraw outline": a corner and a + in the middle of each edge.
    expect(screen.queryByRole("button", { name: /Redraw/ })).toBeNull();
    expect(screen.getAllByRole("button", { name: /^Corner \d$/ })).toHaveLength(4);
    expect(screen.getAllByRole("button", { name: "Add a corner" })).toHaveLength(4);

    // Drag corner 3: the gate stays on the bottom edge, where it was.
    const corner3 = markers.find((m) => m.el.getAttribute("aria-label") === "Corner 3")!;
    corner3.at = [7.412, 43.7312];
    act(() => corner3.on.get("dragend")!());
    expect(depot().boundary[2]).toEqual([7.412, 43.7312]);
    expect(depot().gates[0]!.lonlat[1]).toBeCloseTo(43.73, 6);

    // Without dragging: pick corner 2, then click the map where it goes.
    fireEvent.click(screen.getByRole("button", { name: "Corner 2" }));
    expect(screen.getByRole("button", { name: "Corner 2" }).getAttribute("aria-pressed")).toBe("true");
    click(7.4117, 43.7301);
    expect(depot().boundary[1]).toEqual([7.4117, 43.7301]);

    // A + adds a corner in the middle of its edge, picked; Delete removes it again.
    fireEvent.click(screen.getAllByRole("button", { name: "Add a corner" })[3]!);
    expect(depot().boundary).toHaveLength(5);
    expect(screen.getByRole("button", { name: "Corner 5" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Remove corner" }));
    expect(depot().boundary).toHaveLength(4);
    // A double-click or Delete on a corner removes it; three corners stay.
    fireEvent.doubleClick(screen.getByRole("button", { name: "Corner 4" }));
    expect(depot().boundary).toHaveLength(3);
    fireEvent.keyDown(screen.getByRole("button", { name: "Corner 1" }), { key: "Delete" });
    expect(depot().boundary).toHaveLength(3);
  });

  it("saves the depot's name once typing pauses or the field is left, not on every key", async () => {
    const engine = fakeEngine();
    const { map } = fakeMap();
    const docs: DepotsDoc[] = [];
    render(<Harness engine={engine} map={map} docs={docs} />);
    fireEvent.click(screen.getByRole("button", { name: "New depot" }));
    const saved = docs.length;
    const field = screen.getByRole("textbox", { name: "Name" });
    expect(field.getAttribute("autocomplete")).toBe("off");
    for (const v of ["N", "No", "Nor", "Nort", "North"]) fireEvent.change(field, { target: { value: v } });
    expect(docs.length).toBe(saved);
    expect((field as HTMLInputElement).value).toBe("North");
    fireEvent.blur(field);
    expect(docs.length).toBe(saved + 1);
    expect(docs.at(-1)!.depots[0]!.name).toBe("North");
    fireEvent.change(field, { target: { value: "North yard" } });
    await waitFor(() => expect(docs.at(-1)!.depots[0]!.name).toBe("North yard"));
  });

  it("hides the list while a depot is open, and goes back to it keeping or undoing the changes", async () => {
    const engine = fakeEngine();
    const { map, handlers } = fakeMap();
    const docs: DepotsDoc[] = [];
    render(<Harness engine={engine} map={map} docs={docs} />);
    const click = (lng: number, lat: number) =>
      act(() => handlers.get("click")!({ lngLat: { lng, lat }, point: { x: 0, y: 0 } }));
    // A new depot, discarded: it is removed, and the list is back.
    fireEvent.click(screen.getByRole("button", { name: "New depot" }));
    expect(screen.queryByRole("button", { name: "New depot" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    expect(docs.at(-1)!.depots).toHaveLength(0);
    // A new depot drawn and kept with Done.
    fireEvent.click(screen.getByRole("button", { name: "New depot" }));
    for (const [lng, lat] of RING) click(lng, lat);
    fireEvent.click(screen.getByRole("button", { name: "Finish" }));
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(docs.at(-1)!.depots[0]!.boundary).toEqual(RING);
    const name = docs.at(-1)!.depots[0]!.name;
    // Opened again and changed, then Cancel: it is as it was.
    fireEvent.click(screen.getByRole("button", { name: new RegExp(name) }));
    fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: "Changed" } });
    fireEvent.blur(screen.getByRole("textbox", { name: "Name" }));
    fireEvent.doubleClick(screen.getByRole("button", { name: "Corner 4" }));
    expect(docs.at(-1)!.depots[0]!.boundary).toHaveLength(3);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(docs.at(-1)!.depots[0]).toMatchObject({ name, boundary: RING });
    expect(screen.getByRole("button", { name: "New depot" })).toBeTruthy();
  });

  it("keeps keyboard focus on the corner handles as they are picked, added and removed", () => {
    const engine = fakeEngine();
    const { map, handlers } = fakeMap();
    const docs: DepotsDoc[] = [];
    render(<Harness engine={engine} map={map} docs={docs} />);
    fireEvent.click(screen.getByRole("button", { name: "New depot" }));
    for (const [lng, lat] of RING)
      act(() => handlers.get("click")!({ lngLat: { lng, lat }, point: { x: 0, y: 0 } }));
    fireEvent.click(screen.getByRole("button", { name: "Finish" }));
    // Enter picks corner 2: the handles are made again, and focus stays on corner 2.
    screen.getByRole("button", { name: "Corner 2" }).focus();
    fireEvent.keyDown(document.activeElement!, { key: "Enter" });
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Corner 2");
    expect(document.activeElement?.getAttribute("aria-pressed")).toBe("true");
    // Enter on a + adds a corner, which gets focus.
    screen.getAllByRole("button", { name: "Add a corner" })[0]!.focus();
    fireEvent.keyDown(document.activeElement!, { key: "Enter" });
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Corner 2");
    expect(docs.at(-1)!.depots[0]!.boundary).toHaveLength(5);
    // Delete removes it; focus moves to the corner now in its place.
    fireEvent.keyDown(document.activeElement!, { key: "Delete" });
    expect(docs.at(-1)!.depots[0]!.boundary).toHaveLength(4);
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Corner 2");
    // The picked corner's own Done names the corner, apart from the panel's Done.
    fireEvent.click(screen.getByRole("button", { name: "Corner 3" }));
    expect(screen.getByRole("button", { name: "Done with corner 3" })).toBeTruthy();
  });

  it("does not let a name still waiting for its pause undo Cancel or Delete", () => {
    const engine = fakeEngine();
    const { map } = fakeMap();
    const docs: DepotsDoc[] = [];
    render(<Harness engine={engine} map={map} docs={docs} />);
    fireEvent.click(screen.getByRole("button", { name: "New depot" }));
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    const name = docs.at(-1)!.depots[0]!.name;
    // Typed, then Cancel before the pause ends and without leaving the field: the old name stays.
    fireEvent.click(screen.getByRole("button", { name: new RegExp(name) }));
    fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: "Typed" } });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(docs.at(-1)!.depots[0]!.name).toBe(name);
    // Typed, then Delete: the depot stays deleted.
    fireEvent.click(screen.getByRole("button", { name: new RegExp(name) }));
    fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: "Typed" } });
    fireEvent.click(screen.getByRole("button", { name: "Delete depot" }));
    expect(docs.at(-1)!.depots).toHaveLength(0);
    // Cancel on a depot nothing changed in saves nothing.
    fireEvent.click(screen.getByRole("button", { name: "New depot" }));
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    const saves = docs.length;
    fireEvent.click(screen.getByRole("button", { name: /^Depot / }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(docs.length).toBe(saves);
  });

  it("keeps each gate on its own edge when a corner is moved, added or removed", () => {
    const d: SavedDepot = {
      ...newDepot("D"),
      boundary: RING,
      gates: [
        { id: "a", kind: "entrance", lonlat: [7.4105, 43.73] },
        { id: "b", kind: "exit", lonlat: [7.4115, 43.7305] },
      ],
    };
    // Corner 2 moved far east: gate b stays half way up the right edge, gate a at a third of the bottom edge.
    const moved = withCornerEdit(d, { kind: "move", i: 1, to: [7.413, 43.73] });
    expect(moved.gates[1]!.lonlat[0]).toBeCloseTo((7.413 + 7.4115) / 2, 7);
    expect(moved.gates[1]!.lonlat[1]).toBeCloseTo(43.7305, 7);
    expect(moved.gates[0]!.lonlat[0]).toBeCloseTo(7.41 + (7.413 - 7.41) / 3, 7);
    // A corner added on the bottom edge, pulled down: gate a goes onto the nearer of the two new edges.
    const added = withCornerEdit(d, { kind: "add", i: 0, to: [7.4107, 43.7298] });
    expect(added.boundary).toHaveLength(5);
    expect(snapToRing(added.boundary, added.gates[0]!.lonlat)).toEqual(added.gates[0]!.lonlat);
    expect(added.gates[1]!.lonlat[1]).toBeCloseTo(43.7305, 7);
    // Corner 2 removed: both gates end on the new diagonal from corner 1 to corner 3.
    const removed = withCornerEdit(d, { kind: "remove", i: 1 });
    expect(removed.boundary).toEqual([RING[0], RING[2], RING[3]]);
    for (const g of removed.gates) {
      const [x, y] = toXY(RING[0]!, g.lonlat);
      const [ex, ey] = toXY(RING[0]!, RING[2]!);
      expect(Math.abs(x * ey - y * ex) / Math.hypot(ex, ey)).toBeLessThan(0.01);
    }
    // Never below three corners.
    expect(withCornerEdit(removed, { kind: "remove", i: 0 })).toBe(removed);
  });

  it("scales an outline about its centre to an area", () => {
    const half = scaledOutline(RING, ringArea(RING) / 4);
    expect(ringArea(half)).toBeCloseTo(ringArea(RING) / 4, 0);
    const mid = (r: [number, number][]) => [
      r.reduce((s, p) => s + p[0], 0) / r.length,
      r.reduce((s, p) => s + p[1], 0) / r.length,
    ];
    expect(mid(half)[0]).toBeCloseTo(mid(RING)[0]!, 7);
    expect(mid(half)[1]).toBeCloseTo(mid(RING)[1]!, 7);
    // Each side is half as long: same shape.
    expect(toXY(half[0]!, half[1]!)[0]).toBeCloseTo(toXY(RING[0]!, RING[1]!)[0] / 2, 1);
  });
});

describe("Stabling yards (rail depot type)", () => {
  const track = (id: number, use: "running" | "storage", name = ""): Track =>
    ({
      id,
      name,
      start: { type: "free", x: 0, y: 0 },
      end: { type: "free", x: 100, y: 0 },
      points: [],
      tracks: 1,
      level: "street",
      power: "auto",
      use,
      bed: "auto",
      lead_start_m: 30,
      lead_end_m: 30,
    }) as Track;
  const railway = (): Network => ({
    origin: [7.4, 43.7],
    mode: "tram",
    stations: [],
    tracks: [track(1, "running"), track(2, "storage", "Siding A"), track(3, "storage")],
    switches: [],
  });

  function YardHarness({ docs, start, id }: { docs: Network[]; start: Network; id: number }) {
    const [rail, setRail] = useState<Network>(start);
    const view = {
      tracks: [
        { id: 2, length_m: 564, tracks: 2 },
        { id: 3, length_m: 340, tracks: 2 },
      ],
      train_length_m: 45,
    } as unknown as RailView;
    return (
      <YardControl
        track={rail.tracks.find((x) => x.id === id)!}
        doc={rail}
        view={view}
        setDoc={(d) => {
          docs.push(d);
          setRail(d);
        }}
      />
    );
  }

  it("puts a storage track in a stabling yard, with charging, cleaning and how many trains it holds", () => {
    const docs: Network[] = [];
    const { unmount } = render(<YardHarness docs={docs} start={railway()} id={2} />);
    const pick = (v: string) =>
      fireEvent.change(screen.getByLabelText("Stabling yard"), { target: { value: v } });
    pick("new");
    expect(docs.at(-1)!.yards).toEqual([
      { id: 4, name: "Stabling yard 1", tracks: [2], charging: false, cleaning: false },
    ]);
    // 564 m holds 12 trains of 45 m on each of its 2 tracks.
    expect(screen.getByText("Holds 24 trains.")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Jobar" } });
    fireEvent.click(screen.getByRole("checkbox", { name: "Trains charge here" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Trains are cleaned here" }));
    expect(docs.at(-1)!.yards![0]).toMatchObject({
      name: "Jobar",
      tracks: [2],
      charging: true,
      cleaning: true,
    });
    unmount();

    // The second track joins the same yard: the yard holds both tracks' trains.
    render(<YardHarness docs={docs} start={docs.at(-1)!} id={3} />);
    pick("4");
    expect(docs.at(-1)!.yards![0]!.tracks).toEqual([2, 3]);
    expect(screen.getByText("Holds 38 trains.")).toBeTruthy();
    // Taking the last track out of a yard removes the yard.
    const one = withTrackInYard(docs.at(-1)!, 3, null, "");
    expect(one.yards![0]!.tracks).toEqual([2]);
    expect(withTrackInYard(one, 2, null, "").yards).toEqual([]);
  });

  it("labels storage tracks with their role and how many trains fit", () => {
    const net = railway();
    net.tracks[1]!.storage_role = "layover";
    net.yards = [{ id: 9, name: "Yard", tracks: [3], charging: false, cleaning: false }];
    expect(storageRole(net.tracks[0]!, net.yards)).toBeNull();
    expect(storageRole(net.tracks[1]!, net.yards)).toBe("layover");
    expect(storageRole(net.tracks[2]!, net.yards)).toBe("overnight");
    expect(trainsThatFit(130, 2, 32)).toBe(8);
    expect(trainsThatFit(130, 1, 0)).toBe(0);
    const tv = (id: number) => ({
      id,
      length_m: 100,
      tracks: 1,
      centre: [
        [7.4, 43.7],
        [7.402, 43.7],
      ],
    });
    const view = { tracks: [1, 2, 3].map(tv), train_length_m: 45 } as unknown as RailView;
    const labels = storageLabels(net, view, (role, n) => `${role ?? "storage"} ${n}`);
    expect(labels.features.map((f) => f.properties.label)).toEqual(["layover 2", "overnight 2"]);
    expect((labels.features[0]!.geometry.coordinates as number[])[0]).toBeCloseTo(7.401, 6);
  });
});
