import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AdminPanel } from "../src/admin/AdminPanel";

const token = {
  id: "t1",
  name: "Nightly export",
  permissions: ["projects:read"],
  allProjects: false,
  projects: [{ id: "p1", name: "Riverside" }],
  createdBy: { id: "u1", name: "Alice", email: "alice@example.org" },
  createdAt: "2026-12-01T10:00:00Z",
  expiresAt: "2027-03-01T10:00:00Z",
  lastUsedAt: null,
  revokedAt: null,
  state: "live",
};

/** Purpose: stub the admin API and record every call. */
function stubApi() {
  const calls: { url: string; init?: RequestInit }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      let body: unknown = { ok: true };
      if (url.startsWith("/api/admin/users")) body = { users: [] };
      if (url === "/api/admin/api-tokens" && init?.method === "POST")
        body = { token: "msl_api_secret", row: token };
      else if (url === "/api/admin/api-tokens") body = { tokens: [token], defaultDays: 90, maxDays: 365 };
      if (url === "/api/admin/api-tokens/t1") body = { tokens: [{ ...token, state: "revoked" }] };
      if (url === "/api/projects")
        body = {
          projects: [
            { id: "p1", name: "Riverside" },
            { id: "p2", name: "Hillside" },
          ],
        };
      return new Response(JSON.stringify(body), { status: 200 });
    }),
  );
  return calls;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Administration → API tokens", () => {
  it("lists tokens with their permissions, projects and state", async () => {
    stubApi();
    render(<AdminPanel role="admin" userId="u1" csrfToken="c" onClose={() => {}} />);
    fireEvent.click(screen.getByRole("tab", { name: "API tokens" }));
    expect(await screen.findByText("Nightly export")).toBeTruthy();
    const row = screen.getByText("Nightly export").closest("tr") as HTMLElement;
    expect(within(row).getByText("Read projects")).toBeTruthy();
    expect(within(row).getByText("Riverside")).toBeTruthy();
    expect(within(row).getByText("Active")).toBeTruthy();
    expect(within(row).getByText("Never")).toBeTruthy();
  });

  it("makes a token for chosen projects and shows it once", async () => {
    const calls = stubApi();
    render(<AdminPanel role="admin" userId="u1" csrfToken="csrf-9" onClose={() => {}} />);
    fireEvent.click(screen.getByRole("tab", { name: "API tokens" }));
    const form = await screen.findByRole("form", { name: "New API token" });
    const make = within(form).getByRole("button", { name: "Make token" }) as HTMLButtonElement;
    expect(make.disabled).toBe(true);
    fireEvent.change(within(form).getByLabelText("Name"), { target: { value: "Exporter" } });
    fireEvent.click(within(form).getByLabelText("Edit projects"));
    fireEvent.click(within(form).getByLabelText("Only these projects"));
    fireEvent.click(await within(form).findByLabelText("Hillside"));
    fireEvent.click(make);
    expect(await screen.findByText("msl_api_secret")).toBeTruthy();
    const post = calls.find((c) => c.url === "/api/admin/api-tokens" && c.init?.method === "POST");
    expect((post?.init?.headers as Record<string, string>)["X-CSRF-Token"]).toBe("csrf-9");
    expect(JSON.parse(String(post?.init?.body))).toEqual({
      name: "Exporter",
      permissions: ["projects:write"],
      projects: ["p2"],
      expiresInDays: 90,
    });
  });

  it("revokes several tokens at once; revoked ones cannot be ticked", async () => {
    const calls: { url: string; method: string }[] = [];
    let tokens = [
      token,
      { ...token, id: "t2", name: "Backup" },
      { ...token, id: "t3", name: "Old", state: "revoked" },
    ];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        const method = init?.method ?? "GET";
        calls.push({ url, method });
        let body: unknown = { ok: true };
        if (url.startsWith("/api/admin/users")) body = { users: [] };
        if (url === "/api/admin/api-tokens") body = { tokens, defaultDays: 90, maxDays: 365 };
        if (url === "/api/projects") body = { projects: [] };
        if (method === "DELETE") {
          tokens = tokens.map((x) => (url.endsWith(`/${x.id}`) ? { ...x, state: "revoked" } : x));
          body = { tokens };
        }
        return new Response(JSON.stringify(body), { status: 200 });
      }),
    );
    render(<AdminPanel role="owner" userId="u1" csrfToken="c" onClose={() => {}} />);
    fireEvent.click(screen.getByRole("tab", { name: "API tokens" }));
    await screen.findByText("Backup");
    expect(screen.queryByRole("checkbox", { name: "Select Old" })).toBeNull();
    fireEvent.click(screen.getByRole("checkbox", { name: "Select all" }));
    fireEvent.click(screen.getByRole("button", { name: "Revoke selected" }));
    const ask = screen.getByRole("alertdialog");
    expect(ask.textContent).toContain("Revoke the selected tokens (2)?");
    fireEvent.click(within(ask).getByRole("button", { name: "Revoke selected" }));
    await waitFor(() =>
      expect(calls.filter((c) => c.method === "DELETE").map((c) => c.url)).toEqual([
        "/api/admin/api-tokens/t1",
        "/api/admin/api-tokens/t2",
      ]),
    );
    await waitFor(() => expect(screen.queryByTestId("bulk-bar")).toBeNull());
  });

  it("revokes a token after asking", async () => {
    const calls = stubApi();
    const native = vi.spyOn(window, "confirm");
    render(<AdminPanel role="owner" userId="u1" csrfToken="c" onClose={() => {}} />);
    fireEvent.click(screen.getByRole("tab", { name: "API tokens" }));
    fireEvent.click(await screen.findByRole("button", { name: "Revoke" }));
    // Asked in the list, not in the browser's dialog.
    const ask = screen.getByRole("alertdialog");
    expect(native).not.toHaveBeenCalled();
    fireEvent.click(within(ask).getByRole("button", { name: "Revoke" }));
    await waitFor(() => expect(calls.some((c) => c.init?.method === "DELETE")).toBe(true));
    expect(await screen.findByText("Revoked")).toBeTruthy();
  });
});
