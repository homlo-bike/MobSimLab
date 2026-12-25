import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { BUILD_INFO } from "./config/build-info";
import { ConfigError, loadConfig } from "./config/env";
import { setDownloadPartTag } from "./gateway/download-cache";
import { JobsModule } from "./jobs/jobs.module";
import { type AppLogger, LOGGER } from "./logging/logger";
import { NestWinstonLogger } from "./logging/nest-logger";
import { watchProcess } from "./logging/process-watch";
import { GeodataService } from "./geodata/geodata.service";
import { PopulationLayersService } from "./population/layers.service";
import { RunsService } from "./simulation/runs.service";
import { AreaKeeper } from "./projects/area-keeper";

/** Most database connections the jobs process opens: the API keeps its own 10 (ADR-0054). */
const JOBS_DB_POOL = 5;

/**
 * Purpose: start the jobs process (ADR-0054): it takes the background jobs the API queues and runs them, so they
 * never hold up the API's thread. Side effects: exits with code 78 (EX_CONFIG) if the configuration is invalid.
 */
async function bootstrap(): Promise<void> {
  // The API shares the WorldPop and GHSL download folders: this process's partial files have names of their own.
  setDownloadPartTag("jobs");
  let config;
  try {
    config = { ...loadConfig(), jobs: "queue" as const, dbPoolMax: JOBS_DB_POOL, jobsProcess: true };
  } catch (e) {
    if (e instanceof ConfigError) {
      process.stderr.write(`${e.message}\n`);
      process.exit(78);
    }
    throw e;
  }
  const app = await NestFactory.createApplicationContext(JobsModule.forRoot(config), { bufferLogs: true });
  app.useLogger(app.get(NestWinstonLogger));
  watchProcess(app.get<AppLogger>(LOGGER), { build: BUILD_INFO, logDir: config.logging?.dir });
  app.enableShutdownHooks();
  await app.get(PopulationLayersService).workQueue();
  await app.get(GeodataService).workQueue();
  await app.get(RunsService).workQueue();
  await app.get(AreaKeeper).workQueue();
}

void bootstrap();
