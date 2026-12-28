import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import type { Map as MapLibreMap } from "maplibre-gl";
import { afterEach, describe, expect, it, vi } from "vitest";

/** The area window's map: records its handlers so a test can click on it; points are degrees × 1000 px. */
const maps: FakeMap[] = [];
interface FakeMap {
  handlers: Map<string, (ev: unknown) => void>;
  data: Map<string, unknown>;
  fitBounds: ReturnType<typeof vi.fn>;
  easeTo: ReturnType<typeof vi.fn>;
}
vi.mock("maplibre-gl", () => {
  class Map {
    handlers = new globalThis.Map<string, (ev: unknown) => void>();
    data = new globalThis.Map<string, unknown>();
    fitBounds = vi.fn();
    easeTo = vi.fn();
    dragPan = { enable() {}, disable() {} };
    doubleClickZoom = { enable() {}, disable() {} };
    constructor() {
      maps.push(this as unknown as FakeMap);
      setTimeout(() => this.handlers.get("load")?.({}), 0);
    }
    addControl() {}
    addSource(id: string) {
      this.data.set(id, null);
    }
    addLayer() {}
    getSource(id: string) {
      return { setData: (d: unknown) => this.data.set(id, d) };
    }
    on(ev: string, f: (ev: unknown) => void) {
      this.handlers.set(ev, f);
    }
    off(ev: string) {
      this.handlers.delete(ev);
    }
    remove() {}
    getCanvas() {
      return { style: {} };
    }
    getCenter() {
      return { lng: 0, lat: 0 };
    }
    getZoom() {
      return 5;
    }
    project([x, y]: [number, number]) {
      return { x: x * 1000, y: y * 1000 };
    }
    queryRenderedFeatures() {
      return [];
    }
  }
  class Control {}
  return { Map, AttributionControl: Control, NavigationControl: Control, setWorkerUrl: () => {} };
});

import { AreaSection } from "../src/features/area/AreaSection";
import { AreaWindow } from "../src/features/area/AreaWindow";
import {
  AREA_RECHECK_MS,
  type AreaEstimate,
  type AreaPolygon,
  type AreaView,
  outsideKm2,
  type ProjectAreaApi,
  ringAreaKm2,
} from "../src/features/area/api";
import { AREA_LINE, AREA_SOURCE, notifyAreaChanged } from "../src/features/area/areaLayer";
import { drawnBox } from "../src/features/area/drawnBox";
import { useAreaZoom } from "../src/features/area/useAreaZoom";
import { JobsProvider, useRunningJobs } from "../src/shell/jobs";
import { consoleText, withConsole } from "./console";
import { NewProjectDialog } from "../src/projects/ProjectDialogs";
import type { ProjectsApi } from "../src/projects/api";

afterEach(() => {
  cleanup();
  maps.length = 0;
});

const square = (x: number, y: number, d: number): [number, number][] => [
  [x, y],
  [x + d, y],
  [x + d, y + d],
  [x, y + d],
  [x, y],
];
const damascus: AreaPolygon = { id: "a1", name: "Damascus", detail: "full", ring: square(36.2, 33.45, 0.15) };
const estimateOf = (polygons: AreaPolygon[], added?: number): AreaEstimate => ({
  areaKm2: Math.round(polygons.reduce((s, p) => s + ringAreaKm2(p.ring), 0)),
  tiles: { full: polygons.length * 100, main: 0 },
  bytes: polygons.length * 60 * 1024 * 1024,
  polygons: polygons.map((p) => ({ id: p.id, areaKm2: ringAreaKm2(p.ring), bytes: 60 * 1024 * 1024 })),
  limitBytes: 1000 * 1024 * 1024,
  overLimit: false,
  ...(added === undefined ? {} : { added: { tiles: 10, bytes: added * 1024 * 1024 } }),
});
const view = (polygons: AreaPolygon[], over: Partial<AreaView> = {}): AreaView => ({
  polygons,
  estimate: estimateOf(polygons),
  bbox: polygons.length ? [36.2, 33.45, 36.35, 33.6] : null,
  dataDate: polygons.length ? "2026-11-18T10:00:00Z" : null,
  ...over,
});

/** Purpose: click the area window's map at `[lon, lat]`. */
async function clickMap(lon: number, lat: number) {
  const map = maps[0]!;
  await act(async () =>
    map.handlers.get("click")!({ lngLat: { lng: lon, lat }, point: { x: lon * 1000, y: lat * 1000 } }),
  );
}

describe("area window", () => {
  it("draws polygons on the map, totals them and saves them with their detail", async () => {
    const estimate = vi.fn(async (ps: AreaPolygon[]) => estimateOf(ps));
    const onSave = vi.fn();
    render(<AreaWindow initial={[]} estimate={estimate} onSave={onSave} onClose={() => {}} />);
    await waitFor(() => expect(maps[0]?.handlers.has("click")).toBe(true));
    expect(screen.getByText(/No polygons yet/)).toBeTruthy();
    expect(screen.getByRole("button", { name: /Draw polygon/ }).getAttribute("aria-pressed")).toBe("true");
    expect((screen.getByRole("button", { name: "Save area" }) as HTMLButtonElement).disabled).toBe(true);

    // Three corners, then Backspace takes the last back, then Enter closes the polygon.
    await clickMap(36.2, 33.45);
    await clickMap(36.35, 33.45);
    await clickMap(36.9, 34.9);
    fireEvent.keyDown(document.body, { key: "Backspace" });
    await clickMap(36.35, 33.6);
    fireEvent.keyDown(document.body, { key: "Enter" });

    const list = await screen.findByRole("button", { name: /Area 1/ });
    expect(within(list).getByText(/Full · /)).toBeTruthy();
    await waitFor(() => expect(estimate).toHaveBeenCalled());
    expect(estimate.mock.calls.at(-1)![0][0]!.ring).toEqual([
      [36.2, 33.45],
      [36.35, 33.45],
      [36.35, 33.6],
      [36.2, 33.45],
    ]);
    expect(await screen.findByText("60 MB", { selector: "div" })).toBeTruthy();
    expect(screen.getByText("100 map tiles")).toBeTruthy();
    expect(screen.getByText("Limit 1,000 MB")).toBeTruthy();

    // Name it and set it to main roads and railways only.
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "M5 corridor" } });
    fireEvent.click(screen.getByRole("radio", { name: "Main roads and railways only" }));
    expect(screen.getByText(/Motorway, trunk and primary roads/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Save area" }));
    await waitFor(() => expect(onSave).toHaveBeenCalled());
    expect(onSave.mock.calls[0]![0]).toEqual([
      expect.objectContaining({ id: "a1", name: "M5 corridor", detail: "main" }),
    ]);
  });

  it("lets a finger drag a corner, remove a tapped corner, and take back the last corner while drawing", async () => {
    const estimate = vi.fn(async (ps: AreaPolygon[]) => estimateOf(ps));
    render(<AreaWindow initial={[damascus]} estimate={estimate} onSave={() => {}} onClose={() => {}} />);
    await waitFor(() => expect(maps[0]?.handlers.has("touchstart")).toBe(true));
    const map = maps[0]! as FakeMap & {
      queryRenderedFeatures: (box: unknown, o?: { layers?: string[] }) => unknown[];
    };
    fireEvent.click(screen.getByRole("button", { name: /Damascus/ }));
    // The handle layer holds corner 1, and corner 2 a little further away: the nearer one is taken.
    const boxes: unknown[] = [];
    const corner = (i: number, at: [number, number]) => ({
      properties: { kind: "corner", i },
      geometry: { type: "Point", coordinates: at },
    });
    map.queryRenderedFeatures = (box, o) => {
      if (o?.layers?.[0] !== "aw-handle-points") return [];
      boxes.push(box);
      return [corner(2, [36.35, 33.6]), corner(1, [36.35, 33.45])];
    };
    const finger = (lon: number, lat: number, fingers = 1) => ({
      point: { x: lon * 1000, y: lat * 1000 },
      lngLat: { lng: lon, lat },
      originalEvent: { touches: Array.from({ length: fingers }, () => ({})) },
      preventDefault: vi.fn(),
    });
    const down = finger(36.351, 33.451);
    await act(async () => map.handlers.get("touchstart")!(down));
    expect(down.preventDefault).toHaveBeenCalled();
    // A finger reaches 22 px either side.
    expect(boxes.at(-1)).toEqual([
      [36351 - 22, 33451 - 22],
      [36351 + 22, 33451 + 22],
    ]);
    await act(async () => map.handlers.get("touchmove")!(finger(36.4, 33.4)));
    await act(async () => map.handlers.get("touchend")!(finger(36.4, 33.4, 0)));
    // The tap's click keeps the polygon selected.
    await act(async () =>
      map.handlers.get("click")!({ ...finger(36.4, 33.4, 0), point: { x: 36400, y: 33400 } }),
    );
    await waitFor(() => expect(estimate.mock.calls.at(-1)![0][0]!.ring[1]).toEqual([36.4, 33.4]));

    // The corner tapped last can be removed: three corners are left.
    fireEvent.click(screen.getByRole("button", { name: "Remove corner" }));
    await waitFor(() =>
      expect(estimate.mock.calls.at(-1)![0][0]!.ring).toEqual([
        [36.2, 33.45],
        [36.35, 33.6],
        [36.2, 33.6],
        [36.2, 33.45],
      ]),
    );
    // A triangle keeps its corners.
    map.queryRenderedFeatures = (_box, o) =>
      o?.layers?.[0] === "aw-handle-points" ? [corner(0, [36.2, 33.45])] : [];
    await act(async () => map.handlers.get("touchstart")!(finger(36.2, 33.45)));
    await act(async () => map.handlers.get("touchend")!(finger(36.2, 33.45, 0)));
    expect((screen.getByRole("button", { name: "Remove corner" }) as HTMLButtonElement).disabled).toBe(true);

    // Drawing: Remove last corner takes the last one back, and a tap near the first corner closes the polygon.
    map.queryRenderedFeatures = () => [];
    fireEvent.click(screen.getByRole("button", { name: /Draw polygon/ }));
    await clickMap(37, 34);
    await clickMap(37.1, 34);
    await clickMap(37.5, 35);
    fireEvent.click(screen.getByRole("button", { name: "Remove last corner" }));
    await clickMap(37.1, 34.1);
    await act(async () =>
      map.handlers.get("click")!({ ...finger(37.01, 34.01, 0), point: { x: 37010, y: 34010 } }),
    );
    await waitFor(() =>
      expect(estimate.mock.calls.at(-1)![0][1]!.ring).toEqual([
        [37, 34],
        [37.1, 34],
        [37.1, 34.1],
        [37, 34],
      ]),
    );
  });

  it("adds a corner on the edge where a finger presses a midpoint, not where the finger is", async () => {
    const estimate = vi.fn(async (ps: AreaPolygon[]) => estimateOf(ps));
    render(<AreaWindow initial={[damascus]} estimate={estimate} onSave={() => {}} onClose={() => {}} />);
    await waitFor(() => expect(maps[0]?.handlers.has("touchstart")).toBe(true));
    const map = maps[0]! as FakeMap & {
      queryRenderedFeatures: (box: unknown, o?: { layers?: string[] }) => unknown[];
    };
    fireEvent.click(screen.getByRole("button", { name: /Damascus/ }));
    map.queryRenderedFeatures = (_box, o) =>
      o?.layers?.[0] === "aw-handle-points"
        ? [{ properties: { kind: "mid", i: 0 }, geometry: { type: "Point", coordinates: [36.275, 33.45] } }]
        : [];
    const at = {
      point: { x: 36285, y: 33460 },
      lngLat: { lng: 36.285, lat: 33.46 },
      preventDefault: vi.fn(),
    };
    await act(async () => map.handlers.get("touchstart")!({ ...at, originalEvent: { touches: [{}] } }));
    await act(async () => map.handlers.get("touchend")!({ ...at, originalEvent: { touches: [] } }));
    await waitFor(() => expect(estimate.mock.calls.at(-1)![0][0]!.ring[1]).toEqual([36.275, 33.45]));
  });

  it("totals the area at once when a polygon is closed, and marks the download as pending until it is known (#320)", async () => {
    // A server that takes its time: the answer comes only when the test lets it.
    let answer: (() => void) | null = null;
    const estimate = vi.fn(
      (ps: AreaPolygon[]) => new Promise<AreaEstimate>((done) => (answer = () => done(estimateOf(ps)))),
    );
    render(<AreaWindow initial={[]} estimate={estimate} onSave={() => {}} onClose={() => {}} />);
    await waitFor(() => expect(maps[0]?.handlers.has("click")).toBe(true));
    const stat = (label: string) => screen.getByText(label, { selector: "div" }).parentElement!;
    expect(stat("Area").textContent).toContain("0 km²");
    for (const [x, y] of square(36.2, 33.45, 0.15).slice(0, 4)) await clickMap(x!, y!);
    fireEvent.keyDown(document.body, { key: "Enter" });
    await screen.findByRole("button", { name: /Area 1/ });
    // The area does not wait for the server (ground under several polygons counted once, as the server does).
    const km2 = Math.round(ringAreaKm2(square(36.2, 33.45, 0.15)));
    expect(stat("Area").textContent).toContain(`${km2} km²`);
    expect(stat("Estimated download").getAttribute("aria-busy")).toBe("true");
    await waitFor(() => expect(estimate).toHaveBeenCalled());
    await act(async () => answer!());
    await waitFor(() => expect(stat("Estimated download").getAttribute("aria-busy")).toBeNull());
    expect(stat("Estimated download").textContent).toContain("60 MB");
  });

  it("closes a polygon by clicking its first corner, and a searched place lists its OSM regions", async () => {
    const search = vi.fn(async () => [
      {
        name: "Homs",
        context: "Syria",
        kind: "city",
        lonLat: [36.72, 34.73] as [number, number],
        bbox: null,
      },
    ]);
    const osmAreas = vi.fn(async () => [
      { id: "r9", name: "Homs Governorate", kind: "state", adminLevel: 4, ring: [], areaKm2: 42000 },
    ]);
    render(
      <AreaWindow
        initial={[]}
        estimate={async (ps) => estimateOf(ps)}
        onSave={() => {}}
        onClose={() => {}}
        search={search}
        osmAreas={osmAreas}
      />,
    );
    await waitFor(() => expect(maps[0]?.handlers.has("click")).toBe(true));
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "Homs" } });
    fireEvent.click(await screen.findByRole("button", { name: /Homs/ }));
    expect(maps[0]!.easeTo).toHaveBeenCalledWith({ center: [36.72, 34.73], zoom: 11 });
    // The place's regions are listed to add, as the OSM region tool lists them.
    expect(osmAreas).toHaveBeenCalledWith([36.72, 34.73]);
    expect(await screen.findByRole("button", { name: /Homs Governorate/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /OSM region/ }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.queryByRole("button", { name: /Area 1/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Draw polygon/ }));
    // Once the results close, clicks beside the tools, where the results were, reach the map (local test L2):
    // the column over the map lets them through and only the search and the tools take them.
    expect(screen.queryByRole("button", { name: /Homs/ })).toBeNull();
    const overlay = screen.getByTestId("area-overlay");
    expect(overlay.className).toContain("pointer-events-none");
    for (const child of overlay.children) expect(child.className).toContain("pointer-events-auto");

    await clickMap(36.7, 34.7);
    await clickMap(36.75, 34.7);
    await clickMap(36.75, 34.75);
    await clickMap(36.7001, 34.7001);
    expect(await screen.findByRole("button", { name: /Area 1/ })).toBeTruthy();
  });

  it("asks before downloading what an edited area adds, and saves at once when it adds nothing", async () => {
    const estimate = vi.fn(async (ps: AreaPolygon[], prev?: AreaPolygon[]) => ({
      ...estimateOf(ps, prev && ps.length > prev.length ? 31 : 0),
      // The new polygon makes the import switch from Overpass to Geofabrik.
      osm: {
        method: ps.length > 1 ? ("geofabrik" as const) : ("overpass" as const),
        previousMethod: "overpass" as const,
        overpassMaxKm2: 400,
      },
    }));
    const onSave = vi.fn();
    render(
      <AreaWindow
        initial={[damascus]}
        saved={[damascus]}
        projectName="Syria intercity"
        estimate={estimate}
        onSave={onSave}
        onClose={() => {}}
        initialDownload
      />,
    );
    expect(screen.getByText("Editing the area of Syria intercity")).toBeTruthy();
    await waitFor(() => expect(maps[0]?.fitBounds).toHaveBeenCalled());
    fireEvent.keyDown(document.body, { key: "d" });
    await clickMap(35.85, 34.85);
    await clickMap(35.95, 34.85);
    await clickMap(35.95, 34.95);
    fireEvent.keyDown(document.body, { key: "Enter" });
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Tartus" } });
    await waitFor(() => expect(estimate.mock.calls.at(-1)![1]).toEqual([damascus]));
    await waitFor(() => expect(estimate.mock.calls.at(-1)![0]).toHaveLength(2));
    fireEvent.click(screen.getByRole("button", { name: "Save area" }));
    const ask = await screen.findByRole("alertdialog", { name: "Download map data for the new parts?" });
    expect(within(ask).getByText(/New or changed: Tartus \(Full, /)).toBeTruthy();
    expect(within(ask).getByText(/They need about 31 MB/)).toBeTruthy();
    expect(
      within(ask).getByText(/larger than 400 km², so the map data comes from Geofabrik instead of Overpass/),
    ).toBeTruthy();
    expect(onSave).not.toHaveBeenCalled();
    fireEvent.click(within(ask).getByRole("button", { name: "Back to the map" }));
    fireEvent.click(screen.getByRole("button", { name: "Save area" }));
    fireEvent.click(await screen.findByRole("button", { name: "Save and download 31 MB" }));
    await waitFor(() => expect(onSave).toHaveBeenCalled());
    expect(onSave.mock.calls[0]![0].map((p: AreaPolygon) => p.name)).toEqual(["Damascus", "Tartus"]);

    // Deleting a polygon adds nothing to download: no question.
    cleanup();
    maps.length = 0;
    const other = { ...damascus, id: "a2", name: "Homs" };
    const saved = vi.fn();
    render(
      <AreaWindow
        initial={[damascus, other]}
        saved={[damascus, other]}
        estimate={estimate}
        onSave={saved}
        onClose={() => {}}
        initialDownload
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Homs/ }));
    fireEvent.click(screen.getByRole("button", { name: "Delete polygon" }));
    await waitFor(() => expect(estimate.mock.calls.at(-1)![0]).toHaveLength(1));
    fireEvent.click(screen.getByRole("button", { name: "Save area" }));
    await waitFor(() => expect(saved).toHaveBeenCalledWith([damascus], true));
  });

  it("refuses to save an area over the limit and says why", async () => {
    render(
      <AreaWindow
        initial={[damascus]}
        estimate={async (ps) => ({ ...estimateOf(ps), bytes: 2000 * 1024 * 1024, overLimit: true })}
        onSave={() => {}}
        onClose={() => {}}
      />,
    );
    expect(await screen.findByText(/more map data than the 1,000 MB a project may hold/)).toBeTruthy();
    expect((screen.getByRole("button", { name: "Save area" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("adds an OpenStreetMap region as a polygon, with no Pan or Edit points tools", async () => {
    const ring: [number, number][] = [
      [36.2, 33.45],
      [36.35, 33.45],
      [36.35, 33.6],
      [36.2, 33.6],
    ];
    const osmAreas = vi.fn(async () => [
      { id: "r1", name: "Old City", kind: "suburb", adminLevel: null, ring, areaKm2: 3.4 },
    ]);
    const onSave = vi.fn();
    render(
      <AreaWindow
        initial={[]}
        estimate={async (ps) => estimateOf(ps)}
        onSave={onSave}
        onClose={() => {}}
        osmAreas={osmAreas}
      />,
    );
    await waitFor(() => expect(maps[0]?.handlers.has("click")).toBe(true));
    expect(screen.queryByRole("button", { name: /Pan/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Edit points/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /OSM region/ }));
    await clickMap(36.3, 33.5);
    expect(osmAreas).toHaveBeenCalledWith([36.3, 33.5]);
    fireEvent.click(await screen.findByRole("button", { name: /Old City/ }));
    // The region is closed into a polygon of the area, and the tool goes back to selecting.
    expect(screen.getByRole("button", { name: /OSM region/ }).getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(screen.getByRole("button", { name: "Save area" }));
    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith(
        [{ id: expect.any(String), name: "Old City", detail: "full", ring: [...ring, ring[0]] }],
        false,
      ),
    );
  });

  it("keeps a polygon being drawn when a place is searched: the map only moves", async () => {
    const search = vi.fn(async () => [
      {
        name: "Homs",
        context: "Syria",
        kind: "city",
        lonLat: [36.72, 34.73] as [number, number],
        bbox: null,
      },
    ]);
    const osmAreas = vi.fn(async () => []);
    render(
      <AreaWindow
        initial={[]}
        estimate={async (ps) => estimateOf(ps)}
        onSave={() => {}}
        onClose={() => {}}
        search={search}
        osmAreas={osmAreas}
      />,
    );
    await waitFor(() => expect(maps[0]?.handlers.has("click")).toBe(true));
    await clickMap(36.7, 34.7);
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "Homs" } });
    fireEvent.click(await screen.findByRole("button", { name: /Homs/ }));
    expect(maps[0]!.easeTo).toHaveBeenCalled();
    expect(osmAreas).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: /Draw polygon/ }).getAttribute("aria-pressed")).toBe("true");
  });

  it("saves without downloading when the planner reads map data live, without asking", async () => {
    const estimate = vi.fn(async (ps: AreaPolygon[]) => estimateOf(ps, 31));
    const onSave = vi.fn();
    const other = { ...damascus, id: "a2", name: "Homs" };
    render(
      <AreaWindow
        initial={[damascus, other]}
        saved={[damascus]}
        estimate={estimate}
        onSave={onSave}
        onClose={() => {}}
        initialDownload
      />,
    );
    const box = screen.getByRole("checkbox", { name: /Download map data/ }) as HTMLInputElement;
    expect(box.checked).toBe(true);
    fireEvent.click(box);
    expect(screen.getByText(/read OpenStreetMap live instead/)).toBeTruthy();
    await waitFor(() => expect(estimate).toHaveBeenCalled());
    fireEvent.click(screen.getByRole("button", { name: "Save area" }));
    await waitFor(() => expect(onSave).toHaveBeenCalledWith([damascus, other], false));
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("closes on Escape, but first drops a polygon being drawn", async () => {
    const onClose = vi.fn();
    render(
      <AreaWindow initial={[]} estimate={async (ps) => estimateOf(ps)} onSave={() => {}} onClose={onClose} />,
    );
    await waitFor(() => expect(maps[0]?.handlers.has("click")).toBe(true));
    await clickMap(36.2, 33.45);
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(onClose).toHaveBeenCalled();
  });

  it("closes only the list of places on Escape while it is open", async () => {
    const onClose = vi.fn();
    const search = vi.fn(async () => [
      {
        name: "Homs",
        context: "Syria",
        kind: "city",
        lonLat: [36.72, 34.73] as [number, number],
        bbox: null,
      },
    ]);
    render(
      <AreaWindow
        initial={[damascus]}
        estimate={async (ps) => estimateOf(ps)}
        onSave={() => {}}
        onClose={onClose}
        search={search}
      />,
    );
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "Homs" } });
    expect(await screen.findByRole("button", { name: /Homs/ })).toBeTruthy();
    fireEvent.keyDown(screen.getByRole("searchbox"), { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("button", { name: /Homs/ })).toBeNull());
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(onClose).toHaveBeenCalled();
  });
});

describe("Project preferences, Project area", () => {
  const fakeApi = (initial: AreaView): ProjectAreaApi & Record<string, ReturnType<typeof vi.fn>> => ({
    get: vi.fn(async () => initial),
    set: vi.fn(async (polygons: AreaPolygon[]) => ({
      ...view(polygons),
      imports: [
        { kind: "osm" as const, status: "queued" as const },
        { kind: "dem" as const, status: "current" as const },
        { kind: "population" as const, status: "failed" as const, reason: "The area is too big" },
      ],
    })),
    refresh: vi.fn(async () => ({
      imports: [
        { kind: "osm" as const, status: "queued" as const },
        { kind: "dem" as const, status: "queued" as const },
        { kind: "population" as const, status: "queued" as const },
      ],
    })),
    estimate: vi.fn(async (ps: AreaPolygon[]) => estimateOf(ps, 0)),
  });

  it("shows the polygons, the data date and the size, and refreshes the map data", async () => {
    const api = fakeApi(view([damascus]));
    render(<AreaSection api={api} editable projectName="Syria intercity" />);
    expect(await screen.findByText("Damascus")).toBeTruthy();
    expect(screen.getByRole("img", { name: "Outline of the project area" })).toBeTruthy();
    expect(screen.getByText("1 polygon")).toBeTruthy();
    expect(screen.getByText(/Map data from .*2026/)).toBeTruthy();
    expect(screen.getByText(/about 60 MB of map data/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Refresh map data" }));
    await waitFor(() => expect(api.refresh).toHaveBeenCalled());
    expect(await screen.findByText("OpenStreetMap: import started")).toBeTruthy();
  });

  it("edits the area in the area window and says which imports started", async () => {
    const api = fakeApi(view([damascus]));
    render(withConsole(<AreaSection api={api} editable projectName="Syria intercity" />));
    fireEvent.click(await screen.findByRole("button", { name: /Edit area/ }));
    const win = await screen.findByRole("dialog", { name: "Project area" });
    fireEvent.click(within(win).getByRole("button", { name: /Damascus/ }));
    fireEvent.click(within(win).getByRole("radio", { name: "Main roads and railways only" }));
    await waitFor(() => expect(api.estimate).toHaveBeenCalled());
    fireEvent.click(within(win).getByRole("button", { name: "Save area" }));
    await waitFor(() => expect(api.set).toHaveBeenCalledWith([{ ...damascus, detail: "main" }], true));
    await waitFor(() => expect(consoleText()).toContain("Area saved."));
    expect(screen.queryByRole("dialog", { name: "Project area" })).toBeNull();
    expect(screen.getByText("Elevation: already imported")).toBeTruthy();
    expect(screen.getByText("Population: could not start. The area is too big")).toBeTruthy();
  });

  it("keeps a project without downloaded map data live, until the planner opts in", async () => {
    const api = fakeApi(view([damascus], { dataDate: null }));
    // Saved live, the project still has no map data of its own.
    vi.mocked(api.set).mockImplementation(async (polygons: AreaPolygon[]) => ({
      ...view(polygons, { dataDate: null }),
      imports: [],
    }));
    render(withConsole(<AreaSection api={api} editable projectName="Syria intercity" />));
    fireEvent.click(await screen.findByRole("button", { name: /Edit area/ }));
    let win = await screen.findByRole("dialog", { name: "Project area" });
    const box = within(win).getByRole("checkbox", { name: /Download map data/ }) as HTMLInputElement;
    expect(box.checked).toBe(false);
    fireEvent.click(within(win).getByRole("button", { name: "Save area" }));
    await waitFor(() => expect(api.set).toHaveBeenCalledWith([damascus], false));
    // Opting in from the preferences downloads the map data.
    fireEvent.click(await screen.findByRole("button", { name: /Edit area/ }));
    win = await screen.findByRole("dialog", { name: "Project area" });
    fireEvent.click(within(win).getByRole("checkbox", { name: /Download map data/ }));
    fireEvent.click(within(win).getByRole("button", { name: "Save area" }));
    await waitFor(() => expect(api.set).toHaveBeenLastCalledWith([damascus], true));
  });

  it("keeps the box ticked for a project whose first download has not finished", async () => {
    const api = fakeApi(view([damascus], { dataDate: null, downloads: true }));
    render(withConsole(<AreaSection api={api} editable projectName="Syria intercity" />));
    fireEvent.click(await screen.findByRole("button", { name: /Edit area/ }));
    const win = await screen.findByRole("dialog", { name: "Project area" });
    expect(
      (within(win).getByRole("checkbox", { name: /Download map data/ }) as HTMLInputElement).checked,
    ).toBe(true);
  });

  it("asks to draw an area when there is none, and lets readers only look", async () => {
    render(<AreaSection api={fakeApi(view([]))} editable />);
    expect(await screen.findByText(/No project area yet/)).toBeTruthy();
    expect(screen.getByRole("button", { name: /Draw area/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Refresh map data" })).toBeNull();
    cleanup();
    render(<AreaSection api={fakeApi(view([damascus]))} editable={false} />);
    expect(await screen.findByText("Damascus")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Edit area/ })).toBeNull();
  });

  it("switches between the automatic and the drawn area, and sets the automatic area's distances", async () => {
    const auto = (over: Partial<AreaView> = {}) =>
      view([], { mode: "auto", distances: { stationM: 1000, lineM: 500 }, updating: false, ...over });
    const api = { ...fakeApi(view([damascus], { mode: "drawn" })), setMode: vi.fn() };
    api.setMode
      .mockResolvedValueOnce(auto({ updating: true }))
      .mockResolvedValueOnce(auto({ distances: { stationM: 2000, lineM: 300 }, updating: true }));
    render(withConsole(<AreaSection api={api} editable />));
    const follow = await screen.findByRole("radio", { name: /Follow my drawing/ });
    expect(screen.getByRole("radio", { name: /Drawn area/ }).getAttribute("aria-checked")).toBe("true");
    expect(screen.queryByLabelText("Round stations (m)")).toBeNull();
    fireEvent.click(follow);
    await waitFor(() => expect(api.setMode).toHaveBeenCalledWith("auto", undefined));
    expect(await screen.findByText(/Nothing drawn yet/)).toBeTruthy();
    expect(screen.getByRole("status").textContent).toContain("Updating project area");
    // Distances out of range cannot be applied; in range, they are.
    const station = screen.getByLabelText("Round stations (m)");
    const apply = screen.getByRole("button", { name: "Apply distances" }) as HTMLButtonElement;
    expect(apply.disabled).toBe(true);
    fireEvent.change(station, { target: { value: "50" } });
    expect(apply.disabled).toBe(true);
    fireEvent.change(station, { target: { value: "2000" } });
    fireEvent.change(screen.getByLabelText("Along lines (m)"), { target: { value: "300" } });
    expect(apply.disabled).toBe(false);
    fireEvent.click(apply);
    await waitFor(() => expect(api.setMode).toHaveBeenLastCalledWith("auto", { stationM: 2000, lineM: 300 }));
  });

  it("opens the area window when the planner picks a drawn area that was never drawn", async () => {
    const api = {
      ...fakeApi(view([damascus], { mode: "auto", distances: { stationM: 1000, lineM: 500 }, drawn: false })),
      setMode: vi.fn(),
    };
    render(withConsole(<AreaSection api={api} editable />));
    fireEvent.click(await screen.findByRole("radio", { name: /Drawn area/ }));
    const win = await screen.findByRole("dialog", { name: "Project area" });
    expect(api.setMode).not.toHaveBeenCalled();
    // Closed without saving: the area still follows the drawing.
    fireEvent.click(within(win).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Project area" })).toBeNull());
    expect(screen.getByRole("radio", { name: /Follow my drawing/ }).getAttribute("aria-checked")).toBe(
      "true",
    );
    expect(api.setMode).not.toHaveBeenCalled();
    expect(api.set).not.toHaveBeenCalled();
  });

  it("shows no mode choice to a server without the automatic area", async () => {
    render(<AreaSection api={fakeApi(view([damascus]))} editable />);
    expect(await screen.findByText("Damascus")).toBeTruthy();
    expect(screen.queryByRole("radio", { name: /Follow my drawing/ })).toBeNull();
  });
});

describe("area geometry in the app", () => {
  it("works out how much of a region lies outside the area", () => {
    const area = [{ ring: square(0, 0, 1) }];
    expect(outsideKm2(square(0.2, 0.2, 0.5), area)).toBe(0);
    const half = outsideKm2(square(0.5, 0, 1), area);
    expect(half / ringAreaKm2(square(0.5, 0, 1))).toBeCloseTo(0.5, 1);
  });
});

describe("Opening a project puts the map on its area", () => {
  function fakeMap() {
    const handlers = new Map<string, () => void>();
    return {
      handlers,
      map: {
        once: (ev: string, f: () => void) => handlers.set(ev, f),
        on: (ev: string, f: () => void) => handlers.set(ev, f),
        off: (ev: string) => handlers.delete(ev),
        fitBounds: vi.fn(),
        isStyleLoaded: () => true,
        getStyle: () => ({ layers: [{ id: "sl-lines" }] }),
        sources: new Map<string, { setData: ReturnType<typeof vi.fn> }>(),
        getSource(id: string) {
          return this.sources.get(id);
        },
        addSource(id: string, s: { data: unknown }) {
          this.sources.set(id, { setData: vi.fn() });
          this.added.push(s.data);
        },
        added: [] as unknown[],
        addLayer: vi.fn(),
      },
    };
  }
  const boxView = (bbox: [number, number, number, number] | null): AreaView => ({ ...view([]), bbox });

  it("zooms to the area once it has loaded", async () => {
    const { map } = fakeMap();
    const load = vi.fn(async () => boxView([37.0, 36.1, 37.3, 36.3]));
    renderHook(() => useAreaZoom(map as unknown as MapLibreMap, "p1", load));
    await waitFor(() => expect(map.fitBounds).toHaveBeenCalledTimes(1));
    expect(load).toHaveBeenCalledWith("p1");
    expect(map.fitBounds.mock.calls[0]![0]).toEqual([
      [37.0, 36.1],
      [37.3, 36.3],
    ]);
  });

  it("says in the bar at the bottom while an automatic area is being updated", async () => {
    const { map } = fakeMap();
    const load = vi.fn(async () => ({ ...boxView(null), mode: "auto" as const, updating: true }));
    const { result } = renderHook(
      () => {
        useAreaZoom(map as unknown as MapLibreMap, "p1", load);
        return useRunningJobs();
      },
      { wrapper: JobsProvider },
    );
    await waitFor(() => expect(result.current.map((j) => j.job.label)).toEqual(["Updating project area"]));
  });

  it("reads an automatic area again now and then while it waits, so a lost ping never leaves the bar behind", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const { map } = fakeMap();
      const waiting = { ...boxView(null), mode: "auto" as const, updating: true };
      const load = vi
        .fn()
        .mockResolvedValueOnce(waiting)
        .mockResolvedValueOnce({ ...waiting, updating: false });
      const { result } = renderHook(
        () => {
          useAreaZoom(map as unknown as MapLibreMap, "p1", load);
          return useRunningJobs();
        },
        { wrapper: JobsProvider },
      );
      await waitFor(() => expect(result.current).toHaveLength(1));
      // No ping comes: the area is read again after a while, and the bar clears.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(AREA_RECHECK_MS);
      });
      await waitFor(() => expect(result.current).toHaveLength(0));
      expect(load).toHaveBeenCalledTimes(2);
      // Up to date: no more reads.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(AREA_RECHECK_MS * 3);
      });
      expect(load).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  const poly = (id: string, ring: AreaPolygon["ring"]): AreaPolygon => ({
    id,
    name: id,
    detail: "full",
    ring,
  });

  it("draws the area's edges as the Project area layer and redraws them when the area is saved", async () => {
    const { map } = fakeMap();
    const first = {
      ...view([poly("a1", square(0, 0, 1))]),
      bbox: [0, 0, 1, 1] as [number, number, number, number],
    };
    const second = { ...view([poly("a1", square(0, 0, 1)), poly("a2", square(2, 2, 1))]), bbox: null };
    const load = vi.fn().mockResolvedValueOnce(first).mockResolvedValueOnce(second);
    renderHook(() => useAreaZoom(map as unknown as MapLibreMap, "p1", load));
    await waitFor(() => expect(map.addLayer).toHaveBeenCalledTimes(1));
    expect(map.addLayer.mock.calls[0]![0]).toMatchObject({ id: AREA_LINE, source: AREA_SOURCE });
    // Under the project's own layers.
    expect(map.addLayer.mock.calls[0]![1]).toBe("sl-lines");
    expect((map.added[0] as { features: unknown[] }).features).toHaveLength(1);
    act(() => notifyAreaChanged());
    await waitFor(() => expect(map.sources.get(AREA_SOURCE)!.setData).toHaveBeenCalledTimes(1));
    const data = map.sources.get(AREA_SOURCE)!.setData.mock.calls[0]![0] as { features: unknown[] };
    expect(data.features).toHaveLength(2);
    expect(map.fitBounds).toHaveBeenCalledTimes(1);
  });

  it("leaves the map alone when something moved it first or there is no area", async () => {
    const { map, handlers } = fakeMap();
    let done!: (v: AreaView) => void;
    const load = vi.fn(() => new Promise<AreaView>((r) => (done = r)));
    renderHook(() => useAreaZoom(map as unknown as MapLibreMap, "p1", load));
    handlers.get("movestart")!();
    await act(async () => done(boxView([0, 0, 1, 1])));
    expect(map.fitBounds).not.toHaveBeenCalled();

    const other = fakeMap();
    renderHook(() => useAreaZoom(other.map as unknown as MapLibreMap, "p2", async () => boxView(null)));
    await act(async () => {});
    expect(other.map.fitBounds).not.toHaveBeenCalled();
  });

  it("still fits the project when the map resizes while it loads, and fits again to the new size", async () => {
    const { map, handlers } = fakeMap();
    let done!: (v: AreaView) => void;
    const load = vi.fn(() => new Promise<AreaView>((r) => (done = r)));
    renderHook(() => useAreaZoom(map as unknown as MapLibreMap, "p1", load));
    // The map resizes (the phone layout settling): MapLibre's resize() fires these together.
    const resize = () => {
      handlers.get("movestart")!();
      handlers.get("resize")!();
      handlers.get("moveend")!();
    };
    resize();
    await act(async () => done(boxView([0, 0, 1, 1])));
    expect(map.fitBounds).toHaveBeenCalledTimes(1);
    resize();
    expect(map.fitBounds).toHaveBeenCalledTimes(2);
    // Once the planner moves the map, a resize leaves it where they put it.
    handlers.get("movestart")!();
    handlers.get("moveend")!();
    resize();
    expect(map.fitBounds).toHaveBeenCalledTimes(2);
  });

  it("opens on the drawing when the project has no area or its area cannot be read (Damascus bug 23)", async () => {
    const { map } = fakeMap();
    const drawn = vi.fn(async () => [36.2, 33.4, 36.4, 33.6] as [number, number, number, number]);
    renderHook(() => useAreaZoom(map as unknown as MapLibreMap, "p1", async () => boxView(null), drawn));
    await waitFor(() => expect(map.fitBounds).toHaveBeenCalledTimes(1));
    expect(drawn).toHaveBeenCalledWith("p1");
    expect(map.fitBounds.mock.calls[0]![0]).toEqual([
      [36.2, 33.4],
      [36.4, 33.6],
    ]);

    // The static viewer answers no area at all.
    const other = fakeMap();
    renderHook(() =>
      useAreaZoom(
        other.map as unknown as MapLibreMap,
        "p2",
        () => Promise.reject(new Error("not here")),
        drawn,
      ),
    );
    await waitFor(() => expect(other.map.fitBounds).toHaveBeenCalledTimes(1));

    // An area wins over the drawing.
    const third = fakeMap();
    renderHook(() =>
      useAreaZoom(third.map as unknown as MapLibreMap, "p3", async () => boxView([0, 0, 1, 1]), drawn),
    );
    await waitFor(() => expect(third.map.fitBounds).toHaveBeenCalledTimes(1));
    expect(third.map.fitBounds.mock.calls[0]![0]).toEqual([
      [0, 0],
      [1, 1],
    ]);
    expect(drawn).toHaveBeenCalledTimes(2);
  });
});

describe("the box round a project's drawing", () => {
  it("joins street lines, plugin lines and the railway, which is in metres round its origin", () => {
    const box = drawnBox({
      "street-lines": {
        doc: { lines: [{ points: [{ lonlat: [36.25, 33.5] }, { lonlat: [36.3, 33.52] }] }] },
      },
      "plugin-lines": {
        doc: {
          tools: { ferry: { line: { stops: [{ lonlat: [35.5, 33.9] }, { lonlat: [35.64, 34.12] }] } } },
        },
      },
      railway: {
        doc: {
          origin: [36.3, 33.51],
          stations: [{ x: 0, y: 0 }],
          tracks: [{ points: [{ x: 10_000, y: -5_000 }] }],
        },
      },
    })!;
    expect(box[0]).toBeCloseTo(35.5, 6);
    expect(box[1]).toBeCloseTo(33.465, 2);
    expect(box[2]).toBeCloseTo(36.3 + 10_000 / (111_195 * Math.cos((33.51 * Math.PI) / 180)), 3);
    expect(box[3]).toBeCloseTo(34.12, 6);
  });

  it("is null when nothing is drawn", () => {
    expect(drawnBox({})).toBeNull();
    expect(drawnBox({ railway: { doc: { origin: [10, 50], stations: [], tracks: [] } } })).toBeNull();
  });
});

describe("new project", () => {
  /** Purpose: a projects API that creates a project and refuses its area the first time it is saved. */
  const fakeProjects = () => {
    const project = { id: "p-new", name: "Homs buses" };
    const set = vi
      .fn()
      .mockRejectedValueOnce(new Error("the server is busy"))
      .mockResolvedValue({ polygons: [], imports: [] });
    const setMode = vi.fn(async () => view([], { mode: "auto" }));
    const copy = { id: "p-copy", name: "Homs copy" };
    const api = {
      create: vi.fn(async () => project),
      duplicate: vi.fn(async () => copy),
      update: vi.fn(),
      area: vi.fn(() => ({ set, setMode })),
      estimateArea: async (ps: AreaPolygon[]) => estimateOf(ps),
    };
    return { api, set, setMode, project, copy };
  };

  /** Purpose: draw one polygon in the open area window and save it, opting in to the download when `download`. */
  async function drawArea(download = false) {
    await waitFor(() => expect(maps[0]?.handlers.has("click")).toBe(true));
    await clickMap(36.2, 33.45);
    await clickMap(36.35, 33.45);
    await clickMap(36.35, 33.6);
    fireEvent.keyDown(document.body, { key: "Enter" });
    await screen.findByRole("button", { name: /Area 1/ });
    if (download) fireEvent.click(screen.getByRole("checkbox", { name: /Download map data/ }));
    fireEvent.click(screen.getByRole("button", { name: "Save area" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Save area" })).toBeNull());
  }

  it("needs an area before it is created, and saves the area again after it was refused", async () => {
    const { api, set, project } = fakeProjects();
    const onCreated = vi.fn();
    render(
      <NewProjectDialog
        api={api as unknown as ProjectsApi}
        projects={[]}
        onCreated={onCreated}
        onClose={() => {}}
      />,
    );
    fireEvent.change(screen.getByLabelText("Project name"), { target: { value: "Homs buses" } });
    const create = screen.getByRole("button", { name: "Create and open" }) as HTMLButtonElement;
    // The area follows the drawing unless the planner chooses to draw it now: then it needs polygons first.
    expect(create.disabled).toBe(false);
    fireEvent.click(screen.getByRole("radio", { name: /Draw area now/ }));
    expect(create.disabled).toBe(true);
    expect(screen.getByText(/A project needs an area before it is created/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Select area/ }));
    await drawArea(true);
    await waitFor(() => expect(create.disabled).toBe(false));
    fireEvent.click(create);
    expect(await screen.findByText(/its area could not be saved: the server is busy/)).toBeTruthy();
    expect(onCreated).not.toHaveBeenCalled();
    // Trying again saves the area of the project made already; no second project.
    fireEvent.click(create);
    await waitFor(() => expect(onCreated).toHaveBeenCalledWith(project));
    expect(api.create).toHaveBeenCalledTimes(1);
    expect(set).toHaveBeenCalledTimes(2);
    expect(set.mock.calls[1]![1]).toBe(true);
  });

  it("opens the project made when the dialog is closed after its area was refused, and reads map data live by default", async () => {
    const { api, set, project } = fakeProjects();
    const onCreated = vi.fn();
    const onClose = vi.fn();
    render(
      <NewProjectDialog
        api={api as unknown as ProjectsApi}
        projects={[]}
        onCreated={onCreated}
        onClose={onClose}
      />,
    );
    fireEvent.change(screen.getByLabelText("Project name"), { target: { value: "Homs buses" } });
    fireEvent.click(screen.getByRole("radio", { name: /Draw area now/ }));
    fireEvent.click(screen.getByRole("button", { name: /Select area/ }));
    await drawArea();
    expect(await screen.findByText(/live map data/)).toBeTruthy();
    // Opened again, the window keeps the choice.
    fireEvent.click(screen.getByRole("button", { name: /Change area/ }));
    const box = (await screen.findByRole("checkbox", {
      name: /Download map data/,
    })) as HTMLInputElement;
    expect(box.checked).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Save area" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Save area" })).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Create and open" }));
    await screen.findByText(/its area could not be saved/);
    expect(set.mock.calls[0]![1]).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onCreated).toHaveBeenCalledWith(project);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("creates a project whose area follows the drawing by default", async () => {
    const { api, set, setMode, project } = fakeProjects();
    const onCreated = vi.fn();
    render(
      <NewProjectDialog
        api={api as unknown as ProjectsApi}
        projects={[]}
        onCreated={onCreated}
        onClose={() => {}}
      />,
    );
    expect(
      (screen.getByRole("radio", { name: /Follow my drawing/ }) as HTMLElement).getAttribute("aria-checked"),
    ).toBe("true");
    fireEvent.change(screen.getByLabelText("Project name"), { target: { value: "Homs buses" } });
    fireEvent.click(screen.getByRole("button", { name: "Create and open" }));
    await waitFor(() => expect(onCreated).toHaveBeenCalledWith(project));
    expect(setMode).toHaveBeenCalledWith("auto");
    expect(set).not.toHaveBeenCalled();
  });

  it("keeps a copy's own area unless the planner draws a new one", async () => {
    const { api, set, setMode, copy } = fakeProjects();
    const onCreated = vi.fn();
    render(
      <NewProjectDialog
        api={api as unknown as ProjectsApi}
        projects={[{ id: "p-old", name: "Homs" } as never]}
        onCreated={onCreated}
        onClose={() => {}}
      />,
    );
    fireEvent.change(screen.getByLabelText("Project name"), { target: { value: "Homs copy" } });
    fireEvent.click(screen.getByRole("radio", { name: /Copy a project/ }));
    expect(
      (screen.getByRole("radio", { name: /Keep its area/ }) as HTMLElement).getAttribute("aria-checked"),
    ).toBe("true");
    expect(screen.queryByRole("radio", { name: /Follow my drawing/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Create and open" }));
    await waitFor(() => expect(onCreated).toHaveBeenCalledWith(copy));
    expect(api.duplicate).toHaveBeenCalledWith("p-old", "Homs copy");
    expect(api.update).not.toHaveBeenCalled();
    expect(set).not.toHaveBeenCalled();
    expect(setMode).not.toHaveBeenCalled();
  });
});
