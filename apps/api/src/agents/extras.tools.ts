import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { NotFoundException } from "@nestjs/common";
import type { InstanceRole, RunStatus } from "../db/database";
import type { ProjectActor } from "../projects/projects.service";
import type { RunsService } from "../simulation/runs.service";
import { agentCall } from "./agent-call";
import type { Scope } from "./oauth";
import { brief, summariseResult } from "./run.tools";

/**
 * Tools of the agent extras (ADR-0035, agent extras): waiting for runs instead of polling them.
 */

export interface ExtraToolDeps {
  runs?: RunsService;
}

/** What the tools need from the MCP server: the agent, and the scope-checking wrapper of mcp.tools.ts. */
export interface ExtraToolHost {
  server: McpServer;
  userId: string;
  role: InstanceRole;
  connectionId: string;
  clientName: string;
  requestId: string | null;
  run: <A>(
    scope: Scope | readonly Scope[],
    fn: (args: A) => Promise<unknown>,
  ) => (args: A) => Promise<CallToolResult>;
}

/** Default and longest wait of one wait_for_run call, seconds. Many MCP clients give up on a call after 60 s. */
export const WAIT_DEFAULT_S = 50;
export const WAIT_MAX_S = 600;
/** How often a waiting call looks at the runs, ms (tests shorten it). */
export const waitPoll = { everyMs: 3000 };

const ENDED: readonly RunStatus[] = ["done", "failed", "cancelled"];
const projectId = z.uuid().describe("project id from list_projects");

/** Purpose: wait `ms`, or less when the agent hangs up. */
export function pause(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve();
    const t = setTimeout(done, ms);
    function done() {
      clearTimeout(t);
      signal?.removeEventListener("abort", done);
      resolve();
    }
    signal?.addEventListener("abort", done, { once: true });
  });
}

/** Purpose: register the extras' tools on the agent's MCP server. */
export function registerExtraTools(h: ExtraToolHost, d: ExtraToolDeps): void {
  const { server, run } = h;
  const actor: ProjectActor = { userId: h.userId, role: h.role, ipHash: null, requestId: h.requestId };
  const runs = d.runs;

  if (runs)
    server.registerTool(
      "wait_for_run",
      {
        title: "Wait for runs to finish",
        description:
          "Waits until runs of a project finish (done, failed or cancelled) and then answers with each run's " +
          "status and result summary, as get_run_status gives it, so the agent need not ask again and again. With " +
          "until all (default) it waits for every run, with any for the first one. It answers after timeout_s " +
          `seconds at the latest (default ${WAIT_DEFAULT_S}, at most ${WAIT_MAX_S}) with where each run stands; ` +
          "then call it again. Many apps end a tool call after about a minute, so keep timeout_s under 60 unless " +
          "yours waits longer.",
        inputSchema: {
          project_id: projectId,
          run_ids: z
            .array(z.uuid())
            .min(1)
            .max(20)
            .describe("run ids from start_run, run_sweep, start_road_run, start_demand_run or list_runs"),
          until: z.enum(["all", "any"]).default("all"),
          timeout_s: z.number().int().min(1).max(WAIT_MAX_S).default(WAIT_DEFAULT_S),
        },
        annotations: { readOnlyHint: true, openWorldHint: false },
      },
      run(
        "simulation:run",
        async (a: { project_id: string; run_ids: string[]; until: "all" | "any"; timeout_s: number }) => {
          const ids = [...new Set(a.run_ids)];
          const signal = agentCall()?.signal;
          const deadline = Date.now() + a.timeout_s * 1000;
          const started = Date.now();
          let now = await runs.statuses(actor, a.project_id, ids);
          const missing = ids.filter((id) => !now.some((r) => r.id === id));
          if (missing.length)
            throw new NotFoundException(`no such run in this project: ${missing.join(", ")}`);
          const ended = () => now.filter((r) => ENDED.includes(r.status));
          const settled = () => (a.until === "any" ? ended().length > 0 : ended().length === now.length);
          while (!settled() && Date.now() < deadline && !signal?.aborted) {
            await pause(Math.min(waitPoll.everyMs, Math.max(0, deadline - Date.now())), signal);
            now = await runs.statuses(actor, a.project_id, ids);
          }
          const out = await Promise.all(
            now.map(async (r) =>
              ENDED.includes(r.status)
                ? (async () => {
                    const full = await runs.get(actor, a.project_id, r.id);
                    return { run: brief(full), result: summariseResult(full) };
                  })()
                : { run: brief(r), progress: r.progress },
            ),
          );
          return {
            finished: settled(),
            waited_s: Math.round((Date.now() - started) / 100) / 10,
            runs: out,
            ...(settled()
              ? {}
              : {
                  note:
                    a.until === "any"
                      ? "no run has finished yet; call wait_for_run again to keep waiting"
                      : `${ended().length} of ${now.length} runs have finished; call wait_for_run again to keep waiting`,
                }),
          };
        },
      ),
    );
}
