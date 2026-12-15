import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Map as MapLibreMap } from "maplibre-gl";
import { describe, expect, it, vi } from "vitest";
import type { RailEditorEngine } from "../src/features/railways/editorEngine";
import { TakeoverPanel } from "../src/features/railways/TakeoverPanel";
import { lineKey } from "../src/features/railways/takeover";
import type { Network, TakeoverFilter, TakeoverLine, TakeoverPlan } from "../src/features/railways/types";

function line(way: number, over: Partial<TakeoverLine> = {}): TakeoverLine {
  return {
    ways: [way],
    nodes: [],
    kind: "rail",
    status: "active",
    service: "",
    usage: "",
    name: `Line ${way}`,
    mode: "regional_rail",
    tracks: 1,
    level: "street",
    start: [0, 0],
    end: [1000, 0],
    corners: [],
    length_m: 1000,
    max_offset_m: 1.5,
    gauge_mm: null,
    electrified: "",
    maxspeed_kmh: null,
    guessed: ["gauge", "power", "speed"],
    osm: [],
    osm_lonlat: [
      [7, 50.9],
      [7.01, 50.9],
    ],
    ...over,
  };
}

function fakeMap() {
  const sources = new Map<string, { setData: (d: unknown) => void; data?: unknown }>();
  const layers = new Set<string>();
  const handlers: ((e: unknown) => void)[] = [];
  const map = {
    getSource: (id: string) => sources.get(id),
    addSource: (id: string, s: { data: unknown }) => {
      const src = { data: s.data, setData: (d: unknown) => (src.data = d) };
      sources.set(id, src);
    },
    removeSource: (id: string) => sources.delete(id),
    getLayer: (id: string) => (layers.has(id) ? { id } : undefined),
    addLayer: (l: { id: string }) => layers.add(l.id),
    removeLayer: (id: string) => layers.delete(id),
    on: (_: string, __: string, f: (e: unknown) => void) => handlers.push(f),
    off: () => {},
  };
  return { map: map as unknown as MapLibreMap, sources, layers, handlers };
}

const doc: Network = { origin: [7, 50.9], mode: "regional_rail", stations: [], tracks: [], switches: [] };

const plan: TakeoverPlan = {
  tracks: [],
  stations: [],
  switches: [],
  slips: [],
  stations_left_out: ["Mill Lane"],
};

describe("OSM rail panel", () => {
  it("reads the area's railways once, filters, draws, leaves out a clicked line and takes the rest over", async () => {
    const asked: TakeoverFilter[] = [];
    const engine = {
      addRailTile: vi.fn(async () => {}),
      takeoverLines: vi.fn(async (_o: unknown, _a: unknown, f: TakeoverFilter) => {
        asked.push(f);
        const all = [
          line(1, { tracks: 2, electrified: "contact_line", guessed: ["gauge"] }),
          line(2),
          line(3),
        ];
        return all.filter((l) => f.statuses?.includes(l.status) ?? true);
      }),
      takeoverPlan: vi.fn(async (_o: unknown, ls: TakeoverLine[]) => ({ ...plan, of: ls.length })),
    } as unknown as RailEditorEngine;
    const fetchArea = vi.fn(async () => "<osm/>");
    const onTakeOver = vi.fn();
    const { map, sources, handlers } = fakeMap();
    const taken: Network = {
      ...doc,
      tracks: [{ ...({} as Network["tracks"][number]), id: 9, osm_ways: [3] } as Network["tracks"][number]],
    };
    render(
      <TakeoverPanel
        map={map}
        engine={engine}
        doc={taken}
        area={[]}
        areaKey="p1"
        fetchArea={fetchArea}
        onTakeOver={onTakeOver}
      />,
    );
    // Line 3 is taken over already: two lines on offer, 2 km, one double track.
    await screen.findByText("Lines: 2 · 2.0 km · double track: 1");
    expect(fetchArea).toHaveBeenCalledTimes(1);
    expect(engine.addRailTile).toHaveBeenCalledWith("<osm/>");
    expect(screen.getByText(/speed on 50%, gauge on 0% and power on 50% of the length/)).toBeTruthy();
    // The lines are drawn by an effect that may run just after the summary shows.
    await waitFor(() => expect(sources.get("rail-takeover")).toBeTruthy());
    const drawn = sources.get("rail-takeover")!.data as { features: unknown[] };
    expect(drawn.features).toHaveLength(2);
    // A click on line 2 on the map leaves it out.
    handlers[0]!({ features: [{ properties: { key: lineKey(line(2)) } }] });
    await screen.findByText("Lines: 1 · 1.0 km · double track: 1");
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "tram" } });
    // Stations and switches come along: the lines run on through junctions, and the plan is counted.
    expect(asked.every((f) => f.through)).toBe(true);
    await screen.findByText("With them: 0 stations and 0 switches from OSM.");
    expect(screen.getByText("No room between switches for these stations: Mill Lane.")).toBeTruthy();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Take over (1)" })).toHaveProperty("disabled", false),
    );
    fireEvent.click(screen.getByRole("button", { name: "Take over (1)" }));
    expect(onTakeOver).toHaveBeenLastCalledWith(
      [expect.objectContaining({ ways: [1] })],
      "tram",
      expect.objectContaining({ of: 1 }),
    );
    // Without them: tracks only, and lines from junction to junction.
    fireEvent.click(screen.getByRole("checkbox", { name: "Also take over stations and switches" }));
    await waitFor(() => expect(asked.at(-1)?.through).toBe(false));
    await screen.findByText("Lines: 1 · 1.0 km · double track: 1");
    fireEvent.click(screen.getByRole("button", { name: "Take over (1)" }));
    expect(onTakeOver).toHaveBeenLastCalledWith([expect.objectContaining({ ways: [1] })], "tram", null);
    // Unticking a status asks the engine again without it.
    fireEvent.click(screen.getByRole("checkbox", { name: "Disused" }));
    await waitFor(() => expect(asked.at(-1)?.statuses).not.toContain("disused"));
  });

  it("selects and unselects every line at once", async () => {
    cleanup();
    const engine = {
      addRailTile: vi.fn(async () => {}),
      takeoverLines: vi.fn(async () => [line(1), line(2), line(3)]),
      takeoverPlan: vi.fn(async () => plan),
    } as unknown as RailEditorEngine;
    render(
      <TakeoverPanel
        map={null}
        engine={engine}
        doc={doc}
        area={[]}
        areaKey="p-all"
        fetchArea={async () => "<osm/>"}
        onTakeOver={() => {}}
      />,
    );
    await screen.findByText("Lines: 3 · 3.0 km · double track: 0");
    expect(screen.getByRole("heading", { name: "OSM rail" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Select all" })).toHaveProperty("disabled", true);
    fireEvent.click(screen.getByRole("button", { name: "Unselect all" }));
    await screen.findByText("Lines: 0 · 0.0 km · double track: 0");
    expect(
      screen.getAllByRole("checkbox", { name: /^Line \d/ }).every((c) => !(c as HTMLInputElement).checked),
    ).toBe(true);
    expect(screen.getByRole("button", { name: "Unselect all" })).toHaveProperty("disabled", true);
    fireEvent.click(screen.getByRole("button", { name: "Select all" }));
    await screen.findByText("Lines: 3 · 3.0 km · double track: 0");
  });

  it("says when the project has no import, and tells the editor so its hint says it too (O25)", async () => {
    const onNoImport = vi.fn();
    render(
      <TakeoverPanel
        map={null}
        engine={{ addRailTile: vi.fn() } as unknown as RailEditorEngine}
        doc={doc}
        area={[]}
        areaKey="p2"
        fetchArea={async () => null}
        onTakeOver={() => {}}
        onNoImport={onNoImport}
      />,
    );
    await screen.findByText(/no OpenStreetMap import yet/);
    await waitFor(() => expect(onNoImport).toHaveBeenLastCalledWith(true));
  });
});
