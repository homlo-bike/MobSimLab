import { BadRequestException } from "@nestjs/common";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";

/** A tool result with its own content blocks (for example a file), returned as is. */
export class Raw {
  constructor(readonly content: CallToolResult["content"]) {}
}

/** A request an agent tool refuses (a bad argument, nothing at a path): the agent sees the message as a tool error. */
export class AgentRefusal extends BadRequestException {}
