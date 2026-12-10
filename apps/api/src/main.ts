import "reflect-metadata";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { Logger } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import type { NextFunction, Request, Response } from "express";
import { AppModule } from "./app.module";
import { configureApp } from "./app.setup";
import { keepConnectionsOpen } from "./http-keep-alive";
import { NestWinstonLogger } from "./logging/nest-logger";
import { ConfigError, loadConfig } from "./config/env";

/**
 * Purpose: start the API.
 * Side effects: validates configuration and secrets first; exits with code 78 (EX_CONFIG) if invalid.
 */
async function bootstrap(): Promise<void> {
  let config;
  try {
    config = loadConfig();
  } catch (e) {
    if (e instanceof ConfigError) {
      process.stderr.write(`${e.message}\n`);
      process.exit(78);
    }
    throw e;
  }
  const app = await NestFactory.create<NestExpressApplication>(AppModule.forRoot(config), {
    bufferLogs: true,
  });
  // Every Nest message and every `new Logger()` goes through the Winston logger (ADR-0022).
  app.useLogger(app.get(NestWinstonLogger));
  configureApp(app, config);
  if (!config.oidc) {
    new Logger("bootstrap").warn(
      "no sign-in provider configured (MOBSIMLAB_OIDC_ISSUER); sign-in is disabled",
    );
  }
  // Serve the built SPA from the same origin; unknown non-API GETs fall back to index.html.
  const webDir = process.env.MOBSIMLAB_WEB_DIR ?? join(__dirname, "..", "..", "web", "dist");
  if (existsSync(join(webDir, "index.html"))) {
    app.useStaticAssets(webDir, { index: false, maxAge: "1h" });
    app.use((req: Request, res: Response, next: NextFunction) => {
      const api = ["/api/", "/mcp", "/oauth/", "/.well-known/"];
      if (req.method !== "GET" || api.some((p) => req.path.startsWith(p))) return next();
      res.sendFile(join(webDir, "index.html"));
    });
  }
  app.enableShutdownHooks();
  await app.listen(config.port, config.listenHost ?? "0.0.0.0");
  keepConnectionsOpen(app.getHttpServer());
}

void bootstrap();
