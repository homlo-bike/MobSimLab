import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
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
  const serve = () => {
    const calls: { url: string; method: string }[] = [];
    let connections = [connection];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        const method = init?.method ?? "GET";
        calls.push({ url, method });
        const json = (o: unknown) => new Response(JSON.stringify(o), { status: 200 });
        if (method === "DELETE") {
          connections = [];
          return json({});
        }
        if (method === "POST") return json({ token: "msl_pat_secret" });
        if (url === "/api/projects") return json({ projects: [{ id: "p1", name: "Tram study" }] });
        if (url.endsWith("/info"))
          return json({ mcpUrl: "https://x/mcp", scopes: [{ id: "scenario:read", label: "Read" }] });
        if (url.endsWith("/connections")) return json({ connections });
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
    fireEvent.change(screen.getByPlaceholderText("Name"), { target: { value: "CI" } });
    expect(screen.getByText("Account session: lists, creates, copies and opens projects only")).toBeTruthy();
    const create = screen.getByRole("button", { name: "Create" }) as HTMLButtonElement;
    expect(create.disabled).toBe(true);
    fireEvent.click(screen.getByRole("checkbox", { name: "No project: account session" }));
    fireEvent.click(screen.getByRole("button", { name: "Create" }));
    await screen.findByText("msl_pat_secret");
    fireEvent.click(screen.getByRole("button", { name: "Copy" }));
    expect(writeText).toHaveBeenCalledWith("msl_pat_secret");
    await screen.findByText("Copied");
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
    });
  });
  it("lists a projects session's own projects, each with a setting, and adds or removes none", async () => {
    const settings = {
      session: "projects",
      defaultAccess: "none",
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
      vi.fn(async (url: string) => {
        const json = (o: unknown) => new Response(JSON.stringify(o), { status: 200 });
        if (url.endsWith("/settings")) return json(settings);
        if (url === "/api/projects") return json({ projects: [{ id: "p2", name: "Beirut" }] });
        return json({});
      }),
    );
    const { ConnectionSettings } = await import("../src/agents/ConnectionSettings");
    render(<ConnectionSettings connectionId="c1" csrfToken="csrf" />);
    await screen.findByText("Syria rail");
    expect(screen.getByTestId("bound-projects")).toBeTruthy();
    expect((screen.getByRole("combobox", { name: "Syria rail" }) as HTMLSelectElement).value).toBe("read");
    expect(screen.queryByRole("button", { name: "Remove" })).toBeNull();
    expect(screen.queryByRole("combobox", { name: "Other projects" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Add" })).toBeNull();
  });
});
