import { randomBytes } from "node:crypto";
import { BadRequestException, Inject, Injectable, Logger } from "@nestjs/common";
import { sql } from "kysely";
import { AuditService } from "../audit/audit.service";
import { APP_CONFIG } from "../config/config.module";
import type { AppConfig } from "../config/env";
import { DATABASE, type Database, type InstanceRole } from "../db/database";
import {
  ACCESS_TTL_S,
  CODE_TTL_S,
  CONSENT_TTL_S,
  mayUseAgents,
  newToken,
  parseScopes,
  pkceOk,
  REFRESH_IDLE_S,
  redirectMatches,
  type Scope,
  SCOPE_IDS,
  tokenHash,
  validRedirectUri,
} from "./oauth";
import { agentUsage, type ProjectAccess } from "./agent-call";
import { BAD_TEAM, MAX_TEAMS, cleanTeams } from "./chat-groups";
import { agentLabel, cleanModel } from "./agent-label";

/** An OAuth error (RFC 6749 §5.2 / RFC 7591 §3.2.2) with its HTTP status. */
export class OAuthError extends Error {
  constructor(
    readonly error: string,
    readonly description: string,
    readonly status = 400,
  ) {
    super(description);
  }
}

/** Who is calling through an agent token. */
export interface AgentPrincipal {
  userId: string;
  role: InstanceRole;
  connectionId: string;
  /** Client name (OAuth) or token name (personal access token). */
  clientName: string;
  /** OAuth client id, or null for a personal access token. */
  clientId: string | null;
  scopes: Scope[];
  /** Access to projects without their own setting (ADR-0035, agent extras); write when absent. */
  defaultAccess?: ProjectAccess;
  /** Projects with their own access setting, by project id. */
  projectAccess?: Record<string, ProjectAccess>;
  /**
   * The projects this agent session works in, or null for an account session (migration 0035). Always set for a
   * token; left out only by tests that build a server without a session kind.
   */
  sessionProjects?: string[] | null;
}

/** What the person set for one agent connection (ADR-0035, agent extras). */
export interface ConnectionSettings {
  defaultAccess: ProjectAccess;
  projects: { projectId: string; access: ProjectAccess }[];
  /** Most runs started in 24 hours, or null for no limit. */
  runsPerDay: number | null;
  /** Most worker minutes of the runs started in 24 hours, or null for no limit. */
  computeMinutesPerDay: number | null;
  /** Team names for team mentions in the agents chat (chat-groups.ts); absent: unchanged. */
  teams?: string[];
  /** The AI model, such as Gemini, shown after the name (agent-label.ts); null or empty: none; absent: unchanged. */
  model?: string | null;
}

/** Most projects with their own setting on one connection. */
export const MAX_PROJECT_SETTINGS = 500;

export interface TokenResponse {
  access_token: string;
  token_type: "Bearer";
  expires_in: number;
  refresh_token: string;
  scope: string;
}

/** Throttle for last-used updates. */
const TOUCH_MS = 60_000;
/** Most projects one agent session may work in. */
export const MAX_SESSION_PROJECTS = 50;
/** Self-registered clients nobody connected within this time are deleted (see removeUnusedClients). */
export const UNUSED_CLIENT_MS = 24 * 3600 * 1000;

/**
 * The authorization server for agent connections (ADR-0035 §2): Dynamic Client Registration, consent,
 * authorization codes with PKCE and resource indicators, rotating refresh tokens, revocation, personal access
 * tokens, and bearer token resolution for `/mcp`. The effective rights are always the token's scopes capped by
 * the user's current role: a user demoted to Viewer or suspended loses every agent on the next call.
 */
@Injectable()
export class OAuthService {
  /** Token replays (WARN, so they are also kept in the database for 30 days). */
  private readonly security = new Logger("security");

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly audit: AuditService,
  ) {}

  /** Purpose: base URL ending in "/" for endpoint URLs. */
  private base(): URL {
    const u = new URL(this.config.publicUrl.href);
    if (!u.pathname.endsWith("/")) u.pathname += "/";
    return u;
  }

  /** Purpose: the MCP endpoint URL, which is also the protected resource identifier (RFC 8707, RFC 9728). */
  resource(): string {
    return new URL("mcp", this.base()).href;
  }

  /** Purpose: issuer identifier of the authorization server (RFC 8414). */
  issuer(): string {
    return this.base().href.replace(/\/$/, "");
  }

  /** Purpose: Protected Resource Metadata (RFC 9728) for `/mcp`. */
  async resourceMetadata() {
    const inst = await this.db.selectFrom("iam.instance").select("name").executeTakeFirstOrThrow();
    return {
      resource: this.resource(),
      authorization_servers: [this.issuer()],
      scopes_supported: SCOPE_IDS,
      bearer_methods_supported: ["header"],
      resource_name:
        inst.name.trim().toLowerCase() === "mobsimlab" ? "MobSimLab" : `${inst.name} (MobSimLab)`,
      resource_documentation: "https://github.com/homlo-bike/MobSimLab/blob/main/docs/user/ai-agents.md",
    };
  }

  /** Purpose: Authorization Server Metadata (RFC 8414). */
  async serverMetadata() {
    const reg = await this.registrationOpen();
    const u = (p: string) => new URL(p, this.base()).href;
    return {
      issuer: this.issuer(),
      authorization_endpoint: u("oauth/authorize"),
      token_endpoint: u("oauth/token"),
      revocation_endpoint: u("oauth/revoke"),
      ...(reg ? { registration_endpoint: u("oauth/register") } : {}),
      scopes_supported: SCOPE_IDS,
      response_types_supported: ["code"],
      response_modes_supported: ["query"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      token_endpoint_auth_methods_supported: ["none"],
      revocation_endpoint_auth_methods_supported: ["none"],
      code_challenge_methods_supported: ["S256"],
      authorization_response_iss_parameter_supported: true,
    };
  }

  private async registrationOpen(): Promise<boolean> {
    const i = await this.db.selectFrom("iam.instance").select("agent_registration").executeTakeFirstOrThrow();
    return i.agent_registration;
  }

  /**
   * Purpose: Dynamic Client Registration (RFC 7591) of a public client.
   * Output: the client information response. Throws OAuthError when switched off or the metadata is invalid.
   */
  async register(body: Record<string, unknown>) {
    if (!(await this.registrationOpen()))
      throw new OAuthError(
        "access_denied",
        "Client registration is switched off on this instance; ask an administrator",
        403,
      );
    const uris = body.redirect_uris;
    if (
      !Array.isArray(uris) ||
      uris.length === 0 ||
      uris.length > 10 ||
      !uris.every((u) => typeof u === "string")
    )
      throw new OAuthError("invalid_redirect_uri", "redirect_uris must list 1 to 10 URIs");
    for (const u of uris as string[])
      if (!validRedirectUri(u) || u.length > 2000)
        throw new OAuthError("invalid_redirect_uri", `redirect URI not allowed: ${u.slice(0, 200)}`);
    const method = body.token_endpoint_auth_method ?? "none";
    if (method !== "none")
      throw new OAuthError(
        "invalid_client_metadata",
        "only public clients (token_endpoint_auth_method none)",
      );
    const grants = (body.grant_types as unknown[] | undefined) ?? ["authorization_code", "refresh_token"];
    if (!Array.isArray(grants) || grants.some((g) => g !== "authorization_code" && g !== "refresh_token"))
      throw new OAuthError(
        "invalid_client_metadata",
        "grant_types may only be authorization_code and refresh_token",
      );
    const rawName = typeof body.client_name === "string" ? body.client_name.trim() : "";
    const name = (rawName || "Unnamed agent").slice(0, 200);
    const clientUri =
      typeof body.client_uri === "string" && /^https:\/\//.test(body.client_uri) ? body.client_uri : null;
    const id = `msl_client_${randomBytes(18).toString("base64url")}`;
    const now = new Date();
    await this.removeUnusedClients(now);
    await this.db
      .insertInto("agent.client")
      .values({ id, name, redirect_uris: uris as string[], client_uri: clientUri, registered_by: "dynamic" })
      .execute();
    return {
      client_id: id,
      client_id_issued_at: Math.floor(now.getTime() / 1000),
      client_name: name,
      client_uri: clientUri ?? undefined,
      redirect_uris: uris,
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    };
  }

  /**
   * Purpose: delete self-registered clients that nobody connected within a day of registering (security review:
   * registration is open to anyone who can reach the instance, so abandoned registrations must not pile up).
   * Clients with a connection, even a revoked one, and clients an Admin registered stay.
   */
  private async removeUnusedClients(now: Date): Promise<void> {
    await this.db
      .deleteFrom("agent.client as c")
      .where("c.registered_by", "=", "dynamic")
      .where("c.created_at", "<", new Date(now.getTime() - UNUSED_CLIENT_MS))
      .where(({ not, exists, selectFrom }) =>
        not(exists(selectFrom("agent.connection as k").select("k.id").whereRef("k.client_id", "=", "c.id"))),
      )
      .execute();
  }

  /**
   * Purpose: validate an authorization request (OAuth 2.1 §4.1.1) and park it for the user's consent.
   * Output: `{ consent }` with the consent request id, or `{ redirect }` for an error the client should see.
   * Throws OAuthError (shown to the user, never redirected) when the client or redirect URI is unknown.
   */
  async authorize(q: Record<string, unknown>): Promise<{ consent: string } | { redirect: string }> {
    const str = (k: string) => (typeof q[k] === "string" ? (q[k] as string) : undefined);
    const clientId = str("client_id");
    const redirectUri = str("redirect_uri");
    const client = clientId
      ? await this.db.selectFrom("agent.client").selectAll().where("id", "=", clientId).executeTakeFirst()
      : undefined;
    if (!client) throw new OAuthError("invalid_client", "Unknown client. Ask the app to register again.");
    const registered = client.redirect_uris.find((r) => redirectUri && redirectMatches(r, redirectUri));
    if (!redirectUri || !registered)
      throw new OAuthError("invalid_request", "The redirect URI is not registered for this client.");
    const state = str("state");
    const fail = (error: string, description: string) => {
      const u = new URL(redirectUri);
      u.searchParams.set("error", error);
      u.searchParams.set("error_description", description);
      if (state) u.searchParams.set("state", state);
      u.searchParams.set("iss", this.issuer());
      return { redirect: u.href };
    };
    if (str("response_type") !== "code")
      return fail("unsupported_response_type", "response_type must be code");
    const challenge = str("code_challenge");
    if (!challenge || str("code_challenge_method") !== "S256" || !/^[A-Za-z0-9_-]{43}$/.test(challenge))
      return fail("invalid_request", "PKCE with code_challenge_method S256 is required");
    const resource = str("resource") ?? this.resource();
    if (!this.isOurResource(resource)) return fail("invalid_target", `resource must be ${this.resource()}`);
    const scopes = parseScopes(str("scope"));
    if (!scopes) return fail("invalid_scope", `known scopes: ${SCOPE_IDS.join(" ")}`);
    const id = newToken("request");
    await this.db.deleteFrom("agent.consent_request").where("expires_at", "<", new Date()).execute();
    await this.db
      .insertInto("agent.consent_request")
      .values({
        id_hash: tokenHash(id),
        client_id: client.id,
        redirect_uri: redirectUri,
        scopes,
        code_challenge: challenge,
        state: state ?? null,
        resource: this.resource(),
        expires_at: new Date(Date.now() + CONSENT_TTL_S * 1000),
      })
      .execute();
    return { consent: id };
  }

  /** Purpose: whether a resource indicator names this instance's MCP endpoint (with or without a slash). */
  private isOurResource(r: string): boolean {
    const want = this.resource();
    return r === want || r === `${want}/` || r === this.issuer() || r === `${this.issuer()}/`;
  }

  /** Purpose: what the consent screen shows. Null when the request is unknown or expired. */
  async consentDetails(id: string) {
    const r = await this.db
      .selectFrom("agent.consent_request as r")
      .innerJoin("agent.client as c", "c.id", "r.client_id")
      .select(["c.name", "c.client_uri", "c.registered_by", "r.redirect_uri", "r.scopes", "r.expires_at"])
      .where("r.id_hash", "=", tokenHash(id))
      .executeTakeFirst();
    if (!r || r.expires_at < new Date()) return null;
    return {
      client: {
        name: r.name,
        uri: r.client_uri,
        redirectHost: new URL(r.redirect_uri).host,
        verified: r.registered_by === "admin",
      },
      scopes: r.scopes as Scope[],
      expiresAt: r.expires_at.toISOString(),
    };
  }

  /**
   * Purpose: the user's answer on the consent screen. Approval creates (or updates) the connection and an
   * authorization code; both answers end the request.
   * Inputs: request id, the user, approve or not, the scopes the user kept (a subset of those asked), and the
   * projects the session works in (null: an account session, which may only list, create, copy and open project
   * files). Output: the URL to send the browser back to the client. Side effects: audit record on approval.
   */
  async decide(
    id: string,
    user: {
      userId: string;
      role: InstanceRole;
      status: string;
      ipHash: string | null;
      requestId: string | null;
    },
    approve: boolean,
    keep?: string[],
    projectIds: string[] | null = null,
  ): Promise<string> {
    const r = await this.db
      .deleteFrom("agent.consent_request")
      .where("id_hash", "=", tokenHash(id))
      .returningAll()
      .executeTakeFirst();
    if (!r || r.expires_at < new Date())
      throw new OAuthError(
        "invalid_request",
        "This connection request has expired. Start again in your app.",
        404,
      );
    const back = new URL(r.redirect_uri);
    if (r.state) back.searchParams.set("state", r.state);
    back.searchParams.set("iss", this.issuer());
    if (!approve) {
      back.searchParams.set("error", "access_denied");
      back.searchParams.set("error_description", "The user declined");
      return back.href;
    }
    if (!mayUseAgents(user.role, user.status))
      throw new OAuthError("access_denied", "Only Editors and above can connect AI agents.", 403);
    const scopes = (keep ?? r.scopes).filter((s): s is Scope => r.scopes.includes(s));
    if (scopes.length === 0) throw new OAuthError("invalid_scope", "Keep at least one permission.");
    const session = await this.sessionOf(user.userId, projectIds);
    const client = await this.db
      .selectFrom("agent.client")
      .select(["id", "name"])
      .where("id", "=", r.client_id)
      .executeTakeFirstOrThrow();
    const code = newToken("code");
    await this.db.transaction().execute(async (tx) => {
      // An account session of the same app is reused; a projects session is a new connection each time.
      const existing = session
        ? undefined
        : await tx
            .selectFrom("agent.connection")
            .select("id")
            .where("user_id", "=", user.userId)
            .where("client_id", "=", client.id)
            .where("session", "=", "account")
            .where("revoked_at", "is", null)
            .executeTakeFirst();
      const connectionId = existing
        ? (
            await tx
              .updateTable("agent.connection")
              .set({ scopes })
              .where("id", "=", existing.id)
              .returning("id")
              .executeTakeFirstOrThrow()
          ).id
        : (
            await tx
              .insertInto("agent.connection")
              .values({
                user_id: user.userId,
                client_id: client.id,
                kind: "oauth",
                name: client.name,
                scopes,
                session: session ? "projects" : "account",
              })
              .returning("id")
              .executeTakeFirstOrThrow()
          ).id;
      if (session && !existing)
        await tx
          .insertInto("agent.session_project")
          .values(session.map((project_id) => ({ connection_id: connectionId, project_id })))
          .execute();
      await tx
        .insertInto("agent.token")
        .values({
          token_hash: tokenHash(code),
          connection_id: connectionId,
          kind: "code",
          redirect_uri: r.redirect_uri,
          code_challenge: r.code_challenge,
          resource: r.resource,
          expires_at: new Date(Date.now() + CODE_TTL_S * 1000),
          used_at: null,
        })
        .execute();
      await this.audit.append(
        {
          action: "agent.connected",
          objectType: "agent_connection",
          objectId: connectionId,
          actorId: user.userId,
          actorIpHash: user.ipHash,
          requestId: user.requestId,
          after: { client: client.name, client_id: client.id, scopes, projects: session },
        },
        tx,
      );
    });
    back.searchParams.set("code", code);
    return back.href;
  }

  /**
   * Purpose: the token endpoint (OAuth 2.1 §3.2): authorization code with PKCE, or refresh token rotation.
   * A reused code or refresh token revokes the whole connection (token theft detection, OAuth 2.1 §4.3.1).
   */
  async token(body: Record<string, unknown>): Promise<TokenResponse> {
    const str = (k: string) => (typeof body[k] === "string" ? (body[k] as string) : undefined);
    const grant = str("grant_type");
    const clientId = str("client_id");
    if (!clientId) throw new OAuthError("invalid_client", "client_id is required", 401);
    if (grant === "authorization_code") {
      const code = str("code");
      const verifier = str("code_verifier");
      if (!code || !verifier) throw new OAuthError("invalid_request", "code and code_verifier are required");
      const row = await this.tokenRow(code, "code");
      if (!row || row.client_id !== clientId) throw new OAuthError("invalid_grant", "unknown code");
      if (row.used_at) {
        return this.replayed(row.connection_id, "code");
      }
      if (row.expires_at < new Date()) throw new OAuthError("invalid_grant", "code expired");
      const redirect = str("redirect_uri");
      if (!redirect || !row.redirect_uri || !redirectMatches(row.redirect_uri, redirect))
        throw new OAuthError("invalid_grant", "redirect_uri does not match");
      if (!pkceOk(verifier, row.code_challenge ?? ""))
        throw new OAuthError("invalid_grant", "PKCE verification failed");
      const resource = str("resource");
      if (resource && !this.isOurResource(resource))
        throw new OAuthError("invalid_target", "unknown resource");
      if (!(await this.claim(code))) {
        return this.replayed(row.connection_id, "code");
      }
      return this.issue(row.connection_id);
    }
    if (grant === "refresh_token") {
      const rt = str("refresh_token");
      if (!rt) throw new OAuthError("invalid_request", "refresh_token is required");
      const row = await this.tokenRow(rt, "refresh");
      if (!row || row.client_id !== clientId) throw new OAuthError("invalid_grant", "unknown refresh token");
      if (row.used_at) {
        return this.replayed(row.connection_id, "refresh token");
      }
      if (row.expires_at < new Date()) throw new OAuthError("invalid_grant", "refresh token expired");
      const narrow = parseScopes(str("scope") ?? null);
      if (!(await this.claim(rt))) {
        return this.replayed(row.connection_id, "refresh token");
      }
      return this.issue(row.connection_id, str("scope") ? (narrow ?? undefined) : undefined);
    }
    throw new OAuthError("unsupported_grant_type", "grant_type must be authorization_code or refresh_token");
  }

  private async tokenRow(t: string, kind: "code" | "refresh") {
    return this.db
      .selectFrom("agent.token as t")
      .innerJoin("agent.connection as c", "c.id", "t.connection_id")
      .select([
        "t.connection_id",
        "t.used_at",
        "t.expires_at",
        "t.redirect_uri",
        "t.code_challenge",
        "c.client_id",
      ])
      .where("t.token_hash", "=", tokenHash(t))
      .where("t.kind", "=", kind)
      .where("c.revoked_at", "is", null)
      .executeTakeFirst();
  }

  /**
   * Purpose: mark a single-use code or refresh token as used, atomically. Output: false when another request
   * already used it (a concurrent replay), so the caller treats it like any other reuse.
   */
  private async claim(t: string): Promise<boolean> {
    const row = await this.db
      .updateTable("agent.token")
      .set({ used_at: new Date() })
      .where("token_hash", "=", tokenHash(t))
      .where("used_at", "is", null)
      .returning("token_hash")
      .executeTakeFirst();
    return Boolean(row);
  }

  /** Purpose: a new access and refresh token for a connection whose user may still use agents. */
  private async issue(connectionId: string, narrow?: Scope[]): Promise<TokenResponse> {
    const c = await this.db
      .selectFrom("agent.connection as c")
      .innerJoin("iam.user as u", "u.id", "c.user_id")
      .select(["c.scopes", "u.instance_role", "u.status"])
      .where("c.id", "=", connectionId)
      .where("c.revoked_at", "is", null)
      .executeTakeFirst();
    if (!c || !mayUseAgents(c.instance_role, c.status))
      throw new OAuthError("invalid_grant", "the user can no longer connect agents");
    if (narrow) {
      const scopes = c.scopes.filter((s) => narrow.includes(s as Scope));
      await this.db.updateTable("agent.connection").set({ scopes }).where("id", "=", connectionId).execute();
      c.scopes = scopes;
    }
    const access = newToken("access");
    const refresh = newToken("refresh");
    const now = Date.now();
    await this.db
      .insertInto("agent.token")
      .values([
        {
          token_hash: tokenHash(access),
          connection_id: connectionId,
          kind: "access",
          redirect_uri: null,
          code_challenge: null,
          resource: this.resource(),
          expires_at: new Date(now + ACCESS_TTL_S * 1000),
          used_at: null,
        },
        {
          token_hash: tokenHash(refresh),
          connection_id: connectionId,
          kind: "refresh",
          redirect_uri: null,
          code_challenge: null,
          resource: this.resource(),
          expires_at: new Date(now + REFRESH_IDLE_S * 1000),
          used_at: null,
        },
      ])
      .execute();
    // Housekeeping: drop expired tokens. Used codes and refresh tokens stay until they expire, so a replay
    // is recognised and revokes the connection.
    await this.db
      .deleteFrom("agent.token")
      .where("connection_id", "=", connectionId)
      .where("expires_at", "<", new Date(now))
      .execute();
    return {
      access_token: access,
      token_type: "Bearer",
      expires_in: ACCESS_TTL_S,
      refresh_token: refresh,
      scope: c.scopes.join(" "),
    };
  }

  /** Purpose: token revocation (RFC 7009). Unknown tokens are not an error. Refresh tokens end the connection. */
  async revokeToken(token: string): Promise<void> {
    const row = await this.db
      .selectFrom("agent.token")
      .select(["connection_id", "kind"])
      .where("token_hash", "=", tokenHash(token))
      .executeTakeFirst();
    if (!row) return;
    if (row.kind === "refresh" || row.kind === "pat") await this.revokeConnection(row.connection_id);
    else await this.db.deleteFrom("agent.token").where("token_hash", "=", tokenHash(token)).execute();
  }

  /** Purpose: end a connection and delete its tokens. */
  /** Purpose: a reused code or refresh token: revoke its connection and log it, as it may have been stolen. */
  private async replayed(connectionId: string, kind: "code" | "refresh token"): Promise<never> {
    const c = await this.db
      .selectFrom("agent.connection")
      .select(["user_id", "name", "kind", "client_id"])
      .where("id", "=", connectionId)
      .executeTakeFirst();
    await this.revokeConnection(connectionId);
    this.security.warn(`agent ${kind} used twice; connection ${connectionId} revoked`);
    // Kept in the audit trail too (not only the container log): the owner sees why the connection ended.
    await this.audit.append({
      action: "agent.revoked_automatically",
      objectType: "agent_connection",
      objectId: connectionId,
      actorId: null,
      before: c ? { name: c.name, kind: c.kind, client: c.client_id } : null,
      after: {
        revoked: true,
        reason: `${kind} used twice (it may have been stolen)`,
        user: c?.user_id ?? null,
      },
    });
    throw new OAuthError("invalid_grant", `${kind} already used; the connection was revoked`);
  }

  async revokeConnection(connectionId: string): Promise<void> {
    await this.db.transaction().execute(async (tx) => {
      await tx
        .updateTable("agent.connection")
        .set({ revoked_at: new Date() })
        .where("id", "=", connectionId)
        .where("revoked_at", "is", null)
        .execute();
      await tx.deleteFrom("agent.token").where("connection_id", "=", connectionId).execute();
    });
  }

  /**
   * Purpose: create a personal access token for headless use (CI, scripts).
   * Output: the token, shown once. Side effects: connection, token and audit record.
   */
  async createPat(
    user: { userId: string; ipHash: string | null; requestId: string | null },
    name: string,
    scopes: Scope[],
    expiresInDays: number,
    projectIds: string[] | null = null,
    /** More writes that must happen with the token or not at all (an Admin's assignment being accepted). */
    alsoIn?: (tx: Database, connectionId: string) => Promise<void>,
  ): Promise<{ id: string; token: string; expiresAt: string }> {
    const session = await this.sessionOf(user.userId, projectIds);
    const token = newToken("pat");
    const expires = new Date(Date.now() + expiresInDays * 86_400_000);
    const id = await this.db.transaction().execute(async (tx) => {
      const c = await tx
        .insertInto("agent.connection")
        .values({
          user_id: user.userId,
          client_id: null,
          kind: "pat",
          name,
          scopes,
          expires_at: expires,
          session: session ? "projects" : "account",
        })
        .returning("id")
        .executeTakeFirstOrThrow();
      if (session)
        await tx
          .insertInto("agent.session_project")
          .values(session.map((project_id) => ({ connection_id: c.id, project_id })))
          .execute();
      await tx
        .insertInto("agent.token")
        .values({
          token_hash: tokenHash(token),
          connection_id: c.id,
          kind: "pat",
          redirect_uri: null,
          code_challenge: null,
          resource: this.resource(),
          expires_at: expires,
          used_at: null,
        })
        .execute();
      await this.audit.append(
        {
          action: "agent.token_created",
          objectType: "agent_connection",
          objectId: c.id,
          actorId: user.userId,
          actorIpHash: user.ipHash,
          requestId: user.requestId,
          after: { name, scopes, expires_at: expires.toISOString(), projects: session },
        },
        tx,
      );
      if (alsoIn) await alsoIn(tx, c.id);
      return c.id;
    });
    return { id, token, expiresAt: expires.toISOString() };
  }

  /**
   * Purpose: the projects a new session works in, checked: each one a project the person is a member of (not one
   * they may only look at because it is public) and not deleted, at most MAX_SESSION_PROJECTS. Null stays null (an
   * account session). Throws OAuthError 400 otherwise.
   */
  private async sessionOf(userId: string, projectIds: string[] | null): Promise<string[] | null> {
    if (projectIds === null) return null;
    const ids = [...new Set(projectIds)];
    if (
      ids.length === 0 ||
      ids.length > MAX_SESSION_PROJECTS ||
      !ids.every((x) => /^[0-9a-f-]{36}$/i.test(x))
    )
      throw new OAuthError("invalid_request", `Choose 1 to ${MAX_SESSION_PROJECTS} of your projects.`, 400);
    const rows = await this.db
      .selectFrom("project.member as m")
      .innerJoin("project.project as p", "p.id", "m.project_id")
      .select("m.project_id")
      .where("m.user_id", "=", userId)
      .where("m.project_id", "in", ids)
      .where("p.deleted_at", "is", null)
      .execute();
    if (rows.length !== ids.length)
      throw new OAuthError("invalid_request", "Choose projects you are a member of.", 400);
    return ids;
  }

  /**
   * Purpose: resolve the bearer token of an `/mcp` call.
   * Output: the principal, or null when the token is unknown, expired, revoked, or its user may no longer use
   * agents. Side effects: records last use (at most once a minute).
   */
  async resolve(token: string): Promise<AgentPrincipal | null> {
    const now = new Date();
    const row = await this.db
      .selectFrom("agent.token as t")
      .innerJoin("agent.connection as c", "c.id", "t.connection_id")
      .innerJoin("iam.user as u", "u.id", "c.user_id")
      .select([
        "c.id",
        "c.user_id",
        "c.name",
        "c.client_id",
        "c.scopes",
        "c.last_used_at",
        "c.expires_at as c_exp",
        "c.default_access",
        "c.session",
        "c.model",
      ])
      .select(["t.expires_at", "u.instance_role", "u.status"])
      .where("t.token_hash", "=", tokenHash(token))
      .where("t.kind", "in", ["access", "pat"])
      .where("c.revoked_at", "is", null)
      .executeTakeFirst();
    if (!row || row.expires_at <= now || (row.c_exp && row.c_exp <= now)) return null;
    if (!mayUseAgents(row.instance_role, row.status)) return null;
    if (!row.last_used_at || now.getTime() - row.last_used_at.getTime() > TOUCH_MS) {
      await this.db
        .updateTable("agent.connection")
        .set({ last_used_at: now })
        .where("id", "=", row.id)
        .execute();
      if (row.client_id)
        await this.db
          .updateTable("agent.client")
          .set({ last_used_at: now })
          .where("id", "=", row.client_id)
          .execute();
    }
    const projects = await this.db
      .selectFrom("agent.connection_project")
      .select(["project_id", "access"])
      .where("connection_id", "=", row.id)
      .execute();
    const own = Object.fromEntries(projects.map((r) => [r.project_id, r.access])) as Record<
      string,
      ProjectAccess
    >;
    const bound =
      row.session === "projects"
        ? (
            await this.db
              .selectFrom("agent.session_project")
              .select("project_id")
              .where("connection_id", "=", row.id)
              .execute()
          ).map((r) => r.project_id)
        : null;
    return {
      userId: row.user_id,
      role: row.instance_role,
      connectionId: row.id,
      // The name its person gave it (an app's starts as the name the app registered), with its model.
      clientName: agentLabel(row.name, row.model),
      clientId: row.client_id,
      scopes: row.scopes.filter((s): s is Scope => SCOPE_IDS.includes(s as Scope)),
      // A projects session reaches its projects only, each with the access its person set for it.
      defaultAccess: bound ? "none" : row.default_access,
      projectAccess: bound ? Object.fromEntries(bound.map((id) => [id, own[id] ?? row.default_access])) : own,
      sessionProjects: bound,
    };
  }

  /**
   * Purpose: what one of the user's live connections may do (ADR-0035, agent extras): project access and daily run limits,
   * with what it used in the last 24 hours. Output: null when the connection is not the user's or is gone.
   */
  async connectionSettings(userId: string, connectionId: string) {
    const c = await this.db
      .selectFrom("agent.connection")
      .select([
        "id",
        "default_access",
        "runs_per_day",
        "compute_minutes_per_day",
        "session",
        "teams",
        "model",
      ])
      .where("id", "=", connectionId)
      .where("user_id", "=", userId)
      .where("revoked_at", "is", null)
      .executeTakeFirst();
    if (!c) return null;
    const projects = await this.db
      .selectFrom("agent.connection_project as a")
      .innerJoin("project.project as p", "p.id", "a.project_id")
      .select(["a.project_id", "a.access", "p.name"])
      .where("a.connection_id", "=", c.id)
      .where("p.deleted_at", "is", null)
      .orderBy("p.name")
      .execute();
    // A projects session lists each of its projects with its access (its own setting, or the default).
    const session =
      c.session === "projects"
        ? await this.db
            .selectFrom("agent.session_project as s")
            .innerJoin("project.project as p", "p.id", "s.project_id")
            .select(["s.project_id", "p.name"])
            .where("s.connection_id", "=", c.id)
            .where("p.deleted_at", "is", null)
            .orderBy("p.name")
            .execute()
        : null;
    const own = new Map(projects.map((r) => [r.project_id, r.access]));
    return {
      /** A session in some projects (each listed in `projects`), or an account session. */
      session: c.session,
      defaultAccess: c.default_access,
      projects: session
        ? session.map((r) => ({
            projectId: r.project_id,
            name: r.name,
            access: own.get(r.project_id) ?? c.default_access,
          }))
        : projects.map((r) => ({ projectId: r.project_id, name: r.name, access: r.access })),
      runsPerDay: c.runs_per_day,
      computeMinutesPerDay: c.compute_minutes_per_day,
      teams: c.teams,
      model: c.model,
      used: await agentUsage(this.db, c.id),
    };
  }

  /**
   * Purpose: set what one of the user's live connections may do. Projects not listed lose their own setting. For a
   * projects session the listed projects become the session's projects (1 to 50 the person is a member of): the
   * person adds or removes projects without connecting again; the agent reaches the new set from its next call.
   * Throws: 400 when a projects session would have no project, or a project is not the person's.
   * Output: the settings as connectionSettings gives them, or null when the connection is not the user's.
   * Side effects: audit `agent.settings_changed` with the settings before and after; the agent is held to the
   * new ones from its next call.
   */
  async setConnectionSettings(
    meta: { userId: string; ipHash: string | null; requestId: string | null },
    connectionId: string,
    next: ConnectionSettings,
  ) {
    const before = await this.connectionSettings(meta.userId, connectionId);
    if (!before) return null;
    let teams: string[] | undefined;
    if (next.teams) {
      try {
        teams = cleanTeams(next.teams);
      } catch {
        throw new BadRequestException(BAD_TEAM);
      }
      if (teams.length > MAX_TEAMS) throw new BadRequestException(`at most ${MAX_TEAMS} team names`);
    }
    let session: string[] | null = null;
    if (before.session === "projects") {
      if (next.projects.length === 0)
        throw new BadRequestException(
          "A session keeps at least one project; to end it, revoke the connection.",
        );
      try {
        session = await this.sessionOf(
          meta.userId,
          next.projects.map((x) => x.projectId),
        );
      } catch (e) {
        if (e instanceof OAuthError) throw new BadRequestException(e.description);
        throw e;
      }
    }
    await this.db.transaction().execute(async (tx) => {
      if (session) {
        await tx
          .deleteFrom("agent.session_project")
          .where("connection_id", "=", connectionId)
          .where("project_id", "not in", session)
          .execute();
        await tx
          .insertInto("agent.session_project")
          .values(session.map((project_id) => ({ connection_id: connectionId, project_id })))
          .onConflict((oc) => oc.columns(["connection_id", "project_id"]).doNothing())
          .execute();
      }
      await tx
        .updateTable("agent.connection")
        .set({
          default_access: next.defaultAccess,
          runs_per_day: next.runsPerDay,
          compute_minutes_per_day: next.computeMinutesPerDay,
          ...(teams ? { teams } : {}),
          ...(next.model !== undefined ? { model: cleanModel(next.model) } : {}),
        })
        .where("id", "=", connectionId)
        .execute();
      await tx.deleteFrom("agent.connection_project").where("connection_id", "=", connectionId).execute();
      // Only projects the person is a member of can have their own setting, and for a projects session only its
      // own projects.
      const inSession = session ? new Set(session) : null;
      const mine = next.projects.length
        ? new Set(
            (
              await tx
                .selectFrom("project.member")
                .select("project_id")
                .where("user_id", "=", meta.userId)
                .where(
                  "project_id",
                  "in",
                  next.projects.map((x) => x.projectId),
                )
                .execute()
            ).map((r) => r.project_id),
          )
        : new Set<string>();
      const rows = next.projects
        .filter((x) => mine.has(x.projectId) && (!inSession || inSession.has(x.projectId)))
        .map((x) => ({ connection_id: connectionId, project_id: x.projectId, access: x.access }));
      if (rows.length) await tx.insertInto("agent.connection_project").values(rows).execute();
    });
    const after = await this.connectionSettings(meta.userId, connectionId);
    const brief = (v: NonNullable<typeof before>) => ({
      defaultAccess: v.defaultAccess,
      projects: v.projects.map((x) => ({ project: x.projectId, access: x.access })),
      runsPerDay: v.runsPerDay,
      computeMinutesPerDay: v.computeMinutesPerDay,
      teams: v.teams,
      model: v.model,
    });
    await this.audit.append({
      action: "agent.settings_changed",
      objectType: "agent_connection",
      objectId: connectionId,
      actorId: meta.userId,
      actorIpHash: meta.ipHash,
      requestId: meta.requestId,
      before: brief(before),
      after: after ? brief(after) : null,
    });
    return after;
  }

  /** Purpose: the user's connections with recent agent actions, for the Connected agents page. */
  async connections(userId: string) {
    const rows = await this.db
      .selectFrom("agent.connection as c")
      .leftJoin("agent.client as k", "k.id", "c.client_id")
      .select("c.session")
      .select([
        "c.id",
        "c.kind",
        "c.name",
        "c.scopes",
        "c.created_at",
        "c.last_used_at",
        "c.expires_at",
        "c.model",
        "k.client_uri",
      ])
      .where("c.user_id", "=", userId)
      .where("c.revoked_at", "is", null)
      .where((eb) => eb.or([eb("c.expires_at", "is", null), eb("c.expires_at", ">", new Date())]))
      .orderBy("c.created_at", "desc")
      .execute();
    // The projects of each projects session, by connection.
    const sessions = new Map<string, { id: string; name: string }[]>();
    const sessionIds = rows.filter((r) => r.session === "projects").map((r) => r.id);
    if (sessionIds.length)
      for (const r of await this.db
        .selectFrom("agent.session_project as s")
        .innerJoin("project.project as p", "p.id", "s.project_id")
        .select(["s.connection_id", "s.project_id", "p.name"])
        .where("s.connection_id", "in", sessionIds)
        .where("p.deleted_at", "is", null)
        .orderBy("p.name")
        .execute())
        sessions.set(r.connection_id, [
          ...(sessions.get(r.connection_id) ?? []),
          { id: r.project_id, name: r.name },
        ]);
    const { rows: actions } = await sql<{
      at: Date;
      action: string;
      object_id: string | null;
      after: unknown;
    }>`
      SELECT at, action, object_id, after FROM audit.record
      WHERE actor_id = ${userId}::uuid AND action LIKE 'agent.%' ORDER BY id DESC LIMIT 50`.execute(this.db);
    return rows.map((r) => ({
      id: r.id,
      kind: r.kind,
      name: r.name,
      /** The AI model shown after the name, or null. */
      model: r.model,
      /** The projects the session works in, or null for an account session. */
      projects: r.session === "projects" ? (sessions.get(r.id) ?? []) : null,
      clientUri: r.client_uri,
      scopes: r.scopes,
      createdAt: r.created_at,
      lastUsedAt: r.last_used_at,
      expiresAt: r.expires_at,
      recentActions: actions
        .filter(
          (a) => (a.after as { connection?: string } | null)?.connection === r.id || a.object_id === r.id,
        )
        .slice(0, 5)
        .map((a) => ({
          at: a.at,
          action: a.action,
          tool: (a.after as { tool?: string } | null)?.tool ?? null,
        })),
    }));
  }

  /**
   * Purpose: the agent actions on the user's account after an activity id (the audit record's id), oldest first:
   * agents connected, and scenarios agents created, changed or deleted. Actions the person took on the web are
   * left out. Without `after`: no actions, only the latest id to ask after next time.
   * Output: `{ latest, items }`; `latest` is the id to pass as `after` next.
   */
  async activity(userId: string, after: string | null) {
    if (after === null) {
      const { rows } = await sql<{ latest: string | null }>`
        SELECT max(id)::text AS latest FROM audit.record`.execute(this.db);
      return { latest: rows[0]?.latest ?? "0", items: [] };
    }
    const { rows } = await sql<{
      id: string;
      at: Date;
      action: string;
      object_id: string | null;
      before: unknown;
      after: unknown;
      scenario: string | null;
    }>`
      SELECT r.id::text AS id, r.at, r.action, r.object_id, r.before, r.after, s.name AS scenario
      FROM audit.record r
      LEFT JOIN agent.scenario s ON s.id::text = r.object_id
      WHERE r.id > ${after}::bigint AND r.actor_id = ${userId}::uuid
        AND r.action IN ('agent.connected', 'agent.scenario_created', 'agent.scenario_changed', 'agent.scenario_deleted')
      ORDER BY r.id LIMIT 50`.execute(this.db);
    type Rec = { via?: string; connection?: string; client?: string; tool?: string; name?: string };
    const items = rows
      .map((r) => {
        const a = (r.after ?? {}) as Rec;
        const b = (r.before ?? {}) as Rec;
        // Scenario records made on the web carry no connection.
        if (r.action !== "agent.connected" && !a.connection) return null;
        return {
          id: r.id,
          at: r.at,
          action: r.action.slice("agent.".length),
          client: (r.action === "agent.connected" ? a.client : a.via) ?? null,
          tool: a.tool ?? null,
          name: r.scenario ?? a.name ?? b.name ?? null,
        };
      })
      .filter((x) => x !== null);
    return { latest: rows.length ? rows[rows.length - 1]!.id : after, items };
  }

  /** Purpose: revoke one of the user's own connections. Output: false when not found. */
  async revokeOwn(
    userId: string,
    connectionId: string,
    meta: { ipHash: string | null; requestId: string | null },
  ) {
    const c = await this.db
      .selectFrom("agent.connection")
      .select(["id", "name", "kind", "client_id", "scopes"])
      .where("id", "=", connectionId)
      .where("user_id", "=", userId)
      .where("revoked_at", "is", null)
      .executeTakeFirst();
    if (!c) return false;
    await this.revokeConnection(c.id);
    // Which app or token was disconnected, so the audit entry stands on its own.
    const what = { name: c.name, kind: c.kind, client: c.client_id, scopes: c.scopes };
    await this.audit.append({
      action: "agent.disconnected",
      objectType: "agent_connection",
      objectId: c.id,
      actorId: userId,
      actorIpHash: meta.ipHash,
      requestId: meta.requestId,
      before: what,
      after: { ...what, revoked: true },
    });
    return true;
  }

  /** Purpose: rename one of the user's own connections (an agent or a token). Output: false when not found. */
  async renameOwn(
    meta: { userId: string; ipHash: string | null; requestId: string | null },
    connectionId: string,
    name: string,
  ) {
    const c = await this.db
      .selectFrom("agent.connection")
      .select(["id", "name", "kind"])
      .where("id", "=", connectionId)
      .where("user_id", "=", meta.userId)
      .where("revoked_at", "is", null)
      .executeTakeFirst();
    if (!c) return false;
    if (c.name === name) return true;
    await this.db.updateTable("agent.connection").set({ name }).where("id", "=", c.id).execute();
    await this.audit.append({
      action: "agent.renamed",
      objectType: "agent_connection",
      objectId: c.id,
      actorId: meta.userId,
      actorIpHash: meta.ipHash,
      requestId: meta.requestId,
      before: { name: c.name, kind: c.kind },
      after: { name, kind: c.kind },
    });
    return true;
  }

  /**
   * Purpose: disconnect anyone's agent or revoke anyone's token (Admins, Administration → Agents).
   * Output: false when not found or already disconnected.
   */
  async revokeAny(
    meta: { userId: string; ipHash: string | null; requestId: string | null },
    connectionId: string,
  ) {
    const c = await this.db
      .selectFrom("agent.connection")
      .select(["id", "name", "kind", "client_id", "scopes", "user_id"])
      .where("id", "=", connectionId)
      .where("revoked_at", "is", null)
      .executeTakeFirst();
    if (!c) return false;
    await this.revokeConnection(c.id);
    const what = { name: c.name, kind: c.kind, client: c.client_id, scopes: c.scopes, user: c.user_id };
    await this.audit.append({
      action: "agent.disconnected",
      objectType: "agent_connection",
      objectId: c.id,
      actorId: meta.userId,
      actorIpHash: meta.ipHash,
      requestId: meta.requestId,
      before: what,
      after: { ...what, revoked: true, byAdmin: true },
    });
    return true;
  }

  /**
   * Purpose: the registered OAuth clients (Admins), with how many live connections each has.
   * Output: newest first; names are what the apps registered, shown as text.
   */
  async clients() {
    const rows = await this.db
      .selectFrom("agent.client as c")
      .leftJoin("agent.connection as n", (j) =>
        j.onRef("n.client_id", "=", "c.id").on("n.revoked_at", "is", null),
      )
      .select((eb) => [
        "c.id",
        "c.name",
        "c.registered_by",
        "c.created_at",
        "c.last_used_at",
        eb.fn.count<string>("n.id").as("connections"),
      ])
      .groupBy(["c.id", "c.name", "c.registered_by", "c.created_at", "c.last_used_at"])
      .orderBy("c.created_at", "desc")
      .execute();
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      registeredBy: r.registered_by,
      createdAt: r.created_at,
      lastUsedAt: r.last_used_at,
      connections: Number(r.connections),
    }));
  }

  /**
   * Purpose: delete a registered OAuth client that no live connection uses (Admins). Its revoked connections and
   * pending consents go with it. Output: "deleted", "not_found" or "in_use". Side effects: audit record.
   */
  async deleteClient(
    clientId: string,
    actor: { userId: string; ipHash: string | null; requestId: string | null },
  ): Promise<"deleted" | "not_found" | "in_use"> {
    return this.db.transaction().execute(async (tx) => {
      const c = await tx
        .selectFrom("agent.client")
        .select(["id", "name", "registered_by"])
        .where("id", "=", clientId)
        .forUpdate()
        .executeTakeFirst();
      if (!c) return "not_found";
      const live = await tx
        .selectFrom("agent.connection")
        .select("id")
        .where("client_id", "=", clientId)
        .where("revoked_at", "is", null)
        .executeTakeFirst();
      if (live) return "in_use";
      await tx.deleteFrom("agent.consent_request").where("client_id", "=", clientId).execute();
      await tx.deleteFrom("agent.connection").where("client_id", "=", clientId).execute();
      await tx.deleteFrom("agent.client").where("id", "=", clientId).execute();
      await this.audit.append(
        {
          action: "agent.client_deleted",
          objectType: "agent_client",
          objectId: c.id,
          actorId: actor.userId,
          actorIpHash: actor.ipHash,
          requestId: actor.requestId,
          before: { client: c.id, name: c.name, registered_by: c.registered_by },
          after: null,
        },
        tx,
      );
      return "deleted";
    });
  }

  /** Purpose: instance agent settings (Admins). */
  async settings() {
    return { dynamicRegistration: await this.registrationOpen() };
  }

  /** Purpose: switch Dynamic Client Registration on or off. Side effects: audit record. */
  async setRegistration(
    open: boolean,
    actor: { userId: string; ipHash: string | null; requestId: string | null },
  ) {
    await this.db.transaction().execute(async (tx) => {
      const before = await tx
        .selectFrom("iam.instance")
        .select("agent_registration")
        .forUpdate()
        .executeTakeFirstOrThrow();
      await tx
        .updateTable("iam.instance")
        .set({ agent_registration: open, updated_at: new Date() })
        .execute();
      await this.audit.append(
        {
          action: "instance.agent_registration_updated",
          objectType: "instance",
          actorId: actor.userId,
          actorIpHash: actor.ipHash,
          requestId: actor.requestId,
          before,
          after: { agent_registration: open },
        },
        tx,
      );
    });
  }
}
