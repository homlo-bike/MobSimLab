import { AsyncLocalStorage } from "node:async_hooks";
import { ForbiddenException } from "@nestjs/common";
import { sql } from "kysely";
import type { Database } from "../db/database";

/**
 * The agent connection a request runs for (ADR-0035, agent extras), kept for the whole MCP request so the shared services
 * hold the agent to what its person allowed without every tool passing it on: which projects it may use and how.
 * Requests of people in the web app run without one, so nothing changes for them.
 */

/**
 * What an agent connection may do in a project: change it, propose changes to its saved parts for the person to
 * accept, only read it, or not see it. The person's own role on the project still applies.
 */
export type ProjectAccess = "write" | "propose" | "read" | "none";
export const PROJECT_ACCESS: readonly ProjectAccess[] = ["write", "propose", "read", "none"];

export interface AgentCall {
  connectionId: string;
  userId: string;
  /** Access to projects without their own setting. */
  defaultAccess: ProjectAccess;
  /** Projects with their own setting, by project id. */
  projects: Map<string, ProjectAccess>;
  /**
   * The projects this agent session works in, or null for an account session, which may only list, create, copy and
   * open project files (migration 0035). Every other project is `none` for a projects session.
   */
  session?: readonly string[] | null;
  /** Aborted when the agent's request ends (it hung up), so a tool that waits can stop waiting. */
  signal?: AbortSignal;
  /** The parts this request put into the agent's proposals instead of saving them, in order. */
  proposed?: ProposedPart[];
}

/** A part an agent changed in its open proposal instead of the project (Propose changes). */
export interface ProposedPart {
  projectId: string;
  kind: string;
  proposalId: string;
  /** The proposal's version of the part, which the agent passes as base_version next. */
  version: number;
  /** The part's version in the project itself, unchanged by the proposal; null when never saved. */
  liveVersion: number | null;
}

/** Purpose: note that the current agent request proposed a part instead of saving it. Nothing without an agent. */
export function noteProposed(p: ProposedPart): void {
  const c = store.getStore();
  if (c) (c.proposed ??= []).push(p);
}

/** Purpose: the parts the current agent request has proposed so far (none without an agent). */
export function proposedParts(): readonly ProposedPart[] {
  return store.getStore()?.proposed ?? [];
}

const store = new AsyncLocalStorage<AgentCall>();

/** Purpose: run `fn` for an agent connection; the services called from it see the connection's limits. */
export function withAgentCall<T>(call: AgentCall, fn: () => T): T {
  return store.run(call, fn);
}

/** Purpose: the agent connection the current request runs for, or undefined for a person in the web app. */
export function agentCall(): AgentCall | undefined {
  return store.getStore();
}

/** Purpose: the current agent connection's access to a project, or null when no agent is calling. */
export function agentAccess(projectId: string): ProjectAccess | null {
  const c = store.getStore();
  if (!c) return null;
  return c.projects.get(projectId) ?? c.defaultAccess;
}

/**
 * Purpose: the projects the current agent session works in: their ids, null for an account session, or undefined
 * when no agent is calling (a person in the web app) or the call sets no session kind (some tests).
 */
export function agentSession(): readonly string[] | null | undefined {
  return store.getStore()?.session;
}

/** Why an agent session is refused a project outside it, or a scenario of one. */
export const OTHER_PROJECT =
  "this agent session works only in the projects its person chose for it; to work in another project, ask them to add it to this session under Connected agents";
/** Why an account session is refused project data. */
export const ACCOUNT_SESSION =
  "this is an account session: it may only list, create, copy and open project files; to work in a project, connect a session to that project";

/** Why an agent connection is refused a project, said so the agent can tell its person what to change. */
export const NO_ACCESS =
  "this agent connection may not use this project; the person who connected it can allow it under Connected agents";
export const NOT_PROPOSABLE =
  "this agent connection proposes its changes to this project for review, and only changes to the project's saved parts (lines, railway, depots, preferences and the like) can be proposed; the person who connected it can allow direct changes under Connected agents";
export const READ_ONLY =
  "this agent connection may only read this project; the person who connected it can allow changes under Connected agents";

/**
 * Purpose: refuse a change that cannot go into a proposal (map data, population layers, the project's details,
 * area or saved results) when the current agent connection proposes its changes to this project.
 */
export function refuseWhenProposing(projectId: string): void {
  if (agentAccess(projectId) === "propose") throw new ForbiddenException(NOT_PROPOSABLE);
}

/**
 * Purpose: let the current agent connection use a project it has just made (create, copy, open a .mslab file)
 * when its other projects are read-only or hidden. Inputs: the transaction the project is made in, its id.
 * Side effects: a `write` row for the project, and the same in the request's own settings. Nothing without an
 * agent, or when the connection may change projects anyway.
 */
export async function grantMadeProject(db: Database, projectId: string): Promise<void> {
  const c = store.getStore();
  if (!c || c.defaultAccess === "write") return;
  await db
    .insertInto("agent.connection_project")
    .values({ connection_id: c.connectionId, project_id: projectId, access: "write" })
    .onConflict((oc) => oc.columns(["connection_id", "project_id"]).doUpdateSet({ access: "write" }))
    .execute();
  c.projects.set(projectId, "write");
}

/**
 * Purpose: the projects the current agent connection may see, for queries over many projects (the comment bell):
 * `only` these, or all `except` these. Null when no agent is calling or it sees every project.
 */
export function agentProjectFilter(): { only: string[] } | { except: string[] } | null {
  const c = store.getStore();
  if (!c) return null;
  const listed = [...c.projects];
  if (c.defaultAccess === "none") return { only: listed.filter(([, a]) => a !== "none").map(([id]) => id) };
  const hidden = listed.filter(([, a]) => a === "none").map(([id]) => id);
  return hidden.length ? { except: hidden } : null;
}

/**
 * Purpose: what an agent connection ran on the background worker in the last 24 hours (ADR-0035, agent extras): runs started,
 * and worker minutes of those runs (a run still going counts up to now).
 */
export async function agentUsage(
  db: Database,
  connectionId: string,
): Promise<{ runs: number; computeMinutes: number }> {
  const { rows } = await sql<{ runs: string; seconds: string | null }>`
    SELECT count(*)::text AS runs,
      sum(extract(epoch FROM coalesce(finished_at, now()) - started_at))::text AS seconds
    FROM simulation.run
    WHERE agent_connection_id = ${connectionId}::uuid AND created_at > now() - interval '24 hours'`.execute(
    db,
  );
  const r = rows[0];
  return {
    runs: Number(r?.runs ?? 0),
    computeMinutes: Math.round((Number(r?.seconds ?? 0) / 60) * 10) / 10,
  };
}

/**
 * Why an agent's change was stopped: the agent hung up (its client timed out) before the tool had answered. Nothing
 * of the change was saved, so the agent can read the project again and make it once more.
 */
export class CallerGoneError extends Error {
  constructor() {
    super(
      "the agent hung up before this tool answered (its client timed out), so the change was stopped and nothing was saved; read the project again before making it once more",
    );
    this.name = "CallerGoneError";
  }
}

/** The tool call an agent request is answering now; see {@link whileAnswering}. */
interface Answering {
  open: boolean;
  signal: AbortSignal;
}
const answering = new AsyncLocalStorage<Answering>();

/**
 * Purpose: run one agent tool call so that what it saves is held to the agent still waiting for its answer.
 * While `fn` runs, {@link stopIfCallerGone} throws once the agent's request has ended, which before the answer can
 * only mean the agent hung up; work `fn` leaves running after it answers (a background import) is not held to it.
 * Inputs: the tool's handler. Output: what it returns. Nothing changes without an agent request.
 */
export async function whileAnswering<T>(fn: () => Promise<T>): Promise<T> {
  const signal = store.getStore()?.signal;
  if (!signal) return fn();
  const a: Answering = { open: true, signal };
  try {
    return await answering.run(a, fn);
  } finally {
    a.open = false;
  }
}

/**
 * Purpose: the signal that the agent hung up on the tool call running now, or undefined when no agent tool call is
 * waiting for an answer (a person in the web app, or work left running after the answer).
 */
export function callerGoneSignal(): AbortSignal | undefined {
  const a = answering.getStore();
  return a?.open ? a.signal : undefined;
}

/**
 * Purpose: stop an agent's change when the agent has hung up on it, so it is not saved for nobody to hear of: an
 * agent that timed out took its change for lost and drew it again (Syria, 23 Dec 2026). Called before a save and
 * at the end of a save's transaction, so a hang-up during the save rolls it back.
 * Throws: {@link CallerGoneError}. Nothing without an agent tool call waiting for its answer.
 */
export function stopIfCallerGone(): void {
  if (callerGoneSignal()?.aborted) throw new CallerGoneError();
}
