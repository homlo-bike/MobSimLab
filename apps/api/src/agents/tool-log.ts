import { begin } from "../logging/activity";
import type { AppLogger } from "../logging/logger";
import { agentCall } from "./agent-call";

/** A tool call that takes longer than this, besides any time it was asked to wait (wait_s or timeout_s), is a WARN line (ms). */
export const SLOW_TOOL_MS = 60_000;

/** The longest error text a log line keeps of a tool's answer. */
const MAX_TEXT = 500;

/** Who is calling, written with every line. */
export interface ToolCaller {
  connectionId?: string;
  clientName?: string;
}

/** What a tool handler gives back: only `isError` and the text are read here. */
interface ToolResult {
  isError?: boolean;
  content?: { type?: string; text?: string }[];
}

/**
 * Purpose: the IDs a tool call names, for its log line: the project and any scenario or run.
 * Inputs: the call's arguments. Output: those IDs that are strings, under the log's field names.
 */
export function namedIds(args: unknown): { projectId?: string; scenarioId?: string; runId?: string } {
  if (!args || typeof args !== "object") return {};
  const a = args as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === "string" && v.length <= 100 ? v : undefined);
  const ids = { projectId: str(a.project_id), scenarioId: str(a.scenario_id), runId: str(a.run_id) };
  return Object.fromEntries(Object.entries(ids).filter(([, v]) => v !== undefined));
}

/** Purpose: the text of a tool's answer, shortened for a log line. */
function textOf(r: ToolResult): string {
  const text = (r.content ?? [])
    .map((c) => (c.type === "text" && typeof c.text === "string" ? c.text : ""))
    .join(" ")
    .trim();
  return text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT)}…` : text;
}

/**
 * Purpose: wrap one MCP tool handler so each call writes one log line with the tool's name, the project, scenario
 * or run it names, who called and how long it took:
 * - ERROR when the tool threw (the agent gets "Internal error"), with the stack;
 * - WARN when it answered with an error (a refusal the agent sees), with the answer's text;
 * - WARN when the agent hung up before the answer (its client timed out), saying how long the call went on;
 * - WARN when it took longer than {@link SLOW_TOOL_MS} besides the wait it was asked for;
 * - DEBUG otherwise.
 * The arguments themselves are never logged: they can carry whole files and text people typed.
 * Inputs: the logger, the tool's name, who calls, and the handler. Output: the wrapped handler.
 */
export function loggedTool<H extends (...a: never[]) => unknown>(
  logger: AppLogger,
  tool: string,
  caller: ToolCaller,
  handler: H,
): H {
  const wrapped = async (...a: Parameters<H>) => {
    const start = process.hrtime.bigint();
    // Under way until it answers, so a block of the API's thread names the tool (activity.ts).
    const ended = begin(`MCP tool ${tool}${caller.clientName ? ` (${caller.clientName.slice(0, 40)})` : ""}`);
    const args = a.length > 1 ? (a[0] as unknown) : undefined;
    // The time it was asked to wait: wait_s, or timeout_s of the tools that wait (wait_for_run and the others).
    const asked = args as { wait_s?: unknown; timeout_s?: unknown } | undefined;
    const waitS = Number(asked?.wait_s ?? asked?.timeout_s);
    const allowedMs = SLOW_TOOL_MS + (Number.isFinite(waitS) && waitS > 0 ? waitS * 1000 : 0);
    const signal = agentCall()?.signal;
    const fields = () => ({
      module: "mcp",
      tool,
      ...namedIds(args),
      ...(caller.connectionId ? { connectionId: caller.connectionId } : {}),
      ...(caller.clientName ? { client: caller.clientName.slice(0, 100) } : {}),
      durationMs: Math.round(Number(process.hrtime.bigint() - start) / 1e5) / 10,
    });
    try {
      const result = (await handler(...a)) as ToolResult | undefined;
      const f = fields();
      const hungUp = signal?.aborted ?? false;
      if (result?.isError) {
        logger.warn(`MCP tool ${tool} answered with an error after ${f.durationMs} ms: ${textOf(result)}`, {
          ...f,
          ...(hungUp ? { hungUp: true } : {}),
        });
      } else if (hungUp) {
        logger.warn(
          `MCP tool ${tool}: the agent hung up before the answer; the call went on and finished after ${f.durationMs} ms`,
          { ...f, hungUp: true },
        );
      } else if (f.durationMs > allowedMs) {
        logger.warn(`MCP tool ${tool} took ${f.durationMs} ms`, f);
      } else if (logger.isLevelEnabled("debug")) {
        logger.debug(`MCP tool ${tool} ${f.durationMs} ms`, f);
      }
      return result;
    } catch (e) {
      const f = fields();
      const err = e instanceof Error ? e : new Error(String(e));
      logger.error(`MCP tool ${tool} failed after ${f.durationMs} ms: ${err.message}`, {
        ...f,
        ...(signal?.aborted ? { hungUp: true } : {}),
        errorName: err.name,
        stack: err.stack,
      });
      throw e;
    } finally {
      ended();
    }
  };
  return wrapped as unknown as H;
}
