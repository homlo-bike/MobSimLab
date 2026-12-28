import { render } from "@testing-library/react";
import { vi } from "vitest";
import { App } from "../src/App";
import type { Project } from "../src/projects/api";
import type { Me } from "../src/session/api";

// A small fake API for tests that open one owned project in the whole app (workspaceNotices, workspaceRun).

export const owner: Me = {
  instance: { mode: "open", name: "MobSimLab" },
  signInAvailable: true,
  user: { id: "u1", role: "owner", email: "alice@example.org", displayName: "Alice Smith", preferences: {} },
  csrfToken: "csrf-123",
};
export const P1 = "11111111-1111-4111-8111-111111111111";
export const lakeside: Project = {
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

export interface Call {
  url: string;
  method: string;
  body: unknown;
}

/** Purpose: a JSON reply. */
export const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });

/** Purpose: a saved drawing as the API hands it over. */
export const drawing = (kind: string, doc: unknown, version = 1, by = "Alice Smith") => ({
  kind,
  schemaVersion: 1,
  doc,
  version,
  updatedAt: "2026-11-03T10:00:00Z",
  updatedBy: { id: by === "Alice Smith" ? "u1" : "u2", displayName: by },
});

/**
 * Purpose: stub fetch with a small fake API for one owned project; `answer` replies first, then the project's
 * `drawings`. Drawing saves are answered as saved with the next version. Output: the recorded calls.
 */
export function stubApi(
  answer: (url: string, method: string, body: unknown) => Response | undefined = () => undefined,
  drawings: Record<string, unknown> = {},
) {
  const calls: Call[] = [];
  let version = 10;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
      calls.push({ url, method, body });
      const own = answer(url, method, body);
      if (own) return own;
      if (url === "/api/auth/me") return json(owner);
      if (url.startsWith("/api/projects?")) return json({ projects: [] });
      if (method === "GET" && url === "/api/projects") return json({ projects: [lakeside] });
      if (method === "GET" && url === `/api/projects/${P1}`) return json({ project: lakeside });
      if (method === "GET" && url === `/api/projects/${P1}/drawings`) return json({ drawings });
      const save = /\/drawings\/([a-z-]+)$/.exec(url);
      if (save && method === "PUT")
        return json({ drawing: drawing(save[1]!, (body as { doc: unknown }).doc, ++version) });
      return json({ ok: true });
    }),
  );
  return calls;
}

/** Purpose: open the project on a tab, as a link would. */
export function open(tab: string) {
  window.history.replaceState(null, "", `/projects/${P1}/${tab}`);
  return render(<App />);
}
