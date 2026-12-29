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

// The area window draws on a map, which does not load here: a stand-in saves one polygon.
vi.mock("../src/features/area/AreaWindow", async (original) => ({
  ...(await original<typeof import("../src/features/area/AreaWindow")>()),
  AreaWindow: ({ onSave }: { onSave: (ps: unknown[], download: boolean) => void }) => (
    <button
      type="button"
      onClick={() =>
        onSave(
          [
            {
              id: "a1",
              name: "Riverside",
              detail: "full",
              ring: [
                [7, 50],
                [7.1, 50],
                [7.1, 50.1],
                [7, 50],
              ],
            },
          ],
          true,
        )
      }
    >
      Save test area
    </button>
  ),
}));
import { App } from "../src/App";
import { loadMessages, MESSAGE_LANGUAGES, MESSAGES_EN } from "../src/i18n/messages";
import { LANGUAGES, resolveLanguage, translatePlural } from "../src/i18n/i18n";
import { DEFAULT_BASEMAP } from "../src/map/basemaps";
import type { Project } from "../src/projects/api";
import { calculatedKey } from "../src/projects/calculatedDoc";
import { forgetAnswers, rememberAnswer } from "../src/projects/keptAnswers";
import type { Me } from "../src/session/api";
import { APP_BUILD, APP_VERSION, sourceUrl } from "../src/shell/about";
import { parseRoute, routePath } from "../src/shell/route";
import { resetStaleToken, watchStaleToken } from "../src/session/staleToken";
import { wantPopulation } from "../src/workspace/linkFocus";

const signedOut: Me = { instance: { mode: "open", name: "MobSimLab" }, signInAvailable: true };
const owner: Me = {
  ...signedOut,
  user: { id: "u1", role: "owner", email: "alice@example.org", displayName: "Alice Smith", preferences: {} },
  csrfToken: "csrf-123",
};
const plainUser: Me = { ...owner, user: { ...owner.user!, role: "user" } };

const P1 = "11111111-1111-4111-8111-111111111111";
const P2 = "22222222-2222-4222-8222-222222222222";
const P3 = "33333333-3333-4333-8333-333333333333";
const NEW = "44444444-4444-4444-8444-444444444444";
const P4 = "55555555-5555-4555-8555-555555555555";
const project = (
  id: string,
  name: string,
  myRole: Project["myRole"],
  extra: Partial<Project> = {},
): Project => ({
  id,
  name,
  description: "",
  areaName: "Lakeside",
  modes: ["tram"],
  myRole,
  viaPublic: false,
  owner: {
    id: myRole === "owner" ? "u1" : "u2",
    displayName: myRole === "owner" ? "Alice Smith" : "Ana Kovač",
  },
  memberCount: myRole === "owner" ? 1 : 3,
  visibility: "private",
  createdAt: "2026-11-01T10:00:00Z",
  updatedAt: new Date(Date.now() - 12 * 60_000).toISOString(),
  archivedAt: null,
  ...extra,
});
const projects = [
  project(P1, "Lakeside network", "owner"),
  project(P2, "Regional rail 2035", "editor"),
  project(P3, "City-wide 2030", "viewer"),
];

interface Call {
  url: string;
  method: string;
  body: unknown;
  headers: Record<string, string>;
}

/** Purpose: stub fetch with a small fake API; returns the recorded calls. */
function stubApi(me: Me | Me[], overrides: Record<string, unknown> = {}) {
  const calls: Call[] = [];
  const mes = Array.isArray(me) ? me : [me];
  let i = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL, init?: RequestInit) => {
      // The engines' WebAssembly is fetched by URL object, so the calls keep the address as text.
      const url = String(input);
      const method = init?.method ?? "GET";
      const body = typeof init?.body === "string" ? JSON.parse(init.body) : (init?.body ?? undefined);
      calls.push({ url, method, body, headers: (init?.headers as Record<string, string>) ?? {} });
      const key = `${method} ${url}`;
      const reply = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
      if (key in overrides) return reply(overrides[key]);
      if (url === "/api/auth/me") return reply(mes[Math.min(i++, mes.length - 1)]);
      if (key === "GET /api/projects") return reply({ projects });
      if (key === "GET /api/projects?archived=true") return reply({ projects: [] });
      if (key === "GET /api/projects?public=true") return reply({ projects: [] });
      if (key === "POST /api/projects")
        return reply(
          {
            project: project(NEW, (body as { name: string }).name, "owner", {
              areaName: null,
              modes: (body as { modes: string[] }).modes,
            }),
          },
          201,
        );
      const one = /^\/api\/projects\/([0-9a-f-]{36})$/.exec(url);
      if (one && method === "GET") {
        const p = [
          ...projects,
          project(NEW, "Riverside tram study", "owner", { areaName: null, modes: ["bus", "tram", "metro"] }),
        ].find((x) => x.id === one[1]);
        return p ? reply({ project: p }) : reply({ message: "project not found" }, 404);
      }
      if (key === "PUT /api/auth/preferences") return reply({ preferences: body });
      return reply({ ok: true });
    }),
  );
  return calls;
}

// The app downloads each language and each screen when first shown. Load them once up front, so a slow first
// compile on a CI runner does not use up the time the tests give a screen to appear.
beforeAll(async () => {
  await Promise.all([
    ...MESSAGE_LANGUAGES.map(loadMessages),
    import("../src/workspace/Workspace"),
    import("../src/features/appraisal/AppraisalSection"),
    import("../src/features/benefits/BenefitTables"),
    import("../src/features/benefits/RegionEditor"),
    import("../src/features/sim-lab/SimLabTest"),
    import("../src/features/cargo-bike/CargoBikeTab"),
    import("../src/features/costs/CostTables"),
    import("../src/features/demand/DemandSection"),
    import("../src/features/demand/ZoneEditor"),
    import("../src/features/depots/DepotEditor"),
    import("../src/features/fares/FareTables"),
    import("../src/features/journey-planner/JourneyPlanner"),
    import("../src/features/noise/NoiseMap"),
    import("../src/features/population/PopulationPanel"),
    import("../src/features/railways/RailwayEditor"),
    import("../src/features/schematic/Schematic"),
    import("../src/features/street-lines/StreetLineEditor"),
    import("../src/features/street-setup/StreetSetupEditor"),
    import("../src/features/tables/NetworkTables"),
    import("../src/features/tables/Scenarios"),
    import("../src/features/timetables/TimetableTables"),
    import("../src/features/walk/WalkAnalysis"),
    import("../src/kits/SpanLineEditor"),
    import("../src/kits/WaterRouteEditor"),
    import("../src/kits/ZoneEditor"),
    import("../src/workspace/ProjectPreferences"),
    import("../src/admin/AdminPanel"),
    import("../src/agents/AgentsPanel"),
    import("../src/agents/ConsentPage"),
    import("../src/setup/SetupPanel"),
  ]);
}, 120_000);

let languages: string[] = ["en-GB", "en"];
beforeEach(() => {
  languages = ["en-GB", "en"];
  vi.spyOn(navigator, "languages", "get").mockImplementation(() => languages);
  window.localStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.history.replaceState(null, "", "/");
  document.documentElement.className = "";
});

describe("sign-in page", () => {
  it("offers OpenID Connect sign-in and explains a refused sign-in", async () => {
    stubApi(signedOut);
    window.history.replaceState(null, "", "/?signin=pending_approval");
    render(<App />);
    const link = await screen.findByRole("link", { name: /Continue with your organisation account/ });
    expect(link.getAttribute("href")).toBe("/api/auth/login");
    expect(screen.getByRole("status").textContent).toMatch(/waiting for an administrator/);
  });

  it("follows the browser language and lets the person pick another", async () => {
    languages = ["de-AT", "en"];
    stubApi(signedOut);
    render(<App />);
    expect(await screen.findByRole("heading", { name: "Anmelden" })).toBeTruthy();
    await waitFor(() => expect(document.documentElement.lang).toBe("de"));
    fireEvent.click(screen.getByRole("button", { name: /Deutsch \(vom Gerät\)/ }));
    // The menu says translations are machine-made and links to the message files on GitHub.
    expect(screen.getByRole("link", { name: /Übersetzungen zu verbessern/ }).getAttribute("href")).toMatch(
      /^https:\/\/github\.com\/homlo-bike\/MobSimLab\/.*i18n$/,
    );
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Français" }));
    expect(await screen.findByRole("heading", { name: "Se connecter" })).toBeTruthy();
    expect(window.localStorage.getItem("mobsimlab.language")).toBe("fr");
  });

  it("lays the page out right to left in Arabic and back again", async () => {
    languages = ["ar-EG", "en"];
    stubApi(signedOut);
    render(<App />);
    expect(await screen.findByRole("heading", { name: "تسجيل الدخول" })).toBeTruthy();
    await waitFor(() => expect(document.documentElement.lang).toBe("ar"));
    expect(document.documentElement.dir).toBe("rtl");
    fireEvent.click(screen.getByRole("button", { name: /العربية \(من الجهاز\)/ }));
    fireEvent.click(screen.getByRole("menuitemradio", { name: "中文（简体）" }));
    expect(await screen.findByRole("heading", { name: "登录" })).toBeTruthy();
    await waitFor(() => expect(document.documentElement.dir).toBe("ltr"));
  });

  it("opens the About dialog with the version, licence and source link", async () => {
    stubApi(signedOut);
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "About" }));
    const dlg = screen.getByRole("dialog", { name: "About MobSimLab" });
    expect(within(dlg).getByText(/GNU AGPL-3.0/)).toBeTruthy();
    // The version Vite worked out for this checkout: the package's 0.1.0, or from `git describe` once the
    // release tags are fetched (apps/api/src/shared/buildVersion.ts), so the test passes in either.
    expect(APP_VERSION).toMatch(/^\d+\.\d+\.\d+/);
    expect(within(dlg).getByText(APP_VERSION, { exact: false }).textContent).toContain(`build ${APP_BUILD}`);
    // The source of this build: its commit or tag (sourceUrl, tested in aboutSource.test.ts).
    expect(within(dlg).getByRole("link", { name: "Source on GitHub" }).getAttribute("href")).toBe(
      sourceUrl(APP_VERSION, APP_BUILD),
    );
  });
});

describe("projects home", () => {
  it("groups own, shared and view-only projects", async () => {
    stubApi(owner);
    render(<App />);
    const mine = await screen.findByRole("region", { name: "My projects" });
    expect(within(mine).getByText("Lakeside network")).toBeTruthy();
    expect(
      within(screen.getByRole("region", { name: "Shared with me · you can edit" })).getByText(
        "Regional rail 2035",
      ),
    ).toBeTruthy();
    expect(
      within(screen.getByRole("region", { name: "View only" })).getByText("City-wide 2030"),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: "View only · 1" }));
    expect(screen.queryByText("Lakeside network")).toBeNull();
  });

  it("opens the project menu by right-click, with actions by role", async () => {
    stubApi(owner);
    render(<App />);
    fireEvent.contextMenu(await screen.findByText("Lakeside network"));
    const menu = screen.getByRole("menu", { name: "Actions for Lakeside network" });
    const items = within(menu)
      .getAllByRole("menuitem")
      .map((b) => b.textContent);
    expect(items).toEqual([
      "Open",
      "Rename",
      "Share",
      "Duplicate",
      "Save as .mslab file",
      "Archive",
      "Delete…",
    ]);
    fireEvent.keyDown(menu, { key: "Escape" });
    fireEvent.click(screen.getByRole("button", { name: "Actions for City-wide 2030" }));
    const viewer = screen.getByRole("menu", { name: "Actions for City-wide 2030" });
    expect(
      within(viewer)
        .getAllByRole("menuitem")
        .map((b) => b.textContent),
    ).toEqual(["Open", "Manage access", "Duplicate", "Save as .mslab file"]);
  });

  it("saves a project as a .mslab file, with its runs when asked", async () => {
    const calls = stubApi(owner);
    const fetchStub = globalThis.fetch;
    const job = "0b7c3a52-7f6e-4d1a-9c55-2f0d3c9d4e11";
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        if (url === `/api/projects/${P1}/mslab?runs=true`) {
          calls.push({
            url,
            method: "GET",
            body: undefined,
            headers: (init?.headers as Record<string, string>) ?? {},
          });
          return new Response(JSON.stringify({ job }), { status: 202 });
        }
        if (url === `/api/projects/${P1}/mslab/jobs/${job}`)
          return new Response(JSON.stringify({ state: "done", bytes: 1234, fileName: "lakeside.mslab" }));
        return fetchStub(url, init);
      }),
    );
    render(<App />);
    fireEvent.contextMenu(await screen.findByText("Lakeside network"));
    fireEvent.click(screen.getByRole("menuitem", { name: "Save as .mslab file" }));
    const dlg = screen.getByRole("dialog", { name: "Save as .mslab file" });
    fireEvent.click(within(dlg).getByLabelText(/Include saved simulation runs/));
    const clicked: HTMLAnchorElement[] = [];
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      clicked.push(this);
    });
    fireEvent.click(within(dlg).getByRole("button", { name: "Save file" }));
    // While the file is made, the dialog says so and a click beside it does not close it.
    expect(within(dlg).getByRole("status").textContent).toBe("Saving the file…");
    fireEvent.keyDown(dlg, { key: "Escape" });
    expect(screen.getByRole("dialog", { name: "Save as .mslab file" })).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Save as .mslab file" })).toBeNull(), {
      timeout: 5000,
    });
    click.mockRestore();
    const asked = calls.find((c) => c.url.includes("/mslab?"));
    expect(asked?.headers.Prefer).toBe("respond-async");
    expect(clicked.map((a) => [a.getAttribute("href"), a.hasAttribute("download")])).toEqual([
      [`/api/projects/${P1}/mslab/jobs/${job}/file`, true],
    ]);
  });

  it("cancels the save on the server when Cancel is pressed while the file is made", async () => {
    stubApi(owner, {});
    const fetchOk = globalThis.fetch;
    const job = "5d1e8f02-3a4b-4c6d-8e9f-0a1b2c3d4e5f";
    const sent: { url: string; method: string }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        if (/\/mslab(\?|$)/.test(url)) return new Response(JSON.stringify({ job }), { status: 202 });
        if (url.includes("/mslab/jobs/")) {
          sent.push({ url, method: init?.method ?? "GET" });
          return init?.method === "DELETE"
            ? new Response(null, { status: 204 })
            : new Response(JSON.stringify({ state: "running", seconds: 1 }));
        }
        return fetchOk(url, init);
      }),
    );
    render(<App />);
    fireEvent.contextMenu(await screen.findByText("Lakeside network"));
    fireEvent.click(screen.getByRole("menuitem", { name: "Save as .mslab file" }));
    const dlg = screen.getByRole("dialog", { name: "Save as .mslab file" });
    fireEvent.click(within(dlg).getByRole("button", { name: "Save file" }));
    await waitFor(() => expect(sent.length).toBeGreaterThan(0), { timeout: 5000 });
    fireEvent.click(within(dlg).getByRole("button", { name: "Cancel" }));
    await waitFor(() =>
      expect(sent).toContainEqual({ url: `/api/projects/${P1}/mslab/jobs/${job}`, method: "DELETE" }),
    );
    expect(screen.queryByRole("dialog", { name: "Save as .mslab file" })).toBeNull();
  });

  it("keeps the save dialog open with the server's reason when the file cannot be made", async () => {
    stubApi(owner, {});
    const fetchOk = globalThis.fetch;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) =>
        /\/mslab(\?|$)/.test(url)
          ? new Response(
              JSON.stringify({
                statusCode: 502,
                message: "OpenStreetMap is unavailable right now, so the map data cannot be saved",
              }),
              { status: 502 },
            )
          : fetchOk(url, init),
      ),
    );
    render(<App />);
    fireEvent.contextMenu(await screen.findByText("Lakeside network"));
    fireEvent.click(screen.getByRole("menuitem", { name: "Save as .mslab file" }));
    const dlg = screen.getByRole("dialog", { name: "Save as .mslab file" });
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    fireEvent.click(within(dlg).getByRole("button", { name: "Save file" }));
    expect((await within(dlg).findByRole("alert")).textContent?.startsWith("Not saved: ")).toBe(true);
    expect(click).not.toHaveBeenCalled();
    click.mockRestore();
    // The dialog stays, and the planner can try again.
    expect((within(dlg).getByRole("button", { name: "Save file" }) as HTMLButtonElement).disabled).toBe(
      false,
    );
  });

  it("opens a .mslab file as a new project and says what was left out", async () => {
    const calls = stubApi(owner, {
      "POST /api/projects/import": {
        project: project(NEW, "Lakeside tram", "owner"),
        skipped: ["plugin com.example.missing 1.0.0: not installed on this MobSimLab"],
      },
    });
    const { container } = render(<App />);
    await screen.findByText("Lakeside network");
    const input = container.querySelector<HTMLInputElement>('input[type="file"][accept=".mslab"]')!;
    const file = new File([new Uint8Array([0x50, 0x4b, 3, 4])], "lakeside.mslab");
    fireEvent.change(input, { target: { files: [file] } });
    expect(
      await screen.findByText(
        "Opened “Lakeside tram” as a new project. Left out: plugin com.example.missing 1.0.0: not installed on this MobSimLab",
      ),
    ).toBeTruthy();
    const call = calls.find((c) => c.url === "/api/projects/import")!;
    expect(call.method).toBe("POST");
    expect(call.body).toBe(file);
    expect(call.headers["Content-Type"]).toBe("application/octet-stream");
    expect(call.headers["X-CSRF-Token"]).toBe("csrf-123");
    expect(
      within(screen.getByRole("region", { name: "My projects" })).getByText("Lakeside tram"),
    ).toBeTruthy();
  });

  it("offers the data an opened file did not bring, and downloads none of it by itself", async () => {
    const row = (id: string, items: number) => ({ id, bytes: items * 1000, items, at: null, sources: [] });
    const calls = stubApi(owner, {
      "POST /api/projects/import": {
        project: project(NEW, "Lakeside tram", "owner"),
        skipped: [],
        // The map extract came in the file; its import is still running.
        queued: ["osm"],
      },
      [`GET /api/projects/${NEW}/mslab/contents`]: {
        rows: [row("osm", 0), row("elevation", 0), row("population", 0), row("facts", 2), row("economy", 3)],
      },
    });
    const { container } = render(<App />);
    await screen.findByText("Lakeside network");
    const input = container.querySelector<HTMLInputElement>('input[type="file"][accept=".mslab"]')!;
    fireEvent.change(input, {
      target: { files: [new File([new Uint8Array([0x50, 0x4b, 3, 4])], "l.mslab")] },
    });
    const dlg = await screen.findByRole("dialog", { name: "Data the file did not bring" });
    expect(
      within(dlg)
        .getAllByRole("listitem")
        .map((li) => li.firstChild?.textContent),
    ).toEqual(["Elevation", "Population"]);
    // Only the file was sent and the list read: nothing was asked to download.
    expect(calls.filter((c) => c.method !== "GET").map((c) => c.url)).toEqual(["/api/projects/import"]);
    fireEvent.click(within(dlg).getByRole("button", { name: "Download Elevation" }));
    // Elevation is imported under Project preferences, Map data.
    expect(window.location.pathname).toBe(`/projects/${NEW}/preferences`);
  });

  it("lists public projects on their own shelf, read-only", async () => {
    const open = project(P4, "Harbour ferries", "viewer", { viaPublic: true, visibility: "public" });
    stubApi(owner, { "GET /api/projects?public=true": { projects: [open] } });
    render(<App />);
    const shelf = await screen.findByRole("region", { name: "Public projects" });
    expect(within(shelf).getByText("Harbour ferries")).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Public projects · 1" })).toBeTruthy();
    // Not a member: no copy and no look at who has access.
    fireEvent.click(screen.getByRole("button", { name: "Actions for Harbour ferries" }));
    const menu = screen.getByRole("menu", { name: "Actions for Harbour ferries" });
    expect(
      within(menu)
        .getAllByRole("menuitem")
        .map((b) => b.textContent),
    ).toEqual(["Open"]);
  });

  it("makes a project public only after the licence notice, and private again", async () => {
    const calls = stubApi(owner, {
      [`GET /api/projects/${P1}/members`]: {
        members: [{ userId: "u1", displayName: "Alice Smith", email: "alice@example.org", role: "owner" }],
      },
      [`PUT /api/projects/${P1}/visibility`]: {
        project: project(P1, "Lakeside network", "owner", { visibility: "public" }),
      },
    });
    render(<App />);
    fireEvent.contextMenu(await screen.findByText("Lakeside network"));
    fireEvent.click(screen.getByRole("menuitem", { name: "Share" }));
    const dlg = screen.getByRole("dialog", { name: "Share “Lakeside network”" });
    expect(within(dlg).getByText("Private: only the people above can open it")).toBeTruthy();
    fireEvent.click(within(dlg).getByRole("button", { name: "Make public" }));
    const notice = within(dlg).getByRole("group", { name: "Before you make it public" });
    expect(notice.textContent).toMatch(/Open Database License \(ODbL\)/);
    expect(calls.some((c) => c.url.endsWith("/visibility"))).toBe(false);
    fireEvent.click(within(notice).getByRole("button", { name: "I understand, make it public" }));
    expect(await within(dlg).findByRole("button", { name: "Make private" })).toBeTruthy();
    expect(calls.find((c) => c.url === `/api/projects/${P1}/visibility`)?.body).toEqual({
      visibility: "public",
      licenceAccepted: true,
    });
    expect(within(dlg).getByText(/anyone signed in to this MobSimLab can find it/)).toBeTruthy();
  });

  it("deletes only after the name is typed", async () => {
    const calls = stubApi(owner);
    render(<App />);
    fireEvent.contextMenu(await screen.findByText("Lakeside network"));
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete…" }));
    const dlg = screen.getByRole("dialog", { name: "Delete “Lakeside network”?" });
    const del = within(dlg).getByRole("button", { name: "Delete" });
    expect((del as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(within(dlg).getByLabelText("Type the project name to confirm"), {
      target: { value: "Lakeside network" },
    });
    fireEvent.click(del);
    await waitFor(() =>
      expect(calls.some((c) => c.method === "DELETE" && c.url === `/api/projects/${P1}`)).toBe(true),
    );
    const call = calls.find((c) => c.method === "DELETE");
    expect(call?.body).toEqual({ confirmName: "Lakeside network" });
    expect(call?.headers["X-CSRF-Token"]).toBe("csrf-123");
    expect(await screen.findByText("Moved Lakeside network to the bin.")).toBeTruthy();
  });

  it("creates a project and opens its Create tab with no tool picked yet", async () => {
    const calls = stubApi(owner);
    render(<App />);
    fireEvent.click((await screen.findAllByRole("button", { name: "New project" }))[0]!);
    const dlg = screen.getByRole("dialog", { name: "New project" });
    fireEvent.change(within(dlg).getByLabelText("Project name"), {
      target: { value: "Riverside tram study" },
    });
    fireEvent.click(within(dlg).getByRole("button", { name: "Metro" }));
    // A new project follows the drawing unless the planner draws its area now; then it needs the area first.
    fireEvent.click(within(dlg).getByRole("radio", { name: /Draw area now/ }));
    const create = within(dlg).getByRole("button", { name: "Create and open" }) as HTMLButtonElement;
    expect(create.disabled).toBe(true);
    expect(within(dlg).getByText(/A project needs an area before it is created/)).toBeTruthy();
    fireEvent.click(within(dlg).getByRole("button", { name: /Select area/ }));
    // The area window loads with the map only when it is opened.
    fireEvent.click(await screen.findByRole("button", { name: "Save test area" }));
    await waitFor(() => expect(create.disabled).toBe(false));
    fireEvent.click(create);
    expect(await screen.findByText("Choose what to draw to start.")).toBeTruthy();
    expect(screen.queryByText("What do you want to build first?")).toBeNull();
    expect(window.location.pathname).toBe(`/projects/${NEW}/create`);
    expect(calls.find((c) => c.method === "POST" && c.url === "/api/projects")?.body).toEqual({
      name: "Riverside tram study",
      areaName: "Riverside",
      modes: ["bus", "tram", "metro"],
    });
    expect(
      calls.find((c) => c.method === "PUT" && c.url === `/api/projects/${NEW}/area`)?.body,
    ).toMatchObject({
      import: true,
    });
    fireEvent.click(screen.getByRole("tab", { name: "Street route" }));
    // The line tools are buttons on the map (none here, where the map does not load); the side panel opens.
    expect(await screen.findByRole("complementary", { name: "Street route" })).toBeTruthy();
  });

  it("opens a project created on a phone on Sim Lab, as phones have no Create", async () => {
    const matchMedia = window.matchMedia;
    window.matchMedia = ((q: string) => ({
      matches: q === "(pointer: coarse)",
      media: q,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      onchange: null,
      dispatchEvent: () => false,
    })) as typeof window.matchMedia;
    vi.stubGlobal("screen", { width: 390, height: 844 });
    try {
      stubApi(owner);
      render(<App />);
      fireEvent.click((await screen.findAllByRole("button", { name: "New project" }))[0]!);
      const dlg = screen.getByRole("dialog", { name: "New project" });
      fireEvent.change(within(dlg).getByLabelText("Project name"), {
        target: { value: "Riverside tram study" },
      });
      fireEvent.click(within(dlg).getByRole("radio", { name: /Draw area now/ }));
      fireEvent.click(within(dlg).getByRole("button", { name: /Select area/ }));
      fireEvent.click(await screen.findByRole("button", { name: "Save test area" }));
      const create = within(dlg).getByRole("button", { name: "Create and open" }) as HTMLButtonElement;
      await waitFor(() => expect(create.disabled).toBe(false));
      fireEvent.click(create);
      await waitFor(() => expect(window.location.pathname).toBe(`/projects/${NEW}/simulator`));
      expect(window.location.search).toBe("");
      expect(screen.queryByRole("heading", { name: "Larger screen needed" })).toBeNull();
    } finally {
      window.matchMedia = matchMedia;
    }
  });

  it("sends Set project area in a new project's Create tab to Preferences, Project area", async () => {
    stubApi(owner, { [`GET /api/projects/${NEW}/drawings`]: { drawings: {} } });
    window.history.replaceState(null, "", `/projects/${NEW}/create?new=1`);
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Set project area" }, { timeout: 5000 }));
    await waitFor(() => expect(window.location.pathname).toBe(`/projects/${NEW}/preferences`));
    // Preferences opens on its Project area section.
    await waitFor(() =>
      expect([...document.querySelectorAll('[aria-current="true"]')].map((e) => e.textContent)).toContain(
        "Project area",
      ),
    );
    // Keyboard focus moves to the section's heading, not left on the button that is gone.
    await waitFor(() => expect(document.activeElement?.id).toBe("pp-area"));
  });

  it("keeps Viewers from creating projects", async () => {
    stubApi({ ...owner, user: { ...owner.user!, role: "viewer" } });
    render(<App />);
    await screen.findByText("Lakeside network");
    expect(screen.queryByRole("button", { name: "New project" })).toBeNull();
  });
});

describe("project workspace", () => {
  it("renames the project from its name in the top bar", async () => {
    const calls = stubApi(owner, {
      [`PATCH /api/projects/${P1}`]: { project: project(P1, "Lakeside BRT", "owner") },
    });
    window.history.replaceState(null, "", `/projects/${P1}/schematic`);
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: /^Rename project:/ }, { timeout: 5000 }));
    const field = screen.getByRole("textbox", { name: "Rename project" });
    fireEvent.change(field, { target: { value: "  Lakeside BRT " } });
    fireEvent.keyDown(field, { key: "Enter" });
    fireEvent.submit(field.closest("form")!);
    expect(await screen.findByRole("button", { name: /^Rename project:/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /^Rename project:/ }).textContent).toBe("Lakeside BRT");
    expect(calls.filter((c) => c.method === "PATCH").map((c) => c.body)).toEqual([{ name: "Lakeside BRT" }]);
  });

  it("puts the name back on Escape without saving", async () => {
    const calls = stubApi(owner);
    window.history.replaceState(null, "", `/projects/${P1}/schematic`);
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: /^Rename project:/ }, { timeout: 5000 }));
    const field = screen.getByRole("textbox", { name: "Rename project" });
    fireEvent.change(field, { target: { value: "Something else" } });
    fireEvent.keyDown(field, { key: "Escape" });
    expect(screen.getByRole("button", { name: /^Rename project:/ }).textContent).toBe("Lakeside network");
    expect(calls.some((c) => c.method === "PATCH")).toBe(false);
  });

  it("lets a viewer read the project's name but not change it", async () => {
    stubApi(owner);
    window.history.replaceState(null, "", `/projects/${P3}/schematic`);
    render(<App />);
    expect(await screen.findByText("City-wide 2030", {}, { timeout: 5000 })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Rename project:/ })).toBeNull();
  });

  it("opens an existing project on the Simulator tab and moves between tabs", async () => {
    stubApi(owner);
    render(<App />);
    fireEvent.click(await screen.findByText("Lakeside network"));
    expect(await screen.findByRole("tab", { name: "Journey time A → B" })).toBeTruthy();
    expect(window.location.pathname).toBe(`/projects/${P1}/simulator`);
    const nav = screen.getAllByRole("navigation", { name: "Project" })[0]!;
    expect(
      within(nav)
        .getAllByRole("link")
        .map((a) => a.textContent),
    ).toEqual(["Create", "GIS", "Sim Lab", "Tables", "Schematic", "Preferences", "E-mobility"]);
    fireEvent.click(within(nav).getByRole("link", { name: "Create" }));
    // The project plans trams only: Create offers the rail tools and no street route.
    expect(await screen.findByRole("complementary", { name: "Rail route" })).toBeTruthy();
    expect(screen.queryByRole("tab", { name: "Street route" })).toBeNull();
    expect(screen.queryByRole("toolbar", { name: "Street line tools" })).toBeNull();
    fireEvent.click(within(nav).getByRole("link", { name: "Tables" }));
    expect(screen.getByRole("region", { name: "Tables" })).toBeTruthy();
    // The tables come in groups, one shown at a time, chosen from a side panel like Project preferences; the open
    // group lists its sections, also one shown at a time.
    const tablesNav = await screen.findByRole("navigation", { name: "Tables" });
    const groups = within(tablesNav)
      .getAllByRole("button")
      .filter((b) => b.id.startsWith("tables-tab-"));
    expect(groups.map((x) => x.textContent)).toEqual([
      "Summary",
      "Timetables",
      "Costs",
      "Benefits",
      "Demand model",
      "Fare revenue",
      "Appraisal",
      "Compare scenarios",
    ]);
    const group = (name: string) => groups.find((b) => b.textContent === name)!;
    expect(group("Summary").getAttribute("aria-current")).toBe("true");
    const summaryParts = within(tablesNav).getAllByRole("list", { name: "Summary" })[0]!;
    expect(
      within(summaryParts)
        .getAllByRole("button")
        .map((x) => x.textContent),
    ).toEqual(["Overview", "Infrastructure quantities", "Service and fleet", "Energy and emissions"]);

    fireEvent.click(group("Costs"));
    expect(group("Costs").getAttribute("aria-current")).toBe("true");
    const costParts = within(tablesNav).getAllByRole("list", {
      name: "Costs",
    })[0]!;
    expect(
      within(costParts)
        .getAllByRole("button")
        .map((x) => x.textContent),
    ).toEqual(["Overview", "Construction by type", "Yearly operating cost", "Prices and unit costs"]);
    expect(within(costParts).getByRole("button", { name: "Overview" }).getAttribute("aria-current")).toBe(
      "true",
    );
    fireEvent.click(within(costParts).getByRole("button", { name: "Prices and unit costs" }));
    expect(
      within(costParts).getByRole("button", { name: "Prices and unit costs" }).getAttribute("aria-current"),
    ).toBe("true");
    expect(
      within(costParts).getByRole("button", { name: "Overview" }).getAttribute("aria-current"),
    ).toBeNull();

    fireEvent.click(group("Compare scenarios"));
    expect(group("Compare scenarios").getAttribute("aria-current")).toBe("true");
    expect((document.getElementById("tables-network") as HTMLElement).hidden).toBe(true);
    expect((document.getElementById("tables-scenarios") as HTMLElement).hidden).toBe(false);
  });

  it("shows view-only projects without the editing tools", async () => {
    stubApi(owner);
    window.history.replaceState(null, "", `/projects/${P3}/create`);
    render(<App />);
    expect(await screen.findByText(/You can look at this project but not change it/)).toBeTruthy();
    expect(screen.queryByRole("toolbar", { name: "Street line tools" })).toBeNull();
  });

  it("tells a Commenter they can comment, not only view", async () => {
    const P5 = "66666666-6666-4666-8666-666666666666";
    projects.push(project(P5, "Shared for comments", "commenter"));
    try {
      stubApi(owner);
      window.history.replaceState(null, "", `/projects/${P5}/create`);
      render(<App />);
      expect(
        await screen.findByText(/comment on its stations, tracks, lines and depots, but not change/),
      ).toBeTruthy();
      expect(screen.getAllByText("Can comment").length).toBeGreaterThan(0);
      expect(screen.queryByText(/You can look at this project but not change it/)).toBeNull();
    } finally {
      projects.pop();
    }
  });

  it("says when a project cannot be opened", async () => {
    stubApi(owner);
    window.history.replaceState(null, "", "/projects/99999999-9999-4999-8999-999999999999/simulator");
    render(<App />);
    expect(await screen.findByRole("heading", { name: "Project not found" })).toBeTruthy();
  });

  it("moves street setups kept in this browser into the project and shows that they are saved", async () => {
    const setups = [{ way: 42, bus_lane: true }];
    window.localStorage.setItem(`mobsimlab.streetSetups.${P1}`, JSON.stringify(setups));
    const calls = stubApi(owner, {
      [`GET /api/projects/${P1}/drawings`]: { drawings: {} },
      [`PUT /api/projects/${P1}/drawings/street-setups`]: {
        drawing: {
          kind: "street-setups",
          schemaVersion: 1,
          doc: setups,
          version: 1,
          updatedAt: "2026-11-03T10:00:00Z",
          updatedBy: { id: "u1", displayName: "Alice Smith" },
        },
      },
    });
    window.history.replaceState(null, "", `/projects/${P1}/schematic`);
    render(<App />);
    await waitFor(
      () =>
        expect(
          calls.find((c) => c.method === "PUT" && c.url.endsWith("/drawings/street-setups")),
        ).toBeTruthy(),
      { timeout: 3000 },
    );
    const put = calls.find((c) => c.url.endsWith("/drawings/street-setups"));
    expect(put?.body).toEqual({ doc: setups, baseVersion: null });
    expect(put?.headers["X-CSRF-Token"]).toBe("csrf-123");
    expect(window.localStorage.getItem(`mobsimlab.streetSetups.${P1}`)).toBeNull();
    expect((await screen.findByText(/^Saved at /)).getAttribute("role")).toBe("status");
  });

  it("reopens Create on the drawn railway after a reload, not on the chooser", async () => {
    const rail = {
      kind: "railway",
      schemaVersion: 1,
      doc: { mode: "tram", origin: [7, 50], stations: [{ id: 1 }], tracks: [], switches: [], signals: [] },
      version: 2,
      updatedAt: "2026-11-03T10:00:00Z",
      updatedBy: { id: "u1", displayName: "Alice Smith" },
    };
    stubApi(owner, { [`GET /api/projects/${P1}/drawings`]: { drawings: { railway: rail } } });
    // The address still says the project is new (a reload right after creating it).
    window.history.replaceState(null, "", `/projects/${P1}/create?new=1`);
    render(<App />);
    expect(await screen.findByRole("complementary", { name: "Rail route" })).toBeTruthy();
    expect(screen.queryByText("Choose what to draw to start.")).toBeNull();
  });

  it("asks which drawing to keep when someone else saved first", async () => {
    window.localStorage.setItem(`mobsimlab.streetSetups.${P1}`, JSON.stringify([{ way: 7 }]));
    const theirs = {
      kind: "street-setups",
      schemaVersion: 1,
      doc: [{ way: 8 }],
      version: 3,
      updatedAt: "2026-11-03T10:00:00Z",
      updatedBy: { id: "u2", displayName: "Ana Kovač" },
    };
    stubApi(owner, { [`GET /api/projects/${P1}/drawings`]: { drawings: {} } });
    const plain = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation(async (url, init) =>
      String(url).endsWith("/drawings/street-setups")
        ? new Response(JSON.stringify({ message: "someone else saved", current: theirs }), { status: 409 })
        : plain(url, init),
    );
    window.history.replaceState(null, "", `/projects/${P1}/schematic`);
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Use theirs" }, { timeout: 3000 }));
    expect(screen.getByRole("log").textContent).toMatch(
      /Ana Kovač saved the street setups while you were changing it/,
    );
    expect(screen.queryByRole("button", { name: "Use theirs" })).toBeNull();
    expect(screen.getByText(/^Saved at /)).toBeTruthy();
  });

  it("asks to reload the page once the server refuses its outdated security token", async () => {
    window.localStorage.setItem(`mobsimlab.streetSetups.${P1}`, JSON.stringify([{ way: 7 }]));
    stubApi(owner, { [`GET /api/projects/${P1}/drawings`]: { drawings: {} } });
    const plain = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation(async (url, init) =>
      String(url).endsWith("/drawings/street-setups")
        ? new Response(JSON.stringify({ statusCode: 403, message: "missing or invalid CSRF token" }), {
            status: 403,
          })
        : plain(url, init),
    );
    resetStaleToken();
    watchStaleToken();
    window.history.replaceState(null, "", `/projects/${P1}/schematic`);
    render(<App />);
    const alert = await screen.findByRole("alert", {}, { timeout: 3000 });
    expect(alert.textContent).toMatch(/no longer being saved because the server restarted/);
    expect(within(alert).getByRole("button", { name: "Reload page" })).toBeTruthy();
    resetStaleToken();
  });

  it("saves project preferences", async () => {
    const calls = stubApi(owner, {
      [`PATCH /api/projects/${P1}`]: { project: project(P1, "Lakeside 2030", "owner") },
    });
    window.history.replaceState(null, "", `/projects/${P1}/preferences`);
    render(<App />);
    const name = await screen.findByLabelText("Project name");
    fireEvent.change(name, { target: { value: "Lakeside 2030" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls.some((c) => c.method === "PATCH")).toBe(true));
    expect(calls.find((c) => c.method === "PATCH")?.body).toMatchObject({ name: "Lakeside 2030" });
  });

  it("says the results are out of date after a preference changed elsewhere, with the way to Sim Lab, whose Run works them out again", async () => {
    const prefs = {
      kind: "preferences",
      schemaVersion: 1,
      doc: { values: { "street.mixed_traffic_delay_share": 0.4 } },
      version: 1,
      updatedAt: "2026-11-08T10:00:00Z",
      updatedBy: { id: "u1", displayName: "Alice Smith" },
    };
    stubApi(owner, { [`GET /api/projects/${P1}/drawings`]: { drawings: { preferences: prefs } } });
    // The results were last worked out before the preference was changed.
    rememberAnswer(calculatedKey(P1, "others"), JSON.stringify({ pluginLines: {}, preferences: null }));
    try {
      // The Schematic is drawn from the lines as they are: the console says the results are out of date.
      window.history.replaceState(null, "", `/projects/${P1}/schematic`);
      render(<App />);
      // The whole workspace loads first, which can take more than a second on a busy CI runner.
      const open = await screen.findAllByRole("button", { name: "Open Sim Lab" }, { timeout: 5000 });
      expect(screen.getByRole("log").textContent).toMatch(/are out of date.*Run in Sim Lab to update them/);
      expect(screen.queryByRole("button", { name: "Recalculate" })).toBeNull();
      fireEvent.click(open[0]!);
      await waitFor(() => expect(window.location.pathname).toBe(`/projects/${P1}/simulator`), {
        timeout: 3000,
      });
    } finally {
      forgetAnswers();
    }
  });

  it("changes the delay in traffic for the project and goes back to the library value", async () => {
    const saved = (values: Record<string, number>, version: number) => ({
      drawing: {
        kind: "preferences",
        schemaVersion: 1,
        doc: { values },
        version,
        updatedAt: "2026-11-08T10:00:00Z",
        updatedBy: { id: "u1", displayName: "Alice Smith" },
      },
    });
    const calls = stubApi(owner, {
      [`GET /api/projects/${P1}/drawings`]: { drawings: {} },
      [`PUT /api/projects/${P1}/drawings/preferences`]: saved({ "street.mixed_traffic_delay_share": 0.4 }, 1),
    });
    window.history.replaceState(null, "", `/projects/${P1}/preferences`);
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Demand and traffic" }));
    fireEvent.click(screen.getAllByRole("button", { name: "Running time in traffic" })[0]!);
    const mixed = await screen.findByLabelText("In a main road's general traffic");
    expect((mixed as HTMLInputElement).value).toBe("25");
    expect(screen.getByText("Assumption library: 8 %")).toBeTruthy();
    fireEvent.change(mixed, { target: { value: "40" } });
    await waitFor(
      () =>
        expect(calls.find((c) => c.method === "PUT" && c.url.endsWith("/drawings/preferences"))).toBeTruthy(),
      { timeout: 3000 },
    );
    expect(calls.find((c) => c.url.endsWith("/drawings/preferences"))?.body).toEqual({
      doc: { values: { "street.mixed_traffic_delay_share": 0.4 } },
      baseVersion: null,
    });
    // Nothing is drawn, so nothing was worked out: the changed preference makes no result out of date (#322).
    await waitFor(() => expect(screen.getByRole("button", { name: "Use the library value" })).toBeTruthy());
    expect(screen.queryByText(/out of date: the project has changed/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Recalculate" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Use the library value" }));
    expect((mixed as HTMLInputElement).value).toBe("25");
    expect(screen.queryByRole("button", { name: "Use the library value" })).toBeNull();
  });
  it("sets the road simulation's off-peak traffic share", async () => {
    const calls = stubApi(owner, {
      [`GET /api/projects/${P1}/drawings`]: { drawings: {} },
      [`PUT /api/projects/${P1}/drawings/preferences`]: {
        drawing: {
          kind: "preferences",
          schemaVersion: 1,
          doc: { values: { "road.off_peak_traffic_share": 0.5 } },
          version: 1,
          updatedAt: "2026-11-16T10:00:00Z",
          updatedBy: { id: "u1", displayName: "Alice Smith" },
        },
      },
    });
    window.history.replaceState(null, "", `/projects/${P1}/preferences`);
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Demand and traffic" }));
    fireEvent.click(screen.getAllByRole("button", { name: "Road simulation" })[0]!);
    const share = await screen.findByLabelText(
      "Traffic outside the morning and evening peaks, as a share of each street's peak",
    );
    expect((share as HTMLInputElement).value).toBe("60");
    fireEvent.change(share, { target: { value: "150" } });
    fireEvent.change(share, { target: { value: "50" } });
    await waitFor(
      () =>
        expect(calls.find((c) => c.method === "PUT" && c.url.endsWith("/drawings/preferences"))).toBeTruthy(),
      { timeout: 3000 },
    );
    expect(calls.find((c) => c.url.endsWith("/drawings/preferences"))?.body).toEqual({
      doc: { values: { "road.off_peak_traffic_share": 0.5 } },
      baseVersion: null,
    });
  });
  it("leaves a catalogue vehicle out of the project and uses all again", async () => {
    const calls = stubApi(owner, {
      [`GET /api/projects/${P1}/drawings`]: { drawings: {} },
      [`PUT /api/projects/${P1}/drawings/preferences`]: {
        drawing: {
          kind: "preferences",
          schemaVersion: 1,
          doc: { values: {}, vehiclesOff: ["siemens_avenio-munich-4-car"] },
          version: 1,
          updatedAt: "2026-11-16T10:00:00Z",
          updatedBy: { id: "u1", displayName: "Alice Smith" },
        },
      },
    });
    window.history.replaceState(null, "", `/projects/${P1}/preferences`);
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Vehicles and fleet" }));
    const section = await screen.findByRole("region", { name: "Vehicles" });
    // The project plans for trams, so its trams show first, all in use.
    expect((within(section).getByLabelText("Mode") as HTMLSelectElement).value).toBe("tram");
    const avenio = within(section).getByRole("checkbox", { name: /Siemens Avenio/ }) as HTMLInputElement;
    expect(avenio.checked).toBe(true);
    fireEvent.click(avenio);
    await waitFor(
      () =>
        expect(calls.find((c) => c.method === "PUT" && c.url.endsWith("/drawings/preferences"))).toBeTruthy(),
      { timeout: 3000 },
    );
    expect(calls.find((c) => c.url.endsWith("/drawings/preferences"))?.body).toEqual({
      doc: { values: {}, vehiclesOff: ["siemens_avenio-munich-4-car"] },
      baseVersion: null,
    });
    expect(avenio.checked).toBe(false);
    fireEvent.click(within(section).getByRole("button", { name: "Use all" }));
    expect(avenio.checked).toBe(true);
  });

  it("leaves a turnout out of the project and chooses its default turnout", async () => {
    const calls = stubApi(owner, {
      [`GET /api/projects/${P1}/drawings`]: { drawings: {} },
      [`PUT /api/projects/${P1}/drawings/preferences`]: {
        drawing: {
          kind: "preferences",
          schemaVersion: 1,
          doc: { values: {} },
          version: 1,
          updatedAt: "2026-11-16T10:00:00Z",
          updatedBy: { id: "u1", displayName: "Alice Smith" },
        },
      },
    });
    window.history.replaceState(null, "", `/projects/${P1}/preferences`);
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Network design" }));
    fireEvent.click(screen.getAllByRole("button", { name: "Switches" })[0]!);
    const section = await screen.findByRole("region", { name: "Switches" });
    const r50 = within(section).getByRole("checkbox", { name: /turnout R 50 m/ }) as HTMLInputElement;
    // The library's tram default stays in use.
    expect(r50.disabled).toBe(true);
    const defaults = within(section).getAllByRole("radio", { name: "Default" }) as HTMLInputElement[];
    const r100 = defaults.find((r) => r.closest("li")?.textContent?.includes("turnout R 100 m"))!;
    fireEvent.click(r100);
    expect(r100.checked).toBe(true);
    expect(r50.disabled).toBe(false);
    fireEvent.click(r50);
    await waitFor(
      () =>
        expect(
          calls.filter((c) => c.method === "PUT" && c.url.endsWith("/drawings/preferences")).length,
        ).toBeGreaterThan(0),
      { timeout: 3000 },
    );
    expect(r50.checked).toBe(false);
  });

  it("changes any library parameter for all modes or one mode, and goes back to the library value", async () => {
    const calls = stubApi(owner, {
      [`GET /api/projects/${P1}/drawings`]: { drawings: {} },
      [`PUT /api/projects/${P1}/drawings/preferences`]: {
        drawing: {
          kind: "preferences",
          schemaVersion: 1,
          doc: { values: { "mode.dwell_s": 40 } },
          version: 1,
          updatedAt: "2026-11-16T10:00:00Z",
          updatedBy: { id: "u1", displayName: "Alice Smith" },
        },
      },
    });
    window.history.replaceState(null, "", `/projects/${P1}/preferences`);
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Assumptions" }));
    fireEvent.click(screen.getAllByRole("button", { name: "All parameters" })[0]!);
    const params = await screen.findByRole("region", { name: "All parameters" });
    expect((within(params).getByLabelText("Group") as HTMLSelectElement).value).toBe("Modes");
    const dwell = within(params).getByLabelText("Dwell time at a stop") as HTMLInputElement;
    expect(dwell.value).toBe("30");
    fireEvent.change(dwell, { target: { value: "40" } });
    await waitFor(
      () =>
        expect(calls.find((c) => c.method === "PUT" && c.url.endsWith("/drawings/preferences"))).toBeTruthy(),
      { timeout: 3000 },
    );
    expect(calls.find((c) => c.url.endsWith("/drawings/preferences"))?.body).toEqual({
      doc: { values: { "mode.dwell_s": 40 } },
      baseVersion: null,
    });
    // For one mode, the value for all modes shows until the mode gets its own.
    fireEvent.change(within(params).getByLabelText("Mode"), { target: { value: "tram" } });
    const tramDwell = within(params).getByLabelText("Dwell time at a stop") as HTMLInputElement;
    expect(tramDwell.value).toBe("40");
    expect(params.textContent).toContain("your value for all modes");
    // An enum parameter offers its options.
    const row = within(params).getByLabelText(
      "Structure and right of way (category A, B or C)",
    ) as HTMLSelectElement;
    expect(row.value).toBe("C");
    fireEvent.change(within(params).getByLabelText("Mode"), { target: { value: "*" } });
    fireEvent.click(within(params).getByRole("button", { name: "Use the library value" }));
    expect((within(params).getByLabelText("Dwell time at a stop") as HTMLInputElement).value).toBe("30");
  });

  it("shows the assumptions report with the changed values, and exports it as CSV or for printing", async () => {
    stubApi(owner, {
      [`GET /api/projects/${P1}/drawings`]: {
        drawings: {
          preferences: {
            kind: "preferences",
            schemaVersion: 1,
            doc: { values: { "mode.dwell_s.tram": 45 }, reasons: { "mode.dwell_s.tram": "Busy stops" } },
            version: 1,
            updatedAt: "2026-11-16T10:00:00Z",
            updatedBy: { id: "u1", displayName: "Alice Smith" },
          },
        },
      },
      [`GET /api/projects/${P1}/value-history?limit=500`]: {
        history: [
          {
            seq: 3,
            id: "mode.dwell_s.tram",
            kind: "changed",
            before: { value: null, reason: null },
            after: { value: 45, reason: "Busy stops" },
            reason: "Busy stops",
            at: "2026-11-16T09:00:00Z",
            by: { id: "u1", displayName: "Alice Smith" },
          },
        ],
      },
    });
    const blobs: Blob[] = [];
    const createObjectURL = vi.fn((b: Blob) => {
      blobs.push(b);
      return "blob:report";
    });
    Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() });
    const print = vi.fn();
    vi.stubGlobal("print", print);
    window.history.replaceState(null, "", `/projects/${P1}/preferences`);
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Assumptions" }));
    fireEvent.click(screen.getAllByRole("button", { name: "Assumptions report" })[0]!);
    const report = await screen.findByRole("region", { name: "Assumptions report" });
    await within(report).findByRole("button", { name: "Download CSV" });
    // The project uses trams: dwell time shows for all modes and for trams, the tram value marked as changed.
    await waitFor(() => expect(report.textContent).toContain("45 s"));
    expect(within(report).getAllByText("changed").length).toBe(1);
    expect(report.textContent).toContain("Reason: Busy stops");
    await waitFor(() => expect(report.textContent).toContain("Changed by Alice Smith on"), { timeout: 4000 });
    fireEvent.click(within(report).getByLabelText("Changed values only"));
    expect(within(report).getAllByText(/Dwell time at a stop/).length).toBe(1);
    fireEvent.change(within(report).getByLabelText("Group"), { target: { value: "Cost" } });
    expect(report.textContent).toContain("No value in this group is changed.");
    expect(report.textContent).toContain("Other choices");
    fireEvent.click(within(report).getByRole("button", { name: "Download CSV" }));
    expect(createObjectURL).toHaveBeenCalled();
    const csv = await blobs[0]!.text();
    const lines = csv.trim().split("\r\n");
    expect(lines[0]).toContain("Group,Parameter,Id,Mode,Value used");
    expect(lines.some((l) => l.includes("mode.dwell_s,Tram,45,s,Yes"))).toBe(true);
    expect(lines.find((l) => l.includes("mode.dwell_s,Tram,45"))).toMatch(
      /,Busy stops,Alice Smith,2026-11-16$/,
    );
    // Changed values only: the export follows the filter.
    expect(lines.filter((l) => l.includes(",Yes,")).length).toBe(1);
    fireEvent.click(within(report).getByRole("button", { name: "Print or save as PDF" }));
    expect(print).toHaveBeenCalled();
    expect(document.querySelector(".print-report")?.textContent).toContain("Dwell time at a stop");
  });

  it("changes a design rule for one rail mode and goes back to the library value", async () => {
    const calls = stubApi(owner, {
      [`GET /api/projects/${P1}/drawings`]: { drawings: {} },
      [`PUT /api/projects/${P1}/drawings/preferences`]: {
        drawing: {
          kind: "preferences",
          schemaVersion: 1,
          doc: { values: { "mode.min_curve_radius_m.tram": 25 } },
          version: 1,
          updatedAt: "2026-11-16T10:00:00Z",
          updatedBy: { id: "u1", displayName: "Alice Smith" },
        },
      },
    });
    window.history.replaceState(null, "", `/projects/${P1}/preferences`);
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Network design" }));
    const rules = await screen.findByRole("region", { name: "Design rules per mode" });
    // The project plans for trams, so tram rules show first.
    expect((within(rules).getByLabelText("Rail mode") as HTMLSelectElement).value).toBe("tram");
    const radius = within(rules).getByLabelText("Curve radius, minimum") as HTMLInputElement;
    expect(radius.value).toBe("20");
    fireEvent.change(radius, { target: { value: "25" } });
    await waitFor(
      () =>
        expect(calls.find((c) => c.method === "PUT" && c.url.endsWith("/drawings/preferences"))).toBeTruthy(),
      { timeout: 3000 },
    );
    expect(calls.find((c) => c.url.endsWith("/drawings/preferences"))?.body).toEqual({
      doc: { values: { "mode.min_curve_radius_m.tram": 25 } },
      baseVersion: null,
    });
    // Only the rail modes the project uses are offered: metro's rules stay hidden.
    expect(
      [...(within(rules).getByLabelText("Rail mode") as HTMLSelectElement).options].map((o) => o.value),
    ).toEqual(["tram"]);
    fireEvent.click(within(rules).getByRole("button", { name: "Use the library value" }));
    expect((within(rules).getByLabelText("Curve radius, minimum") as HTMLInputElement).value).toBe("20");
  });
});

// What the workspace page does as a whole, kept while Workspace.tsx is split into smaller files (#357).
describe("project workspace, as a whole", () => {
  /** Purpose: answer each drawing save as saved, with the next version, after `stubApi`. */
  function echoDrawingSaves() {
    const plain = vi.mocked(fetch).getMockImplementation()!;
    let version = 0;
    vi.mocked(fetch).mockImplementation(async (url, init) => {
      const save = /\/drawings\/([a-z-]+)$/.exec(String(url));
      if (save && init?.method === "PUT") {
        const body = JSON.parse(String(init.body)) as { doc: unknown };
        void plain(url, init);
        return new Response(
          JSON.stringify({
            drawing: {
              kind: save[1],
              schemaVersion: 1,
              doc: body.doc,
              version: ++version,
              updatedAt: "2026-11-03T10:00:00Z",
              updatedBy: { id: "u1", displayName: "Alice Smith" },
            },
          }),
        );
      }
      return plain(url, init);
    });
  }

  it("names the browser tab after the project, and gives it back when the project closes", async () => {
    stubApi(owner);
    window.history.replaceState(null, "", `/projects/${P1}/schematic`);
    const { unmount } = render(<App />);
    await waitFor(() => expect(document.title).toBe("Lakeside network · MobSimLab"), { timeout: 5000 });
    unmount();
    expect(document.title).toBe("MobSimLab");
  });

  it("undoes and redoes a drawing change with the keys, but not while typing in a field", async () => {
    window.localStorage.setItem(
      `mobsimlab.streetSetups.${P1}`,
      JSON.stringify([{ way: 42, bus_lane: true }]),
    );
    stubApi(owner, { [`GET /api/projects/${P1}/drawings`]: { drawings: {} } });
    echoDrawingSaves();
    window.history.replaceState(null, "", `/projects/${P1}/schematic`);
    render(<App />);
    const undo = () => screen.getByRole("button", { name: "Undo" }) as HTMLButtonElement;
    const redo = () => screen.getByRole("button", { name: "Redo" }) as HTMLButtonElement;
    await waitFor(() => expect(undo().disabled).toBe(false), { timeout: 5000 });
    expect(redo().disabled).toBe(true);
    // In a text field the field's own undo applies.
    const field = screen.getByRole("button", { name: /^Rename project:/ });
    fireEvent.click(field);
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Rename project" }), { key: "z", ctrlKey: true });
    expect(redo().disabled).toBe(true);
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Rename project" }), { key: "Escape" });
    fireEvent.keyDown(document.body, { key: "z", ctrlKey: true });
    await waitFor(() => expect(redo().disabled).toBe(false));
    fireEvent.keyDown(document.body, { key: "z", ctrlKey: true, shiftKey: true });
    await waitFor(() => expect(redo().disabled).toBe(true));
    fireEvent.keyDown(document.body, { key: "z", metaKey: true });
    await waitFor(() => expect(redo().disabled).toBe(false));
    fireEvent.keyDown(document.body, { key: "y", ctrlKey: true });
    await waitFor(() => expect(redo().disabled).toBe(true));
    // Alt with the keys is something else.
    fireEvent.keyDown(document.body, { key: "z", ctrlKey: true, altKey: true });
    expect(redo().disabled).toBe(true);
  });

  it("opens the side panel from the menu button on a phone and closes it with Escape", async () => {
    stubApi(owner, { [`GET /api/projects/${P1}/drawings`]: { drawings: {} } });
    window.history.replaceState(null, "", `/projects/${P1}/create`);
    render(<App />);
    await screen.findByRole("complementary", { name: "Rail route" }, { timeout: 5000 });
    const menu = document.querySelector<HTMLButtonElement>('button[aria-controls="side-panel"]')!;
    expect(menu.getAttribute("aria-label")).toBe("Create");
    expect(menu.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(menu);
    expect(menu.getAttribute("aria-expanded")).toBe("true");
    fireEvent.keyDown(window, { key: "Escape" });
    expect(menu.getAttribute("aria-expanded")).toBe("false");
  });

  it("shows the phone panel as a half-height sheet that grows, shrinks and closes by pulling its top edge", async () => {
    stubApi(owner, { [`GET /api/projects/${P1}/drawings`]: { drawings: {} } });
    window.history.replaceState(null, "", `/projects/${P1}/create`);
    render(<App />);
    const panel = await screen.findByRole("complementary", { name: "Rail route" }, { timeout: 5000 });
    const menu = document.querySelector<HTMLButtonElement>('button[aria-controls="side-panel"]')!;
    fireEvent.click(menu);
    expect(panel.dataset.sheet).toBe("half");
    fireEvent.click(within(panel).getByRole("button", { name: "Expand panel" }));
    expect(panel.dataset.sheet).toBe("full");
    fireEvent.click(within(panel).getByRole("button", { name: "Shrink panel" }));
    expect(panel.dataset.sheet).toBe("half");
    // Closed at full height, it opens again at half height.
    fireEvent.click(within(panel).getByRole("button", { name: "Expand panel" }));
    fireEvent.keyDown(window, { key: "Escape" });
    fireEvent.click(menu);
    expect(panel.dataset.sheet).toBe("half");
    const edge = within(panel).getByTestId("sheet-handle");
    fireEvent.pointerDown(edge, { clientY: 400, pointerId: 1 });
    fireEvent.pointerUp(edge, { clientY: 300, pointerId: 1 });
    expect(panel.dataset.sheet).toBe("full");
    fireEvent.pointerDown(edge, { clientY: 100, pointerId: 1 });
    fireEvent.pointerUp(edge, { clientY: 200, pointerId: 1 });
    expect(panel.dataset.sheet).toBe("half");
    fireEvent.pointerDown(edge, { clientY: 400, pointerId: 1 });
    fireEvent.pointerUp(edge, { clientY: 500, pointerId: 1 });
    expect(menu.getAttribute("aria-expanded")).toBe("false");
  });

  it("hides Create on a phone and says a Create link needs a larger screen", async () => {
    const matchMedia = window.matchMedia;
    window.matchMedia = ((q: string) => ({
      matches: q === "(pointer: coarse)",
      media: q,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      onchange: null,
      dispatchEvent: () => false,
    })) as typeof window.matchMedia;
    vi.stubGlobal("screen", { width: 390, height: 844 });
    try {
      stubApi(owner, { [`GET /api/projects/${P1}/drawings`]: { drawings: {} } });
      window.history.replaceState(null, "", `/projects/${P1}/create`);
      render(<App />);
      expect(
        await screen.findByRole("heading", { name: "Larger screen needed" }, { timeout: 5000 }),
      ).toBeTruthy();
      expect(screen.queryByRole("complementary", { name: "Rail route" })).toBeNull();
      expect(screen.queryByRole("tab", { name: "Create" })).toBeNull();
      expect(screen.queryByRole("button", { name: "Create" })).toBeNull();
      expect(within(screen.getByRole("main")).queryByRole("button")).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Sim Lab" }));
      await waitFor(() => expect(window.location.pathname).toBe(`/projects/${P1}/simulator`));
      expect(screen.queryByRole("heading", { name: "Larger screen needed" })).toBeNull();
      // The tour leaves out its stops on Create, so it does not end on the notice.
      fireEvent.click(screen.getByRole("button", { name: "Account and settings" }));
      fireEvent.click(screen.getByRole("menuitem", { name: /Guide/ }));
      fireEvent.click(
        within(screen.getByRole("dialog", { name: "Guide" })).getByRole("button", { name: /Take the tour/ }),
      );
      expect(await screen.findByText("The project's tabs")).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: "Next" }));
      expect(await screen.findByText("Simulate")).toBeTruthy();
      expect(window.location.pathname).toBe(`/projects/${P1}/simulator`);
    } finally {
      window.matchMedia = matchMedia;
    }
  });

  it("starts a new project's Create tab on the chooser", async () => {
    stubApi(owner, { [`GET /api/projects/${NEW}/drawings`]: { drawings: {} } });
    window.history.replaceState(null, "", `/projects/${NEW}/create?new=1`);
    render(<App />);
    expect(await screen.findByText("Choose what to draw to start.", {}, { timeout: 5000 })).toBeTruthy();
  });

  it("reopens the Create tool last used in this browser, when the project plans its mode", async () => {
    window.localStorage.setItem(`msl.create.tool.${NEW}`, "depots");
    stubApi(owner, { [`GET /api/projects/${NEW}/drawings`]: { drawings: {} } });
    window.history.replaceState(null, "", `/projects/${NEW}/create`);
    render(<App />);
    expect(await screen.findByRole("complementary", { name: "Depots" }, { timeout: 5000 })).toBeTruthy();
  });

  it("brings the Population panel into view with focus when a link asked for it", async () => {
    stubApi(owner, {
      [`GET /api/projects/${P1}/drawings`]: { drawings: {} },
      [`GET /api/projects/${P1}/population`]: {
        area: null,
        areaKm2: null,
        layers: [],
        choices: {
          worldpopYears: { first: 2015, last: 2030 },
          ghslEpochs: [2020],
          ghslResolutions: ["3ss"],
          maxUploadMb: 50,
          maxAreaKm2: 10_000,
          maxFeatures: 100_000,
        },
      },
    });
    window.history.replaceState(null, "", `/projects/${P1}/gis`);
    render(<App />);
    const regions = await screen.findByRole("tab", { name: "Regions" }, { timeout: 5000 });
    // What "Open GIS › Population" in Suggest lines does before it shows the Regions view.
    wantPopulation();
    fireEvent.click(regions);
    await waitFor(() => expect(document.activeElement?.textContent).toBe("Population used by the project"), {
      timeout: 5000,
    });
  });

  it("suggests placing a depot once a street line is saved and the project has none", async () => {
    window.localStorage.setItem(`msl.create.tool.${NEW}`, "street");
    const line = {
      id: "l1",
      name: "Bus 1",
      profile: { mode: "bus" },
      points: [],
      view: { points: [], legs: [], directions: [] },
      timing: { headwayMin: 10, dwellS: 20, layoverMin: 5 },
    };
    stubApi(owner, {
      [`GET /api/projects/${NEW}/drawings`]: {
        drawings: {
          "street-lines": {
            kind: "street-lines",
            schemaVersion: 1,
            doc: { lines: [line] },
            version: 1,
            updatedAt: "2026-11-03T10:00:00Z",
            updatedBy: { id: "u1", displayName: "Alice Smith" },
          },
        },
      },
    });
    window.history.replaceState(null, "", `/projects/${NEW}/create`);
    render(<App />);
    await screen.findByRole("button", { name: "Place a depot" }, { timeout: 5000 });
    expect(screen.getByRole("log").textContent).toMatch(/Next: place a depot/);
    // The depot tool opens, and the hint goes with the street tool. The console draws the line again while the
    // street tool loads, so the button is looked up again on each try.
    await waitFor(() => {
      const go = screen.queryByRole("button", { name: "Place a depot" });
      if (go) fireEvent.click(go);
      expect(window.localStorage.getItem(`msl.create.tool.${NEW}`)).toBe("depots");
    });
    expect(screen.queryByRole("button", { name: "Place a depot" })).toBeNull();
  });

  it("opens the rail tool instead of a remembered street tool when the project plans no street mode", async () => {
    window.localStorage.setItem(`msl.create.tool.${P1}`, "street");
    stubApi(owner, { [`GET /api/projects/${P1}/drawings`]: { drawings: {} } });
    window.history.replaceState(null, "", `/projects/${P1}/create`);
    render(<App />);
    expect(await screen.findByRole("complementary", { name: "Rail route" }, { timeout: 5000 })).toBeTruthy();
    expect(screen.queryByRole("complementary", { name: "Street route" })).toBeNull();
  });

  it("opens a comment's object in its Create tool from the console's Comments tab", async () => {
    const thread = {
      id: "c1",
      objectType: "depot",
      objectId: "d1",
      parentId: null,
      body: "Too small for the fleet",
      author: { id: "u2", displayName: "Ana Kovač" },
      createdAt: "2026-11-03T10:00:00Z",
      editedAt: null,
      status: "open",
      resolvedAt: null,
      resolvedBy: null,
    };
    stubApi(owner, {
      [`GET /api/projects/${NEW}/drawings`]: { drawings: {} },
      [`GET /api/projects/${NEW}/comments`]: { comments: [thread] },
      "GET /api/comments/new": { total: 0, comments: [] },
    });
    window.history.replaceState(null, "", `/projects/${NEW}/schematic`);
    render(<App />);
    fireEvent.click(await screen.findByRole("tab", { name: /^Comments/ }, { timeout: 5000 }));
    fireEvent.click(await screen.findByTitle("Show it on the map in its tool"));
    await waitFor(() => expect(window.location.pathname).toBe(`/projects/${NEW}/create`));
    expect(await screen.findByRole("complementary", { name: "Depots" })).toBeTruthy();
  });

  it("starts presenting the story full screen and stops when the Story tab is left", async () => {
    const story = {
      kind: "story",
      schemaVersion: 1,
      doc: { chapters: [{ id: "ch1", title: "The new tram", text: "Line 1 opens in 2030.", layers: [] }] },
      version: 1,
      updatedAt: "2026-11-03T10:00:00Z",
      updatedBy: { id: "u1", displayName: "Alice Smith" },
    };
    stubApi(owner, { [`GET /api/projects/${P1}/drawings`]: { drawings: { story } } });
    window.history.replaceState(null, "", `/projects/${P1}/story`);
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Present" }, { timeout: 5000 }));
    expect(await screen.findByRole("region", { name: "The new tram" })).toBeTruthy();
    const nav = screen.getAllByRole("navigation", { name: "Project" })[0]!;
    fireEvent.click(within(nav).getByRole("link", { name: "Schematic" }));
    await waitFor(() => expect(screen.queryByRole("region", { name: "The new tram" })).toBeNull());
    // Back on the Story tab, the presentation does not start again by itself.
    act(() => {
      window.history.pushState(null, "", `/projects/${P1}/story`);
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(await screen.findByRole("button", { name: "Present" })).toBeTruthy();
    expect(screen.queryByRole("region", { name: "The new tram" })).toBeNull();
  });

  it("gives a new project the driving side of its country once it is known", async () => {
    const rail = {
      kind: "railway",
      schemaVersion: 1,
      doc: {
        mode: "tram",
        origin: [-1.9, 52.48],
        stations: [{ id: 1 }],
        tracks: [],
        switches: [],
        signals: [],
      },
      version: 2,
      updatedAt: "2026-11-03T10:00:00Z",
      updatedBy: { id: "u1", displayName: "Alice Smith" },
    };
    const calls = stubApi(owner, { [`GET /api/projects/${P1}/drawings`]: { drawings: { railway: rail } } });
    const plain = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation(async (url, init) =>
      String(url).startsWith("/api/economy/country-at")
        ? new Response(JSON.stringify({ iso2: "GB" }))
        : plain(url, init),
    );
    echoDrawingSaves();
    window.history.replaceState(null, "", `/projects/${P1}/schematic`);
    render(<App />);
    await waitFor(
      () =>
        expect(calls.find((c) => c.method === "PUT" && c.url.endsWith("/drawings/preferences"))).toBeTruthy(),
      { timeout: 5000 },
    );
    const put = calls.filter((c) => c.method === "PUT" && c.url.endsWith("/drawings/preferences"));
    expect(put).toHaveLength(1);
    expect(JSON.stringify(put[0]!.body)).toContain('"left"');
  });
});
describe("user menu and settings", () => {
  it("holds the guide and About, and no separate App settings", async () => {
    stubApi(owner);
    render(<App />);
    expect(await screen.findByRole("heading", { name: "Projects" })).toBeTruthy();
    // No About (!) button of its own in the top bar.
    expect(screen.queryByRole("button", { name: "About MobSimLab" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Account and settings" }));
    expect(screen.queryByRole("menuitem", { name: /App settings/ })).toBeNull();
    // The tour needs a project.
    expect(screen.queryByRole("menuitem", { name: /Take the tour/ })).toBeNull();
    fireEvent.click(screen.getByRole("menuitem", { name: /Guide/ }));
    const guide = screen.getByRole("dialog", { name: "Guide" });
    expect(within(guide).getByRole("heading", { name: "The top bar" })).toBeTruthy();
    expect(within(guide).getByText(/Open a project to take the tour/)).toBeTruthy();
    fireEvent.click(within(guide).getAllByRole("button", { name: "Close" })[0]!);
    fireEvent.click(screen.getByRole("button", { name: "Account and settings" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "About MobSimLab" }));
    expect(screen.getByRole("dialog", { name: "About MobSimLab" })).toBeTruthy();
  });

  it("shows the profile picture from the sign-in provider, else the initials", async () => {
    stubApi({ ...owner, user: { ...owner.user!, picture: "abc123" } });
    render(<App />);
    const button = await screen.findByRole("button", { name: "Account and settings" });
    expect(button.querySelector("img")?.getAttribute("src")).toBe("/api/auth/picture?v=abc123");
    fireEvent.error(button.querySelector("img")!);
    expect(button.textContent).toBe("AS");
  });

  it("starts the tour from the menu and the guide in a project", async () => {
    stubApi(owner);
    window.history.replaceState(null, "", `/projects/${P1}/schematic`);
    render(<App />);
    expect(await screen.findByRole("button", { name: /^Rename project:/ }, { timeout: 5000 })).toBeTruthy();
    // Inside a project the top bar shows MSL and keeps the full name as its label.
    expect(screen.getByRole("link", { name: "MobSimLab" }).textContent).toBe("MSL");
    fireEvent.click(screen.getByRole("button", { name: "Account and settings" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /Guide/ }));
    fireEvent.click(
      within(screen.getByRole("dialog", { name: "Guide" })).getByRole("button", { name: /Take the tour/ }),
    );
    expect(await screen.findByText("The project's tabs")).toBeTruthy();
  });

  it("shows Admin settings to Owners only", async () => {
    stubApi(owner);
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Account and settings" }));
    expect(screen.getByRole("menuitem", { name: /Admin settings/ })).toBeTruthy();
    cleanup();
    stubApi(plainUser);
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Account and settings" }));
    expect(screen.queryByRole("menuitem", { name: /Admin settings/ })).toBeNull();
    expect(screen.getByRole("menuitem", { name: /Connected agents/ })).toBeTruthy();
  });

  it("changes the language and saves it to the account", async () => {
    const calls = stubApi(owner);
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Account and settings" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /User settings/ }));
    fireEvent.click(screen.getByRole("button", { name: /Language/ }));
    fireEvent.click(screen.getByRole("radio", { name: /Nederlands/ }));
    expect(await screen.findByRole("heading", { name: "Taal" })).toBeTruthy();
    await waitFor(() =>
      expect(calls.find((c) => c.url === "/api/auth/preferences")?.body).toEqual({ language: "nl" }),
    );
  });

  it("uses the language saved on the account over the browser's", async () => {
    stubApi({ ...owner, user: { ...owner.user!, preferences: { language: "es" } } });
    render(<App />);
    expect(await screen.findByRole("heading", { name: "Proyectos" })).toBeTruthy();
  });

  it("applies larger touch targets", async () => {
    const calls = stubApi(owner);
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Account and settings" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /User settings/ }));
    fireEvent.click(screen.getByRole("tab", { name: "App settings" }));
    fireEvent.click(screen.getByRole("switch", { name: "Larger touch targets" }));
    expect(document.documentElement.classList.contains("larger-targets")).toBe(true);
    await waitFor(() =>
      expect(calls.find((c) => c.url === "/api/auth/preferences")?.body).toEqual({ largerTargets: true }),
    );
  });

  it("turns larger touch targets on by default on a touch screen, and lets the planner turn them off", async () => {
    const matchMedia = window.matchMedia;
    window.matchMedia = ((q: string) => ({
      matches: q === "(pointer: coarse)",
      media: q,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      onchange: null,
      dispatchEvent: () => false,
    })) as typeof window.matchMedia;
    try {
      const calls = stubApi(owner);
      render(<App />);
      fireEvent.click(await screen.findByRole("button", { name: "Account and settings" }));
      expect(document.documentElement.classList.contains("larger-targets")).toBe(true);
      fireEvent.click(screen.getByRole("menuitem", { name: /User settings/ }));
      fireEvent.click(screen.getByRole("tab", { name: "App settings" }));
      const toggle = screen.getByRole("switch", { name: "Larger touch targets" });
      expect(toggle.getAttribute("aria-checked")).toBe("true");
      fireEvent.click(toggle);
      expect(document.documentElement.classList.contains("larger-targets")).toBe(false);
      await waitFor(() =>
        expect(calls.find((c) => c.url === "/api/auth/preferences")?.body).toEqual({ largerTargets: false }),
      );
    } finally {
      window.matchMedia = matchMedia;
    }
  });

  it("switches to dark mode and saves the choice to the account", async () => {
    const calls = stubApi(owner);
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Account and settings" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /User settings/ }));
    fireEvent.click(screen.getByRole("tab", { name: "App settings" }));
    const group = screen.getByRole("radiogroup", { name: "Appearance" });
    expect(within(group).getByRole("radio", { name: "System" }).getAttribute("aria-checked")).toBe("true");
    fireEvent.click(within(group).getByRole("radio", { name: "Dark" }));
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(document.documentElement.style.colorScheme).toBe("dark");
    await waitFor(() =>
      expect(calls.find((c) => c.url === "/api/auth/preferences")?.body).toEqual({ theme: "dark" }),
    );
    fireEvent.click(within(group).getByRole("radio", { name: "Light" }));
    expect(document.documentElement.classList.contains("dark")).toBe(false);
  });

  it("opens in the theme saved on the account", async () => {
    stubApi({ ...owner, user: { ...owner.user!, preferences: { theme: "dark" } } });
    render(<App />);
    expect(await screen.findByRole("heading", { name: "Projects" })).toBeTruthy();
    await waitFor(() => expect(document.documentElement.classList.contains("dark")).toBe(true));
  });

  it("keeps existing railways off until the planner turns them on", async () => {
    const calls = stubApi(owner);
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Account and settings" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /User settings/ }));
    fireEvent.click(screen.getByRole("tab", { name: "App settings" }));
    const toggle = screen.getByRole("switch", { name: "Show existing railways from OpenStreetMap" });
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    await waitFor(() =>
      expect(calls.find((c) => c.url === "/api/auth/preferences")?.body).toEqual({ existingRailways: true }),
    );
  });

  it("has the message console on by default, chooses the kinds of message it shows and switches it off", async () => {
    const calls = stubApi(owner);
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Account and settings" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /User settings/ }));
    fireEvent.click(screen.getByRole("tab", { name: "App settings" }));
    const toggle = screen.getByRole("switch", { name: "Message console under the map" });
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    // Every kind is shown until the planner turns one off.
    const system = screen.getByRole("switch", { name: "System messages" });
    expect(system.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(system);
    expect(system.getAttribute("aria-checked")).toBe("false");
    await waitFor(() =>
      expect(calls.filter((c) => c.url === "/api/auth/preferences").at(-1)?.body).toEqual({
        consoleKinds: ["tool", "suggestion", "warning", "error", "agent"],
      }),
    );
    fireEvent.click(toggle);
    await waitFor(() =>
      expect(calls.filter((c) => c.url === "/api/auth/preferences").at(-1)?.body).toEqual({
        messageConsole: false,
      }),
    );
    expect(screen.queryByRole("switch", { name: "System messages" })).toBeNull();
  });

  it("shows the setup wizard to the Owner and sends the CSRF token", async () => {
    const setupOwner = { ...owner, instance: { mode: "setup" as const, name: "MobSimLab" } };
    const calls = stubApi([setupOwner, { ...owner, instance: { mode: "open", name: "Köln" } }], {
      "GET /api/admin/registration": {
        autoRegistration: false,
        defaultRole: "viewer",
        allowedEmailDomains: ["example.org"],
        allowedGroups: [],
      },
      "GET /api/admin/group-mappings": {
        mappings: [{ id: "m1", group: "planners", role: "user", issuer: null }],
      },
      "GET /api/admin/plugins": {
        bundled: [
          {
            id: "org.mobsimlab.esri-imagery",
            name: "Esri World Imagery",
            description: "Aerial imagery",
            version: "1.0.0",
            bundled: true,
            publisher: { name: "MobSimLab contributors" },
            projects: 0,
            contributes: {
              modes: [],
              tools: [],
              calculations: [],
              mapLayers: [],
              basemaps: ["Esri World Imagery"],
            },
          },
        ],
        installed: [],
        keys: [],
        developmentMode: false,
        allowUnsigned: false,
      },
      "GET /api/admin/basemaps": {
        esri: { configured: false, keyEnd: null, termsAcceptedAt: null, termsAcceptedBy: null, termsUrl: "" },
      },
    });
    render(<App />);
    const input = await screen.findByLabelText("Instance name");
    expect(screen.getByText(/Step 1 of 3/)).toBeTruthy();
    fireEvent.change(input, { target: { value: "Köln" } });
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    // Step 2: the sign-up rules and group mappings of Administration.
    expect(await screen.findByText(/Step 2 of 3/)).toBeTruthy();
    expect(await screen.findByLabelText("Allowed e-mail domains")).toBeTruthy();
    expect(screen.getByText("planners")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    // Step 3: the basemaps that need an Admin.
    expect(await screen.findByText(/Step 3 of 3/)).toBeTruthy();
    expect(await screen.findByText("Needs an API key")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Configure Esri World Imagery" })).toBeTruthy();
    fireEvent.click(screen.getByText("Finish setup"));
    await waitFor(() => expect(screen.queryByRole("region", { name: "Setup" })).toBeNull());
    const put = calls.find((c) => c.url === "/api/setup/instance");
    expect(put?.method).toBe("PUT");
    expect(put?.headers["X-CSRF-Token"]).toBe("csrf-123");
    expect(await screen.findByText("Köln")).toBeTruthy();
  });
});

describe("building blocks", () => {
  it("parses and prints routes", () => {
    expect(parseRoute("/")).toEqual({ page: "home" });
    expect(parseRoute(`/projects/${P1}/gis`)).toEqual({ page: "project", id: P1, tab: "gis", fresh: false });
    expect(parseRoute(`/projects/${P1}`, "?new=1")).toEqual({
      page: "project",
      id: P1,
      tab: "simulator",
      fresh: true,
    });
    // A tab a plugin may add is kept; the workspace falls back to the simulator when the project has no such tab.
    expect(parseRoute(`/projects/${P1}/nope`)).toMatchObject({ tab: "nope" });
    expect(parseRoute(`/projects/${P1}/Nope`)).toEqual({ page: "home" });
    expect(parseRoute("/agents/consent")).toEqual({ page: "consent" });
    expect(routePath({ page: "project", id: P1, tab: "create", fresh: true })).toBe(
      `/projects/${P1}/create?new=1`,
    );
  });

  it("resolves the language from the choice and the browser", () => {
    expect(resolveLanguage("system", ["fr-CA", "en"])).toBe("fr");
    expect(resolveLanguage("system", ["th", "nl-BE"])).toBe("nl");
    expect(resolveLanguage("system", ["th"])).toBe("en");
    expect(resolveLanguage("de", ["fr"])).toBe("de");
    expect(resolveLanguage("xx", ["fr"])).toBe("en");
    expect(resolveLanguage("system", ["zh-CN"])).toBe("zh");
    expect(resolveLanguage("system", ["pt-BR"])).toBe("pt");
  });

  it("has every message translated and keeps placeholders", async () => {
    // Every language in the picker has its own messages file.
    expect([...MESSAGE_LANGUAGES].sort()).toEqual(LANGUAGES.map((l) => l.tag).sort());
    for (const lang of MESSAGE_LANGUAGES) {
      const messages = await loadMessages(lang);
      for (const [key, text] of Object.entries(MESSAGES_EN)) {
        // Plural forms other than `other` are optional: each language has the forms its grammar needs.
        if (/\.(zero|one|two|few|many)$/.test(key)) continue;
        const other = (messages as Record<string, string>)[key];
        expect(other, `${lang} ${key}`).toBeTruthy();
        const holes = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
        expect(holes(other ?? ""), `${lang} ${key}`).toEqual(holes(text));
      }
    }
  });

  it("picks the plural form the language needs", async () => {
    await Promise.all(["ru", "ar", "zh"].map(loadMessages));
    expect(translatePlural("en", "rail.stations", 1)).toBe("1 station");
    expect(translatePlural("en", "rail.stations", 1200)).toBe("1,200 stations");
    expect(translatePlural("ru", "rail.stations", 1)).toBe("1 станция");
    expect(translatePlural("ru", "rail.stations", 3)).toBe("3 станции");
    expect(translatePlural("ru", "rail.stations", 5)).toBe("5 станций");
    expect(translatePlural("ar", "rail.stations", 2)).toBe("محطتان");
    expect(translatePlural("zh", "rail.stations", 2)).toBe("2 个车站");
  });

  it("credits OpenStreetMap on the default basemap", () => {
    expect(DEFAULT_BASEMAP.attribution).toContain("OpenStreetMap contributors");
  });
});
