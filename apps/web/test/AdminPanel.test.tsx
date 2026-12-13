import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AdminPanel } from "../src/admin/AdminPanel";

const users = [
  {
    id: "u2",
    email: "dave@example.org",
    displayName: "Dave",
    role: "viewer",
    status: "pending",
    roleOverride: false,
    lastLoginAt: null,
    identities: [{ issuer: "https://idp", groups: ["planning"] }],
  },
  {
    id: "u3",
    email: "erin@example.org",
    displayName: "Erin",
    role: "user",
    status: "active",
    roleOverride: false,
    lastLoginAt: "2026-10-27T10:00:00Z",
    identities: [],
  },
];

/** Purpose: stub the admin API and record every call. */
function stubApi() {
  const calls: { url: string; init?: RequestInit }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      let body: unknown = { ok: true };
      if (url.startsWith("/api/admin/users")) body = { users };
      if (url === "/api/admin/registration")
        body = { autoRegistration: false, defaultRole: "user", allowedEmailDomains: [], allowedGroups: [] };
      if (url === "/api/admin/group-mappings") body = { mappings: [] };
      if (url === "/api/admin/log-level")
        body = {
          level: init?.method === "PUT" ? (JSON.parse(String(init.body)) as { level: string }).level : "info",
          startLevel: "info",
          levels: ["trace", "debug", "info", "warn", "error", "critical"],
        };
      if (url === "/api/admin/audit?limit=50")
        body = {
          brokenAt: null,
          records: [
            {
              seq: "1",
              at: "2026-10-27T10:00:00Z",
              actorId: null,
              actorEmail: null,
              action: "instance.owner_reset",
              objectType: "instance",
              objectId: null,
              reason: null,
            },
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
});

describe("Administration panel", () => {
  it("opens as the app's dialog with its tabs", async () => {
    stubApi();
    const onClose = vi.fn();
    render(<AdminPanel role="owner" userId="u1" csrfToken="csrf-1" onClose={onClose} />);
    const dialog = screen.getByRole("dialog", { name: "Administration" });
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(within(dialog).getByRole("tab", { name: "Users" }).getAttribute("aria-selected")).toBe("true");
    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("deletes several people at once after one question, with the reason", async () => {
    const calls = stubApi();
    const native = vi.spyOn(window, "prompt");
    render(<AdminPanel role="owner" userId="u1" csrfToken="csrf-1" onClose={() => {}} />);
    await screen.findByText("dave@example.org");
    expect(screen.queryByTestId("bulk-bar")).toBeNull();
    fireEvent.click(screen.getByRole("checkbox", { name: "Select all" }));
    expect(screen.getByText("Selected: 2")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Delete selected" }));
    const ask = screen.getByRole("alertdialog");
    expect(ask.textContent).toContain("Delete the selected people (2)?");
    fireEvent.change(within(ask).getByRole("textbox", { name: "Reason for the audit log (optional)" }), {
      target: { value: "left the team" },
    });
    fireEvent.click(within(ask).getByRole("button", { name: "Delete selected" }));
    await waitFor(() => expect(calls.filter((c) => c.init?.method === "DELETE")).toHaveLength(2));
    const deletes = calls.filter((c) => c.init?.method === "DELETE");
    expect(deletes.map((c) => c.url)).toEqual(["/api/admin/users/u2", "/api/admin/users/u3"]);
    expect(JSON.parse(String(deletes[0]!.init!.body))).toEqual({ reason: "left the team" });
    expect(native).not.toHaveBeenCalled();
  });

  it("lists users with their groups and approves with the CSRF token", async () => {
    const calls = stubApi();
    render(<AdminPanel role="owner" userId="u1" csrfToken="csrf-1" onClose={() => {}} />);
    expect(await screen.findByText("dave@example.org")).toBeTruthy();
    expect(screen.getByText("planning")).toBeTruthy();
    fireEvent.click(screen.getByText("Approve"));
    await waitFor(() => expect(calls.some((c) => c.url === "/api/admin/users/u2/approve")).toBe(true));
    const post = calls.find((c) => c.url === "/api/admin/users/u2/approve");
    expect((post?.init?.headers as Record<string, string>)["X-CSRF-Token"]).toBe("csrf-1");
  });

  it("does not offer Owner or Admin to an Admin", async () => {
    stubApi();
    render(<AdminPanel role="admin" userId="u1" csrfToken="c" onClose={() => {}} />);
    const select = (await screen.findByLabelText("Role of erin@example.org")) as HTMLSelectElement;
    expect([...select.options].map((o) => o.value)).toEqual(["user", "viewer", "restricted"]);
  });

  it("changes a role with PATCH", async () => {
    const calls = stubApi();
    render(<AdminPanel role="owner" userId="u1" csrfToken="c" onClose={() => {}} />);
    fireEvent.change(await screen.findByLabelText("Role of erin@example.org"), {
      target: { value: "restricted" },
    });
    await waitFor(() => expect(calls.some((c) => c.init?.method === "PATCH")).toBe(true));
    const patch = calls.find((c) => c.init?.method === "PATCH");
    expect(patch?.url).toBe("/api/admin/users/u3");
    expect(patch?.init?.body).toBe(JSON.stringify({ role: "restricted" }));
  });

  it("shows the audit chain status", async () => {
    stubApi();
    render(<AdminPanel role="owner" userId="u1" csrfToken="c" onClose={() => {}} />);
    fireEvent.click(screen.getByRole("tab", { name: "Audit log" }));
    // The status reads "verified" before the records load, so wait for a record first.
    expect(await screen.findByText("system")).toBeTruthy();
    expect(screen.getByRole("status").textContent).toMatch(/verified/);
  });

  it("says when the sign-up rules are saved, until they change again", async () => {
    const calls = stubApi();
    render(<AdminPanel role="owner" userId="u1" csrfToken="c" onClose={() => {}} />);
    fireEvent.click(screen.getByRole("tab", { name: "Sign-up rules" }));
    const form = await screen.findByRole("form", { name: "Sign-up rules" });
    const status = within(form).getByRole("status");
    expect(status.textContent).toBe("");
    fireEvent.click(within(form).getByLabelText("Let new people in without approval"));
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(status.textContent).toMatch(/Saved/));
    expect(calls.some((c) => c.url === "/api/admin/registration" && c.init?.method === "PUT")).toBe(true);
    fireEvent.click(within(form).getByLabelText("Let new people in without approval"));
    expect(status.textContent).toBe("");
  });

  it("changes the server's log level without a restart and says how long it holds (#340)", async () => {
    const calls = stubApi();
    render(<AdminPanel role="owner" userId="u1" csrfToken="c" onClose={() => {}} />);
    fireEvent.click(screen.getByRole("tab", { name: "Audit log" }));
    const select = (await screen.findByLabelText("Server log level")) as HTMLSelectElement;
    expect(select.value).toBe("info");
    expect(screen.getByText(/until the server restarts; it then starts with INFO again/)).toBeTruthy();
    fireEvent.change(select, { target: { value: "debug" } });
    await waitFor(() => expect(select.value).toBe("debug"));
    const put = calls.find((c) => c.init?.method === "PUT");
    expect(put?.url).toBe("/api/admin/log-level");
    expect(put?.init?.body).toBe(JSON.stringify({ level: "debug" }));
  });
});
