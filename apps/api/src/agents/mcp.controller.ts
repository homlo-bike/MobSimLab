import { All, Controller, Inject, Logger, Optional, Req, Res } from "@nestjs/common";
import { NodeStreamableHTTPServerTransport, toNodeHandler, toWebRequest } from "@modelcontextprotocol/node";
import { createMcpHandler, isLegacyRequest } from "@modelcontextprotocol/server";
import type { Response } from "express";
import type { MslRequest } from "../auth/session.service";
import { APP_CONFIG } from "../config/config.module";
import type { AppConfig } from "../config/env";
import { DATABASE, type Database } from "../db/database";
import { RateLimitService } from "../iam/rate-limit.service";
import { BearerAuth, Public } from "../iam/requires";
import { PluginCodeService } from "../plugins/code/code.service";
import { PluginsService } from "../plugins/plugins.service";
import { ProjectsService } from "../projects/projects.service";
import { RunsService } from "../simulation/runs.service";
import { LineDesignService } from "../simulation/line-design.service";
import { DrawnNetworkService } from "../simulation/drawn-network";
import { MslabContentsService } from "../mslab/contents";
import { MslabService } from "../mslab/mslab.service";
import { ProjectResultsService } from "../projects/results";
import { ProjectRunsService } from "../simulation/project-runs";
import { GeodataService } from "../geodata/geodata.service";
import { BenefitsService } from "../benefits/benefits.service";
import { ProjectDataCache } from "../projects/data-cache";
import { PopulationLayersService } from "../population/layers.service";
import { CommentsService } from "../comments/comments.service";
import { ProjectAreaService } from "../projects/area.service";
import { BasemapsService } from "../basemaps/basemaps.service";
import { AccessService } from "./access.service";
import { AnalysisService } from "./analysis.service";
import { LiveHub } from "../collab/live.hub";
import { showAgentAt } from "./live";
import { AgentChatService } from "./chat.service";
import { buildMcpServer } from "./mcp.tools";
import { SCOPE_IDS } from "./oauth";
import { OAuthService } from "./oauth.service";
import { ScenariosService } from "./scenarios.service";
import { KEEP_ALIVE_MS, keepAlive } from "./keep-alive";
import { withAgentCall } from "./agent-call";
import { ApiDoc, ApiTag } from "../openapi/doc";
import { type AppLogger, LOGGER } from "../logging/logger";

/** The keep-alive interval of MCP tool calls (tests shorten it). */
export const mcpKeepAlive = { everyMs: KEEP_ALIVE_MS };

/**
 * The MCP endpoint (ADR-0035 §1): Streamable HTTP transport, stateless (a new server per request, JSON
 * responses), authenticated by an OAuth access token or personal access token in the Authorization header.
 * Unauthenticated calls get 401 with `WWW-Authenticate: Bearer resource_metadata=…` so MCP clients find the
 * authorization server (RFC 9728 §5.1). Calls are rate limited per connection.
 */
@ApiTag("AI agents", "The agent endpoint, agent connections, tokens, changes and proposals.")
@Controller("mcp")
export class McpController {
  private readonly log = new Logger(McpController.name);

  constructor(
    private readonly oauth: OAuthService,
    private readonly scenarios: ScenariosService,
    private readonly analysis: AnalysisService,
    private readonly access: AccessService,
    private readonly runs: RunsService,
    private readonly drawn: DrawnNetworkService,
    private readonly designs: LineDesignService,
    private readonly projects: ProjectsService,
    private readonly plugins: PluginsService,
    private readonly pluginCode: PluginCodeService,
    private readonly results: ProjectResultsService,
    private readonly contents: MslabContentsService,
    private readonly projectRuns: ProjectRunsService,
    private readonly limits: RateLimitService,
    @Inject(DATABASE) private readonly db: Database,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Optional() private readonly mslab?: MslabService,
    @Optional() private readonly geodata?: GeodataService,
    @Optional() private readonly layers?: PopulationLayersService,
    @Optional() private readonly benefits?: BenefitsService,
    @Optional() private readonly area?: ProjectAreaService,
    @Optional() private readonly comments?: CommentsService,
    @Optional() private readonly basemaps?: BasemapsService,
    @Optional() private readonly kept?: ProjectDataCache,
    @Optional() private readonly chat?: AgentChatService,
    @Optional() private readonly live?: LiveHub,
    @Optional() @Inject(LOGGER) private readonly logger?: AppLogger,
  ) {}

  /** Purpose: handle one MCP message (POST); GET and DELETE are answered 405 in stateless mode. */
  @All()
  @ApiDoc({
    summary: "The MCP endpoint for AI agents",
    description:
      "POST one MCP JSON-RPC message. GET and DELETE answer 405 (stateless). The tools are listed in docs/user/ai-agents.md.",
  })
  @Public()
  @BearerAuth()
  async handle(@Req() req: MslRequest, @Res() res: Response): Promise<void> {
    const metadata = new URL(".well-known/oauth-protected-resource/mcp", this.oauth.issuer() + "/").href;
    const challenge = (error?: string) =>
      `Bearer resource_metadata="${metadata}"${error ? `, error="${error}"` : ""}, scope="${SCOPE_IDS.join(" ")}"`;
    const auth = req.header("authorization") ?? "";
    const m = /^Bearer\s+(\S+)$/i.exec(auth);
    const principal = m ? await this.oauth.resolve(m[1]!) : null;
    if (!principal) {
      res.setHeader("WWW-Authenticate", challenge(m ? "invalid_token" : undefined));
      res.status(401).json({
        error: m ? "invalid_token" : "unauthorized",
        error_description: m
          ? "The token is invalid, expired or revoked. Connect again, or create a new personal access token."
          : "Bearer token required",
      });
      return;
    }
    if (req.method !== "POST") {
      res.setHeader("Allow", "POST");
      res
        .status(405)
        .json({ jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed" }, id: null });
      return;
    }
    if (
      !(await this.limits.take(`agent:${principal.connectionId}`, this.config.rateLimits.writesPerMinute))
    ) {
      res.setHeader("Retry-After", String(Math.ceil(60 / this.config.rateLimits.writesPerMinute)));
      res
        .status(429)
        .json({ jsonrpc: "2.0", error: { code: -32000, message: "Too many requests" }, id: null });
      return;
    }
    // The agent shows in the projects its calls name, like a person (ADR-0035).
    void showAgentAt(this.live, this.db, this.projects, principal, req.body);
    const inst = await this.db.selectFrom("iam.instance").select("name").executeTakeFirstOrThrow();
    const build = () =>
      buildMcpServer(principal, {
        scenarios: this.scenarios,
        analysis: this.analysis,
        access: this.access,
        simulation: {
          runs: this.runs,
          projects: this.projects,
          drawn: this.drawn,
          designs: this.designs,
          projectRuns: this.projectRuns,
        },
        plugins: { plugins: this.plugins, code: this.pluginCode },
        project: {
          projects: this.projects,
          results: this.results,
          contents: this.contents,
          plugins: this.plugins,
          projectRuns: this.projectRuns,
          ...(this.mslab ? { mslab: this.mslab } : {}),
        },
        imports: {
          projects: this.projects,
          ...(this.geodata ? { geodata: this.geodata } : {}),
          ...(this.layers ? { layers: this.layers } : {}),
          projectRuns: this.projectRuns,
          ...(this.benefits
            ? {
                regions: {
                  benefits: this.benefits,
                  projects: this.projects,
                  ...(this.kept ? { kept: this.kept } : {}),
                },
              }
            : {}),
        },
        manage: {
          projects: this.projects,
          ...(this.area ? { area: this.area } : {}),
          ...(this.comments ? { comments: this.comments } : {}),
          ...(this.mslab ? { mslab: this.mslab } : {}),
          ...(this.live ? { live: this.live } : {}),
          ...(this.chat ? { chat: this.chat } : {}),
        },
        view: { projectRuns: this.projectRuns, ...(this.basemaps ? { basemaps: this.basemaps } : {}) },
        instanceName: inst.name,
        listing: ([req.body] as unknown[])
          .flat()
          .some((m) => (m as { method?: unknown } | null)?.method === "tools/list"),
        instanceUrl: this.config.publicUrl.origin,
        requestId: req.requestId,
        ...(this.logger ? { logger: this.logger } : {}),
      });
    // The transport answers a request it refuses (bad JSON, a message that is not JSON-RPC, an unsupported
    // MCP-Protocol-Version, a wrong Accept or Content-Type) with a 4xx of its own and says why only here.
    const refused: string[] = [];
    const onerror = (e: Error) => refused.push(e.message);
    res.on("finish", () => {
      if (res.statusCode < 400) return;
      // The 2026-07-28 handler answers its own failures with a 500 (the catch below never sees them), and an
      // unknown method with a 404 that gives no reason.
      if (res.statusCode >= 500) {
        if (refused.length)
          this.log.error(`MCP request failed with ${res.statusCode}: ${refused.join("; ")}`);
        return;
      }
      const reason =
        refused.join("; ") || (res.statusCode === 404 ? "unknown method or path" : "no reason given");
      this.refusal(req, res.statusCode, reason, principal.clientName);
    });
    // Two protocol eras on one endpoint: a 2025-era request (initialize, then calls without the per-request
    // envelope) goes to the stateless Streamable HTTP transport as before; a 2026-07-28 request (server/discover,
    // calls that carry their protocol version and client in `_meta`) goes to the SDK's per-request handler. Both
    // build a fresh server for this one request, answer JSON, and close it when the response ends.
    const legacy = await isLegacyRequest(await toWebRequest(req, req.body), req.body);
    let serve: () => Promise<void>;
    if (legacy) {
      const server = build();
      const transport = new NodeStreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
        enableJsonResponse: true,
      });
      transport.onerror = onerror;
      res.on("close", () => {
        void transport.close();
        void server.close();
      });
      serve = async () => {
        await server.connect(transport);
        await transport.handleRequest(req, res, req.body);
      };
    } else {
      const modern = createMcpHandler(build, {
        legacy: "reject",
        // The tools send no progress or log notifications, so the answer is one JSON body, which the keep-alive
        // above may lead with spaces. The SDK says so on every handler it builds; that note is not a warning here.
        responseMode: "json",
        logger: {
          warn: (...args: unknown[]) =>
            String(args[0]).startsWith("responseMode: 'json'")
              ? undefined
              : this.log.warn(args.map(String).join(" ")),
        },
        onerror,
      });
      res.on("close", () => void modern.close());
      serve = () => toNodeHandler(modern, { onerror })(req, res, req.body);
    }
    // A tool call can run for minutes (coverage over a large area): keep the connection alive through proxies.
    if (
      ([req.body] as unknown[])
        .flat()
        .some((m) => (m as { method?: unknown } | null)?.method === "tools/call")
    )
      keepAlive(res, mcpKeepAlive.everyMs);
    const ended = new AbortController();
    res.on("close", () => ended.abort());
    try {
      // The services the tools call hold the agent to what its person allowed it (agent-call.ts).
      await withAgentCall(
        {
          connectionId: principal.connectionId,
          userId: principal.userId,
          defaultAccess: principal.defaultAccess ?? "write",
          projects: new Map(Object.entries(principal.projectAccess ?? {})),
          ...(principal.sessionProjects !== undefined ? { session: principal.sessionProjects } : {}),
          signal: ended.signal,
        },
        serve,
      );
    } catch (e) {
      this.log.error(`MCP request failed: ${(e as Error).message}`, (e as Error).stack);
      if (!res.headersSent)
        res
          .status(500)
          .json({ jsonrpc: "2.0", error: { code: -32603, message: "Internal error" }, id: null });
    }
  }

  /**
   * Purpose: log why the MCP transport refused a request, with what the client sent that decides it, so the cause
   * of an agent's 400s can be seen. Side effects: one WARN line.
   */
  private refusal(req: MslRequest, status: number, reason: string, client: string | null): void {
    const header = (name: string) => req.header(name)?.slice(0, 200) ?? null;
    const method = ([req.body] as unknown[])
      .flat()
      .map((m) => (m as { method?: unknown } | null)?.method)
      .filter((m): m is string => typeof m === "string")
      .join(",");
    const fields = {
      module: "mcp",
      status,
      reason,
      ...(client ? { client: client.slice(0, 100) } : {}),
      userAgent: header("user-agent"),
      protocolVersion: header("mcp-protocol-version"),
      accept: header("accept"),
      contentType: header("content-type"),
      rpcMethod: method || null,
    };
    const message = `MCP request refused with ${status}: ${reason}`;
    if (this.logger) this.logger.warn(message, fields);
    else this.log.warn(`${message} ${JSON.stringify(fields)}`);
  }
}
