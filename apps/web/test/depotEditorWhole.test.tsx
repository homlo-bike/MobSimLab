import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { Map as MapLibreMap } from "maplibre-gl";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DepotEditor } from "../src/features/depots/DepotEditor";
import {
  depotsGeoJson,
  draftGeoJson,
  ensureDepotLayers,
  removeDepotLayers,
  setDepotData,
  sweptGeoJson,
} from "../src/features/depots/mapLayers";
import { moveLane, resizeLane } from "../src/features/depots/model";
import type { DepotEngine, DepotsDoc, Issue, Lane, Report, SavedDepot } from "../src/features/depots/types";
import type { SavedStreetLine } from "../src/features/street-lines/saved";
import { focusCommentObject } from "../src/features/comments/focus";
import { type CheckGroup, ChecksProvider, useCheckGroups } from "../src/shell/checks";
import { MessageConsoleProvider, useConsoleEntries } from "../src/shell/messageConsole";

// Tests of the depot editor's whole panel and map, for what depots.test.tsx does not go through: picking and editing
// lanes, zones and gates, the lines and capacity tables, the checks and their fixes, comment focus, failures and
// what is sent to the map layers.

afterEach(cleanup);

vi.mock("maplibre-gl", () => ({
  Marker: class {
    el: HTMLElement;
    constructor({ element }: { element: HTMLElement }) {
      this.el = element;
    }
    setLngLat() {
      return this;
    }
    addTo() {
      document.body.appendChild(this.el);
      return this;
    }
    on() {
      return this;
    }
    getLngLat() {
      return { lng: 0, lat: 0 };
    }
    remove() {
      this.el.remove();
    }
  },
}));

vi.mock("../src/features/depots/mapLayers", () => ({
  DEPOT_LAYERS: { slots: "depots-slots" },
  depotsGeoJson: vi.fn(() => ({ what: "depots" })),
  draftGeoJson: vi.fn(() => ({ what: "draft" })),
  sweptGeoJson: vi.fn(() => ({ what: "swept" })),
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
const RING2: [number, number][] = [
  [7.42, 43.74],
  [7.4215, 43.74],
  [7.4215, 43.741],
  [7.42, 43.741],
];

/** A lane of three 12 m slots heading east. */
function lane(id = "ln1"): Lane {
  const o: [number, number] = [7.4105, 43.7305];
  const east = (m: number): [number, number] => [
    o[0] + m / (111_195 * Math.cos((o[1] * Math.PI) / 180)),
    o[1],
  ];
  return {
    id,
    zone: "z1",
    kind: "parking",
    entry: east(0),
    exit: east(39),
    width_m: 3.5,
    aisle_in: "a1",
    aisle_out: "a2",
    slots: [32.5, 19.5, 6.5].map((m, k) => ({
      id: `${id}-s${k + 1}`,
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
    ],
    zones: [
      {
        id: "z1",
        kind: "parking",
        ring: RING,
        angle_deg: 60,
        vehicles_per_lane: null,
        vehicle: null,
        aisle_width_m: null,
        heading_deg: null,
      },
    ],
    layout: { lanes: [lane()], aisles: [] },
    ...over,
  };
}

function report(over: Partial<Report> = {}): Report {
  return {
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
    issues: [],
    ...over,
  };
}

function fakeEngine(r: Report = report()): DepotEngine {
  return {
    generate: vi.fn(() => ({ layout: { lanes: [lane("ln9")], aisles: [] }, issues: [] })),
    analyse: vi.fn(() => r),
    assignFleet: vi.fn(() => ({ groups: [], slots: [], depots: [] })),
    size: vi.fn(() => ({
      vehicle: "mode:bus:12",
      area_m2: 2400,
      fleet: 20,
      footprints: [],
      holds: [],
    })),
    envelope: vi.fn(() => [[[7.41, 43.73] as [number, number]]]),
  };
}

type Hit = { properties: { depot: string; lane: string } };

/** A map that keeps its click handler; `hits` is what a click finds on the slots layer. */
function fakeMap() {
  const handlers = new Map<string, (ev: unknown) => void>();
  const state = { hits: [] as Hit[] };
  const map = {
    on: (t: string, f: (ev: unknown) => void) => handlers.set(t, f),
    off: (t: string) => handlers.delete(t),
    getLayer: () => ({}),
    queryRenderedFeatures: () => state.hits,
    project: () => ({ x: 9999, y: 9999 }),
    fitBounds: vi.fn(),
    getCanvas: () => ({ style: {} as CSSStyleDeclaration }),
  };
  const click = (lng: number, lat: number) =>
    act(() => handlers.get("click")!({ lngLat: { lng, lat }, point: { x: 0, y: 0 } }));
  return { map: map as unknown as MapLibreMap, fitBounds: map.fitBounds, state, click };
}

function Harness({
  engine,
  map,
  docs,
  start,
  lines,
  failLoad,
}: {
  engine: DepotEngine;
  map: MapLibreMap;
  docs: DepotsDoc[];
  start: SavedDepot[];
  lines?: SavedStreetLine[];
  failLoad?: boolean;
}) {
  const [doc, setDoc] = useState<DepotsDoc | null>({ depots: start });
  return (
    <DepotEditor
      map={map}
      doc={doc}
      onDoc={(d) => {
        docs.push(d);
        setDoc(d);
      }}
      lines={lines}
      loadEngine={failLoad ? () => Promise.reject(new Error("no wasm")) : async () => engine}
    />
  );
}

const last = (docs: DepotsDoc[], id = "dp1") => docs.at(-1)!.depots.find((d) => d.id === id)!;

describe("Depot editor, whole panel", () => {
  it("picks a lane by its slots on the map and edits it in the lane box", async () => {
    const engine = fakeEngine();
    const m = fakeMap();
    const docs: DepotsDoc[] = [];
    render(<Harness engine={engine} map={m.map} docs={docs} start={[depot()]} />);
    fireEvent.click(screen.getByRole("button", { name: /North/ }));
    expect(m.fitBounds).toHaveBeenLastCalledWith(expect.anything(), { padding: 60, maxZoom: 19 });

    m.state.hits = [{ properties: { depot: "dp1", lane: "ln1" } }];
    m.click(7.4106, 43.7305);
    expect(screen.getByText("Parking lane · slots: 3")).toBeTruthy();
    await waitFor(() =>
      expect(screen.getByText("Vehicles drive in and out within the aisles.")).toBeTruthy(),
    );
    // The lane's swept path goes to the map.
    await waitFor(() => expect(engine.envelope).toHaveBeenCalledWith(expect.anything(), "ln1"));
    await waitFor(() => expect(sweptGeoJson).toHaveBeenLastCalledWith([[[7.41, 43.73]]]));

    const box = screen.getByRole("group", { name: "Slots" });
    fireEvent.click(within(box).getByRole("button", { name: "One slot fewer" }));
    expect(last(docs).layout!.lanes[0]).toEqual(resizeLane(lane(), 2));
    fireEvent.click(within(box).getByRole("button", { name: "One slot more" }));
    expect(last(docs).layout!.lanes[0]!.slots).toHaveLength(3);

    fireEvent.click(within(box).getByRole("button", { name: "Chargers" }));
    expect(last(docs).layout!.lanes[0]!.slots.every((s) => s.charger)).toBe(true);
    expect(within(box).getByRole("button", { name: "Chargers" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(within(box).getByRole("button", { name: "Chargers" }));
    expect(last(docs).layout!.lanes[0]!.slots.some((s) => s.charger)).toBe(false);

    fireEvent.change(within(box).getByRole("combobox", { name: "Ends" }), { target: { value: "back_in" } });
    expect(last(docs).layout!.lanes[0]!.dead_end).toBe("back_in");
    fireEvent.change(within(box).getByRole("combobox", { name: "Ends" }), { target: { value: "" } });
    expect(last(docs).layout!.lanes[0]!.dead_end).toBeUndefined();

    // Move: the next map click puts the lane's entry there.
    m.state.hits = [];
    const before = last(docs).layout!.lanes[0]!;
    fireEvent.click(screen.getByRole("button", { name: "Move" }));
    expect(screen.queryByRole("button", { name: "Move" })).toBeNull();
    m.click(7.4108, 43.7302);
    expect(last(docs).layout!.lanes[0]).toEqual(moveLane(before, [7.4108, 43.7302]));

    // Copy: a new lane at the click, and it is the one picked.
    fireEvent.click(screen.getByRole("button", { name: "Copy" }));
    m.click(7.4103, 43.7307);
    const lanes = last(docs).layout!.lanes;
    expect(lanes).toHaveLength(2);
    expect(lanes[1]!.entry).toEqual([7.4103, 43.7307]);
    expect(screen.getByText("Parking lane · slots: 3")).toBeTruthy();

    // Delete removes the picked lane; the box closes.
    fireEvent.keyDown(window, { key: "Delete" });
    expect(last(docs).layout!.lanes.map((l) => l.id)).toEqual([lanes[0]!.id]);
    expect(screen.queryByRole("group", { name: "Slots" })).toBeNull();

    // Picked again and removed with the button; then picked and let go with Done.
    m.state.hits = [{ properties: { depot: "dp1", lane: lanes[0]!.id } }];
    m.click(7.4106, 43.7305);
    fireEvent.click(screen.getByRole("button", { name: "Done with lane" }));
    expect(screen.queryByRole("group", { name: "Slots" })).toBeNull();
    m.click(7.4106, 43.7305);
    fireEvent.click(screen.getByRole("button", { name: "Remove lane" }));
    expect(last(docs).layout!.lanes).toHaveLength(0);
  });

  it("says when a lane cannot be driven or reached", async () => {
    const engine = fakeEngine(
      report({
        lanes: [{ lane: "ln1", vehicle: "mode:bus:12", entry_ok: false, exit_ok: true, message: null }],
        reach: [{ lane: "ln1", from_entrance: false, to_exit: true, in_m: null, out_m: 30 }],
      }),
    );
    const m = fakeMap();
    render(<Harness engine={engine} map={m.map} docs={[]} start={[depot()]} />);
    fireEvent.click(screen.getByRole("button", { name: /North/ }));
    m.state.hits = [{ properties: { depot: "dp1", lane: "ln1" } }];
    m.click(7.4106, 43.7305);
    await waitFor(() =>
      expect(screen.getByText("A vehicle cannot drive in or out of this lane.")).toBeTruthy(),
    );
    expect(screen.getByText("No way from an entrance to this lane, or from it to an exit.")).toBeTruthy();
  });

  it("opens another depot with a click inside its outline", () => {
    const m = fakeMap();
    render(
      <Harness
        engine={fakeEngine()}
        map={m.map}
        docs={[]}
        start={[depot(), depot({ id: "dp2", name: "South", boundary: RING2, zones: [], layout: null })]}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /North/ }));
    expect((screen.getByRole("textbox", { name: "Name" }) as HTMLInputElement).value).toBe("North");
    m.click(7.4207, 43.7405);
    expect((screen.getByRole("textbox", { name: "Name" }) as HTMLInputElement).value).toBe("South");
    // A click outside every depot keeps the open one.
    m.click(7.5, 43.8);
    expect((screen.getByRole("textbox", { name: "Name" }) as HTMLInputElement).value).toBe("South");
  });

  it("draws zones by hand and edits their kind, bays, lane length and vehicle", () => {
    const m = fakeMap();
    const docs: DepotsDoc[] = [];
    const lines = [
      {
        name: "L1",
        depotId: "dp1",
        profile: { mode: "bus", length_m: 12 },
        vehicle: null,
        view: { points: [] },
      } as unknown as SavedStreetLine,
    ];
    render(
      <Harness engine={fakeEngine()} map={m.map} docs={docs} start={[depot({ zones: [] })]} lines={lines} />,
    );
    fireEvent.click(screen.getByRole("button", { name: /North/ }));

    // A zone drawn by hand and closed with Enter: the first one parks.
    fireEvent.click(screen.getByRole("button", { name: "Draw a zone" }));
    for (const [lng, lat] of RING.slice(0, 3)) m.click(lng, lat);
    expect(draftGeoJson).toHaveBeenLastCalledWith(RING.slice(0, 3));
    fireEvent.keyDown(window, { key: "Enter" });
    expect(last(docs).zones).toHaveLength(1);
    expect(last(docs).zones[0]).toMatchObject({ kind: "parking", ring: RING.slice(0, 3), angle_deg: 90 });
    expect(draftGeoJson).toHaveBeenLastCalledWith([]);
    // The next one charges.
    fireEvent.click(screen.getByRole("button", { name: "Whole-outline zone" }));
    expect(last(docs).zones[1]).toMatchObject({ kind: "charging", ring: RING });
    // Escape stops drawing without a zone.
    fireEvent.click(screen.getByRole("button", { name: "Draw a zone" }));
    m.click(7.4101, 43.7301);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.getByRole("button", { name: "Draw a zone" })).toBeTruthy();
    expect(last(docs).zones).toHaveLength(2);

    const kinds = screen.getAllByRole("combobox", { name: "Zone kind" });
    fireEvent.change(kinds[1]!, { target: { value: "reserve" } });
    expect(last(docs).zones[1]!.kind).toBe("reserve");
    fireEvent.change(screen.getAllByRole("combobox", { name: "Bays" })[0]!, { target: { value: "45" } });
    expect(last(docs).zones[0]!.angle_deg).toBe(45);
    fireEvent.change(screen.getAllByRole("combobox", { name: "Vehicles per lane" })[0]!, {
      target: { value: "4" },
    });
    expect(last(docs).zones[0]!.vehicles_per_lane).toBe(4);
    fireEvent.change(screen.getAllByRole("combobox", { name: "Vehicles per lane" })[0]!, {
      target: { value: "" },
    });
    expect(last(docs).zones[0]!.vehicles_per_lane).toBeNull();
    // "Sized for" offers the line's vehicle and the typical vehicle of each mode the depot takes.
    const sized = screen.getAllByRole("combobox", { name: "Slots sized for" })[0]!;
    const options = within(sized)
      .getAllByRole("option")
      .map((o) => o.textContent);
    expect(options[0]).toBe("The longest vehicle");
    expect(options.some((o) => /Trolleybus/.test(o ?? ""))).toBe(true);
    const value = (within(sized).getAllByRole("option")[1] as HTMLOptionElement).value;
    fireEvent.change(sized, { target: { value } });
    expect(last(docs).zones[0]!.vehicle).toBe(value);
    // A circulation zone has no slot settings.
    fireEvent.change(kinds[0]!, { target: { value: "circulation" } });
    expect(screen.getAllByRole("combobox", { name: "Bays" })).toHaveLength(1);

    fireEvent.click(screen.getByRole("button", { name: "Remove zone 1" }));
    expect(last(docs).zones.map((z) => z.kind)).toEqual(["reserve"]);
  });

  it("changes and removes gates, and the modes the depot takes", () => {
    const m = fakeMap();
    const docs: DepotsDoc[] = [];
    render(<Harness engine={fakeEngine()} map={m.map} docs={docs} start={[depot()]} />);
    fireEvent.click(screen.getByRole("button", { name: /North/ }));
    fireEvent.change(screen.getAllByRole("combobox", { name: "Gate kind" })[1]!, {
      target: { value: "both" },
    });
    expect(last(docs).gates.map((g) => g.kind)).toEqual(["entrance", "both"]);
    fireEvent.click(screen.getByRole("button", { name: "Remove gate 1" }));
    expect(last(docs).gates.map((g) => g.id)).toEqual(["g2"]);
    // Placing a gate can be cancelled.
    fireEvent.click(screen.getByRole("button", { name: "Add: Exit" }));
    fireEvent.click(screen.getAllByRole("button", { name: "Cancel" })[0]!);
    m.click(7.4108, 43.7299);
    expect(last(docs).gates).toHaveLength(1);

    fireEvent.click(screen.getByRole("checkbox", { name: "Trolleybus" }));
    expect(last(docs).modes).toEqual(["bus"]);
    fireEvent.click(screen.getByRole("checkbox", { name: "Intercity bus" }));
    expect(last(docs).modes).toEqual(["bus", "intercity_bus"]);
  });

  it("lists the lines using the depot and the capacity for each vehicle", async () => {
    const line = (name: string, mode: string, length_m: number) =>
      ({
        name,
        depotId: "dp1",
        profile: { mode, length_m },
        vehicle: null,
        view: { points: [] },
      }) as unknown as SavedStreetLine;
    const other = { ...line("Elsewhere", "bus", 12), depotId: "dp9" } as SavedStreetLine;
    const engine = fakeEngine(
      report({
        capacity: {
          ...report().capacity,
          rows: [
            {
              vehicle: "a",
              name: "Solo",
              length_m: 12,
              needed: 5,
              charging_needed: 2,
              fitting_slots: 6,
              fitting_charging: 1,
              placed: 5,
            },
            {
              vehicle: "b",
              name: "Long",
              length_m: 18,
              needed: 4,
              charging_needed: 0,
              fitting_slots: 2,
              fitting_charging: 0,
              placed: 2,
            },
          ],
        },
      }),
    );
    render(
      <Harness
        engine={engine}
        map={fakeMap().map}
        docs={[]}
        start={[depot()]}
        lines={[line("L1", "bus", 12), line("", "brt", 18), line("L3", "bus", 25), other]}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /North/ }));
    const items = screen
      .getByRole("heading", { name: "Lines using it" })
      .closest("div")!
      .parentElement!.parentElement!.querySelectorAll("li");
    expect([...items].map((li) => li.textContent)).toEqual([
      "L1Vehicles: 0",
      "Street line 2wrong mode",
      "L3no slot fits: 25 m",
    ]);

    await waitFor(() => expect(screen.getByText("Solo (12 m)")).toBeTruthy());
    const solo = screen.getByText("Solo (12 m)").closest("tr")!;
    expect([...solo.querySelectorAll("td")].map((td) => td.textContent)).toEqual([
      "Solo (12 m)",
      "5 (2 ⚡)",
      "6 (1 ⚡)",
      "5",
    ]);
    expect(solo.className).toBe("");
    expect(screen.getByText("Long (18 m)").closest("tr")!.className).toBe("text-red-700");
  });

  it("lists the checks on its own, once each, with zones outside the outline", async () => {
    const dup: Issue = { severity: "error", subject: null, message: "Twice said." };
    const engine = fakeEngine(
      report({
        issues: [dup, { severity: "info", subject: null, message: "Just so you know." }],
        capacity: {
          ...report().capacity,
          issues: [dup, { severity: "warning", subject: null, message: "Short." }],
        },
      }),
    );
    const outside = { ...depot().zones[0]!, id: "z2", ring: RING2 };
    render(
      <Harness
        engine={engine}
        map={fakeMap().map}
        docs={[]}
        start={[depot({ zones: [depot().zones[0]!, outside] })]}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /North/ }));
    await waitFor(() => expect(screen.getByText("Twice said.")).toBeTruthy());
    const list = screen.getByRole("heading", { name: "Checks" }).nextElementSibling!;
    expect([...list.querySelectorAll("li")].map((li) => [li.textContent, li.className])).toEqual([
      ["Zone 2 reaches outside the depot outline: draw it again or remove it.", "text-amber-800"],
      ["Twice said.", "text-red-700"],
      ["Just so you know.", "text-slate-600"],
      ["Short.", "text-amber-800"],
    ]);
  });

  it("sends its checks to the project with fixes that work on the open depot", async () => {
    const issues: Issue[] = [
      {
        severity: "error",
        subject: "ln1",
        message: "Lane ln1 cannot be driven.",
        msg: { key: "depot.lane.blocked" },
      },
      {
        severity: "warning",
        subject: "z1",
        message: "The bus cannot turn into the bays.",
        msg: { key: "depot.cannot_turn" },
      },
    ];
    const engine = fakeEngine(report({ issues }));
    const m = fakeMap();
    const docs: DepotsDoc[] = [];
    let groups: CheckGroup[] = [];
    function Probe() {
      groups = useCheckGroups();
      return null;
    }
    render(
      <ChecksProvider>
        <Probe />
        <Harness engine={engine} map={m.map} docs={docs} start={[depot()]} />
      </ChecksProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: /North/ }));
    const items = () => groups.find((g) => g.source === "depots")?.items ?? [];
    await waitFor(() => expect(items()).toHaveLength(2));
    expect(groups.find((g) => g.source === "depots")!.label).toMatch(/North/);
    // The panel does not list them itself.
    expect(screen.queryByRole("heading", { name: "Checks" })).toBeNull();

    // Show moves the map onto the depot.
    m.fitBounds.mockClear();
    act(() => items()[0]!.onShow!());
    expect(m.fitBounds).toHaveBeenCalledTimes(1);

    // The lane's fixes: select it, then remove it.
    expect(items()[0]!.fixes!.map((f) => f.label)).toEqual(["Select lane", "Remove lane"]);
    act(() => items()[0]!.fixes![0]!.run());
    expect(screen.getByText("Parking lane · slots: 3")).toBeTruthy();
    act(() => items()[0]!.fixes![1]!.run());
    expect(last(docs).layout!.lanes).toHaveLength(0);
    expect(screen.queryByRole("group", { name: "Slots" })).toBeNull();

    // Straight lanes: the zone goes to 90° and the depot is laid out again.
    await waitFor(() => expect(items()[1]!.fixes!.map((f) => f.label)).toEqual(["Use straight lanes"]));
    act(() => items()[1]!.fixes![0]!.run());
    expect(last(docs).zones[0]!.angle_deg).toBe(90);
    await waitFor(() => expect(last(docs).layout!.lanes.map((l) => l.id)).toEqual(["ln9"]));
    expect(engine.generate).toHaveBeenLastCalledWith(
      expect.objectContaining({ layout: null, zones: [expect.objectContaining({ angle_deg: 90 })] }),
    );
  });

  it("opens the depot of a comment chosen in the console and moves the map onto it", async () => {
    const m = fakeMap();
    render(
      <Harness
        engine={fakeEngine()}
        map={m.map}
        docs={[]}
        start={[depot(), depot({ id: "dp2", name: "South", boundary: RING2 })]}
      />,
    );
    act(() => focusCommentObject("depot", "dp2"));
    await waitFor(() =>
      expect((screen.getByRole("textbox", { name: "Name" }) as HTMLInputElement).value).toBe("South"),
    );
    expect(m.fitBounds).toHaveBeenLastCalledWith(
      [
        [7.42, 43.74],
        [7.4215, 43.741],
      ],
      { padding: 60, maxZoom: 18 },
    );
  });

  it("says in the console what to do, what runs and what failed", async () => {
    const seen: { kind: string; text: string }[] = [];
    function Lines() {
      for (const e of useConsoleEntries()) if (!seen.some((s) => s.text === e.text)) seen.push(e);
      return null;
    }
    const engine = fakeEngine();
    vi.mocked(engine.generate).mockImplementation(() => {
      throw new Error("layout broke");
    });
    const m = fakeMap();
    render(
      <MessageConsoleProvider on kinds={undefined} agents={false}>
        <Lines />
        <Harness engine={engine} map={m.map} docs={[]} start={[depot()]} />
      </MessageConsoleProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: /North/ }));
    await waitFor(() =>
      expect(seen.map((s) => s.text)).toContain(
        "Click a slot on the map to edit its lane. Drag a corner to move it, or a + to add one. Double-click a corner to remove it.",
      ),
    );
    fireEvent.click(screen.getByRole("button", { name: "Add: Entrance" }));
    await waitFor(() =>
      expect(seen.map((s) => s.text)).toContain("Click on the outline where the gate meets the street."),
    );
    fireEvent.keyDown(window, { key: "Escape" });
    fireEvent.click(screen.getByRole("button", { name: "Corner 2" }));
    await waitFor(() =>
      expect(seen.map((s) => s.text)).toContain(
        "Click the map where corner 2 goes, or press Delete to remove it.",
      ),
    );
    fireEvent.keyDown(window, { key: "Escape" });
    const layout = screen.getByRole("button", { name: /Lay out again/ });
    await waitFor(() => expect(layout).toHaveProperty("disabled", false));
    fireEvent.click(layout);
    await waitFor(() => expect(seen.map((s) => s.text)).toContain("Laying out…"));
    await waitFor(() =>
      expect(seen.find((s) => s.kind === "error")?.text).toBe("Depot layout failed: layout broke"),
    );
    await waitFor(() => expect(layout).toHaveProperty("disabled", false));
  });

  it("keeps a failed job's error when the check of an earlier change ends just after it", async () => {
    const seen: string[] = [];
    function Errors() {
      for (const e of useConsoleEntries())
        if (e.kind === "error" && !seen.includes(e.text)) seen.push(e.text);
      return null;
    }
    const engine = fakeEngine();
    vi.mocked(engine.generate).mockImplementation(() => {
      throw new Error("layout broke");
    });
    render(
      <MessageConsoleProvider on kinds={undefined} agents={false}>
        <Errors />
        <Harness engine={engine} map={fakeMap().map} docs={[]} start={[depot()]} />
      </MessageConsoleProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: /North/ }));
    const layout = screen.getByRole("button", { name: /Lay out again/ });
    await waitFor(() => expect(layout).toHaveProperty("disabled", false));
    // A change starts the check, which waits a moment; the layout starts right after it and fails.
    fireEvent.click(screen.getByRole("checkbox", { name: "BRT" }));
    fireEvent.click(layout);
    // Hold the page as a busy machine does, so the check (which works) ends in the same turn as the failed layout.
    const until = Date.now() + 400;
    while (Date.now() < until);
    await waitFor(() => expect(seen).toContain("Depot layout failed: layout broke"));
  });

  it("says so when the depot layout module does not load", async () => {
    const seen: string[] = [];
    function Errors() {
      for (const e of useConsoleEntries()) if (e.kind === "error") seen.push(e.text);
      return null;
    }
    render(
      <MessageConsoleProvider on kinds={undefined} agents={false}>
        <Errors />
        <Harness engine={fakeEngine()} map={fakeMap().map} docs={[]} start={[depot()]} failLoad />
      </MessageConsoleProvider>,
    );
    await waitFor(() => expect(seen.some((t) => t.startsWith("Depot tools unavailable:"))).toBe(true));
    fireEvent.click(screen.getByRole("button", { name: /North/ }));
    expect(screen.getByRole("button", { name: /Lay out again/ })).toHaveProperty("disabled", true);
    expect(screen.getByRole("button", { name: "Size the depot" })).toHaveProperty("disabled", true);
  });

  it("names the check when the depot check fails", async () => {
    const seen: string[] = [];
    function Errors() {
      for (const e of useConsoleEntries()) if (e.kind === "error") seen.push(e.text);
      return null;
    }
    const engine = fakeEngine();
    vi.mocked(engine.analyse).mockImplementation(() => {
      throw new Error("check broke");
    });
    render(
      <MessageConsoleProvider on kinds={undefined} agents={false}>
        <Errors />
        <Harness engine={engine} map={fakeMap().map} docs={[]} start={[depot()]} />
      </MessageConsoleProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: /North/ }));
    await waitFor(() => expect(seen).toContain("Depot check failed: check broke"));
  });

  it("sends the depots, the drawing and the swept path to the map layers, and removes them on leaving", async () => {
    vi.mocked(setDepotData).mockClear();
    vi.mocked(depotsGeoJson).mockClear();
    const m = fakeMap();
    const engine = fakeEngine();
    const { unmount } = render(<Harness engine={engine} map={m.map} docs={[]} start={[depot()]} />);
    expect(ensureDepotLayers).toHaveBeenCalledWith(m.map);
    expect(
      vi
        .mocked(setDepotData)
        .mock.calls.map((c) => c[1])
        .sort(),
    ).toEqual(["depots", "draft", "swept"]);
    expect(depotsGeoJson).toHaveBeenLastCalledWith(
      [expect.objectContaining({ id: "dp1" })],
      null,
      null,
      null,
    );
    fireEvent.click(screen.getByRole("button", { name: /North/ }));
    m.state.hits = [{ properties: { depot: "dp1", lane: "ln1" } }];
    m.click(7.4106, 43.7305);
    await waitFor(() =>
      expect(depotsGeoJson).toHaveBeenLastCalledWith(expect.any(Array), "dp1", expect.anything(), "ln1"),
    );
    expect(setDepotData).toHaveBeenCalledWith(m.map, "depots", { what: "depots" });
    unmount();
    expect(removeDepotLayers).toHaveBeenCalledWith(m.map);
  });
});

describe("Depot editor, what later moves must keep", () => {
  const AISLE = { id: "a1", zone: "z1", coords: [RING[0]!, RING[1]!], width_m: 6 };
  const withAisle = () => depot({ layout: { lanes: [lane()], aisles: [AISLE] } });

  it("keeps the depot's aisles when a lane is edited in the lane box or moved or copied on the map", () => {
    const m = fakeMap();
    const docs: DepotsDoc[] = [];
    render(<Harness engine={fakeEngine()} map={m.map} docs={docs} start={[withAisle()]} />);
    fireEvent.click(screen.getByRole("button", { name: /North/ }));
    m.state.hits = [{ properties: { depot: "dp1", lane: "ln1" } }];
    m.click(7.4106, 43.7305);
    fireEvent.click(screen.getByRole("button", { name: "One slot fewer" }));
    expect(last(docs).layout!.aisles).toEqual([AISLE]);
    fireEvent.click(screen.getByRole("button", { name: "Chargers" }));
    expect(last(docs).layout!.aisles).toEqual([AISLE]);
    m.state.hits = [];
    fireEvent.click(screen.getByRole("button", { name: "Move" }));
    m.click(7.4108, 43.7302);
    expect(last(docs).layout!.lanes[0]!.entry).toEqual([7.4108, 43.7302]);
    expect(last(docs).layout!.aisles).toEqual([AISLE]);
    fireEvent.click(screen.getByRole("button", { name: "Copy" }));
    m.click(7.4103, 43.7307);
    expect(last(docs).layout!.lanes).toHaveLength(2);
    expect(last(docs).layout!.aisles).toEqual([AISLE]);
    fireEvent.click(screen.getByRole("button", { name: "Remove lane" }));
    expect(last(docs).layout!.lanes).toHaveLength(1);
    expect(last(docs).layout!.aisles).toEqual([AISLE]);
  });

  it("gives chargers to the slots a check names, keeping the aisles", async () => {
    const engine = fakeEngine(
      report({
        issues: [
          {
            severity: "warning",
            subject: "street:0",
            message: "Line 1: 2 battery vehicles park without a charger.",
            msg: { key: "depot.no_charger" },
          },
        ],
        capacity: {
          ...report().capacity,
          assignments: [
            { line: "street:0", vehicle: 0, lane: "ln1", slot: "ln1-s1", charger: false },
            { line: "street:0", vehicle: 1, lane: "ln1", slot: "ln1-s3", charger: false },
            { line: "street:1", vehicle: 0, lane: "ln1", slot: "ln1-s2", charger: false },
          ],
        },
      }),
    );
    const docs: DepotsDoc[] = [];
    let groups: CheckGroup[] = [];
    function Probe() {
      groups = useCheckGroups();
      return null;
    }
    render(
      <ChecksProvider>
        <Probe />
        <Harness engine={engine} map={fakeMap().map} docs={docs} start={[withAisle()]} />
      </ChecksProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: /North/ }));
    const item = () => groups.find((g) => g.source === "depots")?.items[0];
    await waitFor(() => expect(item()?.fixes?.map((f) => f.label)).toEqual(["Add 2 chargers"]));
    act(() => item()!.fixes![0]!.run());
    expect(last(docs).layout!.lanes[0]!.slots.map((s) => s.charger)).toEqual([true, false, true]);
    expect(last(docs).layout!.aisles).toEqual([AISLE]);
  });

  /** Each long action shows its error and leaves the buttons usable again. */
  async function failing(
    start: SavedDepot,
    act_: (engine: DepotEngine) => Promise<void>,
    engine: DepotEngine,
  ) {
    const seen: string[] = [];
    function Errors() {
      for (const e of useConsoleEntries())
        if (e.kind === "error" && !seen.includes(e.text)) seen.push(e.text);
      return null;
    }
    render(
      <MessageConsoleProvider on kinds={undefined} agents={false}>
        <Errors />
        <ChecksProvider>
          <Harness engine={engine} map={fakeMap().map} docs={[]} start={[start]} />
        </ChecksProvider>
      </MessageConsoleProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: /North/ }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Size the depot" })).toHaveProperty("disabled", false),
    );
    await act_(engine);
    return seen;
  }

  it("shows a failed sizing and lets the planner try again", async () => {
    const engine = fakeEngine();
    vi.mocked(engine.size).mockImplementation(() => {
      throw new Error("size broke");
    });
    const seen = await failing(
      withAisle(),
      async () => {
        fireEvent.click(screen.getByRole("button", { name: "Size the depot" }));
      },
      engine,
    );
    await waitFor(() => expect(seen).toContain("Depot sizing failed: size broke"));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Size the depot" })).toHaveProperty("disabled", false),
    );
    expect(screen.getByRole("button", { name: /Lay out again/ })).toHaveProperty("disabled", false);
  });

  it("says it is sizing, and says a failed sizing again after one that worked", async () => {
    const engine = fakeEngine();
    const works = vi.mocked(engine.size).getMockImplementation()!;
    vi.mocked(engine.size).mockImplementationOnce(() => {
      throw new Error("size broke");
    });
    let now: readonly { kind: string; text: string }[] = [];
    const seen: string[] = [];
    function Lines() {
      now = useConsoleEntries();
      for (const e of now) if (!seen.includes(e.text)) seen.push(e.text);
      return null;
    }
    render(
      <MessageConsoleProvider on kinds={undefined} agents={false}>
        <Lines />
        <ChecksProvider>
          <Harness engine={engine} map={fakeMap().map} docs={[]} start={[withAisle()]} />
        </ChecksProvider>
      </MessageConsoleProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: /North/ }));
    const size = screen.getByRole("button", { name: "Size the depot" });
    await waitFor(() => expect(size).toHaveProperty("disabled", false));
    fireEvent.click(size);
    await waitFor(() => expect(seen).toContain("Sizing the depot…"));
    expect(seen).not.toContain("Laying out…");
    await waitFor(() => expect(now.map((e) => e.text)).toContain("Depot sizing failed: size broke"));
    await waitFor(() => expect(size).toHaveProperty("disabled", false));
    // A sizing that works clears the error, so the same failure after it is said again.
    vi.mocked(engine.size).mockImplementation(works);
    fireEvent.click(size);
    await waitFor(() => expect(size).toHaveProperty("disabled", true));
    await waitFor(() => expect(size).toHaveProperty("disabled", false));
    vi.mocked(engine.size).mockImplementationOnce(() => {
      throw new Error("size broke");
    });
    fireEvent.click(size);
    const failed = () => now.filter((e) => e.text === "Depot sizing failed: size broke").length;
    await waitFor(() => expect(failed()).toBe(2));
  });

  it("shows a failed shrink and lets the planner try again", async () => {
    const engine = fakeEngine();
    vi.mocked(engine.size).mockImplementation(() => ({
      vehicle: "mode:bus:12",
      area_m2: 2400,
      fleet: 20,
      footprints: [
        { angle_deg: 90, area_m2: 2400, width_m: 60, depth_m: 40, bands: 2, lanes_per_band: 10, aisle_m: 12 },
      ],
      holds: [{ angle_deg: 90, vehicles: 30 }],
    }));
    vi.mocked(engine.generate).mockImplementation(() => {
      throw new Error("shrink broke");
    });
    const seen = await failing(
      withAisle(),
      async () => {
        fireEvent.click(screen.getByRole("button", { name: "Size the depot" }));
        const shrink = await screen.findByRole("button", { name: "Shrink to 90° area" });
        await waitFor(() => expect(shrink).toHaveProperty("disabled", false));
        fireEvent.click(shrink);
      },
      engine,
    );
    await waitFor(() => expect(seen).toContain("Depot shrinking failed: shrink broke"));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Shrink to 90° area" })).toHaveProperty("disabled", false),
    );
    expect(screen.getByRole("button", { name: "Size the depot" })).toHaveProperty("disabled", false);
  });

  it("shows a failed layout after Use straight lanes and lets the planner try again", async () => {
    const engine = fakeEngine(
      report({
        issues: [
          {
            severity: "warning",
            subject: "z1",
            message: "The bus cannot turn into the bays.",
            msg: { key: "depot.cannot_turn" },
          },
        ],
      }),
    );
    vi.mocked(engine.generate).mockImplementation(() => {
      throw new Error("straight broke");
    });
    let groups: CheckGroup[] = [];
    function Probe() {
      groups = useCheckGroups();
      return null;
    }
    const seen: string[] = [];
    function Errors() {
      for (const e of useConsoleEntries())
        if (e.kind === "error" && !seen.includes(e.text)) seen.push(e.text);
      return null;
    }
    const docs: DepotsDoc[] = [];
    render(
      <MessageConsoleProvider on kinds={undefined} agents={false}>
        <Errors />
        <ChecksProvider>
          <Probe />
          <Harness engine={engine} map={fakeMap().map} docs={docs} start={[withAisle()]} />
        </ChecksProvider>
      </MessageConsoleProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: /North/ }));
    const item = () => groups.find((g) => g.source === "depots")?.items[0];
    await waitFor(() => expect(item()?.fixes?.map((f) => f.label)).toEqual(["Use straight lanes"]));
    act(() => item()!.fixes![0]!.run());
    // The zone is set to straight lanes at once; the layout that follows fails.
    expect(last(docs).zones[0]!.angle_deg).toBe(90);
    await waitFor(() => expect(seen).toContain("Depot layout failed: straight broke"));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /Lay out again/ })).toHaveProperty("disabled", false),
    );
    expect(screen.getByRole("button", { name: "Size the depot" })).toHaveProperty("disabled", false);
  });

  it("cancels an outline being drawn, saves the name on Enter and opens a section's help", () => {
    const m = fakeMap();
    const docs: DepotsDoc[] = [];
    render(<Harness engine={fakeEngine()} map={m.map} docs={docs} start={[depot()]} />);
    fireEvent.click(screen.getByRole("button", { name: /North/ }));
    const name = screen.getByRole("textbox", { name: "Name" });
    fireEvent.change(name, { target: { value: "North yard" } });
    fireEvent.keyDown(name, { key: "Enter" });
    expect(last(docs).name).toBe("North yard");

    const help = screen.getByRole("button", { name: "About: Gates" });
    const note = document.getElementById(help.getAttribute("aria-controls")!)!;
    expect(note.hidden).toBe(true);
    fireEvent.click(help);
    expect(help.getAttribute("aria-expanded")).toBe("true");
    expect(note.hidden).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "Draw a zone" }));
    m.click(7.4101, 43.7301);
    fireEvent.click(screen.getAllByRole("button", { name: "Cancel" })[0]!);
    expect(screen.getByRole("button", { name: "Draw a zone" })).toBeTruthy();
    expect(last(docs).zones).toHaveLength(1);
  });
});
