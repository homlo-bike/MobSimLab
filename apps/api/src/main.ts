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
import { cacheHashedAssets, spaFallback } from "./static-cache";
import { NestWinstonLogger } from "./logging/nest-logger";
import { type AppLogger, LOGGER } from "./logging/logger";
import { watchProcess } from "./logging/process-watch";
import { BUILD_INFO } from "./config/build-info";
import { type AppConfig, ConfigError, loadConfig } from "./config/env";
import { DATABASE, type Database } from "./db/database";
import { missingOwnerProblem } from "./setup/owner-required";

/**
 * Purpose: start the API.
 * Side effects: validates configuration and secrets first; exits with code 78 (EX_CONFIG) if invalid, or if the
 * instance is in setup mode with no Owner and none is named (setup/owner-required.ts).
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
  // Start, crash, stop and memory lines with the version and build (logging/process-watch.ts).
  watchProcess(app.get<AppLogger>(LOGGER), { build: BUILD_INFO, logDir: config.logging?.dir });
  configureApp(app, config);
  await refuseWithoutOwner(app, config);
  if (!config.oidc) {
    new Logger("bootstrap").warn(
      "no sign-in provider configured (MOBSIMLAB_OIDC_ISSUER); sign-in is disabled",
    );
  }
  // Serve the built SPA from the same origin; unknown non-API GETs fall back to index.html, missing assets get 404.
  const webDir = process.env.MOBSIMLAB_WEB_DIR ?? join(__dirname, "..", "..", "web", "dist");
  if (existsSync(join(webDir, "index.html"))) {
    app.useStaticAssets(webDir, { index: false, maxAge: "1h", setHeaders: cacheHashedAssets });
    const indexHtml = join(webDir, "index.html");
    app.use((req: Request, res: Response, next: NextFunction) => spaFallback(req, res, next, indexHtml));
  }
  app.enableShutdownHooks();
  await app.listen(config.port, config.listenHost ?? "0.0.0.0");
  keepConnectionsOpen(app.getHttpServer());
}

/**
 * Purpose: stop before listening when nobody can ever claim this instance (security review M1).
 * Side effects: reads the database; on a problem writes it to stderr, closes the app and exits with code 78. If
 * the database cannot be read, logs a warning and starts: sign-in still refuses everyone until an Owner is named.
 */
async function refuseWithoutOwner(app: NestExpressApplication, config: AppConfig): Promise<void> {
  let problem: string | undefined;
  try {
    problem = await missingOwnerProblem(config, app.get<Database>(DATABASE));
  } catch (e) {
    new Logger("bootstrap").warn(
      `could not check for a named first Owner: ${e instanceof Error ? e.message : String(e)}`,
    );
    return;
  }
  if (!problem) return;
  process.stderr.write(`${problem}\n`);
  await app.close();
  process.exit(78);
}

void bootstrap();
