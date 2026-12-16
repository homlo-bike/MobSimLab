import { randomUUID } from "node:crypto";
import { sql } from "kysely";
import type { Database } from "../db/database";

/**
 * What agents change in a project's saved parts (ADR-0035, agent extras): each save kept with the document it
 * replaced, grouped into sessions for one-click undo, and the drafts of agents that propose their changes. The
 * projects service calls these inside its own transaction, so a save and its record are one.
 */

/** Saves of one connection in one project this close together belong to one session. */
export const SESSION_GAP_MIN = 30;
/** How long changes are kept for undo. */
export const KEEP_EDITS_DAYS = 30;

/**
 * Purpose: record an agent's save of a project part with the document it replaced.
 * Inputs: the transaction of the save; who saved (the connection, its person and tool), the project, the part,
 * and the part before (null when never saved) and its new version.
 * Side effects: one `agent.edit` row (and the connection's rows older than KEEP_EDITS_DAYS deleted), in the connection's session in the project (a new session when its last
 * save there is more than SESSION_GAP_MIN minutes ago).
 */
export async function recordEdit(
  tx: Database,
  e: {
    connectionId: string;
    userId: string;
    projectId: string;
    kind: string;
    tool: string;
    before: { version: number; doc: unknown } | null;
    afterVersion: number;
  },
): Promise<void> {
  // Older changes are no longer kept for undo.
  await tx
    .deleteFrom("agent.edit")
    .where("connection_id", "=", e.connectionId)
    .where("at", "<", sql<Date>`now() - make_interval(days => ${KEEP_EDITS_DAYS})`)
    .execute();
  const last = await tx
    .selectFrom("agent.edit")
    .select("session_id")
    .where("connection_id", "=", e.connectionId)
    .where("project_id", "=", e.projectId)
    .where("undone_at", "is", null)
    .where("at", ">", sql<Date>`now() - make_interval(mins => ${SESSION_GAP_MIN})`)
    .orderBy("id", "desc")
    .limit(1)
    .executeTakeFirst();
  await tx
    .insertInto("agent.edit")
    .values({
      connection_id: e.connectionId,
      user_id: e.userId,
      project_id: e.projectId,
      session_id: last?.session_id ?? randomUUID(),
      kind: e.kind,
      tool: e.tool,
      before_version: e.before?.version ?? null,
      before_doc: e.before ? JSON.stringify(e.before.doc) : null,
      after_version: e.afterVersion,
    })
    .execute();
}

/** One part of an agent's open proposal, as the agent reads it in place of the saved part. */
export interface DraftPart {
  proposalId: string;
  kind: string;
  version: number;
  doc: unknown;
  updatedAt: Date;
}

/** Purpose: the parts of a connection's open proposal for a project (none when it has none). */
export async function draftParts(
  db: Database,
  connectionId: string,
  projectId: string,
): Promise<DraftPart[]> {
  const rows = await db
    .selectFrom("agent.proposal as p")
    .innerJoin("agent.proposal_part as x", "x.proposal_id", "p.id")
    .select(["p.id", "x.kind", "x.version", "x.doc", "x.updated_at"])
    .where("p.connection_id", "=", connectionId)
    .where("p.project_id", "=", projectId)
    .where("p.status", "=", "open")
    .execute();
  return rows.map((r) => ({
    proposalId: r.id,
    kind: r.kind,
    version: r.version,
    doc: r.doc,
    updatedAt: r.updated_at,
  }));
}

/** An open proposal of another agent of the same person, as an agent that checks proposals is told about it. */
export interface OtherProposal {
  id: string;
  /** The name of the agent that made it. */
  clientName: string;
  /** Each part it changes: the project's version it started from (null: never saved) and its own version. */
  parts: { kind: string; baseVersion: number | null; version: number }[];
  createdAt: Date;
  updatedAt: Date;
}

/**
 * Purpose: the open proposals for a project of the other connections of the person who connected `connectionId`,
 * newest change first (at most `max`), so one of their agents can check another's work before the person
 * decides. Proposals of revoked connections are left out, as in the person's Proposals window.
 */
export async function otherOpenProposals(
  db: Database,
  userId: string,
  connectionId: string,
  projectId: string,
  max = 50,
): Promise<OtherProposal[]> {
  const rows = await db
    .selectFrom("agent.proposal as p")
    .innerJoin("agent.connection as c", "c.id", "p.connection_id")
    .select(["p.id", "p.client_name", "p.created_at", "p.updated_at"])
    .where("p.user_id", "=", userId)
    .where("p.project_id", "=", projectId)
    .where("p.connection_id", "<>", connectionId)
    .where("p.status", "=", "open")
    .where("c.revoked_at", "is", null)
    .orderBy("p.updated_at", "desc")
    .limit(max)
    .execute();
  if (!rows.length) return [];
  const parts = await db
    .selectFrom("agent.proposal_part")
    .select(["proposal_id", "kind", "base_version", "version"])
    .where(
      "proposal_id",
      "in",
      rows.map((r) => r.id),
    )
    .orderBy("kind")
    .execute();
  return rows.map((r) => ({
    id: r.id,
    clientName: r.client_name,
    parts: parts
      .filter((x) => x.proposal_id === r.id)
      .map((x) => ({ kind: x.kind, baseVersion: x.base_version, version: x.version })),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }));
}

/**
 * Purpose: one part of an open proposal of the same person's agents for a project, as that proposal has it.
 * Output: null when there is no such open proposal, or it does not change the part.
 */
export async function openProposalPart(
  db: Database,
  userId: string,
  projectId: string,
  proposalId: string,
  kind: string,
): Promise<{
  clientName: string;
  baseVersion: number | null;
  version: number;
  doc: unknown;
  updatedAt: Date;
} | null> {
  const r = await db
    .selectFrom("agent.proposal as p")
    .innerJoin("agent.connection as c", "c.id", "p.connection_id")
    .innerJoin("agent.proposal_part as x", "x.proposal_id", "p.id")
    .select(["p.client_name", "x.base_version", "x.version", "x.doc", "x.updated_at"])
    .where("p.id", "=", proposalId)
    .where("p.user_id", "=", userId)
    .where("p.project_id", "=", projectId)
    .where("p.status", "=", "open")
    .where("c.revoked_at", "is", null)
    .where("x.kind", "=", kind)
    .executeTakeFirst();
  if (!r) return null;
  return {
    clientName: r.client_name,
    baseVersion: r.base_version,
    version: r.version,
    doc: r.doc,
    updatedAt: r.updated_at,
  };
}

/** One of a connection's proposals for a project, as the agent is told about it. */
export interface ProposalState {
  id: string;
  status: "open" | "accepted" | "rejected";
  /** The parts it changes. */
  kinds: string[];
  updatedAt: Date;
  decidedAt: Date | null;
}

/** Purpose: a connection's latest proposals for a project, newest first (at most `max`). */
export async function lastProposals(
  db: Database,
  connectionId: string,
  projectId: string,
  max = 5,
): Promise<ProposalState[]> {
  const rows = await db
    .selectFrom("agent.proposal as p")
    .select((eb) => [
      "p.id",
      "p.status",
      "p.updated_at",
      "p.decided_at",
      eb
        .selectFrom("agent.proposal_part as x")
        .select(sql<string[]>`coalesce(array_agg(x.kind order by x.kind), '{}')`.as("kinds"))
        .whereRef("x.proposal_id", "=", "p.id")
        .as("kinds"),
    ])
    .where("p.connection_id", "=", connectionId)
    .where("p.project_id", "=", projectId)
    .orderBy("p.updated_at", "desc")
    .limit(max)
    .execute();
  return rows.map((r) => ({
    id: r.id,
    status: r.status,
    kinds: r.kinds ?? [],
    updatedAt: r.updated_at,
    decidedAt: r.decided_at,
  }));
}

/**
 * Purpose: save an agent's change of a project part into its open proposal for the project instead of the
 * project (opening one when there is none).
 * Inputs: the transaction; the agent, the project, the part, the whole new document, the version the agent
 * started from, and the part as saved now (null when never saved).
 * Output: the proposal's new version of the part, or "conflict" when the agent started neither from the version
 * it reads (the proposal's, or the saved one while the proposal has not changed the part) nor from the saved one.
 * Starting from the saved version of a part the proposal has changed starts the proposal's part again from the
 * saved part: the new document replaces the proposal's, with the saved version as its base.
 */
export async function proposeDraft(
  tx: Database,
  e: {
    connectionId: string;
    userId: string;
    clientName: string;
    projectId: string;
    kind: string;
    tool: string;
    doc: unknown;
    baseVersion: number | null;
    /** The part as saved now; its document is kept as what the proposal started from. */
    saved: { version: number; doc?: unknown } | null;
  },
): Promise<{ version: number; proposalId: string } | "conflict"> {
  await sql`SELECT pg_advisory_xact_lock(hashtext(${"agent-proposal:" + e.connectionId + ":" + e.projectId}))`.execute(
    tx,
  );
  let p = await tx
    .selectFrom("agent.proposal")
    .select("id")
    .where("connection_id", "=", e.connectionId)
    .where("project_id", "=", e.projectId)
    .where("status", "=", "open")
    .executeTakeFirst();
  const part = p
    ? await tx
        .selectFrom("agent.proposal_part")
        .select(["version", "base_version", "tools"])
        .where("proposal_id", "=", p.id)
        .where("kind", "=", e.kind)
        .executeTakeFirst()
    : undefined;
  const saved = e.saved?.version ?? null;
  const expected = part ? part.version : saved;
  // Started again from the project's own part (the proposal's version wins when the two are the same number).
  const again = part !== undefined && expected !== e.baseVersion && saved === e.baseVersion;
  if (expected !== e.baseVersion && !again) return "conflict";
  if (!p)
    p = await tx
      .insertInto("agent.proposal")
      .values({
        connection_id: e.connectionId,
        user_id: e.userId,
        project_id: e.projectId,
        client_name: e.clientName,
      })
      .returning("id")
      .executeTakeFirstOrThrow();
  const version = (expected ?? 0) + 1;
  // What the proposal's part starts from, so accepting it later merges only the agent's changes (0045).
  const baseDoc = e.saved?.doc === undefined ? null : JSON.stringify(e.saved.doc);
  const tools = [...new Set([...(part?.tools ?? []), e.tool])].slice(0, 50);
  if (part)
    await tx
      .updateTable("agent.proposal_part")
      .set({
        version,
        doc: JSON.stringify(e.doc),
        tools,
        updated_at: new Date(),
        ...(again ? { base_version: saved, base_doc: baseDoc } : {}),
      })
      .where("proposal_id", "=", p.id)
      .where("kind", "=", e.kind)
      .execute();
  else
    await tx
      .insertInto("agent.proposal_part")
      .values({
        proposal_id: p.id,
        kind: e.kind,
        base_version: e.saved?.version ?? null,
        base_doc: baseDoc,
        version,
        doc: JSON.stringify(e.doc),
        tools,
      })
      .execute();
  await tx.updateTable("agent.proposal").set({ updated_at: new Date() }).where("id", "=", p.id).execute();
  return { version, proposalId: p.id };
}

/** One difference between two versions of a document, for people reviewing an agent's change. */
export interface DiffEntry {
  /** Where, as readable steps: `lines › id L3 › headway_min`. */
  path: string;
  op: "added" | "removed" | "changed";
  /** Short JSON of the value before and after (cut at SHOWN chars). */
  before?: string;
  after?: string;
}

const SHOWN = 120;
const short = (v: unknown) => {
  const t = JSON.stringify(v) ?? "null";
  return t.length > SHOWN ? `${t.slice(0, SHOWN - 1)}…` : t;
};
const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
/** An array whose items all have a string or number `id`, matched by it rather than by position. */
const byId = (v: unknown[]) =>
  v.length > 0 &&
  v.every((x) => isObj(x) && (typeof x.id === "string" || typeof x.id === "number")) &&
  new Set(v.map((x) => (x as { id: unknown }).id)).size === v.length;

/**
 * Purpose: what changed from document a to document b, as a list people can read: objects key by key, arrays
 * of objects with ids by id (an item's name, when it has one, is shown with its id), other arrays by position.
 * Inputs: the two documents (null for a part never saved), the most entries to list.
 * Output: the entries, and how many there were in all.
 */
export function jsonDiff(a: unknown, b: unknown, max = 200): { entries: DiffEntry[]; total: number } {
  const entries: DiffEntry[] = [];
  let total = 0;
  const push = (e: DiffEntry) => {
    total++;
    if (entries.length < max) entries.push(e);
  };
  const label = (x: Record<string, unknown>) =>
    `id ${String(x.id)}${typeof x.name === "string" && x.name ? ` (${x.name.slice(0, 40)})` : ""}`;
  const walk = (x: unknown, y: unknown, path: string[]) => {
    const at = path.join(" › ") || "(whole document)";
    if (JSON.stringify(x) === JSON.stringify(y)) return;
    if (x === undefined) return push({ path: at, op: "added", after: short(y) });
    if (y === undefined) return push({ path: at, op: "removed", before: short(x) });
    if (isObj(x) && isObj(y)) {
      for (const k of new Set([...Object.keys(x), ...Object.keys(y)])) walk(x[k], y[k], [...path, k]);
      return;
    }
    if (Array.isArray(x) && Array.isArray(y)) {
      if (byId(x) && byId(y)) {
        const xs = new Map(x.map((v) => [(v as { id: unknown }).id, v as Record<string, unknown>]));
        const ys = new Map(y.map((v) => [(v as { id: unknown }).id, v as Record<string, unknown>]));
        for (const [id, v] of xs) {
          const w = ys.get(id);
          if (w === undefined)
            push({ path: [...path, label(v)].join(" › "), op: "removed", before: short(v) });
          else walk(v, w, [...path, label(w)]);
        }
        for (const [id, w] of ys)
          if (!xs.has(id)) push({ path: [...path, label(w)].join(" › "), op: "added", after: short(w) });
        return;
      }
      for (let i = 0; i < Math.max(x.length, y.length); i++) walk(x[i], y[i], [...path, String(i)]);
      return;
    }
    push({ path: at, op: "changed", before: short(x), after: short(y) });
  };
  walk(a ?? undefined, b ?? undefined, []);
  return { entries, total };
}
