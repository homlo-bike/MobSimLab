/**
 * The whole MobSimLab for the end-to-end test (e2e-app/README.md), started as the desktop app's local mode starts
 * it (desktop/src/local.ts), from this checkout's builds: PostgreSQL with PostGIS (a Docker container), the
 * database set-up and migrations, the API serving the built web app, and one simulation worker. The API signs in
 * only requests that carry this start's launch key, as in the desktop app; the test adds it to each request.
 *
 * Needs, as CI's "End-to-end test" job builds them: Docker; the web app built (`pnpm build`, with the WebAssembly
 * engines and its server bundles); the API built; the worker's virtual environment with the Rust kernels
 * (`worker/.venv`).
 */
import { type ChildProcess, execFileSync, spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createWriteStream, existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { writeFixture } from "./fixture";

const HERE = dirname(fileURLToPath(import.meta.url));

const REPO = join(HERE, "..", "..", "..");
const API = join(REPO, "apps", "api");
const WORKER = join(REPO, "worker", ".venv", "bin", "mobsim-worker");
const POSTGIS = "imresamu/postgis:17-3.5-bullseye";

/** The port the API listens on (playwright.app.config.ts opens it). */
export const APP_PORT = 47900;
/** Header the local API checks before it signs in the local Owner (apps/api: POST /api/auth/local). */
export const LOCAL_KEY_HEADER = "X-MobSimLab-Local-Key";
/** Where the logs of the API, the worker and the database go: kept by CI when the test fails. */
export const LOG_DIR = join(HERE, "..", "test-results", "app-logs");

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** A random secret; the launch key needs at least 44 characters (apps/api config/env.ts), as the desktop app's. */
const secret = () => randomBytes(48).toString("base64url");

/**
 * Purpose: start everything, write the test project, and tell the test where they are (E2E_LAUNCH_KEY,
 * E2E_FIXTURE, E2E_PROJECT_NAME). Output: the function that stops everything again.
 */
export default async function startStack(): Promise<() => Promise<void>> {
  for (const [what, path] of [
    ["the API build (pnpm --filter @mobsimlab/api build)", join(API, "dist", "main.js")],
    [
      "the web app build (pnpm --filter @mobsimlab/web build)",
      join(REPO, "apps", "web", "dist", "index.html"),
    ],
    ["the worker (worker/.venv, see e2e-app/README.md)", WORKER],
  ] as const)
    if (!existsSync(path)) throw new Error(`${what} is missing: ${path}`);

  const dir = mkdtempSync(join(tmpdir(), "mobsimlab-e2e-"));
  const secrets = join(dir, "secrets");
  const data = join(dir, "data");
  for (const d of [secrets, data, LOG_DIR]) mkdirSync(d, { recursive: true });
  const launchKey = secret();
  const admin = secret();
  for (const [name, value] of Object.entries({
    db_admin_password: admin,
    db_migrator_password: secret(),
    db_app_password: secret(),
    db_worker_password: secret(),
    master_key: randomBytes(32).toString("base64"),
    session_secret: randomBytes(32).toString("base64"),
    local_launch_key: launchKey,
  }))
    writeFileSync(join(secrets, name), value, { mode: 0o600 });

  const container = `mobsimlab-e2e-${process.pid}`;
  execFileSync(
    "docker",
    [
      "run",
      "-d",
      "--rm",
      "--name",
      container,
      // By name only: the value goes through docker's environment, so a failed command does not print it.
      "-e",
      "POSTGRES_PASSWORD",
      "-p",
      "127.0.0.1::5432",
      POSTGIS,
    ],
    { env: { ...process.env, POSTGRES_PASSWORD: admin } },
  );
  const children: ChildProcess[] = [];
  const stop = async () => {
    for (const c of children) if (c.exitCode === null) c.kill("SIGTERM");
    await sleep(1000);
    for (const c of children) if (c.exitCode === null) c.kill("SIGKILL");
    try {
      const out = spawnSync("docker", ["logs", container], { encoding: "utf8" });
      writeFileSync(join(LOG_DIR, "postgres.log"), `${out.stdout}${out.stderr}`);
    } catch {
      // the container is gone already
    }
    execFileSync("docker", ["rm", "-f", container], { stdio: "ignore" });
  };

  try {
    const dbPort = execFileSync("docker", ["port", container, "5432/tcp"], { encoding: "utf8" })
      .trim()
      .split(":")
      .pop()!;
    await databaseReady(container);

    const env: NodeJS.ProcessEnv = {
      ...process.env,
      MOBSIMLAB_DB_HOST: "127.0.0.1",
      MOBSIMLAB_DB_PORT: dbPort,
      MOBSIMLAB_DB_NAME: "mobsimlab",
      MOBSIMLAB_SECRETS_DIR: secrets,
      MOBSIMLAB_DATA_DIR: data,
      MOBSIMLAB_LOG_DIR: LOG_DIR,
      MOBSIMLAB_MIGRATIONS_DIR: join(REPO, "db", "migrations"),
    };
    execFileSync(process.execPath, [join(API, "dist", "cli", "migrate.js")], { env, stdio: "inherit" });

    const url = `http://127.0.0.1:${APP_PORT}`;
    children.push(
      run("api", process.execPath, [join("dist", "main.js")], API, {
        ...env,
        NODE_ENV: "production",
        MOBSIMLAB_PUBLIC_URL: url,
        MOBSIMLAB_PORT: String(APP_PORT),
        MOBSIMLAB_LISTEN_HOST: "127.0.0.1",
        MOBSIMLAB_LOCAL_MODE: "true",
        MOBSIMLAB_AGENTS_ENABLED: "false",
        // Nothing from the internet, so the results do not depend on outside services: no built-in map services,
        // terrain tiles, elevation fallback or population maps, and an OpenStreetMap server that refuses at once.
        MOBSIMLAB_MAP_LAYER_DEFAULTS: "false",
        MOBSIMLAB_TERRAIN_TILES: "off",
        MOBSIMLAB_ELEVATION_FALLBACK: "off",
        MOBSIMLAB_HRSL: "off",
        // E2E_RECORD=1 (record.spec.ts) reads street tiles from the public Overpass server, to keep them.
        ...(process.env.E2E_RECORD ? {} : { MOBSIMLAB_OVERPASS_URL: "https://127.0.0.1:9/api/interpreter" }),
      }),
    );
    children.push(run("worker", WORKER, [], REPO, { ...env, MOBSIMLAB_SIM_WORKERS: "1", PYTHONUTF8: "1" }));
    await apiReady(url, children);

    const fixture = join(dir, "damascus-two-scenarios.mslab");
    process.env.E2E_PROJECT_NAME = await writeFixture(fixture, !process.env.E2E_RECORD);
    process.env.E2E_FIXTURE = fixture;
    process.env.E2E_LAUNCH_KEY = launchKey;
    return stop;
  } catch (e) {
    await stop();
    throw e;
  }
}

/** Purpose: start a long-running process; its output goes to `<LOG_DIR>/<name>.log`. */
function run(name: string, cmd: string, args: string[], cwd: string, env: NodeJS.ProcessEnv): ChildProcess {
  const log = createWriteStream(join(LOG_DIR, `${name}.log`), { flags: "a" });
  const child = spawn(cmd, args, { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
  child.stdout?.pipe(log, { end: false });
  child.stderr?.pipe(log, { end: false });
  child.on("exit", (code) => log.end(`--- ${name} exited with ${code}\n`));
  return child;
}

/**
 * Purpose: wait until PostGIS accepts connections for good. Its image starts the server once to add PostGIS and
 * then again, so the second "ready" line is the one to wait for.
 */
async function databaseReady(container: string): Promise<void> {
  const until = Date.now() + 120_000;
  for (;;) {
    // The server writes its log to standard error.
    const out = spawnSync("docker", ["logs", container], { encoding: "utf8" });
    const both = `${out.stdout}${out.stderr}`;
    if ((both.match(/database system is ready to accept connections/g) ?? []).length >= 2) return;
    if (Date.now() > until) throw new Error("PostGIS did not start in 2 minutes");
    await sleep(500);
  }
}

/** Purpose: wait until the API answers its health check, or fail when it or the worker stops. */
async function apiReady(url: string, children: ChildProcess[]): Promise<void> {
  const until = Date.now() + 120_000;
  let last: string | undefined;
  for (;;) {
    const gone = children.find((c) => c.exitCode !== null);
    if (gone) throw new Error(`a process stopped while starting (code ${gone.exitCode}); see ${LOG_DIR}`);
    try {
      const res = await fetch(`${url}/api/health`);
      if (res.ok) return;
      last = `${res.status} ${await res.text()}`;
    } catch (e) {
      // Not listening yet.
      last = String((e as Error).cause ?? e);
    }
    if (Date.now() > until)
      throw new Error(
        `MobSimLab did not start in 2 minutes (health: ${last ?? "no answer"}); see ${LOG_DIR}`,
      );
    await sleep(500);
  }
}
