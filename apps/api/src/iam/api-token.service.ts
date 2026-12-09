import { BadRequestException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { AuditService } from "../audit/audit.service";
import { hashToken } from "../auth/session.service";
import { DATABASE, type Database } from "../db/database";
import type { AdminActor } from "../admin/users.service";
import type { Actor } from "./policy";
import {
  API_PERMISSION_IDS,
  API_TOKEN_ROLES,
  type ApiPermission,
  type ApiTokenCall,
  newApiToken,
} from "./api-tokens";

/** The longest an API token may live, and the default (product owner, 2026-12-09). */
export const API_TOKEN_MAX_DAYS = 365;
export const API_TOKEN_DEFAULT_DAYS = 90;
/** At most this many chosen projects per token. */
export const API_TOKEN_MAX_PROJECTS = 200;
/** `last_used_at` is written at most this often per token. */
const TOUCH_MS = 60 * 1000;

/** One token as Administration lists it. The token itself is never shown again after it is made. */
export interface ApiTokenRow {
  id: string;
  name: string;
  permissions: ApiPermission[];
  allProjects: boolean;
  projects: { id: string; name: string }[];
  createdBy: { id: string; name: string | null; email: string | null };
  createdAt: string;
  expiresAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
  /** live, expired, revoked, or maker_lost (its maker is no longer an active Owner or Admin). */
  state: "live" | "expired" | "revoked" | "maker_lost";
}

/** What an Admin asks for when making a token. */
export interface NewApiToken {
  name: string;
  permissions: ApiPermission[];
  /** "all" for every project the maker reaches, or the chosen project ids. */
  projects: "all" | string[];
  expiresInDays: number;
}

/** A resolved token: the person it acts as and what it may do. */
export interface ResolvedApiToken {
  actor: Actor;
  email: string | null;
  displayName: string | null;
  call: ApiTokenCall;
}

const iso = (d: Date | null) => (d ? d.toISOString() : null);
const makerOk = (role: string, status: string) =>
  status === "active" && (API_TOKEN_ROLES as readonly string[]).includes(role);

/** API tokens for scripts: making, listing, revoking and resolving them (docs/api/README.md). */
@Injectable()
export class ApiTokenService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly audit: AuditService,
  ) {}

  /**
   * Purpose: make a token. Inputs: the Admin making it and what it may do. Chosen projects must be projects the
   * maker is a member of. Output: the token (shown once) and its row. Side effects: audit `api_token.create`.
   */
  async create(
    actor: AdminActor,
    input: NewApiToken,
    now = new Date(),
  ): Promise<{ token: string; row: ApiTokenRow }> {
    const permissions = API_PERMISSION_IDS.filter((p) => input.permissions.includes(p));
    if (permissions.length === 0) throw new BadRequestException("tick at least one permission");
    const chosen = input.projects === "all" ? null : [...new Set(input.projects)];
    const projectPermission = permissions.some((p) => p.startsWith("projects:"));
    if (chosen && chosen.length === 0 && projectPermission && !permissions.includes("projects:manage"))
      throw new BadRequestException("choose all projects or at least one project");
    if (chosen && chosen.length > 0) {
      const mine = await this.db
        .selectFrom("project.member")
        .select("project_id")
        .where("user_id", "=", actor.userId)
        .where("project_id", "in", chosen)
        .execute();
      if (mine.length !== chosen.length)
        throw new BadRequestException("a token can only reach projects you are a member of");
    }
    const token = newApiToken();
    const expires = new Date(now.getTime() + input.expiresInDays * 86_400_000);
    const id = await this.db.transaction().execute(async (tx) => {
      const row = await tx
        .insertInto("iam.api_token")
        .values({
          token_hash: hashToken(token),
          name: input.name,
          created_by: actor.userId,
          permissions,
          all_projects: chosen === null,
          created_at: now,
          expires_at: expires,
        })
        .returning("id")
        .executeTakeFirstOrThrow();
      if (chosen && chosen.length > 0)
        await tx
          .insertInto("iam.api_token_project")
          .values(chosen.map((project_id) => ({ token_id: row.id, project_id })))
          .execute();
      await this.audit.append(
        {
          action: "api_token.create",
          objectType: "api_token",
          objectId: row.id,
          actorId: actor.userId,
          actorIpHash: actor.ipHash,
          requestId: actor.requestId,
          after: {
            name: input.name,
            permissions,
            projects: chosen ?? "all",
            expires_at: expires.toISOString(),
          },
        },
        tx,
      );
      return row.id;
    });
    const row = (await this.list(now)).find((r) => r.id === id);
    if (!row) throw new NotFoundException();
    return { token, row };
  }

  /** Purpose: every token of the instance, newest first, for Administration → API tokens. */
  async list(now = new Date()): Promise<ApiTokenRow[]> {
    const rows = await this.db
      .selectFrom("iam.api_token as t")
      .innerJoin("iam.user as u", "u.id", "t.created_by")
      .select([
        "t.id",
        "t.name",
        "t.permissions",
        "t.all_projects",
        "t.created_at",
        "t.expires_at",
        "t.last_used_at",
        "t.revoked_at",
        "t.created_by",
        "u.display_name",
        "u.email",
        "u.instance_role",
        "u.status",
      ])
      .orderBy("t.created_at", "desc")
      .limit(1000)
      .execute();
    const ids = rows.filter((r) => !r.all_projects).map((r) => r.id);
    const projects = ids.length
      ? await this.db
          .selectFrom("iam.api_token_project as tp")
          .innerJoin("project.project as p", "p.id", "tp.project_id")
          .select(["tp.token_id", "p.id", "p.name"])
          .where("tp.token_id", "in", ids)
          .where("p.deleted_at", "is", null)
          .orderBy("p.name")
          .execute()
      : [];
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      permissions: r.permissions.filter((p): p is ApiPermission =>
        API_PERMISSION_IDS.includes(p as ApiPermission),
      ),
      allProjects: r.all_projects,
      projects: projects.filter((p) => p.token_id === r.id).map((p) => ({ id: p.id, name: p.name })),
      createdBy: { id: r.created_by, name: r.display_name, email: r.email },
      createdAt: r.created_at.toISOString(),
      expiresAt: r.expires_at.toISOString(),
      lastUsedAt: iso(r.last_used_at),
      revokedAt: iso(r.revoked_at),
      state: r.revoked_at
        ? "revoked"
        : r.expires_at <= now
          ? "expired"
          : makerOk(r.instance_role, r.status)
            ? "live"
            : "maker_lost",
    }));
  }

  /**
   * Purpose: revoke a token at once. Any Owner or Admin may revoke any token. Output: the token list.
   * Side effects: audit `api_token.revoke`. Revoking a revoked token changes nothing.
   */
  async revoke(actor: AdminActor, id: string, now = new Date()): Promise<ApiTokenRow[]> {
    const t = await this.db
      .selectFrom("iam.api_token")
      .select(["name", "revoked_at"])
      .where("id", "=", id)
      .executeTakeFirst();
    if (!t) throw new NotFoundException("no such API token");
    if (!t.revoked_at)
      await this.db.transaction().execute(async (tx) => {
        await tx
          .updateTable("iam.api_token")
          .set({ revoked_at: now, revoked_by: actor.userId })
          .where("id", "=", id)
          .execute();
        await this.audit.append(
          {
            action: "api_token.revoke",
            objectType: "api_token",
            objectId: id,
            actorId: actor.userId,
            actorIpHash: actor.ipHash,
            requestId: actor.requestId,
            before: { name: t.name },
          },
          tx,
        );
      });
    return this.list(now);
  }

  /**
   * Purpose: look up a token sent by a script. Output: whom it acts as and what it may do, or null when it is
   * unknown, revoked or expired, or its maker is no longer an active Owner or Admin. The maker's current role is
   * used, so a token never has more rights than its maker has now. Side effects: notes when it was last used.
   */
  async resolve(token: string, now = new Date()): Promise<ResolvedApiToken | null> {
    const row = await this.db
      .selectFrom("iam.api_token as t")
      .innerJoin("iam.user as u", "u.id", "t.created_by")
      .select([
        "t.id",
        "t.name",
        "t.permissions",
        "t.all_projects",
        "t.expires_at",
        "t.revoked_at",
        "t.last_used_at",
      ])
      .select(["u.id as user_id", "u.instance_role", "u.status", "u.email", "u.display_name"])
      .where("t.token_hash", "=", hashToken(token))
      .executeTakeFirst();
    if (!row || row.revoked_at || row.expires_at <= now) return null;
    if (!makerOk(row.instance_role, row.status)) return null;
    const projects = row.all_projects
      ? null
      : new Set(
          (
            await this.db
              .selectFrom("iam.api_token_project")
              .select("project_id")
              .where("token_id", "=", row.id)
              .execute()
          ).map((p) => p.project_id),
        );
    if (!row.last_used_at || now.getTime() - row.last_used_at.getTime() > TOUCH_MS)
      await this.db
        .updateTable("iam.api_token")
        .set({ last_used_at: now })
        .where("id", "=", row.id)
        .execute();
    return {
      actor: { userId: row.user_id, role: row.instance_role, status: row.status },
      email: row.email,
      displayName: row.display_name,
      call: {
        id: row.id,
        name: row.name,
        createdBy: row.user_id,
        permissions: new Set(
          row.permissions.filter((p): p is ApiPermission => API_PERMISSION_IDS.includes(p as ApiPermission)),
        ),
        projects,
      },
    };
  }
}
