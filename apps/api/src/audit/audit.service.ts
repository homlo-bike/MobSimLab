import { Inject, Injectable } from "@nestjs/common";
import { type Kysely, sql } from "kysely";
import { DATABASE, type Database, type DB } from "../db/database";
import { apiTokenCall } from "../iam/api-tokens";

/** Chain for instance-level (admin) actions. Each project has its own chain, `projectChain(id)`. */
export const INSTANCE_CHAIN = "instance";

/** Purpose: the audit chain of one project (04 §3.4: one chain per project). */
export const projectChain = (projectId: string): string => `project:${projectId}`;

/** One audit entry (04 §3.4). */
export interface AuditEntry {
  action: string;
  objectType: string;
  objectId?: string | null;
  projectId?: string | null;
  actorId?: string | null;
  actorIpHash?: string | null;
  before?: unknown;
  after?: unknown;
  reason?: string | null;
  requestId?: string | null;
  chain?: string;
}

/** Writes and verifies the hash-chained audit log through the `audit.append` database function. */
@Injectable()
export class AuditService {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  /**
   * Purpose: append an entry, inside the caller's transaction when one is given.
   * Output: the record id. Side effects: inserts into audit.record and moves the chain head.
   * A change a script made with an API token names the token in `after` (`apiToken: { id, name }`).
   */
  async append(entry: AuditEntry, tx: Kysely<DB> = this.db): Promise<string> {
    const json = (v: unknown) => (v === undefined || v === null ? null : JSON.stringify(v));
    const token = apiTokenCall();
    if (token) entry = { ...entry, after: withToken(entry.after, { id: token.id, name: token.name }) };
    const { rows } = await sql<{ id: string }>`
      SELECT audit.append(${entry.chain ?? INSTANCE_CHAIN}, ${entry.actorId ?? null}::uuid, ${entry.actorIpHash ?? null},
        ${entry.action}, ${entry.objectType}, ${entry.objectId ?? null}, ${entry.projectId ?? null}::uuid,
        ${json(entry.before)}::jsonb, ${json(entry.after)}::jsonb, ${entry.reason ?? null}, ${entry.requestId ?? null}) AS id`.execute(
      tx,
    );
    return String(rows[0]?.id);
  }

  /**
   * Purpose: verify one chain.
   * Output: null if intact, otherwise the sequence number of the first broken record.
   */
  async verify(chain = INSTANCE_CHAIN): Promise<number | null> {
    const { rows } = await sql<{ broken: string | null }>`SELECT audit.verify(${chain}) AS broken`.execute(
      this.db,
    );
    const b = rows[0]?.broken;
    return b === null || b === undefined ? null : Number(b);
  }
}

/** Purpose: name the API token in an audit entry's `after`, keeping what was there. */
function withToken(after: unknown, apiToken: { id: string; name: string }): unknown {
  if (after === undefined || after === null) return { apiToken };
  if (typeof after === "object" && !Array.isArray(after)) return { ...after, apiToken };
  return { value: after, apiToken };
}
