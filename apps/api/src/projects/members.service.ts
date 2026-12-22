import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from "@nestjs/common";
import { sql } from "kysely";
import type { Database, ProjectRole, ProjectVisibility } from "../db/database";
import { projectParticipants } from "./participants";
import type {
  MemberSuggestion,
  ProjectActor,
  ProjectMember,
  ProjectsCore,
  ProjectSummary,
} from "./projects.service";

/**
 * A project's members and sharing: who has access with which role, public or private, and the settings only its
 * Owners change (the agents chat and whether Viewers comment). ProjectsService makes it and calls it; controllers and
 * agent tools keep calling ProjectsService.
 */
export class ProjectMembersService {
  constructor(private readonly core: ProjectsCore) {}

  /**
   * Purpose: the people with access, owner first. Any member may see who else has access; people who only see
   * the project because it is public may not (403), so members' e-mail addresses stay among the members.
   */
  async members(actor: ProjectActor, id: string): Promise<ProjectMember[]> {
    const { viaPublic } = await this.core.load(actor, id, "read");
    if (viaPublic) throw new ForbiddenException("only members see who has access");
    const rows = await this.core.db
      .selectFrom("project.member as m")
      .innerJoin("iam.user as u", "u.id", "m.user_id")
      .select(["m.user_id", "m.role", "u.display_name", "u.email"])
      .where("m.project_id", "=", id)
      .where("u.status", "<>", "deleted")
      .orderBy(sql`array_position(array['owner','editor','commenter','viewer'], m.role)`)
      .orderBy("u.display_name")
      .execute();
    return rows.map((r) => ({
      userId: r.user_id,
      displayName: r.display_name,
      email: r.email,
      role: r.role,
    }));
  }

  /**
   * Purpose: give a person access, by the e-mail they sign in with. Owners only. The person must have signed
   * in to this instance at least once. Audit `project.member_added`.
   */
  async addMember(
    actor: ProjectActor,
    id: string,
    email: string,
    role: Exclude<ProjectRole, "owner">,
  ): Promise<ProjectMember[]> {
    await this.core.db.transaction().execute(async (tx) => {
      await this.core.load(actor, id, "manage", tx, true);
      const user = await tx
        .selectFrom("iam.user")
        .select(["id", "status", "instance_role"])
        .where(sql`lower(email)`, "=", email.toLowerCase())
        // Only an address the sign-in provider verified: anyone could put another person's e-mail on an
        // account at a provider that does not check it.
        .where("email_verified", "=", true)
        .where("status", "=", "active")
        .orderBy("last_login_at", "desc")
        .executeTakeFirst();
      if (!user)
        throw new NotFoundException(
          "nobody with that verified e-mail has signed in to this MobSimLab yet; they need to sign in once, with a provider that verifies e-mail addresses",
        );
      if (user.instance_role === "restricted") throw new ConflictException("that account is restricted");
      const existing = await tx
        .selectFrom("project.member")
        .select("role")
        .where("project_id", "=", id)
        .where("user_id", "=", user.id)
        .executeTakeFirst();
      if (existing) throw new ConflictException("that person already has access");
      await tx
        .insertInto("project.member")
        .values({ project_id: id, user_id: user.id, role, added_by: actor.userId })
        .execute();
      await this.core.log(actor, id, "project.member_added", null, { userId: user.id, role }, tx);
    });
    await this.core.listsChanged(id);
    return this.members(actor, id);
  }

  /**
   * Purpose: people the Owner may want to add, while typing in the share dialog: active users of this instance with
   * a verified e-mail (the only ones `addMember` takes) whose name or e-mail contains `query`, not restricted and not
   * yet in the project, and who already share another project with the Owner: any project's Owner could otherwise
   * list every e-mail address on the instance (code review 2026-12-21, H6; product owner chose this). Anyone else is
   * added by typing their whole e-mail. Owners only (they are the ones who add people). Output: at most 8, by name.
   */
  async memberSuggestions(actor: ProjectActor, id: string, query: string): Promise<MemberSuggestion[]> {
    await this.core.load(actor, id, "manage");
    const like = `%${query.toLowerCase().replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const rows = await this.core.db
      .selectFrom("iam.user as u")
      .select(["u.id", "u.display_name", "u.email", "u.picture_hash"])
      .where("u.status", "=", "active")
      .where("u.email_verified", "=", true)
      .where("u.email", "is not", null)
      .where("u.instance_role", "!=", "restricted")
      .where((eb) =>
        eb.or([eb(sql`lower(u.display_name)`, "like", like), eb(sql`lower(u.email)`, "like", like)]),
      )
      .where(({ not, exists, selectFrom }) =>
        not(
          exists(
            selectFrom("project.member as m")
              .select("m.user_id")
              .whereRef("m.user_id", "=", "u.id")
              .where("m.project_id", "=", id),
          ),
        ),
      )
      .where(({ exists, selectFrom }) =>
        exists(
          selectFrom("project.member as theirs")
            .innerJoin("project.member as mine", "mine.project_id", "theirs.project_id")
            .innerJoin("project.project as together", "together.id", "theirs.project_id")
            .select("theirs.user_id")
            .where("together.deleted_at", "is", null)
            .whereRef("theirs.user_id", "=", "u.id")
            .where("mine.user_id", "=", actor.userId),
        ),
      )
      .orderBy(sql`lower(coalesce(u.display_name, u.email))`)
      .limit(8)
      .execute();
    return rows.map((r) => ({
      userId: r.id,
      displayName: r.display_name,
      email: r.email ?? "",
      picture: r.picture_hash,
    }));
  }

  /** Purpose: change a member's role. Owners only; the owner's own role cannot change here. */
  async setMemberRole(
    actor: ProjectActor,
    id: string,
    userId: string,
    role: Exclude<ProjectRole, "owner">,
  ): Promise<ProjectMember[]> {
    await this.core.db.transaction().execute(async (tx) => {
      await this.core.load(actor, id, "manage", tx, true);
      const m = await this.member(tx, id, userId);
      if (m.role === "owner") throw new ConflictException("the owner's role cannot be changed");
      await tx
        .updateTable("project.member")
        .set({ role })
        .where("project_id", "=", id)
        .where("user_id", "=", userId)
        .execute();
      await this.core.log(
        actor,
        id,
        "project.member_role_changed",
        { userId, role: m.role },
        { userId, role },
        tx,
      );
    });
    await this.core.listsChanged(id);
    return this.members(actor, id);
  }

  /** Purpose: remove a member. Owners remove anyone but themselves; any other member may leave. */
  async removeMember(actor: ProjectActor, id: string, userId: string): Promise<void> {
    await this.core.db.transaction().execute(async (tx) => {
      const self = userId === actor.userId;
      await this.core.load(actor, id, self ? "read" : "manage", tx, true);
      const m = await this.member(tx, id, userId);
      if (m.role === "owner") throw new ConflictException("the owner cannot be removed");
      await tx
        .deleteFrom("project.member")
        .where("project_id", "=", id)
        .where("user_id", "=", userId)
        .execute();
      await this.core.log(
        actor,
        id,
        self ? "project.member_left" : "project.member_removed",
        { userId, role: m.role },
        null,
        tx,
      );
    });
    // Their open windows stop seeing the project and its people.
    this.core.live?.kick(id, userId);
    await this.core.listsChanged(id, [userId]);
  }

  /**
   * Purpose: make a project public or private again. Owners only (10 §1.1).
   * Inputs: the new visibility; `licenceAccepted` must be true to make a project public, after the Owner has seen
   * that its OpenStreetMap-derived data is shared under the ODbL (C-12).
   * Side effects: audit `project.visibility_changed` with the old and new visibility. 409 when nothing changes.
   */
  async setVisibility(
    actor: ProjectActor,
    id: string,
    visibility: ProjectVisibility,
    licenceAccepted: boolean,
  ): Promise<ProjectSummary> {
    await this.core.db.transaction().execute(async (tx) => {
      const { row } = await this.core.load(actor, id, "manage", tx, true);
      if (row.visibility === visibility) throw new ConflictException(`project is already ${visibility}`);
      if (visibility === "public" && !licenceAccepted)
        throw new BadRequestException("confirm the licence notice before making the project public");
      await tx.updateTable("project.project").set({ visibility }).where("id", "=", id).execute();
      await this.core.log(
        actor,
        id,
        "project.visibility_changed",
        { visibility: row.visibility },
        visibility === "public" ? { visibility, licenceAccepted: true } : { visibility },
        tx,
      );
    });
    await this.core.listsChanged(id, [], true);
    return this.core.get(actor, id);
  }

  /**
   * Purpose: open the shared tab of the agents chat to every member and all their agent sessions in the project, or
   * close it again so each person's shared tab is their own (ADR-0035, migration 0036). Owners only.
   * Side effects: audit `project.agent_chat_shared_changed` when it changes.
   */
  async setAgentChatShared(actor: ProjectActor, id: string, shared: boolean): Promise<void> {
    await this.core.db.transaction().execute(async (tx) => {
      await this.core.load(actor, id, "manage", tx, true);
      const row = await tx
        .selectFrom("project.project")
        .select("agent_chat_shared")
        .where("id", "=", id)
        .executeTakeFirstOrThrow();
      if (row.agent_chat_shared === shared) return;
      await tx
        .updateTable("project.project")
        .set({ agent_chat_shared: shared })
        .where("id", "=", id)
        .execute();
      await this.core.log(
        actor,
        id,
        "project.agent_chat_shared_changed",
        { shared: row.agent_chat_shared },
        { shared },
        tx,
      );
    });
  }

  /**
   * Purpose: choose how long the project's agents chat keeps its messages: `days` (AGENT_CHAT_KEEP_DAYS), or null
   * to keep them for good (migration 0048). Owners only. Output: the setting before the change.
   * Side effects: audit `project.agent_chat_keep_changed` when it changes.
   */
  async setAgentChatKeepDays(actor: ProjectActor, id: string, days: number | null): Promise<number | null> {
    return this.core.db.transaction().execute(async (tx) => {
      await this.core.load(actor, id, "manage", tx, true);
      const row = await tx
        .selectFrom("project.project")
        .select("agent_chat_keep_days")
        .where("id", "=", id)
        .executeTakeFirstOrThrow();
      if (row.agent_chat_keep_days === days) return days;
      await tx
        .updateTable("project.project")
        .set({ agent_chat_keep_days: days })
        .where("id", "=", id)
        .execute();
      await this.core.log(
        actor,
        id,
        "project.agent_chat_keep_changed",
        { days: row.agent_chat_keep_days },
        { days },
        tx,
      );
      return row.agent_chat_keep_days;
    });
  }

  /**
   * Purpose: choose the agent sessions that keep the shared summary of the project's agents chat: the keeper and
   * a fallback (each one of the project's live agent sessions, or null). Owners only.
   * Side effects: audit `project.agent_chat_summary_keeper_changed` when it changes.
   * Throws: 400 for a session that does not work in the project; the refusals of `load`.
   */
  async setAgentChatSummaryKeeper(
    actor: ProjectActor,
    id: string,
    keeper: string | null,
    fallback: string | null,
  ): Promise<void> {
    await this.core.db.transaction().execute(async (tx) => {
      await this.core.load(actor, id, "manage", tx, true);
      const agents = (await projectParticipants(this.core.db, id, null)).agents;
      for (const x of [keeper, fallback])
        if (x !== null && !agents.some((a) => a.id === x))
          throw new BadRequestException("that agent session does not work in this project");
      const row = await tx
        .selectFrom("project.project")
        .select(["agent_chat_summary_keeper", "agent_chat_summary_fallback"])
        .where("id", "=", id)
        .executeTakeFirstOrThrow();
      if (row.agent_chat_summary_keeper === keeper && row.agent_chat_summary_fallback === fallback) return;
      await tx
        .updateTable("project.project")
        .set({ agent_chat_summary_keeper: keeper, agent_chat_summary_fallback: fallback })
        .where("id", "=", id)
        .execute();
      await this.core.log(
        actor,
        id,
        "project.agent_chat_summary_keeper_changed",
        { keeper: row.agent_chat_summary_keeper, fallback: row.agent_chat_summary_fallback },
        { keeper, fallback },
        tx,
      );
    });
  }

  /**
   * Purpose: let the project's Viewers comment on its objects, or stop them (Project preferences). Owners only.
   * Side effects: audit `project.viewers_comment_changed` when it changes.
   */
  async setViewersComment(actor: ProjectActor, id: string, allowed: boolean): Promise<void> {
    await this.core.db.transaction().execute(async (tx) => {
      await this.core.load(actor, id, "manage", tx, true);
      const row = await tx
        .selectFrom("project.project")
        .select("viewers_comment")
        .where("id", "=", id)
        .executeTakeFirstOrThrow();
      if (row.viewers_comment === allowed) return;
      await tx
        .updateTable("project.project")
        .set({ viewers_comment: allowed })
        .where("id", "=", id)
        .execute();
      await this.core.log(
        actor,
        id,
        "project.viewers_comment_changed",
        { allowed: row.viewers_comment },
        { allowed },
        tx,
      );
    });
  }

  private async member(db: Database, projectId: string, userId: string) {
    const m = await db
      .selectFrom("project.member")
      .select("role")
      .where("project_id", "=", projectId)
      .where("user_id", "=", userId)
      .executeTakeFirst();
    if (!m) throw new NotFoundException("that person has no access to this project");
    return m;
  }
}
