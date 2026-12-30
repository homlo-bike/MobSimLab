import { Logger } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { populationSettings } from "./population/layers.service";
import { mslabMaxBytes, mslabUpload } from "./mslab/upload";
import { SessionService } from "./auth/session.service";
import { sameOrigin } from "./iam/access.guard";
import { can } from "./iam/policy";
import cookieParser from "cookie-parser";
import { json, type NextFunction, raw, type Request, type Response, urlencoded } from "express";
import helmet from "helmet";
import type { AppConfig } from "./config/env";
import { compressResponses } from "./compress";
import { requestLogContext } from "./logging/context";
import { OAuthService } from "./agents/oauth.service";
import { apiTokenScope, bearerApiToken, tokenAllows } from "./iam/api-tokens";
import { ApiTokenService } from "./iam/api-token.service";
import { LOGGER } from "./logging/logger";
import { requestLog } from "./logging/request-log";
import { ApiMessageFilter } from "./i18n/api-message.filter";
import { refuseNulInBody, refuseNulInJson, refuseNulInUrl } from "./http/nul-guard";
import { signedInFirst } from "./http/signed-in-first";

/**
 * The only other sites the browser loads from: the basemap tile servers, including NASA GIBS for the bundled
 * `org.mobsimlab.nasa-gibs` plugin (tools/plugins/check.py refuses a plugin basemap on a host not listed here).
 * The static viewer's `_headers` matches.
 */
export const MAP_ORIGINS = [
  "https://tiles.openfreemap.org",
  "https://tiles.maps.eox.at",
  "https://gibs.earthdata.nasa.gov",
  // Panoramax street photo coverage (vector tiles); the photos themselves come through the API.
  "https://api.panoramax.xyz",
];

/**
 * Purpose: HTTP middleware shared by the server and the tests: security headers and CSP (05 §3.4) and
 * cookie parsing, and which reverse proxies are trusted for the client address.
 * Side effects: registers middleware on the app.
 */
export function configureApp(app: NestExpressApplication, config: AppConfig): void {
  app.disable("x-powered-by");
  // Known error messages carry their key, so the app can show them in its language.
  app.useGlobalFilters(new ApiMessageFilter(app.getHttpAdapter()));
  app.set("trust proxy", config.trustedProxies ?? false);
  // First, so the time it logs covers everything the request passes through. Writes only at DEBUG and below.
  app.use(requestLog(app.get(LOGGER, { strict: false })));
  // HTTPS only (security review): when the public address is https and a trusted proxy reports that the browser
  // came over plain http, send it to the https address. Without MOBSIMLAB_TRUSTED_PROXIES nothing is redirected
  // (an untrusted X-Forwarded-Proto means nothing), nor are requests that came without a proxy (the health check).
  if (config.publicUrl.protocol === "https:" && config.trustedProxies)
    app.use(redirectToHttps(config.publicUrl));
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          "default-src": ["'self'"],
          // Basemaps: OpenFreeMap styles and tiles, EOX's Sentinel-2 aerial imagery (apps/web/src/map/basemaps.ts) and
          // NASA GIBS imagery from the bundled plugin.
          "img-src": ["'self'", "data:", "blob:", ...MAP_ORIGINS],
          // data: lets MapLibre load the pictures the app draws itself (population lattice, noise map) as image
          // sources: it fetches their data: URLs. A data: URL carries its own bytes, so nothing leaves the page.
          "connect-src": ["'self'", "data:", ...MAP_ORIGINS],
          "worker-src": ["'self'", "blob:"],
          "style-src": ["'self'"],
          // WebAssembly street router (ADR-0031) needs wasm compilation, not general eval.
          "script-src": ["'self'", "'wasm-unsafe-eval'"],
          "object-src": ["'none'"],
          "frame-ancestors": ["'none'"],
          "base-uri": ["'none'"],
          "form-action": ["'self'"],
        },
      },
      referrerPolicy: { policy: "strict-origin-when-cross-origin" },
    }),
  );
  // Browser features the app never uses are switched off; clipboard writes (copy link) stay allowed.
  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader(
      "Permissions-Policy",
      "camera=(), microphone=(), geolocation=(), payment=(), usb=(), serial=()",
    );
    next();
  });
  // API answers carry people's projects and settings: no browser or proxy keeps them unless a route says so.
  app.use(["/api", "/oauth", "/mcp"], (_req: Request, res: Response, next: NextFunction) => {
    res.setHeader("Cache-Control", "no-store");
    next();
  });
  // Text cannot hold a NUL character in the database: an address or JSON body with one is refused with 400 rather
  // than failing with 500 at the database (http/nul-guard.ts).
  app.use(["/api", "/oauth", "/mcp"], refuseNulInUrl);
  // AI agents switched off (the desktop app's local mode until the person turns them on): the MCP and OAuth
  // endpoints do not exist.
  if (config.agentsDisabled)
    app.use(
      ["/mcp", "/oauth", "/.well-known/oauth-protected-resource", "/.well-known/oauth-authorization-server"],
      (_req: Request, res: Response) => {
        res.status(404).json({ statusCode: 404, message: "AI agents are switched off" });
      },
    );
  // Before the routes and the app's files (main.ts), so both go out compressed.
  app.use(compressResponses());
  app.use(cookieParser());
  const sessions = app.get(SessionService);
  const apiTokens = app.get(ApiTokenService);
  /** Whether a request comes from a signed-in person: an API token, or a session from the instance's page. */
  const signedIn = async (req: Request): Promise<boolean> => {
    const apiToken = bearerApiToken(req.header("authorization"));
    if (apiToken) return (await apiTokens.resolve(apiToken)) !== null;
    const token = (req.cookies as Record<string, string> | undefined)?.[sessions.cookieName];
    if (!token || !sameOrigin(req, config.publicUrl.origin)) return false;
    return (await sessions.resolve(token)) !== null;
  };
  // Large bodies are read only for a signed-in caller (code review 2026-12-21, M4): before every parser below.
  app.use(
    [
      "/api/projects/:id/drawings",
      "/api/terrain",
      "/api/projects/:id/area",
      "/api/area/estimate",
      "/api/street-network/building-clashes",
      "/api/projects/:id/population/catchments",
      "/api/benefits/population",
      "/api/projects/:id/simulation-runs",
      "/api/projects/:id/plugins/:pluginId/run",
      "/api/projects/:id/results",
      "/api/admin/plugins",
      "/api/projects/:id/population/uploads",
      "/api/schematic/layout",
    ],
    signedInFirst(signedIn),
  );
  // An agent's call carries its own token, which the MCP endpoint checks only once the body is parsed.
  if (!config.agentsDisabled) {
    const oauth = app.get(OAuthService, { strict: false });
    app.use(
      "/mcp",
      signedInFirst(
        async (req) => {
          const token = /^Bearer\s+(\S+)$/i.exec(req.header("authorization") ?? "")?.[1];
          return token !== undefined && (await oauth.resolve(token)) !== null;
        },
        // Where the client signs in again (RFC 9728), as the endpoint itself answers.
        () => ({
          "WWW-Authenticate": `Bearer resource_metadata="${new URL(".well-known/oauth-protected-resource/mcp", oauth.issuer() + "/").href}", error="invalid_token"`,
        }),
      ),
    );
  }
  // Drawings are whole documents (a railway design can be a few MB), terrain requests carry every track
  // of a design, a simulation run carries the topology and lines it runs; every other route keeps the
  // 100 kB default.
  // Nest adds no JSON parser of its own once one is registered, so both are registered here.
  app.use("/api/projects/:id/drawings", json({ limit: "8mb", verify: refuseNulInJson }));
  app.use("/api/terrain", json({ limit: "2mb", verify: refuseNulInJson }));
  // Agent tool calls: accept_rail_findings takes up to 5,000 findings with their reasons (about 0.6 MB), which
  // the 100 kB default refused before the tool ran (Syria, 23 Dec 2026: about 2,000 curves).
  app.use("/mcp", json({ limit: "2mb", verify: refuseNulInJson }));
  // The project area: up to 50 polygons of up to 2000 corners, sent twice by the estimate (the drawn area and the
  // saved one), about 5 MB of JSON. A region imported from OpenStreetMap alone has up to 1500 corners.
  app.use("/api/projects/:id/area", json({ limit: "8mb", verify: refuseNulInJson }));
  app.use("/api/area/estimate", json({ limit: "8mb", verify: refuseNulInJson }));
  // The map's "Buildings near infrastructure" layer sends the drawn network (tracks, lines and stops).
  app.use("/api/street-network/building-clashes", json({ limit: "4mb", verify: refuseNulInJson }));
  // The Schematic tab's network for LOOM: up to 5,000 stations and 20,000 sections with their lines. A network of
  // some 700 stations was already over the 100 kB default, and never got its layout.
  app.use("/api/schematic/layout", json({ limit: "4mb", verify: refuseNulInJson }));
  // Station catchments for the benefit tables: up to 400 areas of up to 200 corners (about 3.5 MB of JSON).
  app.use("/api/projects/:id/population/catchments", json({ limit: "4mb", verify: refuseNulInJson }));
  app.use("/api/benefits/population", json({ limit: "4mb", verify: refuseNulInJson }));
  app.use("/api/projects/:id/simulation-runs", json({ limit: "16mb", verify: refuseNulInJson }));
  // A plugin calculation on the server: its input, or the files of an import (base64).
  app.use("/api/projects/:id/plugins/:pluginId/run", json({ limit: "32mb", verify: refuseNulInJson }));
  // Results the project's tools worked out (noise map, walk coverage…) are saved as gzip-compressed JSON, at most
  // 64 MB each.
  app.use("/api/projects/:id/results", raw({ type: "application/octet-stream", limit: "64mb" }));
  // Plugin packages (ADR-0036 §9) are uploaded as the raw .msplugin file, at most 10 MB.
  app.use("/api/admin/plugins", raw({ type: "application/octet-stream", limit: "10mb" }));
  // A .mslab project file (ADR-0021) is uploaded as the raw file, up to MOBSIMLAB_MSLAB_MAX_MB (at most 1 GB),
  // written to a temporary file rather than memory; the sandboxed reader checks it.
  app.use(
    "/api/projects/import",
    // The route's own checks (AccessGuard), made before a byte is written (code review S3).
    // The limit is read at each upload: an Admin may change it under Administration → Data limits.
    mslabUpload(
      () => mslabMaxBytes(),
      async (req) => {
        // A script's API token: no cookie, so no origin or CSRF check; the token must open projects.create.
        const apiToken = bearerApiToken(req.header("authorization"));
        if (apiToken) {
          const t = await apiTokens.resolve(apiToken);
          if (!t || !can(t.actor, "projects.create") || !tokenAllows(t.call.permissions, "projects.create"))
            return null;
          return t.actor.userId;
        }
        const token = (req.cookies as Record<string, string> | undefined)?.[sessions.cookieName];
        const session = token ? await sessions.resolve(token) : null;
        if (!session || !can(session.actor, "projects.create")) return null;
        if (!sameOrigin(req, config.publicUrl.origin)) return null;
        if (!sessions.checkCsrf(session.tokenHash, req.header("x-csrf-token"))) return null;
        return session.actor.userId;
      },
    ),
  );
  // Planners' own population files (GeoTIFF, GeoJSON, CSV) are uploaded raw, up to MOBSIMLAB_POPULATION_UPLOAD_MB.
  // The limit is read at each upload: an Admin may change it under Administration → Data limits.
  app.use("/api/projects/:id/population/uploads", (req: Request, res: Response, next: NextFunction) =>
    raw({ type: "application/octet-stream", limit: populationSettings().maxUploadBytes })(req, res, next),
  );
  app.use(json({ limit: "100kb", verify: refuseNulInJson }));
  // Forms (the OAuth token and revocation endpoints take them), as Nest would add them; registered here so the NUL
  // check below sees them parsed. Nest adds no parser of its own once one of the same name is registered.
  app.use(urlencoded({ extended: true, limit: "100kb" }));
  app.use(refuseNulInBody);
  // After the body parsers, whose stream callbacks would lose the context: every log entry of the request
  // carries its request ID (ADR-0022).
  app.use(requestLogContext);
  // Where the access guard keeps the API token a script called with, for the project services (iam/api-tokens.ts).
  app.use(apiTokenScope);
}

/**
 * Purpose: middleware that redirects a request the trusted reverse proxy received over plain http to the same path
 * on the https public address (308 keeps the method and body). Only `X-Forwarded-Proto` from a trusted proxy
 * counts, so a direct request is never redirected. A header from an address outside MOBSIMLAB_TRUSTED_PROXIES is
 * ignored (and logged once): Express then reports "http" for every request, and redirecting on that would loop.
 */
export function redirectToHttps(publicUrl: URL) {
  let warned = false;
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.header("x-forwarded-proto")) return next();
    const trust = req.app.get("trust proxy fn") as ((addr: string, i: number) => boolean) | undefined;
    if (!trust?.(req.socket.remoteAddress ?? "", 0)) {
      if (!warned) {
        warned = true;
        new Logger("security").warn(
          "X-Forwarded-Proto came from a proxy that is not in MOBSIMLAB_TRUSTED_PROXIES; it is ignored. " +
            "Add the reverse proxy's address so the client address and https are taken from it.",
        );
      }
      return next();
    }
    if (req.protocol !== "http") return next();
    // The path is appended as text, so a path such as `//other.host/` stays on this host (no open redirect).
    const path = req.originalUrl.startsWith("/") ? req.originalUrl : `/${req.originalUrl}`;
    res.redirect(308, `${publicUrl.origin}${path}`);
  };
}
