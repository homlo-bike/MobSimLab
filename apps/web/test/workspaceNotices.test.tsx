import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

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
import { App } from "../src/App";
import { noteSource } from "../src/geodata/projectData";
import { loadMessages } from "../src/i18n/messages";
import type { Project } from "../src/projects/api";
import type { Me } from "../src/session/api";

// Safety tests for the parts of Workspace.tsx that its second refactoring pass moves: the console notices, the
// version preview and the tab bar. They pin what the page does today, through the whole app.

const owner: Me = {
  instance: { mode: "open", name: "MobSimLab" },
  signInAvailable: true,
  user: { id: "u1", role: "owner", email: "alice@example.org", displayName: "Alice Smith", preferences: {} },
  csrfToken: "csrf-123",
};
const P1 = "11111111-1111-4111-8111-111111111111";
const lakeside: Project = {
  id: P1,
  name: "Lakeside network",
  description: "",
  areaName: "Lakeside",
  modes: ["tram"],
  myRole: "owner",
  viaPublic: false,
  owner: { id: "u1", displayName: "Alice Smith" },
  memberCount: 1,
  visibility: "private",
  createdAt: "2026-11-01T10:00:00Z",
  updatedAt: "2026-11-01T10:00:00Z",
  archivedAt: null,
};

interface Call {
  url: string;
  method: string;
}

type Answer = (url: string, method: string) => Response | undefined;

/** Purpose: stub fetch with a small fake API for one owned project; `answer` replies first. Returns the calls. */
function stubApi(answer: Answer = () => undefined) {
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      calls.push({ url, method });
      const reply = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
      const own = answer(url, method);
      if (own) return own;
      if (url === "/api/auth/me") return reply(owner);
      if (url.startsWith("/api/projects?")) return reply({ projects: [] });
      if (method === "GET" && url === "/api/projects") return reply({ projects: [lakeside] });
      if (method === "GET" && url === `/api/projects/${P1}`) return reply({ project: lakeside });
      if (method === "GET" && url === `/api/projects/${P1}/drawings`) return reply({ drawings: {} });
      return reply({ ok: true });
    }),
  );
  return calls;
}

const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });

/** Purpose: open the project on a tab, as a link would. */
function open(tab: string) {
  window.history.replaceState(null, "", `/projects/${P1}/${tab}`);
  render(<App />);
}

beforeAll(async () => {
  await Promise.all([
    loadMessages("en"),
    import("../src/workspace/Workspace"),
    import("../src/features/schematic/Schematic"),
  ]);
}, 120_000);
beforeEach(() => {
  vi.spyOn(navigator, "languages", "get").mockImplementation(() => ["en-GB", "en"]);
  window.localStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.history.replaceState(null, "", "/");
});

describe("workspace console notices", () => {
  it("says when the drawings did not load and loads them again on Try again", async () => {
    let failing = true;
    const calls = stubApi((url, method) =>
      failing && method === "GET" && url === `/api/projects/${P1}/drawings`
        ? json({ message: "database away" }, 503)
        : undefined,
    );
    open("schematic");
    const log = await screen.findByRole("log", {}, { timeout: 5000 });
    await waitFor(() => expect(log.textContent).toMatch(/The project's drawings did not load/), {
      timeout: 5000,
    });
    const loads = () => calls.filter((c) => c.method === "GET" && c.url === `/api/projects/${P1}/drawings`);
    const before = loads().length;
    failing = false;
    fireEvent.click(within(log).getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(loads().length).toBeGreaterThan(before));
    // The line stays in the console's log, without its button.
    await waitFor(() => expect(within(log).queryByRole("button", { name: "Try again" })).toBeNull());
  });

  it("says when map data was read live, leads to Map data and hides until more is read", async () => {
    stubApi();
    open("schematic");
    const log = await screen.findByRole("log", {}, { timeout: 5000 });
    // The tools note each map data answer that came live, outside the project's imports.
    const live = () => {
      const res = new Response("{}", { headers: { "X-MSL-Data-Source": "live" } });
      act(() => noteSource(res));
    };
    const importButton = () => within(log).queryByRole("button", { name: "Import map data" });
    live();
    await waitFor(() =>
      expect(log.textContent).toMatch(/No map data is imported for this project yet: 1 map tiles/),
    );
    fireEvent.click(within(log).getByRole("button", { name: "Hide" }));
    await waitFor(() => expect(importButton()).toBeNull());
    // More read live shows it again.
    live();
    await waitFor(() => expect(log.textContent).toMatch(/2 map tiles/));
    fireEvent.click(importButton()!);
    await waitFor(() => expect(window.location.pathname).toBe(`/projects/${P1}/preferences`));
    // On Project preferences the note has no way there, only Hide.
    await waitFor(() =>
      expect(within(screen.getByRole("log")).queryByRole("button", { name: "Import map data" })).toBeNull(),
    );
    expect(within(screen.getByRole("log")).getByRole("button", { name: "Hide" })).toBeTruthy();
  });

  it("asks to choose a summary agent when agents take part and none keeps the summary", async () => {
    stubApi((url) =>
      url.startsWith(`/api/projects/${P1}/agent-chat`)
        ? json({
            messages: [],
            agents: [],
            participants: {
              people: [],
              agents: [{ id: "s1", name: "Rail agent", personName: "Alice Smith" }],
            },
            summaryKeptBy: null,
            hasOlder: false,
            changes: [],
            now: "2026-12-28T10:00:00Z",
          })
        : undefined,
    );
    open("schematic");
    const log = await screen.findByRole("log", {}, { timeout: 5000 });
    await waitFor(() => expect(log.textContent).toMatch(/No summary agent chosen/), { timeout: 5000 });
    fireEvent.click(within(log).getByRole("button", { name: "Choose" }));
    await waitFor(() => expect(window.location.pathname).toBe(`/projects/${P1}/preferences`));
  });

  it("says nothing of a summary agent while one keeps the summary", async () => {
    const calls = stubApi((url) =>
      url.startsWith(`/api/projects/${P1}/agent-chat`)
        ? json({
            messages: [],
            agents: [],
            participants: {
              people: [],
              agents: [{ id: "s1", name: "Rail agent", personName: "Alice Smith" }],
            },
            summaryKeptBy: "s1",
            hasOlder: false,
            changes: [],
            now: "2026-12-28T10:00:00Z",
          })
        : undefined,
    );
    open("schematic");
    const log = await screen.findByRole("log", {}, { timeout: 5000 });
    await waitFor(() =>
      expect(calls.some((c) => c.url.startsWith(`/api/projects/${P1}/agent-chat`))).toBe(true),
    );
    expect(log.textContent).not.toMatch(/No summary agent chosen/);
  });
});

describe("workspace version preview", () => {
  const versions = {
    parts: [{ kind: "railway", versions: 2 }],
    current: 2,
    versions: [
      {
        version: 2,
        savedAt: "2026-12-01T10:00:00Z",
        savedBy: null,
        agent: null,
        restoredFrom: null,
        stats: null,
      },
      {
        version: 1,
        savedAt: "2026-11-30T10:00:00Z",
        savedBy: null,
        agent: null,
        restoredFrom: null,
        stats: null,
      },
    ],
    more: false,
  };

  it("previews an earlier railway version from a tab without a map on the map, and goes back or closes", async () => {
    stubApi((url) => {
      if (url.startsWith(`/api/projects/${P1}/drawings/railway/versions/1/preview`))
        return json({ preview: { type: "FeatureCollection", features: [] } });
      if (url.startsWith(`/api/projects/${P1}/drawings/`) && url.includes("/versions")) return json(versions);
      return undefined;
    });
    open("schematic");
    fireEvent.click(await screen.findByRole("button", { name: /history/i }, { timeout: 5000 }));
    const dialog = await screen.findByRole("dialog");
    await within(dialog).findByText("Version 1");
    fireEvent.click(within(dialog).getAllByRole("button", { name: "Preview on map" }).at(-1)!);
    // The panel closes, and a tab without a map gives way to one with a map (Create on a computer).
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(window.location.pathname).toBe(`/projects/${P1}/create`));
    const log = screen.getByRole("log");
    await waitFor(() => expect(log.textContent).toMatch(/Showing version 1 from .* on the map in purple/));
    fireEvent.click(within(log).getByRole("button", { name: "Back to history" }));
    expect(await screen.findByRole("dialog")).toBeTruthy();
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    fireEvent.click(within(screen.getByRole("log")).getByRole("button", { name: "Close preview" }));
    await waitFor(() =>
      expect(within(screen.getByRole("log")).queryByRole("button", { name: "Close preview" })).toBeNull(),
    );
  });
});

describe("workspace tab bar", () => {
  it("shows Sim Lab as the open tab while the story is shown", async () => {
    stubApi();
    open("story");
    const nav = (await screen.findAllByRole("navigation", { name: "Project" }, { timeout: 5000 }))[0]!;
    const current = within(nav)
      .getAllByRole("link")
      .filter((a) => a.getAttribute("aria-current") === "page");
    expect(current.map((a) => a.textContent)).toEqual(["Sim Lab"]);
  });
});
