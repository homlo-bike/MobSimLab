import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ConsentPage } from "../src/agents/ConsentPage";
import { scenarioToGeoJson } from "../src/agents/scenarioLayer";
import type { Me } from "../src/session/api";

const me: Me = {
  instance: { mode: "open", name: "MobSimLab" },
  signInAvailable: true,
  user: { id: "u1", role: "user", email: "e@example.org", displayName: "Eve" },
  csrfToken: "csrf",
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

describe("agent consent page", () => {
  it("asks signed-out people to sign in and come back", () => {
    window.history.replaceState(null, "", "/agents/consent?request=msl_cr_abc");
    render(<ConsentPage me={{ ...me, user: undefined, csrfToken: undefined }} />);
    expect(screen.getByRole("link", { name: "Sign in" }).getAttribute("href")).toBe(
      `/api/auth/login?return_to=${encodeURIComponent("/agents/consent?request=msl_cr_abc")}`,
    );
  });

  it("shows the client and permissions and posts the answer with the kept scopes", async () => {
    window.history.replaceState(null, "", "/agents/consent?request=msl_cr_abc");
    const calls: { url: string; init?: RequestInit }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        calls.push({ url, init });
        if (url === "/api/projects")
          return new Response(
            JSON.stringify({
              projects: [
                { id: "p1", name: "Tram study" },
                { id: "p2", name: "Bus study" },
              ],
            }),
          );
        if (!init?.method)
          return new Response(
            JSON.stringify({
              client: { name: "Claude", uri: null, redirectHost: "claude.ai", verified: false },
              scopes: [
                { id: "project:read", label: "Read" },
                { id: "scenario:write", label: "Write" },
              ],
              allowed: true,
              reason: null,
            }),
          );
        return new Response(JSON.stringify({ redirect: "#done" }));
      }),
    );
    render(<ConsentPage me={me} />);
    await screen.findByText("Claude");
    fireEvent.click(screen.getByRole("checkbox", { name: "Write" }));
    // The session's projects are chosen on purpose: no project, no Allow. Several can be ticked.
    const allow = screen.getByRole("button", { name: "Allow" }) as HTMLButtonElement;
    expect(allow.disabled).toBe(true);
    fireEvent.click(await screen.findByRole("checkbox", { name: "Tram study" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Bus study" }));
    expect(allow.disabled).toBe(false);
    fireEvent.click(allow);
    const posted = () => calls.find((c) => c.init?.method === "POST");
    await waitFor(() => expect(posted()).toBeDefined());
    expect(posted()?.url).toBe("/api/agents/consent/msl_cr_abc");
    expect(JSON.parse(String(posted()?.init?.body))).toEqual({
      approve: true,
      scopes: ["project:read"],
      projectIds: ["p1", "p2"],
    });
  });
});

describe("agent consent page: hostile app names", () => {
  it("shows an app name made of markup as plain text, never as markup", async () => {
    window.history.replaceState(null, "", "/agents/consent?request=msl_cr_abc");
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              client: {
                name: "<script>alert(1)</script>",
                uri: null,
                redirectHost: "evil.example",
                verified: false,
              },
              scopes: [{ id: "project:read", label: "Read" }],
              allowed: true,
              reason: null,
            }),
          ),
      ),
    );
    const { container } = render(<ConsentPage me={me} />);
    expect(await screen.findByText("<script>alert(1)</script>")).toBeTruthy();
    expect(container.querySelector("script")).toBeNull();
  });
});

describe("scenario layer", () => {
  it("draws routed lines and stops", () => {
    const g = scenarioToGeoJson({
      id: "s",
      name: "s",
      doc: {
        stops: [{ id: "A", name: "A", lon: 7, lat: 50 }],
        lines: [{ id: "L", name: "1", mode: "bus" }],
        routed: {
          L: {
            directions: [
              {
                coords: [
                  [7, 50],
                  [7.01, 50],
                ],
              },
            ],
          },
        },
      },
    });
    expect(g.lines.features).toHaveLength(1);
    expect(g.stops.features[0]?.geometry.coordinates).toEqual([7, 50]);
  });
});

describe("AI agents panel (#341)", () => {
  const connection = {
    id: "c1",
    kind: "pat",
    name: "CI script",
    scopes: ["scenario:read"],
    createdAt: "2026-11-30T10:00:00Z",
    lastUsedAt: null,
    expiresAt: null,
    recentActions: [],
    projects: null,
  };
  const serve = (extra: { model?: string } = {}) => {
    const calls: { url: string; method: string; body?: string }[] = [];
    let connections = [{ ...connection, ...extra }];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        const method = init?.method ?? "GET";
        calls.push({ url, method, body: init?.body ? String(init.body) : undefined });
        const json = (o: unknown) => new Response(JSON.stringify(o), { status: 200 });
        if (method === "DELETE") {
          connections = [];
          return json({});
        }
        if (method === "PATCH") {
          const name = JSON.parse(String(init?.body)).name as string;
          connections = connections.map((c) => ({ ...c, name }));
          return json({ ok: true, name });
        }
        if (url.endsWith("/c1/changes")) return json({ sessions: [] });
        if (url.endsWith("/c1/settings"))
          return json({
            session: "account",
            defaultAccess: "write",
            projects: [],
            runsPerDay: null,
            computeMinutesPerDay: null,
            used: { runs: 0, computeMinutes: 0 },
          });
        if (method === "POST") return json({ token: "msl_pat_secret" });
        if (url === "/api/projects") return json({ projects: [{ id: "p1", name: "Tram study" }] });
        if (url.endsWith("/info"))
          return json({ mcpUrl: "https://x/mcp", scopes: [{ id: "scenario:read", label: "Read" }] });
        if (url.endsWith("/connections")) return json({ connections });
        if (url.endsWith("/proposals")) return json({ proposals: [] });
        return json({ scenarios: [] });
      }),
    );
    return calls;
  };
  const panel = async () => {
    const { AgentsPanel } = await import("../src/agents/AgentsPanel");
    render(<AgentsPanel role="user" csrfToken="csrf" map={null} onClose={() => {}} />);
    await screen.findByText("CI script");
  };

  it("shows an agent with its model after its name", async () => {
    serve({ model: "Gemini" });
    const { AgentsPanel } = await import("../src/agents/AgentsPanel");
    render(<AgentsPanel role="user" csrfToken="csrf" map={null} onClose={() => {}} />);
    expect(await screen.findByText("CI script (Gemini)")).toBeTruthy();
  });

  it("asks before disconnecting in the row itself, not in the browser's dialog, and Cancel keeps the connection", async () => {
    const calls = serve();
    const native = vi.fn(() => true);
    vi.stubGlobal("confirm", native);
    await panel();
    fireEvent.click(screen.getByRole("button", { name: "Disconnect" }));
    const ask = screen.getByRole("alertdialog");
    expect(ask.textContent).toContain("Disconnect CI script?");
    expect(native).not.toHaveBeenCalled();
    expect(calls.some((c) => c.method === "DELETE")).toBe(false);
    // Focus is on Cancel, so Enter does not disconnect.
    expect(document.activeElement?.textContent).toBe("Cancel");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(calls.some((c) => c.method === "DELETE")).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "Disconnect" }));
    const yes = screen
      .getAllByRole("button", { name: "Disconnect" })
      .find((b) => b.closest("[role=alertdialog]"));
    fireEvent.click(yes!);
    await waitFor(() => expect(screen.queryByText("CI script")).toBeNull());
    expect(calls.filter((c) => c.method === "DELETE").map((c) => c.url)).toEqual([
      "/api/agents/connections/c1",
    ]);
  });

  it("opens as the app's dialog, titled like the menu item, and Escape or Close closes it", async () => {
    serve();
    const onClose = vi.fn();
    const { AgentsPanel } = await import("../src/agents/AgentsPanel");
    render(<AgentsPanel role="user" csrfToken="csrf" map={null} onClose={onClose} />);
    await screen.findByText("CI script");
    const dialog = screen.getByRole("dialog", { name: "Connected agents" });
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("Escape in the disconnect question cancels the question, not the whole window", async () => {
    serve();
    const onClose = vi.fn();
    const { AgentsPanel } = await import("../src/agents/AgentsPanel");
    render(<AgentsPanel role="user" csrfToken="csrf" map={null} onClose={onClose} />);
    await screen.findByText("CI script");
    fireEvent.click(screen.getByRole("button", { name: "Disconnect" }));
    fireEvent.keyDown(screen.getByRole("alertdialog"), { key: "Escape" });
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("copies a new token with a button and says so", async () => {
    serve();
    const writeText = vi.fn(async () => {});
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    await panel();
    // Making a token is in its own window, with how to connect an MCP app.
    expect(screen.queryByPlaceholderText("Name")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Create token" }));
    const win = screen.getByRole("dialog", { name: "Create token" });
    expect(win.textContent).toContain("https://x/mcp");
    fireEvent.change(screen.getByPlaceholderText("Name"), { target: { value: "CI" } });
    const create = screen.getByRole("button", { name: "Create" }) as HTMLButtonElement;
    expect(create.disabled).toBe(true);
    fireEvent.click(screen.getByRole("checkbox", { name: "No project: account session" }));
    fireEvent.click(screen.getByRole("button", { name: "Create" }));
    await screen.findByText("msl_pat_secret");
    fireEvent.click(screen.getByRole("button", { name: "Copy" }));
    expect(writeText).toHaveBeenCalledWith("msl_pat_secret");
    await screen.findByText("Copied");
  });

  it("keeps a connection's details in its settings, opens one section at a time and closes it from any other button", async () => {
    serve();
    await panel();
    // Projects, scopes, last use and expiry are not under the name any more.
    expect(screen.queryByText("Permissions")).toBeNull();
    expect(screen.queryByText("Account session: lists, creates, copies and opens projects only")).toBeNull();
    const changes = screen.getByRole("button", { name: "Changes" });
    const settings = screen.getByRole("button", { name: "Settings" });
    fireEvent.click(changes);
    await screen.findByText("This agent changed nothing in the last 30 days.");
    // Settings closes Changes and opens the settings, with the name and what the connection is.
    fireEvent.click(settings);
    expect(screen.queryByText("This agent changed nothing in the last 30 days.")).toBeNull();
    await screen.findByText("Daily limits");
    expect(screen.getByText("Permissions")).toBeTruthy();
    expect(screen.getByText("scenario:read")).toBeTruthy();
    expect(screen.getByText("Account session: lists, creates, copies and opens projects only")).toBeTruthy();
    expect(settings.getAttribute("aria-expanded")).toBe("true");
    // Clicking text leaves it open; a button inside it leaves it open too.
    fireEvent.click(screen.getByText("Permissions"));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.getByText("Daily limits")).toBeTruthy();
    // Any other button outside the section closes it.
    fireEvent.click(screen.getByRole("button", { name: "Create token" }));
    expect(screen.queryByText("Daily limits")).toBeNull();
    fireEvent.keyDown(document, { key: "Escape" });
    // The same button opens it and closes it again.
    fireEvent.click(settings);
    await screen.findByText("Daily limits");
    fireEvent.click(settings);
    expect(screen.queryByText("Daily limits")).toBeNull();
  });

  it("renames a token in its settings", async () => {
    const calls = serve();
    await panel();
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    const name = (await screen.findByRole("textbox", { name: "Name" })) as HTMLInputElement;
    expect(name.value).toBe("CI script");
    const rename = screen.getByRole("button", { name: "Rename" }) as HTMLButtonElement;
    expect(rename.disabled).toBe(true);
    fireEvent.change(name, { target: { value: "Nightly export" } });
    fireEvent.click(rename);
    await screen.findByText("Renamed.");
    const patch = calls.find((c) => c.method === "PATCH");
    expect(patch?.url).toBe("/api/agents/connections/c1");
    expect(JSON.parse(patch!.body!)).toEqual({ name: "Nightly export" });
    expect(await screen.findByTitle("Nightly export")).toBeTruthy();
  });

  it("shows an icon button's name after the pointer rests on it for two seconds", async () => {
    serve();
    fireEvent.pointerDown(document.body);
    await panel();
    vi.useFakeTimers();
    try {
      const settings = screen.getByRole("button", { name: "Settings" });
      fireEvent.pointerEnter(settings);
      act(() => vi.advanceTimersByTime(1900));
      expect(screen.queryByRole("tooltip")).toBeNull();
      act(() => vi.advanceTimersByTime(200));
      expect(screen.getByRole("tooltip").textContent).toBe("Settings");
      fireEvent.pointerLeave(settings);
      expect(screen.queryByRole("tooltip")).toBeNull();
      // Keyboard focus shows it at once.
      fireEvent.keyDown(document.body, { key: "Tab" });
      act(() => settings.focus());
      expect(screen.getByRole("tooltip").textContent).toBe("Settings");
      act(() => settings.blur());
      expect(screen.queryByRole("tooltip")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("what an agent connection may do (ADR-0035, agent extras)", () => {
  it("shows the connection's project access and daily limits and saves them", async () => {
    const puts: unknown[] = [];
    let settings = {
      session: "account",
      defaultAccess: "write",
      projects: [{ projectId: "p1", name: "Damascus", access: "read" }],
      runsPerDay: null as number | null,
      computeMinutesPerDay: 120 as number | null,
      used: { runs: 3, computeMinutes: 12.5 },
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        const json = (o: unknown) => new Response(JSON.stringify(o), { status: 200 });
        if (init?.method === "PUT") {
          const body = JSON.parse(String(init.body));
          puts.push(body);
          settings = { ...settings, ...body, projects: [{ ...settings.projects[0]!, access: "none" }] };
          return json(settings);
        }
        if (url.endsWith("/settings")) return json(settings);
        if (url === "/api/projects")
          return json({
            projects: [
              { id: "p1", name: "Damascus" },
              { id: "p2", name: "Beirut" },
            ],
          });
        return json({});
      }),
    );
    const { ConnectionSettings } = await import("../src/agents/ConnectionSettings");
    render(<ConnectionSettings connectionId="c1" csrfToken="csrf" />);
    await screen.findByText("Damascus");
    expect(screen.getByText("In the last 24 hours: 3 runs, 12.5 worker minutes.")).toBeTruthy();
    expect((screen.getByRole("spinbutton", { name: "Worker minutes a day" }) as HTMLInputElement).value).toBe(
      "120",
    );
    fireEvent.change(screen.getByRole("combobox", { name: "Damascus" }), { target: { value: "none" } });
    fireEvent.change(screen.getByRole("combobox", { name: "Other projects" }), { target: { value: "read" } });
    fireEvent.change(screen.getByRole("spinbutton", { name: "Runs a day" }), { target: { value: "5" } });
    fireEvent.change(screen.getByRole("spinbutton", { name: "Worker minutes a day" }), {
      target: { value: "" },
    });
    // Only projects without their own setting can be added.
    const add = screen.getByRole("combobox", { name: "Choose a project" });
    expect([...add.querySelectorAll("option")].map((o) => o.textContent)).toEqual([
      "Choose a project",
      "Beirut",
    ]);
    fireEvent.change(add, { target: { value: "p2" } });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    // Team names for team mentions in the agents chat.
    fireEvent.change(screen.getByRole("textbox", { name: "Teams" }), {
      target: { value: "@tram, depots" },
    });
    // The model shown after the agent's name.
    fireEvent.change(screen.getByRole("textbox", { name: "Model" }), { target: { value: " Gemini " } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByText("Saved.");
    expect(puts[0]).toEqual({
      defaultAccess: "read",
      projects: [
        { projectId: "p1", access: "none" },
        // With other projects read only, an added project starts as use and change.
        { projectId: "p2", access: "write" },
      ],
      runsPerDay: 5,
      computeMinutesPerDay: null,
      teams: ["tram", "depots"],
      model: "Gemini",
    });
  });
  it("lists a projects session's own projects, each with a setting, and adds or removes projects", async () => {
    const puts: unknown[] = [];
    const settings = {
      session: "projects",
      defaultAccess: "write",
      projects: [
        { projectId: "p1", name: "Damascus", access: "write" },
        { projectId: "p3", name: "Syria rail", access: "read" },
      ],
      runsPerDay: null,
      computeMinutesPerDay: null,
      used: { runs: 0, computeMinutes: 0 },
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        const json = (o: unknown) => new Response(JSON.stringify(o), { status: 200 });
        if (init?.method === "PUT") {
          puts.push(JSON.parse(String(init.body)));
          return json(settings);
        }
        if (url.endsWith("/settings")) return json(settings);
        if (url === "/api/projects")
          return json({
            projects: [
              { id: "p1", name: "Damascus" },
              { id: "p2", name: "Beirut" },
              { id: "p3", name: "Syria rail" },
            ],
          });
        return json({});
      }),
    );
    const { ConnectionSettings } = await import("../src/agents/ConnectionSettings");
    render(<ConnectionSettings connectionId="c1" csrfToken="csrf" />);
    await screen.findByText("Syria rail");
    expect(screen.getByTestId("bound-projects")).toBeTruthy();
    expect((screen.getByRole("combobox", { name: "Syria rail" }) as HTMLSelectElement).value).toBe("read");
    // A session has no "Other projects": it reaches only its own.
    expect(screen.queryByRole("combobox", { name: "Other projects" })).toBeNull();
    fireEvent.click(screen.getAllByRole("button", { name: "Remove" })[1]!);
    // The last project cannot be removed.
    expect((screen.getByRole("button", { name: "Remove" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByRole("combobox", { name: "Choose a project" }), { target: { value: "p2" } });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(puts).toHaveLength(1));
    expect((puts[0] as { projects: unknown }).projects).toEqual([
      { projectId: "p1", access: "write" },
      { projectId: "p2", access: "write" },
    ]);
  });
});

describe("undoing an agent's changes and its proposals (ADR-0035, agent extras)", () => {
  it("lists a connection's sessions and undoes one, asking first when someone saved after the agent", async () => {
    const posts: { url: string; body: unknown }[] = [];
    let undone = false;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        const json = (o: unknown) => new Response(JSON.stringify(o), { status: 200 });
        if (init?.method === "POST") {
          const body = JSON.parse(String(init.body ?? "{}"));
          posts.push({ url, body });
          if (!body.force)
            return json({ undone: [], conflicts: [{ kind: "railway", version: 4, savedBy: "Ann" }] });
          undone = true;
          return json({ undone: ["railway"], conflicts: [] });
        }
        return json({
          sessions: [
            {
              sessionId: "s1",
              projectId: "p1",
              projectName: "Damascus",
              from: "2026-12-09T10:00:00Z",
              to: "2026-12-09T10:20:00Z",
              tools: ["edit_project_data"],
              parts: [{ kind: "railway", saves: 2 }],
              undone,
            },
          ],
        });
      }),
    );
    const { AgentChanges } = await import("../src/agents/AgentChanges");
    render(<AgentChanges connectionId="c1" csrfToken="csrf" />);
    await screen.findByText("Changed: railway (2)");
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    const ask = await screen.findByRole("alertdialog", { name: "Undo anyway" });
    expect(ask.textContent).toContain("Someone saved railway after the agent.");
    fireEvent.click(screen.getByRole("button", { name: "Undo anyway" }));
    await screen.findByText("Undone: railway.");
    await screen.findByText("Undone");
    expect(posts.map((p) => p.url)).toEqual(["/api/agents/changes/s1/undo", "/api/agents/changes/s1/undo"]);
    expect(posts[1]!.body).toEqual({ force: true });
  });

  it("shows what a proposal changes and accepts or rejects it", async () => {
    const posts: string[] = [];
    let open = true;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        const json = (o: unknown) => new Response(JSON.stringify(o), { status: 200 });
        if (init?.method === "POST") {
          posts.push(url);
          open = false;
          return json(url.endsWith("/accept") ? { saved: ["railway"], conflicts: [] } : {});
        }
        if (url.endsWith("/info")) return json({ mcpUrl: "https://x/mcp", scopes: [] });
        if (url.endsWith("/connections")) return json({ connections: [] });
        if (url.endsWith("/scenarios")) return json({ scenarios: [] });
        if (url.endsWith("/offers")) return json({ offers: [] });
        return json({
          proposals: open
            ? [
                {
                  id: "x1",
                  clientName: "Planner bot",
                  projectName: "Damascus",
                  updatedAt: "2026-12-09T10:00:00Z",
                  parts: [
                    {
                      kind: "railway",
                      tools: ["edit_project_data"],
                      conflict: false,
                      changes: [
                        { path: "lines › id L1 (Red) › headway", op: "changed", before: "10", after: "6" },
                      ],
                      totalChanges: 3,
                    },
                  ],
                },
              ]
            : [],
        });
      }),
    );
    const { AgentsPanel } = await import("../src/agents/AgentsPanel");
    render(<AgentsPanel role="user" csrfToken="csrf" map={null} onClose={() => {}} />);
    // The proposals have their own window, opened from the top of Connected agents.
    const inbox = await screen.findByRole("button", { name: "Proposals from agents" });
    await waitFor(() => expect(inbox.textContent).toBe("1"));
    expect(screen.queryByText("Planner bot proposes changes to Damascus")).toBeNull();
    fireEvent.click(inbox);
    await screen.findByText("Planner bot proposes changes to Damascus");
    // Drawn, not listed: the item touched is a chip, the field by field list is behind a toggle.
    expect(screen.getByText("id L1 (Red)").getAttribute("title")).toBe("changed: id L1 (Red)");
    expect(screen.getByText("Changes: 3")).toBeTruthy();
    expect(screen.queryByText("10")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show changes" }));
    expect(screen.getByText("lines › id L1 (Red) › headway")).toBeTruthy();
    expect(screen.getByText("10")).toBeTruthy();
    expect(screen.getByText("6")).toBeTruthy();
    expect(screen.getByText("More changes not shown: 2")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Accept" }));
    await screen.findByText("Saved: railway.");
    expect(posts).toEqual(["/api/agents/proposals/x1/accept"]);
    expect(screen.queryByText("Planner bot proposes changes to Damascus")).toBeNull();
  });

  it("says which places clash when a proposal cannot be merged onto later saves, with no accepting anyway", async () => {
    const posts: { url: string; body: unknown }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        const json = (o: unknown) => new Response(JSON.stringify(o), { status: 200 });
        if (init?.method === "POST") {
          posts.push({ url, body: JSON.parse(String(init.body ?? "{}")) });
          return json({
            saved: [],
            conflicts: [
              {
                kind: "railway",
                version: 30,
                savedBy: "Ann",
                savedAt: null,
                objects: ["stations › id 46 (Nasib) › x"],
              },
            ],
          });
        }
        if (url.endsWith("/info")) return json({ mcpUrl: "https://x/mcp", scopes: [] });
        if (url.endsWith("/connections")) return json({ connections: [] });
        if (url.endsWith("/scenarios")) return json({ scenarios: [] });
        if (url.endsWith("/offers")) return json({ offers: [] });
        return json({
          proposals: [
            {
              id: "x1",
              clientName: "Planner bot",
              projectName: "Syria",
              updatedAt: "2026-12-15T10:00:00Z",
              parts: [
                {
                  kind: "railway",
                  tools: ["add_rail_station"],
                  conflict: true,
                  changes: [],
                  totalChanges: 0,
                },
              ],
            },
          ],
        });
      }),
    );
    const { AgentsPanel } = await import("../src/agents/AgentsPanel");
    render(<AgentsPanel role="user" csrfToken="csrf" map={null} onClose={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: "Proposals from agents" }));
    await screen.findByText("Planner bot proposes changes to Syria");
    fireEvent.click(screen.getByRole("button", { name: "Accept" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("stations › id 46 (Nasib) › x");
    expect(alert.textContent).toContain("Nothing was saved.");
    expect(screen.queryByRole("button", { name: "Accept anyway" })).toBeNull();
    expect(posts).toEqual([{ url: "/api/agents/proposals/x1/accept", body: {} }]);
    fireEvent.click(within(alert).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("says when the proposals did not load, and loads them again on Try again and each opening", async () => {
    let calls = 0;
    let busy = true;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status });
        if (url.endsWith("/info")) return json({ mcpUrl: "https://x/mcp", scopes: [] });
        if (url.endsWith("/connections")) return json({ connections: [] });
        if (url.endsWith("/scenarios")) return json({ scenarios: [] });
        if (url.endsWith("/offers")) return json({ offers: [] });
        calls++;
        if (busy) return json({ message: "Gateway Timeout" }, 504);
        return json({
          proposals: [
            {
              id: "x1",
              clientName: "Planner bot",
              projectName: "Damascus",
              updatedAt: "2026-12-09T10:00:00Z",
              parts: [],
            },
          ],
        });
      }),
    );
    const { AgentsPanel } = await import("../src/agents/AgentsPanel");
    render(<AgentsPanel role="user" csrfToken="csrf" map={null} onClose={() => {}} />);
    await waitFor(() => expect(calls).toBe(1));
    fireEvent.click(screen.getByRole("button", { name: "Proposals from agents" }));
    const dialog = await screen.findByRole("dialog", { name: "Proposals from agents" });
    // Opening the window loads the list again; it failed again, which is not "No proposals waiting."
    await waitFor(() => expect(calls).toBe(2));
    await waitFor(() =>
      expect(dialog.textContent).toContain("The proposals could not be loaded. Gateway Timeout"),
    );
    expect(screen.queryByText("No proposals waiting.")).toBeNull();
    busy = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByText("Planner bot proposes changes to Damascus");
    expect(dialog.textContent).not.toContain("could not be loaded");
    expect(calls).toBe(3);
  });
});
