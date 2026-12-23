/**
 * Copying a large project (Syria Mobility Concept, 23 Dec) takes longer than the reverse proxy in front of the
 * server waits: the page got a bare "failed: 504" while the server went on and made the copy, so the planner tried
 * again and got a second copy. The copy is now made in the background (`Prefer: respond-async`); the page asks how
 * it goes and shows it in a small card at the bottom corner, like a download notice.
 */
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { engineErrorText } from "../src/i18n/engine";
import { type Project, projectsApi } from "../src/projects/api";
import { CopyProgress } from "../src/projects/CopyProgress";

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const copy = { id: "c1", name: "Syria (copy)" };

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** Purpose: run a copy against answers given in order, letting the polls' timers pass. */
async function duplicate(answers: (Response | Error)[]) {
  const calls: { url: string; init?: RequestInit }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      const a = answers.shift();
      if (!a) throw new Error("no more answers");
      if (a instanceof Error) throw a;
      return a;
    }),
  );
  const done: Promise<{ p?: Project; e?: unknown }> = projectsApi("token")
    .duplicate("p1")
    .then(
      (p) => ({ p }),
      (e: unknown) => ({ e }),
    );
  await vi.advanceTimersByTimeAsync(60_000);
  return { ...(await done), calls };
}

describe("copying a project in the background", () => {
  it("asks for a background copy and waits for it, through a dropped poll", async () => {
    const r = await duplicate([
      json(202, { job: "j1" }),
      json(200, { state: "running", seconds: 2 }),
      new TypeError("Failed to fetch"),
      json(504, { message: "gateway" }),
      json(200, { state: "done", project: copy }),
    ]);
    expect(r.p).toEqual(copy);
    expect(new Headers(r.calls[0]!.init!.headers).get("Prefer")).toBe("respond-async");
    expect(r.calls[1]!.url).toBe("/api/projects/p1/duplicate/jobs/j1");
  });

  it("gives the server's reason when the copy fails, in the app language", async () => {
    const r = await duplicate([
      json(202, { job: "j1" }),
      json(200, {
        state: "failed",
        statusCode: 409,
        message: "a copy of this project is already being made; it shows in your projects when it is done",
        msg: { key: "api.projects.duplicate_running" },
      }),
    ]);
    expect((r.e as { msg?: { key: string } }).msg?.key).toBe("api.projects.duplicate_running");
  });

  it("says the copy may still be made when the proxy gives up on the first request", async () => {
    const r = await duplicate([new Response("<html>Gateway Time-out</html>", { status: 504 })]);
    expect(engineErrorText(r.e)).toBe(
      "a copy of this project is already being made; it shows in your projects when it is done",
    );
  });

  it("takes the copy from a server that makes it before answering", async () => {
    const r = await duplicate([json(200, { project: copy })]);
    expect(r.p).toEqual(copy);
  });
});

describe("the copy card at the bottom corner", () => {
  it("shows copying, then Open, or the reason, and is dismissed with one tap", () => {
    vi.useRealTimers();
    const onOpen = vi.fn();
    const onDismiss = vi.fn();
    const { rerender } = render(
      <CopyProgress
        tasks={[{ id: "p1", name: "Syria", state: "running" }]}
        onOpen={onOpen}
        onDismiss={onDismiss}
      />,
    );
    expect(screen.getByRole("status").textContent).toContain("Copying Syria");
    rerender(
      <CopyProgress
        tasks={[{ id: "p1", name: "Syria", state: "done", copyId: "c1", copyName: "Syria (copy)" }]}
        onOpen={onOpen}
        onDismiss={onDismiss}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Open" }));
    expect(onOpen).toHaveBeenCalledWith("c1");
    rerender(
      <CopyProgress
        tasks={[{ id: "p1", name: "Syria", state: "failed", error: "the server is busy" }]}
        onOpen={onOpen}
        onDismiss={onDismiss}
      />,
    );
    expect(screen.getByRole("status").textContent).toContain("Could not copy Syria: the server is busy");
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(onDismiss).toHaveBeenCalledWith("p1");
  });
});
