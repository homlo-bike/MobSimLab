/**
 * Copying a large project (Syria Mobility Concept, 23 Dec) takes longer than the reverse proxy in front of the
 * server waits: the page got a bare "failed: 504" while the server went on and made the copy, so the planner
 * tried again and got a second copy. The page now says the copy is still being made, and the server refuses a
 * second one while the first runs (projects-service.int.test.ts).
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { engineErrorText } from "../src/i18n/engine";
import { projectsApi } from "../src/projects/api";
import { proxyGaveUp } from "../src/session/api";

afterEach(() => vi.unstubAllGlobals());

const answer = (status: number, body: string, type = "text/html") =>
  vi.fn(async () => new Response(body, { status, headers: { "Content-Type": type } }));

describe("duplicating a project that outlasts the proxy", () => {
  it("says the copy is still being made when the proxy gives up", async () => {
    vi.stubGlobal("fetch", answer(504, "<html>Gateway Time-out</html>"));
    const err = await projectsApi("token")
      .duplicate("p1")
      .catch((e: unknown) => e);
    expect((err as { msg?: { key: string } }).msg?.key).toBe("api.projects.duplicate_running");
    expect(engineErrorText(err)).toBe(
      "a copy of this project is already being made; it shows in your projects when it is done",
    );
  });

  it("passes the server's own answers on unchanged", async () => {
    const body = JSON.stringify({
      statusCode: 403,
      message: "your role on this project does not allow this",
    });
    vi.stubGlobal("fetch", answer(403, body, "application/json"));
    const err = await projectsApi("token")
      .duplicate("p1")
      .catch((e: unknown) => e);
    expect((err as Error).message).toBe("your role on this project does not allow this");
    expect(proxyGaveUp(err)).toBe(false);
  });

  it("counts only a proxy's 504 without a JSON answer", () => {
    expect(proxyGaveUp(Object.assign(new Error("x"), { status: 504 }))).toBe(true);
    // 502 and 503: the API was not reached, so no copy was started.
    expect(proxyGaveUp(Object.assign(new Error("x"), { status: 502 }))).toBe(false);
    expect(proxyGaveUp(Object.assign(new Error("x"), { status: 500 }))).toBe(false);
    expect(proxyGaveUp(new Error("x"))).toBe(false);
  });
});
