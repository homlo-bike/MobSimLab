import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Map as MapLibreMap } from "maplibre-gl";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CommentsApi, ProjectComment } from "../src/features/comments/api";
import { CommentsProvider } from "../src/features/comments/Comments";
import { CommentsPanel } from "../src/features/comments/CommentsPanel";
import { focusCommentObject, pendingCommentFocus } from "../src/features/comments/focus";
import {
  cardPlace,
  junctionCommentId,
  MapComments,
  pinName,
  placedObjects,
} from "../src/features/comments/MapComments";
import { isOn, ownerOf } from "../src/map/layerStack";
import { MAP_CURSOR, setMapCursor } from "../src/map/mapCursor";
import { markBasemap } from "../src/map/mapLayers";
import { projectElements } from "../src/workspace/PinnedLayers";

afterEach(cleanup);

/** The pin of a comment being written: a stand-in for MapLibre's marker that a test can drag. */
const markers = vi.hoisted(() => [] as FakeMarker[]);
interface FakeMarker {
  at: [number, number] | null;
  added: boolean;
  draggable: boolean;
  drag(to: [number, number]): void;
}
vi.mock("maplibre-gl", async (original) => {
  class Marker {
    at: [number, number] | null = null;
    added = false;
    draggable: boolean;
    private ends: (() => void)[] = [];
    constructor(o: { draggable?: boolean }) {
      this.draggable = !!o.draggable;
      markers.push(this as unknown as FakeMarker);
    }
    setLngLat(at: [number, number]) {
      this.at = at;
      return this;
    }
    getLngLat() {
      return { lng: this.at![0], lat: this.at![1] };
    }
    addTo() {
      this.added = true;
      return this;
    }
    remove() {
      this.added = false;
      return this;
    }
    on(_: string, f: () => void) {
      this.ends.push(f);
      return this;
    }
    drag(to: [number, number]) {
      this.at = to;
      this.ends.forEach((f) => f());
    }
  }
  return { ...(await original<typeof import("maplibre-gl")>()), Marker };
});

const comment = (over: Partial<ProjectComment>): ProjectComment => ({
  id: "c1",
  objectType: "map-pin",
  objectId: "p1",
  parentId: null,
  body: "A bus shelter here?",
  author: { id: "u2", displayName: "Carol" },
  createdAt: "2026-12-09T10:00:00.000Z",
  editedAt: null,
  resolvedAt: null,
  resolvedBy: null,
  at: [36.3, 33.5],
  label: null,
  ...over,
});

/** A comments API kept in memory; a new pin gets its id here, as the server makes it. */
function fakeApi(initial: ProjectComment[]) {
  let rows = [...initial];
  let n = 0;
  const api = {
    list: vi.fn(async () => ({ comments: rows, participants: { people: [], agents: [] } })),
    add: vi.fn(async (b: Parameters<CommentsApi["add"]>[0]) => {
      n++;
      const c = comment({
        ...b,
        id: `new${n}`,
        objectId: b.objectType === "map-pin" && !b.parentId ? `pin${n}` : b.objectId,
        parentId: b.parentId ?? null,
        at: b.parentId ? null : (b.at ?? null),
        author: { id: "u1", displayName: "Me" },
      });
      rows = [...rows, c];
      return c;
    }),
    edit: vi.fn(),
    resolve: vi.fn(),
    setStatus: vi.fn(),
    remove: vi.fn(),
  };
  return api as unknown as CommentsApi & { add: typeof api.add };
}

/** A stand-in for the MapLibre map: its sources, layers and click listeners. */
function fakeMap() {
  const sources = new Map<string, { data: unknown; setData: (d: unknown) => void }>();
  const layers = new Set<string>();
  const handlers: { ev: string; layer?: string; fn: (e: unknown) => void; once?: boolean }[] = [];
  const canvas = { style: { cursor: "" } };
  const map = {
    addSource: (id: string, s: { data: unknown }) => {
      const src = { data: s.data, setData: (d: unknown) => (src.data = d) };
      sources.set(id, src);
    },
    getSource: (id: string) => sources.get(id),
    removeSource: (id: string) => sources.delete(id),
    addLayer: (l: { id: string }) => layers.add(l.id),
    getLayer: (id: string) => (layers.has(id) ? { id } : undefined),
    removeLayer: (id: string) => layers.delete(id),
    getCanvas: () => canvas,
    on: (ev: string, a: unknown, b?: unknown) =>
      typeof a === "string"
        ? handlers.push({ ev, layer: a, fn: b as (e: unknown) => void })
        : handlers.push({ ev, fn: a as (e: unknown) => void }),
    once: (ev: string, fn: (e: unknown) => void) => handlers.push({ ev, fn, once: true }),
    off: (ev: string, a: unknown, b?: unknown) => {
      const fn = (typeof a === "string" ? b : a) as (e: unknown) => void;
      const i = handlers.findIndex((h) => h.ev === ev && h.fn === fn);
      if (i >= 0) handlers.splice(i, 1);
    },
  };
  return {
    map: map as unknown as MapLibreMap,
    sources,
    layers,
    canvas,
    /** A tap on the map, on a marker when `feature` is given. */
    click(lngLat: [number, number], feature?: Record<string, unknown>) {
      for (const h of [...handlers]) {
        if (h.ev !== "click") continue;
        if (h.layer && !feature) continue;
        if (h.once) handlers.splice(handlers.indexOf(h), 1);
        h.fn({
          lngLat: { lng: lngLat[0], lat: lngLat[1] },
          features: feature ? [{ properties: feature }] : [],
        });
      }
    },
  };
}

function setup(api: CommentsApi, m: ReturnType<typeof fakeMap>, opts: { canComment?: boolean } = {}) {
  return render(
    <CommentsProvider api={api} canComment={opts.canComment ?? true} canModerate={false} userId="u1">
      <MapComments map={m.map} visible />
    </CommentsProvider>,
  );
}

describe("comments placed on the map", () => {
  it("lists each pin or street once at its thread's point, leaving out archived threads", () => {
    const placed = placedObjects([
      comment({}),
      comment({ id: "c2", parentId: "c1", at: null, body: "Yes" }),
      comment({ id: "c3", body: "Second thread", resolvedAt: "2026-12-09T11:00:00.000Z" }),
      comment({ id: "c4", objectType: "street", objectId: "123", at: [36.31, 33.51], label: "Baghdad St" }),
      comment({ id: "c5", objectType: "map-pin", objectId: "p9", status: "archived" }),
      comment({ id: "c6", objectType: "station", objectId: "7", at: null }),
    ]);
    expect(placed).toEqual([
      { type: "map-pin", id: "p1", at: [36.3, 33.5], label: null, first: "A bus shelter here?", open: 1 },
      {
        type: "street",
        id: "123",
        at: [36.31, 33.51],
        label: "Baghdad St",
        first: "A bus shelter here?",
        open: 1,
      },
    ]);
    expect(pinName("Line one\nline two")).toBe("Line one");
    expect(pinName("x".repeat(60))).toHaveLength(48);
  });

  it("keeps a junction's comments by its OSM nodes, smallest first, as many as fit in an id", () => {
    expect(junctionCommentId([305, 12, 9001])).toBe("12,305,9001");
    const many = Array.from({ length: 20 }, (_, i) => 1_000_000_000 + i);
    const id = junctionCommentId(many);
    expect(id.length).toBeLessThanOrEqual(100);
    expect(id.startsWith("1000000000,1000000001")).toBe(true);
  });

  it("draws the markers on the map and takes them away when switched off", async () => {
    const api = fakeApi([comment({})]);
    const m = fakeMap();
    const view = setup(api, m);
    await waitFor(() =>
      expect(
        (m.sources.get("cm-places")?.data as { features: unknown[] } | undefined)?.features,
      ).toHaveLength(1),
    );
    expect(m.layers.has("cm-places")).toBe(true);
    view.rerender(
      <CommentsProvider api={api} canComment canModerate={false} userId="u1">
        <MapComments map={m.map} visible={false} />
      </CommentsProvider>,
    );
    expect(m.layers.size).toBe(0);
    expect(m.sources.has("cm-places")).toBe(false);
  });

  it("drops a new pin where the map is tapped and opens it once its comment is written", async () => {
    const api = fakeApi([]);
    const m = fakeMap();
    setup(api, m);
    fireEvent.click(await screen.findByRole("button", { name: "Add a comment pin" }));
    expect(m.canvas.style.cursor).toBe(MAP_CURSOR.pin);
    act(() => m.click([36.2, 33.4]));
    expect(screen.getByRole("heading", { name: "New comment pin" })).toBeTruthy();
    fireEvent.change(screen.getByPlaceholderText("Write a comment…"), {
      target: { value: "Crossing needed" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Comment" }));
    await waitFor(() =>
      expect(api.add).toHaveBeenCalledWith({
        objectType: "map-pin",
        objectId: "new",
        body: "Crossing needed",
        at: [36.2, 33.4],
        requestKey: expect.any(String),
      }),
    );
    // The card now shows the pin the server made, named by its first comment.
    expect(await screen.findByRole("heading", { name: "Crossing needed" })).toBeTruthy();
    expect(screen.getAllByText("Crossing needed").length).toBeGreaterThan(1);
  });

  it("shows a pin from the tap until the comment is added, which can be dragged to the exact place", async () => {
    markers.length = 0;
    const api = fakeApi([]);
    const m = fakeMap();
    setup(api, m);
    fireEvent.click(await screen.findByRole("button", { name: "Add a comment pin" }));
    act(() => m.click([36.2, 33.4]));
    const pin = markers.at(-1)!;
    expect(pin.added).toBe(true);
    expect(pin.draggable).toBe(true);
    expect(pin.at).toEqual([36.2, 33.4]);
    act(() => pin.drag([36.21, 33.41]));
    fireEvent.change(screen.getByPlaceholderText("Write a comment…"), { target: { value: "Here" } });
    fireEvent.click(screen.getByRole("button", { name: "Comment" }));
    await waitFor(() =>
      expect(api.add).toHaveBeenCalledWith(expect.objectContaining({ at: [36.21, 33.41] })),
    );
    // The pin the server made takes its place.
    await screen.findByRole("heading", { name: "Here" });
    expect(pin.added).toBe(false);
  });

  it("lets Viewers open and read a pin, without a button to add one", async () => {
    const api = fakeApi([comment({ objectType: "street", objectId: "123", label: "Baghdad St" })]);
    const m = fakeMap();
    setup(api, m, { canComment: false });
    await waitFor(() => expect(m.layers.has("cm-places")).toBe(true));
    expect(screen.queryByRole("button", { name: "Add a comment pin" })).toBeNull();
    act(() => m.click([36.3, 33.5], { type: "street", id: "123" }));
    expect(screen.getByRole("heading", { name: "Baghdad St" })).toBeTruthy();
    expect(screen.getByText("A bus shelter here?")).toBeTruthy();
    expect(screen.getByText("Viewers can read comments but not write them.")).toBeTruthy();
  });

  it("opens a pin or street the console asks for, and takes the request", async () => {
    const api = fakeApi([
      comment({}),
      comment({ id: "c2", objectType: "street", objectId: "123", label: "Baghdad St" }),
    ]);
    const m = fakeMap();
    setup(api, m);
    await waitFor(() => expect(m.layers.has("cm-places")).toBe(true));
    act(() => focusCommentObject("street", "123"));
    expect(await screen.findByRole("heading", { name: "Baghdad St" })).toBeTruthy();
    expect(pendingCommentFocus()).toBeNull();
    act(() => focusCommentObject("map-pin", "p1"));
    expect(await screen.findByRole("heading", { name: "A bus shelter here?" })).toBeTruthy();
    // Requests for other objects are left for their tools.
    act(() => focusCommentObject("station", "7"));
    expect(pendingCommentFocus()).toMatchObject({ type: "station" });
  });

  it("is a row of Map layers, on until switched off, and listed in the Comments panel", async () => {
    expect(ownerOf("cm-places")).toBe("element:comments");
    expect(isOn({}, "element:comments")).toBe(true);
    const content = {
      railway: null,
      streetLines: [],
      pluginLines: {},
      setups: [],
      junctions: [],
      regions: [],
    };
    expect(projectElements({ ...content, comments: true })).toContain("comments");
    expect(projectElements(content)).not.toContain("comments");
    const api = fakeApi([comment({ objectType: "street", objectId: "123", label: "Baghdad St" })]);
    render(
      <CommentsProvider api={api} canComment canModerate={false} userId="u1">
        <CommentsPanel objects={[]} />
      </CommentsProvider>,
    );
    fireEvent.click(await screen.findByRole("button", { name: /Baghdad St/ }));
    fireEvent.change(screen.getByPlaceholderText("Write a comment…"), { target: { value: "Narrow" } });
    fireEvent.click(screen.getByRole("button", { name: "Comment" }));
    await waitFor(() =>
      expect(api.add).toHaveBeenCalledWith(
        expect.objectContaining({
          objectType: "street",
          objectId: "123",
          at: [36.3, 33.5],
          label: "Baghdad St",
        }),
      ),
    );
  });
});

describe("a pin's card", () => {
  it("stands beside its pin, else before it, under or over it, inside the map", () => {
    const card = { w: 300, h: 200 };
    const view = { w: 1000, h: 700 };
    expect(cardPlace({ x: 400, y: 300 }, card, view)).toEqual({ left: 418, top: 272 });
    // Near the map's end: before the pin.
    expect(cardPlace({ x: 900, y: 300 }, card, view)).toEqual({ left: 582, top: 272 });
    // Near the bottom: the card's foot stays inside the map.
    expect(cardPlace({ x: 400, y: 680 }, card, view).top).toBe(492);
    // A narrow map (a phone): under the pin.
    expect(cardPlace({ x: 180, y: 100 }, { w: 340, h: 200 }, { w: 360, h: 700 })).toEqual({
      left: 10,
      top: 118,
    });
  });

  it("closes with Escape, or a tap on the map away from it unless a comment is half written", async () => {
    const api = fakeApi([comment({})]);
    const m = fakeMap();
    setup(api, m);
    await waitFor(() => expect(m.layers.has("cm-places")).toBe(true));
    const open = () => act(() => m.click([36.3, 33.5], { type: "map-pin", id: "p1" }));
    const heading = () => screen.queryByRole("heading", { name: "A bus shelter here?" });
    open();
    expect(heading()).toBeTruthy();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(heading()).toBeNull();
    open();
    act(() => m.click([36.0, 33.0]));
    expect(heading()).toBeNull();
    open();
    fireEvent.change(screen.getAllByRole("textbox")[0]!, { target: { value: "Half written" } });
    act(() => m.click([36.0, 33.0]));
    expect(heading()).toBeTruthy();
  });

  it("leaves a pin's pointer while placing to the pin, whatever a hover elsewhere says", async () => {
    const api = fakeApi([]);
    const m = fakeMap();
    setup(api, m);
    fireEvent.click(await screen.findByRole("button", { name: "Add a comment pin" }));
    setMapCursor(m.map, "other-tool-hover", "hover", null);
    setMapCursor(m.map, "rail-tool", "tool", MAP_CURSOR.draw);
    expect(m.canvas.style.cursor).toBe(MAP_CURSOR.pin);
    act(() => m.click([36.2, 33.4]));
    expect(m.canvas.style.cursor).toBe(MAP_CURSOR.draw);
    setMapCursor(m.map, "rail-tool", "tool", null);
    expect(m.canvas.style.cursor).toBe("");
  });
});

describe("pins on the Create tab, where an editor's tools take the taps", () => {
  /** The map's box and canvas as page elements, with an editor listening to every click as MapLibre tells it. */
  function editorMap() {
    const m = fakeMap();
    const box = document.createElement("div");
    const canvas = document.createElement("div");
    box.append(canvas);
    document.body.append(box);
    const tool = vi.fn();
    canvas.addEventListener("click", tool);
    // A pin stands at (50, 50) on the canvas, under a basemap label; a station drawn above it can stand there.
    const above: {
      layer: { id: string; type?: string; paint?: unknown };
      properties: Record<string, unknown>;
    }[] = [];
    const query = vi.fn((g: [number, number] | [[number, number], [number, number]]) => {
      type P = [number, number];
      const [lo, hi]: [P, P] = typeof g[0] === "number" ? [g as P, g as P] : (g as [P, P]);
      const covers = lo[0] - 6 <= 50 && hi[0] + 6 >= 50 && lo[1] - 6 <= 50 && hi[1] + 6 >= 50;
      return covers
        ? [
            { layer: { id: "station-names" }, properties: {} },
            ...above,
            { layer: { id: "cm-places-count" }, properties: { type: "map-pin", id: "p1" } },
            { layer: { id: "cm-places" }, properties: { type: "map-pin", id: "p1" } },
          ]
        : [];
    });
    Object.assign(m.map, { getStyle: () => ({ sources: {}, layers: [{ id: "station-names" }] }) });
    markBasemap(m.map);
    Object.assign(m.map, {
      getContainer: () => box,
      getCanvasContainer: () => canvas,
      queryRenderedFeatures: query,
      unproject: (p: [number, number]) => ({ lng: 36 + p[0] / 1000, lat: 33 + p[1] / 1000 }),
    });
    const dbl = vi.fn();
    canvas.addEventListener("dblclick", dbl);
    return { m, box, canvas, tool, dbl, above };
  }
  const heading = () => screen.queryByRole("heading", { name: "A bus shelter here?" });

  it("opens a pin that is tapped and keeps the tap from the tool under it", async () => {
    const api = fakeApi([comment({})]);
    const { m, canvas, tool, box } = editorMap();
    render(
      <CommentsProvider api={api} canComment canModerate={false} userId="u1">
        <MapComments map={m.map} visible toolsTakeTaps />
      </CommentsProvider>,
    );
    await waitFor(() => expect(m.layers.has("cm-places")).toBe(true));
    // A tap away from the pin is the tool's.
    fireEvent.pointerDown(canvas, { clientX: 200, clientY: 200 });
    fireEvent.click(canvas, { clientX: 200, clientY: 200 });
    expect(tool).toHaveBeenCalledTimes(1);
    expect(heading()).toBeNull();
    // A tap on the pin opens it, and the tool never hears of it.
    fireEvent.pointerDown(canvas, { clientX: 51, clientY: 49 });
    fireEvent.click(canvas, { clientX: 51, clientY: 49 });
    expect(heading()).toBeTruthy();
    expect(tool).toHaveBeenCalledTimes(1);
    box.remove();
  });

  it("leaves a pan that ends on a pin, and a tap on a marker drawn above it, to the map", async () => {
    const api = fakeApi([comment({})]);
    const { m, canvas, tool, box } = editorMap();
    render(
      <CommentsProvider api={api} canComment canModerate={false} userId="u1">
        <MapComments map={m.map} visible toolsTakeTaps />
      </CommentsProvider>,
    );
    await waitFor(() => expect(m.layers.has("cm-places")).toBe(true));
    fireEvent.pointerDown(canvas, { clientX: 120, clientY: 50 });
    fireEvent.click(canvas, { clientX: 50, clientY: 50 });
    expect(heading()).toBeNull();
    const handle = document.createElement("div");
    handle.className = "maplibregl-marker";
    canvas.append(handle);
    fireEvent.pointerDown(handle, { clientX: 50, clientY: 50 });
    fireEvent.click(handle, { clientX: 50, clientY: 50 });
    expect(heading()).toBeNull();
    expect(tool).toHaveBeenCalledTimes(2);
    box.remove();
  });

  it("leaves a pin under a station to the station, and keeps a double tap on a pin from the map", async () => {
    const api = fakeApi([comment({})]);
    const { m, canvas, tool, dbl, above, box } = editorMap();
    render(
      <CommentsProvider api={api} canComment canModerate={false} userId="u1">
        <MapComments map={m.map} visible toolsTakeTaps />
      </CommentsProvider>,
    );
    await waitFor(() => expect(m.layers.has("cm-places")).toBe(true));
    fireEvent.dblClick(canvas, { clientX: 50, clientY: 50 });
    expect(dbl).not.toHaveBeenCalled();
    // A street line's see-through hit corridors over the pin don't hide it.
    above.push(
      { layer: { id: "sl-legs-hit" }, properties: {} },
      { layer: { id: "sl-fade", type: "line", paint: { "line-opacity": 0 } }, properties: {} },
    );
    fireEvent.pointerDown(canvas, { clientX: 50, clientY: 50 });
    fireEvent.click(canvas, { clientX: 50, clientY: 50 });
    expect(heading()).toBeTruthy();
    expect(tool).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    above.push({ layer: { id: "rd-station" }, properties: { ref: 7 } });
    fireEvent.pointerDown(canvas, { clientX: 50, clientY: 50 });
    fireEvent.click(canvas, { clientX: 50, clientY: 50 });
    expect(heading()).toBeNull();
    expect(tool).toHaveBeenCalledTimes(1);
    fireEvent.dblClick(canvas, { clientX: 50, clientY: 50 });
    expect(dbl).toHaveBeenCalledTimes(1);
    box.remove();
  });

  it("opens a pin a finger just misses, as far as the editors look for a finger", async () => {
    const api = fakeApi([comment({})]);
    const { m, canvas, tool, box } = editorMap();
    render(
      <CommentsProvider api={api} canComment canModerate={false} userId="u1">
        <MapComments map={m.map} visible toolsTakeTaps />
      </CommentsProvider>,
    );
    await waitFor(() => expect(m.layers.has("cm-places")).toBe(true));
    // A mouse 12 px away misses it.
    fireEvent.pointerDown(canvas, { clientX: 62, clientY: 50, pointerType: "mouse" });
    fireEvent.click(canvas, { clientX: 62, clientY: 50 });
    expect(heading()).toBeNull();
    fireEvent.pointerDown(canvas, { clientX: 62, clientY: 50, pointerType: "touch" });
    fireEvent.click(canvas, { clientX: 62, clientY: 50 });
    expect(heading()).toBeTruthy();
    expect(tool).toHaveBeenCalledTimes(1);
    box.remove();
  });

  it("drops a new pin where the map is tapped, without the tool also acting there", async () => {
    const api = fakeApi([comment({})]);
    const { m, canvas, tool, box } = editorMap();
    render(
      <CommentsProvider api={api} canComment canModerate={false} userId="u1">
        <MapComments map={m.map} visible toolsTakeTaps />
      </CommentsProvider>,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Add a comment pin" }));
    // A pan drops nothing and is the map's.
    fireEvent.pointerDown(canvas, { clientX: 300, clientY: 200 });
    fireEvent.click(canvas, { clientX: 200, clientY: 200 });
    expect(screen.queryByRole("heading", { name: "New comment pin" })).toBeNull();
    expect(tool).toHaveBeenCalledTimes(1);
    // A tap drops it, even on an existing pin, and the tool never hears of it.
    fireEvent.pointerDown(canvas, { clientX: 50, clientY: 50 });
    fireEvent.click(canvas, { clientX: 50, clientY: 50 });
    expect(screen.getByRole("heading", { name: "New comment pin" })).toBeTruthy();
    expect(heading()).toBeNull();
    expect(tool).toHaveBeenCalledTimes(1);
    fireEvent.change(screen.getByPlaceholderText("Write a comment…"), { target: { value: "Here" } });
    fireEvent.click(screen.getByRole("button", { name: "Comment" }));
    await waitFor(() =>
      expect(api.add).toHaveBeenCalledWith(expect.objectContaining({ at: [36.05, 33.05] })),
    );
    // Dropped, the next tap is the tool's again.
    fireEvent.pointerDown(canvas, { clientX: 200, clientY: 200 });
    fireEvent.click(canvas, { clientX: 200, clientY: 200 });
    expect(tool).toHaveBeenCalledTimes(2);
    box.remove();
  });
});
