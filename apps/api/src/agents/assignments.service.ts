import { Inject, Injectable } from "@nestjs/common";
import { sql } from "kysely";
import { AuditService } from "../audit/audit.service";
import { DATABASE, type Database } from "../db/database";
import { mayUseAgents, type Scope, SCOPE_IDS } from "./oauth";
import { OAuthError, OAuthService } from "./oauth.service";

/** Who is calling, for the audit log. */
export interface CallerMeta {
  userId: string;
  ipHash: string | null;
  requestId: string | null;
}

/** What an Admin sets up: the agent's name, scopes and lifetime, and the one person or the group it is for. */
export interface NewAssignment {
  name: string;
  scopes: Scope[];
  expiresInDays: number;
  userId: string | null;
  group: string | null;
}

/** At most this many assignments are listed (newest first). */
const LIST_LIMIT = 500;

/**
 * Agents an Admin sets up for people (ADR-0035, migration 0037), and the instance-wide list of connected agents.
 *
 * An Admin never receives a token: an assignment only offers an agent. Each person it reaches accepts it in Connected
 * agents, chooses its projects there and receives the personal access token, so the agent acts with that person's
 * rights and only in projects that person is a member of. A group assignment reaches the people whose sign-in
 * provider groups hold the group at the time they look; each who accepts gets a connection of their own.
 */
@Injectable()
export class AssignmentsService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly oauth: OAuthService,
    private readonly audit: AuditService,
  ) {}

  /**
   * Purpose: every live agent connection of the instance (Admins): who it belongs to, what it is, its scopes, how many
   * projects its session works in and, for one an Admin set up, who set it up. Project names are left out, since an
   * Admin may not be a member of those projects.
   * Output: newest first.
   */
  async allConnections() {
    const now = new Date();
    const rows = await this.db
      .selectFrom("agent.connection as c")
      .innerJoin("iam.user as u", "u.id", "c.user_id")
      .leftJoin("agent.client as k", "k.id", "c.client_id")
      .leftJoin("agent.assignment_answer as aa", "aa.connection_id", "c.id")
      .leftJoin("agent.assignment as a", "a.id", "aa.assignment_id")
      .leftJoin("iam.user as by", "by.id", "a.created_by")
      .select([
        "c.id",
        "c.kind",
        "c.name",
        "c.scopes",
        "c.session",
        "c.created_at",
        "c.last_used_at",
        "c.expires_at",
        "c.model",
        "k.name as client_name",
        "u.id as user_id",
        "u.email",
        "u.display_name",
        "a.id as assignment_id",
        "a.group_value",
        "by.email as by_email",
        "by.display_name as by_name",
        sql<number>`(SELECT count(*)::int FROM agent.session_project s
          JOIN project.project p ON p.id = s.project_id AND p.deleted_at IS NULL
          WHERE s.connection_id = c.id)`.as("project_count"),
      ])
      .where("c.revoked_at", "is", null)
      .where((eb) => eb.or([eb("c.expires_at", "is", null), eb("c.expires_at", ">", now)]))
      .orderBy("c.created_at", "desc")
      .execute();
    return rows.map((r) => ({
      id: r.id,
      kind: r.kind,
      name: r.name,
      /** The AI model shown after the name, or null. */
      model: r.model,
      app: r.client_name,
      user: { id: r.user_id, email: r.email, displayName: r.display_name },
      scopes: r.scopes,
      /** How many projects the session works in, or null for an account session. */
      projectCount: r.session === "projects" ? r.project_count : null,
      createdAt: r.created_at,
      lastUsedAt: r.last_used_at,
      expiresAt: r.expires_at,
      /** Set when an Admin set the agent up: who did, and the group it went to (null when sent to the person). */
      assignedBy: r.assignment_id
        ? { email: r.by_email, displayName: r.by_name, group: r.group_value }
        : null,
    }));
  }

  /**
   * Purpose: the assignments Admins made (Admins), with who they are for and how they were answered.
   * Output: newest first; for a group, the people who accepted or declined so far.
   */
  async list() {
    const rows = await this.db
      .selectFrom("agent.assignment as a")
      .innerJoin("iam.user as by", "by.id", "a.created_by")
      .leftJoin("iam.user as u", "u.id", "a.user_id")
      .select([
        "a.id",
        "a.name",
        "a.scopes",
        "a.expires_in_days",
        "a.group_value",
        "a.created_at",
        "u.id as user_id",
        "u.email",
        "u.display_name",
        "by.email as by_email",
        "by.display_name as by_name",
        sql<number>`(SELECT count(*)::int FROM agent.assignment_answer x
          WHERE x.assignment_id = a.id AND x.answer = 'accepted')`.as("accepted"),
        sql<number>`(SELECT count(*)::int FROM agent.assignment_answer x
          WHERE x.assignment_id = a.id AND x.answer = 'declined')`.as("declined"),
      ])
      .orderBy("a.created_at", "desc")
      .limit(LIST_LIMIT)
      .execute();
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      scopes: r.scopes,
      expiresInDays: r.expires_in_days,
      user: r.user_id ? { id: r.user_id, email: r.email, displayName: r.display_name } : null,
      group: r.group_value,
      createdAt: r.created_at,
      createdBy: { email: r.by_email, displayName: r.by_name },
      accepted: r.accepted,
      declined: r.declined,
    }));
  }

  /**
   * Purpose: set up an agent for one person or a group (Admins). Nothing can act until a person accepts it.
   * Output: the new assignment's id. Throws OAuthError 400 when the person does not exist, is not active or may not
   * use agents. Side effects: assignment row and audit record.
   */
  async create(admin: CallerMeta, a: NewAssignment): Promise<{ id: string }> {
    if (a.userId) {
      const u = await this.db
        .selectFrom("iam.user")
        .select(["instance_role", "status"])
        .where("id", "=", a.userId)
        .executeTakeFirst();
      if (!u || !mayUseAgents(u.instance_role, u.status))
        throw new OAuthError("invalid_request", "This person cannot use agents.", 400);
    }
    const scopes = SCOPE_IDS.filter((s) => a.scopes.includes(s));
    return this.db.transaction().execute(async (tx) => {
      const row = await tx
        .insertInto("agent.assignment")
        .values({
          name: a.name,
          scopes,
          expires_in_days: a.expiresInDays,
          user_id: a.userId,
          group_value: a.userId ? null : a.group,
          created_by: admin.userId,
        })
        .returning("id")
        .executeTakeFirstOrThrow();
      await this.audit.append(
        {
          action: "agent.assignment_created",
          objectType: "agent_assignment",
          objectId: row.id,
          actorId: admin.userId,
          actorIpHash: admin.ipHash,
          requestId: admin.requestId,
          after: {
            name: a.name,
            scopes,
            expires_in_days: a.expiresInDays,
            user: a.userId,
            group: a.userId ? null : a.group,
          },
        },
        tx,
      );
      return { id: row.id };
    });
  }

  /**
   * Purpose: the group names Admins can pick from: the groups sign-in providers sent for active people, and the groups
   * of the group mappings. Output: sorted, at most 1000.
   */
  async knownGroups(): Promise<string[]> {
    const { rows } = await sql<{ g: string }>`
      SELECT DISTINCT g FROM (
        SELECT jsonb_array_elements_text(i.groups) AS g FROM iam.identity i
          JOIN iam."user" u ON u.id = i.user_id AND u.status = 'active'
          WHERE jsonb_typeof(i.groups) = 'array'
        UNION SELECT group_value FROM iam.group_mapping
      ) x WHERE length(g) BETWEEN 1 AND 200 ORDER BY g LIMIT 1000`.execute(this.db);
    return rows.map((r) => r.g);
  }

  /** The assignments waiting for this person's answer: for them, or for a group they are in now. */
  private pending(userId: string) {
    return this.db
      .selectFrom("agent.assignment as a")
      .innerJoin("iam.user as by", "by.id", "a.created_by")
      .select([
        "a.id",
        "a.name",
        "a.scopes",
        "a.expires_in_days",
        "a.group_value",
        "a.created_at",
        "by.email as by_email",
        "by.display_name as by_name",
      ])
      .where((eb) =>
        eb.or([
          eb("a.user_id", "=", userId),
          eb.and([
            eb("a.group_value", "is not", null),
            sql<boolean>`EXISTS (SELECT 1 FROM iam.identity i
              WHERE i.user_id = ${userId}::uuid AND jsonb_typeof(i.groups) = 'array' AND i.groups ? a.group_value)`,
          ]),
        ]),
      )
      .where(({ not, exists, selectFrom }) =>
        not(
          exists(
            selectFrom("agent.assignment_answer as x")
              .select("x.user_id")
              .whereRef("x.assignment_id", "=", "a.id")
              .where("x.user_id", "=", userId),
          ),
        ),
      );
  }

  /** Purpose: the agents Admins set up for this person that wait for their answer. Output: newest first. */
  async offers(userId: string) {
    const rows = await this.pending(userId).orderBy("a.created_at", "desc").limit(100).execute();
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      scopes: r.scopes,
      expiresInDays: r.expires_in_days,
      group: r.group_value,
      createdAt: r.created_at,
      createdBy: { email: r.by_email, displayName: r.by_name },
    }));
  }

  /**
   * Purpose: accept an agent an Admin set up: make it a personal access token of this person, whose session works in
   * the projects they chose (projects they are a member of) or is an account session.
   * Output: the token, shown once, or null when there is no such offer waiting for this person. Throws OAuthError 400
   * for projects the person may not choose. Side effects: connection, token, answer and audit records, together.
   */
  async accept(user: CallerMeta, id: string, projectIds: string[] | null) {
    const a = await this.pending(user.userId).where("a.id", "=", id).executeTakeFirst();
    if (!a) return null;
    const scopes = a.scopes.filter((s): s is Scope => SCOPE_IDS.includes(s as Scope));
    if (!scopes.length) return null;
    return this.oauth.createPat(
      user,
      a.name,
      scopes,
      a.expires_in_days,
      projectIds,
      async (tx, connectionId) => {
        // The primary key stops a second answer, so two accepts at once make one token.
        await tx
          .insertInto("agent.assignment_answer")
          .values({
            assignment_id: a.id,
            user_id: user.userId,
            answer: "accepted",
            connection_id: connectionId,
          })
          .execute();
        await this.audit.append(
          {
            action: "agent.assignment_accepted",
            objectType: "agent_assignment",
            objectId: a.id,
            actorId: user.userId,
            actorIpHash: user.ipHash,
            requestId: user.requestId,
            after: { connection: connectionId, name: a.name },
          },
          tx,
        );
      },
    );
  }

  /** Purpose: decline an agent an Admin set up. Output: false when there is no such offer waiting for this person. */
  async decline(user: CallerMeta, id: string): Promise<boolean> {
    const a = await this.pending(user.userId).where("a.id", "=", id).executeTakeFirst();
    if (!a) return false;
    await this.db.transaction().execute(async (tx) => {
      await tx
        .insertInto("agent.assignment_answer")
        .values({ assignment_id: a.id, user_id: user.userId, answer: "declined", connection_id: null })
        .onConflict((oc) => oc.doNothing())
        .execute();
      await this.audit.append(
        {
          action: "agent.assignment_declined",
          objectType: "agent_assignment",
          objectId: a.id,
          actorId: user.userId,
          actorIpHash: user.ipHash,
          requestId: user.requestId,
          after: { name: a.name },
        },
        tx,
      );
    });
    return true;
  }
}
