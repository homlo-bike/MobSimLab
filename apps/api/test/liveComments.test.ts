import { describe, expect, it, vi } from "vitest";
import type { Server } from "socket.io";
import { LiveHub, projectRoom } from "../src/collab/live.hub";

/** The live change feed pings everyone in a project when its comments change, so their pages read them at once. */
describe("live comments", () => {
  it("pings the project's room, without the comment", () => {
    const hub = new LiveHub();
    const emit = vi.fn();
    const to = vi.fn(() => ({ emit }));
    hub.server = { to } as unknown as Server;
    hub.comments("p1");
    expect(to).toHaveBeenCalledWith(projectRoom("p1"));
    expect(emit).toHaveBeenCalledWith("comments");
  });

  it("does nothing before the gateway has started", () => {
    expect(() => new LiveHub().comments("p1")).not.toThrow();
  });
});
