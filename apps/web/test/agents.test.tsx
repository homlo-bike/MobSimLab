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
    fireEvent.click(screen.getByRole("button", { name: "Allow" }));
    await waitFor(() => expect(calls).toHaveLength(2));
    expect(calls[1]?.url).toBe("/api/agents/consent/msl_cr_abc");
    expect(JSON.parse(String(calls[1]?.init?.body))).toEqual({ approve: true, scopes: ["project:read"] });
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
    fireEvent.click(screen.getByRole("button", { name: "Create" }));
    await screen.findByText("msl_pat_secret");
    fireEvent.click(screen.getByRole("button", { name: "Copy" }));
    expect(writeText).toHaveBeenCalledWith("msl_pat_secret");
    await screen.findByText("Copied");
  });
});
