import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  fitReport,
  fitShape,
  onLiveChange,
  type Peer,
  type Shape,
  shapeBounds,
  useLive,
} from "../src/collab/live";
import { reportedKind } from "../src/collab/ShareReport";
import { PeerOutlines, peerFeatures } from "../src/collab/PeerOutlines";
import { PeopleBar, peopleOf } from "../src/collab/PeopleBar";
import { type Drawing, DrawingConflict, type DrawingKind } from "../src/projects/drawings";
import { memoryDrafts } from "../src/workspace/localDraft";
import { useDrawings } from "../src/workspace/useDrawings";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const peer = (id: string, userId: string, name: string | null, where: Peer["where"] = null): Peer => ({
  id,
  userId,
  name,
  picture: null,
  where,
});

describe("people in a project", () => {
  it("lists each other person once, newest first, without the caller", () => {
    const people = peopleOf(
      [peer("a", "u1", "Ana"), peer("b", "me", "Me"), peer("c", "u2", "Ben"), peer("d", "u1", "Ana")],
      "me",
    );
    expect(people.map((p) => p.userId)).toEqual(["u1", "u2"]);
    // Ana's window that moved last comes first.
    expect(people[0]!.windows.map((w) => w.id)).toEqual(["d", "a"]);
  });

  it("shows an agent as itself, the caller's own agent too, with the person it works for", () => {
    const agent = { ...peer("agent:c1", "me", "Me"), agent: { client: "Claude", tool: "add_rail_track" } };
    const people = peopleOf([peer("a", "u1", "Ana"), agent, peer("b", "me", "Me")], "me");
    expect(people.map((p) => p.key)).toEqual(["agent:c1", "u1"]);
    render(
      <PeopleBar
        people={people}
        projectId="p1"
        place={() => ({ where: "Create · Railway", selected: null })}
      />,
    );
    fireEvent.click(screen.getByTestId("people-bar"));
    const list = screen.getByTestId("people-list");
    expect(list.textContent).toContain("Claude, agent for Me");
    expect(list.textContent).toContain("Last tool: add_rail_track");
  });

  it("shows three pictures, then +N, and the list of everyone with where they are", () => {
    const people = peopleOf(
      ["Ana", "Ben", "Chloé", "Dawit", "Emeka"].map((n, i) =>
        peer(`s${i}`, `u${i}`, n, { tab: "create", view: "rail", object: null, shape: null }),
      ),
      null,
    );
    render(
      <PeopleBar
        people={people}
        projectId="p1"
        place={(p) => ({
          where: `Create · Railway (${p.id})`,
          selected: p.id === "s4" ? "Station Marjeh" : null,
        })}
      />,
    );
    const bar = screen.getByTestId("people-bar");
    expect(bar.querySelectorAll(".avatar")).toHaveLength(3);
    expect(bar.textContent).toContain("+2");
    // Newest first: Emeka, Dawit, Chloé.
    expect(bar.textContent).toMatch(/^EMDACH/);
    fireEvent.click(bar);
    const list = screen.getByTestId("people-list");
    expect(list.querySelectorAll("li")).toHaveLength(5);
    expect(list.textContent).toContain("Emeka");
    expect(list.textContent).toContain("Create · Railway (s4)");
    expect(list.textContent).toContain("Selected: Station Marjeh");
  });

  it("goes to where a person or an agent works when chosen in the list", () => {
    const shape: Shape = {
      type: "FeatureCollection",
      features: [
        { type: "Feature", properties: {}, geometry: { type: "Point", coordinates: [4.9, 52.3] } },
        {
          type: "Feature",
          properties: {},
          geometry: {
            type: "LineString",
            coordinates: [
              [4.8, 52.4],
              [5, 52.2],
            ],
          },
        },
      ],
    };
    const agent = {
      ...peer("agent:c1", "u1", "Ana", { tab: "create", view: "rail", object: null, shape }),
      agent: { client: "Claude", tool: "add_rail_track" },
    };
    const onGo = vi.fn();
    render(
      <PeopleBar
        people={peopleOf([agent, peer("b", "u2", "Ben")], null)}
        projectId="p1"
        place={() => ({ where: "Create", selected: null })}
        onGo={onGo}
      />,
    );
    fireEvent.click(screen.getByTestId("people-bar"));
    // Ben has told nothing of where he is yet: only the agent can be gone to.
    const go = screen.getAllByTestId("people-go");
    expect(go).toHaveLength(1);
    expect(go[0]!.getAttribute("title")).toBe("Go to where Claude, agent for Ana is working");
    fireEvent.click(go[0]!);
    expect(onGo).toHaveBeenCalledWith(agent);
    expect(screen.queryByTestId("people-list")).toBeNull();
    expect(shapeBounds(shape)).toEqual([4.8, 52.2, 5, 52.4]);
    expect(shapeBounds(null)).toBeNull();
  });

  it("shows nothing while nobody else is there", () => {
    const { container } = render(
      <PeopleBar people={[]} projectId="p1" place={() => ({ where: "", selected: null })} />,
    );
    expect(container.textContent).toBe("");
  });

  it("loads pictures of others from the project", () => {
    const people = peopleOf([{ ...peer("a", "u1", "Ana"), picture: "abc" }], null);
    render(<PeopleBar people={people} projectId="p1" place={() => ({ where: "", selected: null })} />);
    expect(screen.getByTestId("people-bar").querySelector("img")?.getAttribute("src")).toBe(
      "/api/projects/p1/people/u1/picture?v=abc",
    );
  });
});

describe("outlines of what the others selected", () => {
  it("colours each outline by person and puts their name at its start", () => {
    const shape: Shape = {
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          properties: {},
          geometry: {
            type: "LineString",
            coordinates: [
              [1, 2],
              [3, 4],
            ],
          },
        },
      ],
    };
    const fc = peerFeatures(
      [
        peer("a", "u1", "Ana", { tab: "create", view: "rail", object: { type: "track", id: "3" }, shape }),
        peer("b", "u2", "Ben"),
      ],
      (p) => p.name ?? "?",
    );
    expect(fc.features).toHaveLength(2);
    expect(fc.features[1]).toMatchObject({
      properties: { name: "Ana" },
      geometry: { type: "Point", coordinates: [1, 2] },
    });
    expect(fc.features[0]!.properties.color).toBe(fc.features[1]!.properties.color);
  });

  it("keeps its layers on top of layers added later", () => {
    const layers: { id: string }[] = [];
    const handlers: Record<string, () => void> = {};
    const sources = new Map<string, { setData: ReturnType<typeof vi.fn> }>();
    const map = {
      getSource: (id: string) => sources.get(id),
      addSource: (id: string) => sources.set(id, { setData: vi.fn() }),
      getLayer: (id: string) => layers.find((l) => l.id === id),
      addLayer: (l: { id: string }) => layers.push({ id: l.id }),
      moveLayer: (id: string) => {
        const i = layers.findIndex((l) => l.id === id);
        layers.push(...layers.splice(i, 1));
      },
      getStyle: () => ({ layers }),
      on: (e: string, f: () => void) => (handlers[e] = f),
      off: vi.fn(),
      removeLayer: (id: string) =>
        layers.splice(
          layers.findIndex((l) => l.id === id),
          1,
        ),
      removeSource: (id: string) => sources.delete(id),
    };
    render(<PeerOutlines map={map as never} peers={[]} nameOf={() => ""} />);
    layers.push({ id: "rd-tracks" });
    handlers.styledata!();
    expect(layers.at(-1)!.id).toBe("live-peers-name");
    expect(sources.get("live-peers")!.setData).toHaveBeenCalled();
  });
});

describe("what the page tells the agents in the project", () => {
  it("sends every line of the console, and keeps a report under the server's limit", () => {
    const line = { id: 1, at: 1, source: "x", text: "t", times: 1 };
    expect(reportedKind({ ...line, kind: "tool" })).toBe("tool");
    expect(reportedKind({ ...line, kind: "log", log: { origin: "server", level: "warn" } })).toBe("log-warn");
    const items = Array.from({ length: 400 }, (_, i) => ({
      severity: "warning" as const,
      text: `${i} `.repeat(200),
    }));
    const r = fitReport({
      checks: [{ source: "street", label: "Street lines", live: true, items }],
      messages: Array.from({ length: 80 }, (_, i) => ({
        at: i,
        kind: "error",
        source: "s",
        text: "m",
        times: 1,
      })),
    });
    expect(new TextEncoder().encode(JSON.stringify(r)).length).toBeLessThanOrEqual(30_000);
    expect(r.checks[0]!.items[0]!.text.length).toBeLessThanOrEqual(300);
    // The newest messages are kept.
    expect(r.messages.at(-1)!.at).toBe(79);
  });
});

describe("outlines sent to the others", () => {
  it("rounds positions and thins long lines until they fit", () => {
    const coords = Array.from({ length: 5000 }, (_, i) => [13.123456789 + i * 1e-5, 52.987654321]);
    const fitted = fitShape({
      type: "FeatureCollection",
      features: [
        { type: "Feature", properties: { ref: 3 }, geometry: { type: "LineString", coordinates: coords } },
      ],
    })!;
    expect(new TextEncoder().encode(JSON.stringify(fitted)).length).toBeLessThanOrEqual(40_000);
    const out = fitted.features[0]!.geometry.coordinates as number[][];
    expect(out[0]).toEqual([13.123457, 52.987654]);
    // Both ends stay.
    expect(out.at(-1)![0]).toBeCloseTo(coords.at(-1)![0]!, 5);
    expect(fitted.features[0]!.properties).toEqual({});
  });
});

const drawing = (kind: DrawingKind, doc: unknown, version: number, by = "Ana Kovač"): Drawing => ({
  kind,
  schemaVersion: 1,
  doc,
  version,
  updatedAt: "2026-11-03T10:00:00Z",
  updatedBy: { id: "u2", displayName: by },
});

function fakeApi(start: Partial<Record<DrawingKind, Drawing>> = {}) {
  const store = { ...start };
  const api = {
    drawings: vi.fn(async () => ({ ...store })),
    saveDrawing: vi.fn(async (_id: string, kind: DrawingKind, doc: unknown, base: number | null) => {
      const cur = store[kind];
      if ((cur?.version ?? null) !== base) throw new DrawingConflict(cur ?? null);
      return (store[kind] = drawing(kind, doc, (cur?.version ?? 0) + 1, "Me"));
    }),
  };
  return { api, store };
}

async function open(api: ReturnType<typeof fakeApi>["api"]) {
  const h = renderHook(() => useDrawings(api, "p1", true, memoryDrafts()));
  await waitFor(() => expect(h.result.current.loaded).toBe(true));
  return h;
}

describe("drawings someone else saved", () => {
  it("load at once when this window has nothing of its own waiting, and the tool opens again", async () => {
    const { api, store } = fakeApi({ railway: drawing("railway", { stations: [] }, 4) });
    const h = await open(api);
    const generation = h.result.current.generation("railway");
    store.railway = drawing("railway", { stations: [1] }, 5);
    act(() => h.result.current.remoteSaved("railway", 5, "Ana Kovač"));
    await waitFor(() => expect(h.result.current.doc("railway")).toEqual({ stations: [1] }));
    expect(h.result.current.generation("railway")).toBe(generation + 1);
    expect(h.result.current.changed).toMatchObject({ kind: "railway", by: "Ana Kovač" });
    expect(h.result.current.status).toBe("saved");
    // The next save builds on their version.
    vi.useFakeTimers();
    act(() => h.result.current.set("railway", { stations: [1, 2] }));
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(api.saveDrawing).toHaveBeenLastCalledWith("p1", "railway", { stations: [1, 2] }, 5);
  });

  it("ignore this window's own save coming back", async () => {
    const { api } = fakeApi({ railway: drawing("railway", { stations: [] }, 4) });
    const h = await open(api);
    vi.useFakeTimers();
    act(() => h.result.current.set("railway", { stations: [7] }));
    await act(() => vi.advanceTimersByTimeAsync(1000));
    const calls = api.drawings.mock.calls.length;
    act(() => h.result.current.remoteSaved("railway", 5, "Me"));
    await act(() => vi.advanceTimersByTimeAsync(10));
    expect(api.drawings.mock.calls.length).toBe(calls);
    expect(h.result.current.changed).toBeNull();
  });

  it("leave unsaved changes alone: the next save clashes and the person chooses", async () => {
    const { api, store } = fakeApi({ railway: drawing("railway", { stations: [] }, 4) });
    const h = await open(api);
    vi.useFakeTimers();
    act(() => h.result.current.set("railway", { stations: ["mine"] }));
    store.railway = drawing("railway", { stations: ["theirs"] }, 5);
    act(() => h.result.current.remoteSaved("railway", 5, "Ana Kovač"));
    expect(h.result.current.doc("railway")).toEqual({ stations: ["mine"] });
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(h.result.current.status).toBe("conflict");
    expect(h.result.current.doc("railway")).toEqual({ stations: ["mine"] });
  });

  it("wait while a tool holds the drawing or a button is down, and load once it lets go", async () => {
    const { api, store } = fakeApi({ railway: drawing("railway", { stations: [] }, 4) });
    const h = await open(api);
    act(() => h.result.current.hold("railway", true));
    store.railway = drawing("railway", { stations: [1] }, 5);
    act(() => h.result.current.remoteSaved("railway", 5, "Ana Kovač"));
    await act(async () => {});
    expect(h.result.current.doc("railway")).toEqual({ stations: [] });
    act(() => h.result.current.hold("railway", false));
    await waitFor(() => expect(h.result.current.doc("railway")).toEqual({ stations: [1] }));

    fireEvent.pointerDown(window);
    store.railway = drawing("railway", { stations: [1, 2] }, 6);
    act(() => h.result.current.remoteSaved("railway", 6, "Ana Kovač"));
    await act(async () => {});
    expect(h.result.current.doc("railway")).toEqual({ stations: [1] });
    fireEvent.pointerUp(window);
    await waitFor(() => expect(h.result.current.doc("railway")).toEqual({ stations: [1, 2] }));
  });

  it("load once the pointer moves with no button down, after a button let go outside the window (D8)", async () => {
    const { api, store } = fakeApi({ railway: drawing("railway", { stations: [] }, 4) });
    const h = await open(api);
    fireEvent.pointerDown(window);
    store.railway = drawing("railway", { stations: [1] }, 5);
    act(() => h.result.current.remoteSaved("railway", 5, "Ana Kovač"));
    await act(async () => {});
    // The button is let go outside the window: no pointerup comes. Moving with the button still down waits.
    fireEvent.pointerMove(window, { buttons: 1 });
    await act(async () => {});
    expect(h.result.current.doc("railway")).toEqual({ stations: [] });
    fireEvent.pointerMove(window, { buttons: 0 });
    await waitFor(() => expect(h.result.current.doc("railway")).toEqual({ stations: [1] }));
  });

  it("count hiding the window as letting go, after a button let go outside it: it loads once shown (D8)", async () => {
    const { api, store } = fakeApi({ railway: drawing("railway", { stations: [] }, 4) });
    const h = await open(api);
    fireEvent.pointerDown(window);
    store.railway = drawing("railway", { stations: [1] }, 5);
    act(() => h.result.current.remoteSaved("railway", 5, "Ana Kovač"));
    await act(async () => {});
    const state = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    fireEvent(document, new Event("visibilitychange"));
    await act(async () => {});
    expect(h.result.current.doc("railway")).toEqual({ stations: [] });
    // Shown again with no pointerup ever coming: the button counts as let go, and the save loads.
    state.mockReturnValue("visible");
    fireEvent(document, new Event("visibilitychange"));
    await waitFor(() => expect(h.result.current.doc("railway")).toEqual({ stations: [1] }));
    state.mockRestore();
  });

  it("load nobody's saves while hidden, and only the latest once it is shown again", async () => {
    const { api, store } = fakeApi({ railway: drawing("railway", { stations: [] }, 4) });
    const h = await open(api);
    const state = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    const calls = api.drawings.mock.calls.length;
    for (let v = 5; v <= 9; v++) {
      store.railway = drawing("railway", { stations: [v] }, v);
      act(() => h.result.current.remoteSaved("railway", v, "Agent"));
    }
    await act(async () => {});
    expect(api.drawings.mock.calls.length).toBe(calls);
    expect(h.result.current.doc("railway")).toEqual({ stations: [] });
    state.mockReturnValue("visible");
    fireEvent(document, new Event("visibilitychange"));
    await waitFor(() => expect(h.result.current.doc("railway")).toEqual({ stations: [9] }));
    expect(api.drawings.mock.calls.length).toBe(calls + 1);
    state.mockRestore();
  });

  it("take no edits while catching up on saves made while hidden, so none is refused (code review 30 Dec)", async () => {
    const { api, store } = fakeApi({ railway: drawing("railway", { stations: [] }, 4) });
    const h = await open(api);
    const state = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    store.railway = drawing("railway", { stations: ["theirs"] }, 5);
    act(() => h.result.current.remoteSaved("railway", 5, "Agent"));
    await act(async () => {});
    // The catch-up load is slow: the person clicks and edits before it is in.
    let arrive = () => {};
    api.drawings.mockImplementationOnce(() => new Promise((ok) => (arrive = () => ok({ ...store }))));
    state.mockReturnValue("visible");
    fireEvent(document, new Event("visibilitychange"));
    expect(h.result.current.catchingUp).toBe(true);
    const generation = h.result.current.generation("railway");
    fireEvent.pointerDown(window);
    act(() => h.result.current.set("railway", { stations: ["mine on the old one"] }));
    fireEvent.pointerUp(window);
    expect(h.result.current.doc("railway")).toEqual({ stations: [] });
    await act(async () => arrive());
    await waitFor(() => expect(h.result.current.doc("railway")).toEqual({ stations: ["theirs"] }));
    expect(h.result.current.catchingUp).toBe(false);
    // The tool opens again from their drawing, and the next edit builds on it.
    expect(h.result.current.generation("railway")).toBeGreaterThan(generation);
    vi.useFakeTimers();
    act(() => h.result.current.set("railway", { stations: ["theirs", "mine"] }));
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(api.saveDrawing).toHaveBeenLastCalledWith("p1", "railway", { stations: ["theirs", "mine"] }, 5);
    expect(h.result.current.status).toBe("saved");
    state.mockRestore();
  });

  it("stop holding edits back once a catch-up load has not answered for 15 s", async () => {
    const { api, store } = fakeApi({ railway: drawing("railway", { stations: [] }, 4) });
    const h = await open(api);
    vi.useFakeTimers();
    const state = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    store.railway = drawing("railway", { stations: ["theirs"] }, 5);
    act(() => h.result.current.remoteSaved("railway", 5, "Agent"));
    api.drawings.mockImplementationOnce(() => new Promise(() => {}));
    state.mockReturnValue("visible");
    fireEvent(document, new Event("visibilitychange"));
    expect(h.result.current.catchingUp).toBe(true);
    await act(() => vi.advanceTimersByTimeAsync(14_000));
    expect(h.result.current.catchingUp).toBe(true);
    await act(() => vi.advanceTimersByTimeAsync(1_000));
    expect(h.result.current.catchingUp).toBe(false);
    act(() => h.result.current.set("railway", { stations: ["mine"] }));
    expect(h.result.current.doc("railway")).toEqual({ stations: ["mine"] });
    state.mockRestore();
  });

  it("load others' saves at most every 10 s in a window left alone, and at once when the person uses it", async () => {
    const { api, store } = fakeApi({ railway: drawing("railway", { stations: [] }, 4) });
    const h = await open(api);
    vi.useFakeTimers();
    store.railway = drawing("railway", { stations: [5] }, 5);
    act(() => h.result.current.remoteSaved("railway", 5, "Agent"));
    await act(() => vi.advanceTimersByTimeAsync(10));
    expect(h.result.current.doc("railway")).toEqual({ stations: [5] });
    // A burst of saves right after: none loads until 10 s have passed, then only the latest.
    const calls = api.drawings.mock.calls.length;
    for (let v = 6; v <= 8; v++) {
      store.railway = drawing("railway", { stations: [v] }, v);
      act(() => h.result.current.remoteSaved("railway", v, "Agent"));
    }
    await act(() => vi.advanceTimersByTimeAsync(5000));
    expect(h.result.current.doc("railway")).toEqual({ stations: [5] });
    await act(() => vi.advanceTimersByTimeAsync(5000));
    expect(h.result.current.doc("railway")).toEqual({ stations: [8] });
    expect(api.drawings.mock.calls.length).toBe(calls + 1);
    // Another one is waiting; the person moves the mouse: it loads at once, before they can change anything.
    store.railway = drawing("railway", { stations: [9] }, 9);
    act(() => h.result.current.remoteSaved("railway", 9, "Agent"));
    await act(() => vi.advanceTimersByTimeAsync(10));
    expect(h.result.current.doc("railway")).toEqual({ stations: [8] });
    fireEvent.pointerMove(window, { buttons: 0 });
    await act(() => vi.advanceTimersByTimeAsync(10));
    expect(h.result.current.doc("railway")).toEqual({ stations: [9] });
    // While they use it, each save loads at once.
    store.railway = drawing("railway", { stations: [10] }, 10);
    act(() => h.result.current.remoteSaved("railway", 10, "Agent"));
    await act(() => vi.advanceTimersByTimeAsync(10));
    expect(h.result.current.doc("railway")).toEqual({ stations: [10] });
  });

  it("drop undo steps of that drawing, so undo never takes back someone else's work", async () => {
    const { api, store } = fakeApi({ railway: drawing("railway", { stations: [] }, 4) });
    const h = await open(api);
    vi.useFakeTimers();
    act(() => h.result.current.set("railway", { stations: [1] }));
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(h.result.current.canUndo).toBe(true);
    vi.useRealTimers();
    store.railway = drawing("railway", { stations: [1, 9] }, 6);
    act(() => h.result.current.remoteSaved("railway", 6, "Ana Kovač"));
    await waitFor(() => expect(h.result.current.doc("railway")).toEqual({ stations: [1, 9] }));
    expect(h.result.current.canUndo).toBe(false);
  });
});

describe("saves made while the live connection was down (code review 30 Dec, M2)", () => {
  it("load once it is back, so the next edit builds on them", async () => {
    const { api, store } = fakeApi({
      railway: drawing("railway", { stations: [] }, 4),
      depots: drawing("depots", { depots: [] }, 2),
    });
    const handlers: Record<string, (...a: unknown[]) => void> = {};
    const socket = {
      connected: true,
      on: (e: string, f: (...a: unknown[]) => void) => (handlers[e] = f),
      emit: vi.fn((event: string, _id: unknown, ack?: (r: unknown) => void) => {
        const versions = Object.fromEntries(Object.values(store).map((d) => [d.kind, d.version]));
        if (event === "join") ack?.({ ok: true, me: "s1", peers: [], versions });
      }),
      removeAllListeners: vi.fn(),
      disconnect: vi.fn(),
    };
    const connect = () => socket as never;
    const device = memoryDrafts();
    const h = renderHook(() => {
      const d = useDrawings(api, "p1", true, device);
      useLive("p1", true, () => {}, connect, d.serverVersions);
      return d;
    });
    await waitFor(() => expect(h.result.current.loaded).toBe(true));
    const calls = api.drawings.mock.calls.length;
    act(() => handlers.connect!());
    expect(api.drawings.mock.calls.length).toBe(calls);

    act(() => handlers.disconnect!());
    store.railway = drawing("railway", { stations: ["theirs"] }, 5);
    act(() => handlers.connect!());
    // No edits on the old drawing meanwhile.
    expect(h.result.current.catchingUp).toBe(true);
    await waitFor(() => expect(h.result.current.doc("railway")).toEqual({ stations: ["theirs"] }));
    // Only what changed was loaded.
    expect(api.drawings.mock.calls.slice(calls)).toEqual([["p1", "railway"]]);
    vi.useFakeTimers();
    act(() => h.result.current.set("railway", { stations: ["theirs", "mine"] }));
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(h.result.current.status).toBe("saved");
    expect(store.railway?.version).toBe(6);
  });

  it("told while the project still loads are loaded after it, and only when they are newer", async () => {
    const { api, store } = fakeApi({
      railway: drawing("railway", { stations: [] }, 4),
      depots: drawing("depots", { depots: [] }, 2),
    });
    let arrive = () => {};
    const old = { ...store };
    api.drawings.mockImplementationOnce(() => new Promise((ok) => (arrive = () => ok(old))));
    const h = renderHook(() => useDrawings(api, "p1", true, memoryDrafts()));
    await act(async () => {});
    store.railway = drawing("railway", { stations: [5] }, 5);
    act(() => h.result.current.serverVersions({ railway: 5, depots: 2, "not-a-kind": 7 }));
    expect(api.drawings).toHaveBeenCalledTimes(1);
    await act(async () => arrive());
    await waitFor(() => expect(h.result.current.doc("railway")).toEqual({ stations: [5] }));
    expect(api.drawings.mock.calls.slice(1)).toEqual([["p1", "railway"]]);
  });
});

describe("the live connection's chat pings", () => {
  it("counts each ping that the agents chat changed", () => {
    const handlers: Record<string, (...a: unknown[]) => void> = {};
    const socket = {
      connected: true,
      on: (e: string, f: (...a: unknown[]) => void) => (handlers[e] = f),
      emit: vi.fn(),
      removeAllListeners: vi.fn(),
      disconnect: vi.fn(),
    };
    const connect = () => socket as never;
    const h = renderHook(() => useLive("p1", true, () => {}, connect));
    expect(h.result.current.chatPing).toBe(0);
    act(() => handlers.chat!());
    act(() => handlers.chat!());
    expect(h.result.current.chatPing).toBe(2);
  });
});

describe("the live connection's change pings", () => {
  it("also calls a listener that asks for it when the connection comes back, as pings sent meanwhile are lost", () => {
    const handlers: Record<string, (...a: unknown[]) => void> = {};
    const socket = {
      connected: false,
      on: (e: string, f: (...a: unknown[]) => void) => (handlers[e] = f),
      emit: vi.fn((event: string, _id: unknown, ack?: (r: unknown) => void) => {
        if (event === "join") ack?.({ ok: true, me: "s1", peers: [] });
      }),
      removeAllListeners: vi.fn(),
      disconnect: vi.fn(),
    };
    const area = vi.fn();
    const pingsOnly = vi.fn();
    const stopArea = onLiveChange("area", area, { whenUp: true });
    const stopPings = onLiveChange("area", pingsOnly);
    const connect = () => socket as never;
    const h = renderHook(() => useLive("p1", true, () => {}, connect));
    act(() => handlers.connect!());
    expect(area).toHaveBeenCalledTimes(1);
    act(() => handlers.area!());
    expect(area).toHaveBeenCalledTimes(2);
    expect(pingsOnly).toHaveBeenCalledTimes(1);
    // Down, then back: the ping sent meanwhile is made up for by one more call.
    act(() => handlers.disconnect!());
    expect(area).toHaveBeenCalledTimes(2);
    act(() => handlers.connect!());
    expect(area).toHaveBeenCalledTimes(3);
    expect(pingsOnly).toHaveBeenCalledTimes(1);
    stopArea();
    stopPings();
    h.unmount();
  });
});
