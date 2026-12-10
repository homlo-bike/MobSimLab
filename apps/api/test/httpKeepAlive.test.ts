import { createServer } from "node:http";
import { describe, expect, it } from "vitest";
import { KEEP_ALIVE_MS, keepConnectionsOpen } from "../src/http-keep-alive";

describe("keep-alive connections", () => {
  it("stay open longer than agents' clients keep them", () => {
    const server = createServer();
    keepConnectionsOpen(server);
    expect(server.keepAliveTimeout).toBe(KEEP_ALIVE_MS);
    expect(KEEP_ALIVE_MS).toBeGreaterThan(60_000);
    expect(server.headersTimeout).toBeGreaterThan(server.keepAliveTimeout);
  });
});
