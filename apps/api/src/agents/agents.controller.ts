import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpException,
  NotFoundException,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
} from "@nestjs/common";
import { z } from "zod";
import { type MslRequest, SessionService } from "../auth/session.service";
import { Requires } from "../iam/requires";
import { AnalysisService } from "./analysis.service";
import { withValues } from "./values";
import { NetworkError } from "./network.service";
import { type Scope, SCOPE_IDS, SCOPES } from "./oauth";
import { MAX_PROJECT_SETTINGS, MAX_SESSION_PROJECTS, OAuthError, OAuthService } from "./oauth.service";
import { PROJECT_ACCESS, type ProjectAccess } from "./agent-call";
import { AgentEditsService } from "./edits.service";
import { summarise, validate } from "./scenario";
import { ScenarioError, ScenariosService } from "./scenarios.service";
import { WasmMissingError } from "./wasm";
import { ApiDoc, ApiTag } from "../openapi/doc";
import { MAX_TEAMS } from "./chat-groups";
import { MAX_MODEL } from "./agent-label";

const access = z.enum(PROJECT_ACCESS as [ProjectAccess, ...ProjectAccess[]]);
const settingsBody = z.strictObject({
  defaultAccess: access,
  projects: z
    .array(z.strictObject({ projectId: z.uuid(), access }))
    .max(MAX_PROJECT_SETTINGS)
    .refine((v) => new Set(v.map((x) => x.projectId)).size === v.length, "each project once"),
  runsPerDay: z.number().int().min(0).max(10_000).nullable(),
  computeMinutesPerDay: z.number().int().min(0).max(100_000).nullable(),
  /** Team names for team mentions in the agents chat; absent: unchanged. */
  teams: z.array(z.string().max(30)).max(MAX_TEAMS).optional(),
  /** The AI model, such as Gemini, shown after the name; null or empty: none; absent: unchanged. */
  model: z.string().max(MAX_MODEL).nullable().optional(),
});

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Purpose: the `force` flag of an undo or accept body (false when absent). */
const forceOf = (body: unknown) => (body as { force?: unknown } | null)?.force === true;

const registrationBody = z.object({ dynamicRegistration: z.boolean() });
/** What undo and accept read: `force` true saves over parts someone changed since. */
const forceBody = z.object({ force: z.boolean().optional() });
/** A new name for one of the user's connections. */
const renameBody = z.object({ name: z.string().trim().min(1).max(100) });
const patBody = z.object({
  name: z.string().trim().min(1).max(100),
  scopes: z.array(z.enum(SCOPE_IDS as [Scope, ...Scope[]])).min(1),
  expiresInDays: z.number().int().min(1).max(365),
  /** The projects the token's session works in, or null for an account session (chosen on purpose). */
  projectIds: z.array(z.uuid()).min(1).max(MAX_SESSION_PROJECTS).nullable(),
});

/**
 * The web app's side of agent connections (ADR-0035): the Connected agents page (connections, recent actions,
 * revoke, personal access tokens), agent scenarios with their coverage layer, and the admin switch for client
 * registration.
 */
@ApiTag("AI agents", "The agent endpoint, agent connections, tokens, changes and proposals.")
@Controller("api/agents")
export class AgentsController {
  constructor(
    private readonly oauth: OAuthService,
    private readonly scenarios: ScenariosService,
    private readonly analysis: AnalysisService,
    private readonly sessions: SessionService,
    private readonly edits: AgentEditsService,
  ) {}

  private meta(req: MslRequest) {
    return {
      userId: req.session!.actor.userId,
      ipHash: this.sessions.ipHash(req.ip),
      requestId: req.requestId ?? null,
    };
  }

  /** Purpose: scopes with labels and the MCP endpoint URL to paste into an AI app. */
  @Get("info")
  @ApiDoc({ summary: "Scopes with labels and the MCP endpoint URL to paste into an AI app" })
  @Requires("agents.connect")
  info() {
    return { mcpUrl: this.oauth.resource(), scopes: SCOPE_IDS.map((id) => ({ id, label: SCOPES[id] })) };
  }

  /** Purpose: the user's connected agents and tokens, with their last actions. */
  @Get("connections")
  @ApiDoc({ summary: "The user's connected agents and tokens, with their last actions" })
  @Requires("agents.connect")
  async connections(@Req() req: MslRequest) {
    return { connections: await this.oauth.connections(req.session!.actor.userId) };
  }

  /**
   * Purpose: what the user's agents did since `?after=` (an activity id), for the message console. Without
   * `after` it lists nothing and gives the latest id, so the console shows only what happens from then on.
   */
  @Get("activity")
  @ApiDoc({
    summary: "What the user's agents did since `?after=` (an activity id), for the message console",
    description:
      "Without `after` it lists nothing and gives the latest id, so the console shows only what happens from then on.",
  })
  @Requires("agents.connect")
  async activity(@Query("after") after: string | undefined, @Req() req: MslRequest) {
    const from = after && /^\d{1,18}$/.test(after) ? after : null;
    return this.oauth.activity(req.session!.actor.userId, from);
  }

  /** Purpose: disconnect an agent or revoke a token; takes effect on its next call. */
  @Delete("connections/:id")
  @ApiDoc({ summary: "Disconnect an agent or revoke a token", description: "Takes effect on its next call." })
  @Requires("agents.connect")
  async revoke(@Param("id") id: string, @Req() req: MslRequest) {
    if (
      !/^[0-9a-f-]{36}$/i.test(id) ||
      !(await this.oauth.revokeOwn(req.session!.actor.userId, id, this.meta(req)))
    )
      throw new NotFoundException();
    return { ok: true };
  }

  /** Purpose: disconnect anyone's agent or revoke anyone's agent token (Admins); takes effect on its next call. */
  @Delete("admin/connections/:id")
  @ApiDoc({
    summary: "Disconnect anyone's agent or revoke anyone's agent token",
    description: "Admins. Takes effect on its next call.",
  })
  @Requires("agents.manage")
  async revokeAny(@Param("id") id: string, @Req() req: MslRequest) {
    if (!UUID.test(id) || !(await this.oauth.revokeAny(this.meta(req), id))) throw new NotFoundException();
    return { ok: true };
  }

  /** Purpose: rename one of the user's connected agents or tokens. Body `{ name }`. */
  @Patch("connections/:id")
  @ApiDoc({ summary: "Rename one of the user's connected agents or tokens", body: renameBody })
  @Requires("agents.connect")
  async rename(@Param("id") id: string, @Body() body: unknown, @Req() req: MslRequest) {
    if (!UUID.test(id)) throw new NotFoundException();
    const b = renameBody.safeParse(body);
    if (!b.success)
      throw new HttpException(b.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "), 400);
    if (!(await this.oauth.renameOwn(this.meta(req), id, b.data.name))) throw new NotFoundException();
    return { ok: true, name: b.data.name };
  }

  /**
   * Purpose: what one of the user's connections may do (ADR-0035, agent extras): which projects it may use and how, its
   * daily run limits, and what it ran in the last 24 hours.
   */
  @Get("connections/:id/settings")
  @ApiDoc({
    summary: "What one of the user's connections may do",
    description:
      "Which projects it may use and how, its daily run limits, and what it ran in the last 24 hours.",
  })
  @Requires("agents.connect")
  async connectionSettings(@Param("id") id: string, @Req() req: MslRequest) {
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new NotFoundException();
    const s = await this.oauth.connectionSettings(req.session!.actor.userId, id);
    if (!s) throw new NotFoundException();
    return s;
  }

  /**
   * Purpose: set what one of the user's connections may do. Body `{ defaultAccess, projects: [{ projectId,
   * access }], runsPerDay, computeMinutesPerDay }`; access is write, read or none, a limit null for none.
   */
  @Put("connections/:id/settings")
  @ApiDoc({
    summary: "Set what one of the user's connections may do",
    description: "Access is write, read or none, a limit null for none.",
    body: settingsBody,
  })
  @Requires("agents.connect")
  async setConnectionSettings(@Param("id") id: string, @Body() body: unknown, @Req() req: MslRequest) {
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new NotFoundException();
    const b = settingsBody.safeParse(body);
    if (!b.success)
      throw new HttpException(b.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "), 400);
    const s = await this.oauth.setConnectionSettings(this.meta(req), id, b.data);
    if (!s) throw new NotFoundException();
    return s;
  }

  /** Purpose: the sessions of changes one of the user's connections made, newest first, for undo. */
  @Get("connections/:id/changes")
  @ApiDoc({ summary: "The sessions of changes one of the user's connections made, newest first, for undo" })
  @Requires("agents.connect")
  async changes(@Param("id") id: string, @Req() req: MslRequest) {
    if (!UUID.test(id)) throw new NotFoundException();
    const sessions = await this.edits.history(req.session!.actor.userId, id);
    if (!sessions) throw new NotFoundException();
    return { sessions };
  }

  /**
   * Purpose: undo every change of one session of an agent. Body `{ force? }`: with force, also parts someone
   * saved since. Answers `{ undone, conflicts }`; with conflicts and no force nothing was undone.
   */
  @Post("changes/:session/undo")
  @ApiDoc({
    summary: "Undo every change of one session of an agent",
    description:
      "With `force`, also undoes parts someone saved since. With conflicts and no force nothing is undone.",
    returns: "`{ undone, conflicts }`.",
    body: forceBody,
  })
  @Requires("agents.connect")
  @HttpCode(200)
  async undo(@Param("session") session: string, @Body() body: unknown, @Req() req: MslRequest) {
    if (!UUID.test(session)) throw new NotFoundException();
    const r = await this.edits.undo(this.person(req), session, forceOf(body));
    if (!r) throw new NotFoundException();
    return r;
  }

  /** Purpose: the user's open proposals from agents, with what each changes. */
  @Get("proposals")
  @ApiDoc({ summary: "The user's open proposals from agents, with what each changes" })
  @Requires("agents.connect")
  async proposals(@Req() req: MslRequest) {
    return { proposals: await this.edits.proposals(req.session!.actor.userId) };
  }

  /**
   * Purpose: accept a proposal: its parts are saved as the user's change; a part saved since the agent started
   * from it gets only the agent's changes, merged onto it. Answers `{ saved, conflicts }`; with conflicts (places
   * both changed, in each conflict's `objects`) nothing was saved.
   */
  @Post("proposals/:id/accept")
  @ApiDoc({
    summary: "Accept a proposal: its parts are saved as the user's change",
    description:
      "A part saved since the agent started from it gets only the agent's changes, merged onto it. When the agent and the later saves changed the same places, nothing is saved and `conflicts` names them.",
    returns: "`{ saved, conflicts }`.",
  })
  @Requires("agents.connect")
  @HttpCode(200)
  async accept(@Param("id") id: string, @Req() req: MslRequest) {
    if (!UUID.test(id)) throw new NotFoundException();
    const r = await this.edits.accept(this.person(req), id);
    if (!r) throw new NotFoundException();
    return r;
  }

  /** Purpose: reject a proposal; nothing is saved. */
  @Post("proposals/:id/reject")
  @ApiDoc({ summary: "Reject a proposal", description: "Nothing is saved." })
  @Requires("agents.connect")
  @HttpCode(200)
  async reject(@Param("id") id: string, @Req() req: MslRequest) {
    if (!UUID.test(id) || !(await this.edits.reject(this.person(req), id))) throw new NotFoundException();
    return { ok: true };
  }

  private person(req: MslRequest) {
    return { ...this.meta(req), role: req.session!.actor.role };
  }

  /** Purpose: create a personal access token. Body `{ name, scopes, expiresInDays }`. The token is shown once. */
  @Post("tokens")
  @ApiDoc({
    summary: "Create a personal access token",
    description: "The token is shown once.",
    body: patBody,
  })
  @Requires("agents.connect")
  async createToken(@Body() body: unknown, @Req() req: MslRequest) {
    const b = patBody.safeParse(body);
    if (!b.success)
      throw new HttpException(b.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "), 400);
    try {
      return await this.oauth.createPat(
        this.meta(req),
        b.data.name,
        b.data.scopes,
        b.data.expiresInDays,
        b.data.projectIds,
      );
    } catch (e) {
      if (e instanceof OAuthError) throw new HttpException(e.description, e.status);
      throw e;
    }
  }

  /** Purpose: agent settings of the instance (Admins). */
  @Get("settings")
  @ApiDoc({ summary: "Agent settings of the instance (Admins)" })
  @Requires("agents.manage")
  settings() {
    return this.oauth.settings();
  }

  /** Purpose: switch Dynamic Client Registration. Body `{ dynamicRegistration }`. */
  @Put("settings")
  @ApiDoc({ summary: "Switch Dynamic Client Registration on or off", body: registrationBody })
  @Requires("agents.manage")
  async setSettings(@Body() body: unknown, @Req() req: MslRequest) {
    const b = registrationBody.safeParse(body);
    if (!b.success) throw new HttpException("dynamicRegistration (boolean) is required", 400);
    await this.oauth.setRegistration(b.data.dynamicRegistration, this.meta(req));
    return this.oauth.settings();
  }

  /** Purpose: the registered OAuth clients with their live connection counts (Admins). */
  @Get("clients")
  @ApiDoc({ summary: "The registered OAuth clients with their live connection counts (Admins)" })
  @Requires("agents.manage")
  async clients() {
    return { clients: await this.oauth.clients() };
  }

  /** Purpose: delete a registered OAuth client no live connection uses (Admins); 409 while one does. */
  @Delete("clients/:id")
  @ApiDoc({
    summary: "Delete a registered OAuth client no live connection uses (Admins)",
    description: "409 while one does.",
  })
  @Requires("agents.manage")
  async deleteClient(@Param("id") id: string, @Req() req: MslRequest) {
    if (id.length > 200) throw new NotFoundException();
    const r = await this.oauth.deleteClient(id, this.meta(req));
    if (r === "not_found") throw new NotFoundException();
    if (r === "in_use")
      throw new HttpException("This app still has connected agents: disconnect them first.", 409);
    return { ok: true };
  }

  /** Purpose: the user's scenarios (agent-made ones carry `origin: agent` and the client name). */
  @Get("scenarios")
  @ApiDoc({ summary: "The user's scenarios (agent-made ones carry `origin: agent` and the client name)" })
  @Requires("agents.connect")
  async list(@Req() req: MslRequest) {
    return { scenarios: await this.scenarios.list(req.session!.actor.userId) };
  }

  /** Purpose: one scenario with its routed lines and validation findings, for the map. */
  @Get("scenarios/:id")
  @ApiDoc({ summary: "One scenario with its routed lines and validation findings, for the map" })
  @Requires("agents.connect")
  async get(@Param("id") id: string, @Req() req: MslRequest) {
    const s = await this.wrap(() => this.scenarios.get(req.session!.actor.userId, id));
    return { ...s, summary: summarise(s.doc), findings: validate(s.doc) };
  }

  /** Purpose: the 15-minute walk coverage and catchment layer of a scenario (`?minutes=`). */
  @Get("scenarios/:id/coverage")
  @ApiDoc({
    summary: "The walk coverage and catchment layer of a scenario",
    description: "Query: `minutes` (default 15).",
  })
  @Requires("agents.connect")
  async coverage(@Param("id") id: string, @Query("minutes") m: string | undefined, @Req() req: MslRequest) {
    const minutes = m && /^\d{1,2}$/.test(m) ? Math.min(30, Math.max(1, Number(m))) : undefined;
    const { userId, role } = req.session!.actor;
    const s = await this.wrap(() => this.scenarios.get(userId, id));
    // With the values of the project the scenario is linked to, if any (values.ts).
    return withValues(() =>
      this.wrap(async () => {
        const doc = await this.scenarios.withProject({ userId, role }, s);
        const { raw, ...report } = await this.analysis.coverage(doc, { preset: "walk_minutes", minutes });
        void raw;
        const layer = await this.analysis.catchment(doc, minutes ?? 15);
        return { report, layer };
      }),
    );
  }

  /** Purpose: delete one of the user's scenarios. */
  @Delete("scenarios/:id")
  @ApiDoc({ summary: "Delete one of the user's scenarios" })
  @Requires("agents.connect")
  @HttpCode(200)
  async remove(@Param("id") id: string, @Req() req: MslRequest) {
    await this.wrap(() => this.scenarios.remove(this.meta(req), id));
    return { ok: true };
  }

  private async wrap<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (e) {
      if (e instanceof ScenarioError) throw new HttpException(e.message, e.status);
      if (e instanceof NetworkError) throw new HttpException(e.message, 422);
      if (e instanceof WasmMissingError) throw new HttpException(e.message, 503);
      throw e;
    }
  }
}
