import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";

/** A tool result with its own content blocks (for example a file), returned as is. */
export class Raw {
  constructor(readonly content: CallToolResult["content"]) {}
}
