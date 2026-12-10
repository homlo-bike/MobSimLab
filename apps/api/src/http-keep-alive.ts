import type { Server } from "node:http";

/** How long an idle keep-alive connection stays open, ms: longer than clients keep theirs (agents' MCP clients). */
export const KEEP_ALIVE_MS = 75_000;

/**
 * Purpose: keep idle keep-alive connections open longer than clients keep them. Node closes them after 5 s, and a
 * client that sends its next request on one just as Node closes it gets ECONNRESET; agents' MCP clients, which
 * reuse connections between tool calls, saw this as calls that failed and worked on retry.
 * Side effects: sets the server's keep-alive and header timeouts.
 */
export function keepConnectionsOpen(server: Server): void {
  server.keepAliveTimeout = KEEP_ALIVE_MS;
  // Longer than keepAliveTimeout, so Node does not end a reused connection before its next request's headers.
  server.headersTimeout = KEEP_ALIVE_MS + 5_000;
}
