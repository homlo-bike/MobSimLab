import { describe, expect, it } from "vitest";
import Transport from "winston-transport";
import { withAgentCall } from "../src/agents/agent-call";
import { loggedTool, namedIds, SLOW_TOOL_MS } from "../src/agents/tool-log";
import { createLogger, LOG_LINE, type LogLevel, type LogLine } from "../src/logging/logger";

class Memory extends Transport {
  readonly lines: LogLine[] = [];
  override log(info: Record<symbol, unknown>, next: () => void): void {
    this.lines.push(info[LOG_LINE] as LogLine);
    next();
  }
}

function capture(level: LogLevel = "info") {
  const memory = new Memory();
  const logger = createLogger({ level, console: false });
  logger.add(memory);
  return { logger, lines: memory.lines };
}

const caller = { connectionId: "c-1", clientName: "Claude" };

/** A tool handler as the MCP SDK calls it: with the arguments and the request's extra. */
const handler = (fn: () => Promise<unknown>) => fn as (args: unknown, extra: unknown) => Promise<unknown>;

/** Runs a handler as an agent call whose request ends (the agent hangs up) when `hangUp` is set. */
async function call<T>(fn: () => Promise<T>, hangUp = false): Promise<T> {
  const ended = new AbortController();
  if (hangUp) ended.abort();
  return withAgentCall(
    { connectionId: "c-1", userId: "u-1", defaultAccess: "write", projects: new Map(), signal: ended.signal },
    fn,
  );
}

describe("MCP tool log", () => {
  it("names the project, scenario and run a call names, and nothing else of its arguments", () => {
    expect(namedIds({ project_id: "p-1", run_id: "r-1", scenario_id: 4, text: "secret plan" })).toEqual({
      projectId: "p-1",
      runId: "r-1",
    });
    expect(namedIds(undefined)).toEqual({});
  });

  it("writes an error answer as WARN with the tool, project, caller and the answer's text", async () => {
    const { logger, lines } = capture();
    const tool = loggedTool(
      logger,
      "get_cost_tables",
      caller,
      handler(async () => ({
        content: [{ type: "text", text: "project not found" }],
        isError: true,
      })),
    );
    await call(() => tool({ project_id: "p-1" }, {}));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({
      level: "WARN",
      module: "mcp",
      projectId: "p-1",
      context: { tool: "get_cost_tables", connectionId: "c-1", client: "Claude" },
    });
    expect(lines[0]!.message).toMatch(
      /^MCP tool get_cost_tables answered with an error after [\d.]+ ms: project not found$/,
    );
  });

  it("writes a tool that threw as ERROR with its stack, and passes the error on", async () => {
    const { logger, lines } = capture();
    const tool = loggedTool(
      logger,
      "view_map",
      caller,
      handler(async () => {
        throw new TypeError("cannot read x of undefined");
      }),
    );
    await expect(call(() => tool({ project_id: "p-2" }, {}))).rejects.toThrow("cannot read x");
    expect(lines[0]).toMatchObject({ level: "ERROR", projectId: "p-2", context: { errorName: "TypeError" } });
    expect(String(lines[0]!.context?.stack)).toContain("tool-log.test.ts");
  });

  it("writes a call the agent hung up on as WARN, with how long it went on", async () => {
    const { logger, lines } = capture();
    const tool = loggedTool(
      logger,
      "import_project_file",
      caller,
      handler(async () => ({
        content: [{ type: "text", text: "{}" }],
      })),
    );
    await call(() => tool({}, {}), true);
    expect(lines[0]).toMatchObject({ level: "WARN", context: { hungUp: true } });
    expect(lines[0]!.message).toMatch(
      /the agent hung up before the answer; the call went on and finished after/,
    );
  });

  it("writes nothing at INFO for a quick answer, and DEBUG lines at DEBUG", async () => {
    const quiet = capture("info");
    const ok = handler(async () => ({ content: [{ type: "text", text: "{}" }] }));
    await call(() => loggedTool(quiet.logger, "list_projects", caller, ok)({}, {}));
    expect(quiet.lines).toEqual([]);
    const loud = capture("debug");
    await call(() => loggedTool(loud.logger, "list_projects", caller, ok)({}, {}));
    expect(loud.lines[0]).toMatchObject({ level: "DEBUG", context: { tool: "list_projects" } });
  });

  it("allows a call the time it was asked to wait before calling it slow", async () => {
    const { logger, lines } = capture();
    const realNow = process.hrtime.bigint;
    const start = realNow();
    let now = start;
    process.hrtime.bigint = () => now;
    try {
      const ok = handler(async () => {
        now = start + BigInt((SLOW_TOOL_MS + 30_000) * 1e6);
        return { content: [{ type: "text", text: "{}" }] };
      });
      await call(() => loggedTool(logger, "read_chat_messages", caller, ok)({ wait_s: 50 }, {}));
      expect(lines).toEqual([]);
      now = start;
      await call(() => loggedTool(logger, "coverage_report", caller, ok)({}, {}));
      expect(lines[0]).toMatchObject({ level: "WARN" });
      expect(lines[0]!.message).toBe(`MCP tool coverage_report took ${SLOW_TOOL_MS + 30_000} ms`);
    } finally {
      process.hrtime.bigint = realNow;
    }
  });
});
