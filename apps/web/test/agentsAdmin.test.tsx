import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AgentsAdmin } from "../src/admin/AgentsAdmin";
import { AgentOffers } from "../src/agents/AgentOffers";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

type Call = { url: string; init?: RequestInit };

/** Purpose: answer each GET from `answers` by path, and record every call. */
function stubFetch(answers: Record<string, unknown>, calls: Call[]) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      if (init?.method && init.method !== "GET") {
        if (url.endsWith("/accept")) return new Response(JSON.stringify({ id: "c9", token: "msl_pat_new" }));
        return new Response(JSON.stringify({ id: "a9", ok: true }), { status: 201 });
      }
      return new Response(JSON.stringify(answers[url] ?? {}));
    }),
  );
}

const run = async (f: () => Promise<unknown>) => {
  await f();
};

describe("Administration → Agents", () => {
  const answers = {
    "/api/agents/admin/connections": {
      connections: [
        {
          id: "c1",
          kind: "pat",
          name: "Planning helper",
          app: null,
          user: { id: "u2", email: "bob@example.org", displayName: "Bob" },
          scopes: ["project:read"],
          projectCount: 2,
          lastUsedAt: null,
          expiresAt: null,
          assignedBy: { email: "alice@example.org", displayName: "Alice", group: "planners" },
        },
        {
          id: "c2",
          kind: "oauth",
          name: "Claude",
          app: "Claude",
          user: { id: "u1", email: "alice@example.org", displayName: null },
          scopes: ["project:read"],
          projectCount: null,
          lastUsedAt: null,
          expiresAt: null,
          assignedBy: null,
        },
      ],
    },
    "/api/agents/admin/assignments": { assignments: [] },
    "/api/agents/info": { mcpUrl: "x", scopes: [{ id: "project:read", label: "Read" }] },
    "/api/admin/users?status=active": {
      users: [
        { id: "u2", email: "bob@example.org", displayName: "Bob", role: "user", status: "active" },
        { id: "u3", email: "vic@example.org", displayName: "Vic", role: "viewer", status: "active" },
      ],
    },
    "/api/agents/admin/groups": { groups: ["planners"] },
  };

  it("disconnects several agents at once after one question", async () => {
    const calls: Call[] = [];
    stubFetch(answers, calls);
    render(<AgentsAdmin csrfToken="csrf" run={run} />);
    await screen.findAllByTestId("admin-agent");
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Planning helper" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Claude" }));
    fireEvent.click(screen.getByRole("button", { name: "Disconnect selected" }));
    expect(screen.getByRole("alertdialog").textContent).toContain("Disconnect the selected agents (2)?");
    expect(calls.some((c) => c.init?.method === "DELETE")).toBe(false);
    const yes = screen
      .getAllByRole("button", { name: "Disconnect selected" })
      .find((b) => b.closest("[role=alertdialog]"));
    fireEvent.click(yes!);
    await waitFor(() =>
      expect(calls.filter((c) => c.init?.method === "DELETE").map((c) => c.url)).toEqual([
        "/api/agents/admin/connections/c1",
        "/api/agents/admin/connections/c2",
      ]),
    );
  });

  it("lists every connected agent with its person and who set it up", async () => {
    stubFetch(answers, []);
    render(<AgentsAdmin csrfToken="csrf" run={run} />);
    const rows = await screen.findAllByTestId("admin-agent");
    expect(rows).toHaveLength(2);
    expect(rows[0]!.textContent).toContain("Bob");
    expect(rows[0]!.textContent).toContain("Alice, for the group planners");
    expect(rows[1]!.textContent).toContain("alice@example.org");
    expect(rows[1]!.textContent).toContain("Its person");
  });

  it("sets an agent up for a person who may use agents, or for a group", async () => {
    const calls: Call[] = [];
    stubFetch(answers, calls);
    render(<AgentsAdmin csrfToken="csrf" run={run} />);
    const person = (await screen.findByRole("combobox", { name: "A person" })) as HTMLSelectElement;
    await screen.findByRole("option", { name: "Bob (bob@example.org)" });
    // Viewers may not use agents, so they are not offered.
    expect(screen.queryByRole("option", { name: /Vic/ })).toBeNull();
    fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: "Helper" } });
    fireEvent.change(person, { target: { value: "u2" } });
    fireEvent.click(screen.getByRole("button", { name: "Set up" }));
    const posted = () => calls.filter((c) => c.init?.method === "POST");
    await waitFor(() => expect(posted()).toHaveLength(1));
    expect(posted()[0]!.url).toBe("/api/agents/admin/assignments");
    expect(JSON.parse(String(posted()[0]!.init?.body))).toEqual({
      name: "Helper",
      scopes: ["project:read"],
      expiresInDays: 30,
      userId: "u2",
      group: null,
    });
    await screen.findByText("Set up. It waits for Bob to accept it.");

    fireEvent.click(screen.getByRole("radio", { name: "A group" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: "Group helper" } });
    fireEvent.change(screen.getByRole("combobox", { name: "A group" }), { target: { value: "planners" } });
    fireEvent.click(screen.getByRole("button", { name: "Set up" }));
    await waitFor(() => expect(posted()).toHaveLength(2));
    expect(JSON.parse(String(posted()[1]!.init?.body))).toMatchObject({ userId: null, group: "planners" });
  });
});

describe("agents set up for the person", () => {
  it("accepts an offer only once its projects are chosen, and hands the token over", async () => {
    const calls: Call[] = [];
    stubFetch(
      {
        "/api/agents/offers": {
          offers: [
            {
              id: "a1",
              name: "Planning helper",
              scopes: ["project:read"],
              expiresInDays: 30,
              group: null,
              createdBy: { email: "alice@example.org", displayName: "Alice" },
            },
          ],
        },
        "/api/projects": { projects: [{ id: "p1", name: "Tram study" }] },
      },
      calls,
    );
    const onToken = vi.fn();
    render(<AgentOffers csrfToken="csrf" run={run} onToken={onToken} />);
    expect((await screen.findByTestId("agent-offer")).textContent).toContain("Set up by Alice");
    fireEvent.click(screen.getByRole("button", { name: "Accept" }));
    const confirm = screen.getByRole("button", { name: "Accept and show the token" }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    fireEvent.click(await screen.findByRole("checkbox", { name: "Tram study" }));
    expect(confirm.disabled).toBe(false);
    fireEvent.click(confirm);
    await waitFor(() => expect(onToken).toHaveBeenCalledWith("msl_pat_new"));
    const post = calls.find((c) => c.init?.method === "POST")!;
    expect(post.url).toBe("/api/agents/offers/a1/accept");
    expect(JSON.parse(String(post.init?.body))).toEqual({ projectIds: ["p1"] });
  });

  it("shows nothing when no agent waits for the person", async () => {
    const calls: Call[] = [];
    stubFetch({ "/api/agents/offers": { offers: [] } }, calls);
    const { container } = render(<AgentOffers csrfToken="csrf" run={run} onToken={() => {}} />);
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(container.textContent).toBe("");
  });
});
